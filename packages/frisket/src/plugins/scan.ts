import fs from "node:fs";
import path from "node:path";

import {
  findFiles,
  ignoreFilesAbove,
  isBinary,
  isInside,
  isWalked,
  readFiles,
  UnmatchedEntryError,
  UnreadablePathError,
  waitUntilWritten,
  walkProject,
  type WalkOptions,
} from "@codenhub/file-scanner";

import { addBuilt, type Built } from "../built.ts";
import { ask, type Claims, type ModuleUses, NOTHING, type Shown } from "../claims.ts";
import { composedNames, expandCompose, hasCompose } from "../compose.ts";
import { assertNoFolder, type ContentEntries, isExcluded, splitContent } from "../content.ts";
import { addReads } from "../modules.ts";
import { css, type Source, stylesheetOf } from "../source.ts";
import type { Inside } from "../tree.ts";
import { cannotRead, pluginError } from "./errors.ts";

export interface ScanOptions {
  // The plugin, as `frisket/vite`, which every error names.
  label: string;
  // What the root is to the project, as `the Vite root`, which an error names.
  rootName: string;
  // The root, as the system resolves it.
  root: string;
  // The root as the bundler names it, which a relative `content` entry is read from, as the bundler reads its other paths.
  viteRoot: string;
  // Folders under the root never read: build output and caches.
  skip: readonly string[];
  // The `content` option: files read whatever the walk leaves out, and the `!` entries, files never read.
  content: readonly string[];
  // The sources, which claim the words worth keeping and tell a copy of their own files.
  claims: Claims;
  // What the `keep` option shows, as found whatever the files show.
  keep: Shown;
}

/* The extensions bundlers process as CSS. A property value is a word too, and
   `border: 1px solid` would keep `.solid`. */
export const STYLESHEET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)$/i;

export type FileEvent = "create" | "update" | "delete";

/* What each file shows, and how many files show each class and word, so a
   change re-reads that file alone and still knows whether the project as a
   whole gained or lost one. */
export class ProjectScan {
  readonly #options: ScanOptions;
  readonly #skip: ReadonlySet<string>;
  readonly #content: ContentEntries;
  #named: Set<string> = new Set();
  #byFile = new Map<string, Shown>();
  // Each file's stamp when it was read, and what the sources claimed then, for a scan that reuses what a file showed.
  #stamps = new Map<string, Stamp>();
  #claimed: string | undefined;
  #classes = new Map<string, number>();
  #names = new Map<string, number>();

  constructor(options: ScanOptions) {
    this.#options = options;
    this.#skip = skipped(options.root, options.skip);
    this.#content = splitContent(options.content);
  }

  /* Whether reading every file changed the classes or names. A `content` entry
     that matches no file fails startup; once running, it matches nothing, as
     when its last file is deleted.

     Given `claimed`, which names what the sources claim, a file read by the
     scan before under the same `claimed` keeps what it showed then while its
     stamp is the same, and every other file is read: the PostCSS plugin has no
     watcher to say what changed, and a Vite build in watch mode walks the
     project again at each rebuild. */
  async scanAll({ isStartup, claimed }: { isStartup: boolean; claimed?: string }): Promise<boolean> {
    // Taken before the walk, and every map replaced rather than changed, so a scan running alongside reuses only what one scan recorded.
    const startedAt = Date.now();
    const before = { named: this.#named, byFile: this.#byFile, stamps: this.#stamps };
    const isReusing = claimed !== undefined && claimed === this.#claimed;
    const named = this.#findNamed(isStartup);
    const byFile = new Map<string, Shown>();
    const stamps = new Map<string, Stamp>();
    const readOrReuse = async (file: string, readIt: () => Promise<Shown>): Promise<void> => {
      // Taken before reading, so a write while it is read changes the stamp the next scan compares.
      const stamp = claimed === undefined ? undefined : stampOf(file, startedAt);
      const recorded = before.stamps.get(file);
      const shown =
        isReusing &&
        stamp !== undefined &&
        recorded !== undefined &&
        isUnchanged(recorded, stamp) &&
        before.named.has(file) === named.has(file)
          ? before.byFile.get(file)
          : undefined;

      byFile.set(file, shown ?? (await readIt()));
      if (stamp !== undefined) {
        stamps.set(file, stamp);
      }
    };

    for (const file of named) {
      // oxlint-disable-next-line no-await-in-loop -- one file at a time, so a large project holds one file's text
      await readOrReuse(file, () => this.#read(file, readNamed(this.#options.label, file)));
    }
    for (const file of walk(this.#options.label, { root: this.#options.root, skip: this.#skip })) {
      if (!named.has(file) && this.#isRead(file) && !this.#isExcluded(file)) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        await readOrReuse(file, () => this.#readWalked(file));
      }
    }

    const classes = countAll([...byFile.values()].map((shown) => shown.classes));
    const names = countAll([...byFile.values()].map((shown) => shown.names));
    const isChanged = !isSameKeys(classes, this.#classes) || !isSameKeys(names, this.#names);

    this.#named = named;
    this.#byFile = byFile;
    this.#stamps = stamps;
    this.#claimed = claimed;
    this.#classes = classes;
    this.#names = names;

    return isChanged;
  }

  /* Whether a file created, changed, or deleted since changes the classes or
     names the project shows. A file the scan does not read changes
     nothing, and a `.gitignore` the walk reads changes which files it reads,
     so every file is read again. */
  async change(file: string, event: FileEvent): Promise<boolean> {
    const { root } = this.#options;

    if (path.basename(file) === ".gitignore" && (isInside(root, file) || ignoreFilesAbove(root).includes(file))) {
      await waitUntilWritten(file);

      return this.scanAll({ isStartup: false });
    }
    if (this.#isExcluded(file)) {
      return false;
    }
    if (event === "delete") {
      this.#named.delete(file);

      return this.#record(file, undefined);
    }
    if (this.#named.has(file) || (event === "create" && this.#isNamedNow(file))) {
      this.#named.add(file);
      await waitUntilWritten(file);

      return this.#record(file, await this.#read(file, readNamed(this.#options.label, file)));
    }
    if (!this.#isRead(file) || !isWalkedOrFail(this.#options.label, { root, skip: this.#skip }, file)) {
      return false;
    }
    await waitUntilWritten(file);

    return this.#record(file, await this.#readWalked(file));
  }

  classes(): Set<string> {
    return new Set([...this.#classes.keys(), ...this.#options.keep.classes]);
  }

  // The elements, ids, and attributes the project's files name, marked as `Shown` marks them.
  names(): Set<string> {
    return new Set([...this.#names.keys(), ...this.#options.keep.names]);
  }

  // What the project's files read from each CSS module they import.
  modules(): ModuleUses {
    const modules = new Map<Source, Set<string> | "all">();

    for (const shown of this.#byFile.values()) {
      addReads(modules, shown.modules);
    }

    return modules;
  }

  // Each start of a class name a file builds at runtime, with the files that build it.
  built(): Built {
    const built: Built = new Map();

    for (const [file, shown] of this.#byFile) {
      addBuilt(built, file, shown.prefixes);
    }

    return built;
  }

  // The folder the scan reads, which the notices name files from.
  get root(): string {
    return this.#options.root;
  }

  // The `keep` patterns, which keep each name they match.
  patterns(): readonly RegExp[] {
    return this.#options.keep.patterns;
  }

  // The names `keep` keeps everything inside of, as `.prose *`.
  inside(): Inside | undefined {
    return this.#options.keep.inside;
  }

  // The files read, which a build in watch mode watches, each `.gitignore` above the root included.
  files(): string[] {
    return [...this.#byFile.keys(), ...ignoreFilesAbove(this.#options.root).filter((file) => fs.existsSync(file))];
  }

  // Whether a `content` entry names the file created, resolved again since a glob may now match it.
  #isNamedNow(file: string): boolean {
    const { root, viteRoot } = this.#options;
    const { include } = this.#content;

    return (
      include.length > 0 &&
      findFiles(include, { cwd: viteRoot, skipNodeModules: true }).some(
        (found) => toWalkedPath({ root, viteRoot }, found) === file,
      )
    );
  }

  /* Whether a `!` entry leaves the file out: matched from the Vite root, as an
     entry is read, though the walk names a file under the root's real path. */
  #isExcluded(file: string): boolean {
    const { root, viteRoot } = this.#options;
    const { exclude } = this.#content;

    return (
      exclude.length > 0 &&
      isExcluded(exclude, viteRoot, isInside(root, file) ? path.join(viteRoot, path.relative(root, file)) : file)
    );
  }

  /* The files the `content` entries name, each resolved from the root with the
     command's rules: a wildcard stays out of `node_modules` unless the entry
     names it, and, at startup, an entry that names no file, or only files a `!`
     entry leaves out, fails, naming it, as does a `!` entry that is a folder. */
  #findNamed(isStartup: boolean): Set<string> {
    const { label, root, rootName, viteRoot } = this.#options;
    const files = new Set<string>();

    if (isStartup) {
      try {
        assertNoFolder(this.#content.exclude, viteRoot);
      } catch (error) {
        throw pluginError(label, (error as Error).message);
      }
    }
    for (const entry of this.#content.include) {
      const matched = findEntry({ label, rootName, viteRoot }, entry, isStartup);
      const kept = matched.filter((file) => !this.#isExcluded(toWalkedPath({ root, viteRoot }, file)));

      if (isStartup && matched.length > 0 && kept.length === 0) {
        throw pluginError(label, `content "${entry}" matches only files a ! entry leaves out; name the files to read.`);
      }
      for (const file of kept) {
        files.add(toWalkedPath({ root, viteRoot }, file));
      }
    }

    return files;
  }

  // Whether what the file shows now, or nothing once it is gone, adds a class or word no other file shows or removes the last file showing one.
  #record(file: string, shown: Shown | undefined): boolean {
    const before = this.#byFile.get(file) ?? NOTHING;
    const after = shown ?? NOTHING;
    // Both are counted, so neither `||` may skip the second.
    const isClassChanged = recount(this.#classes, before.classes, after.classes);
    const isNameChanged = recount(this.#names, before.names, after.names);

    // A file changed here is read again by a scan that reuses the others.
    this.#stamps.delete(file);
    if (shown === undefined) {
      this.#byFile.delete(file);
    } else {
      this.#byFile.set(file, shown);
    }

    return isClassChanged || isNameChanged;
  }

  // Whether the walk reads a file: a stylesheet only for what `dropUnreferenced` keeps, never for classes.
  #isRead(file: string): boolean {
    return this.#options.claims.isMentioning || !STYLESHEET.test(file);
  }

  async #read(file: string, text: string | undefined): Promise<Shown> {
    return text === undefined ? NOTHING : this.#withComposed(file, text, await this.#options.claims.read(file, text));
  }

  // A file the walk found: a stylesheet shows only what `dropUnreferenced` keeps.
  async #readWalked(file: string): Promise<Shown> {
    const text = readWalked(this.#options.label, file);

    return text !== undefined && STYLESHEET.test(file)
      ? this.#withComposed(file, text, this.#options.claims.mentions(file, text))
      : this.#read(file, text);
  }

  /* `shown`, what a file shows, with what the rules each `@compose` in it
     copies mention, which `dropUnreferenced` keeps as the stylesheet the
     plugin expands reads them. A file that shows nothing, as a copy of a
     source's stylesheet, shows nothing more. When the whole file fails to
     expand, as for a class composed in a file it imports, each class is
     expanded alone, and one that fails shows nothing more: the plugin
     fails on it where it expands it. */
  async #withComposed(file: string, text: string, shown: Shown): Promise<Shown> {
    const { claims } = this.#options;

    if (
      shown === NOTHING ||
      !claims.isMentioning ||
      !STYLESHEET.test(file) ||
      claims.isOwnFile(file) ||
      !hasCompose(text)
    ) {
      return shown;
    }

    const expand = (css: string) => expandCompose(css, { file, sources: claims.sources });
    let expanded: string;

    try {
      expanded = await expand(text);
    } catch {
      const each = await Promise.allSettled(composedNames(text).map((name) => expand(`.x{@compose ${name}}`)));

      expanded = each.map((result) => (result.status === "fulfilled" ? result.value : "")).join("");
    }

    return { ...shown, names: new Set([...shown.names, ...claims.mentions(file, expanded).names]) };
  }
}

/* How much older than the scan that read it a file's last change must be for
   a scan to trust its stamp. A file rewritten in the same tick of its
   system's clock, to the same size, keeps its times; once its times are older
   than the scan by more than any common filesystem's tick, FAT's two seconds,
   a write after the read shows in them. A file written that close to a scan
   is read again on the next. */
const SETTLED_MS = 2000;

// What a file's metadata says of its content: any write changes its change time, or its size.
interface Stamp {
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
  ino: bigint;
  // Whether it was last changed long enough before the scan for a later write to show.
  isSettled: boolean;
}

function stampOf(file: string, startedAt: number): Stamp | undefined {
  let stats: fs.BigIntStats | undefined;

  try {
    stats = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  } catch {
    // Reading it says why, as it does today.
    return undefined;
  }
  if (stats === undefined) {
    return undefined;
  }

  const changedAt = Number((stats.mtimeNs > stats.ctimeNs ? stats.mtimeNs : stats.ctimeNs) / 1_000_000n);

  return {
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    ino: stats.ino,
    isSettled: changedAt < startedAt - SETTLED_MS,
  };
}

function isUnchanged(recorded: Stamp, now: Stamp): boolean {
  return (
    recorded.isSettled &&
    recorded.size === now.size &&
    recorded.mtimeNs === now.mtimeNs &&
    recorded.ctimeNs === now.ctimeNs &&
    recorded.ino === now.ino
  );
}

function countAll(sets: Iterable<ReadonlySet<string>>): Map<string, number> {
  const counts = new Map<string, number>();

  for (const names of sets) {
    for (const name of names) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }

  return counts;
}

function isSameKeys(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  return a.size === b.size && [...a.keys()].every((name) => b.has(name));
}

// Moves `counts` from `before` to `after`, and says whether a name was gained or lost by the project as a whole.
function recount(counts: Map<string, number>, before: ReadonlySet<string>, after: ReadonlySet<string>): boolean {
  let isChanged = false;

  for (const name of before) {
    if (!after.has(name)) {
      const count = (counts.get(name) ?? 1) - 1;

      isChanged ||= count === 0;
      if (count === 0) {
        counts.delete(name);
      } else {
        counts.set(name, count);
      }
    }
  }
  for (const name of after) {
    if (!before.has(name)) {
      const count = (counts.get(name) ?? 0) + 1;

      isChanged ||= count === 1;
      counts.set(name, count);
    }
  }

  return isChanged;
}

// `(` starts every extglob, as `@codenhub/file-scanner` reads them.
const GLOB_CHARACTERS = /[*?[\]{}(]/;

/* The folder a `content` entry reads from: its path up to the first segment
   with a wildcard, as watched to see a file created there. */
export function globBase(entry: string): string {
  const segments = entry.split(process.platform === "win32" ? /[\\/]/ : "/");
  const literal = segments.findIndex((segment) => GLOB_CHARACTERS.test(segment));

  return (literal === -1 ? segments : segments.slice(0, literal)).join("/") || ".";
}

// The files one `content` entry names, or a failure naming it, read from the root.
function findEntry(
  { label, rootName, viteRoot }: Pick<ScanOptions, "label" | "rootName" | "viteRoot">,
  entry: string,
  failOnUnmatched: boolean,
): string[] {
  try {
    return findFiles([entry], {
      cwd: viteRoot,
      failOnUnmatched,
      failOnUnreadable: true,
      skipNodeModules: true,
    });
  } catch (error) {
    if (!(error instanceof UnmatchedEntryError)) {
      throw cannotRead({ label, file: (error as { path?: string }).path ?? entry, error, remedy: "change content" });
    }
    // The scanner's advice for no cause it can name is to run from the project root, which a plugin does not choose.
    throw pluginError(
      label,
      error.reason === undefined
        ? `content "${entry}" matches no file in ${viteRoot}; check the path, which is read from ${rootName}.`
        : `content ${error.message}`,
    );
  }
}

// A file found from the root as Vite names it, as the walk and the plugin name it: under the real root when it is inside.
function toWalkedPath({ root, viteRoot }: Pick<ScanOptions, "root" | "viteRoot">, file: string): string {
  const resolved = path.resolve(file);

  return isInside(viteRoot, resolved) ? path.join(root, path.relative(viteRoot, resolved)) : resolved;
}

// A file a `content` entry names, read as the command reads it, or nothing when it was deleted since.
function readNamed(label: string, file: string): string | undefined {
  try {
    for (const text of readFiles([file], { failOnUnreadable: true })) {
      return text;
    }

    return undefined;
  } catch (error) {
    throw cannotRead({ label, file, error, remedy: "remove it from content" });
  }
}

// A file's text, or nothing for a binary file or one deleted since the walk found it.
function readWalked(label: string, file: string): string | undefined {
  try {
    if (isBinary(file)) {
      return undefined;
    }
    // Decoded as the command decodes content. An existing path is read as it is, never as a glob.
    for (const text of readFiles([file], { failOnUnreadable: true })) {
      return text;
    }

    return undefined;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return undefined;
    }

    throw unreadable(label, file, error);
  }
}

/* What decides which words the sources claim, beyond their code: the classes each `css()`
   stylesheet takes for its own, as last loaded. A change to its text that leaves them as they
   were, as a new color, changes what no file shows. */
export function claimedBy(sources: readonly Source[]): string {
  return JSON.stringify(
    sources.map((source) => {
      const stylesheet = stylesheetOf(source);

      return stylesheet === undefined ? null : [...ask(source, () => stylesheet.claimed())].toSorted();
    }),
  );
}

/**
 * The stylesheets a configuration with no sources trims: each `.css` file the walk of the project
 * finds, outside `node_modules`, what `.gitignore` excludes, and the folders in `skip`, as a build's
 * output, as `css(file)`, so each one an import reaches is trimmed as a listed one is.
 */
export function projectStylesheets(label: string, root: string, skip: readonly string[] = []): Source[] {
  return [...walk(label, { root, skip: skipped(root, skip) })]
    .filter((file) => /\.css$/i.test(file))
    .map((file) => css(path.relative(process.cwd(), file)));
}

// The folders a walk of `root` leaves out. The root itself is always read, even when an output folder is the root.
function skipped(root: string, folders: readonly string[]): ReadonlySet<string> {
  return new Set(folders.map((folder) => path.resolve(folder)).filter((folder) => folder !== root));
}

/* The walk's failures, in the plugin's words: a `.gitignore` is read before
   any rule applies, so no `.gitignore` can leave it out. */
function* walk(label: string, options: WalkOptions): Generator<string, void, undefined> {
  try {
    yield* walkProject(options);
  } catch (error) {
    throw fromWalk(label, error);
  }
}

function isWalkedOrFail(label: string, options: WalkOptions, file: string): boolean {
  try {
    return isWalked(options, file);
  } catch (error) {
    throw fromWalk(label, error);
  }
}

function fromWalk(label: string, error: unknown): unknown {
  if (!(error instanceof UnreadablePathError)) {
    return error;
  }

  return cannotRead({
    label,
    file: error.path,
    error: error.cause,
    remedy: error.isIgnoreFile ? "remove it" : "add it to .gitignore",
  });
}

// A file the walk found and cannot read, which `.gitignore` can leave out.
function unreadable(label: string, file: string, error: unknown): Error {
  return cannotRead({ label, file, error, remedy: "add it to .gitignore" });
}

import fs from "node:fs";
import path from "node:path";

import {
  findFiles,
  ignoreFilesAbove,
  isInside,
  isWalked,
  readText,
  UnmatchedEntryError,
  UnreadablePathError,
  waitUntilWritten,
  walkProject,
  type WalkOptions,
} from "@codenhub/file-scanner";

import { addBuilt, type Built } from "../built.ts";
import { assertNoFolder, type ContentEntries, isExcluded, splitContent } from "../content.ts";
import {
  type Candidates,
  type Claims,
  type ModuleUses,
  NO_CANDIDATES,
  type Shown,
  type Usage,
} from "../core/claims.ts";
import { composedNames, expandCompose, hasCompose } from "../core/compose.ts";
import { GLOB_CHARACTERS, STYLESHEET } from "../core/files.ts";
import { slashed } from "../core/paths.ts";
import { type ReadOf, readEach, Reads } from "../core/reads.ts";
import { addReads } from "../modules.ts";
import { cssFile as css, type Source, unmatchedMessage } from "../source.ts";
import { stampOfAsync } from "../stamp.ts";
import type { Inside } from "../trim.ts";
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
  // Whether the walk reads the project's files besides content's, which `scan: false` turns off.
  isScanning: boolean;
  // The sources, which claim the words worth keeping and tell a copy of their own files.
  claims: Claims;
  // What the `keep` option shows, as found whatever the files show.
  keep: Shown;
  // The walk that listed the project's stylesheets as the plugin started, which the first scan reads in place of its own.
  walked?: Walked;
}

// The files a walk of `root` found, leaving out the folders in `skip`.
export interface Walked {
  readonly root: string;
  readonly skip: ReadonlySet<string>;
  readonly files: readonly string[];
}

export type FileEvent = "create" | "update" | "delete";

// What reading a file found, and whether that depends on the sources, which a change to them reads again.
interface Read {
  readonly candidates: Candidates;
  readonly isDependent: boolean;
}

/* What each file shows before any source is asked about a word, how many
   files show each run of class-role text and each name, and how many of those
   runs name each class the sources claim, so a change reads that file alone,
   a change to the sources reads no file, and either still knows whether the
   project as a whole gained or lost a class or a name. */
export class ProjectScan {
  readonly #options: ScanOptions;
  readonly #skip: ReadonlySet<string>;
  readonly #content: ContentEntries;
  #named: Set<string> = new Set();
  #byFile = new Map<string, Candidates>();
  // What each file showed at the last scan, with its stamp then, for a scan that reuses it.
  readonly #reads = new Reads();
  // The files whose read depends on the sources: a copy of one, and a stylesheet that composes.
  #dependent = new Set<string>();
  #tokens = new Map<string, number>();
  #names = new Map<string, number>();
  #classes = new Map<string, number>();
  #walked: Walked | undefined;

  constructor(options: ScanOptions) {
    this.#options = options;
    this.#skip = skipped(options.root, options.skip);
    this.#content = splitContent(options.content);
    this.#walked = options.walked;
  }

  /* Whether reading every file changed the classes or names. A `content` entry
     that matches no file fails startup; once running, it matches nothing, as
     when its last file is deleted.

     A file read by the scan before keeps what it showed then while its stamp
     is the same, and every other file is read: the PostCSS plugin has no
     watcher to say what changed, and a Vite build in watch mode walks the
     project again at each rebuild. What a file shows holds whatever the
     sources come to claim, but for a file whose read depends on them, which
     is read again. */
  async scanAll({ isStartup }: { isStartup: boolean }): Promise<boolean> {
    // Taken before the walk, and what each file showed replaced rather than changed, so a scan running alongside reuses only what one scan recorded.
    const startedAt = Date.now();
    const named = this.#findNamed(isStartup);
    const byFile = new Map<string, Candidates>();
    const dependent = new Set<string>();
    const stamped: [file: string, stamp: string | undefined, candidates: Candidates][] = [];
    /* A file is read for its mentions alone unless `content` names it, so
       its stamp says which way it was read: one read the other way is read again. */
    const how: ReadOf<readonly [string, boolean]> = {
      file: ([file]) => file,
      stamp: async ([file, isNamed]) => {
        const stamp = await stampOfAsync(file, startedAt);

        return stamp === undefined ? undefined : `${isNamed ? "named" : "walked"} ${stamp}`;
      },
      text: ([file, isNamed]) => this.#readText(file, isNamed),
    };

    for await (const [[file, isNamed], { stamp, reused, text }] of readEach(this.#toRead(named), this.#reads, how)) {
      // oxlint-disable-next-line no-await-in-loop -- one file at a time, in order, as the scan reads them
      const read =
        reused === undefined ? await this.#show(file, isNamed, text) : { candidates: reused, isDependent: false };

      byFile.set(file, read.candidates);
      if (read.isDependent) {
        dependent.add(file);
      }
      // A file whose read depends on the sources is read again by every scan.
      stamped.push([file, read.isDependent ? undefined : stamp, read.candidates]);
    }

    const names = countAll([...byFile.values()].map((candidates) => candidates.names));
    const isNameChanged = !isSameKeys(names, this.#names);

    this.#named = named;
    this.#byFile = byFile;
    this.#reads.replace(stamped);
    this.#dependent = dependent;
    this.#tokens = countAll([...byFile.values()].map((candidates) => candidates.tokens));
    this.#names = names;

    return this.#countClasses() || isNameChanged;
  }

  /* Whether what the sources claim now, once they changed, changes the
     classes or names the project shows. Only the files whose read depends on
     the sources are read again; every other file's runs of text are claimed
     again as they were read. */
  async reclaim(): Promise<boolean> {
    let isNameChanged = false;

    for (const file of this.#dependent) {
      // oxlint-disable-next-line no-await-in-loop -- one file at a time, as a scan reads them
      const read = await this.#read(file, this.#named.has(file));

      isNameChanged = this.#replace(file, read).isNameChanged || isNameChanged;
    }

    return this.#countClasses() || isNameChanged;
  }

  /* Whether a file created, changed, or deleted since changes the classes or
     names the project shows. A file the scan does not read changes
     nothing, and a `.gitignore` the walk reads changes which files it reads,
     so every file is read again. */
  async change(file: string, event: FileEvent): Promise<boolean> {
    const { root } = this.#options;

    if (
      this.#options.isScanning &&
      path.basename(file) === ".gitignore" &&
      (isInside(root, file) || ignoreFilesAbove(root).includes(file))
    ) {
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

      return this.#record(file, await this.#read(file, true));
    }
    if (
      !this.#options.isScanning ||
      !this.#isRead(file) ||
      !isWalkedOrFail(this.#options.label, { root, skip: this.#skip }, file)
    ) {
      return false;
    }
    await waitUntilWritten(file);

    return this.#record(file, await this.#read(file, false));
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

    for (const [file, { imports }] of this.#byFile) {
      addReads(modules, this.#options.claims.modulesRead(file, imports));
    }

    return modules;
  }

  // Each start of a class name a file builds at runtime, with the files that build it.
  built(): Built {
    const built: Built = new Map();

    for (const [file, candidates] of this.#byFile) {
      addBuilt(built, file, candidates.prefixes, candidates.tokens);
    }

    return built;
  }

  // What each file read showed, before the sources claim its words, by the file.
  byFile(): ReadonlyMap<string, Candidates> {
    return this.#byFile;
  }

  // What the project uses, as the engine takes it.
  usage(): Usage {
    return {
      classes: this.classes(),
      names: this.names(),
      modules: this.modules(),
      built: this.built(),
      files: this.byFile(),
    };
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

  // The files read, which a build in watch mode watches, each `.gitignore` above the root included when the walk reads them.
  files(): string[] {
    const { root, isScanning } = this.#options;

    return [
      ...this.#byFile.keys(),
      ...(isScanning ? ignoreFilesAbove(root).filter((file) => fs.existsSync(file)) : []),
    ];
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

  // Whether what the file shows now, or nothing once it is gone, adds a class or name no other file shows or removes the last file showing one.
  #record(file: string, read: Read | undefined): boolean {
    const { isNameChanged, gained, lost } = this.#replace(file, read);
    const { claims } = this.#options;
    let isClassChanged = false;

    // Gained first, so a class one run of text gives up and another names stays counted.
    for (const token of gained) {
      for (const name of claims.classesOf(token)) {
        const count = (this.#classes.get(name) ?? 0) + 1;

        isClassChanged ||= count === 1;
        this.#classes.set(name, count);
      }
    }
    for (const token of lost) {
      for (const name of claims.classesOf(token)) {
        const count = (this.#classes.get(name) ?? 1) - 1;

        isClassChanged ||= count === 0;
        if (count === 0) {
          this.#classes.delete(name);
        } else {
          this.#classes.set(name, count);
        }
      }
    }

    return isClassChanged || isNameChanged;
  }

  /* Puts what the file shows now, or nothing once it is gone, in place of what
     it showed, with whether a name was gained or lost by the project as a
     whole, and the runs of class-role text it gained or lost. */
  #replace(
    file: string,
    read: Read | undefined,
  ): { isNameChanged: boolean; gained: readonly string[]; lost: readonly string[] } {
    const before = this.#byFile.get(file) ?? NO_CANDIDATES;
    const after = read?.candidates ?? NO_CANDIDATES;
    const gained: string[] = [];
    const lost: string[] = [];

    recount(this.#tokens, before.tokens, after.tokens, { gained, lost });

    const isNameChanged = recount(this.#names, before.names, after.names);

    // A file changed here is read again by a scan that reuses the others.
    this.#reads.forget(file);
    if (read === undefined) {
      this.#byFile.delete(file);
    } else {
      this.#byFile.set(file, read.candidates);
    }
    if (read?.isDependent === true) {
      this.#dependent.add(file);
    } else {
      this.#dependent.delete(file);
    }

    return { isNameChanged, gained, lost };
  }

  // Counts the runs of class-role text naming each class as the sources claim them now, and whether that gained or lost a class.
  #countClasses(): boolean {
    const { claims } = this.#options;
    const classes = new Map<string, number>();

    for (const token of this.#tokens.keys()) {
      for (const name of claims.classesOf(token)) {
        classes.set(name, (classes.get(name) ?? 0) + 1);
      }
    }

    const isChanged = !isSameKeys(classes, this.#classes);

    this.#classes = classes;

    return isChanged;
  }

  // The files a scan reads, each with whether a `content` entry names it: those, then those the walk finds.
  *#toRead(named: Set<string>): Iterable<readonly [string, boolean]> {
    for (const file of named) {
      yield [file, true];
    }
    for (const file of this.#walk()) {
      if (!named.has(file) && this.#isRead(file) && !this.#isExcluded(file)) {
        yield [file, false];
      }
    }
  }

  /* The files under the root: the first time, those of the walk the plugin
     started with, when it walked the same root leaving out the same folders,
     as a plugin configured after this one can move an output folder. */
  #walk(): Iterable<string> {
    const walked = this.#walked;
    const { root, isScanning } = this.#options;

    this.#walked = undefined;
    if (!isScanning) {
      return [];
    }

    return walked?.root === root &&
      walked.skip.size === this.#skip.size &&
      [...walked.skip].every((folder) => this.#skip.has(folder))
      ? walked.files
      : walk(this.#options.label, { root, skip: this.#skip });
  }

  /* Whether the walk reads a file: a stylesheet only for what `dropUnreferenced`
     keeps, never for classes. A property value is a word too, and
     `border: 1px solid` would keep `.solid`. */
  #isRead(file: string): boolean {
    return this.#options.claims.isMentioning || !STYLESHEET.test(file);
  }

  async #read(file: string, isNamed: boolean): Promise<Read> {
    return this.#show(file, isNamed, await this.#readText(file, isNamed));
  }

  // A file's text, a `content` entry's as the command reads it and one the walk found as the walk reads it.
  #readText(file: string, isNamed: boolean): Promise<string | undefined> {
    const { label } = this.#options;

    return isNamed ? readNamed(label, file) : readWalked(label, file);
  }

  /* What a file shows from its text: a stylesheet the walk found shows only
     what `dropUnreferenced` keeps. A file a source takes for a copy of its own
     shows nothing while it is one, so its read depends on the sources. */
  async #show(file: string, isNamed: boolean, text: string | undefined): Promise<Read> {
    const { claims } = this.#options;

    if (text === undefined) {
      return { candidates: NO_CANDIDATES, isDependent: false };
    }

    const isMentionOnly = !isNamed && STYLESHEET.test(file);
    // Counted name by name, so what a change gained and lost is told from the names.
    const candidates = claims.withMentionNames(
      file,
      isMentionOnly ? claims.mentions(file, text) : await claims.read(file, text),
    );

    if (candidates === NO_CANDIDATES) {
      return { candidates, isDependent: !isMentionOnly };
    }

    return this.#withComposed(file, text, candidates);
  }

  /* `candidates`, what a file shows, with what the rules each `@compose` in it
     copies mention, which `dropUnreferenced` keeps as the stylesheet the
     plugin expands reads them, and which depends on the sources. When the
     whole file fails to expand, as for a class composed in a file it imports,
     each class is expanded alone, and one that fails shows nothing more: the
     plugin fails on it where it expands it. */
  async #withComposed(file: string, text: string, candidates: Candidates): Promise<Read> {
    const { claims } = this.#options;

    if (!claims.isMentioning || !STYLESHEET.test(file) || claims.isOwnFile(file) || !hasCompose(text)) {
      return { candidates, isDependent: false };
    }

    const expand = (css: string) => expandCompose(css, { file, sources: claims.sources });
    let expanded: string;

    try {
      expanded = await expand(text);
    } catch {
      const each = await Promise.allSettled(composedNames(text).map((name) => expand(`.x{@compose ${name}}`)));

      expanded = each.map((result) => (result.status === "fulfilled" ? result.value : "")).join("");
    }

    return {
      candidates: {
        ...candidates,
        names: new Set([...candidates.names, ...claims.withMentionNames(file, claims.mentions(file, expanded)).names]),
      },
      isDependent: true,
    };
  }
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

/* Moves `counts` from `before` to `after`, and says whether a name was gained
   or lost by the project as a whole, noting each in `crossed` when given. */
function recount(
  counts: Map<string, number>,
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
  crossed?: { gained: string[]; lost: string[] },
): boolean {
  let isChanged = false;

  for (const name of before) {
    if (!after.has(name)) {
      const count = (counts.get(name) ?? 1) - 1;

      isChanged ||= count === 0;
      if (count === 0) {
        crossed?.lost.push(name);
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
      if (count === 1) {
        crossed?.gained.push(name);
      }
      counts.set(name, count);
    }
  }

  return isChanged;
}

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
        ? `content "${entry}" matches no file in ${slashed(viteRoot, path.sep)}; check the path, which is read from ${rootName}.`
        : `content ${unmatchedMessage(error)}`,
    );
  }
}

// A file found from the root as Vite names it, as the walk and the plugin name it: under the real root when it is inside.
function toWalkedPath({ root, viteRoot }: Pick<ScanOptions, "root" | "viteRoot">, file: string): string {
  const resolved = path.resolve(file);

  return isInside(viteRoot, resolved) ? path.join(root, path.relative(viteRoot, resolved)) : resolved;
}

// A file a `content` entry names, read as the command reads it, or nothing when it was deleted since.
async function readNamed(label: string, file: string): Promise<string | undefined> {
  try {
    return await readText(file, { skipMissing: true });
  } catch (error) {
    throw cannotRead({ label, file, error, remedy: "remove it from content" });
  }
}

// A file's text, or nothing for a binary file or one deleted since the walk found it.
async function readWalked(label: string, file: string): Promise<string | undefined> {
  try {
    // Decoded as the command decodes content.
    return await readText(file, { skipBinary: true, skipMissing: true });
  } catch (error) {
    throw unreadable(label, file, error);
  }
}

/**
 * The stylesheets a configuration listing no stylesheets or presets trims: each `.css` file the walk of the project
 * finds, outside `node_modules`, what `.gitignore` excludes, and the folders in `skip`, as a build's
 * output, as `css(file)`, so each one an import reaches is trimmed as a listed one is. With the
 * walk, for the first scan of the project to read.
 */
export function projectStylesheets(
  label: string,
  root: string,
  skip: readonly string[] = [],
): { sources: Source[]; walked: Walked } {
  const folders = skipped(root, skip);
  const walked = { root, skip: folders, files: [...walk(label, { root, skip: folders })] };
  const sources = walked.files
    .filter((file) => /\.css$/i.test(file))
    .map((file) => css(path.relative(process.cwd(), file)));

  return { sources, walked };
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

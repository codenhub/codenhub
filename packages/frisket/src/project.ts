import { statSync } from "node:fs";
import path from "node:path";

import {
  findFiles,
  isInside,
  isWalked,
  readText,
  UnmatchedEntryError,
  UnreadablePathError,
  walkProject,
} from "@codenhub/file-scanner";

import { type CommandOptions } from "./command/args.ts";
import { type CliIo } from "./command/io.ts";
import { assertNoFolder, type ContentEntries, isExcluded, splitContent } from "./content.ts";
import { type Content, type FileContent, type ScanOptions as CoreScanOptions, readContent } from "./core/build.ts";
import { STYLESHEET } from "./core/files.ts";
import { slashed } from "./core/paths.ts";
import { readEach, type Reads } from "./core/reads.ts";
import { NODE_HOST, realPathOf, realPathsOf } from "./host.ts";
import { fileOfHref, stylesheetHrefs } from "./links.ts";
import { isMarkup, languagesOf } from "./readers.ts";
import { type CheckedConfig, unmatchedMessage } from "./source.ts";
import { stampOfAsync } from "./stamp.ts";
import { kindsOf } from "./unreferenced.ts";
import { isSame } from "./watch.ts";

export interface ScanOptions {
  isCheckedPage?: (file: string) => boolean;
  entries: readonly string[];
  /** Files held in memory, read beside the entries'. */
  files: readonly { file: string; text: string }[];
  /** The project as one read found it, read in place of the entries and the walk, but for the output. */
  read?: readonly FileContent[];
  /** What the last build of the same config read, for a watch, which this build reuses and replaces. */
  reads?: Reads;
  cwd: string;
  /** The output, resolved, which is never read, or nothing when there is none. */
  output: string | undefined;
  /** The output as given, for messages. */
  given: string | undefined;
  /** How the project is read besides the entries, or nothing when `scan` is `false`. */
  walk: Walk | undefined;
  /** Whether the packages the files import are read, as they are unless `false`. */
  isReadingPackages?: boolean;
  nodeVersion: string;
}

interface Walk {
  /** The report, resolved, which names every selector the build removed and so is never read. */
  readonly report: string | undefined;
  /** Whether stylesheets are read, for what they mention, as with `dropUnreferenced`. */
  readonly isMentioning: boolean;
}

export function walkOf(config: CheckedConfig, report: string | undefined): Walk | undefined {
  return config.scan === false
    ? undefined
    : { report, isMentioning: kindsOf(config.dropUnreferenced ?? true).size > 0 };
}

export function reportOf(options: CommandOptions, config: CheckedConfig, cwd: string): string | undefined {
  const given = options.report ?? config.report?.trim();

  return given === undefined ? undefined : path.resolve(cwd, given);
}

/* The shared scan's options for files on disk: the content entries, read one
   file at a time, then the project's other files, then the files held in memory. */
export function fromDisk(options: ScanOptions): CoreScanOptions {
  const { entries, files, read, reads, cwd, output, given, walk } = options;
  // Every file of a build is resolved, each read for classes among them.
  const realPath = realPathsOf();

  return {
    cwd,
    host: { ...NODE_HOST, realPath },
    isReadingPackages: options.isReadingPackages,
    reads,
    contents: () => {
      if (read !== undefined) {
        return output === undefined ? read : read.filter(({ file }) => !isOutput(file, output));
      }

      // A quoted variable left empty, as in `--content "$TEMPLATES"`, would name the working directory.
      if (entries.some((entry) => entry.trim() === "")) {
        throw new Error(
          'missing --content; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.',
        );
      }

      const { include, exclude } = splitContent(entries);

      if (walk === undefined && include.length === 0 && files.length === 0) {
        throw new Error(
          'scan is off, so only content is read, and nothing names a file; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.',
        );
      }
      assertNoFolder(exclude, cwd);

      return contentOf(
        { include, exclude },
        files,
        { cwd, output, given, startedAt: Date.now(), isCheckedPage: options.isCheckedPage },
        walk,
        realPath,
      );
    },
  };
}

/* The stylesheets the project's pages link, when nothing names one, each by
   its path from the working directory, in order: each `<link rel="stylesheet">`
   of a file the build reads as markup, among `contents`, whose href names a
   .css file inside the working directory, outside node_modules and the output
   folder. With them, the first one passed over for lying inside the output
   folder, with `/` between its folders. */
export async function stylesheetsLinked(
  config: CheckedConfig,
  contents: Iterable<Content | FileContent>,
  io: CliIo,
  folder: string | undefined,
  links?: Reads<readonly string[]>,
): Promise<{ found: string[]; inside: string | undefined; read: FileContent[] }> {
  const languages = languagesOf(config.languages ?? {}, "the config");
  const root = NODE_HOST.realPath(io.cwd);
  const written = folder === undefined ? undefined : NODE_HOST.realPath(path.resolve(io.cwd, folder));
  const found = new Set<string>();
  const checked = new Set<string>();
  const read: FileContent[] = [];
  const next: [string, string | undefined, readonly string[]][] = [];
  let inside: string | undefined;

  for await (const [content, { stamp, reused, text }] of readEach(contents, links, readContent)) {
    if (reused === undefined && text === undefined) {
      continue;
    }
    const page = content.file;
    const hrefs = reused ?? (isMarkup(languages, page) ? stylesheetHrefs(text!) : []);

    if (stamp !== undefined) {
      next.push([page, stamp, hrefs]);
    }
    read.push(sharedContent(content, stamp, text));
    // A linked stylesheet can appear or disappear without any page changing.
    for (const href of hrefs) {
      const named = fileOfHref(href, path.resolve(io.cwd, page), root);

      if (named !== undefined && /\.css$/i.test(named) && !checked.has(named) && isFile(named)) {
        checked.add(named);
        const file = NODE_HOST.realPath(named);
        const relative = path.relative(root, file);

        if (!isInside(root, file) || relative.split(path.sep).includes("node_modules")) {
          continue;
        }
        if (written === undefined || (file !== written && !isInside(written, file))) {
          found.add(relative);
        } else {
          inside ??= relative.split(path.sep).join("/");
        }
      }
    }
  }

  links?.replace(next);

  return { found: [...found].toSorted(), inside, read };
}

// Each output keeps its own candidates. If only the links were reusable,
// read the file once on demand and share that read for this build alone.
function sharedContent(
  content: Content | FileContent,
  stamp: string | undefined,
  text: string | undefined,
): FileContent {
  let pending: Promise<string | undefined> | undefined;

  return {
    file: content.file,
    isMentionOnly: content.isMentionOnly,
    stamp: () => stamp,
    read: () => (pending ??= text === undefined && "read" in content ? content.read() : Promise.resolve(text)),
  };
}

// Whether `file` is a file, and not a folder or a path that reaches nothing.
function isFile(file: string): boolean {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    // A path through a file, as `app.css/x.css`.
    return false;
  }
}

/* The project's files as the plugins read them, unless `scan` is `false`:
   every file under the working directory but what `.gitignore` leaves out,
   `node_modules`, `.git`, stylesheets, which are read only for what they
   mention, binaries, a `!` entry's files, and what the build writes. */
function* walkedContent({
  cwd,
  exclude,
  written,
  isMentioning,
  startedAt,
}: {
  cwd: string;
  exclude: readonly string[];
  written: readonly (string | undefined)[];
  isMentioning: boolean;
  startedAt: number;
}): Generator<FileContent, void, undefined> {
  const root = NODE_HOST.realPath(cwd);
  const skipped = new Set(written.flatMap((file) => (file === undefined ? [] : [NODE_HOST.realPath(file)])));
  let file = root;

  try {
    for (file of walkProject({ root, skip: new Set() })) {
      if (skipped.has(file) || (!isMentioning && STYLESHEET.test(file)) || isExcluded(exclude, root, file)) {
        continue;
      }

      const walked = file;

      // A binary file is read for nothing, checked only when the scan reads it, so a watch checks no file it kept.
      const content = onDisk(walked, startedAt, async () => {
        try {
          return await readText(walked, { skipBinary: true, skipMissing: true });
        } catch (error) {
          throw unreadableIn(root, walked, error);
        }
      });

      yield STYLESHEET.test(walked) ? { ...content, isMentionOnly: true } : content;
    }
  } catch (error) {
    throw unreadableIn(root, file, error);
  }
}

// A file the walk cannot read, or one it found and cannot read, in the command's words.
function unreadableIn(root: string, file: string, error: unknown): Error {
  const unreadable = error instanceof UnreadablePathError ? error : undefined;
  const cause = unreadable?.cause ?? error;
  const { code } = cause as { code?: unknown };

  return new Error(
    `cannot read "${slashed(path.relative(root, unreadable?.path ?? file), path.sep)}"${typeof code === "string" ? ` (${code})` : ""}; fix its permissions or ${unreadable?.isIgnoreFile === true ? "remove it" : "add it to .gitignore"}.`,
    { cause },
  );
}

// A file on disk, stamped when a watch's scan started at `startedAt`, read when the scan asks for it.
function onDisk(file: string, startedAt: number, read: FileContent["read"]): FileContent {
  return { file, stamp: () => stampOfAsync(file, startedAt), read };
}

/* Whether a change to `file` starts no build when the command reads the
   project: a file the walk leaves out, unless the build reads it as a
   stylesheet or a file a bundle copies, or a folder, which changes as the
   files in it do, the output's included, and whose files say so themselves. */
export function isLeftOut(file: string, cwd: string, read: readonly string[]): boolean {
  const real = path.join(NODE_HOST.realPath(path.dirname(file)), path.basename(file));

  if (statSync(real, { throwIfNoEntry: false })?.isDirectory() === true) {
    return true;
  }
  if (read.some((other) => isSame(NODE_HOST.realPath(other), real))) {
    return false;
  }
  try {
    return !isWalked({ root: NODE_HOST.realPath(cwd), skip: new Set() }, real);
  } catch {
    // The build reports what it cannot read.
    return false;
  }
}

/* Every entry has to name a file and every file has to be readable, so a build
   from missing content fails rather than writing a stylesheet without its
   classes. The output is left out: it names every class it keeps, so a glob
   that matches it would keep last build's classes. An entry is checked once
   the output is left out, so one that matched only the output fails rather
   than build from nothing. `path.relative` is empty for the same file, in the
   case Windows ignores. A wildcard stays out of `node_modules` unless the
   entry names it: a dependency's demo page would keep classes no template
   uses. */
/* The files the content names, read one file at a time, then the project's
   other files, then the files held in memory. Each file is read once: one held
   in memory in place of the same file on disk, one the content names as named. */
function* contentOf(
  entries: ContentEntries,
  files: readonly { file: string; text: string }[],
  read: ContentRead,
  walk: Walk | undefined,
  realPath: (file: string) => string,
): Generator<Content | FileContent, void, undefined> {
  const { cwd, output, startedAt } = read;
  const named = namedFiles(entries, read);
  const realOf = (file: string) => realPath(path.resolve(cwd, file));
  const held = new Set(files.map(({ file }) => realOf(file)));

  // One file at a time, each named, so its language picks its reader.
  for (const file of named) {
    if (held.size === 0 || !held.has(realOf(file))) {
      yield onDisk(file, startedAt, () => readText(path.resolve(cwd, file), { skipMissing: true }));
    }
  }
  if (walk !== undefined) {
    const given = new Set([...held, ...named.map(realOf)]);
    const walked = walkedContent({
      cwd,
      exclude: entries.exclude,
      // The source map beside the output names every class the output keeps, in its sources' text.
      written: [output, output === undefined ? undefined : `${output}.map`, walk.report],
      isMentioning: walk.isMentioning,
      startedAt,
    });

    for (const content of walked) {
      if (!given.has(content.file) && !read.isCheckedPage?.(content.file)) {
        yield content;
      }
    }
  }
  yield* files;
}

// How the content is read: from where, never the output, which messages name as given, and stamped for a watch from when.
interface ContentRead {
  readonly isCheckedPage?: (file: string) => boolean;
  readonly cwd: string;
  readonly output: string | undefined;
  readonly given: string | undefined;
  readonly startedAt: number;
}

function namedFiles(
  { include, exclude }: ContentEntries,
  { cwd, output, given, isCheckedPage }: ContentRead,
): string[] {
  const files = new Set<string>();

  for (const entry of include) {
    let matched: string[];

    try {
      matched = findFiles([entry], {
        cwd,
        failOnUnmatched: true,
        failOnUnreadable: true,
        skipNodeModules: true,
      });
    } catch (error) {
      throw error instanceof UnmatchedEntryError ? new Error(`--content ${unmatchedMessage(error)}`) : error;
    }

    // Nor the source map beside the output, whose sourcesContent holds the stylesheets before the trim.
    const content =
      output === undefined
        ? matched
        : matched.filter((file) => !isOutput(file, output) && !isOutput(file, `${output}.map`));

    if (content.length === 0) {
      throw new Error(
        `--content "${entry}" matches only --output ${given}, which is never read for classes; name the files to read.`,
      );
    }

    const kept = content.filter((file) => !isExcluded(exclude, cwd, file));

    if (kept.length === 0) {
      throw new Error(`--content "${entry}" matches only files a ! entry leaves out; name the files to read.`);
    }
    const sources = isCheckedPage === undefined ? kept : kept.filter((file) => !isCheckedPage(file));

    if (sources.length === 0) {
      throw new Error(`--content "${entry}" matches only pages being checked; name the source files instead.`);
    }
    for (const file of sources) {
      files.add(file);
    }
  }

  return [...files];
}

// Whether `file` is `output`, as the system resolves it. Only a file of the same name is resolved.
function isOutput(file: string, output: string): boolean {
  return (
    path.basename(file).toLowerCase() === path.basename(output).toLowerCase() &&
    path.relative(realPathOf(file), output) === ""
  );
}

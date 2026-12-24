/* The default export rather than a named `globSync`: a Node.js release without
   it still loads this module, so a command that inlines it reaches its own
   version check and can name both versions. A named import of a missing export
   fails at load, before any code runs. */
import fs from "node:fs";
import path from "node:path";

import { readTextSync } from "./read.ts";

/** How entries are resolved and read. */
export interface ScanOptions {
  /** The folder relative entries are read from. Defaults to the working directory. */
  cwd?: string;
  /** Throw an {@link UnmatchedEntryError} on an entry that names no file, instead of skipping it. */
  failOnUnmatched?: boolean;
  /**
   * Throw on a file that cannot be read, instead of skipping it: Node.js's own error when it names
   * the file, or one naming the file with Node.js's error as its `cause` when it does not. A folder
   * a glob has to list and cannot, for want of permission, fails the same way, with Node.js's
   * error naming the folder.
   */
  failOnUnreadable?: boolean;
  /**
   * Keep a glob out of every `node_modules` folder, unless the entry itself names `node_modules`.
   * A literal path is read wherever it is.
   */
  skipNodeModules?: boolean;
}

/**
 * Why an entry named no file, when a likelier cause than a wrong path is known: it names a folder,
 * its wildcard matched only files {@link ScanOptions.skipNodeModules} left out, or it holds a `[`,
 * which a glob reads as the start of a set of characters, and matches files once that is escaped.
 */
export type UnmatchedReason = "folder" | "nodeModules" | "bracket";

/** An entry that names no file, thrown when {@link ScanOptions.failOnUnmatched} is on. */
export class UnmatchedEntryError extends Error {
  readonly entry: string;
  readonly cwd: string;
  readonly reason: UnmatchedReason | undefined;

  constructor(entry: string, cwd: string, reason?: UnmatchedReason) {
    super(describeUnmatched(entry, cwd, reason));
    this.name = "UnmatchedEntryError";
    this.entry = entry;
    this.cwd = cwd;
    this.reason = reason;
  }
}

/* "Check the path" sends a reader to fix a path that may be right, so a cause
   more likely than a typo is named instead, with the entry that would work. */
function describeUnmatched(entry: string, cwd: string, reason: UnmatchedReason | undefined): string {
  const unmatched = `"${entry}" matches no file in ${cwd}`;

  switch (reason) {
    case "folder":
      return `"${entry}" is a folder in ${cwd}, not a file; name the files in it, as in "${escapeBrackets(trimSeparators(entry))}/**/*".`;
    case "nodeModules":
      return `${unmatched}; a * or ** does not enter node_modules, so name the folder to read one, as in "node_modules/<package>/**/*".`;
    case "bracket":
      // `\[` escapes a bracket on POSIX only: Windows reads the backslash as a separator. `[[]` is a set of one `[` on both.
      return `${unmatched}; a [ in a glob starts a set of characters, so write [[] for a bracket in a name, as in "${escapeBrackets(entry)}".`;
    default:
      return `${unmatched}; check the path, or run from the project root.`;
  }
}

/* A loop rather than `/[\\/]+$/`, which retries from every separator in a run
   of them and takes quadratic time on an entry of many slashes. */
function trimSeparators(entry: string): string {
  let end = entry.length;

  while (end > 0 && (entry[end - 1] === "/" || entry[end - 1] === "\\")) {
    end -= 1;
  }

  return entry.slice(0, end);
}

// A `[[]` is a bracket escaped already, and escaping it again would make it `[[][[]]`.
function escapeBrackets(entry: string): string {
  return entry.replaceAll(/\[\[\]|\[/g, "[[]");
}

// `(` starts every extglob, such as `@(a|b)`, the one glob form with none of the other characters.
const GLOB_CHARACTERS = /[*?[\]{}(]/;
// A brace or extglob alternative names a folder too, as in `{src,node_modules/ui}/**`.
const NODE_MODULES_SEGMENT = /(^|[\\/{,(|])node_modules([\\/},)|]|$)/;

/**
 * Resolves entries into the files they name, as absolute paths, each listed once.
 *
 * An entry is tried as a literal path first, so a real file whose name holds a bracket, such as
 * `app/[id]/page.tsx`, is read rather than taken as a pattern. Only when no such file exists is it
 * expanded as a glob. Folders are never listed.
 */
export function findFiles(entries: Iterable<string>, options: ScanOptions = {}): string[] {
  const cwd = options.cwd ?? process.cwd();
  const files = new Set<string>();

  for (const entry of entries) {
    const skipNodeModules = options.skipNodeModules === true && !NODE_MODULES_SEGMENT.test(entry);
    const named = resolveEntry(entry, cwd, {
      isStrict: options.failOnUnmatched === true,
      skipNodeModules,
      failOnUnlisted: options.failOnUnreadable === true,
    });

    if (named.length === 0 && options.failOnUnmatched) {
      throw new UnmatchedEntryError(entry, cwd, reasonUnmatched(entry, cwd, skipNodeModules));
    }
    for (const file of named) {
      files.add(file);
    }
  }

  return [...files];
}

/**
 * Yields the text of each file the entries name: UTF-16 after a UTF-16 byte order mark, and UTF-8
 * otherwise, without the mark.
 *
 * Every entry is resolved when this is called, so an entry that names no file fails before any
 * reading. Files are then read one at a time, as they are asked for, so a glob that matches
 * thousands of files stays under the open-file limit.
 */
export function readFiles(entries: Iterable<string>, options: ScanOptions = {}): Generator<string, void, undefined> {
  return readEach(findFiles(entries, options), options.failOnUnreadable === true);
}

function* readEach(files: readonly string[], failOnUnreadable: boolean): Generator<string, void, undefined> {
  for (const file of files) {
    let text: string;

    try {
      text = readTextSync(file);
    } catch (error) {
      if (failOnUnreadable) {
        throw error;
      }
      continue;
    }
    yield text;
  }
}

function resolveEntry(
  entry: string,
  cwd: string,
  {
    isStrict,
    skipNodeModules,
    failOnUnlisted = false,
  }: { isStrict: boolean; skipNodeModules: boolean; failOnUnlisted?: boolean },
): string[] {
  let matches: string[];

  try {
    const literal = path.resolve(cwd, entry);

    if (fs.existsSync(literal)) {
      return fs.statSync(literal).isFile() ? [literal] : [];
    }
    if (!GLOB_CHARACTERS.test(entry)) {
      return [];
    }

    matches = filesAmong(
      fs
        .globSync(entry, { cwd, exclude: skipNodeModules ? isNodeModules : undefined })
        .map((match) => path.resolve(cwd, match)),
    );
  } catch (error) {
    // Without strict resolution, a path that cannot be read or a pattern the platform rejects names no file.
    if (isStrict) {
      throw error;
    }
    return [];
  }

  if (failOnUnlisted) {
    assertListable(entry, cwd, matches, skipNodeModules);
  }

  return matches;
}

/* `fs.globSync` skips a folder it cannot list without a word, so a build lost
   the classes of every file in it and succeeded, or was told that a right path
   matches nothing. The walk does not say which folders it listed, so the
   folders it would list are found again: those matching the entry up to a
   segment that has more after it, or up to a `**`, which lists every folder
   below, starting from the folder its leading literal segments name.
   `views/*.html` never lists a `views/locked`, and failing on it would fail a
   build that needs nothing from it. A folder a match lies in was listed, so
   only the others are opened. This costs a second walk, so it is done only when
   asked for. */
function assertListable(entry: string, cwd: string, matches: readonly string[], skipNodeModules: boolean): void {
  const segments = splitSegments(process.platform === "win32" ? entry.replaceAll("\\", "/") : entry);
  const first = segments.findIndex((segment) => GLOB_CHARACTERS.test(segment));
  const folders = new Set([path.resolve(cwd, segments.slice(0, first).join("/") || ".")]);
  const listed = new Set(matches.map((match) => path.dirname(match)));

  for (let index = first; index < segments.length - 1 || segments[index] === "**"; index += 1) {
    /* Folders only, as the trailing `/` matches: a `**` matches every file
       below it too, and opening each of them made the check about three times
       slower. Asking for each match's type instead took three times as long as
       the glob of the entry, and kept in a `node_modules` a `*` matched. */
    const prefix = `${segments.slice(0, index + 1).join("/")}/`;

    for (const match of fs.globSync(prefix, { cwd, exclude: skipNodeModules ? isNodeModules : undefined })) {
      folders.add(path.resolve(cwd, match));
    }
  }

  for (const folder of folders) {
    if (listed.has(folder)) {
      continue;
    }
    try {
      fs.opendirSync(folder).closeSync();
    } catch (error) {
      const { code } = error as { code?: string };

      if (code === "EACCES" || code === "EPERM") {
        // `opendir`'s error leaves the path out, and `readdir`'s, for the same refusal, names it.
        fs.readdirSync(folder);
        throw error;
      }
    }
  }
}

/* Splits at each `/` outside a set, a brace, or an extglob, so
   `{a,b/c}/**` is two segments, not three. */
function splitSegments(pattern: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];

    if (character === "[" || character === "{" || character === "(") {
      depth += 1;
    } else if ((character === "]" || character === "}" || character === ")") && depth > 0) {
      depth -= 1;
    } else if (character === "/" && depth === 0) {
      segments.push(pattern.slice(start, index));
      start = index + 1;
    }
  }
  segments.push(pattern.slice(start));

  return segments;
}

/* Run only once an entry has failed, so the second walk a wildcard takes to
   look inside node_modules costs nothing on a build that succeeds. */
function reasonUnmatched(entry: string, cwd: string, skipNodeModules: boolean): UnmatchedReason | undefined {
  try {
    if (fs.statSync(path.resolve(cwd, entry), { throwIfNoEntry: false })?.isDirectory()) {
      return "folder";
    }
    if (skipNodeModules && GLOB_CHARACTERS.test(entry)) {
      const all = fs.globSync(entry, { cwd }).map((match) => path.resolve(cwd, match));

      if (all.some(isFileOrUnknown)) {
        return "nodeModules";
      }
    }
  } catch {
    // The entry's own failure is the one reported; a cause that cannot be checked is left out.
  }

  // Only an entry the escape makes match a file: one that names nothing either way has a wrong path.
  const escaped = escapeBrackets(entry);

  return escaped !== entry && resolveEntry(escaped, cwd, { isStrict: false, skipNodeModules }).length > 0
    ? "bracket"
    : undefined;
}

// Called for each folder the walk would enter too, so it never descends into one.
function isNodeModules(match: string): boolean {
  return path.basename(match) === "node_modules";
}

/* The matches that are files. A folder holding at least `LISTED` of them is
   listed once, and the type it gives each settles all but a link, rather than
   checking each match: for 2,000 files in one folder, 4 ms instead of 28, as
   long as the glob took. A folder holding fewer is not, since listing a folder
   of many files for one match costs more than checking it. */
function filesAmong(matches: readonly string[]): string[] {
  const counts = new Map<string, number>();

  for (const match of matches) {
    const folder = path.dirname(match);

    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }

  const listings = new Map<string, Map<string, fs.Dirent>>();

  return matches.filter((match) => {
    const folder = path.dirname(match);

    if (counts.get(folder)! < LISTED) {
      return isFileOrUnknown(match);
    }

    let listing = listings.get(folder);

    if (listing === undefined) {
      listing = listingOf(folder);
      listings.set(folder, listing);
    }

    // A name the listing lacks, as one it spells otherwise, is checked on its own.
    const listed = listing.get(path.basename(match));

    return listed?.isFile() === true || (listed?.isDirectory() !== true && isFileOrUnknown(match));
  });
}

// Measured on a project's sources: from 8 matches a folder, listing it cost no more than checking each.
const LISTED = 8;

// A folder that cannot be listed gives no types, so each match in it is checked on its own.
function listingOf(folder: string): Map<string, fs.Dirent> {
  try {
    return new Map(fs.readdirSync(folder, { withFileTypes: true }).map((entry) => [entry.name, entry]));
  } catch {
    return new Map();
  }
}

/* A link is followed, so a linked file is read and a linked folder is not, and
   a broken link names nothing. A path that cannot be checked is kept, so that
   reading it is what fails, under `failOnUnreadable`'s rule. */
function isFileOrUnknown(file: string): boolean {
  try {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return true;
  }
}

export { DiskPace, isBinary, readText, readTextSync, waitUntilWritten } from "./read.ts";
export type { ReadTextOptions } from "./read.ts";
export { splitWords } from "./words.ts";
export { ignoreFilesAbove, isInside, isWalked, UnreadablePathError, walkProject } from "./walk.ts";
export type { WalkOptions } from "./walk.ts";

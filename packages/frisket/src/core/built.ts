import { type Inside, namesIn } from "../trim.ts";
import type { Paths } from "./paths.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";

/* Class names a project builds at runtime, as `` `size-${size}` ``, which no
   file writes whole, so their rules go. Each start a file builds a name from
   is checked against the classes of each `css()` stylesheet: when the trim
   removed a selector naming a class that starts with it, a notice names the
   class and the `keep` entry that brings it back. A class no file shows can
   still keep its rule, as `.prose .tone-red` under a `keep` of `.prose *`, or
   `:is(.tone-red, .card)` while `card` is found, so the notice asks the trim
   what it removed rather than which classes were not found. A package source writes only the classes it is
   asked about, so no list of what it left out exists to check. */

// The classes listed in full in a notice and its `keep` entry; past this, a few as examples, and a pattern.
const LISTED = 8;
// The files named for one start; past this, a count.
const FILES = 2;

/** `name` as a `keep` entry reads it, with a backslash before each character the entry's grammar reserves, as `w-\[10px\]`. */
export function keepName(name: string): string {
  return name.replace(/[\\#[\]>+~,(){}"']/g, "\\$&");
}

/** Each start of a class name built at runtime, with the files that build it, each with the words it writes. */
export type Built = Map<string, Map<string, ReadonlySet<string>>>;

const NO_WORDS: ReadonlySet<string> = new Set();

/**
 * Adds what `file` builds at runtime to `built`, with `words`, the runs of class-role text the file
 * writes, as `secondary` in `variant = "secondary"`, which a notice suggests first.
 */
export function addBuilt(
  built: Built,
  file: string,
  prefixes: Iterable<string> | undefined,
  words: ReadonlySet<string> = NO_WORDS,
): void {
  for (const prefix of prefixes ?? []) {
    let files = built.get(prefix);

    if (files === undefined) {
      files = new Map();
      built.set(prefix, files);
    }
    files.set(file, words);
  }
}

/**
 * A notice for each start of a class name the project builds at runtime whose classes, in a `css()`
 * stylesheet, lost rules: `found` holds each source's classes found, `inside` the names `keep` keeps
 * everything inside of, and files are named relative to `cwd`, as `paths` reads them.
 */
export function builtNotices(
  built: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>,
  sources: readonly Source[],
  found: ReadonlyMap<Source, ReadonlySet<string>>,
  inside: Inside | undefined,
  cwd: string,
  paths: Paths,
): string[] {
  const notices: string[] = [];
  // The classes named by a selector the trim removed, per stylesheet, read once and only when needed.
  const removed = new Map<Source, Set<string>>();
  const removedFrom = (source: Source): Set<string> => {
    let names = removed.get(source);

    if (names === undefined) {
      names = new Set();
      removed.set(source, names);
      stylesheetOf(source)!.cssFor(found.get(source) ?? new Set(), inside, (_selector, _missing, resolved) => {
        for (const name of namesIn(resolved, true)) {
          if (name.role === "class") {
            names!.add(name.name);
          }
        }
      });
    }

    return names;
  };

  /* One notice for starts that overlap, as "d-" and "d-md-", under the
     shortest, whose classes hold the others': a start sorts before each that
     begins with it. */
  const groups = new Map<string, string[]>();

  for (const prefix of [...built.keys()].toSorted()) {
    const shorter = [...groups.keys()].find((each) => prefix.startsWith(each));

    if (shorter === undefined) {
      groups.set(prefix, [prefix]);
    } else {
      groups.get(shorter)!.push(prefix);
    }
  }

  for (const [prefix, starts] of groups) {
    const files = new Set(starts.flatMap((start) => [...built.get(start)!.keys()]));
    const dropped = new Set<string>();

    for (const source of sources) {
      const stylesheet = stylesheetOf(source);
      const kept = found.get(source);

      for (const name of stylesheet === undefined ? [] : stylesheet.classes()) {
        if (
          name.length > prefix.length &&
          name.startsWith(prefix) &&
          kept?.has(name) !== true &&
          removedFrom(source).has(name)
        ) {
          dropped.add(name);
        }
      }
    }
    if (dropped.size > 0) {
      notices.push(
        noticeOf(prefix, ranked([...dropped], starts, built), [...files], (file) => paths.relative(cwd, file)),
      );
    }
  }

  return notices;
}

/* `dropped` in the order a notice suggests them: first each whose rest a file
   that builds the start writes, as `secondary` beside `"btn-" + variant`, the
   class the code most likely builds, then the others, each part by name. Of
   starts that overlap, each file's own counts, so `"d-md-" + size` with
   `size = "none"` suggests `d-md-none`, not `d-none`. */
function ranked(
  dropped: readonly string[],
  starts: readonly string[],
  built: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>,
): string[] {
  const isWritten = (name: string): boolean =>
    starts.some(
      (start) =>
        name.startsWith(start) && [...built.get(start)!.values()].some((words) => words.has(name.slice(start.length))),
    );
  const sorted = dropped.toSorted();

  return [...sorted.filter(isWritten), ...sorted.filter((name) => !isWritten(name))];
}

function noticeOf(
  prefix: string,
  dropped: readonly string[],
  files: readonly string[],
  relative: (file: string) => string,
): string {
  const named = files
    .map((file) => relative(file).replaceAll("\\", "/") || file)
    .toSorted()
    .slice(0, FILES);
  const where =
    files.length > FILES
      ? `${named.join(", ")}, and ${files.length - FILES} more ${files.length - FILES === 1 ? "file" : "files"}`
      : named.join(" and ");
  const rest = dropped.map((name) => name.slice(prefix.length));
  const isListed = dropped.length <= LISTED && rest.every((part) => !/\s/.test(part));
  const classes = isListed
    ? dropped.map((name) => `.${name}`).join(", ")
    : `${dropped.length} classes, as ${dropped
        .slice(0, 3)
        .map((name) => `.${name}`)
        .join(", ")}`;
  const entryOf = (parts: readonly string[]): string =>
    JSON.stringify(
      parts.length === 1
        ? `.${keepName(prefix + parts[0]!)}`
        : `.${keepName(prefix)}{${parts.map(keepName).join(",")}}`,
    );
  const said =
    `${where} ${files.length === 1 ? "builds" : "build"} class names that start with "${prefix}" at runtime, ` +
    `and no file writes ${classes} whole, so their rules were dropped. `;

  if (isListed) {
    return `${said}If the code can build them, add them to keep, as ${entryOf(rest)}.`;
  }

  /* A pattern keeps every class of the start, which a project that builds a
     few of them pays for in each one it never builds, so the notice asks for
     the classes the code builds, and gives the pattern last, with its count. */
  const examples = rest.filter((part) => !/\s/.test(part)).slice(0, 3);
  const pattern = `/^${prefix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/`;

  return (
    said +
    (examples.length === 0 ? "" : `If the code builds some of them, add those to keep, as ${entryOf(examples)}; `) +
    `${examples.length === 0 ? "T" : "t"}he pattern ${pattern} keeps all ${dropped.length}, so add it only if the code can build any of them.`
  );
}

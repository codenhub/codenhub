import path from "node:path";

import { type Source, stylesheetOf } from "./source.ts";

/* Class names a project builds at runtime, as `` `size-${size}` ``, which no
   file writes whole, so their rules go. Each start a file builds a name from
   is checked against the classes of each `css()` stylesheet: when rules of
   classes that start with it were dropped, a notice names them and the `keep`
   entry that brings them back. A package source writes only the classes it is
   asked about, so no list of what it left out exists to check. */

// The classes listed in full in a notice and its `keep` entry; past this, a pattern.
const LISTED = 8;
// The files named for one start; past this, a count.
const FILES = 2;

/** Each start of a class name built at runtime, with the files that build it. */
export type Built = Map<string, Set<string>>;

/** Adds what `file` builds at runtime to `built`. */
export function addBuilt(built: Built, file: string, prefixes: Iterable<string> | undefined): void {
  for (const prefix of prefixes ?? []) {
    let files = built.get(prefix);

    if (files === undefined) {
      files = new Set();
      built.set(prefix, files);
    }
    files.add(file);
  }
}

/**
 * A notice for each start of a class name the project builds at runtime whose classes, in a `css()`
 * stylesheet, lost their rules: `found` holds each source's classes found, and files are named
 * relative to `cwd`.
 */
export function builtNotices(
  built: ReadonlyMap<string, ReadonlySet<string>>,
  sources: readonly Source[],
  found: ReadonlyMap<Source, ReadonlySet<string>>,
  cwd: string,
): string[] {
  const notices: string[] = [];

  for (const prefix of [...built.keys()].toSorted()) {
    const dropped = new Set<string>();

    for (const source of sources) {
      const stylesheet = stylesheetOf(source);
      const kept = found.get(source);

      for (const name of stylesheet === undefined ? [] : stylesheet.classes()) {
        if (name.length > prefix.length && name.startsWith(prefix) && kept?.has(name) !== true) {
          dropped.add(name);
        }
      }
    }
    if (dropped.size > 0) {
      notices.push(noticeOf(prefix, [...dropped].toSorted(), [...built.get(prefix)!], cwd));
    }
  }

  return notices;
}

function noticeOf(prefix: string, dropped: readonly string[], files: readonly string[], cwd: string): string {
  const named = files
    .map((file) => path.relative(cwd, file).replaceAll("\\", "/") || file)
    .toSorted()
    .slice(0, FILES);
  const where =
    files.length > FILES
      ? `${named.join(", ")}, and ${files.length - FILES} more ${files.length - FILES === 1 ? "file" : "files"}`
      : named.join(" and ");
  const rest = dropped.map((name) => name.slice(prefix.length));
  const isListed = dropped.length <= LISTED && rest.every((part) => /^[^\s{},\\]+$/.test(part));
  const classes = isListed
    ? dropped.map((name) => `.${name}`).join(", ")
    : `${dropped.length} classes, as ${dropped
        .slice(0, 3)
        .map((name) => `.${name}`)
        .join(", ")}`;
  const entry = isListed
    ? JSON.stringify(rest.length === 1 ? `.${dropped[0]}` : `.${prefix}{${rest.join(",")}}`)
    : `/^${prefix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/`;

  return (
    `${where} ${files.length === 1 ? "builds" : "build"} class names that start with "${prefix}" at runtime, ` +
    `and no file writes ${classes} whole, so their rules were dropped. ` +
    `If the code can build them, add them to keep, as ${entry}.`
  );
}

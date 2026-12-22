/* Why a rule a build kept stayed: the names it needed and where each came
   from, which `frisket why` prints and the report's `kept` lists, so the two
   agree ([design](../../docs/internal/design.md#the-report)). */

import type { ModuleReads } from "../modules.ts";
import { camelCaseOf } from "../modules.ts";
import {
  ALWAYS,
  type ClassSet,
  classSelector,
  type Found,
  freeFrom,
  missingFrom,
  namesIn,
  Resolved,
  type SelectorName,
  SET_BY_BROWSER,
} from "../trim.ts";
import { shownByKeep } from "./keep.ts";

/** A name a kept selector needed, as a selector writes it, and why it is there, as `from index.html`. */
export interface KeptName {
  readonly name: string;
  readonly reason: string;
}

/** A selector a build kept, as the report lists it: its source, the selector as written, and what kept it. */
export interface KeptSelector {
  readonly source: string;
  readonly selector: string;
  /** The `frisket keep` comment that kept it, with its file and line; the names are then not listed. */
  readonly keptBy: string | null;
  /** Each name it needed and why it is there; none when it needs no name, as `*` or `:root`. */
  readonly names: readonly KeptName[];
}

/** How many files a list names before it counts the rest. */
export const FILES_SHOWN = 3;
// The components a line names before it counts the rest.
const COMPONENTS_SHOWN = 3;

/** A name as a selector writes it, as the report lists it. */
export function markOf({ role, name }: SelectorName): string {
  if (role === "class") {
    return classSelector(name);
  }
  if (role === "id") {
    return `#${name}`;
  }

  return role === "attribute" ? `[${name}]` : name;
}

/** Why a name needs no file: an element every page holds, or an attribute the browser sets. */
export function alwaysThere({ role, name }: SelectorName): string | undefined {
  if (role === "element" && ALWAYS.has(name)) {
    return "is on every page";
  }

  return role === "attribute" && SET_BY_BROWSER.has(name) ? "is set by the browser" : undefined;
}

/** The components the project renders, as a line names them: `<Image>, <Link>`. */
export function renderedOf(components: readonly string[]): string {
  const shown = components.slice(0, COMPONENTS_SHOWN).map((component) => `<${component}>`);
  const more = components.length - COMPONENTS_SHOWN;

  return more > 0 ? `${shown.join(", ")}, and ${more} more` : shown.join(", ");
}

/** The first `shown` of `files`, then how many more of the `count` there are. */
export function listed(files: readonly string[], shown = FILES_SHOWN, count = files.length): string {
  const more = count - Math.min(shown, files.length);

  return `${files.slice(0, shown).join(", ")}${more > 0 ? ` and ${more} more file${more === 1 ? "" : "s"}` : ""}`;
}

/**
 * Of `importers`, the files that import a CSS module, each named as a reason names it, those that
 * read the class `name`, by its own name, in camelCase, or by using the whole object.
 */
export function importersReading(
  name: string,
  importers: readonly { readonly file: string; readonly reads: ModuleReads }[],
): string[] {
  return importers
    .filter(({ reads }) => reads === "all" || reads.has(name) || reads.has(camelCaseOf(name)))
    .map(({ file, reads }) => (reads === "all" ? `${file} (the whole object)` : file));
}

/* The `keep` entries, each read once, for the entry that supplies a name, as
   the configuration writes it. */
export class KeepEntries {
  readonly #entries: readonly (
    | { readonly pattern: RegExp; readonly written: string }
    | { readonly shown: ReturnType<typeof shownByKeep>; readonly written: string; readonly entry: string }
  )[];

  constructor(entries: readonly (string | RegExp)[]) {
    this.#entries = entries.map((entry) => {
      if (Object.prototype.toString.call(entry) === "[object RegExp]") {
        const pattern = entry as RegExp;

        return { pattern: new RegExp(pattern.source, pattern.flags.replaceAll(/[gy]/g, "")), written: String(entry) };
      }

      return {
        shown: shownByKeep([entry], "keep"),
        written: JSON.stringify(entry),
        entry: entry as string,
      };
    });
  }

  /* The entry that supplies `name`; a pattern only when `isPatternKept`, since
     a pattern keeps no package source's class. */
  entryOf(name: SelectorName, isPatternKept: boolean): string | undefined {
    const marked = name.role === "element" ? `<${name.name}` : name.role === "id" ? `#${name.name}` : `[${name.name}`;

    for (const each of this.#entries) {
      if ("pattern" in each) {
        if (isPatternKept && each.pattern.test(name.name)) {
          return each.written;
        }
      } else if (name.role === "class" ? each.shown.classes.has(name.name) : each.shown.names.has(marked)) {
        return each.written;
      }
    }

    return undefined;
  }

  /* The first entry with " *" that frees the end of `resolved`, as written, and
     where that end starts in its text; none for a nested selector too long to write out. */
  insideEntryOf(selector: string | Resolved): { entry: string; text: string; end: number } | undefined {
    if (!this.#entries.some((each) => "shown" in each && each.shown.inside.size > 0)) {
      return undefined;
    }
    if (selector instanceof Resolved && !selector.isWritable) {
      return undefined;
    }

    const resolved = typeof selector === "string" ? selector : selector.text;

    for (const each of this.#entries) {
      if ("shown" in each && each.shown.inside.size > 0) {
        const end = freeFrom(resolved, each.shown.inside);

        if (end !== undefined) {
          return { entry: each.written, text: resolved, end };
        }
      }
    }

    return undefined;
  }
}

/** What {@link neededNames} reads about a kept selector's source and the project. */
export interface NeededOf {
  /** The source, as the reasons name it. */
  readonly source: string;
  /** Whether it is a `css()` stylesheet, whose classes a `keep` pattern keeps; a package source's it does not. */
  readonly isStylesheet: boolean;
  /** Whether it keeps the rules whose elements and attributes alone no file shows, since the project renders components. */
  readonly isKeepingRendered: boolean;
  readonly found: Found;
  readonly keep: KeepEntries;
  /** The components the project's files render, as `Link`, sorted. */
  readonly components: readonly string[];
  /** Whether a file the scan read shows the class. */
  hasClass(name: string): boolean;
  /** The files that import the source, a CSS module, and read the class, as the reason names them. */
  importersReading(name: string): readonly string[];
  /** The files that show the name, as the reason names them after `from`, or nothing when none does. */
  filesShowing(name: SelectorName): string | undefined;
}

/** Why each name `resolved`, a selector its source kept, as it matches, needed is there. */
export function neededNames(resolved: string | Resolved, of: NeededOf): KeptName[] {
  const { keep, isStylesheet } = of;
  const present: ClassSet = {
    has: (name) => of.hasClass(name) || keep.entryOf({ role: "class", name }, isStylesheet) !== undefined,
  };
  const lacking = new Set(missingFrom(resolved, present, of.found));
  const inside = keep.insideEntryOf(resolved);
  // The names after a compound a `keep` entry such as ".prose *" names, which the rule did not need.
  const freed = new Set(inside === undefined ? [] : namesIn(inside.text.slice(inside.end)).map(markOf));

  return namesIn(resolved).flatMap((name) => {
    const mark = markOf(name);
    const importers = name.role === "class" ? of.importersReading(name.name) : [];

    if (importers.length > 0) {
      return [{ name: mark, reason: `read in ${listed(importers)}` }];
    }
    if (lacking.has(mark)) {
      return [
        {
          name: mark,
          reason:
            of.isKeepingRendered && (name.role === "element" || name.role === "attribute")
              ? `kept, since the project renders components, as ${renderedOf(of.components)}, which may render it`
              : `kept by ${of.source}`,
        },
      ];
    }

    const files = of.filesShowing(name);
    const entry =
      files === undefined
        ? (keep.entryOf(name, name.role !== "class" || isStylesheet) ?? (freed.has(mark) ? inside!.entry : undefined))
        : undefined;
    const from = files === undefined ? entry && `from keep ${entry}` : `from ${files}`;
    const reason = from ?? alwaysThere(name);

    // A name of an `:is()` branch that did not match, which the rule did not need.
    return reason === undefined ? [] : [{ name: mark, reason }];
  });
}

/* `frisket why`: what a build decided about the rules that name one name, or
   about one whole selector, and why. [Design](../docs/internal/design.md#why-a-rule-stayed-or-went)
   settles what it says. */

import path from "node:path";

import { addBuilt, type Built, keepName } from "./built.ts";
import { findClasses, findTokenClasses } from "./classes.ts";
import { type Candidates, NO_CANDIDATES, type Shown } from "./core/claims.ts";
import type { LostRule } from "./core/components.ts";
import { shownByKeep } from "./core/keep.ts";
import { camelCaseOf, type ModuleReads } from "./modules.ts";
import { type LanguageTable, type Reading, readBuiltIn } from "./readers.ts";
import type { DroppedSelector } from "./report.ts";
import {
  ALWAYS,
  type ClassSet,
  classSelector,
  type Found,
  freeFrom,
  IDENT,
  missingFrom,
  namesIn,
  type SelectorName,
  SET_BY_BROWSER,
  unescapeIdent,
} from "./trim.ts";

/** What `frisket why` asks about: one name, or a whole selector. */
export type Query =
  | { readonly kind: "name"; readonly name: SelectorName }
  | { readonly kind: "selector"; readonly selector: string };

const ELEMENT = /^[a-z][\w-]*$/i;
const ATTRIBUTE = /^\[\s*([a-z_][\w:.-]*)\s*\]$/i;
// How many files a name's line lists before it counts the rest.
const FILES_SHOWN = 3;

const NOT_A_QUERY = 'write one name, as in .card, or quote a whole selector, as in ".nav .dropdown-menu".';

/**
 * The query `raw` writes: one name as a selector writes it, with its escapes read, as in `keep`,
 * or else a whole selector.
 */
export function parseQuery(raw: string | undefined): Query {
  const query = raw?.trim() ?? "";

  if (query === "") {
    throw new Error('missing query; run "frisket why .card".');
  }

  const marked = /^([.#])(.*)$/s.exec(query);
  const ident = marked === null ? undefined : IDENT.exec(marked[2]!)?.[0];
  const attribute = ATTRIBUTE.exec(query)?.[1];

  if (marked !== null && ident === marked[2]) {
    return { kind: "name", name: { role: marked[1] === "." ? "class" : "id", name: unescapeIdent(ident) } };
  }
  if (ELEMENT.test(query)) {
    return { kind: "name", name: { role: "element", name: query.toLowerCase() } };
  }
  if (attribute !== undefined) {
    return { kind: "name", name: { role: "attribute", name: attribute.toLowerCase() } };
  }
  if (!isBalanced(query)) {
    throw new Error(`the query ${JSON.stringify(query)} is not a name or a selector; ${NOT_A_QUERY}`);
  }

  return { kind: "selector", selector: query };
}

// Whether every bracket and quote in `selector` closes, and it holds no block or declaration.
function isBalanced(selector: string): boolean {
  const open: string[] = [];
  const closing: Record<string, string> = { "(": ")", "[": "]" };

  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!;

    if (char === "\\") {
      i++;
    } else if (char === '"' || char === "'") {
      const end = selector.indexOf(char, i + 1);

      if (end === -1) {
        return false;
      }
      i = end;
    } else if (char in closing) {
      open.push(closing[char]!);
    } else if (char === ")" || char === "]") {
      if (open.pop() !== char) {
        return false;
      }
    } else if ("{};".includes(char)) {
      return false;
    }
  }

  return open.length === 0;
}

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

/** What one file the scan read showed. */
export interface FileShown {
  /** The file, as the scan named it. */
  readonly file: string;
  /** The text the scan read, or nothing when it reused what the file showed, and the file gets no line. */
  readonly text: string | undefined;
  readonly shown: Shown;
  /** Whether it shows the queried class, which no source claims, so the scan did not look for it. */
  readonly showsUnclaimed: boolean;
}

/**
 * Whether a file shows `query`'s class, which no source claims, so the scan did not count it.
 * `candidates` is what the scan read in the file, and `shown` what it found there once the sources
 * claimed those words. Only the queried class is added to what counts, so the file's other words
 * split as they did in the scan.
 */
export function showsUnclaimed(query: Query, candidates: Candidates, shown: Shown): boolean {
  if (query.kind !== "name" || query.name.role !== "class" || candidates === NO_CANDIDATES) {
    return false;
  }

  const { name } = query.name;
  const known: ClassSet = { has: (word) => word === name || shown.classes.has(word) };

  return (
    !shown.classes.has(name) &&
    [...candidates.tokens].some((token) => [...findTokenClasses(token, known)].includes(name))
  );
}

// Whether `reading` shows `name` in its role, a class counting when it is `name` or among `classes`.
function showsIn(reading: Reading, { role, name }: SelectorName, classes: ReadonlySet<string>): boolean {
  if (role === "class") {
    const known: ClassSet = { has: (word) => word === name || classes.has(word) };

    return [...findClasses(reading.classText.join("\n"), known)].includes(name);
  }
  if (role === "element") {
    return reading.elements.has(name);
  }
  if (role === "id") {
    return reading.ids.has(name);
  }

  return [...reading.attributes].some((attribute) => attribute.toLowerCase() === name);
}

/** What a source wrote, after trimming, and what it removed. */
export interface SourceOutcome {
  readonly name: string;
  /** Whether it is a `css()` stylesheet, whose classes a `keep` pattern keeps; a package source's it does not. */
  readonly isStylesheet: boolean;
  /** Each selector it kept, as written and as it matches, and the `frisket keep` comment that kept it, with its line. */
  readonly kept: readonly { readonly selector: string; readonly resolved: string; readonly comment?: string }[];
  readonly dropped: readonly DroppedSelector[];
  /** Whether it keeps the rules whose elements and attributes alone no file shows, as the project's own stylesheet does when its files render components. */
  readonly isKeepingRendered?: boolean;
  /** What a package's stylesheet or source dropped only for elements and attributes no file shows, which a component may render. */
  readonly lost?: readonly LostRule[];
  /** For a CSS module, each file that imports it and the classes it reads, `"all"` when it uses the whole object. */
  readonly importers?: readonly { readonly file: string; readonly reads: ModuleReads }[];
}

/** What a build decided, for `explain` to answer from. */
export interface Evidence {
  readonly cwd: string;
  /** Every file the scan read, in the order it read them. */
  readonly files: readonly FileShown[];
  /** The configuration's `keep`. */
  readonly keep: readonly (string | RegExp)[];
  /** How the scan read each file, by its name's ending. */
  readonly languages: LanguageTable;
  readonly found: Found;
  /** The names of the sources that claim a class. */
  readonly claimants: (name: string) => readonly string[];
  /** What each source that claims a class says it does, as `kit: margin-top 1rem`. */
  readonly descriptions?: (name: string) => readonly string[];
  readonly sources: readonly SourceOutcome[];
  /** The components the project's files render, as `Link`, sorted. */
  readonly components?: readonly string[];
}

// The components a line names before it counts the rest.
const COMPONENTS_SHOWN = 3;

// The components the project renders, as a line names them: `<Image>, <Link>`.
function renderedOf(components: readonly string[]): string {
  const shown = components.slice(0, COMPONENTS_SHOWN).map((component) => `<${component}>`);
  const more = components.length - COMPONENTS_SHOWN;

  return more > 0 ? `${shown.join(", ")}, and ${more} more` : shown.join(", ");
}

/** What `frisket why` found for the name it was asked about, as `--json` writes it. */
export interface NameAnswer {
  /** The name as a selector writes it, as `.card`, `table`, `#main`, or `[data-state]`. */
  readonly name: string;
  /** Up to three files that show it, each as `file:line` when the line is known. */
  readonly foundIn: readonly string[];
  /** How many more files show it. */
  readonly moreFiles: number;
  /** The `keep` entry that keeps it, as the configuration writes it. */
  readonly keep: string | null;
  /** For a class, each CSS module it is read from, with the files that read it. */
  readonly readFrom: readonly { readonly source: string; readonly files: readonly string[] }[];
  /** Why it needs no file, as for an element every page holds. */
  readonly always: string | null;
  /** For a class no file shows, each file that builds class names its name starts with. */
  readonly built: readonly string[];
  /** For a class, the sources that claim it, and what each says it does. */
  readonly claimedBy: readonly string[];
  readonly descriptions: readonly string[];
}

/** One selector naming what `frisket why` was asked about, and whether the build kept it. */
export interface SelectorAnswer {
  readonly source: string;
  readonly selector: string;
  readonly kept: boolean;
  /** The `frisket keep` comment that kept it, with its file and line. */
  readonly keptBy: string | null;
  /** For a selector kept, why each name it needs is there, as `from app/views/index.html:3`. */
  readonly names: readonly { readonly name: string; readonly reason: string }[];
  /** For a selector dropped, the names no file shows; empty when it can never match. */
  readonly missing: readonly string[];
  /**
   * For a package's selector dropped only for elements or attributes no file shows, while the
   * project renders components, which may render them: the components, and the `keep` entries
   * that bring it back.
   */
  readonly reason: string | null;
}

/** What `frisket why` answers for `query`, from which its lines are written. */
export interface WhyAnswer {
  /** For a name, where the project shows it; `null` for a whole selector. */
  readonly name: NameAnswer | null;
  readonly selectors: readonly SelectorAnswer[];
  /** When no selector names the query, what is said instead. */
  readonly unmatched: string | null;
}

/** What `frisket why` answers for `query`. */
export function answer(query: Query, evidence: Evidence): WhyAnswer {
  const where = new Where(evidence);
  const isAsked = (selector: string, resolved: string): boolean =>
    query.kind === "name"
      ? namesIn(resolved, true).some(({ role, name }) => role === query.name.role && name === query.name.name)
      : normalized(selector) === normalized(query.selector);
  const selectors: SelectorAnswer[] = [];

  for (const source of evidence.sources) {
    for (const { selector, resolved, comment } of source.kept) {
      if (isAsked(selector, resolved)) {
        selectors.push({
          source: source.name,
          selector,
          kept: true,
          keptBy: comment ?? null,
          names: comment === undefined ? where.needed(resolved, source) : [],
          missing: [],
          reason: null,
        });
      }
    }
    for (const { selector, missing } of source.dropped) {
      if (isAsked(selector, selector)) {
        const lost = source.lost?.find((rule) => rule.selector === selector);

        selectors.push({
          source: source.name,
          selector,
          kept: false,
          keptBy: null,
          names: [],
          missing,
          reason:
            lost === undefined
              ? null
              : `the project renders components, as ${renderedOf(evidence.components ?? [])}, which may render ${lost.names.join(", ")}; keep ${lost.names.map((name) => JSON.stringify(name)).join(", ")} brings the rule back`,
        });
      }
    }
  }

  return {
    name: query.kind === "name" ? where.describe(query.name) : null,
    selectors,
    unmatched:
      selectors.length > 0
        ? null
        : query.kind === "name"
          ? noName(query.name, evidence.sources)
          : noMatch(query.selector),
  };
}

/** The lines `frisket why` prints for `query`. */
export function explain(query: Query, evidence: Evidence): string[] {
  return linesOf(answer(query, evidence));
}

/** The lines `frisket why` prints for what it answered. */
export function linesOf({ name, selectors, unmatched }: WhyAnswer): string[] {
  const lines = name === null ? [] : nameLines(name);

  for (const { source, selector, kept, keptBy, names, missing, reason } of selectors) {
    if (kept) {
      lines.push(
        `${source}: ${selector} kept`,
        ...(keptBy === null ? names.map(({ name, reason }) => `  ${name} ${reason}`) : [`  kept by ${keptBy}`]),
      );
    } else {
      lines.push(
        `${source}: ${selector} dropped (${missing.length === 0 ? "can never match" : `missing ${missing.join(", ")}`})`,
        ...(reason === null ? [] : [`  ${reason}`]),
      );
    }
  }
  if (unmatched !== null) {
    lines.push(unmatched);
  }

  return lines;
}

// The lines describing one name: the files that show it, the `keep` entry, and for a class, its claimants.
function nameLines(answer: NameAnswer): string[] {
  const { name: mark, foundIn, moreFiles, keep, readFrom, always, built, claimedBy, descriptions } = answer;
  const lines: string[] = [];

  if (foundIn.length > 0) {
    lines.push(
      `${mark} found in ${foundIn.join(", ")}${moreFiles > 0 ? ` and ${moreFiles} more file${moreFiles === 1 ? "" : "s"}` : ""}`,
    );
  }
  if (keep !== null) {
    lines.push(`${mark} from keep ${keep}`);
  }
  for (const { source, files } of readFrom) {
    lines.push(`${mark} read from ${source} in ${listed(files)}`);
  }
  if (always !== null) {
    lines.push(`${mark} ${always}`);
  }
  if (lines.length === 0) {
    lines.push(`${mark} not found`, ...built);
  }
  if (claimedBy.length > 0) {
    lines.push(`Claimed by ${claimedBy.join(", ")}`, ...descriptions.map((line) => `  ${line}`));
  }

  return lines;
}

// Up to three files, then how many more.
function listed(files: readonly string[]): string {
  const more = files.length - FILES_SHOWN;

  return `${files.slice(0, FILES_SHOWN).join(", ")}${more > 0 ? ` and ${more} more file${more === 1 ? "" : "s"}` : ""}`;
}

/* For a name no stylesheet holds. A bare word reads as an element, so for one
   written as the class or id it names, as `dropdown-menu`, it says which of
   them a stylesheet holds. */
function noName(name: SelectorName, sources: readonly SourceOutcome[]): string {
  const said = `${markOf(name)} appears in no stylesheet`;

  if (name.role !== "element") {
    return `${said}.`;
  }

  // As the stylesheet writes it: the word was read as an element, in lowercase.
  const names = sources.flatMap((source) =>
    [...source.kept.map(({ resolved }) => resolved), ...source.dropped.map(({ selector }) => selector)].flatMap(
      (selector) => namesIn(selector, true),
    ),
  );
  const held = (["class", "id"] as const).flatMap((role) => {
    const found = names.find((each) => each.role === role && each.name.toLowerCase() === name.name);

    return found === undefined ? [] : [markOf(found)];
  });

  if (held.length === 0) {
    return `${said}.`;
  }

  return `${said}, as an element; ${held.join(" and ")} ${held.length === 1 ? "does, so ask about it" : "do, so ask about one of them"}, as in frisket why ${held[0]!.startsWith("#") ? `"${held[0]!}"` : held[0]!}.`;
}

/* A selector with its whitespace collapsed, and none around a combinator or a
   comma, so `.nav   >  .item` is `.nav>.item`. */
function normalized(selector: string): string {
  return selector
    .replaceAll(/\s+/g, " ")
    .replaceAll(/ ?([>+~,]) ?/g, "$1")
    .trim();
}

/* For a query with no whitespace, combinator, or bracket, as `md:flex`, that
   may be a class written as in markup, how to ask about the class. */
function noMatch(selector: string): string {
  const said = `No selector matches ${selector}.`;

  if (/[\s>+~,()[\]"'#]/.test(selector)) {
    return said;
  }

  const name = unescapeIdent(selector.replace(/^\./, ""));

  return `${said} To ask about the class ${name}, write '${classSelector(name)}'.`;
}

/* Where each name came from: the files that show it, with the line of each
   found by reading the file again, only for the files printed. */
class Where {
  readonly #evidence: Evidence;
  readonly #presentClasses: Set<string>;
  readonly #lines = new Map<string, number | undefined>();

  constructor(evidence: Evidence) {
    this.#evidence = evidence;
    this.#presentClasses = new Set(evidence.files.flatMap(({ shown }) => [...shown.classes]));
  }

  // Where the project shows one name: the files, the `keep` entry, and for a class, its claimants.
  describe(name: SelectorName): NameAnswer {
    const mark = markOf(name);
    const files = this.#filesShowing(name);
    const stylesheets = new Set(this.#evidence.sources.filter((source) => source.isStylesheet).map(({ name }) => name));
    const entry = this.#keepEntryOf(
      name,
      name.role !== "class" || this.#evidence.claimants(name.name).some((claimant) => stylesheets.has(claimant)),
    );
    const readFrom =
      name.role === "class"
        ? this.#evidence.sources.flatMap((source) => {
            const importers = this.#importersReading(name.name, source);

            return importers.length === 0 ? [] : [{ source: source.name, files: importers }];
          })
        : [];
    const always = alwaysThere(name) ?? null;
    const isFound = files.length > 0 || entry !== undefined || readFrom.length > 0 || always !== null;
    const claimedBy = name.role === "class" ? this.#evidence.claimants(name.name) : [];

    return {
      name: mark,
      foundIn: files.slice(0, FILES_SHOWN).map((file) => this.#at(file, name)),
      moreFiles: Math.max(0, files.length - FILES_SHOWN),
      keep: entry ?? null,
      readFrom,
      always,
      built: isFound ? [] : this.#builtLines(name),
      claimedBy,
      descriptions: claimedBy.length > 0 ? (this.#evidence.descriptions?.(name.name) ?? []) : [],
    };
  }

  // For a selector kept, where each name it needed came from, or that its source kept the class itself.
  needed(resolved: string, outcome: SourceOutcome): { name: string; reason: string }[] {
    const { name: source, isStylesheet } = outcome;
    const present: ClassSet = { has: (name) => this.#isClassPresent(name, isStylesheet) };
    const lacking = new Set(missingFrom(resolved, present, this.#evidence.found));
    const inside = this.#insideEntryOf(resolved);
    // The names after a compound a `keep` entry such as ".prose *" names, which the rule did not need.
    const freed = new Set(inside === undefined ? [] : namesIn(resolved.slice(inside.end)).map(markOf));

    return namesIn(resolved).flatMap((name) => {
      const mark = markOf(name);
      const importers = name.role === "class" ? this.#importersReading(name.name, outcome) : undefined;

      if (importers !== undefined && importers.length > 0) {
        return [{ name: mark, reason: `read in ${listed(importers)}` }];
      }
      if (lacking.has(mark)) {
        return [
          {
            name: mark,
            reason:
              outcome.isKeepingRendered === true && (name.role === "element" || name.role === "attribute")
                ? `kept, since the project renders components, as ${renderedOf(this.#evidence.components ?? [])}, which may render it`
                : `kept by ${source}`,
          },
        ];
      }

      const files = this.#filesShowing(name);
      const entry =
        files.length === 0
          ? (this.#keepEntryOf(name, name.role !== "class" || isStylesheet) ??
            (freed.has(mark) ? inside!.entry : undefined))
          : undefined;
      const from = files.length > 0 ? `from ${this.#at(files[0]!, name)}` : entry && `from keep ${entry}`;
      const reason = from ?? alwaysThere(name);

      // A name of an `:is()` branch that did not match, which the rule did not need.
      return reason === undefined ? [] : [{ name: mark, reason }];
    });
  }

  /* The files that import `source`, a CSS module, and read `name`, by its
     own name, in camelCase, or by using the whole object. */
  #importersReading(name: string, { importers = [] }: SourceOutcome): string[] {
    const files = importers
      .filter(({ reads }) => reads === "all" || reads.has(name) || reads.has(camelCaseOf(name)))
      .map(({ file, reads }) => {
        const shownAs = path.relative(this.#evidence.cwd, path.resolve(this.#evidence.cwd, file)).replaceAll("\\", "/");

        return reads === "all" ? `${shownAs} (the whole object)` : shownAs;
      });

    return files;
  }

  #isClassPresent(name: string, isPatternKept: boolean): boolean {
    return this.#presentClasses.has(name) || this.#keepEntryOf({ role: "class", name }, isPatternKept) !== undefined;
  }

  #filesShowing({ role, name }: SelectorName): FileShown[] {
    const marked = role === "element" ? `<${name}` : role === "id" ? `#${name}` : `[${name}`;

    return this.#evidence.files.filter(({ shown, showsUnclaimed: unclaimed }) =>
      role === "class" ? unclaimed || shown.classes.has(name) : shown.names.has(marked),
    );
  }

  // For a class not found, the files that build a class name its name starts with at runtime.
  #builtLines({ role, name }: SelectorName): string[] {
    if (role !== "class") {
      return [];
    }

    const built: Built = new Map();

    for (const { file, shown } of this.#evidence.files) {
      addBuilt(built, file, shown.prefixes);
    }

    return [...built]
      .filter(([prefix]) => name.length > prefix.length && name.startsWith(prefix))
      .toSorted(([a], [b]) => b.length - a.length)
      .map(([prefix, files]) => {
        const named = [...files.keys()]
          .map((file) =>
            path.relative(this.#evidence.cwd, path.resolve(this.#evidence.cwd, file)).replaceAll("\\", "/"),
          )
          .toSorted();
        const listed = named.slice(0, FILES_SHOWN).join(", ");
        const more = named.length - FILES_SHOWN;
        const where = more > 0 ? `${listed} and ${more} more file${more === 1 ? "" : "s"}` : listed;

        return (
          `${where} ${named.length === 1 ? "builds" : "build"} class names that start with ${JSON.stringify(prefix)} ` +
          `at runtime; if ${named.length === 1 ? "it builds" : "one builds"} this one, add ${JSON.stringify(`.${keepName(name)}`)} to keep`
        );
      });
  }

  // `file:line`, the file relative to the working directory, and the line where it first shows `name`.
  #at({ file, text, shown }: FileShown, name: SelectorName): string {
    const key = `${file}\n${name.role} ${name.name}`;

    if (!this.#lines.has(key)) {
      this.#lines.set(key, firstLineShowing(file, text, name, shown.classes, this.#evidence.languages));
    }

    const line = this.#lines.get(key);
    const shownAs = path.relative(this.#evidence.cwd, path.resolve(this.#evidence.cwd, file)).replaceAll("\\", "/");

    return line === undefined ? shownAs : `${shownAs}:${line}`;
  }

  // The first `keep` entry with " *" that frees the end of `resolved`, as written, and where that end starts.
  #insideEntryOf(resolved: string): { entry: string; end: number } | undefined {
    for (const entry of this.#evidence.keep) {
      if (typeof entry !== "string") {
        continue;
      }

      const end = freeFrom(resolved, shownByKeep([entry], "keep").inside);

      if (end !== undefined) {
        return { entry: JSON.stringify(entry), end };
      }
    }

    return undefined;
  }

  /* The `keep` entry that supplies `name`, as written in the configuration; a
     pattern only when `isPatternKept`, since a pattern keeps no package source's class. */
  #keepEntryOf(name: SelectorName, isPatternKept: boolean): string | undefined {
    const marked = name.role === "element" ? `<${name.name}` : name.role === "id" ? `#${name.name}` : `[${name.name}`;

    for (const entry of this.#evidence.keep) {
      if (Object.prototype.toString.call(entry) === "[object RegExp]") {
        const pattern = entry as RegExp;

        if (isPatternKept && new RegExp(pattern.source, pattern.flags.replaceAll(/[gy]/g, "")).test(name.name)) {
          return String(pattern);
        }
        continue;
      }

      const shown = shownByKeep([entry], "keep");

      if (name.role === "class" ? shown.classes.has(name.name) : shown.names.has(marked)) {
        return JSON.stringify(entry);
      }
    }

    return undefined;
  }
}

// Why a name needs no file: an element every page holds, or an attribute the browser sets.
function alwaysThere({ role, name }: SelectorName): string | undefined {
  if (role === "element" && ALWAYS.has(name)) {
    return "is on every page";
  }

  return role === "attribute" && SET_BY_BROWSER.has(name) ? "is set by the browser" : undefined;
}

/* The first line of `file`, whose text the scan read, by which it shows `name`: the shortest run of its
   first lines that, read alone, shows it. A reader never fails on cut text, and
   cut at a line end, no word is split. */
function firstLineShowing(
  file: string,
  text: string | undefined,
  name: SelectorName,
  classes: ReadonlySet<string>,
  languages: LanguageTable,
): number | undefined {
  // A reader of the project's may fail on cut text, so a file it reads gets no line.
  const shows = (cut: string) => {
    const reading = readBuiltIn(languages, file, cut);

    return reading !== undefined && showsIn(reading, name, classes);
  };

  if (text === undefined) {
    return undefined;
  }

  const ends = [...text.matchAll(/\r\n|\r|\n/g)].map((match) => match.index);

  ends.push(text.length);

  let low = 0;
  let high = ends.length - 1;

  if (!shows(text)) {
    return undefined;
  }
  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    if (shows(text.slice(0, ends[middle]))) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }

  return low + 1;
}

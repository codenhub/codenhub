import type { Edits } from "./positions.ts";

/* A stylesheet as a tree, and the tree-shaker over it: it keeps the rules that
   can match the classes a project uses.

   It reads any stylesheet, minified or hand-written, where every block is a
   style rule, a grouping at-rule that holds rules (`@layer`, `@media`,
   `@supports`), or an at-rule whose body is kept whole (`@property`,
   `@keyframes`). A nested rule stays in its parent's body as text, which
   `purge` parses again with the parent's selector. Parsing and writing a
   stylesheet back gives the same bytes, which `@codenhub/styles` holds on
   every stylesheet it ships, in `tests/integration/purge.test.ts`. */

/**
 * One piece of a stylesheet that {@link parse} reads: a `statement` such as an
 * `@import`, a `@layer` statement, or a comment, kept as its text; a `group`, an
 * at-rule that holds rules (`@media`, `@supports`, `@layer`, `@container`,
 * `@scope`, `@starting-style`), with its prelude and the nodes inside; or a
 * `block`, a style rule (`isRule`) or an at-rule whose body is kept whole, such
 * as `@keyframes` or `@property`.
 */
export type Node =
  | { kind: "statement"; text: string }
  | { kind: "group"; prelude: string; children: Node[] }
  | { kind: "block"; prelude: string; body: string; isRule: boolean };

const GROUPS = new Set(["@media", "@supports", "@layer", "@container", "@scope", "@starting-style"]);
/** How many levels a stylesheet nests: blocks, rules and at-rules alike, and on their own the selectors in one another's parentheses. */
export const MAX_DEPTH = 1000;
/** How many characters a nested selector may hold with its parents written in, as it matches. */
export const MAX_SELECTOR_LENGTH = 1_000_000;

const TOO_LONG = `a nested selector, with its parents written in, passes ${MAX_SELECTOR_LENGTH.toLocaleString("en-US")} characters`;

/**
 * A stylesheet that nests more than {@link MAX_DEPTH} levels deep, or whose nested selector, with its
 * parents written in, passes {@link MAX_SELECTOR_LENGTH} characters, with the line where it passes the limit.
 */
export class NestingError extends Error {
  readonly line: number;
  readonly #problem: string;

  constructor(line: number, problem = `nests more than ${MAX_DEPTH} levels deep`) {
    super(`line ${line}: ${problem}`);
    this.line = line;
    this.#problem = problem;
  }

  /** The error naming `file`, as other stylesheet errors do: `app.css:1002: …`. */
  in(file: string): Error {
    return new Error(`${file}:${this.line}: ${this.#problem}`, { cause: this });
  }
}

/* A nested selector that would pass MAX_SELECTOR_LENGTH, with where its rule's selector starts in
   the text the walk's tree was read from, which `locate` makes a line once the walk fails. */
class SelectorLengthError extends Error {
  readonly at: number;

  constructor(at: number) {
    super(TOO_LONG);
    this.at = at;
  }
}

/**
 * Runs `walk` over a tree read from text, where a nested selector that passes
 * {@link MAX_SELECTOR_LENGTH} characters fails as a {@link NestingError} on the line `lineOf` gives for
 * the offset of its rule, naming `file`, when given, as in `app.css:18: …`.
 */
export function locate<T>(walk: () => T, lineOf: (at: number) => number, file?: string): T {
  try {
    return walk();
  } catch (error) {
    if (!(error instanceof SelectorLengthError)) {
      throw error;
    }

    const nesting = new NestingError(lineOf(error.at), TOO_LONG);

    throw file === undefined ? nesting : nesting.in(file);
  }
}

export const IDENT = /^(?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-]|\P{ASCII})+/u;
/** The classes a project uses: anything that answers whether a class name is one of them. */
export interface ClassSet {
  has(name: string): boolean;
}

// The pseudo-classes whose argument is a list of selectors, any one of which may match.
const ANY_OF = new Set(["is", "where", "has"]);
/* The pseudo-classes and pseudo-elements whose argument is no selector, as
   `:lang(en)` or `:nth-child(2n+1)`, though `:nth-child()` and
   `:nth-last-child()` may end in one, after `of`. */
const NOT_SELECTOR =
  /^(?:lang|dir|nth-(?:last-)?(?:child|of-type|col)|state|part|highlight|active-view-transition-type|view-transition-(?:group|image-pair|old|new))$/i;
// The elements every page holds, which a selector never requires.
export const ALWAYS = new Set(["html", "body"]);
// The attributes the browser sets itself, as `open` on a `<details>` the reader opens, which no file need write.
export const SET_BY_BROWSER = new Set(["open"]);

/**
 * What a project's files show, in the roles other than a class's: element and
 * attribute names in lowercase, as HTML matches them, and ids.
 */
export interface Found {
  readonly elements: ClassSet;
  readonly ids: ClassSet;
  readonly attributes: ClassSet;
  /** The names everything inside of requires nothing, marked as in {@link Inside}. */
  readonly inside?: Inside;
}

/**
 * The names everything inside of is kept, as `keep: [".prose *"]` names them: each marked with
 * its role, as `.prose`, `<article`, `#cms`, and `[data-cms`, with element and attribute names in
 * lowercase. In a selector where a compound holding one is followed by a descendant or child
 * combinator, what comes after that combinator requires nothing.
 */
export type Inside = ReadonlySet<string>;

// Whether a selector's class, element, id, or attribute name is found. A role a judge leaves out requires nothing.
interface Judge {
  readonly class?: (name: string) => boolean;
  readonly element?: (name: string) => boolean;
  readonly id?: (name: string) => boolean;
  readonly attribute?: (name: string) => boolean;
  // The names after which, past a descendant or child combinator, nothing is required.
  readonly inside?: Inside;
  // Whether a `frisket keep` comment keeps what follows it whole, as in a `css()` stylesheet.
  readonly isReadingKeep?: boolean;
  // For a judge that records what is missing: forgets what was recorded since `at`, once an `:is()` matched without it.
  readonly forgetSince?: (at: number) => void;
  readonly recorded?: () => number;
  // For a judge that records: judges `selector` by `judgeIt` the first time, and each time after records what that recorded.
  readonly recall?: (selector: string, judgeIt: () => boolean) => boolean;
}

const byClasses = (used: ClassSet, inside?: Inside): Judge => ({ class: (name) => used.has(name), inside });

const byFound = (found: Found): Judge => ({
  inside: found.inside,
  element: (name) => ALWAYS.has(name.toLowerCase()) || found.elements.has(name.toLowerCase()),
  id: (name) => found.ids.has(name),
  attribute: (name) => SET_BY_BROWSER.has(name.toLowerCase()) || found.attributes.has(name.toLowerCase()),
});

// An attribute selector's name, as `data-state` in `[data-state=open]`, after any namespace prefix, as `xlink|` or `*|`.
function attributeName(inside: string): string | undefined {
  const name = inside.trimStart().replace(/^(?:\*|[\w-]+)?\|(?!=)/, "");
  const raw = IDENT.exec(name)?.[0];

  return raw === undefined ? undefined : unescapeIdent(raw);
}

/** Returns the index just past the string or comment that starts at `index`, or `index` when none does. */
function skipInert(css: string, index: number): number {
  const char = css[index];

  if (char === '"' || char === "'") {
    for (let i = index + 1; i < css.length; i++) {
      if (css[i] === "\\") {
        i++;
      } else if (css[i] === char) {
        return i + 1;
      }
    }

    return css.length;
  }

  if (char === "/" && css[index + 1] === "*") {
    const end = css.indexOf("*/", index + 2);

    return end === -1 ? css.length : end + 2;
  }

  return endOfUnquotedUrl(css, index);
}

/* The index just past an unquoted `url(…)` at `index`, or `index` when none
   starts there. CSS reads it as one token to its `)`, so a brace inside, as in an
   inline SVG, opens no block. A quoted one is a function holding a string. */
function endOfUnquotedUrl(css: string, index: number): number {
  // Every character a scan passes comes here, so the first is read before anything is sliced.
  if (
    (css[index] !== "u" && css[index] !== "U") ||
    !/^url\(\s*[^\s"')]/i.test(css.slice(index, index + 64)) ||
    /[\w\\-]/.test(css[index - 1] ?? "")
  ) {
    return index;
  }
  for (let i = index + 4; i < css.length; i++) {
    if (css[i] === "\\") {
      i++;
    } else if (css[i] === ")") {
      return i + 1;
    }
  }

  return css.length;
}

/** Returns the index of the first `stop` character at bracket depth zero from `from`, or `end` when there is none. */
function findTop(css: string, from: number, end: number, stop: string): number {
  let depth = 0;

  for (let i = from; i < end; i++) {
    const next = skipInert(css, i);

    if (next !== i) {
      i = next - 1;
      continue;
    }

    const char = css[i]!;

    if (char === "\\") {
      i++;
    } else if (depth === 0 && stop.includes(char)) {
      return i;
    } else if (char === "(" || char === "[" || char === "{") {
      depth++;
    } else if (char === ")" || char === "]" || char === "}") {
      depth--;
    }
  }

  return end;
}

/** Lines where blocks still open at the end of the original stylesheet began. */
export function unclosedBlockLines(css: string): number[] {
  const open: number[] = [];
  let start = 0;

  while (start < css.length) {
    const brace = findTop(css, start, css.length, "{}");

    if (css[brace] === "{") {
      open.push(brace);
    } else if (css[brace] === "}") {
      open.pop();
    }
    start = brace + 1;
  }

  // Count lines only for a malformed sheet, in source order even for nested blocks.
  let line = 1;
  let from = 0;

  return open.map((index) => {
    line += css.slice(from, index).split(/\r\n?|\n|\f/).length - 1;
    from = index;

    return line;
  });
}

/* Where `css` from `start` to `end` first nests more than MAX_DEPTH levels
   deep, or none: the `{` of a block inside more than MAX_DEPTH others, or the
   bracket of a prelude, as a selector, that opens one more than MAX_DEPTH deep
   in the same prelude. It reads brackets as `findTop` does, so a prelude is
   what `parse` reads as one, and a custom property's braces open no block. */
function tooDeepAt(css: string, start: number, end: number): number | undefined {
  let blocks = 0;
  // The brackets open since the last block opened, and where the prelude they stand in started.
  let brackets = 0;
  let from = start;
  // A bracket past the limit, which fails once its prelude opens a block.
  let past: number | undefined;

  for (let i = start; i < end; i++) {
    const next = skipInert(css, i);

    if (next !== i) {
      i = next - 1;
      continue;
    }

    const char = css[i]!;

    if (char === "\\") {
      i++;
    } else if (
      char === "(" ||
      char === "[" ||
      (char === "{" && (brackets > 0 || CUSTOM_PROPERTY.test(css.slice(from, Math.min(from + 256, i)))))
    ) {
      brackets++;
      if (brackets > MAX_DEPTH) {
        past ??= i;
      }
    } else if (brackets > 0 && (char === ")" || char === "]" || char === "}")) {
      brackets--;
    } else if (char === "{") {
      if (past !== undefined) {
        return past;
      }
      if (blocks > MAX_DEPTH) {
        return i;
      }
      blocks++;
      from = i + 1;
    } else if (brackets === 0 && (char === "}" || char === ";")) {
      blocks -= char === "}" && blocks > 0 ? 1 : 0;
      past = undefined;
      from = i + 1;
    }
  }

  return undefined;
}

/** The line of `css` that `index` falls on, counted as {@link unclosedBlockLines} counts it. */
export function lineAt(css: string, index: number): number {
  return css.slice(0, index).split(/\r\n?|\n|\f/).length;
}

/** Splits `text` at each `separator` outside brackets, strings, and comments, as a selector list at its commas. */
export function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let from = 0;

  while (from <= text.length) {
    const at = findTop(text, from, text.length, separator);

    parts.push(text.slice(from, at));
    from = at + 1;
  }

  return parts;
}

/**
 * Reads a stylesheet into a tree, a nested rule kept in its parent's body as
 * text. {@link serialize} writes it back to the same bytes. A stylesheet that
 * nests more than 1,000 levels deep fails, naming the line where it passes the
 * limit.
 *
 * @param css - The stylesheet.
 * @param start - Where to start reading, `0` by default.
 * @param end - Where to stop reading, the end of `css` by default.
 * @returns The stylesheet's top-level nodes, in order.
 */
export function parse(css: string, start = 0, end = css.length): Node[] {
  const at = tooDeepAt(css, start, end);

  if (at !== undefined) {
    throw new NestingError(lineAt(css, at));
  }

  return parseBetween(css, start, end);
}

/** {@link parse} of the stylesheet `file`, which a {@link NestingError} it fails with then names, as in `app.css:1002: …`. */
export function parseFile(file: string, css: string): Node[] {
  try {
    return parse(css);
  } catch (error) {
    throw error instanceof NestingError ? error.in(file) : error;
  }
}

function parseBetween(css: string, start: number, end: number): Node[] {
  const nodes: Node[] = [];
  let index = start;

  while (index < end) {
    /* A comment between rules, such as Tailwind's licence banner, is kept as it
       is rather than read as part of the next prelude, together with the
       whitespace before it: a package's own head follows the banner on a
       new line, and read into the prelude it hid the at-rule after it. */
    let comment = index;

    while (comment < end && /\s/.test(css[comment]!)) {
      comment++;
    }

    if (css.startsWith("/*", comment)) {
      const after = skipInert(css, comment);

      nodes.push({ kind: "statement", text: css.slice(index, after) });
      index = after;
      continue;
    }

    const open = CUSTOM_PROPERTY.test(css.slice(index, index + 256))
      ? findTop(css, index, end, ";")
      : findTop(css, index, end, "{;");

    if (open >= end || css[open] === ";") {
      nodes.push({ kind: "statement", text: css.slice(index, Math.min(open + 1, end)) });
      index = open + 1;
      continue;
    }

    const close = findTop(css, open + 1, end, "}");
    const prelude = css.slice(index, open);
    const atRule = /^\s*(@[\w-]+)/.exec(prelude)?.[1];

    if (atRule !== undefined && GROUPS.has(atRule)) {
      nodes.push({ kind: "group", prelude, children: parseBetween(css, open + 1, close) });
    } else {
      nodes.push({ kind: "block", prelude, body: css.slice(open + 1, close), isRule: atRule === undefined });
    }

    index = close + 1;
  }

  return nodes;
}

/**
 * Writes a tree back to CSS, minified as {@link parse} read it.
 *
 * @param nodes - The nodes to write, in order.
 * @returns The CSS.
 */
export function serialize(nodes: readonly Node[]): string {
  let css = "";

  for (const node of nodes) {
    if (node.kind === "statement") {
      css += node.text;
    } else if (node.kind === "group") {
      css += `${node.prelude}{${serialize(node.children)}}`;
    } else {
      css += `${node.prelude}{${node.body}}`;
    }
  }

  return css;
}

/** Writes the tree one declaration to a line, for `--no-minify`. */
export function format(nodes: readonly Node[], indent = ""): string {
  let css = "";

  for (const node of nodes) {
    if (node.kind === "statement") {
      const text = node.text.trim();

      if (text !== "") {
        css += `${indent}${text}\n`;
      }
    } else if (node.kind === "group") {
      css += `${indent}${node.prelude.trim()} {\n${format(node.children, `${indent}  `)}${indent}}\n`;
    } else {
      const prelude = node.isRule
        ? splitTop(node.prelude, ",")
            .map((selector) => selector.trim())
            .join(`,\n${indent}`)
        : node.prelude.trim();

      css += `${indent}${prelude} {\n`;
      css += formatBody(node.body, `${indent}  `);
      css += `${indent}}\n`;
    }
  }

  return css;
}

/* A body can mix declarations and blocks: a style rule's nested rules, and an
   at-rule kept whole's, as @page does with its margin boxes. Only a custom
   property's value may hold a `{` that opens no block. */
function formatBody(body: string, indent: string): string {
  let css = "";
  let start = 0;

  while (start < body.length) {
    if (/\s/.test(body[start]!) || body[start] === ";") {
      start++;
      continue;
    }
    if (body.startsWith("/*", start)) {
      const after = skipInert(body, start);

      css += `${indent}${body.slice(start, after)}\n`;
      start = after;
      continue;
    }

    const stop = body.startsWith("--", start) ? ";" : ";{";
    const end = findTop(body, start, body.length, stop);
    const text = body.slice(start, end);

    if (body[end] === "{") {
      const close = findTop(body, end + 1, body.length, "}");

      css += `${indent}${text.trim()} {\n`;
      css += formatBody(body.slice(end + 1, close), `${indent}  `);
      css += `${indent}}\n`;
      start = close + 1;
    } else {
      css += `${indent}${formatDeclaration(text)};\n`;
      start = end + 1;
    }
  }

  return css;
}

/* A custom property whose value is whitespace, as `--_d-holds-ink: ;`, holds a
   space, which Lightning CSS keeps when it minifies; trimmed whole, it became
   `--_d-holds-ink:;`, a property whose value is empty. Its value stays one space. */
function formatDeclaration(declaration: string): string {
  let trimmed = declaration.trim();
  const end = declaration.length - declaration.trimStart().length + trimmed.length;

  // A space after an odd run of backslashes is escaped, as in `--x:foo\ `: part of the value, so it stays.
  if (end < declaration.length && /(?:^|[^\\])(?:\\\\)*\\$/.test(trimmed)) {
    trimmed += declaration[end];
  }

  if (!trimmed.startsWith("--") && !hasNested(trimmed)) {
    const colon = findTop(trimmed, 0, trimmed.length, ":");

    if (colon < trimmed.length) {
      return `${trimmed.slice(0, colon).trimEnd()}: ${trimmed.slice(colon + 1).trimStart()}`;
    }
  }

  return trimmed.endsWith(":") && declaration.trimStart().length > trimmed.length ? `${trimmed} ` : trimmed;
}

/** The selector of the class `name`, escaped as Lightning CSS writes it: `2xl:flex` is `.\32 xl\:flex`. */
export function classSelector(name: string): string {
  // CSSOM, "serialize an identifier": a digit cannot start one, nor follow a leading dash.
  const lead = /^-?\d/.exec(name)?.[0] ?? "";
  const digit = lead.at(-1);
  const head = digit === undefined ? "" : `${lead.slice(0, -1)}\\${(0x30 + Number(digit)).toString(16)} `;

  return `.${head}${name.slice(lead.length).replace(/[^\w\-\u0080-\u{10ffff}]/gu, (char) => `\\${char}`)}`;
}

export function unescapeIdent(raw: string): string {
  return raw.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex: string | undefined, char: string) => {
    if (hex === undefined) {
      return char;
    }

    const code = Number.parseInt(hex, 16);

    // CSS Syntax 4.3.7: zero, a surrogate, or a code point past Unicode reads as U+FFFD.
    return code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff ? "�" : String.fromCodePoint(code);
  });
}

/**
 * Says whether a selector can match in markup whose classes are all in `used`.
 * Every class the selector requires has to be there. A class inside `:not()` is
 * never required, and of the selectors inside `:is()`, `:where()`, and `:has()`
 * one is enough. `onClass`, when given, is told every class name it reads. A
 * selector inside more than 1,000 parentheses fails, as {@link parse} does.
 */
export function canMatch(selector: string, used: ClassSet, onClass?: (name: string) => void): boolean {
  // The selector as the prelude of a rule, whose block is where a prelude too deep fails.
  const at = tooDeepAt(`${selector}{`, 0, selector.length + 1);

  if (at !== undefined) {
    throw new NestingError(lineAt(selector, at));
  }

  return matches(selector, byClasses(used), onClass);
}

/* What `matches` answered a judge that records nothing, for each selector it
   judged without `onClass` or `isThorough`, so a nested rule's parent, which
   every selector nested in it repeats inside `:is()`, is judged once rather
   than once for each level below it. */
const answers = new WeakMap<Judge, Map<string, boolean>>();

/* `isThorough` judges every name even once one is missing, so a judge that
   records sees them all. A judge that records keeps none of the names of a
   selector that can never match, since no name it lacks would make it match. */
function matches(selector: string, judge: Judge, onClass?: (name: string) => void, isThorough = false): boolean {
  if (onClass === undefined && isThorough && judge.recall !== undefined) {
    return judge.recall(selector, () => judged(selector, judge, undefined, true));
  }
  if (onClass !== undefined || isThorough || judge.recorded !== undefined) {
    return judged(selector, judge, onClass, isThorough);
  }

  const known = answers.get(judge);
  const answer = known?.get(selector);

  if (answer !== undefined) {
    return answer;
  }

  const isMatch = judged(selector, judge, undefined, false);

  if (known === undefined) {
    answers.set(judge, new Map([[selector, isMatch]]));
  } else {
    known.set(selector, isMatch);
  }

  return isMatch;
}

function judged(
  selector: string,
  judge: Judge,
  onClass: ((name: string) => void) | undefined,
  isThorough: boolean,
): boolean {
  const at = judge.recorded?.();
  const isMatch = matchesNames(selector, judge, onClass, isThorough);

  if (at !== undefined && !isMatch && excludesItself(selector)) {
    judge.forgetSince?.(at);
  }

  return isMatch;
}

function matchesNames(
  selector: string,
  judge: Judge,
  onClass: ((name: string) => void) | undefined,
  isThorough: boolean,
): boolean {
  const free = judge.inside === undefined || judge.inside.size === 0 ? undefined : freeFrom(selector, judge.inside);

  if (free !== undefined) {
    // What comes after requires nothing, though `onClass` still sees its classes.
    if (onClass !== undefined) {
      matches(selector.slice(free), {}, onClass);
    }

    return !excludesItself(selector) && matches(selector.slice(0, free), judge, onClass, isThorough);
  }

  let isMatch = !excludesItself(selector);
  const isStopping = onClass === undefined && !isThorough;

  if (!isMatch && isStopping) {
    return false;
  }

  for (let i = 0; i < selector.length; i++) {
    const next = skipInert(selector, i);

    if (next !== i) {
      i = next - 1;
      continue;
    }

    const char = selector[i];

    if (char === "\\") {
      i++;
    } else if (char === "[") {
      const close = findTop(selector, i + 1, selector.length, "]");
      const name = attributeName(selector.slice(i + 1, close));

      if (name !== undefined && judge.attribute !== undefined) {
        isMatch = judge.attribute(name) && isMatch;
      }
      i = close;
    } else if (char === "." || char === "#") {
      const raw = IDENT.exec(selector.slice(i + 1))?.[0];

      if (raw !== undefined) {
        const name = unescapeIdent(raw);
        const isFound = char === "." ? judge.class : judge.id;

        if (char === ".") {
          onClass?.(name);
        }
        if (isFound !== undefined) {
          isMatch = isFound(name) && isMatch;
        }
        i += raw.length;
      }
    } else if (char === ":") {
      const pseudo = /^::?([\w-]+)(\()?/.exec(selector.slice(i));

      if (pseudo?.[2] !== undefined) {
        const open = i + pseudo[0].length;
        const close = findTop(selector, open, selector.length, ")");
        const argument = selector.slice(open, close);
        const branches = splitTop(argument, ",");

        if (ANY_OF.has(pseudo[1]!)) {
          /* Every branch is read even after one matches, so `onClass` sees them
             all, in a loop rather than `map()`, so each level of a deeply nested
             parent takes fewer frames of the stack. */
          const at = judge.recorded?.();
          let isAnyMatch = false;

          for (const branch of branches) {
            isAnyMatch = matches(branch, judge, onClass, isThorough) || isAnyMatch;
          }
          isMatch &&= isAnyMatch;
          if (isAnyMatch && at !== undefined) {
            judge.forgetSince?.(at);
          }
        } else if (onClass !== undefined) {
          const of = NOT_SELECTOR.test(pseudo[1]!) ? /\sof\s/i.exec(argument) : undefined;
          const read = of === undefined ? branches : of === null ? [] : splitTop(argument.slice(of.index + 4), ",");

          for (const branch of read) {
            matches(branch, judge, onClass);
          }
        }

        i = close;
      } else if (pseudo !== null) {
        // A pseudo-class or pseudo-element's name, which is not an element's.
        i += pseudo[0].length - 1;
      }
    } else {
      const raw = IDENT.exec(selector.slice(i))?.[0];

      if (raw !== undefined) {
        i += raw.length - 1;

        // A namespace prefix, as `svg` in `svg|circle`, names no element.
        if (selector[i + 1] !== "|" && judge.element !== undefined) {
          isMatch = judge.element(unescapeIdent(raw)) && isMatch;
        }
      }
    }

    if (!isMatch && isStopping) {
      return false;
    }
  }

  return isMatch;
}

// The characters that start a combinator, or the whitespace around one.
const COMBINATOR = " \t\n\r\f>+~";

/* A selector's compounds at the top level, each with where it ends and the
   combinator after it: " " for a descendant, ">", "+", or "~", and "" for the last. */
function compoundsOf(selector: string): { text: string; end: number; combinator: string }[] {
  const compounds: { text: string; end: number; combinator: string }[] = [];
  let from = 0;

  while (from < selector.length) {
    const end = findTop(selector, from, selector.length, COMBINATOR);
    let combinator = "";
    let next = end;

    // Past the whitespace, comments, and combinator to the next compound.
    while (next < selector.length) {
      const char = selector[next]!;

      if (char === "/" && selector[next + 1] === "*") {
        next = skipInert(selector, next);
      } else if (/\s/.test(char)) {
        combinator ||= " ";
        next++;
      } else if (">+~".includes(char)) {
        combinator = char;
        next++;
      } else {
        break;
      }
    }
    if (end > from) {
      compounds.push({ text: selector.slice(from, end), end, combinator: next < selector.length ? combinator : "" });
    }
    from = Math.max(next, end + 1);
  }

  return compounds;
}

/**
 * Where the part of `selector` that requires something ends: the end of the first compound that
 * holds one of `inside`'s names and is followed by a descendant or child combinator, or none.
 */
export function freeFrom(selector: string, inside: Inside): number | undefined {
  return compoundsOf(selector).find(
    (compound) => (compound.combinator === " " || compound.combinator === ">") && holdsInside(compound.text, inside),
  )?.end;
}

/* Whether a compound holds one of `inside`'s names itself, or in an `:is()` or
   `:where()` one of whose selectors ends in a compound that does, as the
   `:is(.prose)` a nested rule's parent becomes. */
function holdsInside(compound: string, inside: Inside): boolean {
  for (let i = 0; i < compound.length; i++) {
    const next = skipInert(compound, i);

    if (next !== i) {
      i = next - 1;
      continue;
    }

    const char = compound[i]!;

    if (char === "\\") {
      i++;
    } else if (char === "[") {
      const close = findTop(compound, i + 1, compound.length, "]");
      const name = attributeName(compound.slice(i + 1, close));

      if (name !== undefined && inside.has(`[${name.toLowerCase()}`)) {
        return true;
      }
      i = close;
    } else if (char === "." || char === "#") {
      const raw = IDENT.exec(compound.slice(i + 1))?.[0];

      if (raw !== undefined) {
        if (inside.has(`${char}${unescapeIdent(raw)}`)) {
          return true;
        }
        i += raw.length;
      }
    } else if (char === ":") {
      const pseudo = /^::?([\w-]+)(\()?/.exec(compound.slice(i));

      if (pseudo?.[2] !== undefined) {
        const open = i + pseudo[0].length;
        const close = findTop(compound, open, compound.length, ")");

        if (
          (pseudo[1] === "is" || pseudo[1] === "where") &&
          splitTop(compound.slice(open, close), ",").some((branch) => {
            const last = compoundsOf(branch).at(-1);

            return last !== undefined && holdsInside(last.text, inside);
          })
        ) {
          return true;
        }
        i = close;
      } else if (pseudo !== null) {
        i += pseudo[0].length - 1;
      }
    } else {
      const raw = IDENT.exec(compound.slice(i))?.[0];

      if (raw !== undefined) {
        i += raw.length - 1;
        if (compound[i + 1] !== "|" && inside.has(`<${unescapeIdent(raw).toLowerCase()}`)) {
          return true;
        }
      }
    }
  }

  return false;
}

/* Whether a compound of the selector requires a simple selector its own
   `:not()` excludes, as `.btn:not(.btn,.primary)`, so no element matches it.
   Only an argument that is exactly one of the compound's simple selectors
   counts; the selectors inside `:is()` and the like are read by `canMatch`. */
function excludesItself(selector: string): boolean {
  let required = new Set<string>();
  let excluded: string[] = [];
  const isDead = (): boolean => excluded.some((argument) => required.has(argument));

  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!;
    const after = skipInert(selector, i);

    if (after !== i) {
      // A comment holds no selector, as `/*:not(.btn)*/` does not.
      i = after - 1;
      continue;
    }
    if (/[\s>+~,]/.test(char)) {
      // A combinator ends the compound, and a comma the selector.
      if (isDead()) {
        return true;
      }
      required = new Set();
      excluded = [];
      continue;
    }

    const start = i;

    if (char === "[") {
      i = findTop(selector, i + 1, selector.length, "]");
      required.add(selector.slice(start, i + 1));
    } else if (char === ":") {
      const pseudo = /^::?([\w-]+)(\()?/.exec(selector.slice(i));

      if (pseudo === null) {
        continue;
      }
      i += pseudo[0].length - 1;
      if (pseudo[2] !== undefined) {
        const close = findTop(selector, i + 1, selector.length, ")");

        if (pseudo[1] === "not") {
          excluded.push(...splitTop(selector.slice(i + 1, close), ",").map((argument) => argument.trim()));
        }
        i = close;
      }
    } else {
      const raw = IDENT.exec(selector.slice(char === "." || char === "#" ? i + 1 : i))?.[0];

      if (raw === undefined) {
        continue;
      }
      i += raw.length - (char === "." || char === "#" ? 0 : 1);
      // A namespace prefix, as `svg` in `svg|*`, names no element.
      if (!(selector[i + 1] === "|" && selector[i + 2] !== "=")) {
        required.add(selector.slice(start, i + 1));
      }
    }
  }

  return isDead();
}

/** Every class name a selector in the tree reads, required or not. */
export function classesOf(nodes: readonly Node[], names = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.kind === "group") {
      classesOf(node.children, names);
    } else if (node.kind === "block" && node.isRule) {
      canMatch(node.prelude, names, (name) => names.add(name));
      if (hasNested(node.body)) {
        classesOf(parse(node.body), names);
      }
    }
  }

  return names;
}

/** A selector as `@compose` copies it, and the classes it is copied for that it names outside `:not()`. */
export interface Nested {
  text: string;
  named: Set<string>;
}

/**
 * Each selector of `list` as `@compose` copies it for the classes `names`: each of them written as
 * `&`, inside `:not()` too, and, of each `:is()`, `:where()`, and `:has()`, only the selectors that
 * name one outside `:not()`, when one does. An `isNegated` list, read as inside `:not()`, names none.
 */
export function nestSelectors(list: string, names: ReadonlySet<string>, isNegated = false): Nested[] {
  return splitTop(list, ",").map((selector) => nestInSelector(selector, names, isNegated));
}

/* `list` as `nestSelectors` copies each selector, only those that name one of `names` when one does,
   unless it is `isWhole`, as another pseudo-class's argument, as `:not()`'s. */
function nestClass(list: string, names: ReadonlySet<string>, isNegated: boolean, isWhole = false): Nested {
  const selectors = nestSelectors(list, names, isNegated);
  const kept = selectors.filter((selector) => selector.named.size > 0);
  const named = new Set(kept.flatMap((selector) => [...selector.named]));

  return kept.length === 0 || isWhole
    ? { text: selectors.map(({ text }) => text).join(","), named }
    : { text: kept.map(({ text }) => text.trim()).join(","), named };
}

/**
 * An `@scope` rule's prelude, as `@compose` copies it for the classes `names`: its root as
 * {@link nestSelectors} copies a list, and its limit, after `to`, as one inside `:not()`. `named`
 * says which the root names.
 */
export function nestScope(prelude: string, names: ReadonlySet<string>): Nested {
  let text = "";
  // What precedes, comments blanked, so `to /* limit */ (` still reads as `to (`.
  let bare = "";
  const named = new Set<string>();

  for (let i = 0; i < prelude.length; i++) {
    const next = skipInert(prelude, i);

    if (next !== i) {
      text += prelude.slice(i, next);
      bare += " ";
      i = next - 1;
    } else if (prelude[i] === "(") {
      const close = findTop(prelude, i + 1, prelude.length, ")");
      const nested = nestClass(prelude.slice(i + 1, close), names, /\bto\s*$/i.test(bare));

      nested.named.forEach((name) => named.add(name));
      text += `(${nested.text}${prelude.slice(close, close + 1)}`;
      bare += "()";
      i = close;
    } else {
      text += prelude[i];
      bare += prelude[i];
    }
  }

  return { text, named };
}

// One complex selector as `nestSelectors` copies it.
function nestInSelector(selector: string, names: ReadonlySet<string>, isNegated: boolean): Nested {
  let text = "";
  const named = new Set<string>();

  for (let i = 0; i < selector.length; i++) {
    const next = skipInert(selector, i);

    if (next !== i) {
      text += selector.slice(i, next);
      i = next - 1;
      continue;
    }

    const char = selector[i]!;

    if (char === "\\") {
      text += selector.slice(i, i + 2);
      i++;
    } else if (char === "[") {
      const close = findTop(selector, i + 1, selector.length, "]");

      text += selector.slice(i, close + 1);
      i = close;
    } else if (char === ".") {
      const raw = IDENT.exec(selector.slice(i + 1))?.[0] ?? "";
      const name = unescapeIdent(raw);
      const isClass = raw !== "" && names.has(name);

      text += isClass ? "&" : `.${raw}`;
      if (isClass && !isNegated) {
        named.add(name);
      }
      i += raw.length;
    } else if (char === ":" && /^::?[\w-]+\(/.test(selector.slice(i))) {
      const pseudo = /^::?([\w-]+)\(/.exec(selector.slice(i))!;
      const open = i + pseudo[0].length;
      const close = findTop(selector, open, selector.length, ")");
      const argument = selector.slice(open, close);
      const kind = pseudo[1]!.toLowerCase();
      // `:nth-child()` and the like read a selector only after `of`.
      const of = NOT_SELECTOR.test(kind) ? /\sof\s/i.exec(argument) : undefined;
      const from = of === undefined ? 0 : of === null ? argument.length : of.index + of[0].length;
      const nested = ANY_OF.has(kind)
        ? nestClass(argument, names, isNegated)
        : nestClass(argument.slice(from), names, isNegated || kind === "not", true);

      nested.named.forEach((name) => named.add(name));
      text += `${selector.slice(i, open)}${argument.slice(0, from)}${nested.text}${selector.slice(close, close + 1)}`;
      i = close;
    } else {
      text += char;
    }
  }

  return { text, named };
}

/** A name a selector reads, in its role: element and attribute names in lowercase, as HTML matches them. */
export interface SelectorName {
  readonly role: "class" | "element" | "id" | "attribute";
  readonly name: string;
}

/**
 * Every name `selector` reads, in order and once each. Names inside `:not()` and other
 * pseudo-classes that take selectors count only when `isReadingAll` is set; those inside
 * `:is()`, `:where()`, and `:has()` always count.
 */
export function namesIn(selector: string, isReadingAll = false): SelectorName[] {
  const names = new Map<string, SelectorName>();
  const note =
    (role: SelectorName["role"]) =>
    (name: string): boolean => {
      const read = role === "element" || role === "attribute" ? name.toLowerCase() : name;

      names.set(`${role} ${read}`, { role, name: read });

      return true;
    };
  const judge: Judge = { class: note("class"), element: note("element"), id: note("id"), attribute: note("attribute") };

  // `onClass` makes `matches` read the selectors inside `:not()` too; the judge notes their classes.
  matches(selector, judge, isReadingAll ? () => undefined : undefined, true);

  return [...names.values()];
}

/**
 * The names `selector` needs that neither `classes` nor `found` holds, as a selector writes
 * them and as the report lists them.
 */
export function missingFrom(selector: string, classes: ClassSet, found: Found): string[] {
  return missingFinder(classes, found)(selector);
}

/**
 * {@link missingFrom} for each selector it is given, judging a selector once for all of them,
 * so a nested rule's parent, which every selector nested in it repeats, is not judged again for
 * each rule it holds.
 */
export function missingFinder(classes: ClassSet, found: Found): (selector: string) => string[] {
  const judge = { ...byFound(found), ...byClasses(classes, found.inside) };

  return (selector) => missingIn(selector, judge);
}

/**
 * Tells `visit` each selector of every style rule in the tree, as written, and as it matches: a
 * nested selector with its parent's in place of `&`. `start` gives where the tree starts in the
 * text it was read from, for a nested selector too long, which fails there.
 */
export function eachSelector(
  nodes: readonly Node[],
  visit: (selector: string, resolved: string) => void,
  parent?: string,
  start: () => number = () => 0,
): void {
  for (const [index, node] of nodes.entries()) {
    if (node.kind === "group") {
      eachSelector(node.children, visit, parent, bodyStart(node, startOf(nodes, index, start)));
    } else if (node.kind === "block" && node.isRule) {
      const selectors = splitTop(node.prelude, ",");
      const resolved = resolveAll(selectors, node, parent, startOf(nodes, index, start));

      selectors.forEach((selector, position) => visit(selector.trim(), resolved[position]!));
      if (hasNested(node.body)) {
        eachSelector(
          parse(node.body),
          visit,
          `:is(${resolved.join(",")})`,
          bodyStart(node, startOf(nodes, index, start)),
        );
      }
    }
  }
}

/* Where the node at `index` of `nodes` starts in the text a walk's tree was read from, given
   `start`, where `nodes` start. A walk counts it only once it fails, as serializing the nodes
   before it costs. */
function startOf(nodes: readonly Node[], index: number, start: () => number): () => number {
  return () => start() + serialize(nodes.slice(0, index)).length;
}

// Where the body of the block that starts at `start` starts, past its prelude and `{`.
function bodyStart(node: { prelude: string }, start: () => number): () => number {
  return () => start() + node.prelude.length + 1;
}

/* A style rule's `selectors`, each as it matches nested in `parent`, or as written at the top
   level. One that would pass MAX_SELECTOR_LENGTH fails at the rule, which starts at `start`, past
   the whitespace before its selector. */
function resolveAll(
  selectors: readonly string[],
  rule: { prelude: string },
  parent: string | undefined,
  start: () => number,
): readonly string[] {
  if (parent === undefined) {
    return selectors;
  }

  const at = (): number => start() + rule.prelude.length - rule.prelude.trimStart().length;

  return selectors.map((selector) => resolveNesting(selector, parent, at));
}

/** Whether a style rule's body holds a nested rule or at-rule, rather than declarations alone. */
export function hasNested(body: string): boolean {
  let index = 0;

  while (index < body.length) {
    if (CUSTOM_PROPERTY.test(body.slice(index, index + 256))) {
      index = findTop(body, index, body.length, ";") + 1;
      continue;
    }

    const stop = findTop(body, index, body.length, "{;");

    if (body[stop] === "{") {
      return true;
    }
    index = stop + 1;
  }

  return false;
}

/* A custom property's declaration starts here, as `--x:` in a rule's body. Its
   value may hold braces, as `--x:{a:b}`, and still ends at its `;`: CSS never
   reads a rule whose prelude starts this way. */
const CUSTOM_PROPERTY = /^\s*--(?:[\w-]|\\[^\n]|\P{ASCII})*\s*:/u;

// A `&` that is not escaped, as the one in the class `.a\&b` is.
const NESTING = /(?<!\\)((?:\\\\)*)&/g;

/* A nested selector as it matches: `&` is the parent's selector, and a
   selector with no `&` is read as a descendant of it, as CSS Nesting reads it.
   One that would pass MAX_SELECTOR_LENGTH fails at `at()` before it is written:
   selector lists nested in one another double its length at each level. */
function resolveNesting(selector: string, parent: string, at: () => number): string {
  const nesting = selector.match(NESTING)?.length ?? 0;
  const length = nesting === 0 ? parent.length + 1 + selector.length : selector.length + nesting * (parent.length - 1);

  if (length > MAX_SELECTOR_LENGTH) {
    throw new SelectorLengthError(at());
  }

  return nesting === 0
    ? `${parent} ${selector}`
    : selector.replace(NESTING, (_, backslashes: string) => `${backslashes}${parent}`);
}

const KEEP_COMMENT = /^\s*\/\*([\s\S]*)\*\/$/;

// The word of a `frisket keep` comment, `""` for one alone, or nothing for any other node.
function keepWordOf(node: Node): "" | "start" | "end" | undefined {
  const text = node.kind === "statement" ? KEEP_COMMENT.exec(node.text)?.[1]?.trim() : undefined;

  return text === "frisket keep"
    ? ""
    : text === "frisket keep start"
      ? "start"
      : text === "frisket keep end"
        ? "end"
        : undefined;
}

/* For each of `nodes`, the index of the `frisket keep` comment among them that
   keeps it whole: one alone keeps the next node that is not whitespace or a
   comment, and a start every node up to its end, or to the end of `nodes`.
   `unmatched` holds the index of a start with no end and of an end with no start. */
function keptByComment(nodes: readonly Node[]): { keptBy: (number | undefined)[]; unmatched: number[] } {
  const keptBy: (number | undefined)[] = [];
  const unmatched: number[] = [];
  let alone: number | undefined;
  let start: number | undefined;

  for (const [index, node] of nodes.entries()) {
    const word = keepWordOf(node);

    if (word === "") {
      alone = index;
    } else if (word === "start") {
      // A start inside a range is part of it, and the first end closes both.
      start ??= index;
    } else if (word === "end") {
      if (start === undefined) {
        unmatched.push(index);
      }
      start = undefined;
    } else if (!isBlank(node)) {
      keptBy[index] = alone ?? start;
      alone = undefined;
    }
  }
  if (start !== undefined) {
    unmatched.push(start);
  }

  return { keptBy, unmatched: unmatched.toSorted((a, b) => a - b) };
}

/** What a `frisket keep` comment in a `css()` stylesheet keeps, or a start or end it lacks. */
export interface KeepVisitor {
  /** Told each selector a comment keeps, as written and as it matches, and the comment and its offset. */
  kept(selector: string, resolved: string, comment: string, at: number): void;
  /** Told each start with no end and each end with no start, and its offset. */
  unmatched(comment: string, at: number): void;
}

/**
 * Tells `visit` what each `frisket keep` comment in the tree keeps, by the offset of the comment in
 * the text the tree was parsed from, and each start or end that has no partner.
 */
export function eachKeepComment(
  nodes: readonly Node[],
  visit: KeepVisitor,
  parent?: string,
  offset = 0,
  isInsideKept = false,
): void {
  const { keptBy, unmatched } = keptByComment(nodes);
  const starts: number[] = [];
  // The comment, written as the docs write it, and where it starts.
  const commentAt = (index: number): [string, number] => {
    const node = nodes[index] as Node & { kind: "statement" };
    const word = keepWordOf(node);

    return [
      `/* frisket keep${word ? ` ${word}` : ""} */`,
      starts[index]! + node.text.length - node.text.trimStart().length,
    ];
  };

  for (const node of nodes) {
    starts.push(offset);
    offset += serialize([node]).length;
  }
  for (const index of unmatched) {
    visit.unmatched(...commentAt(index));
  }
  for (const [index, node] of nodes.entries()) {
    const by = keptBy[index];
    const isKept = isInsideKept || by !== undefined;

    if (by !== undefined && !isInsideKept) {
      const [comment, at] = commentAt(by);

      eachSelector(
        [node],
        (selector, resolved) => visit.kept(selector, resolved, comment, at),
        parent,
        () => starts[index]!,
      );
    }
    if (node.kind === "group") {
      eachKeepComment(node.children, visit, parent, starts[index]! + node.prelude.length + 1, isKept);
    } else if (node.kind === "block" && node.isRule && hasNested(node.body)) {
      const resolved = resolveAll(splitTop(node.prelude, ","), node, parent, () => starts[index]!);

      eachKeepComment(
        parse(node.body),
        visit,
        `:is(${resolved.join(",")})`,
        starts[index]! + node.prelude.length + 1,
        isKept,
      );
    }
  }
}

function isLayer(node: Node): boolean {
  return node.kind === "group" && /^\s*@layer\b/.test(node.prelude);
}

function isEmptyLayer(node: Node): boolean {
  return node.kind === "group" && isLayer(node) && node.children.every(isEmptyLayer);
}

// Whitespace and comments alone.
function isBlank(node: Node): boolean {
  return node.kind === "statement" && /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*$/.test(node.text);
}

// What a block left with only this holds nothing: an empty layer, or the whitespace and comments around removed rules.
function isHollow(node: Node): boolean {
  return isEmptyLayer(node) || isBlank(node);
}

/**
 * Returns the tree without the rules that cannot match `used`. A selector list
 * keeps only its selectors that can. A `@layer` block emptied this way stays,
 * because where it first stands fixes the layer's place in the cascade, unless
 * it is all that is left of a `@media` or `@supports` block: those hold a
 * variant's rules, which come after the layer's first block. A nested rule is
 * judged with its parent's selector in place of `&`, a parent that keeps a
 * nested rule keeps its whole selector list, whose specificity `&` takes, and
 * a parent left with neither a declaration nor a nested rule goes. A nested
 * selector that passes 1,000,000 characters with its parents written in fails,
 * naming the line of its rule.
 */
export function purge(nodes: readonly Node[], used: ClassSet): Node[] {
  return locate(
    () => purgeIn(nodes, byClasses(used), undefined),
    (at) => lineAt(serialize(nodes), at),
  );
}

/**
 * Returns the tree without the rules whose elements, ids, or attribute names
 * `found` lacks, judged as {@link purge} judges classes. Classes are left to
 * each source, which knows which of its own a script outside the project sets.
 */
export function trimFound(
  nodes: readonly Node[],
  found: Found,
  onDrop?: OnDrop,
  edits?: Edits,
  isReadingKeep = false,
): Node[] {
  return purgeIn(nodes, { ...byFound(found), isReadingKeep }, undefined, onDrop, edits);
}

/**
 * {@link purge}, telling `onDrop` each selector it removes and the class names it lacks, for
 * the report.
 */
export function purgeReporting(nodes: readonly Node[], used: ClassSet, onDrop?: OnDrop, edits?: Edits): Node[] {
  return locate(
    () => purgeIn(nodes, byClasses(used), undefined, onDrop, edits),
    (at) => lineAt(serialize(nodes), at),
  );
}

/**
 * {@link purge} of a `css()` stylesheet, with nothing required after a compound that holds one of
 * `inside`'s names and a descendant or child combinator, and what a `frisket keep` comment keeps
 * kept whole, telling `onDrop`, when given, each selector it removes, and `edits` what it changed.
 */
export function purgeWithin(
  nodes: readonly Node[],
  used: ClassSet,
  inside: Inside,
  onDrop?: OnDrop,
  edits?: Edits,
): Node[] {
  return purgeIn(nodes, { ...byClasses(used, inside), isReadingKeep: true }, undefined, onDrop, edits);
}

/**
 * Told of each selector a trim removes, as written, and the names it lacks, as a selector
 * writes them (`.card`, `table`, `#main`, `[data-state]`); none when it can never match. A nested
 * selector also comes with `&` resolved, as `:is(.card) > .icon`.
 */
export type OnDrop = (selector: string, missing: readonly string[], resolved: string) => void;

// What judging a selector recorded: whether it matched, and the names it lacks, once each.
interface Recalled {
  readonly isMatch: boolean;
  readonly names: readonly string[];
}

/* What `missingIn` recorded for each judge's selectors, so a parent that the
   selectors nested in it repeat is judged once for all the rules it holds. */
const recalled = new WeakMap<Judge, Map<string, Recalled>>();

// The names in `selector` that `judge` does not find, as a selector writes them.
function missingIn(selector: string, judge: Judge): string[] {
  const missing: string[] = [];
  const noting =
    (role: "class" | "element" | "id" | "attribute", mark: (name: string) => string) =>
    (name: string): boolean => {
      const isFound = judge[role]!(name);

      if (!isFound) {
        missing.push(mark(name));
      }

      return isFound;
    };
  const known = recalled.get(judge) ?? new Map<string, Recalled>();
  const recording: Judge = {
    inside: judge.inside,
    recorded: () => missing.length,
    forgetSince: (at) => missing.splice(at),
    recall(branch, judgeIt) {
      /* A selector `judge` matched lacks nothing: each name it judges was
         found, and what one branch of an `:is()` lacks another one has. */
      if (answers.get(judge)?.get(branch) === true) {
        return true;
      }

      const answer = known.get(branch);

      if (answer !== undefined) {
        for (const name of answer.names) {
          missing.push(name);
        }

        return answer.isMatch;
      }

      const at = missing.length;
      const isMatch = judgeIt();

      known.set(branch, { isMatch, names: [...new Set(missing.slice(at))] });

      return isMatch;
    },
    ...(judge.class && { class: noting("class", classSelector) }),
    ...(judge.element && { element: noting("element", (name) => name) }),
    ...(judge.id && { id: noting("id", (name) => `#${name}`) }),
    ...(judge.attribute && { attribute: noting("attribute", (name) => `[${name}]`) }),
  };

  recalled.set(judge, known);
  /* The selectors in parentheses are judged first, innermost first, so judging
     a nested rule's parent, which holds its own parent inside `:is()`, finds
     that one judged and does not descend a level for each rule around it. */
  for (const inner of known.has(selector) ? [] : innermostFirst(selector)) {
    matches(inner, recording, undefined, true);
    missing.length = 0;
  }
  // Every name is judged, so the ones a selector inside `:is()` lacks are seen too.
  matches(selector, recording, undefined, true);

  return [...new Set(missing)];
}

// The selectors of each parenthesized argument in `selector`, those inside an argument before it.
function innermostFirst(selector: string): string[] {
  const opens: number[] = [];
  const inner: string[] = [];

  for (let i = 0; i < selector.length; i++) {
    const next = skipInert(selector, i);

    if (next !== i) {
      i = next - 1;
    } else if (selector[i] === "\\") {
      i++;
    } else if (selector[i] === "(") {
      opens.push(i + 1);
    } else if (selector[i] === ")" && opens.length > 0) {
      for (const branch of splitTop(selector.slice(opens.pop(), i), ",")) {
        inner.push(branch);
      }
    }
  }

  return inner;
}

/* `parent` is the selector of the style rule the nodes are nested in, as `:is(…)`, and none at the
   top level. `offset` is where the nodes start for `edits`, and `start` gives it for a nested
   selector too long, without `edits` too. */
function purgeIn(
  nodes: readonly Node[],
  judge: Judge,
  parent: string | undefined,
  onDrop?: OnDrop,
  edits?: Edits,
  offset = 0,
  start: () => number = () => 0,
): Node[] {
  const kept: Node[] = [];
  const keptBy = judge.isReadingKeep ? keptByComment(nodes).keptBy : [];

  for (const [index, node] of nodes.entries()) {
    const before = kept.length;

    if (keptBy[index] !== undefined) {
      kept.push(node);
    } else if (node.kind === "group") {
      const children = purgeIn(
        node.children,
        judge,
        parent,
        onDrop,
        edits,
        offset + node.prelude.length + 1,
        bodyStart(node, startOf(nodes, index, start)),
      );

      if (isLayer(node) ? true : children.some((child) => !isHollow(child))) {
        kept.push({ ...node, children });
      }
    } else if (node.kind === "block" && node.isRule) {
      const rule = purgeRule(node, judge, parent, onDrop, edits, offset, startOf(nodes, index, start));

      if (rule !== undefined) {
        kept.push(rule);
        if (edits && rule.prelude !== node.prelude) {
          const space = node.prelude.length - node.prelude.trimStart().length;

          edits.replace(offset, node.prelude.length, rule.prelude.length, offset + space);
        }
      }
    } else {
      kept.push(node);
    }
    if (edits) {
      const length = serialize([node]).length;

      if (kept.length === before) {
        edits.replace(offset, length);
      }
      offset += length;
    }
  }

  return kept;
}

function purgeRule(
  node: Node & { kind: "block" },
  judge: Judge,
  parent: string | undefined,
  onDrop: OnDrop | undefined,
  edits: Edits | undefined,
  offset: number,
  start: () => number,
): (Node & { kind: "block" }) | undefined {
  const selectors = splitTop(node.prelude, ",");
  const resolved = resolveAll(selectors, node, parent, start);
  const isMatching = selectors.map((_, index) => matches(resolved[index]!, judge));
  const matching = selectors.filter((_, index) => isMatching[index]);
  // The selectors that cannot match, told to `onDrop` once they are removed.
  const reportDropped = (): void => {
    for (const [index, selector] of selectors.entries()) {
      if (!isMatching[index]) {
        onDrop?.(selector.trim(), missingIn(resolved[index]!, judge), resolved[index]!.trim());
      }
    }
  };

  if (!hasNested(node.body)) {
    reportDropped();

    return matching.length > 0 ? { ...node, prelude: matching.join(",") } : undefined;
  }

  /* Nested rules are judged by the whole selector, not only the selectors that
     can match: `:not(&)` matches where the parent's classes are missing. */
  const children = purgeIn(
    parse(node.body),
    judge,
    `:is(${resolved.join(",")})`,
    onDrop,
    edits,
    offset + node.prelude.length + 1,
    bodyStart(node, start),
  );
  const hasNestedKept = children.some((child) => child.kind !== "statement");

  if (matching.length === 0 ? !hasNestedKept : children.every(isHollow)) {
    if (matching.length === 0) {
      reportDropped();
    }

    return undefined;
  }
  if (!hasNestedKept) {
    reportDropped();
  }

  /* A parent with a nested rule left keeps its whole selector list, which `&`
     names: `&` takes the highest specificity in the list, so dropping an
     unused `#id` selector from it would let another rule win over the nested one. */
  return { ...node, prelude: hasNestedKept ? node.prelude : matching.join(","), body: serialize(children) };
}

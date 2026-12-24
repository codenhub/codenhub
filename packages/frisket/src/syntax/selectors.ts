/* Selectors, read once into a tree: a list of complex selectors, each a run of
   compounds joined by combinators, each compound a run of simple selectors. It
   is lossless: every part keeps where it stands in the text it was read from,
   and what it does not know, as `*` or a stray character, it passes over and
   keeps in the text. The scanning helpers read text as frisket has always read
   a selector, a string, a comment, or an unquoted `url()` whole. */

import { unescapeIdent } from "./tokens.ts";
import type { Rule } from "./tree.ts";

/** A name or class as a selector writes it, escapes included, from the start of the text. */
export const IDENT = /^(?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-]|\P{ASCII})+/u;

const IDENT_AT = /(?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-]|\P{ASCII})+/uy;
const PSEUDO_AT = /::?((?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-]|\P{ASCII})+)(\()?/uy;

/** Returns the index just past the string or comment that starts at `index`, or `index` when none does. */
export function skipInert(css: string, index: number): number {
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
export function findTop(css: string, from: number, end: number, stop: string): number {
  return scanTop(css, from, end, stop);
}

// A lazy selector argument shares the bracket pairs its parent already scanned.
function scanTop(css: string, from: number, end: number, stop: string, pairs?: Map<number, number>): number {
  let depth = 0;
  const opens: number[] | undefined = pairs === undefined ? undefined : [];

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
      const close = pairs?.get(i);

      if (close !== undefined && close < end) {
        i = close;
        continue;
      }
      opens?.push(i);
      depth++;
    } else if (char === ")" || char === "]" || char === "}") {
      const open = opens?.pop();

      if (open !== undefined) {
        pairs!.set(open, i);
      }
      depth--;
    }
  }

  return end;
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
 * An attribute selector's name, as `data-state` in `[data-state=open]` or `[|data-state]`, or none
 * after a namespace, as `[xlink|href]` or `[*|href]`: markup writes an attribute's namespace with
 * a prefix of its own, as `xlink:href`, which the stylesheet's prefix need not equal.
 */
export function attributeName(inside: string): string | undefined {
  const trimmed = inside.trimStart();
  const namespace = /^(\*|[\w-]+)?\|(?!=)/.exec(trimmed);

  if (namespace?.[1] !== undefined) {
    return undefined;
  }

  const raw = IDENT.exec(namespace === null ? trimmed : trimmed.slice(namespace[0].length))?.[0];

  return raw === undefined ? undefined : unescapeIdent(raw);
}

interface Span {
  /** Where it starts in the text it was read from. */
  readonly start: number;
  /** Where it ends in the text it was read from. */
  readonly end: number;
}

/** A class, id, or element name, its name unescaped and `raw` as written, `.` or `#` included. */
export interface Named extends Span {
  readonly kind: "class" | "id" | "type";
  readonly name: string;
  readonly raw: string;
}

/** An element name before `|`, as `svg` in `svg|circle`, which names no element. */
export interface Namespace extends Span {
  readonly kind: "namespace";
  readonly raw: string;
}

/** An attribute selector, `raw` as written, its brackets included, and its name, when {@link attributeName} gives one. */
export interface Attribute extends Span {
  readonly kind: "attribute";
  readonly name: string | undefined;
  readonly raw: string;
}

/** A `&`, the selector of the rule a rule is nested in. */
export interface Nesting extends Span {
  readonly kind: "nesting";
}

/** A pseudo-class or pseudo-element, its name as written, and what its parentheses hold, when it has them. */
export interface Pseudo extends Span {
  readonly kind: "pseudo";
  readonly name: string;
  readonly isElement: boolean;
  /** What its parentheses hold, as written, or none without them. */
  readonly argument: string | undefined;
  /** Its argument read as a selector list, or none without parentheses. */
  readonly selectors: SelectorList | undefined;
}

export type Simple = Named | Namespace | Attribute | Nesting | Pseudo;

/** Simple selectors with no combinator between them, and the combinator after: `" "`, `">"`, `"+"`, `"~"`, or `""` for the last. */
export interface Compound extends Span {
  readonly simples: readonly Simple[];
  readonly combinator: string;
}

/** One selector of a list, as written, with its compounds. */
export interface Complex extends Span {
  readonly text: string;
  readonly compounds: readonly Compound[];
  /** The combinator before its first compound, as `>` in a nested `> .icon`, or `""`. */
  readonly leading: string;
  /** Whether it holds a `&`, at any depth. */
  readonly hasNesting: boolean;
}

/** A selector list, as a rule's prelude or an `:is()`'s argument holds one. */
export interface SelectorList {
  readonly text: string;
  readonly complexes: readonly Complex[];
}

class LazyPseudo implements Pseudo {
  readonly kind = "pseudo";
  readonly start: number;
  readonly end: number;
  readonly name: string;
  readonly isElement: boolean;
  readonly argument: string | undefined;
  readonly #source: string;
  readonly #open: number;
  #selectors: SelectorList | undefined;

  readonly #close: number;
  readonly #pairs: Map<number, number> | undefined;

  constructor(
    source: string,
    span: Span,
    name: string,
    isElement: boolean,
    argument?: Span,
    pairs?: Map<number, number>,
  ) {
    this.start = span.start;
    this.end = span.end;
    this.name = name;
    this.isElement = isElement;
    this.#source = source;
    this.#open = argument?.start ?? -1;
    this.#close = argument?.end ?? -1;
    this.#pairs = pairs;
    this.argument = argument === undefined ? undefined : source.slice(argument.start, argument.end);
  }

  get selectors(): SelectorList | undefined {
    if (this.#open === -1) {
      return undefined;
    }

    return (this.#selectors ??= readList(this.#source, this.#open, this.#close, this.#pairs));
  }
}

function isSpace(char: string): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";
}

// The end of a simple selector's name, an escape whole with the whitespace after a hex one, as CSS reads it.
function endOfIdent(text: string, at: number, end: number): number {
  IDENT_AT.lastIndex = at;

  return IDENT_AT.test(text) ? Math.min(IDENT_AT.lastIndex, end) : at;
}

/**
 * Reads the selector list from `from` to `to` of `text`, a rule's prelude by default.
 *
 * @returns The list, every part with where it stands in `text`.
 */
export function parseSelectors(text: string, from = 0, to = text.length): SelectorList {
  return readList(text, from, to, text.includes("(") ? new Map() : undefined);
}

function readList(text: string, from: number, to: number, pairs: Map<number, number> | undefined): SelectorList {
  const complexes: Complex[] = [];
  let start = from;

  for (;;) {
    const comma = scanTop(text, start, to, ",", pairs);

    complexes.push(parseComplex(text, start, comma, pairs));
    if (comma >= to) {
      break;
    }
    start = comma + 1;
  }

  return { text: text.slice(from, to), complexes };
}

function parseComplex(text: string, from: number, to: number, pairs: Map<number, number> | undefined): Complex {
  const compounds: Compound[] = [];
  let simples: Simple[] | undefined;
  let compoundStart = from;
  let compoundEnd = from;
  let pending = "";
  let leading = "";
  let hasNesting = false;
  const close = (): void => {
    if (simples !== undefined) {
      compounds.push({ start: compoundStart, end: compoundEnd, simples, combinator: "" });
      simples = undefined;
    }
  };

  for (let i = from; i < to;) {
    const char = text[i]!;

    if (isSpace(char) || char === ">" || char === "+" || char === "~") {
      if (simples !== undefined) {
        compoundEnd = i;
        close();
      }
      pending = isSpace(char) ? pending || " " : char;
      i++;
      continue;
    }
    if (char === "/" && text[i + 1] === "*") {
      i = Math.min(skipInert(text, i), to);
      continue;
    }
    if (simples === undefined) {
      const last = compounds.at(-1);

      if (last === undefined) {
        leading = pending;
      } else {
        compounds[compounds.length - 1] = { ...last, combinator: pending };
      }
      pending = "";
      simples = [];
      compoundStart = i;
    }

    const next = Math.min(skipInert(text, i), to);

    if (next !== i) {
      i = next;
    } else if (char === "[") {
      const close = findTop(text, i + 1, to, "]");
      const end = Math.min(close + 1, to);

      simples.push({
        kind: "attribute",
        start: i,
        end,
        name: attributeName(text.slice(i + 1, close)),
        raw: text.slice(i, end),
      });
      i = end;
    } else if (char === "." || char === "#") {
      const end = endOfIdent(text, i + 1, to);

      if (end > i + 1) {
        const raw = text.slice(i, end);

        simples.push({ kind: char === "." ? "class" : "id", start: i, end, name: unescapeIdent(raw.slice(1)), raw });
      }
      i = Math.max(end, i + 1);
    } else if (char === ":") {
      PSEUDO_AT.lastIndex = i;

      const pseudo = PSEUDO_AT.exec(text);

      if (pseudo === null) {
        i++;
      } else if (pseudo[2] === undefined) {
        const end = Math.min(i + pseudo[0].length, to);

        simples.push(new LazyPseudo(text, { start: i, end }, pseudo[1]!, pseudo[0].startsWith("::")));
        i = end;
      } else {
        const open = Math.min(i + pseudo[0].length, to);
        const close = pairs?.get(open - 1) ?? findTop(text, open, to, ")");
        const end = Math.min(close + 1, to);

        simples.push(
          new LazyPseudo(
            text,
            { start: i, end },
            pseudo[1]!,
            pseudo[0].startsWith("::"),
            { start: open, end: close },
            pairs,
          ),
        );
        i = end;
      }
    } else if (char === "&") {
      simples.push({ kind: "nesting", start: i, end: i + 1 });
      hasNesting = true;
      i++;
    } else {
      const end = endOfIdent(text, i, to);

      if (end > i) {
        const raw = text.slice(i, end);

        simples.push(
          text[end] === "|" && text[end + 1] !== "="
            ? { kind: "namespace", start: i, end, raw }
            : { kind: "type", start: i, end, name: unescapeIdent(raw), raw },
        );
        i = end;
      } else {
        i++;
      }
    }
    compoundEnd = i;
  }
  close();

  const complexText = text.slice(from, to);
  let nestsInArgument: boolean | undefined;

  return {
    start: from,
    end: to,
    text: complexText,
    compounds,
    leading,
    get hasNesting(): boolean {
      return hasNesting || (complexText.includes("&") && (nestsInArgument ??= hasNestingIn(compounds)));
    },
  };
}

// Whether a `&` stands in `compounds` or any argument in them, read without recursion, so a thousand `:is(` deep fit the stack.
function hasNestingIn(compounds: readonly Compound[]): boolean {
  const pending = [compounds];

  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    for (const compound of each) {
      for (const simple of compound.simples) {
        if (simple.kind === "nesting") {
          return true;
        }
        if (simple.kind === "pseudo") {
          for (const complex of simple.selectors?.complexes ?? []) {
            pending.push(complex.compounds);
          }
        }
      }
    }
  }

  return false;
}

const ruleSelectors = new WeakMap<Rule, SelectorList>();

/** A style rule's selector list, read once for the rule. */
export function selectorsOf(rule: Rule): SelectorList {
  let selectors = ruleSelectors.get(rule);

  if (selectors === undefined) {
    selectors = parseSelectors(rule.prelude);
    ruleSelectors.set(rule, selectors);
  }

  return selectors;
}

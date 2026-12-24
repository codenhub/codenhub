/* The tree-shaker over a stylesheet's tree: it keeps the rules that can match
   the classes a project uses, and the names its files show.

   The tree is read once, by `syntax/`: every block, nested rules included, is a
   node with its children, and a rule's selectors are read once into simple
   selectors, so a nested rule is judged by composing what its own selector
   requires with what its parent's does, never by writing the parent's selector
   into its own. A pass keeps, drops, or replaces nodes; the text, its layout,
   and the source map are written from the tree once it is done. */

import {
  type Complex,
  type Compound,
  isBlock,
  type Leaf,
  type Node,
  parse,
  parseSelectors,
  type Rule,
  selectorsOf,
  sourceOf,
  splitTop,
} from "./syntax/index.ts";
import { findTop, IDENT, skipInert } from "./syntax/selectors.ts";
import { unescapeIdent } from "./syntax/tokens.ts";

export {
  format,
  IDENT,
  isBlock,
  lineAt,
  MAX_DEPTH,
  Mapping,
  NestingError,
  type Node,
  parse,
  parseAt,
  parseFile,
  print,
  serialize,
  splitTop,
  unclosedBlockLines,
} from "./syntax/index.ts";
export { unescapeIdent };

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
  // The `@layer` blocks that go when the trim empties them, as `@compose` wrote them where an earlier block names the layer.
  readonly sheds?: ReadonlySet<Node>;
}

/* One judging of selectors. `onClass` is told each class read, and with it or
   `isThorough` every name is judged even once one is missing, so `missing`, when
   given, records each name the judge lacks, as a selector writes it. `key`, the
   judge a rule's parents were judged by, lets a run reuse what judging them gave. */
interface Run {
  readonly judge: Judge;
  readonly key?: Judge;
  readonly onClass?: (name: string) => void;
  readonly isThorough: boolean;
  readonly missing?: string[];
}

// What judging a rule's parents recorded: whether one matched, and the names they lack, once each.
interface Recalled {
  readonly isMatch: boolean;
  readonly names: readonly string[];
}

/**
 * The selectors of the style rule a rule is nested in, and the rule that one is nested in, with
 * what judging them gave each judge: every rule nested in it reads them, so they are judged once
 * for all of them, whatever the depth.
 */
class Context {
  readonly complexes: readonly Complex[];
  readonly parent: Context | undefined;
  readonly matched = new WeakMap<Judge, boolean>();
  readonly recalled = new WeakMap<Judge, Recalled>();
  readonly holds = new WeakMap<Inside, boolean>();
  // The parent's selectors as `&` stands for them, as `:is(.card,.panel)`, once written, and its length, once counted.
  text: string | undefined;
  length: number | undefined;

  constructor(complexes: readonly Complex[], parent: Context | undefined) {
    this.complexes = complexes;
    this.parent = parent;
  }
}

/* Fills what `know` learns of `context` and of each context it is nested in
   that `isKnown` says lacks it, outermost first, so each one finds its parent's
   known and no depth of nesting fills the stack. */
function fill(context: Context, isKnown: (each: Context) => boolean, know: (each: Context) => void): void {
  const chain: Context[] = [];

  for (let each: Context | undefined = context; each !== undefined && !isKnown(each); each = each.parent) {
    chain.push(each);
  }
  for (let index = chain.length - 1; index >= 0; index--) {
    know(chain[index]!);
  }
}

/**
 * A selector of a style rule as it matches: nested in other rules, with `&` standing for its
 * parent's selectors, or the implicit parent before it when it has no `&`. Its text is written
 * only when asked for, as `:is(.card) > .icon`, which nesting lists of selectors in one another
 * makes long.
 */
export class Resolved {
  readonly complex: Complex;
  readonly context: Context | undefined;

  constructor(complex: Complex, context: Context | undefined) {
    this.complex = complex;
    this.context = context;
  }

  /**
   * The selector with its parents written in, as CSS Nesting reads it, untrimmed.
   *
   * @throws Error for one that passes {@link MAX_PRINTED_LENGTH} characters, which nesting lists of
   *   selectors in one another a few dozen levels deep makes too long to write.
   */
  get text(): string {
    if (resolvedLength(this.complex, this.context) > MAX_PRINTED_LENGTH) {
      // Formatted only here: formatting a number loads the locale data, which took 20 ms of every start.
      throw new Error(
        `a nested selector, with its parents written in, passes ${MAX_PRINTED_LENGTH.toLocaleString("en-US")} characters, too long to write out`,
      );
    }

    return resolvedText(this.complex, this.context);
  }

  /** Whether {@link text} can be written, within {@link MAX_PRINTED_LENGTH} characters. */
  get isWritable(): boolean {
    return resolvedLength(this.complex, this.context) <= MAX_PRINTED_LENGTH;
  }
}

/** How many characters a nested selector may hold with its parents written in, for `why`, `check`, and the report to write it. */
const MAX_PRINTED_LENGTH = 1_000_000;

// How long `resolvedText` would be, counted without writing it.
function resolvedLength(complex: Complex, context: Context | undefined): number {
  if (context === undefined) {
    return complex.text.length;
  }
  fill(
    context,
    (each) => each.length !== undefined,
    (each) => {
      each.length = each.complexes.reduce(
        (sum, parent) => sum + resolvedLength(parent, each.parent),
        4 + each.complexes.length,
      );
    },
  );

  const parent = context.length!;

  if (!complex.hasNesting) {
    return parent + 1 + complex.text.length;
  }

  const nestings: number[] = [];

  nestingsIn(complex, nestings);

  return complex.text.length + nestings.length * (parent - 1);
}

function resolvedText(complex: Complex, context: Context | undefined): string {
  if (context === undefined) {
    return complex.text;
  }
  fill(
    context,
    (each) => each.text !== undefined,
    (each) => {
      // Each without the whitespace around it, which only the layout of its file gives.
      each.text = `:is(${each.complexes.map((parent) => resolvedText(parent, each.parent).trim()).join(",")})`;
    },
  );

  const parent = context.text!;

  if (!complex.hasNesting) {
    return `${parent} ${complex.text.trim()}`;
  }

  const nestings: number[] = [];

  nestingsIn(complex, nestings);
  nestings.sort((a, b) => a - b);

  let text = "";
  let from = complex.start;

  for (const at of nestings) {
    text += complex.text.slice(from - complex.start, at - complex.start) + parent;
    from = at + 1;
  }

  return text + complex.text.slice(from - complex.start);
}

// Where each `&` of `complex` stands, inside the selectors of its pseudo-classes too.
function nestingsIn(complex: Complex, nestings: number[]): void {
  for (const compound of complex.compounds) {
    for (const simple of compound.simples) {
      if (simple.kind === "nesting") {
        nestings.push(simple.start);
      } else if (simple.kind === "pseudo" && simple.argument?.includes("&") === true) {
        for (const inner of simple.selectors!.complexes) {
          nestingsIn(inner, nestings);
        }
      }
    }
  }
}

const byClasses = (used: ClassSet, inside?: Inside): Judge => ({ class: (name) => used.has(name), inside });

const byFound = (found: Found): Judge => ({
  inside: found.inside,
  element: (name) => ALWAYS.has(name.toLowerCase()) || found.elements.has(name.toLowerCase()),
  id: (name) => found.ids.has(name),
  attribute: (name) => SET_BY_BROWSER.has(name.toLowerCase()) || found.attributes.has(name.toLowerCase()),
});

function isStopping(run: Run): boolean {
  return run.onClass === undefined && !run.isThorough;
}

// Whether a run may stop reading the selectors of an any-of once one matched: what the rest lack is forgotten.
function isDoneOnMatch(run: Run): boolean {
  return run.onClass === undefined && (!run.isThorough || run.missing !== undefined);
}

/* Whether `complex`, in `context`, can match by `run`. A selector nested in a
   rule (`isNested`) that has no `&` reads as a descendant of its parent's. A
   selector that can never match records none of the names it lacks, since no
   name would make it match. With `judgeCompounds`, it takes two frames of the
   stack for each `:is()` a selector nests, so a thousand levels fit. */
function judgeComplex(complex: Complex, context: Context | undefined, run: Run, isNested: boolean): boolean {
  const { missing } = run;
  const at = missing?.length;
  const isPrefixed = context !== undefined && isNested && !complex.hasNesting;
  const { compounds } = complex;
  const { inside } = run.judge;
  const free = inside === undefined || inside.size === 0 ? undefined : freeAfter(complex, context, isPrefixed, inside);
  let last = compounds.length - 1;
  let isMatch: boolean;

  if (free === undefined) {
    isMatch = !excludesItself(complex);
  } else {
    // What comes after requires nothing, though `onClass` still sees its classes.
    if (run.onClass !== undefined) {
      judgeCompounds(compounds, free + 1, last, context, { judge: {}, onClass: run.onClass, isThorough: false }, true);
    }
    if (excludesItself(complex)) {
      return false;
    }
    last = free;
    isMatch = true;
  }
  if (isMatch || !isStopping(run)) {
    if (isPrefixed) {
      isMatch = judgeNesting(context!, run) && isMatch;
    }
    if (isMatch || !isStopping(run)) {
      isMatch = judgeCompounds(compounds, 0, last, context, run, isMatch);
    }
  }
  if (at !== undefined && !isMatch && excludesItself(complex)) {
    missing!.length = at;
  }

  return isMatch;
}

function judgeCompounds(
  compounds: readonly Compound[],
  from: number,
  to: number,
  context: Context | undefined,
  run: Run,
  isMatch: boolean,
): boolean {
  const { judge, missing } = run;
  const isStoppingHere = isStopping(run);

  for (let index = from; index <= to; index++) {
    for (const simple of compounds[index]!.simples) {
      switch (simple.kind) {
        case "class":
          run.onClass?.(simple.name);
          isMatch = isFound(judge.class, simple.name, missing, classSelector) && isMatch;
          break;
        case "id":
          isMatch = isFound(judge.id, simple.name, missing, idSelector) && isMatch;
          break;
        case "type":
          isMatch = isFound(judge.element, simple.name, missing, String) && isMatch;
          break;
        case "attribute":
          isMatch =
            (simple.name === undefined || isFound(judge.attribute, simple.name, missing, attributeSelector)) && isMatch;
          break;
        case "namespace":
          break;
        case "nesting":
          // A `&` outside any rule stands for nothing a page must hold.
          isMatch = (context === undefined || judgeNesting(context, run)) && isMatch;
          break;
        case "pseudo": {
          const list = simple.selectors;

          if (list === undefined) {
            break;
          }
          if (ANY_OF.has(simple.name)) {
            // One of the selectors is enough; the loop is `judgeAnyOf`'s, here to spare a frame for each level.
            const at = missing?.length;
            const isDone = isDoneOnMatch(run);
            let isAnyMatch = false;

            for (const complex of list.complexes) {
              isAnyMatch = judgeComplex(complex, context, run, false) || isAnyMatch;
              if (isAnyMatch && isDone) {
                break;
              }
            }
            if (isAnyMatch && at !== undefined) {
              missing!.length = at;
            }
            isMatch = isAnyMatch && isMatch;
          } else if (run.onClass !== undefined) {
            // `:nth-child()` and the like read a selector only after `of`.
            const of = NOT_SELECTOR.test(simple.name) ? /\sof\s/i.exec(simple.argument!) : undefined;
            const read =
              of === undefined ? list : of === null ? undefined : parseSelectors(simple.argument!, of.index + 4);
            const reading: Run = { ...run, isThorough: false };

            for (const complex of read?.complexes ?? []) {
              judgeComplex(complex, context, reading, false);
            }
          }
          break;
        }
      }
      if (!isMatch && isStoppingHere) {
        return false;
      }
    }
  }

  return isMatch;
}

const idSelector = (name: string): string => `#${name}`;
const attributeSelector = (name: string): string => `[${name}]`;

function isFound(
  role: ((name: string) => boolean) | undefined,
  name: string,
  missing: string[] | undefined,
  mark: (name: string) => string,
): boolean {
  if (role === undefined) {
    return true;
  }

  const isThere = role(name);

  if (!isThere) {
    missing?.push(mark(name));
  }

  return isThere;
}

/* Whether one of `complexes` can match. Each is read even after one matches
   when `onClass` or a thorough run needs them all; once one matches, what the
   others lack is forgotten, since that one lacks nothing. */
function judgeAnyOf(complexes: readonly Complex[], context: Context | undefined, run: Run, isNested: boolean): boolean {
  const { missing } = run;
  const at = missing?.length;
  const isDone = isDoneOnMatch(run);
  let isAnyMatch = false;

  for (const complex of complexes) {
    isAnyMatch = judgeComplex(complex, context, run, isNested) || isAnyMatch;
    if (isAnyMatch && isDone) {
      break;
    }
  }
  if (isAnyMatch && at !== undefined) {
    missing!.length = at;
  }

  return isAnyMatch;
}

// Whether the selectors `&` stands for in `context` can match, as an `:is()` of them.
function judgeNesting(context: Context, run: Run): boolean {
  const { key, missing } = run;
  const parentsOf = (each: Context, by: Run): boolean => judgeAnyOf(each.complexes, each.parent, by, true);

  if (key === undefined) {
    return parentsOf(context, run);
  }
  if (missing !== undefined) {
    fill(
      context,
      (each) => each.recalled.has(key),
      (each) => {
        if (each.matched.get(key) === true) {
          each.recalled.set(key, { isMatch: true, names: [] });
        } else {
          const own: string[] = [];
          const isMatch = parentsOf(each, { ...run, missing: own });

          each.recalled.set(key, { isMatch, names: [...new Set(own)] });
        }
      },
    );

    const recalled = context.recalled.get(key)!;

    for (const name of recalled.names) {
      missing.push(name);
    }

    return recalled.isMatch;
  }
  fill(
    context,
    (each) => each.matched.has(key),
    (each) => each.matched.set(key, parentsOf(each, run)),
  );

  return context.matched.get(key)!;
}

/* The index of the compound after which a selector requires nothing: the first
   that holds one of `inside`'s names and is followed by a descendant or child
   combinator, -1 for the implicit parent, or none. */
function freeAfter(
  complex: Complex,
  context: Context | undefined,
  isPrefixed: boolean,
  inside: Inside,
): number | undefined {
  if (isPrefixed) {
    const combinator = complex.compounds.length === 0 ? "" : complex.leading || " ";

    if ((combinator === " " || combinator === ">") && lastHolds(context!, inside)) {
      return -1;
    }
  }

  const index = complex.compounds.findIndex(
    (compound) =>
      (compound.combinator === " " || compound.combinator === ">") && holdsInside(compound, context, inside),
  );

  return index === -1 ? undefined : index;
}

/* Whether a compound holds one of `inside`'s names itself, or in an `:is()` or
   `:where()` one of whose selectors ends in a compound that does, or in a `&`
   whose parent's selectors one of does. */
function holdsInside(compound: Compound, context: Context | undefined, inside: Inside): boolean {
  return compound.simples.some((simple) => {
    switch (simple.kind) {
      case "attribute":
        return simple.name !== undefined && inside.has(`[${simple.name.toLowerCase()}`);
      case "class":
        return inside.has(`.${simple.name}`);
      case "id":
        return inside.has(`#${simple.name}`);
      case "type":
        return inside.has(`<${simple.name.toLowerCase()}`);
      case "nesting":
        return context !== undefined && lastHolds(context, inside);
      case "pseudo":
        return (
          (simple.name === "is" || simple.name === "where") &&
          simple.selectors !== undefined &&
          simple.selectors.complexes.some((branch) => {
            const last = branch.compounds.at(-1);

            return last !== undefined && holdsInside(last, context, inside);
          })
        );
      default:
        return false;
    }
  });
}

// Whether one of the selectors `&` stands for in `context` ends in a compound that holds one of `inside`'s names.
function lastHolds(context: Context, inside: Inside): boolean {
  fill(
    context,
    (each) => each.holds.has(inside),
    (each) =>
      each.holds.set(
        inside,
        each.complexes.some((parent) => {
          const last = parent.compounds.at(-1);

          // A nested selector with no compound ends in the implicit parent.
          return last === undefined
            ? each.parent !== undefined && each.parent.holds.get(inside) === true
            : holdsInside(last, each.parent, inside);
        }),
      ),
  );

  return context.holds.get(inside)!;
}

const excluding = new WeakMap<Complex, boolean>();

/* Whether a compound of the selector requires a simple selector its own
   `:not()` excludes, as `.btn:not(.btn,.primary)`, so no element matches it.
   Only an argument that is exactly one of the compound's simple selectors
   counts; the selectors inside `:is()` and the like are judged on their own. */
function excludesItself(complex: Complex): boolean {
  let isDead = excluding.get(complex);

  if (isDead === undefined) {
    isDead = complex.compounds.some((compound) => {
      const required = new Set<string>();
      const excluded: string[] = [];

      for (const simple of compound.simples) {
        if (simple.kind === "class" || simple.kind === "id" || simple.kind === "type" || simple.kind === "attribute") {
          required.add(simple.raw);
        } else if (simple.kind === "pseudo" && simple.name === "not" && simple.argument !== undefined) {
          excluded.push(...splitTop(simple.argument, ",").map((argument) => argument.trim()));
        }
      }

      return excluded.some((argument) => required.has(argument));
    });
    excluding.set(complex, isDead);
  }

  return isDead;
}

/* A selector's text judged whole, as frisket has always read one given as
   text: a list of several selectors requires every name of each, and cannot
   match once one of them can never match. */
function judgeText(selector: string, run: Run): boolean {
  const { complexes } = parseSelectors(selector);

  if (complexes.length === 1) {
    return judgeComplex(complexes[0]!, undefined, run, false);
  }

  const { missing } = run;
  const at = missing?.length;
  const isDead = complexes.some(excludesItself);
  let isMatch = !isDead;

  for (const complex of complexes) {
    if (!isMatch && isStopping(run)) {
      return false;
    }
    isMatch = judgeCompounds(complex.compounds, 0, complex.compounds.length - 1, undefined, run, isMatch);
  }
  if (at !== undefined && !isMatch && isDead) {
    missing!.length = at;
  }

  return isMatch;
}

/** The selector of the class `name`, escaped as Lightning CSS writes it: `2xl:flex` is `.\32 xl\:flex`. */
export function classSelector(name: string): string {
  // CSSOM, "serialize an identifier": a digit cannot start one, nor follow a leading dash.
  const lead = /^-?\d/.exec(name)?.[0] ?? "";
  const digit = lead.at(-1);
  const head = digit === undefined ? "" : `${lead.slice(0, -1)}\\${(0x30 + Number(digit)).toString(16)} `;

  return `.${head}${name.slice(lead.length).replace(/[^\w\-\u0080-\u{10ffff}]/gu, (char) => `\\${char}`)}`;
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
  parse(`${selector}{`);

  return judgeText(selector, { judge: byClasses(used), onClass, isThorough: false });
}

/**
 * Where the part of `selector` that requires something ends: the end of the first compound that
 * holds one of `inside`'s names and is followed by a descendant or child combinator, or none.
 */
export function freeFrom(selector: string, inside: Inside): number | undefined {
  for (const complex of parseSelectors(selector).complexes) {
    const free = freeAfter(complex, undefined, false, inside);

    if (free !== undefined) {
      return complex.compounds[free]!.end;
    }
  }

  return undefined;
}

/** Every class name a selector in the tree reads, required or not. */
export function classesOf(nodes: readonly Node[], names = new Set<string>()): Set<string> {
  const run: Run = { judge: {}, onClass: (name) => names.add(name), isThorough: false };

  for (const node of nodes) {
    if (node.kind === "group") {
      classesOf(node.children, names);
    } else if (node.kind === "rule") {
      // A nested rule's `&` reads its parent's classes, which the parent itself has given.
      for (const complex of selectorsOf(node).complexes) {
        judgeComplex(complex, undefined, run, false);
      }
      if (node.children.some(isBlock)) {
        classesOf(node.children, names);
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
 * Every name `selector` reads, in order and once each, its parents' too when it is a nested
 * rule's. Names inside `:not()` and other pseudo-classes that take selectors count only when
 * `isReadingAll` is set; those inside `:is()`, `:where()`, and `:has()` always count.
 */
export function namesIn(selector: string | Resolved, isReadingAll = false): SelectorName[] {
  const names = new Map<string, SelectorName>();
  const note =
    (role: SelectorName["role"]) =>
    (name: string): boolean => {
      const read = role === "element" || role === "attribute" ? name.toLowerCase() : name;

      names.set(`${role} ${read}`, { role, name: read });

      return true;
    };
  const judge: Judge = { class: note("class"), element: note("element"), id: note("id"), attribute: note("attribute") };
  const run: Run = {
    judge,
    // Its parents are noted once each, not once for each list of parents above them.
    key: judge,
    // `onClass` makes the run read the selectors inside `:not()` too; the judge notes their classes.
    onClass: isReadingAll ? () => undefined : undefined,
    isThorough: true,
  };

  if (typeof selector === "string") {
    judgeText(selector, run);
  } else {
    judgeComplex(selector.complex, selector.context, run, true);
  }

  return [...names.values()];
}

/**
 * The names `selector` needs that neither `classes` nor `found` holds, as a selector writes
 * them and as the report lists them.
 */
export function missingFrom(selector: string | Resolved, classes: ClassSet, found: Found): string[] {
  return missingFinder(classes, found)(selector);
}

/**
 * {@link missingFrom} for each selector it is given, judging a nested rule's parents once for all
 * of them, so a parent is not judged again for each rule it holds.
 */
export function missingFinder(classes: ClassSet, found: Found): (selector: string | Resolved) => string[] {
  const judge = { ...byFound(found), ...byClasses(classes, found.inside) };

  return (selector) =>
    typeof selector === "string"
      ? recording((run) => judgeText(selector, run), judge)
      : missingIn(selector.complex, selector.context, judge);
}

// The names in `complex`, nested in `context`, that `judge` does not find, as a selector writes them.
function missingIn(complex: Complex, context: Context | undefined, judge: Judge): string[] {
  return recording((run) => judgeComplex(complex, context, run, true), judge);
}

// The names a judging by `judge` lacks, every name judged, once each.
function recording(judgeIt: (run: Run) => boolean, judge: Judge): string[] {
  const missing: string[] = [];

  judgeIt({ judge, key: judge, isThorough: true, missing });

  return [...new Set(missing)];
}

/**
 * Tells `visit` each selector of every style rule in the tree, as written, trimmed, and as it
 * matches, nested in the rules around it.
 */
export function eachSelector(
  nodes: readonly Node[],
  visit: (selector: string, resolved: Resolved, rule: Rule) => void,
  context?: Context,
): void {
  for (const node of nodes) {
    if (node.kind === "group") {
      eachSelector(node.children, visit, context);
    } else if (node.kind === "rule") {
      const { complexes } = selectorsOf(node);

      for (const complex of complexes) {
        visit(complex.text.trim(), new Resolved(complex, context), node);
      }
      if (node.children.some(isBlock)) {
        eachSelector(node.children, visit, new Context(complexes, context));
      }
    }
  }
}

const KEEP_COMMENT = /^\s*\/\*([\s\S]*)\*\/$/;

// The word of a `frisket keep` comment, `""` for one alone, or nothing for any other node.
function keepWordOf(node: Node): "" | "start" | "end" | undefined {
  const text = isBlock(node) ? undefined : KEEP_COMMENT.exec(node.text)?.[1]?.trim();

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
  block?(node: Node, comment: string, at: number): void;
  /**
   * Told each selector a comment keeps, as written and as it matches, and the comment and where
   * it starts in the text the tree was read from.
   */
  kept?(selector: string, resolved: Resolved, comment: string, at: number): void;
  /** Told each start with no end and each end with no start, and where it starts. */
  unmatched(comment: string, at: number): void;
}

/**
 * Tells `visit` what each `frisket keep` comment in the tree keeps, and each start or end that has
 * no partner, by where the comment starts in the text the tree was read from.
 */
export function eachKeepComment(
  nodes: readonly Node[],
  visit: KeepVisitor,
  context?: Context,
  outer?: [string, number],
): void {
  const { keptBy, unmatched } = keptByComment(nodes);
  // The comment, written as the docs write it, and where it starts.
  const commentAt = (index: number): [string, number] => {
    const node = nodes[index] as Leaf;
    const word = keepWordOf(node);

    return [
      `/* frisket keep${word ? ` ${word}` : ""} */`,
      sourceOf(node, node.text.length - node.text.trimStart().length),
    ];
  };

  for (const index of unmatched) {
    visit.unmatched(...commentAt(index));
  }
  for (const [index, node] of nodes.entries()) {
    const by = keptBy[index];
    const kept = outer ?? (by === undefined ? undefined : commentAt(by));

    if (kept !== undefined && isBlock(node)) {
      visit.block?.(node, ...kept);
      if (outer === undefined && visit.kept !== undefined) {
        eachSelector([node], (selector, resolved) => visit.kept!(selector, resolved, ...kept), context);
      }
    }
    if (node.kind === "group") {
      eachKeepComment(node.children, visit, context, kept);
    } else if (node.kind === "rule" && node.children.some(isBlock)) {
      eachKeepComment(node.children, visit, new Context(selectorsOf(node).complexes, context), kept);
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
  return (
    (node.kind === "statement" || node.kind === "comment") && /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*$/.test(node.text)
  );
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
 * a parent left with neither a declaration nor a nested rule goes.
 */
export function purge(nodes: readonly Node[], used: ClassSet): Node[] {
  return purgeIn(nodes, byClasses(used), undefined);
}

/**
 * Returns the tree without the rules whose elements, ids, or attribute names
 * `found` lacks, judged as {@link purge} judges classes. Classes are left to
 * each source, which knows which of its own a script outside the project sets.
 */
export function trimFound(nodes: readonly Node[], found: Found, onDrop?: OnDrop, isReadingKeep = false): Node[] {
  return purgeIn(nodes, { ...byFound(found), isReadingKeep }, undefined, onDrop);
}

/**
 * {@link purge}, telling `onDrop` each selector it removes and the class names it lacks, for
 * the report.
 */
export function purgeReporting(nodes: readonly Node[], used: ClassSet, onDrop?: OnDrop): Node[] {
  return purgeIn(nodes, byClasses(used), undefined, onDrop);
}

/**
 * {@link purge} of a `css()` stylesheet, with nothing required after a compound that holds one of
 * `inside`'s names and a descendant or child combinator, and what a `frisket keep` comment keeps
 * kept whole, telling `onDrop`, when given, each selector it removes. A `@layer` block of `sheds`
 * goes when the trim empties it.
 */
export function purgeWithin(
  nodes: readonly Node[],
  used: ClassSet,
  inside: Inside,
  onDrop?: OnDrop,
  sheds?: ReadonlySet<Node>,
): Node[] {
  return purgeIn(nodes, { ...byClasses(used, inside), isReadingKeep: true, sheds }, undefined, onDrop);
}

/**
 * Told of each selector a trim removes, as written, and the names it lacks, as a selector
 * writes them (`.card`, `table`, `#main`, `[data-state]`); none when it can never match. The
 * selector also comes as it matches, whose text, as `:is(.card) > .icon` for a nested one, is
 * written only when read.
 */
export type OnDrop = (selector: string, missing: readonly string[], resolved: Resolved) => void;

/* What judging a top-level selector gave each judge that records nothing, so a
   selector a stylesheet repeats, as under each of its media queries, is judged once. */
const answers = new WeakMap<Judge, Map<string, boolean>>();

function isMatching(complex: Complex, context: Context | undefined, judge: Judge): boolean {
  const run: Run = { judge, key: judge, isThorough: false };

  if (context !== undefined) {
    return judgeComplex(complex, context, run, true);
  }

  let known = answers.get(judge);
  const answer = known?.get(complex.text);

  if (answer !== undefined) {
    return answer;
  }

  const isMatch = judgeComplex(complex, undefined, run, true);

  if (known === undefined) {
    known = new Map();
    answers.set(judge, known);
  }
  known.set(complex.text, isMatch);

  return isMatch;
}

// `context` is the selectors of the style rule the nodes are nested in, and none at the top level.
function purgeIn(nodes: readonly Node[], judge: Judge, context: Context | undefined, onDrop?: OnDrop): Node[] {
  const kept: Node[] = [];
  const keptBy = judge.isReadingKeep ? keptByComment(nodes).keptBy : [];

  for (const [index, node] of nodes.entries()) {
    if (keptBy[index] !== undefined) {
      kept.push(node);
    } else if (node.kind === "group") {
      const children = purgeIn(node.children, judge, context, onDrop);

      if ((isLayer(node) && judge.sheds?.has(node) !== true) || children.some((child) => !isHollow(child))) {
        kept.push(withChildren(node, children));
      }
    } else if (node.kind === "rule") {
      const rule = purgeRule(node, judge, context, onDrop);

      if (rule !== undefined) {
        kept.push(rule);
      }
    } else {
      kept.push(node);
    }
  }

  return kept;
}

function purgeRule(
  rule: Rule,
  judge: Judge,
  context: Context | undefined,
  onDrop: OnDrop | undefined,
): Rule | undefined {
  const { complexes } = selectorsOf(rule);
  const isMatched = complexes.map((complex) => isMatching(complex, context, judge));
  const matching = complexes.filter((_, index) => isMatched[index]);
  // The selectors that cannot match, told to `onDrop` once they are removed.
  const reportDropped = (): void => {
    if (onDrop === undefined) {
      return;
    }
    for (const [index, complex] of complexes.entries()) {
      if (!isMatched[index]) {
        onDrop(complex.text.trim(), missingIn(complex, context, judge), new Resolved(complex, context));
      }
    }
  };
  const written = (): string => matching.map(({ text }) => text).join(",");

  if (!rule.children.some(isBlock)) {
    reportDropped();

    return matching.length > 0 ? withPrelude(rule, written()) : undefined;
  }

  /* Nested rules are judged by the whole selector, not only the selectors that
     can match: `:not(&)` matches where the parent's classes are missing. */
  const children = purgeIn(rule.children, judge, new Context(complexes, context), onDrop);
  const hasNestedKept = children.some(isBlock);

  if (matching.length === 0 ? !holdsMatchable(children, judge) : children.every(isHollow)) {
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
  return withPrelude(withChildren(rule, children), hasNestedKept ? rule.prelude : written());
}

/* Whether nodes a trim kept in a rule that cannot match may match: a nested
   rule or at-rule, or a block a `frisket keep` comment keeps. The declarations
   of a `@media` or other group block apply to the rule's elements, which none
   can be, so a block holding only them goes with it. */
function holdsMatchable(nodes: readonly Node[], judge: Judge): boolean {
  const keptBy = judge.isReadingKeep ? keptByComment(nodes).keptBy : [];

  return nodes.some(
    (node, index) =>
      node.kind === "rule" ||
      node.kind === "at-rule" ||
      (node.kind === "group" && (keptBy[index] !== undefined || holdsMatchable(node.children, judge))),
  );
}

// `block` holding `children`, itself when they are the ones it holds.
function withChildren<T extends Node & { children: readonly Node[] }>(block: T, children: readonly Node[]): T {
  return children.length === block.children.length && children.every((child, index) => child === block.children[index])
    ? block
    : { ...block, children };
}

// `rule` with the selector list `prelude`, which comes from where its first selector stood.
function withPrelude(rule: Rule, prelude: string): Rule {
  if (prelude === rule.prelude) {
    return rule;
  }

  const at = sourceOf(rule, rule.prelude.length - rule.prelude.trimStart().length);

  return rule.fixed ? { ...rule, prelude } : { ...rule, prelude, pieces: [{ at: 0, source: at, isFixed: true }] };
}

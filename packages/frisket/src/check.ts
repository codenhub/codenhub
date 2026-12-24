/* `frisket check`: whether a selector the trim removed matches an element of a
   built page. The pages are parsed with `htmlparser2` and matched with
   `css-select`, optional peers loaded only here. */

import type * as CssSelect from "css-select";
import type * as Htmlparser2 from "htmlparser2";

import { type Complex, type Compound, parseSelectors, type Pseudo, type SelectorList } from "./syntax/selectors.ts";

/** A selector the trim removed, with nesting resolved, and where it came from. */
export interface RemovedSelector {
  readonly source: string;
  /** The selector with `&` resolved, as `:is(.card) > .icon`. */
  readonly selector: string;
  /** The names no file showed, as the report lists them. */
  readonly missing: readonly string[];
}

/** A removed selector that matches an element, with the pages it matches, in the order they were read. */
export interface Match extends RemovedSelector {
  readonly pages: readonly string[];
}

/* The pseudo-classes whose answer the HTML holds. Every other one, such as
   `:hover`, `:checked` or a name this list does not know, depends on what the
   reader does or cannot be tested, so it is left out in the direction that
   lets the selector match: an extra match can be inspected, a missed one
   breaks a page silently. */
const STRUCTURAL = new Set([
  "first-child",
  "last-child",
  "only-child",
  "first-of-type",
  "last-of-type",
  "only-of-type",
  "nth-child",
  "nth-last-child",
  "nth-of-type",
  "nth-last-of-type",
  "empty",
  "root",
  "any-link",
  "disabled",
  "enabled",
  "required",
  "optional",
  "read-only",
  "read-write",
]);
// `:nth-child(2 of S)` counts the siblings S matches, so it is tested only when S is.
const COUNTING = new Set(["nth-child", "nth-last-child"]);
const LISTS = new Set(["is", "where", "matches", "any", "-webkit-any", "-moz-any"]);
// Written with one colon by older stylesheets.
const LEGACY_ELEMENTS = new Set(["before", "after", "first-line", "first-letter"]);
/**
 * `selector` as `css-select` can test it against a page: without pseudo-elements, and without
 * each pseudo-class the HTML cannot answer, taken as true where that lets the selector match and as
 * false inside a negation, so `.a:not(:hover)` reads as `.a`. Undefined for a selector that can
 * then never match.
 */
export function forMatching(selector: string): string | undefined {
  // The lists being read, innermost last, each waiting for the one after it.
  const lists = [list(parseSelectors(selector), selector, false, { isStripped: false })];
  let read: string | undefined;

  for (;;) {
    const step = lists.at(-1)!.next(read);

    if (!step.done) {
      lists.push(list(...step.value));
      read = undefined;
    } else if (lists.length === 1) {
      return step.value;
    } else {
      lists.pop();
      read = step.value;
    }
  }
}

interface State {
  isStripped: boolean;
}

/* Reads a selector, yielding each selector list inside it, with the text its
   parts stand in and how to read it, to be read as {@link list} reads it, which
   comes back as the value of the `yield`, so a selector nested deep reads
   without deepening the call stack. */
type Reads<T> = Generator<
  [selectors: SelectorList, source: string, isNegated: boolean, state: State],
  T,
  string | undefined
>;

// A selector list, without the selectors that cannot match; undefined when none can.
function* list(selectors: SelectorList, source: string, isNegated: boolean, state: State): Reads<string | undefined> {
  const kept: string[] = [];

  for (const selector of selectors.complexes) {
    const one = yield* complex(selector, source, isNegated, state);

    if (one !== undefined) {
      kept.push(one.trim());
    }
  }

  return kept.length === 0 ? undefined : kept.join(", ");
}

// A complex selector, or a relative one as `:has()` takes; undefined when one of its compounds cannot match.
function* complex(selector: Complex, source: string, isNegated: boolean, state: State): Reads<string | undefined> {
  let out = "";
  let at = selector.start;

  for (const each of selector.compounds) {
    const kept = yield* compound(each, source, isNegated, state);

    if (kept === undefined) {
      return undefined;
    }
    out += `${source.slice(at, each.start)}${kept}`;
    at = each.end;
  }

  return out + source.slice(at, selector.end);
}

// A compound selector, with what cannot be tested left out; `*` when nothing is left, undefined when it cannot match.
function* compound(selector: Compound, source: string, isNegated: boolean, state: State): Reads<string | undefined> {
  let out = "";
  let at = selector.start;

  for (const simple of selector.simples) {
    if (simple.kind !== "pseudo") {
      continue;
    }
    out += source.slice(at, simple.start);
    at = simple.end;

    const name = simple.name.toLowerCase();

    if (simple.isElement || LEGACY_ELEMENTS.has(name)) {
      state.isStripped = true;
      continue;
    }

    const kept = yield* pseudoClass(simple, source, isNegated, state);

    if (kept === undefined) {
      return undefined;
    }
    out += kept;
  }
  out += source.slice(at, selector.end);

  return out === "" ? "*" : out;
}

// The pseudo-class as written or rewritten, "" when it always holds, undefined when it never does.
function* pseudoClass(pseudo: Pseudo, source: string, isNegated: boolean, state: State): Reads<string | undefined> {
  const name = pseudo.name.toLowerCase();
  const untestable = (): string | undefined => {
    state.isStripped = true;

    return isNegated ? undefined : "";
  };

  if (pseudo.selectors !== undefined && (name === "not" || LISTS.has(name) || name === "has")) {
    const inner = yield [pseudo.selectors, source, name === "not" ? !isNegated : isNegated, state];

    if (name === "not") {
      // `:not()` of selectors none of which can match holds for every element.
      return inner === undefined ? "" : `:not(${inner})`;
    }

    return inner === undefined ? undefined : `:${name}(${inner})`;
  }
  if (!STRUCTURAL.has(name)) {
    return untestable();
  }
  if (pseudo.argument === undefined) {
    return `:${name}`;
  }

  const of = COUNTING.has(name) ? /\sof\s/i.exec(pseudo.argument) : null;

  if (of !== null) {
    const inner: State = { isStripped: false };
    const counted = pseudo.argument.slice(of.index + of[0].length);

    yield [parseSelectors(counted), counted, isNegated, inner];
    // A state among the counted siblings shifts which index each one has, either way.
    if (inner.isStripped) {
      return untestable();
    }
  }

  return `:${name}(${pseudo.argument})`;
}

type Document = ReturnType<typeof Htmlparser2.parseDocument>;
type Node = Document | Document["children"][number];

interface Peers {
  parse(html: string): Document;
  /** A test for one page, or the reason `css-select` cannot read the selector. */
  compile(selector: string): ((page: Document) => boolean) | Error;
}

const INSTALL = "npm install -D htmlparser2 css-select";

/** Loads `htmlparser2` and `css-select` from the project, or fails naming the command that installs them. */
export async function loadPeers(): Promise<Peers> {
  let htmlparser2: typeof Htmlparser2;
  let cssSelect: typeof CssSelect;

  try {
    [htmlparser2, cssSelect] = await Promise.all([import("htmlparser2"), import("css-select")]);
  } catch (error) {
    if (isMissing(error)) {
      throw new Error(`frisket check needs htmlparser2 and css-select; run "${INSTALL}" in the project.`, {
        cause: error,
      });
    }
    throw new Error(
      `cannot load htmlparser2 or css-select: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    );
  }

  return {
    parse(html) {
      const page = htmlparser2.parseDocument(html);

      addTableParents(page, htmlparser2);
      return page;
    },
    compile(selector) {
      try {
        const query = cssSelect.compile<Node, Node>(selector);

        return (page) => cssSelect.selectOne<Node, Node>(query, page) !== null;
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    },
  };
}

// Only a peer itself missing: a module one of them fails to load is an error.
function isMissing(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (
      (cause as { code?: string }).code === "ERR_MODULE_NOT_FOUND" &&
      /['"](?:htmlparser2|css-select)['"]/.test(cause.message)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * The removed selectors that match an element on one of the pages, each with the pages it matches,
 * reading one page at a time. A selector `css-select` cannot read counts as a match, with the reason.
 */
export function matchPages(
  removed: readonly RemovedSelector[],
  pages: Iterable<{ file: string; text: string }>,
  peers: Peers,
): { matches: (Match & { reason?: string })[]; pageCount: number } {
  const tests = removed.flatMap((selector) => {
    const testable = forMatching(flattenParents(selector.selector));

    return testable === undefined
      ? []
      : [{ selector, test: peers.compile(testable), needs: needsOf(testable), pages: [] as string[] }];
  });
  let pageCount = 0;

  for (const { file, text } of pages) {
    const page = peers.parse(text);
    const held = namesOn(page);

    pageCount += 1;
    for (const entry of tests) {
      if (
        typeof entry.test === "function" &&
        entry.needs.some((names) => names.every((name) => held.has(name))) &&
        entry.test(page)
      ) {
        entry.pages.push(file);
      }
    }
  }

  return {
    matches: tests.flatMap(({ selector, test, pages: matched }) => {
      if (test instanceof Error) {
        return [{ ...selector, pages: [], reason: test.message }];
      }

      return matched.length === 0 ? [] : [{ ...selector, pages: matched }];
    }),
    pageCount,
  };
}

// A single parent wrapped in :is() for specificity can match as written. Feeding
// every wrapper to css-select instead can overflow its stack on deep descendants.
function flattenParents(selector: string): string {
  if (!selector.startsWith(":is(")) {
    return selector;
  }
  let list = parseSelectors(selector);
  const tails: string[] = [];

  while (list.complexes.length === 1) {
    const complex = list.complexes[0]!;
    const first = complex.compounds[0];
    const parent = first?.simples[0];

    if (
      first?.simples.length !== 1 ||
      parent?.kind !== "pseudo" ||
      parent.name !== "is" ||
      parent.start !== complex.start ||
      parent.end !== first.end ||
      parent.selectors?.complexes.length !== 1 ||
      parent.selectors.complexes[0]!.leading !== ""
    ) {
      break;
    }
    tails.push(selector.slice(parent.end, complex.end));
    list = parent.selectors;
  }

  return list.text + tails.reverse().join("");
}

type Element = Extract<Node, { attribs: unknown }>;

// htmlparser2 keeps the source tree. Insert the missing groups before any
// selector runs so combinators, negations and child indices see the same tree.
function addTableParents(page: Document, html: typeof Htmlparser2): void {
  const pending: Node[] = [page];

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (!("children" in node)) {
      continue;
    }
    if ("attribs" in node && ["table", "thead", "tbody", "tfoot"].includes(node.name)) {
      groupChildren(node, html);
    }
    for (const child of node.children) {
      pending.push(child);
    }
  }
}

function groupChildren(parent: Element, html: typeof Htmlparser2): void {
  const children = parent.children;
  let group: Element | undefined;

  parent.children = [];
  for (const child of children) {
    const name = "attribs" in child ? child.name : undefined;
    const cell = name === "td" || name === "th";
    const wrapper =
      parent.name === "table"
        ? name === "col"
          ? "colgroup"
          : name === "tr" || cell
            ? "tbody"
            : undefined
        : cell
          ? "tr"
          : undefined;

    if (name !== undefined && group?.name !== wrapper) {
      const element = wrapper === undefined ? undefined : html.parseDocument(`<${wrapper}></${wrapper}>`).children[0];

      group = element !== undefined && "attribs" in element ? element : undefined;
      if (group !== undefined) {
        append(parent, group);
      }
    }
    append(group ?? parent, child);
  }
}

// Rebuild sibling links in one pass, avoiding a splice per row on large tables.
function append(parent: Element, child: Document["children"][number]): void {
  child.parent = parent;
  child.prev = parent.children.at(-1) ?? null;
  child.next = null;
  if (child.prev !== null) {
    child.prev.next = child;
  }
  parent.children.push(child);
}

/* For each selector of the list `selector`, the classes, as `.card`, and ids,
   as `#main`, the page must hold for it to match: each it names outside
   `:not()`, and outside an `:is()`, `:where()`, or `:has()` that lists
   alternatives. A page that lacks one cannot match that selector. */
function needsOf(selector: string): string[][] {
  return parseSelectors(selector).complexes.map((one) => {
    const names: string[] = [];
    const selectors = [one];

    for (let each = selectors.pop(); each !== undefined; each = selectors.pop()) {
      for (const simple of each.compounds.flatMap((compound) => compound.simples)) {
        if (simple.kind === "class" || simple.kind === "id") {
          names.push(`${simple.raw[0]}${simple.name}`);
        } else if (simple.kind === "pseudo" && simple.selectors?.complexes.length === 1) {
          const name = simple.name.toLowerCase();

          if (LISTS.has(name) || name === "has") {
            selectors.push(simple.selectors.complexes[0]!);
          }
        }
      }
    }

    return names;
  });
}

/* The classes, as `.card`, and ids, as `#main`, of every element on the page,
   a class attribute split at any whitespace, as `css-select` splits it. */
function namesOn(page: Document): Set<string> {
  const names = new Set<string>();
  const nodes: Node[] = [page];

  for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
    if ("attribs" in node) {
      const { class: classes, id } = node.attribs;

      for (const name of classes?.split(/\s+/) ?? []) {
        names.add(`.${name}`);
      }
      if (id !== undefined) {
        names.add(`#${id}`);
      }
    }
    if ("children" in node) {
      for (const child of node.children) {
        nodes.push(child);
      }
    }
  }

  return names;
}

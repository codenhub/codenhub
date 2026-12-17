/* `frisket check`: whether a selector the trim removed matches an element of a
   built page. The pages are parsed with `htmlparser2` and matched with
   `css-select`, optional peers loaded only here. */

import type * as CssSelect from "css-select";
import type * as Htmlparser2 from "htmlparser2";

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
const IDENT_CHAR = /[\w-]|\P{ASCII}/u;

/**
 * `selector` as `css-select` can test it against a page: without pseudo-elements, and without
 * each pseudo-class the HTML cannot answer, taken as true where that lets the selector match and as
 * false inside a negation, so `.a:not(:hover)` reads as `.a`. Undefined for a selector that can
 * then never match.
 */
export function forMatching(selector: string): string | undefined {
  // The lists being read, innermost last, each waiting for the one after it.
  const lists = [list(selector, false, { isStripped: false })];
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

/* Reads a selector, yielding each selector list inside it, with how to read
   it, to be read as {@link list} reads it, which comes back as the value of
   the `yield`, so a selector nested deep reads without deepening the call stack. */
type Reads<T> = Generator<[text: string, isNegated: boolean, state: State], T, string | undefined>;

// A selector list, without the selectors that cannot match; undefined when none can.
function* list(text: string, isNegated: boolean, state: State): Reads<string | undefined> {
  const kept: string[] = [];

  for (const selector of splitTop(text, ",")) {
    const one = yield* complex(selector.trim(), isNegated, state);

    if (one !== undefined) {
      kept.push(one);
    }
  }

  return kept.length === 0 ? undefined : kept.join(", ");
}

// A complex selector, or a relative one as `:has()` takes; undefined when one of its compounds cannot match.
function* complex(text: string, isNegated: boolean, state: State): Reads<string | undefined> {
  let out = "";
  let index = 0;

  while (index < text.length) {
    if (/[\s>+~]/.test(text[index]!)) {
      out += text[index];
      index += 1;
      continue;
    }

    const start = index;

    while (index < text.length && !/[\s>+~]/.test(text[index]!)) {
      index = endOf(text, index);
    }

    const kept = yield* compound(text.slice(start, index), isNegated, state);

    if (kept === undefined) {
      return undefined;
    }
    out += kept;
  }

  return out;
}

// A compound selector, with what cannot be tested left out; `*` when nothing is left, undefined when it cannot match.
function* compound(text: string, isNegated: boolean, state: State): Reads<string | undefined> {
  let out = "";
  let index = 0;

  while (index < text.length) {
    if (text[index] !== ":") {
      const start = index;

      while (index < text.length && text[index] !== ":") {
        index = endOf(text, index);
      }
      out += text.slice(start, index);
      continue;
    }

    const isElement = text[index + 1] === ":";
    const nameStart = index + (isElement ? 2 : 1);
    let end = nameStart;

    while (end < text.length && (text[end] === "\\" || IDENT_CHAR.test(text[end]!))) {
      end = endOf(text, end);
    }

    const name = text.slice(nameStart, end).toLowerCase();
    let argument: string | undefined;

    if (text[end] === "(") {
      const close = endOf(text, end);

      argument = text.slice(end + 1, close - 1);
      end = close;
    }

    const isPseudoElement = isElement || LEGACY_ELEMENTS.has(name);
    const kept = isPseudoElement ? "" : yield* pseudoClass(name, argument, isNegated, state);

    if (isPseudoElement) {
      state.isStripped = true;
    }
    if (kept === undefined) {
      return undefined;
    }
    out += kept;
    index = end;
  }

  return out === "" ? "*" : out;
}

// The pseudo-class as written or rewritten, "" when it always holds, undefined when it never does.
function* pseudoClass(
  name: string,
  argument: string | undefined,
  isNegated: boolean,
  state: State,
): Reads<string | undefined> {
  const untestable = (): string | undefined => {
    state.isStripped = true;

    return isNegated ? undefined : "";
  };

  if (argument !== undefined && (name === "not" || LISTS.has(name) || name === "has")) {
    const inner = yield [argument, name === "not" ? !isNegated : isNegated, state];

    if (name === "not") {
      // `:not()` of selectors none of which can match holds for every element.
      return inner === undefined ? "" : `:not(${inner})`;
    }

    return inner === undefined ? undefined : `:${name}(${inner})`;
  }
  if (!STRUCTURAL.has(name)) {
    return untestable();
  }
  if (argument === undefined) {
    return `:${name}`;
  }

  const of = COUNTING.has(name) ? /\sof\s/i.exec(argument) : null;

  if (of !== null) {
    const inner: State = { isStripped: false };
    const selector = argument.slice(of.index + of[0].length);

    yield [selector, isNegated, inner];
    // A state among the counted siblings shifts which index each one has, either way.
    if (inner.isStripped) {
      return untestable();
    }
  }

  return `:${name}(${argument})`;
}

// Splits at each `separator` outside parentheses, brackets, strings, and escapes.
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let index = 0;

  while (index < text.length) {
    if (text[index] === separator) {
      parts.push(text.slice(start, index));
      start = index + 1;
      index += 1;
    } else {
      index = endOf(text, index);
    }
  }
  parts.push(text.slice(start));

  return parts;
}

// The index past the escape, string, or bracketed group that starts at `index`, or past the one character there.
function endOf(text: string, index: number): number {
  if (text[index] !== "(" && text[index] !== "[") {
    return endOfToken(text, index);
  }

  // `close` closes the innermost bracket open, and `outer` what closes each one around it, the nearest last.
  let close = text[index] === "(" ? ")" : "]";
  const outer: string[] = [];
  let at = index + 1;

  while (at < text.length) {
    const char = text[at];

    if (char === close) {
      if (outer.length === 0) {
        return at + 1;
      }
      close = outer.pop()!;
      at += 1;
    } else if (char === "(" || char === "[") {
      outer.push(close);
      close = char === "(" ? ")" : "]";
      at += 1;
    } else {
      at = endOfToken(text, at);
    }
  }

  return text.length;
}

// The index past the escape or string that starts at `index`, or past the one character there.
function endOfToken(text: string, index: number): number {
  const char = text[index];

  if (char === "\\") {
    const hex = /^[0-9a-fA-F]{1,6}\s?/.exec(text.slice(index + 1, index + 8));

    return Math.min(text.length, index + 1 + (hex === null ? 1 : hex[0].length));
  }
  if (char === '"' || char === "'") {
    let at = index + 1;

    while (at < text.length && text[at] !== char) {
      at += text[at] === "\\" ? 2 : 1;
    }

    return Math.min(text.length, at + 1);
  }

  return index + 1;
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
    parse: (html) => htmlparser2.parseDocument(html),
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
    const testable = forMatching(selector.selector);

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

/* A class or id name, and an escape in one, as `css-what`, which `css-select`
   reads a selector with, reads them, so each name is the one it tests. */
const NAME = /(?:\\(?:[\da-f]{1,6}\s?|.)|[\w\u00B0-\uFFFF-])+/y;
const NAME_START = /[\w\u00B0-\uFFFF\\-]/;
const ESCAPE = /\\([\da-f]{1,6}\s?|(\s)|.)/gi;

/* For each selector of the list `selector`, the classes, as `.card`, and ids,
   as `#main`, the page must hold for it to match: each it names outside
   `:not()`, and outside an `:is()`, `:where()`, or `:has()` that lists
   alternatives. A page that lacks one cannot match that selector. */
function needsOf(selector: string): string[][] {
  return splitTop(selector, ",").map((one) => {
    const names: string[] = [];
    const texts = [one];

    for (let text = texts.pop(); text !== undefined; text = texts.pop()) {
      let index = 0;

      while (index < text.length) {
        const char = text[index]!;

        if ((char === "." || char === "#") && NAME_START.test(text[index + 1] ?? "")) {
          NAME.lastIndex = index + 1;

          const name = NAME.exec(text);

          if (name === null) {
            index += 1;
            continue;
          }
          names.push(`${char}${unescapeName(name[0])}`);
          index = NAME.lastIndex;
        } else if (char === ":") {
          const nameStart = index + (text[index + 1] === ":" ? 2 : 1);
          let end = nameStart;

          while (end < text.length && (text[end] === "\\" || IDENT_CHAR.test(text[end]!))) {
            end = endOf(text, end);
          }

          const name = text.slice(nameStart, end).toLowerCase();

          if (text[end] === "(") {
            const close = endOf(text, end);
            const argument = text.slice(end + 1, close - 1);

            if ((LISTS.has(name) || name === "has") && splitTop(argument, ",").length === 1) {
              texts.push(argument);
            }
            end = close;
          }
          index = end;
        } else {
          index = endOf(text, index);
        }
      }
    }

    return names;
  });
}

function unescapeName(name: string): string {
  return name.replace(ESCAPE, (_, escaped: string, space: string | undefined) => {
    const code = Number.parseInt(escaped, 16);

    if (Number.isNaN(code) || space !== undefined) {
      return escaped;
    }

    return code === 0 || code > 0x10_ff_ff ? "\uFFFD" : String.fromCodePoint(code);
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

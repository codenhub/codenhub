/* A stylesheet as a lossless tree, read once by the tokenizer: every block,
   nested rules included, is a node with its children, and every node keeps
   where it starts in the text it was read from, so writing the tree back gives
   the same bytes, and a source map follows each node to its place in the file.

   It reads a stylesheet as frisket has always cut it up, which no rule of CSS
   fixes for text that is not CSS: a comment that starts a statement is a node
   of its own, with the whitespace before it; a statement ends at its `;`, at the
   top level too; and a custom property's value, as `--x:{a:b}`, ends at its `;`
   whatever braces it holds. A node's leading whitespace is part of it. Text
   that is no valid CSS stays as written, in the node it falls in. */

import { closerOf, endOfComment, Token, Tokenizer } from "./tokens.ts";

/** How many levels a stylesheet nests: blocks, and on their own the brackets of a block's prelude, as a selector's parentheses. */
export const MAX_DEPTH = 1000;

/** A stylesheet that nests more than {@link MAX_DEPTH} levels deep, with the line where it passes the limit. */
export class NestingError extends Error {
  readonly line: number;
  readonly #problem: string;

  constructor(line: number, problem = `nests more than ${MAX_DEPTH} levels deep`) {
    super(`line ${line}: ${problem}`);
    this.line = line;
    this.#problem = problem;
  }

  /** The error naming `file`, as other stylesheet errors do: `app.css:1001: …`. */
  in(file: string): Error {
    return new Error(`${file}:${this.line}: ${this.#problem}`, { cause: this });
  }
}

/**
 * Where a part of a node's head, from `at` in it, comes from in the text the tree was read from:
 * from `source` on, character for character, or, `isFixed`, all of it from `source`, as text a
 * pass wrote does.
 */
export interface Piece {
  readonly at: number;
  readonly source: number;
  readonly isFixed: boolean;
}

interface Located {
  /** Where the node starts in the text it was read from, its leading whitespace included. */
  readonly start: number;
  /** Whether the node was written by a pass rather than read, so all of it maps to `start`. */
  readonly fixed?: true;
}

interface Edited extends Located {
  /** Where each part of a head a pass rewrote comes from; none for a head as read. */
  readonly pieces?: readonly Piece[];
}

/** A comment that starts a statement, with the whitespace before it. */
export interface Comment extends Edited {
  readonly kind: "comment";
  readonly text: string;
}

/** An at-rule without a block, as `@import`, or text that is no rule, with its `;` when it has one. */
export interface Statement extends Edited {
  readonly kind: "statement";
  readonly text: string;
}

/** A declaration in a block, as `color: red;`, with its `;` when it has one. */
export interface Declaration extends Edited {
  readonly kind: "declaration";
  readonly text: string;
}

interface BlockOf<Kind extends string> extends Edited {
  readonly kind: Kind;
  /** Everything before the `{`, its leading whitespace included. */
  readonly prelude: string;
  readonly children: readonly Node[];
  /** Where its `{` is. */
  readonly open: number;
  /** Where its `}` is, or the end of the text for a block never closed, which writing closes. */
  readonly close: number;
  readonly isClosed: boolean;
}

/** A style rule: its selector list, and its declarations and nested rules. */
export type Rule = BlockOf<"rule">;

/** An at-rule that holds rules: `@media`, `@supports`, `@layer`, `@container`, `@scope`, or `@starting-style`. */
export interface Group extends BlockOf<"group"> {
  /** The at-rule's name as written, with its `@`. */
  readonly name: string;
}

/** Any other at-rule with a block, which a trim keeps whole, as `@keyframes` or `@font-face`. */
export interface AtRule extends BlockOf<"at-rule"> {
  /** The at-rule's name as written, with its `@`. */
  readonly name: string;
}

/** One piece of a stylesheet that {@link parse} reads. */
export type Node = Comment | Statement | Declaration | Rule | Group | AtRule;
export type Leaf = Comment | Statement | Declaration;
export type Block = Rule | Group | AtRule;

/** Whether `node` has a block of children. */
export function isBlock(node: Node): node is Block {
  return node.kind === "rule" || node.kind === "group" || node.kind === "at-rule";
}

const GROUPS = new Set(["@media", "@supports", "@layer", "@container", "@scope", "@starting-style"]);
const AT_NAME = /^\s*(@[\w-]+)/;
/* A custom property's declaration starts here, as `--x:` in a rule's body. Its
   value may hold braces, as `--x:{a:b}`, and still ends at its `;`: CSS never
   reads a rule whose prelude starts this way. */
const CUSTOM_PROPERTY = /^\s*--(?:[\w-]|\\[^\n]|\P{ASCII})*\s*:/u;
const LINE_BREAK = /\r\n?|\n|\f/;

/** The line of `css` that `index` falls on, from 1, a CRLF one line break. */
export function lineAt(css: string, index: number): number {
  return css.slice(0, index).split(LINE_BREAK).length;
}

// What JavaScript reads as whitespace, as `\s` does, which a statement may start with before a comment.
function isSpace(code: number): boolean {
  return code <= 0x20
    ? code === 0x20 || (code >= 0x09 && code <= 0x0d)
    : code >= 0x80 && /\s/.test(String.fromCharCode(code));
}

// A block being read, and the children read in it so far.
interface Frame {
  readonly prelude: string;
  readonly start: number;
  readonly open: number;
  readonly name: string | undefined;
  readonly isBody: boolean;
  readonly children: Node[];
}

/**
 * Reads a stylesheet into a tree. {@link serialize} writes it back to the same bytes, and closes a
 * block never closed. A stylesheet that nests more than 1,000 levels deep fails, naming the line
 * where it passes the limit.
 *
 * @param css - The stylesheet.
 * @returns The stylesheet's top-level nodes, in order.
 */
export function parse(css: string): Node[] {
  return new Reader(css, undefined).read();
}

// Reads text a pass wrote, every node mapping to `anchor` in the text the tree around it was read from.
export function parseAt(css: string, anchor: number): Node[] {
  return new Reader(css, anchor).read();
}

/** {@link parse} of the stylesheet `file`, which a {@link NestingError} it fails with then names, as in `app.css:1001: …`. */
export function parseFile(file: string, css: string): Node[] {
  try {
    return parse(css);
  } catch (error) {
    throw error instanceof NestingError ? error.in(file) : error;
  }
}

class Reader {
  readonly #css: string;
  readonly #anchor: number | undefined;
  readonly #tokens: Tokenizer;
  readonly #frames: Frame[] = [];
  readonly #closers: number[] = [];
  #children: Node[] = [];
  #isBody = false;

  constructor(css: string, anchor: number | undefined) {
    this.#css = css;
    this.#anchor = anchor;
    this.#tokens = new Tokenizer(css);
  }

  read(): Node[] {
    const css = this.#css;
    const root = this.#children;
    let index = 0;

    while (index < css.length) {
      let first = index;

      while (first < css.length && isSpace(css.charCodeAt(first))) {
        first++;
      }
      if (first >= css.length) {
        this.#leaf("statement", index, css.length);
        break;
      }

      const code = css.charCodeAt(first);

      /* A comment between rules, such as Tailwind's licence banner, is kept as it
         is rather than read as part of the next prelude, together with the
         whitespace before it: a package's own head follows the banner on a
         new line, and read into the prelude it hid the at-rule after it. */
      if (code === 0x2f && css.charCodeAt(first + 1) === 0x2a) {
        const end = endOfComment(css, first);

        this.#leaf("comment", index, end);
        index = end;
      } else if (code === 0x7d && this.#frames.length > 0) {
        if (first > index) {
          this.#leaf("statement", index, first);
        }
        this.#close(first, true);
        index = first + 1;
      } else {
        index = this.#segment(index, first);
      }
    }
    while (this.#frames.length > 0) {
      this.#close(css.length, false);
    }

    return root;
  }

  // Reads the statement, declaration, or block head that starts at `index`, its first token at `first`, and returns where the next starts.
  #segment(index: number, first: number): number {
    const css = this.#css;
    const tokens = this.#tokens;
    const closers = this.#closers;
    const isCustom =
      css.charCodeAt(first) === 0x2d &&
      css.charCodeAt(first + 1) === 0x2d &&
      CUSTOM_PROPERTY.test(css.slice(index, index + 256));
    // 0 before the first token, 1 past a first ident, 2 past its colon, 3 for anything else.
    let shape = 0;
    // The first bracket that nests past the limit, which fails once the head opens a block.
    let past: number | undefined;

    closers.length = 0;
    tokens.end = first;
    for (;;) {
      const type = tokens.next();

      if (type === Token.eof) {
        this.#leaf(shape === 2 ? "declaration" : "statement", index, css.length);

        return css.length;
      }
      if (type !== Token.whitespace && type !== Token.comment && shape < 2) {
        shape = shape === 0 && type === Token.ident ? 1 : shape === 1 && type === Token.colon ? 2 : 3;
      }
      if (closers.length === 0) {
        if (type === Token.semicolon) {
          this.#leaf(shape === 2 ? "declaration" : "statement", index, tokens.end);

          return tokens.end;
        }
        if (type === Token.closeCurly && this.#frames.length > 0) {
          this.#leaf(shape === 2 ? "declaration" : "statement", index, tokens.start);
          this.#close(tokens.start, true);

          return tokens.end;
        }
        if (type === Token.openCurly && !isCustom) {
          if (past !== undefined) {
            throw new NestingError(lineAt(css, past));
          }
          if (this.#frames.length >= MAX_DEPTH) {
            throw new NestingError(lineAt(css, tokens.start));
          }
          this.#open(index, tokens.start);

          return tokens.end;
        }
      } else if (type === closers.at(-1)) {
        closers.pop();
        continue;
      }

      const closer = closerOf(type);

      if (closer !== 0) {
        closers.push(closer);
        if (closers.length > MAX_DEPTH) {
          past ??= tokens.start;
        }
      }
    }
  }

  #leaf(kind: "comment" | "statement" | "declaration", from: number, to: number): void {
    const text = this.#css.slice(from, to);
    const start = this.#anchor ?? from;
    const read = kind === "declaration" && !this.#isBody ? "statement" : kind;

    this.#children.push(
      this.#anchor === undefined
        ? ({ kind: read, text, start } as Node)
        : ({ kind: read, text, start, fixed: true } as Node),
    );
  }

  #open(start: number, open: number): void {
    const prelude = this.#css.slice(start, open);
    const name = AT_NAME.exec(prelude)?.[1];
    const isBody = this.#isBody || name === undefined || !GROUPS.has(name);

    this.#frames.push({ prelude, start, open, name, isBody: this.#isBody, children: this.#children });
    this.#children = [];
    this.#isBody = isBody;
  }

  #close(close: number, isClosed: boolean): void {
    const frame = this.#frames.pop()!;
    const children = this.#children;
    const anchor = this.#anchor;
    const { prelude, name } = frame;
    const at =
      anchor === undefined
        ? { start: frame.start, open: frame.open, close }
        : { start: anchor, open: anchor, close: anchor, fixed: true as const };
    const node: Block =
      name === undefined
        ? { kind: "rule", prelude, children, ...at, isClosed }
        : GROUPS.has(name)
          ? { kind: "group", name, prelude, children, ...at, isClosed }
          : { kind: "at-rule", name, prelude, children, ...at, isClosed };

    this.#children = frame.children;
    this.#isBody = frame.isBody;
    this.#children.push(node);
  }
}

/** The lines where blocks never closed open, in the order of the text. */
export function unclosedBlockLines(nodes: readonly Node[], css: string): number[] {
  const opens: number[] = [];
  const visit = (list: readonly Node[]): void => {
    for (const node of list) {
      if (isBlock(node)) {
        if (!node.isClosed) {
          opens.push(node.open);
        }
        visit(node.children);
      }
    }
  };

  visit(nodes);

  return opens.map((open) => lineAt(css, open));
}

/** The nodes inside `node`, or none for a leaf. */
export function childrenOf(node: Node): readonly Node[] {
  return isBlock(node) ? node.children : [];
}

/** The text a node starts with: a leaf's whole text, or a block's prelude. */
export function headOf(node: Node): string {
  return isBlock(node) ? node.prelude : node.text;
}

/** Where `at` in the head of `node`, its text or prelude, comes from in the text the tree was read from. */
export function sourceOf(node: Node, at: number): number {
  if (node.fixed) {
    return node.start;
  }

  const { pieces } = node;

  if (pieces === undefined) {
    return node.start + at;
  }

  let piece = pieces[0]!;

  for (const each of pieces) {
    if (each.at > at) {
      break;
    }
    piece = each;
  }

  return piece.isFixed ? piece.source : piece.source + at - piece.at;
}

/**
 * Where each part of a head comes from once its text from `from` to `to` is replaced with text
 * `length` long, all of which comes from where `from` did; none for a node a pass wrote.
 */
export function piecesAfter(node: Node, from: number, to: number, length: number): readonly Piece[] | undefined {
  if (node.fixed) {
    return undefined;
  }

  const head = headOf(node);
  const shift = length - (to - from);
  const pieces: Piece[] = (node.pieces ?? [{ at: 0, source: node.start, isFixed: false }]).filter(
    (piece) => piece.at < from,
  );

  pieces.push({ at: from, source: sourceOf(node, from), isFixed: true });
  if (to < head.length) {
    const after = node.pieces?.filter((piece) => piece.at > to) ?? [];
    const source = sourceOf(node, to);
    const within = node.pieces?.findLast((piece) => piece.at <= to);

    pieces.push({ at: to + shift, source, isFixed: within?.isFixed ?? false });
    for (const piece of after) {
      pieces.push({ ...piece, at: piece.at + shift });
    }
  }

  return pieces;
}

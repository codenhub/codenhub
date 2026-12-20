/* Writes a tree back to text: as read, minified, one declaration to a line for
   `--no-minify`, and with a map from every offset of what it wrote to where that
   came from in the text the tree was read from. */

import { findTop, splitTop } from "./selectors.ts";
import { type Node, isBlock } from "./tree.ts";

/**
 * Writes a tree back to CSS, as {@link parse} read it, closing each block never closed.
 *
 * @param nodes - The nodes to write, in order.
 * @returns The CSS.
 */
export function serialize(nodes: readonly Node[]): string {
  let css = "";
  // Each block's children, and where in them writing stands, deepest last, so no stylesheet's depth fills the stack.
  const stack: { readonly nodes: readonly Node[]; index: number }[] = [{ nodes, index: 0 }];

  while (stack.length > 0) {
    const frame = stack.at(-1)!;
    const node = frame.nodes[frame.index++];

    if (node === undefined) {
      stack.pop();
      if (stack.length > 0) {
        css += "}";
      }
    } else if (isBlock(node)) {
      css += `${node.prelude}{`;
      stack.push({ nodes: node.children, index: 0 });
    } else {
      css += node.text;
    }
  }

  return css;
}

/** Zero-based line and column, in UTF-16 code units as source maps count them. */
export interface Position {
  readonly line: number;
  readonly column: number;
  readonly offset: number;
}

/** Where each offset of a written text comes from in the text its tree was read from. */
export class Mapping {
  /** The text the tree was read from. */
  readonly text: string;
  // From each output offset in `outs` on, the source is `sources` on, one for one, or all of it there when `isFixed`.
  readonly #outs: number[];
  readonly #sources: number[];
  readonly #isFixed: boolean[];
  #lines: number[] | undefined;

  constructor(text: string, outs: number[], sources: number[], isFixed: boolean[]) {
    this.text = text;
    this.#outs = outs;
    this.#sources = sources;
    this.#isFixed = isFixed;
  }

  /** The offset in {@link text} that `offset` of the written text comes from. */
  source(offset: number): number {
    const outs = this.#outs;
    let low = 0;
    let high = outs.length;

    while (low < high) {
      const middle = (low + high) >>> 1;

      if (outs[middle]! <= offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    if (low === 0) {
      return offset;
    }

    const segment = low - 1;

    return this.#isFixed[segment]! ? this.#sources[segment]! : this.#sources[segment]! + offset - outs[segment]!;
  }

  /** Where in {@link text} `offset` of the written text comes from, as a line and column. */
  original(offset: number): Position {
    const at = this.source(offset);
    const lines = (this.#lines ??= lineStarts(this.text));
    let low = 0;
    let high = lines.length;

    while (low < high) {
      const middle = (low + high) >>> 1;

      if (lines[middle]! <= at) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return { line: low - 1, column: at - lines[low - 1]!, offset: at };
  }
}

function lineStarts(text: string): number[] {
  const starts = [0];

  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    starts.push(index + 1);
  }

  return starts;
}

/** The line and column of each offset of `text`, as {@link Mapping.original} gives them. */
export function positionsIn(text: string): (offset: number) => Position {
  const mapping = new Mapping(text, [], [], []);

  return (offset) => mapping.original(offset);
}

class Writer {
  css = "";
  readonly outs: number[] = [];
  readonly sources: number[] = [];
  readonly isFixed: boolean[] = [];

  // Writes `text`, which comes from `source` on, or all of it from `source` when `isFixed`.
  write(text: string, source: number, isFixed: boolean): void {
    if (text === "") {
      return;
    }

    const last = this.outs.length - 1;
    const out = this.css.length;
    const continues =
      last >= 0 &&
      this.isFixed[last] === isFixed &&
      (isFixed ? this.sources[last] === source : this.sources[last]! + out - this.outs[last]! === source);

    if (!continues) {
      this.outs.push(out);
      this.sources.push(source);
      this.isFixed.push(isFixed);
    }
    this.css += text;
  }

  head(node: Node, text: string): void {
    if (node.fixed) {
      this.write(text, node.start, true);
    } else if (node.kind !== "comment" && node.pieces !== undefined) {
      const { pieces } = node;

      for (const [index, piece] of pieces.entries()) {
        this.write(text.slice(piece.at, pieces[index + 1]?.at ?? text.length), piece.source, piece.isFixed);
      }
    } else {
      this.write(text, node.start, false);
    }
  }
}

/**
 * Writes a tree back to CSS, as {@link serialize} does, with where each offset of it comes from in
 * `source`, the text the tree was read from.
 */
export function print(nodes: readonly Node[], source: string): { css: string; mapping: Mapping } {
  const writer = new Writer();
  const stack: { readonly nodes: readonly Node[]; index: number; readonly parent?: Node }[] = [{ nodes, index: 0 }];

  while (stack.length > 0) {
    const frame = stack.at(-1)!;
    const node = frame.nodes[frame.index++];

    if (node === undefined) {
      stack.pop();

      const { parent } = frame;

      if (parent !== undefined && isBlock(parent)) {
        writer.write("}", parent.fixed ? parent.start : parent.close, parent.fixed === true);
      }
    } else if (isBlock(node)) {
      writer.head(node, node.prelude);
      writer.write("{", node.fixed ? node.start : node.open, node.fixed === true);
      stack.push({ nodes: node.children, index: 0, parent: node });
    } else {
      writer.head(node, node.text);
    }
  }

  return { css: writer.css, mapping: new Mapping(source, writer.outs, writer.sources, writer.isFixed) };
}

/** Writes the tree one declaration to a line, for `--no-minify`. */
export function format(nodes: readonly Node[], indent = ""): string {
  let css = "";

  for (const node of nodes) {
    if (node.kind === "comment" || node.kind === "statement" || node.kind === "declaration") {
      const text = node.text.trim();

      if (text !== "") {
        css += `${indent}${text}\n`;
      }
    } else if (node.kind === "group") {
      css += `${indent}${node.prelude.trim()} {\n${format(node.children, `${indent}  `)}${indent}}\n`;
    } else {
      const prelude =
        node.kind === "rule"
          ? splitTop(node.prelude, ",")
              .map((selector) => selector.trim())
              .join(`,\n${indent}`)
          : node.prelude.trim();

      css += `${indent}${prelude} {\n${formatBody(node.children, `${indent}  `)}${indent}}\n`;
    }
  }

  return css;
}

/* A body can mix declarations and blocks: a style rule's nested rules, and an
   at-rule kept whole's, as @page does with its margin boxes. */
function formatBody(nodes: readonly Node[], indent: string): string {
  let css = "";

  for (const node of nodes) {
    if (isBlock(node)) {
      css += `${indent}${node.prelude.trim()} {\n${formatBody(node.children, `${indent}  `)}${indent}}\n`;
    } else if (node.kind === "comment") {
      css += `${indent}${node.text.trimStart()}\n`;
    } else {
      const text = node.text.endsWith(";") ? node.text.slice(0, -1) : node.text;

      if (text.trim() !== "") {
        css += `${indent}${formatDeclaration(text)};\n`;
      }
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

  if (!trimmed.startsWith("--")) {
    const colon = findTop(trimmed, 0, trimmed.length, ":");

    if (colon < trimmed.length) {
      return `${trimmed.slice(0, colon).trimEnd()}: ${trimmed.slice(colon + 1).trimStart()}`;
    }
  }

  return trimmed.endsWith(":") && declaration.trimStart().length > trimmed.length ? `${trimmed} ` : trimmed;
}

/* The source map of the command's output: where each rule, at-rule, and
   declaration it writes came from, through every step between the file and
   the output. The trim prints each stylesheet with a mapping to its file; the
   placing of stylesheets and the bundle copy nodes whole, so an offset of the
   placed CSS leads back to a piece; and the later steps, which rewrite the
   CSS, are followed node by node, as each keeps every node in order. */

import { headOf, isBlock, type Node, parse, positionsIn } from "../syntax/index.ts";

/** A Source Map v3, as the command writes it beside the output and `build()` returns it. */
export interface SourceMap {
  readonly version: 3;
  /** The output's file name, when there is an output. */
  readonly file?: string;
  /** Each file a rule came from, relative to the map's folder, with `/` between folders. */
  readonly sources: readonly string[];
  /** Each source's text, as the build read it. */
  readonly sourcesContent: readonly string[];
  readonly names: readonly string[];
  readonly mappings: string;
  /** Marks a map this command wrote, which it may replace. */
  readonly x_frisket: true;
}

/** Where a piece of the output came from: a file's text, and a line and column in it, from zero. */
export interface Origin {
  readonly file: string;
  readonly text: string;
  readonly line: number;
  readonly column: number;
}

/** Where each offset of a text comes from, or nothing for text no file wrote. */
export type OriginAt = (offset: number) => Origin | undefined;

/** A run of placed CSS copied from one stylesheet's written CSS: where it starts in each. */
export interface Span {
  readonly at: number;
  readonly unit: number;
  readonly from: number;
}

/** The origin of each offset of CSS placed from `spans`, each unit's offsets given by `originOf`. */
export function placedOrigins(
  spans: readonly Span[],
  originOf: (unit: number) => ((offset: number) => Origin | undefined) | undefined,
): OriginAt {
  return (offset) => {
    let low = 0;
    let high = spans.length;

    while (low < high) {
      const middle = (low + high) >>> 1;

      if (spans[middle]!.at <= offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    const span = spans[low - 1];

    return span === undefined ? undefined : originOf(span.unit)?.(span.from + offset - span.at);
  };
}

/** Each offset of `written`, a file's text with paths rewritten on their lines, on the same line of the file's `text`. */
export function lineOrigins(file: string, text: string, written: string): (offset: number) => Origin {
  const position = positionsIn(written);

  return (offset) => {
    const { line, column } = position(offset);

    return { file, text, line, column };
  };
}

// Each node a step keeps, in the order of the text: blocks and declarations, not comments or space.
function mappedNodes(css: string): Node[] {
  const found: Node[] = [];
  // Nested a thousand deep, so without recursion.
  const pending: Node[] = parse(css).toReversed();

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isBlock(node)) {
      found.push(node);
      for (let index = node.children.length - 1; index >= 0; index--) {
        pending.push(node.children[index]!);
      }
    } else if (node.kind !== "comment" && node.text.trim() !== "") {
      found.push(node);
    }
  }

  return found;
}

// Where a node's own text starts, past the space before it.
function startOf(node: Node): number {
  const head = headOf(node);

  return node.start + head.length - head.trimStart().length;
}

/** What each node of `css` comes from, in order, read where each starts. */
export function nodeOrigins(css: string, originAt: OriginAt): (Origin | undefined)[] {
  return mappedNodes(css).map((node) => originAt(startOf(node)));
}

/**
 * Each node of `css`, a step's rewrite of `before`, whose nodes come from `origins` in order, with its
 * origin: one for one when the step kept every node, else each block for each block, the rest
 * unmapped, else none.
 */
export function followNodes(
  css: string,
  before: string,
  origins: readonly (Origin | undefined)[],
): { start: number; origin: Origin | undefined }[] {
  const nodes = mappedNodes(css);

  if (nodes.length === origins.length) {
    return nodes.map((node, index) => ({ start: startOf(node), origin: origins[index] }));
  }

  const was = mappedNodes(before);
  const blockOrigins = origins.filter((_, index) => was[index] !== undefined && isBlock(was[index]));
  const isAligned = nodes.filter(isBlock).length === blockOrigins.length;
  let block = 0;

  return nodes.map((node) => ({
    start: startOf(node),
    origin: isAligned && isBlock(node) ? blockOrigins[block++] : undefined,
  }));
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Source Map v3 encodes the sign first, then five bits per digit, low bits first.
export function vlq(value: number): string {
  let bits = Math.abs(value) * 2 + Number(value < 0);
  let encoded = "";

  do {
    const digit = bits % 32;

    bits = Math.floor(bits / 32);
    encoded += BASE64[digit + (bits === 0 ? 0 : 32)];
  } while (bits !== 0);

  return encoded;
}

// Each line's segments, each with its fields as absolute values.
function decoded(mappings: string): number[][][] {
  const state = [0, 0, 0, 0, 0];

  return mappings.split(";").map((line) => {
    state[0] = 0;

    return line
      .split(",")
      .filter((segment) => segment !== "")
      .map((segment) => {
        const fields: number[] = [];
        let value = 0;
        let shift = 0;

        for (const char of segment) {
          const digit = BASE64.indexOf(char);

          value += (digit & 31) * 2 ** shift;
          shift += 5;
          if ((digit & 32) === 0) {
            fields.push(value % 2 === 1 ? -Math.floor(value / 2) : value / 2);
            value = 0;
            shift = 0;
          }
        }

        return fields.map((field, index) => (state[index]! += field));
      });
  });
}

// Writes segments of absolute fields back as mappings.
function encoded(lines: readonly (readonly (readonly number[])[])[]): string {
  const state = [0, 0, 0, 0, 0];

  return lines
    .map((segments) => {
      state[0] = 0;

      return segments
        .map((fields) =>
          fields
            .map((field, index) => {
              const delta = field - state[index]!;

              state[index] = field;
              return vlq(delta);
            })
            .join(""),
        )
        .join(",");
    })
    .join(";");
}

/** The parts of a map the build passes between its steps: sources named as files, not yet relative. */
export interface RawMap {
  readonly sources: readonly string[];
  readonly sourcesContent: readonly string[];
  readonly mappings: string;
}

/** The map of `css` from the start and origin of each of its nodes, a node with none left unmapped. */
export function mapOf(css: string, nodes: readonly { start: number; origin: Origin | undefined }[]): RawMap {
  const position = positionsIn(css);
  const sources: string[] = [];
  const sourcesContent: string[] = [];
  const index = new Map<string, number>();
  const lines: number[][][] = [];

  for (const { start, origin } of nodes) {
    const { line, column } = position(start);
    const segments = (lines[line] ??= []);

    if (origin === undefined) {
      segments.push([column]);
      continue;
    }

    let source = index.get(origin.file);

    if (source === undefined) {
      source = sources.length;
      index.set(origin.file, source);
      sources.push(origin.file);
      sourcesContent.push(origin.text);
    }
    segments.push([column, source, origin.line, origin.column]);
  }

  return { sources, sourcesContent, mappings: encoded(Array.from(lines, (each) => each ?? [])) };
}

/**
 * A map Lightning CSS wrote, chained through the input map it was given, with the name it was
 * given for the input, `own`, taken out: a segment there stands for CSS no file wrote.
 */
export function withoutSource(map: RawMap, own: string): RawMap {
  const dropped = map.sources.indexOf(own);

  if (dropped === -1) {
    return map;
  }

  const lines = decoded(map.mappings).map((segments) =>
    segments.map((fields) => {
      if (fields.length < 4) {
        return fields;
      }
      if (fields[1] === dropped) {
        return [fields[0]!];
      }

      return [fields[0]!, fields[1]! > dropped ? fields[1]! - 1 : fields[1]!, ...fields.slice(2)];
    }),
  );

  return {
    sources: map.sources.filter((_, index) => index !== dropped),
    sourcesContent: map.sourcesContent.filter((_, index) => index !== dropped),
    mappings: encoded(lines),
  };
}

/** The map of `lines` more lines written before the CSS it maps. */
export function shifted(map: RawMap, lines: number): RawMap {
  return { ...map, mappings: ";".repeat(lines) + map.mappings };
}

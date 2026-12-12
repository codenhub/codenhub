import { type Positions, positionsIn } from "../positions.ts";
import { type Node, parse } from "../tree.ts";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Source Map v3 encodes the sign first, then five bits per digit, low bits first.
function vlq(value: number): string {
  let bits = Math.abs(value) * 2 + Number(value < 0);
  let encoded = "";

  do {
    const digit = bits % 32;

    bits = Math.floor(bits / 32);
    encoded += BASE64[digit + (bits === 0 ? 0 : 32)];
  } while (bits !== 0);

  return encoded;
}

/** Map the starts Vite's CSS processing can carry forward, including declarations after rewritten URLs. */
export function sourceMap(css: string, file: string, positions: Positions) {
  const generated = positionsIn(css);
  let line = 0;
  let column = 0;
  let originalLine = 0;
  let originalColumn = 0;
  let mappings = "";

  const add = (offset: number) => {
    const next = generated(offset);
    const original = positions.original(offset);

    if (next.line !== line) {
      mappings += ";".repeat(next.line - line);
      line = next.line;
      column = 0;
    } else if (mappings !== "") {
      mappings += ",";
    }
    // One source, so the source index delta is always zero.
    mappings +=
      vlq(next.column - column) + "A" + vlq(original.line - originalLine) + vlq(original.column - originalColumn);
    column = next.column;
    originalLine = original.line;
    originalColumn = original.column;
  };
  const visit = (nodes: readonly Node[], start: number): number => {
    let offset = start;

    for (const node of nodes) {
      const head = node.kind === "statement" ? node.text : node.prelude;
      const space = head.length - head.trimStart().length;

      if (space < head.length) {
        add(offset + space);
      }
      offset += head.length;
      if (node.kind !== "statement") {
        offset = visit(node.kind === "group" ? node.children : parse(node.body), offset + 1) + 1;
      }
    }

    return offset;
  };

  visit(parse(css), 0);
  return { version: 3, sources: [file.replaceAll("\\", "/")], sourcesContent: [positions.text], names: [], mappings };
}

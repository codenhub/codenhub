import { headOf, isBlock, type Mapping, type Node, parse, positionsIn } from "../syntax/index.ts";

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
export function sourceMap(css: string, file: string, mapping: Mapping) {
  const generated = positionsIn(css);
  let line = 0;
  let column = 0;
  let originalLine = 0;
  let originalColumn = 0;
  let mappings = "";

  const add = (offset: number) => {
    const next = generated(offset);
    const original = mapping.original(offset);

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
  // Every node, in the order of the text; nested a thousand deep, so without recursion.
  const pending: Node[] = parse(css).toReversed();

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const head = headOf(node);
    const space = head.length - head.trimStart().length;

    if (space < head.length) {
      add(node.start + space);
    }
    if (isBlock(node)) {
      for (let index = node.children.length - 1; index >= 0; index--) {
        pending.push(node.children[index]!);
      }
    }
  }

  return { version: 3, sources: [file.replaceAll("\\", "/")], sourcesContent: [mapping.text], names: [], mappings };
}

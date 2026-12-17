/* The conditions an `@import` writes after what it names, as `layer(vendor)
   supports(display: grid) print`, read as the blocks that apply them to the
   imported rules once those are written where the import stood: `@media`
   outermost, then `@supports`, then `@layer`, as postcss-import and Lightning
   CSS's bundler nest them. */

/** A block an import's conditions write around its rules: its at-rule's name and prelude. */
export interface Block {
  readonly name: "media" | "supports" | "layer";
  readonly params: string;
}

/** The blocks `conditions` write, outermost first; none for an import without conditions. */
export function blocksOf(conditions: string): Block[] {
  let rest = conditions.trim();
  const layer = /^layer\b(?:\(([^)]*)\))?\s*/i.exec(rest);

  if (layer !== null) {
    rest = rest.slice(layer[0].length);
  }

  let supports: string | undefined;

  if (/^supports\(/i.test(rest)) {
    let depth = 0;

    // By code unit, as `slice` counts, so a character outside the Basic Multilingual Plane moves no index.
    for (let index = 0; index < rest.length; index++) {
      const char = rest[index];

      depth += char === "(" ? 1 : char === ")" ? -1 : 0;

      if (char === ")" && depth === 0) {
        supports = rest.slice("supports(".length, index).trim();
        rest = rest.slice(index + 1).trim();
        break;
      }
    }
  }

  return [
    ...(rest === "" ? [] : [{ name: "media", params: rest } as const]),
    ...(supports === undefined ? [] : [{ name: "supports", params: `(${supports})` } as const]),
    ...(layer === null ? [] : [{ name: "layer", params: layer[1]?.trim() ?? "" } as const]),
  ];
}

/* The conditions an `@import` writes after what it names, as `layer(vendor)
   supports(display: grid) print`, read as the blocks that apply them to the
   imported rules once those are written where the import stood: `@media`
   outermost, then `@supports`, then `@layer`, as postcss-import and Lightning
   CSS's bundler nest them. */

import { findTop } from "../syntax/selectors.ts";
import { nextSignificant, readUrl, stringValue, Token, Tokenizer } from "../syntax/tokens.ts";

export function importOf(text: string): { request: string; conditions: string } | undefined {
  const tokens = new Tokenizer(text);

  if (nextSignificant(tokens) !== Token.atKeyword || text.slice(tokens.start, tokens.end).toLowerCase() !== "@import") {
    return undefined;
  }
  const request =
    nextSignificant(tokens) === Token.string
      ? stringValue(text.slice(tokens.start, tokens.end))
      : readUrl(tokens)?.path;

  if (request === undefined) {
    return undefined;
  }

  return { request, conditions: withoutComments(text.slice(tokens.end).trim().replace(/;$/, "")).trim() };
}

// A comment between conditions is not a media query. Keep quoted text intact.
function withoutComments(text: string): string {
  if (!text.includes("/*")) {
    return text;
  }
  const tokens = new Tokenizer(text);
  let result = "";
  let from = 0;

  while (tokens.next() !== Token.eof) {
    if (tokens.type === Token.comment) {
      result += text.slice(from, tokens.start) + " ";
      from = tokens.end;
    }
  }

  return result + text.slice(from);
}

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
    const close = findTop(rest, "supports(".length, rest.length, ")");

    if (close < rest.length) {
      supports = rest.slice("supports(".length, close).trim();
      rest = rest.slice(close + 1).trim();
    }
  }

  return [
    ...(rest === "" ? [] : [{ name: "media", params: rest } as const]),
    ...(supports === undefined ? [] : [{ name: "supports", params: `(${supports})` } as const]),
    ...(layer === null ? [] : [{ name: "layer", params: layer[1]?.trim() ?? "" } as const]),
  ];
}

import { type Node, parse } from "./tree.ts";

/** A rule to write into a layer, and the sort key that places it among the layer's own rules. */
export interface KeyedRule {
  readonly key: number;
  readonly css: string;
}

/**
 * The CSS of one rule: `selector{body}`, or, under a variant, the variant's template with `$s`
 * replaced by the selector and `$b` by the body, as in `@media (width>=48rem){$s{$b}}`.
 */
export function writeRule(selector: string, body: string, template?: string): string {
  return template === undefined
    ? `${selector}{${body}}`
    : template.replaceAll("$s", () => selector).replaceAll("$b", () => body);
}

/**
 * Returns `children` with each rule of `written`, in the order of their keys, before the first
 * child whose key is larger, and the rest after the last child. `keys` holds one key per child, or
 * `null` for a child whose place relative to a written rule does not matter, which a written rule
 * never stops at. `children` itself is left as it was.
 */
export function insertByKey(
  children: readonly Node[],
  keys: readonly (number | null)[],
  written: readonly KeyedRule[],
): Node[] {
  if (keys.length !== children.length) {
    throw new RangeError(`${keys.length} sort keys for ${children.length} rules.`);
  }

  const sorted = written.toSorted((a, b) => a.key - b.key);
  const merged: Node[] = [];
  let next = 0;

  children.forEach((child, index) => {
    const key = keys[index];

    for (; key !== null && key !== undefined && next < sorted.length && sorted[next]!.key < key; next += 1) {
      merged.push(...parse(sorted[next]!.css));
    }
    merged.push(child);
  });

  for (; next < sorted.length; next += 1) {
    merged.push(...parse(sorted[next]!.css));
  }

  return merged;
}

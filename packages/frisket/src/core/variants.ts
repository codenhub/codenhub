/* The variants a composed class takes: every source's `variants`, merged
   (packages/frisket/docs/internal/design.md#a-composed-class-under-a-variant). */
import type { Source } from "./stylesheet.ts";

/** The most variants a class is written under, as `md:hover:` is two, since each may double the rules it writes. */
export const MAX_VARIANTS = 8;

export interface VariantTable {
  /**
   * Each variant's CSS, by name, in the order the sources first give them, each source's in its
   * properties' order. With no prototype, so a variant may be named `__proto__`.
   */
  readonly table: Readonly<Record<string, string>>;
  /** Each variant two sources give different CSS for, with those two sources' names. */
  readonly conflicts: ReadonlyMap<string, readonly [string, string]>;
}

export function variantTable(sources: readonly Source[]): VariantTable {
  const table = Object.create(null) as Record<string, string>;
  const givenBy = new Map<string, string>();
  const conflicts = new Map<string, readonly [string, string]>();

  for (const source of sources) {
    for (const [name, css] of Object.entries(source.variants ?? {})) {
      const first = givenBy.get(name);

      if (first === undefined) {
        table[name] = css;
        givenBy.set(name, source.name);
      } else if (table[name] !== css && !conflicts.has(name)) {
        conflicts.set(name, [first, source.name]);
      }
    }
  }

  return { table, conflicts };
}

/* A class name as the scan reads it in a word, letters and digits of any script included, so
   `md:café` is a form and `md:btn-save\">` in a page's script, which no class is, is not. */
const CLASS_NAME = /^[\p{L}\p{M}\p{N}_\-./]+$/u;

/**
 * The variants of `word`, outermost first, and its class, as `["md", "hover"]` and `btn-save` for
 * `md:hover:btn-save`, read as a preset reads a class under variants, when each is in `table`.
 */
export function formOf(word: string, { table }: VariantTable): { variants: string[]; name: string } | undefined {
  const split = variantsOf(word, table);

  return split !== undefined && split.variants.length > 0 && CLASS_NAME.test(split.rest)
    ? { variants: split.variants, name: split.rest }
    : undefined;
}

/** The error for `candidate`, written under a variant two sources give different CSS for. */
export function conflictError(candidate: string, variant: string, [first, second]: readonly [string, string]): Error {
  return new Error(
    `${candidate} cannot be written: ${first} and ${second} give the variant "${variant}" different CSS.`,
  );
}

/* The variants of `word`, outermost first, and the class after them: the text before each `:`
   outside brackets and parentheses, each in `table`, none twice, and at most `MAX_VARIANTS`, or
   `undefined`, so the word is not the preset's. */
export function variantsOf(
  word: string,
  table: Readonly<Record<string, string>>,
): { variants: string[]; rest: string } | undefined {
  const variants: string[] = [];
  let rest = word;

  for (let colon = topIndex(rest, ":"); colon !== -1; colon = topIndex(rest, ":")) {
    const variant = rest.slice(0, colon);

    if (!Object.hasOwn(table, variant) || variants.includes(variant) || variants.length === MAX_VARIANTS) {
      return undefined;
    }
    variants.push(variant);
    rest = rest.slice(colon + 1);
  }

  return { variants, rest };
}

/* The sort key of a class under the variants at `indices` in `variants`, from its rule's rank, as
   Tailwind CSS v4 sorts by the variants' places as the bits of a number: a class without one by
   its rank, a class under one at `(index + 1) × stride + rank`, the key `@codenhub/styles` sorted
   by before 0.8, and a stack after every class under its highest variant alone and before the
   next, by its other variants' bits, then by rank, in the last unit of that range. */
export function keyOf(indices: readonly number[], stride: number, rank: number): number {
  if (indices.length < 2) {
    return ((indices[0] ?? -1) + 1) * stride + rank;
  }

  const highest = Math.max(...indices);
  const lower = indices.reduce((bits, index) => (index === highest ? bits : bits + 2 ** index), 0);

  return (highest + 2) * stride - 1 + (lower * stride + rank + 1) / (2 ** highest * stride + 1);
}

// The first `char` in `text` outside brackets and parentheses, or -1.
function topIndex(text: string, char: string): number {
  let depth = 0;

  for (let at = 0; at < text.length; at += 1) {
    const one = text[at];

    if (one === "[" || one === "(") {
      depth += 1;
    } else if (one === "]" || one === ")") {
      depth -= 1;
    } else if (one === char && depth === 0) {
      return at;
    }
  }

  return -1;
}

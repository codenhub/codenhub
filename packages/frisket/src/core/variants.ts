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

/** The variant and class of `word`, as `md` and `btn-save` for `md:btn-save`, when its variant is in `table`. */
export function formOf(word: string, { table }: VariantTable): [variant: string, name: string] | undefined {
  const colon = word.indexOf(":");
  const variant = word.slice(0, colon);
  const name = word.slice(colon + 1);

  return colon > 0 && CLASS_NAME.test(name) && Object.hasOwn(table, variant) ? [variant, name] : undefined;
}

/** The error for `candidate`, written under a variant two sources give different CSS for. */
export function conflictError(candidate: string, variant: string, [first, second]: readonly [string, string]): Error {
  return new Error(
    `${candidate} cannot be written: ${first} and ${second} give the variant "${variant}" different CSS.`,
  );
}

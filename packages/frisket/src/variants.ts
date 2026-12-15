/* The variants a composed class takes: every source's `variants`, merged
   (docs/specs/css-compose.md#a-composed-class-under-a-variant). */
import type { Source } from "./core/stylesheet.ts";

export interface VariantTable {
  /** Each variant's CSS, by name, in the order the sources first give them. */
  readonly table: Readonly<Record<string, string>>;
  /** Each variant two sources give different CSS for, with those two sources' names. */
  readonly conflicts: ReadonlyMap<string, readonly [string, string]>;
}

export function variantTable(sources: readonly Source[]): VariantTable {
  const table: Record<string, string> = {};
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

/** The variant and class of `word`, as `md` and `btn-save` for `md:btn-save`, when its variant is in `table`. */
export function formOf(word: string, { table }: VariantTable): [variant: string, name: string] | undefined {
  const colon = word.indexOf(":");
  const variant = word.slice(0, colon);
  const name = word.slice(colon + 1);

  // The name is a word the scan reads whole, so `md:btn"` in a page's markup is not a form.
  return colon > 0 && /^[\w\-./]+$/.test(name) && Object.hasOwn(table, variant) ? [variant, name] : undefined;
}

/** The error for `candidate`, written under a variant two sources give different CSS for. */
export function conflictError(candidate: string, variant: string, [first, second]: readonly [string, string]): Error {
  return new Error(
    `${candidate} cannot be written: ${first} and ${second} give the variant "${variant}" different CSS.`,
  );
}

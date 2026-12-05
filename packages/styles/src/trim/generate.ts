import {
  classSelector,
  insertByKey,
  type KeyedRule,
  type Node,
  sortKey,
  splitVariant,
  VARIANTS,
  writeRule,
} from "frisket";

/* The generator: the rules of the Tailwind utilities a project names, written
   into a complete stylesheet before it is trimmed, for a project that does
   not run Tailwind (docs/internal/generator.md). The variants and what each
   writes are `frisket`'s; the rest is read from
   `dist/utilities.json`, which `scripts/build-utilities.mjs` reads from
   Tailwind when the package is built. */
import { readPackageFile } from "./package";

export const UTILITIES_TABLE = "dist/utilities.json";

interface Table {
  tailwind: string;
  // How many classes are ranked: a class under a variant sorts after every one without.
  stride: number;
  utilities: Record<string, [rank: number, body: string]>;
  // For each complete stylesheet, the sort key of each node of its utilities layer, `null` where a utility's place does not matter.
  rules: Record<string, (number | null)[]>;
  // For each complete stylesheet, the theme values the utilities read that it does not declare.
  theme: Record<string, Record<string, string>>;
}

export interface Utilities {
  // Every class the generator writes: each utility, plain and under each variant.
  readonly names: ReadonlySet<string>;
  readonly table: Table;
}

export async function readUtilities(): Promise<Utilities> {
  return utilitiesOf(await readPackageFile(UTILITIES_TABLE));
}

// The utilities in `text`, the contents of `dist/utilities.json`.
export function utilitiesOf(text: string): Utilities {
  const table = JSON.parse(text) as Table;
  const plain = Object.keys(table.utilities);
  const names = new Set([
    ...plain,
    ...Object.keys(VARIANTS).flatMap((variant) => plain.map((name) => `${variant}:${name}`)),
  ]);

  return { names, table };
}

const isLayer = (node: Extract<Node, { kind: "group" }>, name: string) => node.prelude.trim() === `@layer ${name}`;

/**
 * Returns `tree`, the untrimmed complete stylesheet at `source`, such as
 * `dist/native.css`, with the variants of the package's classes put in
 * (`src/trim/own.ts`), with the rules of each
 * utility `found` names in its utilities layer, where Tailwind sorts them
 * among the package's own when it compiles `/tw`, and the theme values those
 * rules read added to its theme layer. Names that are not utilities are
 * ignored. `tree` itself is left as it was.
 */
export function generate(
  tree: readonly Node[],
  source: string,
  found: Iterable<string>,
  { names, table }: Utilities,
): Node[] {
  const keys = table.rules[source];

  if (keys === undefined) {
    throw new Error(`${UTILITIES_TABLE} has no utilities for ${source}; reinstall @codenhub/styles.`);
  }

  const written = [...new Set(found)]
    .filter((name) => names.has(name))
    .map((candidate) => {
      const [variant, name] = splitVariant(candidate);
      const [rank, body] = table.utilities[name]!;
      const css = writeRule(classSelector(candidate), body, variant === undefined ? undefined : VARIANTS[variant]);

      return { key: sortKey(candidate, rank, table.stride), body, css };
    })
    .toSorted((a, b) => a.key - b.key);

  if (written.length === 0) {
    return [...tree];
  }

  const read = new Set(written.flatMap(({ body }) => [...body.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]!)));
  const theme = Object.entries(table.theme[source] ?? {}).filter(([property]) => read.has(property));

  return tree.map((node) => {
    if (node.kind !== "group") {
      return node;
    }
    if (isLayer(node, "utilities")) {
      return { ...node, children: merge(node.children, keys, written) };
    }

    return isLayer(node, "theme") && theme.length > 0 ? { ...node, children: withTheme(node.children, theme) } : node;
  });
}

// Each rule written where Tailwind sorts it among the layer's own, which the table keys.
function merge(children: readonly Node[], keys: readonly (number | null)[], written: readonly KeyedRule[]): Node[] {
  if (keys.length !== children.length) {
    throw new Error(
      `${UTILITIES_TABLE} keys ${keys.length} rules of the utilities layer, which holds ${children.length}; reinstall @codenhub/styles.`,
    );
  }

  return insertByKey(children, keys, written);
}

// The values go in the theme layer's first rule, `:root`, where the source declares the others.
function withTheme(children: readonly Node[], theme: readonly [string, string][]): Node[] {
  const declarations = theme.map(([property, value]) => `${property}:${value}`).join(";");
  const first = children.findIndex((child) => child.kind === "block" && child.isRule);

  if (first === -1) {
    return [...children, { kind: "block", prelude: ":root", body: declarations, isRule: true }];
  }

  return children.map((child, index) => {
    if (index !== first || child.kind !== "block") {
      return child;
    }

    return { ...child, body: child.body === "" ? declarations : `${child.body};${declarations}` };
  });
}

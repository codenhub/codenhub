/* The package's own classes under the variants its `frisket` source offers,
   such as `md:primary` and `hover:soft`, written into the compiled
   stylesheet it trims (docs/internal/generator.md, "The package's
   own classes, second"). Everything is read from `dist/classes.json`, which
   `scripts/build-classes.mjs` reads from Tailwind when the package is built.

   The syntax here is erasable TypeScript only, because the build scripts
   import this file as it is. */
import { classesOf, type Node, parse, purge } from "frisket/source";

export const CLASSES_TABLE = "dist/classes.json";

export interface ClassTable {
  /* The classes a trim may drop, plain and under a variant: each a Tailwind
     candidate, which adds CSS when a page names it. Any other class in a
     stylesheet is one Tailwind always emits, such as `.theme-dark`. */
  classes: string[];
  // The rules Tailwind writes for the variants at the end of the `families` layer nested in `utilities`.
  families: string;
  // The rest of them, which it writes in the `utilities` layer before the plain rules that follow its utilities.
  rules: string;
  // For each compiled stylesheet, the index in its `utilities` layer that `rules` go before.
  at: Record<string, number>;
}

const isLayer = (node: Node, name: string): node is Extract<Node, { kind: "group" }> =>
  node.kind === "group" && node.prelude.trim() === `@layer ${name}`;

/**
 * Returns `tree`, the compiled stylesheet at `source` such as
 * `dist/components.css`, with the rules of every variant of each class it
 * defines, where Tailwind writes them when it compiles that stylesheet's `/tw`
 * entry with them. A variant of a class the stylesheet does not define, such
 * as `md:between` in `/components`, is left out. `tree` itself is left as it
 * was.
 */
export function withVariants(tree: readonly Node[], source: string, table: ClassTable): Node[] {
  const at = table.at[source];

  if (at === undefined) {
    throw new Error(`${CLASSES_TABLE} has no variants for ${source}; reinstall @codenhub/styles.`);
  }

  const defined = classesOf(tree);
  // `md:primary` is defined where `primary` is; a plain name is its own class. `group` is the marker
  // `group-hover:` reads, which no stylesheet defines, so a `group-hover:` rule naming it stays.
  const ofDefined = {
    has: (name: string) => name === "group" || defined.has(name.slice(name.indexOf(":") + 1)),
  };
  const families = purge(parse(table.families), ofDefined);
  const rules = purge(parse(table.rules), ofDefined);

  return tree.map((node) => {
    if (!isLayer(node, "utilities")) {
      return node;
    }
    if (at > node.children.length) {
      throw new Error(`${CLASSES_TABLE} places variants past the end of ${source}; reinstall @codenhub/styles.`);
    }

    const children = node.children.map((child) =>
      isLayer(child, "families") ? { ...child, children: [...child.children, ...families] } : child,
    );

    return {
      ...node,
      children: [...children.slice(0, at), ...rules, ...children.slice(at)],
    };
  });
}

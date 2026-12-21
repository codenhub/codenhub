/* The order of a page's cascade layers, which a layer takes where the page first names it, under
   conditions that apply. A stylesheet two imports reach under the same conditions is written once,
   at the last, so where the earlier copy named a layer first, an `@layer` statement names it
   there, which keeps the order a browser that applies both copies gives the layers. */

import type { Block } from "./conditions.ts";

/* Where CSS stands: the layer it is in, by its name's parts from the top, as `["a", "b"]` for
   `a.b`, `""` for an anonymous layer, and the blocks of conditions around it, as `@media print{`.
   A layer a stylesheet names is the place its rules would stand. */
export interface Scope {
  readonly path: readonly string[];
  readonly conditions: string;
}

export const TOP: Scope = { path: [], conditions: "" };

/** Where CSS stands inside `blocks`, outermost first, written where `scope` is. */
export function within(scope: Scope, blocks: readonly Block[]): Scope {
  let { path, conditions } = scope;

  for (const block of blocks) {
    if (block.name === "layer") {
      path = [...path, ...block.params.split(".").map((part) => part.trim())];
    } else {
      conditions += `@${block.name} ${block.params}{`;
    }
  }

  return { path, conditions };
}

/** The layers a stylesheet names as it is written, in order. */
export interface LayerOrder {
  /** Notes each layer of `found`, named where the stylesheet is written up to. */
  order(found: readonly Scope[]): void;
  /**
   * The `@layer` statements that name, written where `scope` is, each layer of `found` no place
   * before named, each under the blocks of conditions it was named under, and notes them; none
   * for an anonymous layer, which no name reaches.
   */
  statementsOf(found: readonly Scope[], scope: Scope): string;
}

/** The layers a stylesheet names as it is written, none yet. */
export function layerOrder(): LayerOrder {
  /* Each layer named, by its name from the top, as `a.b`, with the blocks of conditions each
     place that names it stands in: named there, it is named wherever those blocks apply. */
  const ordered = new Map<string, string[]>();
  const order = (found: readonly Scope[]): void => {
    for (const { path, conditions } of found) {
      // `a.b` names `a` too.
      for (let length = 1; length <= path.length; length++) {
        const name = path.slice(0, length).join(".");
        const under = ordered.get(name) ?? [];

        if (!under.includes(conditions)) {
          ordered.set(name, [...under, conditions]);
        }
      }
    }
  };

  return {
    order,
    statementsOf(found, scope) {
      let css = "";
      let under = "";
      let names: string[] = [];
      const flush = (): void => {
        if (names.length > 0) {
          css += `${under}@layer ${names.join(", ")};${"}".repeat(under.split("{").length - 1)}`;
        }
        names = [];
      };

      for (const each of found) {
        const path = each.path.slice(scope.path.length);
        const isNamed = ordered.get(each.path.join("."))?.some((before) => each.conditions.startsWith(before)) === true;

        if (!path.includes("") && !isNamed) {
          order([each]);
          if (each.conditions.slice(scope.conditions.length) !== under) {
            flush();
            under = each.conditions.slice(scope.conditions.length);
          }
          names.push(path.join("."));
        }
      }
      flush();

      return css;
    },
  };
}

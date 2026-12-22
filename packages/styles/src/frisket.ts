/**
 * The `frisket` preset of `@codenhub/styles`: the package's classes and the
 * Tailwind utilities a project names, as [CSS build](../../../docs/specs/css-build.md#a-preset)
 * defines a preset.
 *
 * @packageDocumentation
 */
import path from "node:path";

import { LAYERS, VARIANTS } from "@codenhub/style-system";
import type { Preset, PresetStylesheet, StaticRule } from "frisket";
import { serialize } from "frisket/preset";

import {
  CLASSES_TABLE,
  COMPLETE,
  isPackageCopy,
  type OwnClasses,
  ownClassesOf,
  readAestheticNames,
  readPackageFileSync,
  readShippedSizes,
  readSource,
  resolveExport,
  UTILITIES_TABLE,
  type UtilitiesTable,
} from "./trim";

/** Options for {@link styles}. */
export interface StylesOptions {
  /** Aesthetics added after the package's own stylesheet when no entry is asked for, as `["glass"]`, each trimmed to the classes found. */
  aesthetics?: readonly string[];
}

const PACKAGE = "@codenhub/styles";
// Each composable class's rules, with `&` for the class that composes it (`scripts/build-compose.mjs`).
const COMPOSE_TABLE = "dist/compose.json";
const VARIANT_ORDER = Object.keys(VARIANTS);

/* The sort key of a class under the variants at `indices` in `VARIANT_ORDER`, as Tailwind sorts them
   and frisket's default does, with the table's stride, which the shipped stylesheet's keys use: a
   class without a variant by its rank, under one past every class without, by the variant's place,
   then the rank, and under a stack past every class under its highest variant alone and before the
   next, by its other variants, then the rank. So `sm:lg:mt-2` follows `md:mt-4`, as `lg` does. */
function keyOf(indices: readonly number[], stride: number, rank: number): number {
  if (indices.length < 2) {
    return ((indices[0] ?? -1) + 1) * stride + rank;
  }

  const highest = Math.max(...indices);
  const lower = indices.reduce((bits, index) => (index === highest ? bits : bits + 2 ** index), 0);

  return (highest + 2) * stride - 1 + (lower * stride + rank + 1) / (2 ** highest * stride + 1);
}

// Each import the preset replaces, and the export subpath it names.
function importsOf(): Map<string, string> {
  return new Map([
    ...["", "/components", "/native", "/aesthetics"].map((subpath): [string, string] => [
      `${PACKAGE}${subpath}`,
      `.${subpath}`,
    ]),
    ...readAestheticNames().map((name): [string, string] => [`${PACKAGE}/aesthetics/${name}`, `./aesthetics/${name}`]),
  ]);
}

/**
 * The preset of `@codenhub/styles`. Without an entry, as `frisket build` asks,
 * it ships the complete stylesheet, with the utilities the project names, then
 * each aesthetic in `aesthetics`, trimmed to the classes found. For an import
 * it replaces, it ships that stylesheet trimmed. Each `@utility` of `/tw`
 * outside the aesthetics can be composed with `@compose`, as Tailwind's
 * `@apply` takes it, under a variant too, as `md:btn-save`.
 */
export function styles({ aesthetics = [] }: StylesOptions = {}): Preset {
  const imports = importsOf();
  const valid = readAestheticNames();
  const unknown = aesthetics.find((name) => !valid.includes(name));

  if (unknown !== undefined) {
    throw new Error(`unknown aesthetic "${unknown}"; choose from ${valid.join(", ")}.`);
  }

  // Read the first time `frisket` asks, and read once.
  let own: OwnClasses | undefined;
  let utilities: UtilitiesTable | undefined;
  let rules: StaticRule[] | undefined;
  let theme: Record<string, string> | undefined;
  let shipped: Promise<Map<number, string[]>> | undefined;
  let composable: Record<string, string> | undefined;
  const sheets = new Map<string, Promise<PresetStylesheet>>();

  const ownClasses = () => (own ??= ownClassesOf(readPackageFileSync(CLASSES_TABLE)));
  const table = () => (utilities ??= JSON.parse(readPackageFileSync(UTILITIES_TABLE)) as UtilitiesTable);

  /* A stylesheet as it ships, with the variants of the package's classes put
     in, and for a complete one the sort keys of its utilities layer, where
     `frisket` writes the utilities a project names, as Tailwind sorts them
     among the package's own when it compiles `/tw`. */
  const stylesheet = (source: string): Promise<PresetStylesheet> => {
    let sheet = sheets.get(source);

    if (sheet === undefined) {
      sheet = readStylesheet(source, ownClasses(), table());
      sheets.set(source, sheet);
    }

    return sheet;
  };

  return {
    name: PACKAGE,
    delivery: { replaces: [...imports.keys()] },
    layers: LAYERS,
    variants: VARIANTS,
    get rules() {
      rules ??= Object.entries(table().utilities).map(([name, [rank, css]]) => ({
        name,
        css,
        layer: "utilities",
        rank,
      }));

      return rules;
    },
    /* The values the utilities read, which `frisket` writes in the theme layer
       of the stylesheet that takes them when it does not declare them. The
       table holds those each complete stylesheet leaves out, sorted by name. */
    get theme() {
      if (theme === undefined) {
        const all = Object.assign({}, ...Object.values(table().theme)) as Record<string, string>;

        theme = Object.fromEntries(
          Object.keys(all)
            .sort()
            .map((property) => [property, all[property]!]),
        );
      }

      return theme;
    },
    get classes() {
      return ownClasses().droppable;
    },
    sort: (candidate, rank) =>
      keyOf(
        (candidate.variants ?? []).map((variant) => VARIANT_ORDER.indexOf(variant)),
        table().stride,
        rank,
      ),
    async stylesheets(entry) {
      if (entry === undefined) {
        return Promise.all(
          [COMPLETE, ...aesthetics.map((name) => resolveExport(`./aesthetics/${name}`))].map(stylesheet),
        );
      }

      const subpath = imports.get(entry);

      if (subpath === undefined) {
        throw new Error(`${PACKAGE} does not replace ${entry}.`);
      }

      // The tables key a stylesheet as `dist/native.css`, where the manifest names `./dist/native.css`.
      return [await stylesheet(path.posix.normalize(resolveExport(subpath)))];
    },
    async isCopy(text) {
      shipped ??= readShippedSizes();

      return isPackageCopy(text, ownClasses().droppable, await shipped);
    },
    compose(name) {
      composable ??= JSON.parse(readPackageFileSync(COMPOSE_TABLE)) as Record<string, string>;

      return Object.hasOwn(composable, name) ? composable[name] : undefined;
    },
  };
}

async function readStylesheet(source: string, own: OwnClasses, utilities: UtilitiesTable): Promise<PresetStylesheet> {
  const css = serialize(await readSource(source, own));
  const keys = utilities.rules[source];

  return keys === undefined ? { css } : { css, keys: { utilities: keys } };
}

export default styles;

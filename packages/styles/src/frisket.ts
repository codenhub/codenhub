/**
 * The `frisket` source of `@codenhub/styles`: the package's classes and the
 * Tailwind utilities a project names, as [CSS build](../../../docs/specs/css-build.md#a-preset)
 * defines a source.
 *
 * @packageDocumentation
 */
import path from "node:path";

import { LAYER_ORDER, VARIANTS } from "@codenhub/style-system";
import { purge, serialize, type Source } from "frisket/source";

import {
  CLASSES_TABLE,
  COMPLETE,
  generate,
  isPackageCopy,
  type OwnClasses,
  ownClassesOf,
  readAestheticNames,
  readPackageFileSync,
  readShippedSizes,
  readSource,
  resolveExport,
  usedClasses,
  type Utilities,
  UTILITIES_TABLE,
  utilitiesOf,
} from "./trim";

/** Options for {@link styles}. */
export interface StylesOptions {
  /** Aesthetics added after the package's own stylesheet when no entry is asked for, as `["glass"]`, each trimmed to the classes found. */
  aesthetics?: readonly string[];
}

const PACKAGE = "@codenhub/styles";
// Each composable class's rules, with `&` for the class that composes it (`scripts/build-compose.mjs`).
const COMPOSE_TABLE = "dist/compose.json";

// Each import the source replaces, and the export subpath it names.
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
 * The source of `@codenhub/styles`. Without an entry, as `frisket build` asks,
 * it writes the complete stylesheet with the utilities the project names, then
 * each aesthetic in `aesthetics`, trimmed to the classes found. For an import
 * it replaces, it writes that stylesheet trimmed. Each `@utility` of `/tw`
 * outside the aesthetics can be composed with `@compose`, as Tailwind's
 * `@apply` takes it, under a variant too, as `md:btn-save`.
 */
export function styles({ aesthetics = [] }: StylesOptions = {}): Source {
  const imports = importsOf();
  const valid = readAestheticNames();
  const unknown = aesthetics.find((name) => !valid.includes(name));

  if (unknown !== undefined) {
    throw new Error(`unknown aesthetic "${unknown}"; choose from ${valid.join(", ")}.`);
  }

  // Read the first time a word is asked about, and read once.
  let tables: { own: OwnClasses; utilities: Utilities } | undefined;
  let shipped: Promise<Map<number, string[]>> | undefined;
  let composable: Record<string, string> | undefined;

  const read = () => {
    tables ??= {
      own: ownClassesOf(readPackageFileSync(CLASSES_TABLE)),
      utilities: utilitiesOf(readPackageFileSync(UTILITIES_TABLE)),
    };

    return tables;
  };

  return {
    name: PACKAGE,
    delivery: { replaces: [...imports.keys()] },
    variants: VARIANTS,
    isClass(word) {
      const { own, utilities } = read();

      return own.droppable.has(word) || utilities.names.has(word);
    },
    async isCopy(text) {
      shipped ??= readShippedSizes();

      return isPackageCopy(text, read().own.droppable, await shipped);
    },
    compose(name) {
      composable ??= JSON.parse(readPackageFileSync(COMPOSE_TABLE)) as Record<string, string>;

      return Object.hasOwn(composable, name) ? composable[name] : undefined;
    },
    async css(found, entry) {
      const { own, utilities } = read();
      let sources: string[];

      if (entry === undefined) {
        sources = [COMPLETE, ...aesthetics.map((name) => resolveExport(`./aesthetics/${name}`))];
      } else {
        const subpath = imports.get(entry);

        if (subpath === undefined) {
          throw new Error(`${PACKAGE} does not replace ${entry}.`);
        }
        // The tables key a stylesheet as `dist/native.css`, where the manifest names `./dist/native.css`.
        sources = [path.posix.normalize(resolveExport(subpath))];
      }

      const used = usedClasses(found, own.droppable);
      const trees = await Promise.all(sources.map((source) => readSource(source, own)));

      // The utilities go into the package's complete stylesheets, never into an aesthetic.
      const css = trees
        .map((tree, index) => {
          const source = sources[index]!;
          const written = Object.hasOwn(utilities.table.rules, source)
            ? generate(tree, source, found, utilities)
            : tree;

          return serialize(purge(written, used));
        })
        .join("");

      return withLayerOrder(css);
    },
  };
}

/* The order of the four layers, after the stylesheet's head comments, so it
   holds whichever stylesheet a page loads first, even when the trimmed rules
   leave a layer out. `frisket` writes it for no source since 0.6. */
function withLayerOrder(css: string): string {
  let head = 0;

  while (css.startsWith("/*!", head)) {
    const end = css.indexOf("*/", head);

    if (end === -1) {
      break;
    }
    head = end + 2;
    if (css[head] === "\n") {
      head += 1;
    }
  }

  return css.slice(0, head) + LAYER_ORDER + css.slice(head);
}

export default styles;

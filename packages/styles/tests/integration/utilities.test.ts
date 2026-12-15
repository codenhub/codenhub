import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { VARIANTS } from "@codenhub/style-system";
import { classSelector } from "frisket/source";
import postcss, { type AtRule } from "postcss";
import { describe, expect, test } from "vitest";

import { readOwnClasses, readSource } from "../../src/trim/index";
import { compile, loadDesignSystem, optimize, pinned, POLYFILLS_NONE } from "./tailwind";

/* `dist/utilities.json` is the table the generator writes Tailwind utilities
   from in a project that does not run Tailwind (docs/internal/generator.md).
   It is read from the catalog's Tailwind when the package is built; these
   tests hold it to the consumer's, loaded through `@tailwindcss/cli`
   (`./tailwind.ts`), so the Tailwind workflow fails when another release
   writes a utility, a variant, or the order differently; the variants are
   `frisket`'s. Both
   sides go through that release's minifier, so a value it only spells another
   way is not a difference. */

type Table = {
  tailwind: string;
  stride: number;
  utilities: Record<string, [rank: number, body: string]>;
  rules: Record<string, (number | null)[]>;
  theme: Record<string, Record<string, string>>;
};

const packageRoot = fileURLToPath(new URL("../..", import.meta.url));
const table = JSON.parse(await readFile(path.join(packageRoot, "dist/utilities.json"), "utf8")) as Table;
const source = `@import ${JSON.stringify(pathToFileURL(path.join(packageRoot, "tw/index.css")).href)};`;
const design = await loadDesignSystem(source, { base: packageRoot });

const names = Object.keys(table.utilities);
// The complete stylesheets, the ones the generator writes utilities into.
const SOURCES = ["dist/index.css", "dist/components.css", "dist/native.css"];
// The `/tw` entry each one is compiled from.
const ENTRIES: Record<string, string> = {
  "dist/index.css": "index.css",
  "dist/components.css": "components/index.css",
  "dist/native.css": "native.css",
};
const entrySource = (entry: string) =>
  `@import ${JSON.stringify(pathToFileURL(path.join(packageRoot, "tw", entry)).href)};`;
const variants = Object.keys(VARIANTS);
const withVariants = [...names, ...variants.flatMap((variant) => names.map((name) => `${variant}:${name}`))];
const minified = (css: string) => optimize(css, { minify: true }).code.trim();

const consumerBuild = async (candidates: string[], tailwind = { compile }, css = source) => {
  const compiler = await tailwind.compile(css, {
    base: packageRoot,
    from: path.join(packageRoot, "consumer.css"),
    polyfills: POLYFILLS_NONE,
    onDependency() {},
  });

  return compiler.build(candidates);
};

/* What the generator writes for `candidate`, a utility plain or under one variant. */
function written(candidate: string): string {
  const [variant, name] = candidate.includes(":") ? candidate.split(":") : [undefined, candidate];
  const body = table.utilities[name!]![1];
  const selector = classSelector(candidate);

  return variant === undefined
    ? `${selector}{${body}}`
    : VARIANTS[variant]!.replaceAll("$s", selector).replaceAll("$b", body);
}

/* The sort key of `candidate`, as the generator reads it from the table. */
function keyOf(candidate: string): number {
  const [variant, name] = candidate.includes(":") ? candidate.split(":") : [undefined, candidate];

  return (variant === undefined ? 0 : variants.indexOf(variant) + 1) * table.stride + table.utilities[name!]![0];
}

describe("dist/utilities.json", () => {
  test("lists the utilities of scripts/lib/utilities.mjs", async () => {
    const { UTILITIES } = (await import("../../scripts/lib/utilities.mjs" as string)) as { UTILITIES: string[] };

    expect(names).toEqual(UTILITIES);
  });

  /* About 35,000 candidates, each rendered and minified twice: 2.5 s alone on a 20-core,
     16 GB Windows 11 machine, up to 8 s in a full suite run, and 13 s alone on a loaded one
     (#823), close to the 15 s default. A hang still fails, only later. */
  test("writes each utility as Tailwind does, plain and under each variant", { timeout: 60_000 }, () => {
    const expected = design.candidatesToCss(withVariants);
    const mismatches: string[] = [];

    withVariants.forEach((candidate, index) => {
      const css = expected[index];
      // A utility's `@property` registrations ship with the package's theme, not with the utility.
      /* Tailwind 4.3.2, the floor the Tailwind guide documents, writes `group-hover:x` as
         `.group-hover\:x:is(:where(.group):hover *)`, where 4.3.4, which `frisket` holds, writes
         `:is(:where(.group):hover .group-hover\:x)`: the same elements at the same specificity. */
      const theirs =
        css === null
          ? "(none)"
          : minified(css.replace(/@property [\w-]+\s*\{[^}]*\}/g, "")).replace(
              /(\.group-hover\\:[^{,]*?):is\(:where\(\.group\):hover \*\)/g,
              ":is(:where(.group):hover $1)",
            );
      const ours = minified(written(candidate));

      if (ours !== theirs) {
        mismatches.push(`${candidate}\n  ours:   ${ours}\n  theirs: ${theirs}`);
      }
    });

    expect(mismatches.slice(0, 20).join("\n")).toBe("");
  });

  test("keys and themes each complete stylesheet", () => {
    expect(Object.keys(table.rules)).toEqual(SOURCES);
    expect(Object.keys(table.theme)).toEqual(SOURCES);
  });

  test.each(SOURCES)("ships the theme values Tailwind writes for the utilities that %s lacks", async (source) => {
    /* Against the release the package is built with, not the consumer's: the
       values stand in for the ones the complete stylesheet copies from that
       release (`src/base/theme.css`), and a project that does not run Tailwind
       has no release of its own. Releases change them: `--font-sans` is
       `ui-sans-serif, …` in 4.3.2 and `-apple-system, …` in 4.3.4. */
    const declared = new Map<string, string>();

    postcss.parse(await consumerBuild(names, pinned, entrySource(ENTRIES[source]!))).walkAtRules("layer", (layer) => {
      if (layer.params === "theme") {
        layer.walkDecls((decl) => {
          declared.set(decl.prop, decl.value);
        });
      }
    });

    const theme = table.theme[source]!;
    const values = Object.fromEntries(
      Object.keys(theme).map((property) => [
        property,
        minified(`a{b:${declared.get(property) ?? "(none)"}}`).replace(/^a\{b:|\}$/g, ""),
      ]),
    );

    expect(theme).toEqual(values);
  });

  test("ranks the utilities in the order Tailwind writes them", async () => {
    /* Unminified, so each class keeps rules of its own. One `@media` block
       holds the rules of every class that shares it, so each rule counts. */
    const layer = postcss
      .parse(await consumerBuild(withVariants))
      .nodes.find(
        (node): node is AtRule => node.type === "atrule" && node.name === "layer" && node.params === "utilities",
      );
    const known = new Set(withVariants);
    const order: string[] = [];

    layer!.walkRules((rule) => {
      const name = [...rule.selector.matchAll(/\.((?:\\[0-9a-f]+ |\\.|[\w-])+)/g)]
        .map((match) => match[1]!.replace(/^\\3(\d) /, "$1").replaceAll("\\", ""))
        .find((candidate) => known.has(candidate));

      if (name !== undefined && order.at(-1) !== name) {
        order.push(name);
      }
    });

    expect(order).toEqual(withVariants.toSorted((a, b) => keyOf(a) - keyOf(b)));
  });

  test.each(SOURCES)("keys each rule of the utilities layer of %s in that order", async (source) => {
    const layer = (await readSource(source, await readOwnClasses())).find(
      (node) => node.kind === "group" && node.prelude.trim() === "@layer utilities",
    );
    const children = layer?.kind === "group" ? layer.children : [];
    const rules = table.rules[source]!;
    const keyed = rules.filter((key) => key !== null);

    expect(rules).toHaveLength(children.length);
    expect(keyed).toEqual(keyed.toSorted((a, b) => a - b));
    // A nested layer, such as `utilities.families`, is no class's: no utility is written into it.
    expect(
      children.flatMap((node, index) =>
        node.kind === "group" && node.prelude.startsWith("@layer") && rules[index] !== null ? [index] : [],
      ),
    ).toEqual([]);
    // A rule that sets nothing a utility sets carries none, but some rule sets what one does.
    expect(keyed.length).toBeGreaterThan(0);
  });
});

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { classSelector, type Node, serialize } from "frisket/preset";
import postcss, { type Container, type Rule } from "postcss";
import { describe, expect, test } from "vitest";

import { styles } from "../../src/frisket";
import { readOwnClasses, readSource, readUtilities } from "../../src/trim/index";
import { claimed, written as presetCss } from "../preset-source";
import { compile, optimize, POLYFILLS_NONE } from "./tailwind";

/* `frisket` writes a utility where Tailwind sorts it among the package's
   own rules when it compiles `/tw`, from the sort keys the preset gives (docs/internal/generator.md, "Where a
   utility sits in the cascade"), so `class="btn mt-4"` resolves the same on
   both paths. These tests build a page both ways, the preset's from the
   package's `dist/`, Tailwind's with the consumer's release (`./tailwind.ts`),
   and hold each utility to the same side of every package rule it could meet. */

const packageRoot = fileURLToPath(new URL("../..", import.meta.url));
const own = await readOwnClasses();
const utilities = await readUtilities();
const preset = styles();
// Each complete stylesheet, the import that names it, and the `/tw` entry Tailwind compiles it from.
const SOURCES = [
  ["dist/index.css", "@codenhub/styles", "index.css"],
  ["dist/components.css", "@codenhub/styles/components", "components/index.css"],
  ["dist/native.css", "@codenhub/styles/native", "native.css"],
] as const;
const { droppable } = own;

const PAGES = {
  "a button with a margin, and a breakpoint on each": ["btn", "mt-4", "md:flex", "md:primary"],
  "a layout of the package's helpers and utilities": [
    "card",
    "stack",
    "cluster",
    "auto-grid",
    "section",
    "section-content",
    "divider",
    "visually-hidden",
    "badge",
    "kbd",
    "ipt",
    "input-group",
    "field",
    "text-title",
    "text-body",
    "btn",
    "lg",
    "p-4",
    "px-2",
    "gap-2",
    "gap-4",
    "flex",
    "grid",
    "grid-cols-3",
    "hidden",
    "w-full",
    "max-w-md",
    "mx-auto",
    "relative",
    "absolute",
    "inset-0",
    "overflow-hidden",
    "text-center",
    "text-lg",
    "font-bold",
    "leading-tight",
    "leading-none",
    "text-start",
    "size-4",
    "basis-1/2",
    "z-10",
    "table",
    "invisible",
    "grid-rows-2",
    "col-start-2",
    "top-auto",
    "md:order-1",
    "md:hidden",
    "sm:p-2",
    "lg:grid-cols-4",
    "hover:underline",
    "dark:block",
    "focus:relative",
    "md:lg",
  ],
};

/* The rules of a utilities layer, in order, one entry for each selector, with
   the at-rules around it inside the layer; a nested layer is left out, since
   no utility is written into it. */
function selectorsIn(layer: Container): string[] {
  const order: string[] = [];

  layer.walkRules((rule: Rule) => {
    const context: string[] = [];

    for (
      let parent: postcss.Node["parent"] = rule.parent;
      parent !== undefined && parent !== layer;
      parent = parent.parent
    ) {
      if (parent.type === "atrule") {
        if ((parent as postcss.AtRule).name === "layer") {
          return;
        }
        context.unshift(`@${(parent as postcss.AtRule).name} ${(parent as postcss.AtRule).params}`);
      }
    }
    for (const selector of rule.selectors) {
      order.push([...context, selector].join(" "));
    }
  });

  return order;
}

const utilitiesLayer = (css: string) => {
  let found: Container | undefined;

  postcss.parse(css).walkAtRules("layer", (layer) => {
    found ??= layer.params === "utilities" ? layer : undefined;
  });

  return found!;
};

/* The selectors of the package's rules a utility's place matters to: those
   the table keys. A selector that a rule the table does not key writes too,
   as `/components` writes `.input-group` first in a rule that sets only the
   package's own properties, is left out, since the test tells the two apart by
   their selector alone. */
function keyedIn(tree: readonly Node[], source: string): Set<string> {
  const layer = tree.find((node) => node.kind === "group" && node.prelude.trim() === "@layer utilities");
  const children = layer?.kind === "group" ? layer.children : [];
  const selectorsOf = (keyed: boolean) =>
    selectorsIn(
      utilitiesLayer(
        `@layer utilities{${serialize(children.filter((_, index) => (utilities.rules[source]![index] !== null) === keyed) as Node[])}}`,
      ),
    );
  const unkeyed = new Set(selectorsOf(false));

  return new Set(selectorsOf(true).filter((selector) => !unkeyed.has(selector)));
}

async function tailwindBuild(entry: string, page: string[]): Promise<string> {
  const source = `@import ${JSON.stringify(pathToFileURL(path.join(packageRoot, "tw", entry)).href)};`;
  const compiler = await compile(source, {
    base: packageRoot,
    from: path.join(packageRoot, "page.css"),
    polyfills: POLYFILLS_NONE,
    onDependency() {},
  });

  return optimize(compiler.build(page), { minify: true }).code;
}

describe("the utilities", () => {
  test.each(
    SOURCES.flatMap(([source, entry, tw]) =>
      Object.entries(PAGES).map(([name, page]) => [name, source, entry, tw, page] as const),
    ),
  )(
    "writes each utility of %s into %s on the side of each package rule Tailwind does",
    async (_, source, entry, tw, page) => {
      const tree = await readSource(source, own);
      const keyed = keyedIn(tree, source);
      const ours = selectorsIn(utilitiesLayer(await presetCss(preset, new Set(page), entry)));
      const theirs = selectorsIn(utilitiesLayer(await tailwindBuild(tw, page)));
      const found = await claimed(preset, page.join(" "));
      const written = page.filter((name) => found.has(name) && !droppable.has(name));
      // The utility a rule the generator wrote starts with, as `.md\:flex` or `.hover\:underline:hover`.
      const names = (entry: string) => {
        const selector = entry.replace(/^@.*? (?=\.)/, "");

        return written.find((name) =>
          new RegExp(String.raw`^${RegExp.escape(classSelector(name))}(?![\w\\-])`).test(selector),
        );
      };
      const utility = (entry: string) => names(entry) !== undefined;
      const ownRules = ours.filter((entry) => keyed.has(entry) && theirs.includes(entry));
      const mismatches: string[] = [];

      for (const entry of ours.filter(utility)) {
        expect(theirs).toContain(entry);

        for (const rule of ownRules) {
          const before = ours.indexOf(entry) < ours.indexOf(rule);

          if (before !== theirs.indexOf(entry) < theirs.indexOf(rule)) {
            mismatches.push(`${entry} ${before ? "before" : "after"} ${rule}`);
          }
        }
      }

      // `dark:` writes two rules, one for the class and one for the system setting.
      expect(written.filter((name) => !ours.some((entry) => names(entry) === name))).toEqual([]);
      expect(ownRules.length).toBeGreaterThan(0);
      expect(mismatches.slice(0, 20)).toEqual([]);
    },
  );

  test("adds the theme values the utilities read and the stylesheet lacks, once", async () => {
    const css = await presetCss(preset, new Set(["max-w-md", "md:max-w-md", "text-2xl"]), "@codenhub/styles");

    expect(css.match(/--container-md:28rem/g)).toHaveLength(1);
    expect(css).toContain("--text-2xl:1.5rem;--text-2xl--line-height:calc(2 / 1.5)");
    expect(css).not.toContain("--container-lg");
  });

  test("writes the stylesheet as it ships for a page that names no utility", async () => {
    const found = new Set(["btn", "md:primary", "mt-13"]);
    const bare = { ...styles(), rules: [] };

    expect(await presetCss(preset, found, "@codenhub/styles")).toBe(await presetCss(bare, found, "@codenhub/styles"));
  });

  test("adds a theme value a stylesheet lacks even where the complete one declares it", async () => {
    // `/components` declares no `--font-sans`; the complete stylesheet does.
    const tree = await readSource("dist/components.css", own);
    const found = new Set(["font-sans"]);

    expect((await presetCss(preset, found, "@codenhub/styles")).match(/--font-sans:/g)).toHaveLength(1);
    expect(serialize(tree)).not.toContain("--font-sans:");
    expect(await presetCss(preset, found, "@codenhub/styles/components")).toContain("--font-sans:");
  });
});

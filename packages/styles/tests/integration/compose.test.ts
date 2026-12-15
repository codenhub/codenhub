import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { frisket } from "frisket/postcss";
import { type Node, parse, serialize } from "frisket/source";
import postcss, { type AtRule, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

import { styles } from "../../src/frisket";
import { pinned, POLYFILLS_NONE } from "./tailwind";

/* `@compose` answers from `dist/compose.json` what Tailwind's `@apply` writes
   for a project's utility (docs/internal/compose.md). These tests hold the
   frisket route, the table and the plugin together, to the release the
   package is built with (`./tailwind.ts`). */

const packageRoot = path.resolve(import.meta.dirname, "../..");
const OWN = "btn-save";
const OWN_CLASS = new RegExp(String.raw`\.${OWN}(?![\w-])`);
const table = JSON.parse(await readFile(path.join(packageRoot, "dist/compose.json"), "utf8")) as Record<string, string>;

// The rules of the utilities layer that name the project's class, in their nested layers and at-rules.
function ownNodes(nodes: readonly Node[]): Node[] {
  return nodes.flatMap((node): Node[] => {
    if (node.kind === "group") {
      const children = ownNodes(node.children);

      return children.length === 0 ? [] : [{ ...node, children }];
    }

    return node.kind === "block" && OWN_CLASS.test(node.prelude) ? [node] : [];
  });
}

// The value each property ends with, for each selector in its layers and at-rules.
function winners(css: string): Map<string, string> {
  const last = new Map<string, string>();

  postcss.parse(css).walkDecls((declaration) => {
    const context: string[] = [];

    for (let parent = declaration.parent; parent && parent.type !== "root"; parent = parent.parent) {
      context.unshift(
        parent.type === "rule" ? (parent as Rule).selector : `@${(parent as AtRule).name} ${(parent as AtRule).params}`,
      );
    }

    last.set(`${context.join(" > ")} | ${declaration.prop}`, declaration.value);
  });

  return last;
}

async function applied(classes: string): Promise<string> {
  const tw = pathToFileURL(path.join(packageRoot, "tw", "index.css")).href;
  const compiler = await pinned.compile(`@import ${JSON.stringify(tw)};\n@utility ${OWN} { @apply ${classes}; }`, {
    base: packageRoot,
    from: path.join(packageRoot, "app.css"),
    polyfills: POLYFILLS_NONE,
    onDependency() {},
  });
  const tree = parse(pinned.optimize(compiler.build([OWN]), { minify: true }).code);

  return serialize(
    ownNodes(tree.filter((node) => node.kind === "group" && node.prelude.trim() === "@layer utilities")),
  );
}

async function composed(classes: string): Promise<string> {
  const { css } = await postcss([frisket({ sources: [styles()] })]).process(`.${OWN}{@compose ${classes}}`, {
    from: path.join(packageRoot, "app.css"),
  });

  return pinned.optimize(css, { minify: true }).code;
}

describe("@compose with the package's source", () => {
  it.each(Object.keys(table))("writes what @apply writes for %s", async (name) => {
    expect(await composed(name)).toBe(await applied(name));
  });

  it("writes what @apply writes for btn primary soft sm", async () => {
    expect(await composed("btn primary soft sm")).toBe(await applied("btn primary soft sm"));
  });

  /* Tailwind writes the classes `@apply` names into one rule, and its minifier
     drops a declaration the rule repeats later, as `ipt`'s `width: 100%`,
     which `field` sets again; `@compose` keeps each class's rules apart, so
     the bytes differ and the page does not. The classes are given in the
     order Tailwind sorts them, which `@apply` writes in whatever order they
     are given. */
  it.each(["badge success", "card raised", "ipt field sm", "alert warning"])(
    "gives each selector the declarations @apply gives it for %s",
    async (classes) => {
      expect(winners(await composed(classes))).toEqual(winners(await applied(classes)));
    },
  );
});

describe("styles().compose", () => {
  it("gives a class's rules, with & for the class that composes it", () => {
    expect(styles().compose!("sm")).toBe("@layer utilities{@layer families{&{--_size-sm: }}}");
  });

  it("gives nothing for a class the table does not hold, an inherited property among them", () => {
    const source = styles();

    expect(["mt-4", "md:btn", "constructor", "__proto__", ""].map((name) => source.compose!(name))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

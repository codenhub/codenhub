import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { COMPLETE, readOwnClasses, readSource } from "../../src/trim/index";
import { canMatch, classesOf, classSelector, format, type Node, parse, purge, serialize } from "../../src/trim/purge";

const packageRoot = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFile(path.resolve(packageRoot, file), "utf8");
const purged = (css: string, ...used: string[]) => serialize(purge(parse(css), new Set(used)));
const own = await readOwnClasses();
// The complete stylesheets a trim reads, with the variants of their classes put in.
const SOURCES = ["dist/index.css", "dist/components.css", "dist/native.css"];

describe("canMatch", () => {
  const used = new Set(["btn", "primary", "md:lg"]);

  it.each([
    [".btn", true],
    [".btn.primary", true],
    [".btn.soft", false],
    [".card .btn", false],
    ["button", true],
    // A class inside `:not()` is one the element must not have, so it is never required.
    [".btn:not(.disabled)", true],
    [":where(.stack:not(.tight))", false],
    // One branch is enough.
    [":is(.card,.btn)", true],
    [":where(.card,.panel)", false],
    [".btn:has(>.icon)", false],
    [":is(.card,.btn):not(.soft):hover", true],
    // An escaped class name, as a variant is written.
    [String.raw`.md\:lg`, true],
    [String.raw`.md\:sm`, false],
    // Not classes: a number, an attribute value, a string.
    ['[data-x=".card"]', true],
    ["a[href$=.pdf]", true],
  ])("%s -> %s", (selector, expected) => {
    expect(canMatch(selector, used)).toBe(expected);
  });
});

describe("purge", () => {
  it("drops a rule no used class can match and keeps the rest", () => {
    expect(purged(".btn{color:red}.card{color:blue}p{margin:0}", "btn")).toBe(".btn{color:red}p{margin:0}");
  });

  it("keeps only the selectors of a list that can match", () => {
    expect(purged(".btn,.card,a{color:red}", "btn")).toBe(".btn,a{color:red}");
  });

  it("keeps an emptied layer where it stands, since that fixes the layer order", () => {
    expect(purged("@layer components{.card{color:blue}}@layer utilities{.btn{color:red}}", "btn")).toBe(
      "@layer components{}@layer utilities{.btn{color:red}}",
    );
  });

  it("drops a media block left with nothing but empty layers", () => {
    expect(purged("@media (min-width:48rem){@layer families{.card{color:blue}}}.btn{color:red}", "btn")).toBe(
      ".btn{color:red}",
    );
  });

  it("keeps at-rules that hold no selectors whole", () => {
    const css = '@property --x{syntax:"*";inherits:false}@keyframes spin{to{rotate:1turn}}';

    expect(purged(css)).toBe(css);
  });

  it("reads braces and semicolons inside a string or a url as text", () => {
    const css = '.btn{content:"};.card{";background:url("data:image/svg+xml;utf8,<svg>{}</svg>")}.card{color:blue}';

    expect(purged(css, "btn")).toBe(css.slice(0, css.indexOf(".card{color")));
  });

  // The package's head comment follows Tailwind's banner on a line of its own.
  it("reads a comment after a newline as a comment, not as the next prelude", () => {
    const css = "/*! banner */\n/*! notice */@layer theme{.card{color:red}}@layer components{.btn{color:blue}}";

    expect(parse(css).map((node) => node.kind)).toEqual(["statement", "statement", "group", "group"]);
    expect(purged(css, "btn")).toBe("/*! banner */\n/*! notice */@layer theme{}@layer components{.btn{color:blue}}");
  });

  it("reads an escape outside Unicode as U+FFFD rather than throwing", () => {
    expect(canMatch(String.raw`.\FFFFFF`, new Set(["�"]))).toBe(true);
    expect(canMatch(String.raw`.\0 x`, new Set(["�x"]))).toBe(true);
  });
});

describe("classSelector", () => {
  it("escapes a class as Lightning CSS writes it", () => {
    expect(classSelector("mt-4")).toBe(".mt-4");
    expect(classSelector("md:flex")).toBe(String.raw`.md\:flex`);
    expect(classSelector("2xl:flex")).toBe(String.raw`.\32 xl\:flex`);
    expect(classSelector("-mt-4")).toBe(".-mt-4");
    expect(classSelector("-1")).toBe(String.raw`.-\31 `);
    expect(classSelector("w-1/2")).toBe(String.raw`.w-1\/2`);
  });

  it("is the selector purge reads back as the class", () => {
    for (const name of ["2xl:flex", "md:hover", "w-1/2"]) {
      expect(classesOf(parse(`${classSelector(name)}{color:red}`))).toEqual(new Set([name]));
    }
  });
});

describe("the stylesheets the command reads", () => {
  it.each([
    ...SOURCES,
    "dist/aesthetics/neobrutalism.css",
    "dist/aesthetics/glass.css",
    "dist/aesthetics/pixel.css",
    "dist/aesthetics/chunky-tile.css",
    "dist/aesthetics/cyber.css",
    "dist/aesthetics/sketch.css",
  ])("%s parses and writes back to the same bytes", async (file) => {
    const css = await read(file);

    expect(serialize(parse(css))).toBe(css);
  });

  it("writes the variants of dist/classes.json back to the same bytes", () => {
    expect(serialize(parse(own.table.families))).toBe(own.table.families);
    expect(serialize(parse(own.table.rules))).toBe(own.table.rules);
  });

  it.each(SOURCES)("%s with its variants parses no at-rule as a style rule", async (file) => {
    const nodes = (tree: readonly Node[]): Node[] =>
      tree.flatMap((node) => (node.kind === "group" ? nodes(node.children) : [node]));
    const misread = nodes(await readSource(file, own)).filter(
      (node) => node.kind === "block" && node.isRule && node.prelude.includes("@"),
    );

    expect(misread.map((node) => (node.kind === "block" ? node.prelude.slice(-40) : ""))).toEqual([]);
  });

  it.each(SOURCES)("%s with its variants, purged to its own classes, is itself", async (file) => {
    const compiled = await read(file);

    expect(serialize(purge(await readSource(file, own), classesOf(parse(compiled))))).toBe(compiled);
  });

  it("every class the command may drop is in the source, and every other class is one a page gets at run time", async () => {
    const { droppable } = own;
    const inSource = classesOf(await readSource(COMPLETE, own));

    expect([...droppable].filter((name) => !inSource.has(name))).toEqual([]);
    expect([...inSource].filter((name) => !droppable.has(name)).sort()).toEqual([
      "dark",
      "disabled",
      "theme-dark",
      "theme-light",
    ]);
  });

  it("offers each variant on the axis classes", async () => {
    const droppable = own.table.classes;

    for (const variant of ["sm", "md", "lg", "xl", "2xl", "hover", "focus", "focus-visible", "active", "dark"]) {
      expect(droppable).toEqual(expect.arrayContaining([`${variant}:primary`, `${variant}:soft`, `${variant}:lg`]));
    }
  });
});

describe("format", () => {
  it("writes one declaration to a line", () => {
    expect(format(parse("@layer a{.btn,.card{color:red;margin:0}}"))).toBe(
      "@layer a {\n  .btn,\n  .card {\n    color:red;\n    margin:0;\n  }\n}\n",
    );
  });

  /* `--x: ;` is a custom property whose value is a space, which Lightning CSS
     keeps in the minified build; trimmed to `--x:;`, it became one whose value
     is empty, which the readable build should not change. */
  it("keeps a custom property whose value is whitespace as a single space", () => {
    expect(format(parse(".box{--_d-holds-ink:  ;color:red}"))).toBe(".box {\n  --_d-holds-ink: ;\n  color:red;\n}\n");
  });
});

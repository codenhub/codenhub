import { describe, expect, it } from "vitest";

import { canMatch, classesOf, classSelector, format, parse, purge, serialize } from "./tree.ts";

const purged = (css: string, ...used: string[]) => serialize(purge(parse(css), new Set(used)));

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

  // A stylesheet written by hand, which `css(file)` trims, leaves whitespace between its rules.
  it("drops a media block left with nothing but whitespace and comments", () => {
    expect(
      purged("@media (min-width:48rem) {\n  .card { color: blue; }\n  /* card */\n}\n.btn{color:red}", "btn"),
    ).toBe("\n.btn{color:red}");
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

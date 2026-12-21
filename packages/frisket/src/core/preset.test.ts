import { describe, expect, it } from "vitest";

import { build, css as stylesheet } from "../browser.ts";
import { arbitraryValue, type Preset, presetSource } from "./preset.ts";

const VARIANTS = {
  hover: "$s:hover{$b}",
  md: "@media (width>=48rem){$s{$b}}",
  dark: "@media (prefers-color-scheme:dark){$s{$b}}:root.dark $s{$b}",
};

const SPACE: Record<string, string> = { "0": "0", "1": "0.25rem", "4": "1rem" };

// A small preset of the kind a package writes: fixed classes, a scale, arbitrary values, and a theme.
const kit = (extra: Partial<Preset> = {}): Preset => ({
  name: "kit",
  delivery: { replaces: ["kit"] },
  layers: ["theme", "utilities"],
  variants: VARIANTS,
  theme: { "--kit-brand": "#0af", "--kit-ink": "#111" },
  rules: [
    { name: "flex", css: "display:flex", layer: "utilities" },
    { name: "brand", css: "color:var(--kit-brand)", layer: "utilities" },
    {
      root: "mt",
      layer: "utilities",
      negative: true,
      arbitrary: true,
      write: (value, { negative }) => {
        const size = value?.kind === "arbitrary" ? value.text : SPACE[value?.text ?? ""];

        return size === undefined ? undefined : `margin-top:${negative ? `calc(${size} * -1)` : size}`;
      },
    },
    {
      root: "link",
      layer: "utilities",
      write: (value) => (value === undefined ? "&{color:blue}&:hover{color:navy}" : undefined),
    },
    {
      root: "bg",
      layer: "utilities",
      modifier: true,
      write: (value, { modifier }) =>
        value?.text === "red" ? `background:rgb(255 0 0/${modifier?.text ?? "100"}%)` : undefined,
    },
    { root: "w", layer: "utilities", write: (value) => (value?.text === "1/2" ? "width:50%" : undefined) },
  ],
  ...extra,
});

const cssOf = (preset: Preset, classes: readonly string[], entry?: string) =>
  presetSource(preset).css(new Set(classes), entry);

describe("presetSource", () => {
  it("claims each class a rule writes, and nothing else", () => {
    const source = presetSource(kit());
    const claimed = [
      "flex",
      "md:flex",
      "mt-4",
      "-mt-4",
      "mt-[13px]",
      "hover:mt-[calc(100%_-_2rem)]",
      "link",
      "bg-red",
      "bg-red/50",
      "w-1/2",
    ];
    const unclaimed = [
      "grid",
      "mt-5",
      "-flex",
      "-link",
      "lg:flex",
      "mt-[13px;color:red]",
      "mt-[13px]]",
      "link-x",
      "bg-red/",
      "w-1",
    ];

    expect(claimed.filter((word) => !source.isClass(word))).toEqual([]);
    expect(unclaimed.filter((word) => source.isClass(word))).toEqual([]);
  });

  it("writes the layer order, then each layer's rules sorted by rank, then by variant", async () => {
    expect(await cssOf(kit(), ["md:flex", "mt-4", "hover:flex", "flex"])).toBe(
      "@layer theme,utilities;@layer utilities{.flex{display:flex}.mt-4{margin-top:1rem}" +
        ".hover\\:flex:hover{display:flex}@media (width>=48rem){.md\\:flex{display:flex}}}",
    );
  });

  it("writes the theme values the written rules read in the first layer", async () => {
    expect(await cssOf(kit(), ["brand"])).toBe(
      "@layer theme,utilities;@layer theme{:root{--kit-brand:#0af}}@layer utilities{.brand{color:var(--kit-brand)}}",
    );
  });

  it("writes the theme values the theme values it writes read, in the theme's order", async () => {
    const preset = kit({
      theme: { "--kit-blue": "#00f", "--kit-brand": "var(--kit-ink)", "--kit-ink": "var( --kit-blue )" },
    });

    expect(await cssOf(preset, ["brand"])).toBe(
      "@layer theme,utilities;@layer theme{:root{--kit-blue:#00f;--kit-brand:var(--kit-ink);--kit-ink:var( --kit-blue )}}" +
        "@layer utilities{.brand{color:var(--kit-brand)}}",
    );
  });

  it("writes the theme values one reads in a cycle once each", async () => {
    const preset = kit({ theme: { "--kit-brand": "var(--kit-ink)", "--kit-ink": "var(--kit-brand)" } });

    expect(await cssOf(preset, ["brand"])).toBe(
      "@layer theme,utilities;@layer theme{:root{--kit-brand:var(--kit-ink);--kit-ink:var(--kit-brand)}}" +
        "@layer utilities{.brand{color:var(--kit-brand)}}",
    );
  });

  it("writes the theme values a rule reads with space or capitals in var()", async () => {
    const preset = kit({
      rules: [{ name: "duo", css: "color:var( --kit-brand );background:VAR(\n--kit-ink)", layer: "utilities" }],
    });

    expect(await cssOf(preset, ["duo"])).toBe(
      "@layer theme,utilities;@layer theme{:root{--kit-brand:#0af;--kit-ink:#111}}" +
        "@layer utilities{.duo{color:var( --kit-brand );background:VAR(\n--kit-ink)}}",
    );
    expect(await presetSource(preset).compose?.("duo")).toBeUndefined();
  });

  it("writes no theme value a variant's CSS reads, only those the rules do", async () => {
    const preset = kit({ variants: { ink: "@supports (color:var(--kit-ink)){$s{$b}}" } });

    expect(await cssOf(preset, ["ink:flex"])).toBe(
      "@layer theme,utilities;@layer utilities{@supports (color:var(--kit-ink)){.ink\\:flex{display:flex}}}",
    );
  });

  it("writes a rule's own selectors from &, and a variant around each", async () => {
    expect(await cssOf(kit(), ["link", "dark:link"])).toBe(
      "@layer theme,utilities;@layer utilities{.link{color:blue}.link:hover{color:navy}" +
        "@media (prefers-color-scheme:dark){.dark\\:link{color:blue}}:root.dark .dark\\:link{color:blue}" +
        "@media (prefers-color-scheme:dark){.dark\\:link:hover{color:navy}}:root.dark .dark\\:link:hover{color:navy}}",
    );
  });

  it("reads an arbitrary value with each _ a space, a negative, and a modifier", async () => {
    expect(await cssOf(kit(), ["mt-[calc(1px_+_2px)]", "-mt-1", "bg-red/50"])).toBe(
      "@layer theme,utilities;@layer utilities{.-mt-1{margin-top:calc(0.25rem * -1)}" +
        ".mt-\\[calc\\(1px_\\+_2px\\)\\]{margin-top:calc(1px + 2px)}.bg-red\\/50{background:rgb(255 0 0/50%)}}",
    );
  });

  it("sorts by the preset's sort key when it gives one", async () => {
    const reversed = kit({ sort: (_candidate, rank) => -rank });

    expect(await cssOf(reversed, ["flex", "brand"])).toBe(
      "@layer theme,utilities;@layer theme{:root{--kit-brand:#0af}}@layer utilities{.brand{color:var(--kit-brand)}.flex{display:flex}}",
    );
  });

  it("writes its rules into the stylesheets with keys, trimmed to the classes found", async () => {
    const preset = kit({
      classes: ["card", "md:card"],
      stylesheets: () => [
        {
          css: "/*! kit */\n@layer theme{:root{--kit-ink:#111}}@layer utilities{.card{padding:0}.wide{width:100%}}",
          keys: { utilities: [2, null] },
        },
        { css: ".card-extra{margin:0}.card{margin:1px}" },
      ],
    });

    expect(await cssOf(preset, ["brand", "mt-4", "card"])).toBe(
      "/*! kit */\n@layer theme,utilities;@layer theme{:root{--kit-ink:#111;--kit-brand:#0af}}" +
        "@layer utilities{.brand{color:var(--kit-brand)}.card{padding:0}.wide{width:100%}.mt-4{margin-top:1rem}}" +
        ".card-extra{margin:0}.card{margin:1px}",
    );
  });

  it("writes each rule once, into the first stylesheet with keys that holds its layer", async () => {
    const preset = kit({
      classes: ["base", "card"],
      stylesheets: () => [
        { css: "@layer theme{.base{margin:0}}", keys: {} },
        { css: "@layer theme{:root{--kit-ink:#111}}@layer utilities{.card{padding:0}}", keys: {} },
      ],
    });

    expect(await cssOf(preset, ["brand", "flex", "base", "card"])).toBe(
      "@layer theme,utilities;@layer theme{.base{margin:0}:root{--kit-brand:#0af}}" +
        "@layer theme{:root{--kit-ink:#111}}@layer utilities{.card{padding:0}.flex{display:flex}.brand{color:var(--kit-brand)}}",
    );
  });

  it("writes no theme value another of its stylesheets declares in a :root of the first layer", async () => {
    const preset = kit({
      classes: ["card"],
      rules: [{ name: "duo", css: "color:var(--kit-ink);background:var(--kit-brand)", layer: "utilities" }],
      stylesheets: () => [
        { css: "@layer theme{.card{--kit-brand:red}}@layer utilities{.card{padding:0}}", keys: {} },
        { css: "@layer theme{:root{--kit-ink:#222}}" },
      ],
    });

    expect(await cssOf(preset, ["duo", "card"])).toBe(
      "@layer theme,utilities;@layer theme{.card{--kit-brand:red}:root{--kit-brand:#0af}}" +
        "@layer utilities{.card{padding:0}.duo{color:var(--kit-ink);background:var(--kit-brand)}}" +
        "@layer theme{:root{--kit-ink:#222}}",
    );
  });

  it("writes each rule once, at the end of the first stylesheet with keys, when none holds its layer", async () => {
    const preset = kit({
      classes: ["a", "b"],
      stylesheets: () => [
        { css: ".a{margin:0}", keys: {} },
        { css: ".b{margin:0}", keys: {} },
      ],
    });

    expect(await cssOf(preset, ["flex", "a", "b"])).toBe(
      "@layer theme,utilities;.a{margin:0}@layer utilities{.flex{display:flex}}.b{margin:0}",
    );
  });

  it("writes the theme values its rules read in a new first layer, when the stylesheet has none", async () => {
    const preset = kit({
      classes: ["card"],
      stylesheets: () => [{ css: "@layer utilities{.card{padding:0}}", keys: { utilities: [2] } }],
    });

    expect(await cssOf(preset, ["brand", "card"])).toBe(
      "@layer theme,utilities;@layer theme{:root{--kit-brand:#0af}}" +
        "@layer utilities{.brand{color:var(--kit-brand)}.card{padding:0}}",
    );
  });

  it("writes the theme values its rules read in a new :root, when it has no layers", async () => {
    const preset = kit({
      layers: undefined,
      rules: [{ name: "brand", css: "color:var(--kit-brand)" }],
      classes: ["card"],
      stylesheets: () => [{ css: ".card{padding:0}", keys: {} }],
    });

    expect(await cssOf(preset, ["brand", "card"])).toBe(
      ".card{padding:0}:root{--kit-brand:#0af}.brand{color:var(--kit-brand)}",
    );
  });

  it("writes a declaration list whose value holds a brace in a string", async () => {
    const preset = kit({ rules: [{ name: "open", css: "content:'{'", layer: "utilities" }] });

    expect(await cssOf(preset, ["open"])).toBe("@layer theme,utilities;@layer utilities{.open{content:'{'}}");
  });

  it("fails when a stylesheet's keys do not match its layer", async () => {
    const preset = kit({ stylesheets: () => [{ css: "@layer utilities{.a{b:c}}", keys: { utilities: [] } }] });

    await expect(cssOf(preset, ["flex"])).rejects.toThrow(
      "kit: 0 sort keys for the 1 rules of its stylesheet's @layer utilities.",
    );
  });

  it("writes what css() returns in place of its rules, which then only claim", async () => {
    const preset: Preset = {
      name: "art",
      delivery: { module: "virtual:art.css", after: "art" },
      rules: [{ root: "ic", write: (value) => (value?.text === "star" ? "" : undefined) }],
      css: (found) => [...found].map((name) => `.${name}{mask:url(#${name})}`).join(""),
    };
    const source = presetSource(preset);

    expect(source.isClass("ic-star")).toBe(true);
    expect(source.isClass("ic-moon")).toBe(false);
    expect(await source.css(new Set(["ic-star"]))).toBe(".ic-star{mask:url(#ic-star)}");
    expect(await source.compose?.("ic-star")).toBeUndefined();
  });

  it("composes a class of its rules with & for it, inside its layer", async () => {
    const source = presetSource(kit());

    expect(await source.compose?.("mt-4")).toBe("@layer utilities{&{margin-top:1rem}}");
    expect(await source.compose?.("link")).toBe("@layer utilities{&{color:blue}&:hover{color:navy}}");
    expect(await source.compose?.("mt-5")).toBeUndefined();
  });

  it("composes a declaration list whose value holds a brace in a string as one rule", async () => {
    const source = presetSource(kit({ rules: [{ name: "open", css: "content:'{'", layer: "utilities" }] }));

    expect(await source.compose?.("open")).toBe("@layer utilities{&{content:'{'}}");
  });

  it("composes no class whose rule reads a theme value, which a page naming none goes without", async () => {
    expect(await presetSource(kit()).compose?.("brand")).toBeUndefined();
  });

  it("leaves every class to the preset's compose when it has one", async () => {
    const source = presetSource(kit({ compose: (name) => (name === "card" ? "&{padding:0}" : undefined) }));

    expect(await source.compose?.("card")).toBe("&{padding:0}");
    expect(await source.compose?.("flex")).toBeUndefined();
  });

  it("suggests its static classes and stylesheet classes, then the preset's", () => {
    const source = presetSource(kit({ classes: ["fleet"], suggest: (prefix) => [`${prefix}0`] }));

    expect(source.suggest?.("fl")).toEqual(["flex", "fleet", "fl0"]);
  });

  it("names the preset and the rule when a rule is malformed, the first time a class is asked", () => {
    const source = presetSource(kit({ rules: [{ name: "a", css: "b:c" }, { root: "x" } as never] }));

    expect(() => source.isClass("a")).toThrow("kit: rule 2 is neither { name, css } nor { root, write }");
  });

  it("refuses a rule in a layer the preset does not list", () => {
    const source = presetSource(kit({ rules: [{ name: "a", css: "b:c", layer: "base" }] }));

    expect(() => source.isClass("a")).toThrow("kit: rule 1 goes in the layer base, which is not one of its layers.");
  });
});

describe("arbitraryValue", () => {
  it.each([
    ["13px", "13px"],
    ["calc(100%_-_2rem)", "calc(100% - 2rem)"],
    ["url('a_b.png')", "url('a b.png')"],
    ["a\\_b", "a_b"],
    ["'a;b'", "'a;b'"],
    ["var(--x,[y])", "var(--x,[y])"],
  ])("reads %s as %s", (text, value) => {
    expect(arbitraryValue(text)).toBe(value);
  });

  it.each([
    ["empty", ""],
    ["a ; that ends the declaration", "red;color:blue"],
    ["a } that ends the rule", "red}body{x:y"],
    ["a {", "a{b"],
    ["an unclosed parenthesis", "calc(1px"],
    ["a closing bracket without its opening", "1px]"],
    ["mismatched brackets", "(1px]"],
    ["an unclosed string", "'abc"],
    ["a comment", "a/*b*/"],
    ["the end of a <style>", "a</style>"],
    ["an HTML comment", "<!--a"],
    ["the end of an HTML comment", "a-->"],
    ["the end of an HTML comment, as browsers also read it", "a--!>"],
    ["a control character", "a\u0001"],
    ["a trailing backslash", "a\\"],
  ])("refuses %s", (_case, text) => {
    expect(arbitraryValue(text)).toBeUndefined();
  });
});

describe("a preset in a build", () => {
  it("writes the classes the files name, where its delivery says", async () => {
    const { css } = await build(
      { presets: [kit()] },
      { files: [{ path: "page.html", text: '<b class="flex md:mt-[13px] grid">' }] },
    );

    expect(css).toContain("@media (width>=48rem) {\n    .md\\:mt-\\[13px\\] {\n      margin-top: 13px;");
    expect(css).toContain(".flex {\n    display: flex;");
  });

  it("composes a class it writes into a stylesheet", async () => {
    const { css } = await build(
      {
        presets: [kit()],
        stylesheets: [stylesheet("app.css", { text: '@import "kit";.btn{@compose mt-4 md:flex}' })],
      },
      { files: [{ path: "page.html", text: '<b class="btn">' }] },
    );

    expect(css).toContain("@layer utilities {\n  .btn {\n    margin-top: 1rem;\n  }\n}");
    expect(css).toContain("@media (width>=48rem) {\n    .btn {\n      display: flex;");
  });
});

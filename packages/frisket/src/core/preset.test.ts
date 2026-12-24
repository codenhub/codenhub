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
  it.each(["var(/**/--kit-brand)", "var(--kit-br\\61 nd)", "v\\61 r(--kit-brand)"])(
    "follows %s in both a rule and its theme values",
    async (reference) => {
      const preset = kit({
        theme: { "--kit-brand": "var(/**/--kit-ink)", "--kit-ink": "#111" },
        rules: [{ name: "brand", css: "color:" + reference }],
      });
      const theme = "@layer theme{:root{--kit-brand:var(/**/--kit-ink);--kit-ink:#111}}";

      expect(await cssOf(preset, ["brand"])).toContain(theme);
      expect(await presetSource(preset).themeOf?.(["brand"])).toBe(theme);
    },
  );

  it("ignores references in strings and comments when writing the theme", async () => {
    const preset = kit({ rules: [{ name: "sample", css: 'content:"var(--kit-brand)"/*var(--kit-ink)*/' }] });

    expect(await cssOf(preset, ["sample"])).not.toContain(":root");
  });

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

  it("writes a class under a variant after every class without one, when the ranks are negative", async () => {
    const preset = kit({
      rules: [
        { name: "flex", css: "display:flex", layer: "utilities", rank: -2 },
        { name: "grid", css: "display:grid", layer: "utilities", rank: -1 },
      ],
    });

    expect(await cssOf(preset, ["md:flex", "grid", "flex"])).toBe(
      "@layer theme,utilities;@layer utilities{.flex{display:flex}.grid{display:grid}" +
        "@media (width>=48rem){.md\\:flex{display:flex}}}",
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
    expect(await presetSource(preset).themeOf?.(["duo"])).toBe("@layer theme{:root{--kit-brand:#0af;--kit-ink:#111}}");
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

  it("claims a class under stacked variants, each one of its own, once each", () => {
    const source = presetSource(kit());

    expect(
      ["md:hover:flex", "hover:md:mt-4", "dark:md:hover:-mt-[13px]", "md:hover:bg-red/50"].filter(
        (word) => !source.isClass(word),
      ),
    ).toEqual([]);
    expect(
      ["hover:hover:flex", "md:lg:flex", "lg:md:flex", "md::flex", ":md:flex", "md:hover:"].filter((word) =>
        source.isClass(word),
      ),
    ).toEqual([]);
  });

  it("splits a class's variants at each : outside brackets and parentheses", async () => {
    expect(presetSource(kit()).isClass("md:hover:mt-[a:b]")).toBe(true);
    expect(await cssOf(kit(), ["md:hover:mt-[calc(1px_+_var(--a,b))]"])).toBe(
      "@layer theme,utilities;@layer utilities{@media (width>=48rem){" +
        ".md\\:hover\\:mt-\\[calc\\(1px_\\+_var\\(--a\\,b\\)\\)\\]:hover{margin-top:calc(1px + var(--a,b))}}}",
    );
  });

  it("writes stacked variants outermost first, each around what the one before it wrote", async () => {
    expect(await cssOf(kit(), ["md:hover:flex"])).toBe(
      "@layer theme,utilities;@layer utilities{@media (width>=48rem){.md\\:hover\\:flex:hover{display:flex}}}",
    );
    expect(await cssOf(kit(), ["hover:md:flex"])).toBe(
      "@layer theme,utilities;@layer utilities{@media (width>=48rem){.hover\\:md\\:flex:hover{display:flex}}}",
    );
    expect(await cssOf(kit(), ["md:dark:link"])).toBe(
      "@layer theme,utilities;@layer utilities{@media (width>=48rem){" +
        "@media (prefers-color-scheme:dark){.md\\:dark\\:link{color:blue}}:root.dark .md\\:dark\\:link{color:blue}}" +
        "@media (width>=48rem){@media (prefers-color-scheme:dark){.md\\:dark\\:link:hover{color:navy}}" +
        ":root.dark .md\\:dark\\:link:hover{color:navy}}}",
    );
    expect(await cssOf(kit(), ["dark:md:flex"])).toBe(
      "@layer theme,utilities;@layer utilities{@media (prefers-color-scheme:dark){@media (width>=48rem){.dark\\:md\\:flex{display:flex}}}" +
        "@media (width>=48rem){:root.dark .dark\\:md\\:flex{display:flex}}}",
    );
  });

  it("gives a stacked class the variants it was written with, outermost first", () => {
    const seen: (readonly string[] | undefined)[] = [];
    const source = presetSource(
      kit({
        rules: [
          {
            root: "x",
            write: (_value, candidate) => {
              seen.push(candidate.variants);

              return candidate.variant === undefined ? "a:b" : `a:${candidate.variant}`;
            },
          },
        ],
      }),
    );

    source.isClass("md:hover:x");
    source.isClass("hover:x");
    source.isClass("x");
    expect(seen).toEqual([["md", "hover"], ["hover"], undefined]);
  });

  /* As Tailwind CSS v4 sorts them: by the variants' places in `variants` as the bits of a
     number, so a stack sorts after every class under its last variant alone, and before the next. */
  it("sorts a stacked class after the classes under its last variant alone, and before the next", async () => {
    expect(
      await cssOf(kit(), [
        "dark:flex",
        "md:hover:flex",
        "hover:md:mt-4",
        "md:mt-4",
        "md:flex",
        "flex",
        "hover:flex",
        "dark:hover:flex",
      ]),
    ).toBe(
      "@layer theme,utilities;@layer utilities{.flex{display:flex}.hover\\:flex:hover{display:flex}" +
        "@media (width>=48rem){.md\\:flex{display:flex}}@media (width>=48rem){.md\\:mt-4{margin-top:1rem}}" +
        "@media (width>=48rem){.md\\:hover\\:flex:hover{display:flex}}@media (width>=48rem){.hover\\:md\\:mt-4:hover{margin-top:1rem}}" +
        "@media (prefers-color-scheme:dark){.dark\\:flex{display:flex}}:root.dark .dark\\:flex{display:flex}" +
        "@media (prefers-color-scheme:dark){.dark\\:hover\\:flex:hover{display:flex}}:root.dark .dark\\:hover\\:flex:hover{display:flex}}",
    );
  });

  it("claims no class under more than eight variants", () => {
    const variants = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`v${index}`, "$s{$b}"]));
    const source = presetSource(kit({ variants }));

    expect(source.isClass("v0:v1:v2:v3:v4:v5:v6:v7:flex")).toBe(true);
    expect(source.isClass("v0:v1:v2:v3:v4:v5:v6:v7:v8:flex")).toBe(false);
  });

  it("describes a class under variants by the class and its variants, unless the preset describes it", () => {
    const describe = (name: string) =>
      name === "flex" ? "display: flex" : name === "md:link" ? "a link at md" : undefined;
    const source = presetSource(kit({ describe }));

    expect(source.describe?.("md:hover:flex")).toBe("display: flex, under md, then hover");
    expect(source.describe?.("hover:flex")).toBe("display: flex, under hover");
    expect(source.describe?.("md:link")).toBe("a link at md");
    expect(source.describe?.("md:hover:mt-4")).toBe("mt-4, under md, then hover");
    expect(source.describe?.("mt-4")).toBeUndefined();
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

  it.each(["--kit-br\\61 nd", "--kit-brand/**/"])("keeps %s already declared by the theme layer", async (name) => {
    const preset = kit({ stylesheets: () => [{ css: "@layer theme{:root{" + name + ":red}}", keys: {} }] });

    expect(await cssOf(preset, ["brand"])).not.toContain("#0af");
    expect(await presetSource(preset).themeOf?.(["brand"])).toBe("");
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

  it("composes a class whose rule reads a theme value, and gives the theme values the classes composed read", async () => {
    const source = presetSource(
      kit({ theme: { "--kit-blue": "#00f", "--kit-brand": "var(--kit-blue)", "--kit-ink": "#111" } }),
    );

    expect(await source.compose?.("brand")).toBe("@layer utilities{&{color:var(--kit-brand)}}");
    expect(await source.themeOf?.(["brand", "flex"])).toBe(
      "@layer theme{:root{--kit-blue:#00f;--kit-brand:var(--kit-blue)}}",
    );
    expect(await source.themeOf?.(["flex"])).toBe("");
    expect(
      await presetSource(
        kit({ layers: undefined, rules: [{ name: "brand", css: "color:var(--kit-brand)" }] }),
      ).themeOf?.(["brand"]),
    ).toBe(":root{--kit-brand:#0af}");
  });

  it("gives no theme value its stylesheets declare, nor any for a preset's own compose or css", async () => {
    const declaring = kit({ stylesheets: () => [{ css: "@layer theme{:root{--kit-brand:#0af}}" }] });

    expect(await presetSource(declaring).themeOf?.(["brand"])).toBe("");
    expect(await presetSource(kit({ compose: () => "&{color:var(--kit-brand)}" })).themeOf?.(["brand"])).toBe("");
    expect(await presetSource(kit({ css: () => "" })).themeOf?.(["brand"])).toBe("");
  });

  it("composes a class from the preset's compose first, then from its rules", async () => {
    const source = presetSource(
      kit({ compose: (name) => (name === "card" ? "&{padding:0}" : name === "flex" ? "&{display:grid}" : undefined) }),
    );

    expect(await source.compose?.("card")).toBe("&{padding:0}");
    expect(await source.compose?.("flex")).toBe("&{display:grid}");
    expect(await source.compose?.("mt-4")).toBe("@layer utilities{&{margin-top:1rem}}");
    expect(await source.compose?.("mt-5")).toBeUndefined();
  });

  it("gives the theme values only of the classes its rules composed past the preset's compose", async () => {
    const source = presetSource(
      kit({
        rules: [
          { name: "brand", css: "color:var(--kit-brand)", layer: "utilities" },
          { name: "ink", css: "color:var(--kit-ink)", layer: "utilities" },
        ],
        compose: (name) => (name === "ink" ? "&{color:var(--kit-ink)}" : undefined),
      }),
    );

    expect(await source.themeOf?.(["brand", "ink"])).toBe("@layer theme{:root{--kit-brand:#0af}}");
  });

  it("says it writes a class from its own CSS when css() writes the class", () => {
    const art = presetSource({
      name: "art",
      delivery: { module: "virtual:art.css", after: "art" },
      rules: [{ root: "ic", write: (value) => (value?.text === "star" ? "" : undefined) }],
      css: () => "",
    });

    expect(art.writesWhole?.("ic-star")).toBe(true);
    expect(art.writesWhole?.("ic-moon")).toBe(false);
    expect(presetSource(kit()).writesWhole?.("flex")).toBeFalsy();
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
    ["calc(100%-1rem)", "calc(100% - 1rem)"],
    ["calc(100%+1rem)", "calc(100% + 1rem)"],
    ["calc(100%_-1rem)", "calc(100% - 1rem)"],
    ["calc(100%-_1rem)", "calc(100% - 1rem)"],
    ["CALC(1px-2px)", "CALC(1px - 2px)"],
    ["min(100%-2rem,40rem)", "min(100% - 2rem,40rem)"],
    ["clamp(1rem,2vw+1rem,3rem)", "clamp(1rem,2vw + 1rem,3rem)"],
    ["calc((1px+2px)*3)", "calc((1px + 2px)*3)"],
    ["calc(var(--a-b)-1px)", "calc(var(--a-b) - 1px)"],
    ["calc(1px-var(--gap-x))", "calc(1px - var(--gap-x))"],
    ["calc(100vh-env(safe-area-inset-top))", "calc(100vh - env(safe-area-inset-top))"],
    ["calc(-1px+2px)", "calc(-1px + 2px)"],
    ["calc(1px*-2)", "calc(1px*-2)"],
    ["calc(1px_-_-2px)", "calc(1px - -2px)"],
    ["clamp(1rem,-2px,3rem)", "clamp(1rem,-2px,3rem)"],
    ["calc(1e-3px+1px)", "calc(1e-3px + 1px)"],
    ["calc(2E+1px-1px)", "calc(2E+1px - 1px)"],
    ["var(--a-b)", "var(--a-b)"],
    ["1px-2px", "1px-2px"],
    ["-webkit-calc(1px-2px)", "-webkit-calc(1px - 2px)"],
    ["calc(1px-attr(data-x_px))", "calc(1px - attr(data-x px))"],
    ["url(a-b+c.png)", "url(a-b+c.png)"],
    ["calc('a-b')", "calc('a-b')"],
  ])("writes %s as %s, with a space around + and - in a math function", (text, value) => {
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
  it.each(["flex", "mt-4", "brand", "card"])(
    "refuses to compose %s when the preset writes its own CSS",
    async (name) => {
      const preset = kit({
        classes: ["card"],
        css: () => ".flex,.mt-4,.brand,.card{color:blue}",
        compose: (one) => (one === "brand" ? "&{color:red}" : undefined),
      });

      await expect(
        build(
          { presets: [preset], stylesheets: [stylesheet("app.css", { text: ".btn{@compose " + name + "}" })] },
          { files: [{ path: "page.html", text: '<b class="btn">' }] },
        ),
      ).rejects.toThrow('kit writes "' + name + '" from its own stylesheet and cannot compose it');
    },
  );

  it("writes the classes the files name, where its delivery says", async () => {
    const { css } = await build(
      { presets: [kit()] },
      { files: [{ path: "page.html", text: '<b class="flex md:mt-[13px] grid">' }] },
    );

    expect(css).toContain("@media (width>=48rem) {\n    .md\\:mt-\\[13px\\] {\n      margin-top: 13px;");
    expect(css).toContain(".flex {\n    display: flex;");
  });

  it("composes a class whose rule reads a theme value, with the theme values it reads, on a page that names none", async () => {
    const { css } = await build(
      {
        presets: [kit()],
        stylesheets: [stylesheet("app.css", { text: '@charset "utf-8";@import "kit";.btn{@compose brand}' })],
      },
      { files: [{ path: "page.html", text: '<b class="btn">' }] },
    );

    // After the stylesheet's leading statements, the layer order its import of the preset gives included.
    expect(css).toContain(
      '@charset "utf-8";\n@layer theme,utilities;\n@layer theme {\n  :root {\n    --kit-brand:#0af;',
    );
    expect(css).toContain(".btn {\n    color: var(--kit-brand);");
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

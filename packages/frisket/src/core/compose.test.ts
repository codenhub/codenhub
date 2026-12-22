import path from "node:path";

import { describe, expect, it } from "vitest";

import { cssFile as css, loadStylesheets, rebaseComposed, type Source, stylesheetOf } from "../source.ts";
import { composedNames, expandCompose } from "./compose.ts";
import { presetSource } from "./preset.ts";

// A source that composes `btn` and `primary`, each with a rule in its own layer, as a package's would.
const RULES: Record<string, string> = {
  btn: '@layer utilities{&{padding:1rem}&:disabled,&.disabled{opacity:.5}:where(&:not(.btn,.primary)){color:gray}&[data-x="&"]{content:"&"}}',
  primary: "@layer utilities{@layer families{&{--intent:blue}}}",
};

function kit(rules: Record<string, string> = RULES): Source {
  return {
    name: "fixture-kit",
    delivery: { replaces: ["fixture-kit"] },
    isClass: (word) => word in rules,
    css: () => "",
    compose: (name) => rules[name],
  };
}

const expand = (css: string, sources: readonly Source[] = [kit()]) =>
  expandCompose(css, { file: "src/app.css", sources });
// Class names as CSS escapes them, one escape each.
const ESCAPED = [
  ["an escaped slash", String.raw`w-1\/2`],
  ["an escaped colon", String.raw`md\:p-4`],
  ["an escaped dot", String.raw`p-0\.5`],
  ["a hex escape", String.raw`w-1\2f 2`],
];

describe("expandCompose", () => {
  it("leaves a stylesheet without @compose as it is", async () => {
    const css = '/* @compose in a comment */\n.a { content: "@compose"; }\n';

    await expect(expand(css)).resolves.toBe(css);
  });

  it("writes each composed class's rules, in order, with the rule's class for &", async () => {
    await expect(expand(".btn-save {\n  @compose btn primary;\n}\n")).resolves.toBe(
      '@layer utilities{.btn-save{padding:1rem}.btn-save:disabled,.btn-save.disabled{opacity:.5}:where(.btn-save:not(.btn,.primary)){color:gray}.btn-save[data-x="&"]{content:"&"}}' +
        "@layer utilities{@layer families{.btn-save{--intent:blue}}}\n",
    );
  });

  it("keeps the declarations beside @compose in the project's rule, after the composed ones", async () => {
    await expect(expand("a{}\n.btn-save { color: red; @compose primary; margin: 0 }")).resolves.toBe(
      "a{}\n@layer utilities{@layer families{.btn-save{--intent:blue}}}.btn-save { color: red; margin: 0 }",
    );
  });

  it("reads an escaped class as the selector it is", async () => {
    await expect(expand(String.raw`.btn\:save{@compose primary}`)).resolves.toBe(
      String.raw`@layer utilities{@layer families{.btn\:save{--intent:blue}}}`,
    );
  });

  it.each([
    ...ESCAPED.map(([escape, name]) => [escape, name, name]),
    ["an escape other than its selector's", String.raw`w-1\/2`, String.raw`w-1\2f 2`],
  ])("composes a composed class of the same stylesheet named with %s", async (_, selector, named) => {
    await expect(expand(`.${selector}{@compose primary}\n.half{@compose ${named}}`)).resolves.toBe(
      `@layer utilities{@layer families{.${selector}{--intent:blue}}}\n` +
        "@layer utilities{@layer families{.half{--intent:blue}}}",
    );
  });

  describe.each([
    [String.raw`w-1\/2`, "w-1/2"],
    [String.raw`w-1\2f 2`, "w-1/2"],
    [String.raw`md\:p-4`, "md:p-4"],
    [String.raw`p-0\.5`, "p-0.5"],
    [String.raw`a\\b`, String.raw`a\b`],
  ])("a class named %s", (written, name) => {
    it(`asks a package source for ${name}`, async () => {
      const asked: string[] = [];
      const source: Source = {
        ...kit(),
        isClass: (word) => word === name,
        compose: (word) => {
          asked.push(word);

          return word === name ? "&{width:50%}" : undefined;
        },
      };

      await expect(expand(`.half{@compose ${written}}`, [source])).resolves.toBe(".half{width:50%}");
      expect(asked).toEqual([name]);
    });

    it("composes it from a css(file) source", async () => {
      const kitCss = css("vendor/kit.css", { text: `.${written}{width:50%}` });

      await expect(expand(`.half{@compose ${written}}`, [kitCss])).resolves.toBe(".half{width:50%}");
    });
  });

  it("asks the sources in order and takes the first answer", async () => {
    const first: Source = { ...kit({ primary: "&{--first:1}" }), name: "first" };

    await expect(expand(".x{@compose primary}", [first, kit()])).resolves.toBe(".x{--first:1}");
    await expect(expand(".x{@compose btn}", [kit({}), kit({ btn: "&{a:b}" })])).resolves.toBe(".x{a:b}");
  });

  it("composes a composed class of the same stylesheet, in any order, with its own declarations", async () => {
    await expect(expand(".danger{@compose btn-save;color:red}\n.btn-save{@compose primary;margin:0}")).resolves.toBe(
      "@layer utilities{@layer families{.danger{--intent:blue}}}.danger{margin:0}.danger{color:red}\n" +
        "@layer utilities{@layer families{.btn-save{--intent:blue}}}.btn-save{margin:0}",
    );
  });

  it.each([
    [".x{@compose}", "src/app.css:1: @compose names no class"],
    [".x{@compose nope}", 'src/app.css:1: no preset or stylesheet composes "nope"'],
    [
      "a{}\n\n.a .x{@compose btn}",
      'src/app.css:3: @compose is only allowed in a rule whose selector is one class, not ".a .x"',
    ],
    [
      ".a,.x{@compose btn}",
      'src/app.css:1: @compose is only allowed in a rule whose selector is one class, not ".a,.x"',
    ],
    ["@media print{\n.x{@compose btn}}", "src/app.css:2: @compose is only allowed in a rule at the top level"],
    [".x{&:hover{@compose btn}}", "src/app.css:1: @compose is only allowed in a rule at the top level"],
    ["@compose btn;", "src/app.css:1: @compose is only allowed in a rule at the top level"],
    [".a{@compose b}\n.b{@compose a}", "src/app.css:2: @compose forms a cycle: a, b, a"],
    [".a{@compose a}", "src/app.css:1: @compose forms a cycle: a, a"],
    [
      String.raw`.w-1\/2{@compose half}` + "\n" + String.raw`.half{@compose w-1\2f 2}`,
      "src/app.css:2: @compose forms a cycle: w-1/2, half, w-1/2",
    ],
  ])("fails on %j", async (css, message) => {
    await expect(expand(css)).rejects.toThrow(message);
  });

  it("suggests a class a preset writes after one no source composes", async () => {
    const preset = presetSource({
      name: "kit",
      delivery: { replaces: ["kit"] },
      rules: [
        { name: "flex", css: "display:flex" },
        { root: "mt", write: (value) => (value?.text === "4" ? "margin-top:1rem" : undefined) },
      ],
      suggest: (prefix) => (prefix === "mt-" ? ["mt-4"] : []),
    });

    await expect(expand(".x{@compose mt-44}", [preset])).rejects.toThrow(
      'src/app.css:1: no preset or stylesheet composes "mt-44"; did you mean "mt-4"?',
    );
    await expect(expand(".x{@compose flx}", [preset])).rejects.toThrow(
      'src/app.css:1: no preset or stylesheet composes "flx"; did you mean "flex"?',
    );
  });

  it("names the source that writes a class it does not compose, rather than suggesting the class", async () => {
    const source: Source = {
      name: "kit",
      delivery: { replaces: ["kit"] },
      isClass: (word) => word === "mt-4",
      css: () => "",
      compose: () => undefined,
      suggest: (prefix) => (prefix === "mt-" ? ["mt-4"] : []),
    };

    await expect(expand(".x{@compose mt-4}", [source])).rejects.toThrow(
      'src/app.css:1: no preset or stylesheet composes "mt-4"; kit writes it for a page but does not compose it',
    );
    await expect(expand(String.raw`.x{@compose mt\-4}`, [source])).rejects.toThrow(
      String.raw`src/app.css:1: no preset or stylesheet composes "mt\-4"; kit writes it for a page but does not compose it`,
    );
  });

  it("composes a class from a preset's rules when its compose does not give it", async () => {
    const preset = presetSource({
      name: "kit",
      delivery: { replaces: ["kit"] },
      layers: ["theme", "utilities"],
      theme: { "--kit-brand": "#0af" },
      rules: [
        { name: "flex", css: "display:flex", layer: "utilities" },
        { name: "brand", css: "color:var(--kit-brand)", layer: "utilities" },
      ],
      compose: (name) => (name === "card" ? "&{padding:0}" : undefined),
    });

    await expect(expand(".x{@compose card flex brand}", [preset])).resolves.toBe(
      "@layer theme{:root{--kit-brand:#0af}}.x{padding:0}@layer utilities{.x{display:flex}}@layer utilities{.x{color:var(--kit-brand)}}",
    );
  });

  it("fails naming the preset that writes a class from its own CSS, which it cannot compose", async () => {
    const art = presetSource({
      name: "art",
      delivery: { module: "virtual:art.css", after: "art" },
      variants: { md: "@media (width>=48rem){$s{$b}}" },
      rules: [{ root: "ic", write: (value) => (value?.text === "star" ? "" : undefined) }],
      css: () => "",
    });

    await expect(expand(".x{@compose ic-star}", [art])).rejects.toThrow(
      'src/app.css:1: art writes "ic-star" from its own stylesheet and cannot compose it',
    );
    await expect(expand(".x{@compose md:ic-star}", [art])).rejects.toThrow(
      'src/app.css:1: art writes "ic-star" from its own stylesheet and cannot compose it',
    );
    await expect(expand(".x{@compose ic-moon}", [art])).rejects.toThrow(
      'src/app.css:1: no preset or stylesheet composes "ic-moon"',
    );
  });

  it("fails on a composed class defined twice", async () => {
    await expect(expand(".a{@compose btn}\n.a{@compose primary}")).rejects.toThrow(
      "src/app.css:2: .a is composed twice in this stylesheet",
    );
  });

  it("names the source whose compose fails or returns no CSS", async () => {
    const failing: Source = {
      ...kit(),
      compose: () => {
        throw new Error("boom");
      },
    };
    const wrong = { ...kit(), compose: () => 42 } as unknown as Source;

    await expect(expand(".x{@compose btn}", [failing])).rejects.toThrow("fixture-kit: boom");
    await expect(expand(".x{@compose btn}", [wrong])).rejects.toThrow(
      'fixture-kit: compose("btn") returned number, not CSS',
    );
  });

  it("waits for a source that composes asynchronously", async () => {
    const later: Source = { ...kit(), compose: async (name) => RULES[name] };

    await expect(expand(".x{@compose primary}", [later])).resolves.toBe(
      "@layer utilities{@layer families{.x{--intent:blue}}}",
    );
  });
});

describe("css(file): compose", () => {
  const compose = (text: string, name: string) => css("vendor/kit.css", { text }).compose!(name);

  it.each([
    [".btn{padding:1rem}.link{color:blue}", "&{padding:1rem}"],
    [".btn:hover{color:red}", "&:hover{color:red}"],
    [".btn-check:checked + .btn{color:red}", ".btn-check:checked + &{color:red}"],
    [".btn .icon{margin:0}", "& .icon{margin:0}"],
    [".form:has(.btn){gap:0}", ".form:has(&){gap:0}"],
    [".btn, .link{color:red}", "&{color:red}"],
    [".link, .btn:focus{color:red}", "&:focus{color:red}"],
    [":is(.btn, .link) span{color:red}", ":is(&) span{color:red}"],
    [":where(.link,.btn) span{color:red}", ":where(&) span{color:red}"],
    [".btn:not(.btn:disabled){color:red}", "&:not(&:disabled){color:red}"],
    [".btn:not(:is(.btn, .link)){color:red}", "&:not(:is(&, .link)){color:red}"],
    [".btn-outline.btn{color:red}", ".btn-outline&{color:red}"],
    [".btn + .btn{margin:0}", "& + &{margin:0}"],
    [":is(.btn, #nav a){color:red}", ":is(&){color:red}"],
    [String.raw`.md\:btn{color:red}.btn{color:blue}`, "&{color:blue}"],
    ['.btn[data-x=".btn"]::after{content:".btn"}', '&[data-x=".btn"]::after{content:".btn"}'],
    [".list:nth-child(2n of .btn){color:red}", ".list:nth-child(2n of &){color:red}"],
  ])("copies %j with & for the class", (text, rules) => {
    expect(compose(text, "btn")).toBe(rules);
  });

  it("matches an escaped class by its name", () => {
    expect(compose(String.raw`.md\:p-4{padding:1rem}.md\3a p-4:hover{color:red}`, "md:p-4")).toBe(
      "&{padding:1rem}&:hover{color:red}",
    );
  });

  it("matches a class by its name, whatever escape its selector writes", () => {
    expect(compose(String.raw`.w-1\/2{width:50%}`, "w-1/2")).toBe("&{width:50%}");
    expect(compose(String.raw`.a\\b{color:red}`, String.raw`a\b`)).toBe("&{color:red}");
  });

  it.each([
    [".card:not(.btn){padding:1rem}"],
    [".card .link{color:red}"],
    [".btn-primary{color:red}"],
    [".card{&.btn{color:red}}"],
    ["@keyframes btn{from{opacity:0}}"],
    [".btn{@compose card}.card{color:red}"],
  ])("gives undefined for %j, which names the class nowhere it composes", (text) => {
    expect(compose(text, "btn")).toBeUndefined();
  });

  it("gives every rule that names the class, in the file's order, inside the same at-rules", () => {
    const text =
      "@layer base{.btn{padding:0}.card{margin:0}}" +
      "@media (min-width:40em){@supports (display:grid){.btn{display:grid}}.card{gap:0}}" +
      "@container side (width>1px){.btn{color:red}}" +
      "@layer{.btn{color:blue}}" +
      "@keyframes spin{to{rotate:1turn}}";

    expect(compose(text, "btn")).toBe(
      "@layer base{&{padding:0}}" +
        "@media (min-width:40em){@supports (display:grid){&{display:grid}}}" +
        "@container side (width>1px){&{color:red}}" +
        "@layer{&{color:blue}}",
    );
  });

  it("brings a nested rule along with its parent, its own & untouched", () => {
    expect(compose(".btn{color:red;&:hover{color:blue}.icon &{margin:0}}", "btn")).toBe(
      ".btn{color:red;&:hover{color:blue}.icon &{margin:0}}".replace(".btn", "&"),
    );
  });

  it("counts a class in an @scope root for each rule inside, and one in its limit as inside :not()", () => {
    expect(compose("@scope (.btn, .link) to (.btn .menu){.icon, a{color:red}}", "btn")).toBe(
      "@scope (&) to (& .menu){.icon, a{color:red}}",
    );
    expect(compose("@scope (.card) to (.btn){.icon{color:red}}", "btn")).toBeUndefined();
    expect(compose("@scope (.card) to (.btn){.btn .icon{color:red}.x{color:blue}}", "btn")).toBe(
      "@scope (.card) to (&){& .icon{color:red}}",
    );
  });

  it("writes a & of the file's own, the scoping root, as :scope", () => {
    expect(compose("@scope (.card){& > .btn{color:red}}", "btn")).toBe("@scope (.card){:scope > &{color:red}}");
    expect(compose("@scope (.card){@scope (& > .btn){.icon{color:red}}}", "btn")).toBe(
      "@scope (.card){@scope (:scope > &){.icon{color:red}}}",
    );
  });

  it("reads an @scope limit after a comment as a limit", () => {
    expect(compose("@scope (.card) to /* limit */ (.btn){.icon{color:red}}", "btn")).toBeUndefined();
  });

  it("reads the whole file, though a build would trim it", async () => {
    const source = css("vendor/kit.css", { text: ".btn{padding:1rem}.link{color:blue}" });

    expect(source.css(new Set(["link"]))).toBe(".link{color:blue}");
    expect(source.compose!("btn")).toBe("&{padding:1rem}");
  });

  it("composes through expandCompose with the composing class for &", async () => {
    const kitCss = css("vendor/kit.css", {
      text: "@layer components{.btn{padding:1rem;&:hover{color:blue}}.btn:not(.btn:disabled):hover{color:red}}@scope (.btn){.icon{margin:0}}",
    });

    await expect(expandCompose(".btn-save{@compose btn}", { file: "src/app.css", sources: [kitCss] })).resolves.toBe(
      "@layer components{.btn-save{padding:1rem;&:hover{color:blue}}.btn-save:not(.btn-save:disabled):hover{color:red}}" +
        "@scope (.btn-save){.icon{margin:0}}",
    );
  });

  it("composes a class of the stylesheet that composes, when it is a source", async () => {
    const app = css("src/app.css", { text: ".card{color:red}.btn-save{@compose card;margin:0}" });

    await loadStylesheets([app]);

    expect(app.css(new Set(["btn-save"]))).toBe(".btn-save{color:red}.btn-save{margin:0}");
  });

  it.each([
    ["after", (app: Source, vendor: Source) => [vendor, app]],
    ["before", (app: Source, vendor: Source) => [app, vendor]],
  ])("composes a class of the stylesheet that composes once, after a source listed %s it gives", async (_, order) => {
    const vendor = css("vendor/kit.css", { text: ".btn{padding:1rem}" });
    const app = css("src/app.css", { text: ".btn{color:red}.btn-save{@compose btn}" });

    await loadStylesheets(order(app, vendor));

    expect(app.css(new Set(["btn-save"]))).toBe(".btn-save{padding:1rem}.btn-save{color:red}");
  });

  it.each(ESCAPED)("composes a composed class of the stylesheet named with %s", async (_, name) => {
    const vendor = css("vendor/kit.css", { text: ".p-4{padding:1rem}" });
    const app = css("src/app.css", { text: `.${name}{@compose p-4}.half{@compose ${name}}` });

    await loadStylesheets([vendor, app]);

    expect(app.css(new Set(["half"]))).toBe(".half{padding:1rem}");
  });

  it("rewrites the relative paths of the rules a css(file) source gives to read from the expanded stylesheet", async () => {
    const kitCss = css("vendor/kit/kit.css", {
      text: '.btn{background:url(./bg.png),url("data:image/png;base64,AA"),url(/root.png),url(https://x.test/a.png)}',
    });

    await expect(
      expandCompose(".btn-save{@compose btn}", {
        file: "src/app.css",
        sources: [kitCss],
        rebase: rebaseComposed(path.resolve("src/app.css"), path),
      }),
    ).resolves.toBe(
      '.btn-save{background:url(../vendor/kit/bg.png),url("data:image/png;base64,AA"),url(/root.png),url(https://x.test/a.png)}',
    );
  });
});

describe("a composed class under a variant", () => {
  const VARIANTS = {
    md: "@media (width >= 48rem){$s{$b}}",
    lg: "@media (width >= 64rem){$s{$b}}",
    hover: "$s:hover{$b}",
  };
  const withVariants = (variants: Record<string, string> = VARIANTS, name = "fixture-kit"): Source => ({
    ...kit(),
    name,
    variants,
  });
  const under = (css: string, found: readonly string[], sources: readonly Source[] = [withVariants()]) =>
    expandCompose(css, { file: "src/app.css", sources, under: (candidate) => found.includes(candidate) });

  it("writes the found form after every rule of the stylesheet, in the layer its rule was in", async () => {
    await expect(under(".btn-save{@compose primary}\na{}", ["md:btn-save"])).resolves.toBe(
      "@layer utilities{@layer families{.btn-save{--intent:blue}}}\na{}" +
        String.raw`@layer utilities{@layer families{@media (width >= 48rem){.md\:btn-save{--intent:blue}}}}`,
    );
  });

  it("brings the declarations beside @compose along", async () => {
    await expect(under(".btn-save{@compose primary;margin:0}", ["hover:btn-save"])).resolves.toBe(
      "@layer utilities{@layer families{.btn-save{--intent:blue}}}.btn-save{margin:0}" +
        String.raw`@layer utilities{@layer families{.hover\:btn-save:hover{--intent:blue}}}.hover\:btn-save:hover{margin:0}`,
    );
  });

  it.each([
    [String.raw`w-1\/2`, "w-1/2", String.raw`w-1\/2`],
    [String.raw`md\:p-4`, "md:p-4", String.raw`md\:p-4`],
    [String.raw`p-0\.5`, "p-0.5", String.raw`p-0\.5`],
    [String.raw`w-1\2f 2`, "w-1/2", String.raw`w-1\/2`],
  ])("writes the found forms of a class named %s and of a class that composes it", async (name, plain, escaped) => {
    await expect(
      under(`.${name}{@compose primary}\n.half{@compose ${name}}`, [`md:${plain}`, "md:half"]),
    ).resolves.toBe(
      `@layer utilities{@layer families{.${name}{--intent:blue}}}\n` +
        "@layer utilities{@layer families{.half{--intent:blue}}}" +
        `@layer utilities{@layer families{@media (width >= 48rem){.md\\:${escaped}{--intent:blue}}}}` +
        String.raw`@layer utilities{@layer families{@media (width >= 48rem){.md\:half{--intent:blue}}}}`,
    );
  });

  it("writes only the found forms, in the order of the variants", async () => {
    const css = await under(".a{@compose primary}.b{@compose primary}", ["lg:a", "md:b", "md:a"]);
    const forms = [...css.matchAll(/\.(\w+)\\:(\w)\{/g)].map(([, variant, name]) => `${variant}:${name}`);

    expect(forms).toEqual(["md:a", "md:b", "lg:a"]);
    expect(css).not.toContain("hover");
  });

  it("writes nothing under a variant when no source gives one, or none is found", async () => {
    await expect(under(".a{@compose primary}", ["md:a"], [kit()])).resolves.toBe(
      "@layer utilities{@layer families{.a{--intent:blue}}}",
    );
    await expect(under(".a{@compose primary}", [])).resolves.toBe(
      "@layer utilities{@layer families{.a{--intent:blue}}}",
    );
  });

  it("writes a class whose name is not ASCII under a variant", async () => {
    await expect(under(".café{@compose primary}", ["md:café"])).resolves.toContain(
      String.raw`@media (width >= 48rem){.md\:café{--intent:blue}}`,
    );
  });

  it("writes a class under a variant named __proto__", async () => {
    const css = await under(
      ".a{@compose primary}",
      ["__proto__:a"],
      [withVariants({ ["__proto__"]: "@media print{$s{$b}}" })],
    );

    expect(css).toContain(String.raw`@media print{.__proto__\:a{--intent:blue}}`);
  });

  it("fails on a form whose rules cannot be written under a variant only where it is used, naming the line", async () => {
    const spinning = { ...withVariants(), compose: () => "&{rotate:0}@keyframes spin{to{rotate:1turn}}" };
    const refused: string[] = [];

    await expect(under("a{}\n.a{@compose spin}", ["md:a"], [spinning])).rejects.toThrow(/^src\/app\.css:2: /);
    await expect(under("a{}\n.a{@compose spin}", [], [spinning])).resolves.not.toContain("md");
    await expect(
      expandCompose(".a{@compose spin}", {
        file: "src/app.css",
        sources: [spinning],
        under: () => true,
        refuse: (candidate) => refused.push(candidate),
      }),
    ).resolves.not.toContain("md");
    expect(refused).toEqual(["md:a", "lg:a", "hover:a"]);
  });

  it("fails on a variant two sources give different CSS only where it is used, naming both", async () => {
    const sources = [withVariants(), withVariants({ md: "@media (width >= 40rem){$s{$b}}" }, "other-kit")];

    await expect(under(".a{@compose primary}", ["md:a"], sources)).rejects.toThrow(
      'src/app.css:1: md:a cannot be written: fixture-kit and other-kit give the variant "md" different CSS.',
    );
    await expect(under(".a{@compose primary}", ["lg:a"], sources)).resolves.toContain(String.raw`.lg\:a`);
    await expect(
      under(".a{@compose primary}", ["md:a"], [withVariants(), withVariants(VARIANTS, "same")]),
    ).resolves.toContain(String.raw`.md\:a`);
  });

  it("keeps the forms of a css(file) stylesheet a page names, and leaves them out of its size", async () => {
    const app = css("src/app.css", { text: ".btn-save{@compose primary}" });

    await loadStylesheets([withVariants(), app]);

    expect(app.isClass("md:btn-save")).toBe(true);
    expect(app.isClass("sm:btn-save")).toBe(false);
    const md = app.css(new Set(["md:btn-save"]));

    expect(md).toContain(String.raw`@media (width >= 48rem){.md\:btn-save{--intent:blue}}`);
    expect(md).not.toContain(".btn-save{");
    expect(md).not.toContain("64rem");
    expect(app.css(new Set(["btn-save"]))).not.toContain("@media");
    expect(stylesheetOf(app)!.untrimmed()).toBe("@layer utilities{@layer families{.btn-save{--intent:blue}}}");
  });

  it("writes a css(file) form whose rules cannot be written under a variant only once a page names it", async () => {
    const spinning = { ...withVariants(), compose: () => "&{rotate:0}@keyframes spin{to{rotate:1turn}}" };
    const app = css("src/app.css", { text: "a{}\n.btn-save{@compose spin}" });

    await loadStylesheets([spinning, app]);

    expect(app.isClass("md:btn-save")).toBe(true);
    expect(app.css(new Set(["btn-save"]))).toContain("@keyframes spin");
    expect(() => app.css(new Set(["md:btn-save"]))).toThrow(/^src\/app\.css:2: /);
  });

  it("claims a css(file) form under a variant two sources disagree on, and fails once a page names it", async () => {
    const app = css("src/app.css", { text: ".btn-save{@compose primary}" });

    await loadStylesheets([withVariants(), withVariants({ md: "x" }, "other-kit"), app]);

    expect(app.isClass("md:btn-save")).toBe(true);
    expect(app.css(new Set(["lg:btn-save"]))).toContain(String.raw`.lg\:btn-save`);
    expect(() => app.css(new Set(["md:btn-save"]))).toThrow(
      'md:btn-save cannot be written: fixture-kit and other-kit give the variant "md" different CSS.',
    );
  });
});

describe("a variant inside @compose", () => {
  const VARIANTS = { md: "@media (width >= 48rem){$s{$b}}", hover: "@media (hover:hover){$s:hover{$b}}" };
  const withVariants = (variants: Record<string, string> = VARIANTS, name = "fixture-kit"): Source => ({
    ...kit(),
    name,
    variants,
  });
  const expandWith = (css: string, sources: readonly Source[] = [withVariants()]) =>
    expandCompose(css, { file: "src/app.css", sources });

  it("writes the class's rules as the variant wraps them, in the layer each was in", async () => {
    await expect(expandWith(".x{@compose md:primary}")).resolves.toBe(
      "@layer utilities{@layer families{@media (width >= 48rem){.x{--intent:blue}}}}",
    );
  });

  it("adds what the variant adds to the selector after the composed class", async () => {
    await expect(expandWith(".x{@compose hover:btn}")).resolves.toBe(
      "@layer utilities{@media (hover:hover){.x:hover{padding:1rem}}" +
        "@media (hover:hover){.x:disabled:hover,.x.disabled:hover{opacity:.5}}" +
        "@media (hover:hover){:where(.x:not(.btn,.primary)):hover{color:gray}}" +
        '@media (hover:hover){.x[data-x="&"]:hover{content:"&"}}}',
    );
  });

  it.each(ESCAPED)("writes a composed class of the same stylesheet named with %s", async (_, name) => {
    await expect(expandWith(`.${name}{@compose primary}\n.x{@compose md:${name}}`)).resolves.toBe(
      `@layer utilities{@layer families{.${name}{--intent:blue}}}\n` +
        "@layer utilities{@layer families{@media (width >= 48rem){.x{--intent:blue}}}}",
    );
  });

  it("writes the classes in the order @compose names them, with and without a variant", async () => {
    await expect(expandWith(".x{@compose md:primary primary}")).resolves.toBe(
      "@layer utilities{@layer families{@media (width >= 48rem){.x{--intent:blue}}}}" +
        "@layer utilities{@layer families{.x{--intent:blue}}}",
    );
  });

  it("wraps a composed class of the same stylesheet, its own declarations included", async () => {
    await expect(expandWith(".a{@compose primary;margin:0}\n.b{@compose md:a}")).resolves.toBe(
      "@layer utilities{@layer families{.a{--intent:blue}}}.a{margin:0}\n" +
        "@layer utilities{@layer families{@media (width >= 48rem){.b{--intent:blue}}}}@media (width >= 48rem){.b{margin:0}}",
    );
  });

  it("stacks two variants through a class composed under the inner one", async () => {
    await expect(expandWith(".h{@compose hover:primary}\n.x{@compose md:h}")).resolves.toContain(
      "@layer utilities{@layer families{@media (hover:hover){@media (width >= 48rem){.x:hover{--intent:blue}}}}}",
    );
  });

  it("writes a class under stacked variants, the first outermost, each around what the one before it wrote", async () => {
    await expect(expandWith(".x{@compose md:hover:primary}")).resolves.toBe(
      "@layer utilities{@layer families{@media (width >= 48rem){@media (hover:hover){.x:hover{--intent:blue}}}}}",
    );
    await expect(expandWith(".x{@compose hover:md:primary}")).resolves.toBe(
      "@layer utilities{@layer families{@media (hover:hover){@media (width >= 48rem){.x:hover{--intent:blue}}}}}",
    );
  });

  it("writes a stacked variant of a preset's class as the preset writes it for a page", async () => {
    const preset = presetSource({
      name: "kit",
      delivery: { replaces: ["kit"] },
      variants: { md: "@media (width>=48rem){$s{$b}}", hover: "$s:hover{$b}" },
      rules: [{ name: "flex", css: "display:flex" }],
    });

    await expect(expandWith(".x{@compose md:hover:flex}", [preset])).resolves.toBe(
      "@media (width>=48rem){.x:hover{display:flex}}",
    );
    expect(await preset.css(new Set(["md:hover:flex"]))).toBe(
      String.raw`@media (width>=48rem){.md\:hover\:flex:hover{display:flex}}`,
    );
  });

  it("writes the theme values a composed class reads once, after the stylesheet's leading statements", async () => {
    const preset = presetSource({
      name: "kit",
      delivery: { replaces: ["kit"] },
      layers: ["theme", "utilities"],
      variants: { md: "@media (width>=48rem){$s{$b}}" },
      theme: { "--kit-brand": "#0af", "--kit-ink": "#111", "--kit-gap": "1rem" },
      rules: [
        { name: "brand", css: "color:var(--kit-brand)", layer: "utilities" },
        { name: "ink", css: "color:var(--kit-ink)", layer: "utilities" },
        { name: "flex", css: "display:flex", layer: "utilities" },
      ],
    });

    await expect(
      expandWith('@charset "utf-8";\n@import "a.css";\n.x{@compose md:brand flex}\n.y{@compose brand ink}', [preset]),
    ).resolves.toBe(
      '@charset "utf-8";\n@import "a.css";@layer theme{:root{--kit-brand:#0af;--kit-ink:#111}}\n' +
        "@layer utilities{@media (width>=48rem){.x{color:var(--kit-brand)}}}@layer utilities{.x{display:flex}}\n" +
        "@layer utilities{.y{color:var(--kit-brand)}}@layer utilities{.y{color:var(--kit-ink)}}",
    );
    await expect(expandWith(".x{@compose flex}", [preset])).resolves.toBe("@layer utilities{.x{display:flex}}");
  });

  it("fails on a class under more variants than a class takes", async () => {
    const variants = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`v${index}`, "$s{$b}"]));

    await expect(
      expandWith(".x{@compose v0:v1:v2:v3:v4:v5:v6:v7:primary}", [withVariants(variants)]),
    ).resolves.toContain(".x{--intent:blue}");
    await expect(
      expandWith(".x{@compose v0:v1:v2:v3:v4:v5:v6:v7:v8:primary}", [withVariants(variants)]),
    ).rejects.toThrow('src/app.css:1: "v0:v1:v2:v3:v4:v5:v6:v7:v8:primary" stacks more than 8 variants');
  });

  it("reads an escaped colon as part of the class, not the end of a variant", async () => {
    const tailwind = css("vendor/tailwind.css", { text: String.raw`@media (width >= 48rem){.md\:p-4{padding:1rem}}` });

    await expect(expandWith(String.raw`.x{@compose md\:p-4}`, [tailwind])).resolves.toBe(
      "@media (width >= 48rem){.x{padding:1rem}}",
    );
    await expect(expandWith(String.raw`.x{@compose md:md\:p-4}`, [tailwind, withVariants()])).resolves.toBe(
      "@media (width >= 48rem){@media (width >= 48rem){.x{padding:1rem}}}",
    );
  });

  it("reaches a cycle through a variant", async () => {
    await expect(expandWith(".a{@compose md:a}")).rejects.toThrow("src/app.css:1: @compose forms a cycle: a, a");
  });

  it.each([
    ["a{}\n.x{@compose sm:primary}", 'src/app.css:2: no preset gives the variant "sm" in "sm:primary"'],
    [".x{@compose hover:hover:primary}", 'src/app.css:1: "hover:hover:primary" names the variant "hover" twice'],
    [".x{@compose md:sm:primary}", 'src/app.css:1: no preset gives the variant "sm" in "md:sm:primary"'],
    [".x{@compose md:nope}", 'src/app.css:1: no preset or stylesheet composes "nope"'],
  ])("fails on %j", async (css, message) => {
    await expect(expandWith(css)).rejects.toThrow(message);
  });

  it("fails on a variant no source gives when no source gives any", async () => {
    await expect(expandWith(".x{@compose md:primary}", [kit()])).rejects.toThrow(
      'src/app.css:1: no preset gives the variant "md" in "md:primary"',
    );
  });

  it("fails on a variant two sources give different CSS only where it is used, naming both", async () => {
    const sources = [withVariants(), withVariants({ md: "@media (width >= 40rem){$s{$b}}" }, "other-kit")];

    await expect(expandWith(".x{@compose md:primary}", sources)).rejects.toThrow(
      'src/app.css:1: md:primary cannot be written: fixture-kit and other-kit give the variant "md" different CSS.',
    );
    await expect(expandWith(".x{@compose hover:primary}", sources)).resolves.toContain(".x:hover");
  });

  it("fails on a rule the variant cannot wrap, naming the line and the class", async () => {
    const spinning = { ...withVariants(), compose: () => "&{rotate:0}@keyframes spin{to{rotate:1turn}}" };
    const scoped = { ...withVariants(), compose: () => "@scope (&){.icon{margin:0}}" };

    await expect(expandWith("a{}\n.x{@compose md:spin}", [spinning])).rejects.toThrow(
      "src/app.css:2: md:spin cannot be written from @keyframes spin, which holds no rules.",
    );
    await expect(expandWith(".x{@compose md:btn}", [scoped])).rejects.toThrow(
      "src/app.css:1: md:btn cannot be written from the selector .icon, which does not name .btn.",
    );
    await expect(expandWith(String.raw`.x{@compose md:w-1\/2}`, [scoped])).rejects.toThrow(
      String.raw`src/app.css:1: md:w-1\/2 cannot be written from the selector .icon, which does not name .w-1\/2.`,
    );
  });

  it("fails on such a rule even where a form a page names would only be refused", async () => {
    const spinning = { ...withVariants(), compose: () => "&{rotate:0}@keyframes spin{to{rotate:1turn}}" };

    await expect(
      expandCompose(".x{@compose md:spin}", { file: "src/app.css", sources: [spinning], refuse: () => {} }),
    ).rejects.toThrow("src/app.css:1: md:spin cannot be written from @keyframes spin");
  });

  it("writes a composed class that takes a variant under another a page names", async () => {
    const css = await expandCompose(".x{@compose hover:primary}", {
      file: "src/app.css",
      sources: [withVariants()],
      under: (candidate) => candidate === "md:x",
    });

    expect(css).toContain(
      String.raw`@layer utilities{@layer families{@media (hover:hover){@media (width >= 48rem){.md\:x:hover{--intent:blue}}}}}`,
    );
  });

  it("composes a plain stylesheet's class under a variant", async () => {
    const kitCss = css("vendor/kit.css", { text: ".btn{padding:1rem}.btn:focus{outline:0}" });

    await expect(
      expandCompose(".btn-save{@compose md:btn}", { file: "src/app.css", sources: [kitCss, withVariants()] }),
    ).resolves.toBe(
      "@media (width >= 48rem){.btn-save{padding:1rem}}@media (width >= 48rem){.btn-save:focus{outline:0}}",
    );
  });
});

describe("the stylesheet's own classes", () => {
  const own = (css: string, asWritten: string, sources: readonly Source[] = [kit()]) =>
    expandCompose(css, { file: "src/app.css", sources, asWritten });

  it("composes a class of the stylesheet as written that no source composes", async () => {
    const css = ".card{color:red}\n.x{@compose card}";

    await expect(own(css, css)).resolves.toBe(".card{color:red}\n.x{color:red}");
  });

  it("gives a class a source composes the source's rules, then the stylesheet's own", async () => {
    const css = ".primary{color:red}\n.x{@compose primary}";

    await expect(own(css, css)).resolves.toBe(
      ".primary{color:red}\n@layer utilities{@layer families{.x{--intent:blue}}}.x{color:red}",
    );
  });

  it.each(ESCAPED)("composes a class named with %s as the stylesheet composes it, not as written", async (_, name) => {
    const css = `.card{color:red}\n.${name}{@compose card}\n.half{@compose card ${name}}`;

    await expect(own(css, css)).resolves.toBe(`.card{color:red}\n.${name}{color:red}\n.half{color:red}`);
  });

  it("takes the source's part from the first source that composes the class", async () => {
    const css = ".btn{color:red}\n.x{@compose btn}";

    await expect(own(css, css, [kit({ btn: "&{--first:1}" }), kit({ btn: "&{--second:1}" })])).resolves.toBe(
      ".btn{color:red}\n.x{--first:1}.x{color:red}",
    );
  });

  it("wraps both parts under a variant inside @compose", async () => {
    const css = ".btn{border-radius:0}.x{@compose md:btn}";
    const variants = { md: "@media (width >= 48rem){$s{$b}}" };

    await expect(own(css, css, [{ ...kit({ btn: "&{padding:1rem}" }), variants }])).resolves.toBe(
      ".btn{border-radius:0}@media (width >= 48rem){.x{padding:1rem}}@media (width >= 48rem){.x{border-radius:0}}",
    );
  });

  it("writes both parts in a composed class's form under a variant", async () => {
    const css = ".btn{border-radius:0}.x{@compose btn}";
    const variants = { md: "@media (width >= 48rem){$s{$b}}" };

    await expect(
      expandCompose(css, {
        file: "src/app.css",
        sources: [{ ...kit({ btn: "&{padding:1rem}" }), variants }],
        asWritten: css,
        under: (candidate) => candidate === "md:x",
      }),
    ).resolves.toBe(
      ".btn{border-radius:0}.x{padding:1rem}.x{border-radius:0}" +
        String.raw`@media (width >= 48rem){.md\:x{padding:1rem}}@media (width >= 48rem){.md\:x{border-radius:0}}`,
    );
  });

  it("reads them from the stylesheet as written, not from the text it expands", async () => {
    await expect(own(".card{color:blue}\n.x{@compose card}", ".x{@compose card}")).rejects.toThrow(
      'src/app.css:2: no preset or stylesheet composes "card"',
    );
  });

  it("writes one under a variant", async () => {
    const css = ".card{padding:1rem}.x{@compose md:card}";

    await expect(own(css, css, [{ ...kit(), variants: { md: "@media (width >= 48rem){$s{$b}}" } }])).resolves.toBe(
      ".card{padding:1rem}@media (width >= 48rem){.x{padding:1rem}}",
    );
  });

  describe("a class that composes, composed in turn", () => {
    const last = async (css: string, sources?: readonly Source[]) => (await own(css, css, sources)).split("\n").at(-1);

    it("brings every rule the class has, as an element with it gets them", async () => {
      const css =
        ".card{padding:1rem}\n.card:hover{outline:1px solid}\n" +
        ".btn-primary{@compose card;color:blue}\n.btn-primary:hover{color:navy}\n" +
        ".btn-save{@compose btn-primary}";

      await expect(own(css, css)).resolves.toBe(
        ".card{padding:1rem}\n.card:hover{outline:1px solid}\n" +
          ".btn-primary{padding:1rem}.btn-primary:hover{outline:1px solid}.btn-primary{color:blue}\n" +
          ".btn-primary:hover{color:navy}\n" +
          ".btn-save{padding:1rem}.btn-save:hover{outline:1px solid}.btn-save{color:blue}.btn-save:hover{color:navy}",
      );
    });

    it("expands its @compose where its rule stands among its other rules", async () => {
      const css =
        ".card{color:blue}\n.btn-primary{color:red}\n.btn-primary{@compose card}\n" +
        ".btn-primary:hover{color:navy}\n.btn-save{@compose btn-primary}";

      await expect(last(css)).resolves.toBe(".btn-save{color:red}.btn-save{color:blue}.btn-save:hover{color:navy}");
    });

    it("brings them through a chain three deep", async () => {
      const css =
        ".a{padding:1rem}\n.a:hover{color:red}\n.b{@compose a;margin:0}\n.b:focus{outline:0}\n" +
        ".c{@compose b}\n.c.active{color:blue}\n.d{@compose c}";

      await expect(last(css)).resolves.toBe(
        ".d{padding:1rem}.d:hover{color:red}.d{margin:0}.d:focus{outline:0}.d.active{color:blue}",
      );
    });

    it("brings a rule inside @media in its at-rule", async () => {
      const css =
        ".card{padding:1rem}\n.btn-primary{@compose card}\n" +
        "@media (width >= 48rem){.btn-primary{padding:2rem}}\n.btn-save{@compose btn-primary}";

      // An at-rule comes back as written, the line break before it included.
      await expect(own(css, css)).resolves.toBe(
        ".card{padding:1rem}\n.btn-primary{padding:1rem}\n@media (width >= 48rem){.btn-primary{padding:2rem}}\n" +
          ".btn-save{padding:1rem}\n@media (width >= 48rem){.btn-save{padding:2rem}}",
      );
    });

    it("wraps every rule it brings under a variant, inside @compose and in a form", async () => {
      const rules = ".card{padding:1rem}\n.btn-primary{@compose card;color:blue}\n.btn-primary:hover{color:navy}\n";
      const sources = [{ ...kit(), variants: { md: "@media (width >= 48rem){$s{$b}}" } }];
      const md = (rule: string) => `@media (width >= 48rem){${rule}}`;

      await expect(last(`${rules}.x{@compose md:btn-primary}`, sources)).resolves.toBe(
        md(".x{padding:1rem}") + md(".x{color:blue}") + md(".x:hover{color:navy}"),
      );

      const css = `${rules}.btn-save{@compose btn-primary}`;

      await expect(
        expandCompose(css, { file: "src/app.css", sources, asWritten: css, under: (form) => form === "md:btn-save" }),
      ).resolves.toContain(
        md(String.raw`.md\:btn-save{padding:1rem}`) +
          md(String.raw`.md\:btn-save{color:blue}`) +
          md(String.raw`.md\:btn-save:hover{color:navy}`),
      );
    });

    it("wraps every rule a composing class has in its own form, as @compose md: gives them", async () => {
      const css = ".card{padding:1rem}\n.btn-primary{@compose card;color:blue}\n.btn-primary:hover{color:navy}";
      const sources = [{ ...kit(), variants: { md: "@media (width >= 48rem){$s{$b}}" } }];
      const md = (rule: string) => `@media (width >= 48rem){${rule}}`;

      await expect(
        expandCompose(css, {
          file: "src/app.css",
          sources,
          asWritten: css,
          under: (form) => form === "md:btn-primary",
        }),
      ).resolves.toContain(
        md(String.raw`.md\:btn-primary{padding:1rem}`) +
          md(String.raw`.md\:btn-primary{color:blue}`) +
          md(String.raw`.md\:btn-primary:hover{color:navy}`),
      );
    });

    it("brings a class it composes from a source and the stylesheet, the source's rules first", async () => {
      const css =
        ".btn{border-radius:0}\n.btn-primary{@compose btn;color:blue}\n.btn-primary:hover{color:navy}\n" +
        ".btn-save{@compose btn-primary}";

      await expect(last(css, [kit({ btn: "&{padding:1rem}" })])).resolves.toBe(
        ".btn-save{padding:1rem}.btn-save{border-radius:0}.btn-save{color:blue}.btn-save:hover{color:navy}",
      );
    });

    it.each([
      [".a{@compose b}\n.a:hover{color:red}\n.b{@compose a}", "src/app.css:3: @compose forms a cycle: a, b, a"],
      [".a{@compose a}\n.a:hover{color:red}", "src/app.css:1: @compose forms a cycle: a, a"],
    ])("fails on a cycle, %j", async (css, message) => {
      await expect(own(css, css)).rejects.toThrow(message);
    });
  });
});

describe("classes of one stylesheet together", () => {
  const BULMA = ".button{padding:1rem}.button.is-primary{background:blue}.is-primary .icon{color:white}";
  const together = (rule: string, sources: readonly Source[] = [css("vendor/bulma.css", { text: BULMA })]) =>
    expandCompose(rule, { file: "src/app.css", sources });

  it("writes a selector that needs two of them once, with & for each, with the last it names", async () => {
    await expect(together(".btn-save{@compose button is-primary}")).resolves.toBe(
      ".btn-save{padding:1rem}.btn-save.btn-save{background:blue}.btn-save .icon{color:white}",
    );
    await expect(together(".btn-save{@compose is-primary button}")).resolves.toBe(
      ".btn-save .icon{color:white}.btn-save{padding:1rem}.btn-save.btn-save{background:blue}",
    );
  });

  it("writes each of them as & inside :not() too", async () => {
    const bulma = css("vendor/bulma.css", { text: ".button:not(.is-primary){border:0}.is-primary{color:red}" });

    await expect(together(".btn-save{@compose button is-primary}", [bulma])).resolves.toBe(
      ".btn-save:not(.btn-save){border:0}.btn-save{color:red}",
    );
  });

  it("judges a selector list selector by selector", async () => {
    const bulma = css("vendor/bulma.css", { text: ".button, .is-primary{margin:0}" });

    await expect(together(".btn-save{@compose button is-primary}", [bulma])).resolves.toBe(".btn-save{margin:0}");
  });

  it("brings a rule inside an @scope root that names one of them with the last its selector names", async () => {
    const bulma = css("vendor/bulma.css", { text: "@scope (.button){.is-primary .icon{color:white}.icon{margin:0}}" });

    await expect(together(".btn-save{@compose button is-primary}", [bulma])).resolves.toBe(
      "@scope (.btn-save){.icon{margin:0}}@scope (.btn-save){.btn-save .icon{color:white}}",
    );
  });

  it("leaves out a class another source answers", async () => {
    const bulma = css("vendor/bulma.css", { text: ".button{padding:0}.button.primary{color:red}" });

    await expect(together(".btn-save{@compose button primary}", [kit(), bulma])).resolves.toBe(
      ".btn-save{padding:0}.btn-save.primary{color:red}@layer utilities{@layer families{.btn-save{--intent:blue}}}",
    );
  });

  it("leaves out a class under a variant", async () => {
    const variants: Source = { ...kit({}), variants: { md: "@media (width >= 48rem){$s{$b}}" } };

    await expect(
      together(".btn-save{@compose button md:is-primary}", [css("vendor/bulma.css", { text: BULMA }), variants]),
    ).resolves.toBe(
      ".btn-save{padding:1rem}.btn-save.is-primary{background:blue}" +
        "@media (width >= 48rem){.button.btn-save{background:blue}}@media (width >= 48rem){.btn-save .icon{color:white}}",
    );
  });

  it("composes them together in a class of its own, which a variant then wraps", async () => {
    const variants: Source = { ...kit({}), variants: { md: "@media (width >= 48rem){$s{$b}}" } };

    await expect(
      together(".primary-button{@compose button is-primary}\n.x{@compose md:primary-button}", [
        css("vendor/bulma.css", { text: BULMA }),
        variants,
      ]),
    ).resolves.toContain("@media (width >= 48rem){.x.x{background:blue}}");
  });

  it("leaves out a class composed in the same stylesheet", async () => {
    const bulma = css("vendor/bulma.css", { text: ".button{padding:0}.button.is-large{font-size:2rem}" });

    await expect(together(".a{@compose button}\n.x{@compose a is-large}", [bulma])).resolves.toBe(
      ".a{padding:0}.a.is-large{font-size:2rem}\n.x{padding:0}.x.is-large{font-size:2rem}.button.x{font-size:2rem}",
    );
  });

  it("composes the stylesheet's own classes together after a source's, though the source gives them too", async () => {
    const text = ".button.is-primary{color:white}\n.btn-save{@compose button is-primary}";

    await expect(
      expandCompose(text, {
        file: "src/app.css",
        sources: [css("vendor/bulma.css", { text: BULMA })],
        asWritten: text,
      }),
    ).resolves.toBe(
      ".button.is-primary{color:white}\n" +
        ".btn-save{padding:1rem}.btn-save.btn-save{background:blue}.btn-save .icon{color:white}.btn-save.btn-save{color:white}",
    );
  });

  it("composes the stylesheet's own classes together", async () => {
    const text = ".card{padding:0}.card.flat{border:0}\n.x{@compose card flat}";

    await expect(expandCompose(text, { file: "src/app.css", sources: [], asWritten: text })).resolves.toBe(
      ".card{padding:0}.card.flat{border:0}\n.x{padding:0}.x.x{border:0}",
    );
  });

  it("asks a package source for one class at a time", async () => {
    await expect(
      together(".btn-save{@compose btn primary}", [kit({ btn: "&.primary{color:red}", primary: "&{--x:1}" })]),
    ).resolves.toBe(".btn-save.primary{color:red}.btn-save{--x:1}");
  });
});

describe("a rule that reaches a composing class more than once", () => {
  // `.a<i>` composes `a<i-1>` then `b<i-1>`, and `.b<i>` the other way round, so `a<n>` reaches each rule 2^n ways.
  const chain = (n: number) => {
    let text = ".a0{color:red}.b0{color:blue}";

    for (let i = 1; i <= n; i++) {
      text += `.a${i}{@compose a${i - 1} b${i - 1}}.b${i}{@compose b${i - 1} a${i - 1}}`;
    }

    return text;
  };
  const twice = (n: number) => {
    let text = ".a0{color:red}";

    for (let i = 1; i <= n; i++) {
      text += `.a${i}{@compose a${i - 1} a${i - 1}}`;
    }

    return text;
  };
  const colorsOf = (css: string, selector: string) =>
    [...css.matchAll(new RegExp(`${selector}\\{color:(\\w+)\\}`, "g"))].map(([, color]) => color);
  const timed = async (expanding: Promise<string>) => {
    const start = performance.now();
    const css = await expanding;

    return { css, ms: performance.now() - start };
  };

  it("writes a class @compose names twice once", async () => {
    await expect(expand(".x{@compose btn btn}")).resolves.toBe(await expand(".x{@compose btn}"));
  });

  it("writes a rule two composed classes both bring once, at its last place", async () => {
    await expect(
      expand(".a{@compose c;margin:0}\n.b{@compose c}\n.x{@compose a b}", [
        kit({ c: "&{color:red}@media print{&{color:black}}" }),
      ]),
    ).resolves.toBe(
      ".a{color:red}@media print{.a{color:black}}.a{margin:0}\n" +
        ".b{color:red}@media print{.b{color:black}}\n" +
        ".x{margin:0}.x{color:red}@media print{.x{color:black}}",
    );
  });

  it("writes a rule a composing class has and composes once in its form, as @compose under the variant does", async () => {
    const css = ".card{color:red}\n.btn{color:red}\n.btn{@compose card}\n.x{@compose md:btn}";
    const sources = [{ ...kit(), variants: { md: "@media (width >= 48rem){$s{$b}}" } }];
    const written = await expandCompose(css, {
      file: "src/app.css",
      sources,
      asWritten: css,
      under: (form) => form === "md:btn",
    });

    expect(written.split("\n").slice(-2)).toEqual([
      ".btn{color:red}",
      "@media (width >= 48rem){.x{color:red}}" + String.raw`@media (width >= 48rem){.md\:btn{color:red}}`,
    ]);
  });

  it("leaves out an at-rule left with whitespace and comments alone, and writes an empty one once", async () => {
    const sources = [
      kit({ c: "@media print{/* print */&{color:black}\n}", d: "@media print{&{color:black}}", e: "@layer base{}" }),
    ];

    await expect(expand(".x{@compose c d}", sources)).resolves.toBe("@media print{.x{color:black}}");
    await expect(expand(".x{@compose e d e}", sources)).resolves.toBe("@media print{.x{color:black}}@layer base{}");
  });

  it("keeps the last copy, so a tie resolves as it did", async () => {
    await expect(expand(".x{@compose p q p}", [kit({ p: "&{color:red}", q: "&{color:blue}" })])).resolves.toBe(
      ".x{color:blue}.x{color:red}",
    );
  });

  it(
    "writes each rule of a chain twenty deep once per composing class, in linear time",
    { timeout: 10_000 },
    async () => {
      const css = chain(20);
      const { css: written, ms } = await timed(
        expandCompose(css, { file: "src/app.css", sources: [], asWritten: css }),
      );

      expect(colorsOf(written, String.raw`\.a20`)).toEqual(["blue", "red"]);
      expect(colorsOf(written, String.raw`\.b20`)).toEqual(["red", "blue"]);
      expect(ms).toBeLessThan(2000);
    },
  );

  it("writes each rule of a chain that names a class twice, twenty deep, once", { timeout: 10_000 }, async () => {
    const css = twice(20);
    const { css: written, ms } = await timed(expandCompose(css, { file: "src/app.css", sources: [], asWritten: css }));

    expect(colorsOf(written, String.raw`\.a20`)).toEqual(["red"]);
    expect(ms).toBeLessThan(2000);
  });

  it("writes each rule once in each form of a chain a page names under two variants", { timeout: 10_000 }, async () => {
    const css = chain(12);
    const sources = [
      { ...kit(), variants: { md: "@media (width >= 48rem){$s{$b}}", lg: "@media (width >= 64rem){$s{$b}}" } },
    ];
    const { css: written, ms } = await timed(
      expandCompose(css, { file: "src/app.css", sources, asWritten: css, under: () => true }),
    );

    expect(colorsOf(written, String.raw`\.md\\:a12`)).toEqual(["blue", "red"]);
    expect(colorsOf(written, String.raw`\.lg\\:b12`)).toEqual(["red", "blue"]);
    expect(ms).toBeLessThan(2000);
  });
});

describe("composedNames", () => {
  it("reads each class as CSS escapes it, a hex escape's space with it", () => {
    expect(
      composedNames(String.raw`.x{@compose w-1\2f 2 md\:p-4
  p-0\.5;color:red}`),
    ).toEqual([String.raw`w-1\2f 2`, String.raw`md\:p-4`, String.raw`p-0\.5`]);
  });
});

import { describe, expect, it } from "vitest";

import { build, css } from "../browser.ts";
import { shownByKeep } from "./keep.ts";
import { checkConfig } from "./validate.ts";

describe("a plain word in keep", () => {
  it("marks the word too, in lowercase, for the keyframes and font families it keeps, and a class or id does not", () => {
    const { names } = shownByKeep(["Spin", "fade *", "{pulse,glow}", ".shake", "#wobble"], "config");

    expect([...names].filter((name) => name.startsWith("~"))).toEqual(["~spin", "~fade", "~pulse", "~glow"]);
  });
});

describe("braces in keep", () => {
  it("reads every combination, including a list inside another and a descending range", () => {
    const { classes, names } = shownByKeep(
      [".gap-{x,y}-{0..2}", ".btn-{primary,danger-{01..03}}", "#item-{1..-1}", "[data-{a,b}]", "h{1..2}", "--{x,y}"],
      "config",
    );

    expect([...classes]).toEqual([
      "gap-x-0",
      "gap-x-1",
      "gap-x-2",
      "gap-y-0",
      "gap-y-1",
      "gap-y-2",
      "btn-primary",
      "btn-danger-01",
      "btn-danger-02",
      "btn-danger-03",
    ]);
    expect([...names]).toEqual([
      "#item-1",
      "#item-0",
      "#item--1",
      "[data-a",
      "[data-b",
      "<h1",
      "~h1",
      "<h2",
      "~h2",
      "--x",
      "--y",
    ]);
  });

  it("reads a range's step, up or down, padded or not, as Tailwind CSS's @source inline does", () => {
    const { classes } = shownByKeep(
      [".w-{100..900..200}", ".z-{50..0..20}", ".m-{1..3..-1}", ".p-{000..010..5}", ".t-{-4..4..4}"],
      "config",
    );

    expect([...classes]).toEqual([
      "w-100",
      "w-300",
      "w-500",
      "w-700",
      "w-900",
      "z-50",
      "z-30",
      "z-10",
      "m-1",
      "m-2",
      "m-3",
      "p-000",
      "p-005",
      "p-010",
      "t--4",
      "t-0",
      "t-4",
    ]);
  });

  it.each([".x{1..9..0}", ".x{1..9..-0}", ".x{1..9..1.5}", ".x{1..9..two}", ".x{1..9..}"])(
    "names the entry when %s has a step that is not a whole number other than zero",
    (entry) => {
      expect(() => shownByKeep([entry], "config")).toThrow(entry);
      expect(() => shownByKeep([entry], "config")).toThrow("whose step is not a whole number other than zero");
    },
  );

  it("leaves escaped braces to the selector reader", () => {
    const { classes, names } = shownByKeep([".x\\{a\\}-{b,c}", "#\\{x\\}"], "config");
    expect([...classes]).toEqual(["x{a}-b", "x{a}-c"]);
    expect([...names]).toEqual(["#{x}"]);
  });

  it.each([".x{a", ".x}", ".x{}", ".x{a}", ".x{1..two}", ".x{a,b{c,d}", "{.ok,table td}"])(
    "names the entry when %s cannot expand to names",
    (entry) => {
      expect(() => shownByKeep([entry], "config")).toThrow(entry);
    },
  );

  it("limits the product per entry before building a large range", () => {
    expect(shownByKeep([".x{1..10000}", ".y{1..2}"], "config").classes.size).toBe(10_002);
    expect(shownByKeep([".x{0..99999..10}"], "config").classes.size).toBe(10_000);
    for (const entry of [".x{1..101}-{1..100}", ".x{1..99999999999999999999}", ".x{0..100000..10}"]) {
      expect(() => shownByKeep([entry], "config")).toThrow(entry);
      expect(() => shownByKeep([entry], "config")).toThrow("10,000");
    }
  });

  it("names an entry whose 20,000 braces never close", () => {
    const entry = "{".repeat(20_000);

    expect(() => shownByKeep([entry], "config")).toThrow(
      `config: keep holds ${JSON.stringify(entry)}, which has a { that is never closed.`,
    );
  });

  it("expands braces nested 5000 deep", () => {
    const { classes } = shownByKeep([`.x-${"{a,".repeat(5000)}b${"}".repeat(5000)}`], "config");

    expect([...classes]).toEqual(["x-a", "x-b"]);
  });

  it("limits braces nested 20,000 deep", () => {
    const entry = `.x-${"{a,".repeat(20_000)}b${"}".repeat(20_000)}`;

    expect(() => shownByKeep([entry], "config")).toThrow(
      `config: keep holds ${JSON.stringify(entry)}, which gives more than 10,000 names.`,
    );
  });
});

describe("braces in keep, literally", () => {
  it("reads an escaped comma as part of a choice, and an empty choice as nothing", () => {
    const { classes } = shownByKeep([".a-{b\\,c,d}", ".btn{,-lg}"], "config");

    expect([...classes]).toEqual(["a-b,c", "a-d", "btn", "btn-lg"]);
  });

  it("names the entry a brace gave a name that is not one", () => {
    expect(() => shownByKeep([".ok-{a,b c}"], "config")).toThrow('keep holds ".ok-{a,b c}", whose ".ok-b c" is not');
  });
});

describe("everything inside in keep", () => {
  it("reads a name and a * after it as that name and everything inside it", () => {
    const { classes, names, inside } = shownByKeep(
      [".prose *", "Article  *", "#cms *", "[ data-cms ] *", ".x-{a,b} *"],
      "config",
    );

    expect([...classes]).toEqual(["prose", "x-a", "x-b"]);
    expect([...names]).toEqual(["<article", "~article", "#cms", "[data-cms"]);
    expect([...inside]).toEqual([".prose", "<article", "#cms", "[data-cms", ".x-a", ".x-b"]);
  });

  it.each(["*", " *", ".prose > *", ".prose + *", "--x *", ".prose * *", ".a .b *", ".prose\\ *"])(
    "names the entry when %j is not a name followed by *",
    (entry) => {
      expect(() => shownByKeep([entry], "config")).toThrow(JSON.stringify(entry));
    },
  );
});

describe("a configuration's keys", () => {
  const source = { name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" };
  const check = (config: object): unknown =>
    checkConfig(
      { presets: [source], ...config },
      "frisket.config.mjs",
      "export default { stylesheets: [...] }",
      () => [],
    );

  it.each([
    ["keeps", "keep"],
    ["dropUnrefrenced", "dropUnreferenced"],
    ["Content", "content"],
    ["droppUnreferenced", "dropUnreferenced"],
    ["langauges", "languages"],
    ["outputs", "output"],
  ])("fails on %j, naming the key it likely meant", (key, meant) => {
    expect(() => check({ [key]: true })).toThrow(`frisket.config.mjs: unknown key "${key}"; did you mean "${meant}"?`);
  });

  it("fails on a key no known key is close to, naming the keys there are", () => {
    expect(() => check({ minify: false })).toThrow(
      'frisket.config.mjs: unknown key "minify"; a config holds stylesheets, presets, content, scan, keep, languages, dropUnreferenced, report, output, bundle, sourceMap, and pages.',
    );
  });

  it("fails on a scan that is not true or false", () => {
    expect(() => check({ scan: "no" })).toThrow(
      "frisket.config.mjs: scan is not true or false; write scan: false to read only the files content names.",
    );
  });

  it("fails on guard, naming the Vite plugin's argument it goes in", () => {
    expect(() => check({ guard: false })).toThrow(
      'frisket.config.mjs: unknown key "guard"; it is the Vite plugin\'s own option, so pass it as frisket(config, { guard: false }).',
    );
  });

  it("accepts every key a configuration may hold", () => {
    expect(() =>
      check({
        content: ["src/**/*.html"],
        scan: false,
        keep: [".show"],
        languages: { ".tpl": "HTML" },
        dropUnreferenced: true,
        report: "report.json",
        output: "app.css",
        bundle: true,
        pages: ["dist/**/*.html"],
      }),
    ).not.toThrow();
  });
});

describe("a configuration's stylesheets and presets", () => {
  const preset = {
    name: "kit",
    delivery: { module: "virtual:kit", after: "kit" },
    isClass: (name: string) => name === "btn",
    css: (found: ReadonlySet<string>) => (found.has("btn") ? ".btn{color:red}" : ""),
  };
  const check = (config: object): unknown =>
    checkConfig(config, "frisket.config.mjs", "export default { stylesheets: [...] }", () => []);

  it("fails on sources, saying which keys it was split into", () => {
    expect(() => check({ sources: [preset] })).toThrow(
      'frisket.config.mjs: sources was split in 0.8: list stylesheets in "stylesheets" and package presets such as styles() in "presets".',
    );
  });

  it("fails on a path in presets, naming stylesheets", () => {
    expect(() => check({ presets: ["./app.css"] })).toThrow(
      'frisket.config.mjs: preset 1 is the path "./app.css"; a stylesheet to trim goes in stylesheets, as in stylesheets: ["./app.css"].',
    );
  });

  it("fails on a css() result in presets, naming stylesheets", () => {
    expect(() => check({ presets: [preset, css("app.css", { text: ".a{}" })] })).toThrow(
      "frisket.config.mjs: preset 2, app.css, is a stylesheet from css(); list it in stylesheets.",
    );
  });

  it("fails on a package's source in stylesheets, naming presets", () => {
    expect(() => check({ stylesheets: [preset] })).toThrow(
      "frisket.config.mjs: stylesheet 1, kit, is a package's preset; list it in presets, as in presets: [styles()].",
    );
  });

  it.each([
    ["stylesheets", "./app.css", 'stylesheets: ["./app.css"]'],
    ["presets", preset, "presets: [styles()]"],
  ])("fails on %s that is not a list", (key, value, example) => {
    expect(() => check({ [key]: value })).toThrow(`frisket.config.mjs: ${key} is not a list; write it as ${example}`);
  });

  it("fails on a stylesheet that is neither a path nor css()", () => {
    expect(() => check({ stylesheets: [42] })).toThrow(
      'frisket.config.mjs: stylesheet 1 is neither a path nor css(); name a stylesheet, as in "./app.css" or css("./app.css", { text }).',
    );
  });

  it("puts the presets before the stylesheets, whichever key comes first", () => {
    const stylesheet = css("app.css", { text: ".a{}" });
    const checked = checkConfig(
      { stylesheets: [stylesheet], presets: [preset] },
      "frisket.config.mjs",
      "export default { stylesheets: [...] }",
      () => [],
    );

    expect(checked.sources).toEqual([preset, stylesheet]);
    expect(checked).not.toHaveProperty("stylesheets");
    expect(checked).not.toHaveProperty("presets");
  });

  it("writes a preset no stylesheet imports before the stylesheets", async () => {
    const { css: written } = await build(
      { stylesheets: [css("app.css", { text: ".a{color:blue}" })], presets: [preset] },
      { files: [{ path: "page.html", text: '<b class="a btn">' }] },
    );

    expect(written).toBe("/*! frisket */\n.btn {\n  color: red;\n}\n.a {\n  color: blue;\n}\n");
  });
});

describe("a word under a variant no source claims", () => {
  it("is read by its parts when a source claims the class after the variant, a dot or slash in it or not", async () => {
    const kit = {
      name: "kit",
      rules: [{ name: "pad", css: "padding:1rem" }],
      variants: { md: "@media (width>=48rem){$s{$b}}" },
    };
    const { css: written } = await build(
      { stylesheets: [css("app.css", { text: ".w-1\\/2{color:red}.btn-save{color:blue}" })], presets: [kit] },
      { files: [{ path: "page.html", text: '<b class="md:w-1/2 md:btn-save">' }] },
    );

    expect(written).toBe("/*! frisket */\n.w-1\\/2 {\n  color: red;\n}\n.btn-save {\n  color: blue;\n}\n");
  });
});

describe("a configuration's content", () => {
  const source = { name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" };

  it.each([[["index.html", ""]], [["  "]]])("fails on %j, which holds an empty entry", (content) => {
    expect(() =>
      checkConfig(
        { presets: [source], content },
        "frisket.config.mjs",
        "export default { stylesheets: [...] }",
        () => [],
      ),
    ).toThrow("frisket.config.mjs: content holds an empty entry; remove it or name a path or glob.");
  });
});

describe("the report of a stylesheet's rules nested a thousand deep", () => {
  it("lists each rule it drops within five seconds", async () => {
    // The `.l` rules are the thousandth level.
    const text = `${".x{".repeat(999)}color:red;${".l{color:red}".repeat(500)}${"}".repeat(999)}`;
    const start = performance.now();
    const { css: trimmed, report } = await build(
      { stylesheets: [css("nested.css", { text })] },
      { files: [{ path: "views/page.html", text: '<b class="y">' }] },
    );

    expect(performance.now() - start).toBeLessThan(5000);
    expect(trimmed).toBe("/*! frisket */\n");
    expect(report.summary).toBe("Dropped 1499 selectors.");
    // Each with its parents written in: `.x`, `:is(.x) .x`, `:is(:is(.x) .x) .x`, and so on.
    const parents = Array.from({ length: 999 }, () => "");

    for (const [depth] of parents.entries()) {
      parents[depth] = depth === 0 ? ".x" : `:is(${parents[depth - 1]}) .x`;
    }
    expect(report.selectors).toEqual([
      ...Array.from({ length: 500 }, () => ({
        source: "nested.css",
        selector: `:is(${parents.at(-1)}) .l`,
        missing: [".x", ".l"],
      })),
      ...parents.toReversed().map((selector) => ({ source: "nested.css", selector, missing: [".x"] })),
    ]);
  }, 20_000);
});

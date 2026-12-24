import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Rolldown } from "vite";
import { describe, expect, it } from "vitest";

import { build, css } from "./browser.ts";
import { build as nodeBuild } from "./build.ts";
import { css as nodeCss } from "./source.ts";
import { growth, MAX_GROWTH } from "./test-utils.ts";

const page = (text: string) => ({ path: "views/page.html", text });

describe("frisket/browser", () => {
  it("keeps keyframes and properties another stylesheet reads through CSS escapes", async () => {
    const result = await build(
      { stylesheets: [css("tokens.css", { text: ':root{--Brand:red}@keyframes "fade in"{to{opacity:1}}' })] },
      { files: [{ path: "theme.css", text: String.raw`.a{animation:\66 ade\ in 1s;color:var(\2d -Brand)}` }] },
    );

    expect(result.report.unreferenced).toEqual([]);
    expect(result.css).toBe(
      '/*! frisket */\n:root {\n  --Brand:red;\n}\n@keyframes "fade in" {\n  to {\n    opacity: 1;\n  }\n}\n',
    );
  });

  it("trims a stylesheet from text, laid out as minify: false lays it out", async () => {
    const stylesheet = ".btn{color:red}.gone{color:blue}table td{margin:0}";
    const result = await build(
      { stylesheets: [css("widgets.css", { text: stylesheet })] },
      { files: [page('<b class="btn">')] },
    );

    expect(result).toEqual({
      css: "/*! frisket */\n.btn {\n  color: red;\n}\n",
      report: {
        frisket: "report",
        summary: "Dropped 2 selectors.",
        selectors: [
          { source: "widgets.css", selector: ".gone", missing: [".gone"] },
          { source: "widgets.css", selector: "table td", missing: ["table", "td"] },
        ],
        unreferenced: [],
        kept: [
          {
            source: "widgets.css",
            selector: ".btn",
            keptBy: null,
            names: [{ name: ".btn", reason: "from views/page.html" }],
          },
        ],
      },
      notices: [],
      sizes: [{ source: "widgets.css", before: 50, after: 15 }],
    });
  });

  it("gives each stylesheet's size before and after, in UTF-8 bytes, as the command's kept line", async () => {
    const stylesheets = [
      css("src/a.css", { text: "/* café */\n.btn {\n  color: red;\n}\n.gone{margin:0}" }),
      css("b.css", { text: ".gone{margin:0}" }),
    ];
    const preset = {
      name: "kit",
      delivery: { module: "virtual:kit", after: "kit" },
      isClass: (word: string) => word === "kit",
      css: () => ".kit{color:blue}",
    };
    const { sizes } = await build({ presets: [preset], stylesheets }, { files: [page('<b class="btn kit">')] });

    // The comment's é is two bytes, and the layout as the file has it counts, up to the dropped rule; a preset has no size.
    expect(sizes).toEqual([
      { source: "src/a.css", before: 50, after: 34 },
      { source: "b.css", before: 15, after: 0 },
    ]);
  });

  it("reports a nested selector it drops with its parents written in", async () => {
    const stylesheet = ".card{color:red;\n  .gone{color:blue}&:hover .x,.y &{color:green}@media print{.z{color:red}}}";
    const { report } = await build(
      { stylesheets: [css("widgets.css", { text: stylesheet })] },
      { files: [page('<b class="card">')] },
    );

    expect(report.selectors).toEqual([
      { source: "widgets.css", selector: ":is(.card) .gone", missing: [".gone"] },
      { source: "widgets.css", selector: ":is(.card):hover .x", missing: [".x"] },
      { source: "widgets.css", selector: ".y :is(.card)", missing: [".y"] },
      { source: "widgets.css", selector: ":is(.card) .z", missing: [".z"] },
    ]);
  });

  it("writes what the root's build() writes with minify: false", async () => {
    const stylesheet = ".btn{color:red}.card .gone{margin:0}@media print{.btn{color:black}}";
    const options = { files: [page('<b class="btn card">')] };
    const { css: trimmed } = await build({ stylesheets: [css("widgets.css", { text: stylesheet })] }, options);
    const { css: expected } = await nodeBuild(
      { scan: false, stylesheets: [nodeCss("widgets.css", { text: stylesheet })] },
      { ...options, minify: false },
    );

    expect(trimmed).toBe(expected);
  });

  it("names each file as its path gives it, in notices", async () => {
    const { notices } = await build(
      { stylesheets: [css("src/widgets.css", { text: ".size-sm{a:b}.size-lg{a:b}\n@media print {\n.x{a:b}" })] },
      { files: [{ path: "./src/App.js", text: "el.className = `size-${size}`;" }] },
    );

    expect(notices).toEqual([
      "src/widgets.css:2: a block opened here is never closed; frisket closed it at the end of the file.",
      expect.stringMatching(/^src\/App\.js builds class names that start with "size-" at runtime/),
    ]);
  });

  it("rewrites a stylesheet's relative paths to reach the same files from output, as POSIX paths", async () => {
    const stylesheet = `@import "./reset.css";.a{background:url(img/a.png)}.b{background:url(/b.png)}`;
    const stylesheets = [css("src/vendor/widgets.css", { text: stylesheet })];
    const files = [page('<b class="a b">')];

    const { css: moved } = await build({ stylesheets }, { files, output: "dist/app.css" });
    const { css: kept } = await build({ stylesheets }, { files });

    expect(moved).toContain('@import "../src/vendor/reset.css";');
    expect(moved).toContain("url(../src/vendor/img/a.png)");
    expect(moved).toContain("url(/b.png)");
    expect(kept).toContain("url(img/a.png)");
  });

  it("takes the config's output when it is given none, and its own over the config's", async () => {
    const stylesheets = [css("src/vendor/widgets.css", { text: ".a{background:url(img/a.png)}" })];
    const files = [page('<b class="a">')];

    const { css: configured } = await build({ stylesheets, output: "dist/app.css" }, { files });
    const { css: own } = await build({ stylesheets, output: "dist/app.css" }, { files, output: "app.css" });

    expect(configured).toContain("url(../src/vendor/img/a.png)");
    expect(own).toContain("url(./src/vendor/img/a.png)");
  });

  it.each(["dist/", "dist\\"])(
    "refuses an output of %j, given or in the config, which names a folder",
    async (output) => {
      const stylesheets = [css("src/vendor/widgets.css", { text: ".a{background:url(img/a.png)}" })];
      const files = [page('<b class="a">')];
      const refused = new TypeError(
        `build(): output ${output} is a folder, not a file; name the stylesheet's file, as ${output}app.css.`,
      );

      await expect(build({ stylesheets, output }, { files })).rejects.toThrow(refused);
      await expect(build({ stylesheets }, { files, output })).rejects.toThrow(refused);
    },
  );

  it("reads a file by the language its path names, and with the config's readers", async () => {
    const { css: trimmed } = await build(
      {
        stylesheets: [css("app.css", { text: ".primary{a:b}.btn{a:b}.ts{a:b}" })],
        languages: { ".pug": () => ({ classes: ["primary"], elements: [], ids: [], attributes: [] }) },
      },
      {
        files: [
          { path: "page.pug", text: "p.btn" },
          { path: "widget.ts", text: 'el.classList.add("ts");' },
        ],
      },
    );

    expect(trimmed).toContain(".primary");
    expect(trimmed).toContain(".ts");
    expect(trimmed).not.toContain(".btn");
  });

  it.each([
    [undefined, "build(): files is required in the browser; pass the files to read, as in files: [{ path, text }]."],
    [[], "build(): files lists no file; pass the files to read, as in files: [{ path, text }]."],
    [[{ path: "a.html" }], "build(): files[0] needs a text, the file's content as a string."],
  ])("refuses files of %j", async (files, message) => {
    await expect(build({ stylesheets: [css("a.css", { text: ".a{}" })] }, { files } as never)).rejects.toThrow(
      new TypeError(message),
    );
  });

  it.each([
    [
      { content: ["*.html"] },
      "build(): content is not an option in the browser, which reads no file; pass the files' text as files.",
    ],
    [{ minify: true }, "build(): minify is not an option in the browser, which lays the stylesheet out unminified."],
  ])("refuses the option %j", async (option, message) => {
    await expect(
      build({ stylesheets: [css("a.css", { text: ".a{}" })] }, { files: [page("")], ...option } as never),
    ).rejects.toThrow(new TypeError(message));
  });

  it.each([
    [{ Files: [] }, 'build(): unknown option "Files"; did you mean "files"?'],
    [{ purge: true }, 'build(): unknown option "purge"; build() takes files and output.'],
  ])("refuses the unknown option %j", async (option, message) => {
    await expect(
      build({ stylesheets: [css("a.css", { text: ".a{}" })] }, { files: [page("")], ...option } as never),
    ).rejects.toThrow(new TypeError(message));
  });

  it("takes an option it knows given as undefined", async () => {
    await expect(
      build(
        { stylesheets: [css("a.css", { text: ".a{color:red}" })] },
        { files: [page('<b class="a">')], output: undefined },
      ),
    ).resolves.toMatchObject({ css: "/*! frisket */\n.a {\n  color: red;\n}\n" });
  });

  it.each([
    [{ txt: ".a{}" }, 'css(): unknown option "txt"; did you mean "text"?'],
    [{ text: ".a{}", body: "" }, 'css(): unknown option "body"; css() takes text.'],
  ])("refuses css() the unknown option %j", (options, message) => {
    expect(() => css("a.css", options as never)).toThrow(new TypeError(message));
  });

  it("refuses a key no configuration holds", async () => {
    await expect(
      build({ stylesheets: [css("a.css", { text: ".a{}" })], keeps: [".show"] } as never, { files: [page("")] }),
    ).rejects.toThrow('build(): unknown key "keeps"; did you mean "keep"?');
  });

  it("refuses a config that names content, which it cannot read", async () => {
    await expect(
      // @ts-expect-error -- the type refuses it too, for a caller that checks types
      build({ stylesheets: [css("a.css", { text: ".a{}" })], content: ["*.html"] }, { files: [page("")] }),
    ).rejects.toThrow(
      "build(): content in the config names files to read, which the browser cannot; pass their text as files.",
    );
  });

  it("refuses a config with sourceMap, which maps the output to files it does not read", async () => {
    await expect(
      // @ts-expect-error -- the browser's Config takes no sourceMap: true
      build({ stylesheets: [css("a.css", { text: ".a{}" })], sourceMap: true }, { files: [page("")] }),
    ).rejects.toThrow(
      "build(): sourceMap in the config maps the stylesheet to the files it came from, which the browser does not; leave it out.",
    );
  });

  it("refuses a config that bundles, which reads the files the stylesheets import", async () => {
    await expect(
      // @ts-expect-error -- the type refuses it too, for a caller that checks types
      build({ stylesheets: [css("a.css", { text: ".a{}" })], bundle: true }, { files: [page("")] }),
    ).rejects.toThrow(
      new TypeError(
        "build(): bundle in the config reads the files the stylesheets import, which the browser cannot; list each in stylesheets, as css(file, { text }).",
      ),
    );
  });

  it.each([true, false])("refuses a config that holds scan: %s, since it reads only the files given", async (scan) => {
    // @ts-expect-error -- the type refuses it too, for a caller that checks types
    await expect(build({ stylesheets: [css("a.css", { text: ".a{}" })], scan }, { files: [page("")] })).rejects.toThrow(
      new TypeError(
        "build(): scan in the config reads the project's files, which the browser cannot; leave it out, and pass the files' text as files.",
      ),
    );
  });

  it("refuses a string in stylesheets, which names a file to read", async () => {
    // @ts-expect-error -- the type refuses it too, for a caller that checks types
    await expect(build({ stylesheets: ["app.css"] }, { files: [page("")] })).rejects.toThrow(
      new TypeError(
        'build(): stylesheets names "app.css", a file the browser cannot read; pass css("app.css", { text }).',
      ),
    );
  });

  it.each([[undefined], [{}], [{ text: 1 }]])(
    "refuses css(file) with options %j, since it needs the text",
    (options) => {
      expect(() => css("app.css", options as never)).toThrow(
        new TypeError(
          "css(app.css) needs the stylesheet as text, since the browser reads no file: css(file, { text }).",
        ),
      );
    },
  );

  it("bundles for the browser with no import from Node.js", async () => {
    const vite = await import("vite");
    const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
    const imported: string[] = [];

    const output = await vite.build({
      configFile: false,
      logLevel: "silent",
      root: path.dirname(fileURLToPath(import.meta.url)),
      build: {
        write: false,
        minify: true,
        lib: { entry: fileURLToPath(new URL("browser.ts", import.meta.url)), formats: ["es"], fileName: "browser" },
        rolldownOptions: { platform: "browser" },
      },
      plugins: [
        {
          name: "no-node",
          enforce: "pre",
          resolveId(id, importer) {
            if (id.startsWith("node:") || builtins.has(id)) {
              imported.push(`${id} from ${path.relative(process.cwd(), importer ?? "")}`);

              return { id, external: true };
            }

            return undefined;
          },
        },
      ],
    });
    const chunks = (Array.isArray(output) ? output : [output]).flatMap(
      (result) => (result as Rolldown.RolldownOutput).output,
    );
    const code = chunks.map((chunk) => (chunk.type === "chunk" ? chunk.code : "")).join("\n");

    expect(imported).toEqual([]);
    expect(code).not.toMatch(/\bprocess\.|\bBuffer\b|\brequire\(/);
  });
});

describe("a listed stylesheet another listed stylesheet imports", () => {
  const vendor = css("src/vendor.css", { text: ".btn{color:red}.unused{color:blue}" });
  const files = [page('<b class="btn card">')];

  it.each([
    ['/* base */ "./vendor.css"', '"./vendor.css"'],
    [
      '"./vendor.css" /* base */ layer(theme) /* rule */ supports(display:grid) /* medium */ screen',
      '"./vendor.css" layer(theme) supports(display:grid) screen',
    ],
    [String.raw`URL("./v\65 ndor.css")`, '"./vendor.css"'],
  ])("places the import %s with the same order and conditions", async (request, plain) => {
    const sheet = (value: string) => css("src/app.css", { text: `@import ${value};.btn{color:blue}` });
    const render = async (value: string) => (await build({ stylesheets: [sheet(value), vendor] }, { files })).css;

    expect(await render(request)).toBe(await render(plain));
  });

  it("is written once, trimmed, where the import was", async () => {
    const app = css("src/app.css", { text: '@import "./vendor.css";.card{padding:0}' });

    for (const stylesheets of [
      [vendor, app],
      [app, vendor],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one order at a time
      const { css: built } = await build({ stylesheets }, { files, output: "dist/app.css" });

      expect(built).toBe("/*! frisket */\n.btn {\n  color: red;\n}\n.card {\n  padding: 0;\n}\n");
    }
  });

  it("follows an import without .css, by url(), and from a stylesheet that is itself imported", async () => {
    const base = css("src/base.css", { text: '@import url("./vendor");.base{margin:0}' });
    const app = css("src/app.css", { text: "@import url(./base.css);.card{padding:0}" });
    const { css: built } = await build(
      { stylesheets: [app, vendor, base] },
      { files: [page('<b class="btn base card">')] },
    );

    expect(built).toBe(
      "/*! frisket */\n.btn {\n  color: red;\n}\n.base {\n  margin: 0;\n}\n.card {\n  padding: 0;\n}\n",
    );
  });

  it("leaves an import of a file no source lists as written", async () => {
    const app = css("src/app.css", { text: '@import "./other.css";.card{padding:0}' });
    const { css: built } = await build({ stylesheets: [app] }, { files, output: "dist/app.css" });

    expect(built).toContain('@import "../src/other.css";');
  });

  it("is wrapped in the conditions of an import of it, as the browser applies them", async () => {
    const app = css("src/app.css", { text: '@import "./vendor.css" layer(base) print;.card{padding:0}' });
    const { css: built } = await build({ stylesheets: [vendor, app] }, { files });

    expect(built).toBe(
      "/*! frisket */\n@media print {\n  @layer base {\n    .btn {\n      color: red;\n    }\n  }\n}\n.card {\n  padding: 0;\n}\n",
    );
  });

  it.each([
    [
      '@import url("a.css") layer(base) supports(display: grid);',
      "@supports (display: grid) {\n  @layer base {\n    .btn {\n      color: red;\n    }\n  }\n}\n",
    ],
    ['@import "a.css" screen ;', "@media screen {\n  .btn {\n    color: red;\n  }\n}\n"],
    ["@import url( ./a.css ) print\n;", "@media print {\n  .btn {\n    color: red;\n  }\n}\n"],
  ])("reads what %s names and the conditions it sets", async (statement, wrapped) => {
    const a = css("src/a.css", { text: ".btn{color:red}.unused{color:blue}" });
    const app = css("src/app.css", { text: `${statement}.card{padding:0}` });
    const { css: built } = await build({ stylesheets: [a, app] }, { files });

    expect(built).toBe(`/*! frisket */\n${wrapped}.card {\n  padding: 0;\n}\n`);
  });

  it("reads a supports() condition that holds a character outside the Basic Multilingual Plane", async () => {
    const app = css("src/app.css", {
      text: '@import "./vendor.css" supports(content: "\u{1F600}") print;.card{padding:0}',
    });
    const { css: built } = await build({ stylesheets: [vendor, app] }, { files });

    expect(built).toBe(
      '/*! frisket */\n@media print {\n  @supports (content: "\u{1F600}") {\n    .btn {\n      color: red;\n    }\n  }\n}\n.card {\n  padding: 0;\n}\n',
    );
  });

  it("reads an import past long runs of whitespace in linear time", async () => {
    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth(async (scale) => {
        const spaces = space.repeat(12_500 * scale);
        const wrapped = css("src/app.css", {
          text: `@import url(${spaces}./vendor.css${spaces})${spaces}print${spaces};.card{padding:0}`,
        });
        const unread = css("src/app.css", { text: `@import url("./vendor.css"${spaces}x);.card{padding:0}` });
        const { css: built } = await build({ stylesheets: [vendor, wrapped] }, { files });
        const { css: left } = await build({ stylesheets: [unread] }, { files });

        expect(built).toBe(
          "/*! frisket */\n@media print {\n  .btn {\n    color: red;\n  }\n}\n.card {\n  padding: 0;\n}\n",
        );
        expect(left).toContain(`@import url("./vendor.css"${spaces}x);`);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 60_000);

  it("refuses an import after it, which would follow its rules", async () => {
    const app = css("src/app.css", { text: '@import "./vendor.css";@import "./other.css";.card{padding:0}' });

    await expect(build({ stylesheets: [vendor, app] }, { files })).rejects.toThrow(
      'src/app.css: @import "./other.css" follows @import "./vendor.css", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "./vendor.css".',
    );
  });
});

describe("an @import after another source's rules", () => {
  const files = [page('<b class="btn card kit">')];
  // A preset whose CSS is `text`, which comes before every stylesheet.
  const kit = (text: string) => ({
    name: "kit",
    delivery: { module: "virtual:kit", after: "kit" },
    isClass: (word: string) => word === "kit",
    css: () => text,
  });
  const app = (imports: string) => css("src/app.css", { text: `${imports}.card{padding:0}` });

  it("moves an import a preset's rules would precede to the top, as a browser reads it there alone", async () => {
    const { css: built } = await build(
      {
        presets: [kit(".kit{color:blue}")],
        stylesheets: [app('@import url("https://fonts.example/css");@import "./other.css" print;')],
      },
      { files },
    );

    expect(built).toBe(
      '/*! frisket */\n@import url("https://fonts.example/css");\n@import "./other.css" print;\n.kit {\n  color: blue;\n}\n.card {\n  padding: 0;\n}\n',
    );
  });

  it("moves it below a preset's @charset, its @layer statements, and its own imports, and above its @namespace", async () => {
    const preset = kit(
      '@charset "utf-8";@layer kit, app;@import url("https://kit.example/css");@namespace svg url(http://www.w3.org/2000/svg);.kit{color:blue}',
    );
    const { css: built } = await build(
      { presets: [preset], stylesheets: [app('@import url("https://fonts.example/css");')] },
      { files },
    );

    expect(built).toBe(
      '/*! frisket */\n@charset "utf-8";\n@layer kit, app;\n@import url("https://kit.example/css");\n@import url("https://fonts.example/css");\n@namespace svg url(http://www.w3.org/2000/svg);\n.kit {\n  color: blue;\n}\n.card {\n  padding: 0;\n}\n',
    );
  });

  it("names the layers the preset declares before a layered import, so they keep their order", async () => {
    const preset = kit("@layer kit{.kit{color:blue}}@layer kit.theme, extras;");
    const { css: built } = await build(
      {
        presets: [preset],
        stylesheets: [
          app('@import url("https://fonts.example/css") layer(fonts);@import url("https://icons.example/css") layer;'),
        ],
      },
      { files },
    );

    expect(built).toBe(
      '/*! frisket */\n@layer kit, kit.theme, extras;\n@import url("https://fonts.example/css") layer(fonts);\n@import url("https://icons.example/css") layer;\n@layer kit {\n  .kit {\n    color: blue;\n  }\n}\n@layer kit.theme, extras;\n.card {\n  padding: 0;\n}\n',
    );
  });

  it("fails naming both, since a browser ignores an @import after a rule", async () => {
    const stylesheets = [
      css("src/vendor.css", { text: ".btn{color:red}" }),
      css("src/app.css", { text: '@import "./other.css";.card{padding:0}' }),
    ];

    await expect(build({ stylesheets }, { files: [page('<b class="btn card">')] })).rejects.toThrow(
      'src/app.css: @import "./other.css" would follow the rules of src/vendor.css in the output, where browsers ignore it; list src/app.css before src/vendor.css in stylesheets.',
    );
  });

  it("fails naming the stylesheet, when a stylesheet's rules come between a preset's and the import", async () => {
    const stylesheets = [
      css("src/vendor.css", { text: ".btn{color:red}" }),
      css("src/app.css", { text: '@import url("https://fonts.example/css");.card{padding:0}' }),
    ];

    await expect(build({ presets: [kit(".kit{color:blue}")], stylesheets }, { files })).rejects.toThrow(
      'src/app.css: @import "https://fonts.example/css" would follow the rules of src/vendor.css in the output, where browsers ignore it; list src/app.css before src/vendor.css in stylesheets.',
    );
  });

  it("is fine after a comment, @charset, or a @layer statement", async () => {
    const stylesheets = [
      css("src/order.css", { text: '@charset "utf-8";/* order */@layer base, app;' }),
      css("src/app.css", { text: '@import "./other.css";.card{padding:0}' }),
    ];
    const { css: built } = await build({ stylesheets }, { files: [page('<b class="card">')] });

    expect(built).toContain('@import "./other.css";');
  });
});

describe("a nested selector too long to write out", () => {
  const lists = `${".a,.b{\n".repeat(30)}color:red${"}".repeat(30)}`;
  // Where the classes stay, the table rule goes, written out under each of the 2^30 selectors of its parents.
  const deep = `${".a,.b{\n".repeat(30)}table{color:red}${"}".repeat(30)}`;
  const message = "a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out";

  it("fails naming the stylesheet", async () => {
    await expect(build({ stylesheets: [css("app.css", { text: lists })] }, { files: [page("")] })).rejects.toThrow(
      `app.css: ${message}`,
    );
    // In the pass after the classes'.
    await expect(
      build({ stylesheets: [css("app.css", { text: deep })] }, { files: [page('<b class="a b">')] }),
    ).rejects.toThrow(`app.css: ${message}`);
  });

  it("fails naming the preset", async () => {
    // A preset's classes always stay.
    const presets = [
      { name: "kit", delivery: { replaces: ["kit"] }, rules: [{ name: "x", css: "" }], css: () => deep },
    ];

    await expect(build({ presets }, { files: [page('<b class="x">')] })).rejects.toThrow(`kit: ${message}`);
  });
});

describe("a stylesheet nested more than a thousand levels deep", () => {
  const files = [page('<b class="a b">')];
  const trim = (text: string) => build({ stylesheets: [css("app.css", { text })] }, { files });

  it.each([
    ["rules", `${".a{\n".repeat(3000)}color:red${"}".repeat(3000)}`, 1001],
    ["at-rules", `${"@media screen{\n".repeat(3000)}.a{color:red}${"}".repeat(3000)}`, 1001],
    ["rules never closed", ".a{\n".repeat(10_000), 1001],
    ["selectors in :is()", `${":is(\n".repeat(2000)}.a${")".repeat(2000)}{color:red}`, 1001],
    ["selectors in :not()", `${".a:not(\n".repeat(4000)}.b${")".repeat(4000)}{color:red}`, 1001],
  ])("fails for %s, naming the file and the line past the limit", async (_, text, line) => {
    await expect(trim(text)).rejects.toThrow(`app.css:${line}: nests more than 1000 levels deep`);
  });

  it.each([
    ["rules", `${".a{".repeat(1000)}color:red${"}".repeat(1000)}`],
    ["at-rules", `${"@media screen{".repeat(999)}.a{color:red}${"}".repeat(999)}`],
    ["selectors in :is()", `${":is(".repeat(1000)}.a${")".repeat(1000)}{color:red}`],
  ])("builds %s nested a thousand levels deep", async (_, text) => {
    expect((await trim(text)).css).toContain("color: red;");
  });
});

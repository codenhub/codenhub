import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Rolldown } from "vite";
import { describe, expect, it } from "vitest";

import { build, css } from "./browser.ts";
import { build as nodeBuild } from "./command.ts";
import { css as nodeCss } from "./source.ts";

const page = (text: string) => ({ path: "views/page.html", text });

describe("frisket/browser", () => {
  it("trims a stylesheet from text, laid out as minify: false lays it out", async () => {
    const stylesheet = ".btn{color:red}.gone{color:blue}table td{margin:0}";
    const result = await build(
      { sources: [css("widgets.css", { text: stylesheet })] },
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
      },
      notices: [],
    });
  });

  it("writes what the root's build() writes with minify: false", async () => {
    const stylesheet = ".btn{color:red}.card .gone{margin:0}@media print{.btn{color:black}}";
    const options = { files: [page('<b class="btn card">')] };
    const { css: trimmed } = await build({ sources: [css("widgets.css", { text: stylesheet })] }, options);
    const { css: expected } = await nodeBuild(
      { sources: [nodeCss("widgets.css", { text: stylesheet })] },
      { ...options, minify: false },
    );

    expect(trimmed).toBe(expected);
  });

  it("names each file as its path gives it, in notices", async () => {
    const { notices } = await build(
      { sources: [css("src/widgets.css", { text: ".size-sm{a:b}.size-lg{a:b}\n@media print {\n.x{a:b}" })] },
      { files: [{ path: "./src/App.js", text: "el.className = `size-${size}`;" }] },
    );

    expect(notices).toEqual([
      "src/widgets.css:2: a block opened here is never closed; frisket closed it at the end of the file.",
      expect.stringMatching(/^src\/App\.js builds class names that start with "size-" at runtime/),
    ]);
  });

  it("rewrites a stylesheet's relative paths to reach the same files from output, as POSIX paths", async () => {
    const stylesheet = `@import "./reset.css";.a{background:url(img/a.png)}.b{background:url(/b.png)}`;
    const sources = [css("src/vendor/widgets.css", { text: stylesheet })];
    const files = [page('<b class="a b">')];

    const { css: moved } = await build({ sources }, { files, output: "dist/app.css" });
    const { css: kept } = await build({ sources }, { files });

    expect(moved).toContain('@import "../src/vendor/reset.css";');
    expect(moved).toContain("url(../src/vendor/img/a.png)");
    expect(moved).toContain("url(/b.png)");
    expect(kept).toContain("url(img/a.png)");
  });

  it("reads a file by the language its path names, and with the config's readers", async () => {
    const { css: trimmed } = await build(
      {
        sources: [css("app.css", { text: ".primary{a:b}.btn{a:b}.ts{a:b}" })],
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
    await expect(build({ sources: [css("a.css", { text: ".a{}" })] }, { files } as never)).rejects.toThrow(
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
      build({ sources: [css("a.css", { text: ".a{}" })] }, { files: [page("")], ...option } as never),
    ).rejects.toThrow(new TypeError(message));
  });

  it("refuses a config that names content, which it cannot read", async () => {
    await expect(
      build({ sources: [css("a.css", { text: ".a{}" })], content: ["*.html"] }, { files: [page("")] }),
    ).rejects.toThrow(
      "build(): content in the config names files to read, which the browser cannot; pass their text as files.",
    );
  });

  it("refuses a string in sources, which names a file to read", async () => {
    // @ts-expect-error -- the type refuses it too, for a caller that checks types
    await expect(build({ sources: ["app.css"] }, { files: [page("")] })).rejects.toThrow(
      new TypeError('build(): sources names "app.css", a file the browser cannot read; pass css("app.css", { text }).'),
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

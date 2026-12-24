import { describe, expect, it } from "vitest";

import { build, css } from "./browser.ts";
import { NOTHING } from "./core/claims.ts";
import { Engine } from "./core/engine.ts";
import { posix } from "./core/paths.ts";
import { CssFile } from "./core/stylesheet.ts";
import { classSelector } from "./preset/index.ts";

async function keptOf(
  stylesheet: string,
  files: readonly { path: string; text: string }[],
  keep: readonly (string | RegExp)[] = [],
) {
  const { report } = await build({ stylesheets: [css("app.css", { text: stylesheet })], keep }, { files });

  return report.kept;
}

describe("the report's kept selectors", () => {
  it("keeps marked at-rules, variables and their dependencies through dropUnreferenced", async () => {
    const text =
      ":root{--base:red;--gone:0}" +
      "/* frisket keep */ @keyframes swivel{to{color:var(--base)}}" +
      "/* frisket keep start */" +
      '@property --tone{syntax:"<color>";inherits:false;initial-value:red}' +
      "@media print{.print{--brand:var(--base)}@font-face{font-family:Brand;src:url(font.woff)}}" +
      "/* frisket keep end */ @keyframes gone{to{opacity:0}}";
    const result = await build(
      { stylesheets: [css("app.css", { text })] },
      { files: [{ path: "page.html", text: "<p/>" }] },
    );

    expect(result.report.unreferenced).toEqual([
      { kind: "property", name: "--gone" },
      { kind: "keyframes", name: "gone" },
    ]);
    expect(result.css).toContain("@keyframes swivel");
    expect(result.css).toContain("--base:red");
    expect(result.css).toContain("@property --tone");
    expect(result.css).toContain("--brand:var(--base)");
    expect(result.css).toContain("@font-face");
  });

  it("keeps only selectors left after a custom property empties a nested rule", async () => {
    const kept = await keptOf(".card{& .title{--unused:red}}.card{color:blue}", [
      { path: "page.html", text: '<div class="card title"></div>' },
    ]);

    expect(kept.map(({ selector }) => selector)).toEqual([".card"]);
  });

  it("attributes each repeated selector to its own keep comment or file", async () => {
    const kept = await keptOf(
      "/* frisket keep */.card{color:red}.card{color:blue}\n/* frisket keep */.card{color:green}",
      [{ path: "page.html", text: '<div class="card"></div>' }],
    );

    expect(kept.map(({ keptBy }) => keptBy)).toEqual([
      "/* frisket keep */ at app.css:1",
      null,
      "/* frisket keep */ at app.css:2",
    ]);
  });

  it.each([
    [classSelector("2xl:flex"), classSelector("2xl:flex")],
    [String.raw`#\32 xl`, "#\\000032\txl"],
    [".abc", ".\\61\r\nbc"],
    [".abc", ".\\61\fbc"],
    [".abc", ".\\61\nbc"],
    [".abc", ".\\61 bc"],
    ["#abc", "#\\61 {bc,de}"],
    [".abc .child", ".\\61 bc *"],
  ])("keeps %s when a hex escape in %j ends in whitespace", async (selector, entry) => {
    const kept = await keptOf(selector + "{color:red}", [{ path: "page.html", text: "<p>Hi</p>" }], [entry]);

    expect(kept.map((rule) => rule.selector)).toEqual([selector]);
  });

  it.each([".\\32  xl", ".\\32 xl .other", ".\\\\32 xl"])(
    "rejects a second name after an escape in %j",
    async (entry) => {
      await expect(keptOf(".a{color:red}", [{ path: "page.html", text: "<p>Hi</p>" }], [entry])).rejects.toThrow(
        "is not one element",
      );
    },
  );

  it("name each name a selector needed, with the first file that shows it and how many more", async () => {
    const kept = await keptOf(".card { margin: 0 }\n.btn.primary { color: blue }\n.gone { color: red }", [
      { path: "a.html", text: '<b class="btn">' },
      { path: "b.html", text: '<i class="primary card">' },
      { path: "views/c.html", text: '<i class="btn primary">' },
    ]);

    expect(kept).toEqual([
      { source: "app.css", selector: ".card", keptBy: null, names: [{ name: ".card", reason: "from b.html" }] },
      {
        source: "app.css",
        selector: ".btn.primary",
        keptBy: null,
        names: [
          { name: ".btn", reason: "from a.html and 1 more file" },
          { name: ".primary", reason: "from b.html and 1 more file" },
        ],
      },
    ]);
  });

  it("name the keep entry that supplies a name no file shows", async () => {
    const kept = await keptOf(
      ".gone { margin: 0 }\n.prose p { margin: 1em }\ndialog { padding: 0 }",
      [{ path: "a.html", text: "<p></p>" }],
      [/^gone$/, ".prose *", "dialog"],
    );

    expect(kept).toEqual([
      { source: "app.css", selector: ".gone", keptBy: null, names: [{ name: ".gone", reason: "from keep /^gone$/" }] },
      {
        source: "app.css",
        selector: ".prose p",
        keptBy: null,
        names: [
          { name: ".prose", reason: 'from keep ".prose *"' },
          { name: "p", reason: "from a.html" },
        ],
      },
      {
        source: "app.css",
        selector: "dialog",
        keptBy: null,
        names: [{ name: "dialog", reason: 'from keep "dialog"' }],
      },
    ]);
  });

  it("name the frisket keep comment that kept a rule, with its line", async () => {
    const kept = await keptOf(".a { margin: 0 }\n/* frisket keep */\n.x { color: red }", [
      { path: "a.html", text: "<b>" },
    ]);

    expect(kept).toEqual([{ source: "app.css", selector: ".x", keptBy: "/* frisket keep */ at app.css:2", names: [] }]);
  });

  it("list no name for a rule that needs none, and say why html and [open] need no file", async () => {
    const kept = await keptOf("* { margin: 0 }\n:root { color: red }\nhtml { color: red }\n[open] { color: red }", [
      { path: "a.html", text: "<b>" },
    ]);

    expect(kept).toEqual([
      { source: "app.css", selector: "*", keptBy: null, names: [] },
      { source: "app.css", selector: ":root", keptBy: null, names: [] },
      { source: "app.css", selector: "html", keptBy: null, names: [{ name: "html", reason: "is on every page" }] },
      {
        source: "app.css",
        selector: "[open]",
        keptBy: null,
        names: [{ name: "[open]", reason: "is set by the browser" }],
      },
    ]);
  });

  it("say an element rule stayed since the project renders components", async () => {
    const kept = await keptOf(".card a { color: inherit }", [
      { path: "page.tsx", text: 'export default () => <Link className="card" href="/" />;' },
    ]);

    expect(kept).toEqual([
      {
        source: "app.css",
        selector: ".card a",
        keptBy: null,
        names: [
          { name: ".card", reason: "from page.tsx" },
          {
            name: "a",
            reason: "kept, since the project renders markup frisket does not read, as <Link>, which may hold it",
          },
        ],
      },
    ]);
  });

  it("list a selector each time a rule writes it, a nested one as written", async () => {
    const kept = await keptOf(".card { & .title { margin: 0 } }\n.card { color: red }", [
      { path: "a.html", text: '<b class="card title">' },
    ]);

    expect(kept.map(({ selector }) => selector)).toEqual([".card", "& .title", ".card"]);
    expect(kept[1]!.names).toEqual([
      { name: ".card", reason: "from a.html" },
      { name: ".title", reason: "from a.html" },
    ]);
  });
});

describe("Engine", () => {
  it("tells what kept each selector only when asked, for a report", async () => {
    const sheet = new CssFile("app.css", { resolved: "/app.css", readText: () => ".card{margin:0}", paths: posix });
    const engine = new Engine({
      sources: [sheet],
      keep: NOTHING,
      kinds: new Set(),
      host: { paths: posix, realPath: (file) => file, fileOf: () => undefined },
    });

    await engine.load();
    engine.use({
      classes: new Set(["card"]),
      names: new Set(),
      modules: new Map(),
      built: new Map(),
      files: [["/views/a.html", { tokens: new Set(["card"]), names: new Set() }]],
    });

    expect((await engine.emit([{ source: sheet }], { isNoting: true })).report.kept).toEqual([]);
    expect((await engine.emit([{ source: sheet }], { explaining: { cwd: "/" } })).report.kept).toEqual([
      { source: "app.css", selector: ".card", keptBy: null, names: [{ name: ".card", reason: "from views/a.html" }] },
    ]);
  });
});

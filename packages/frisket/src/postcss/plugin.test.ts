import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire, SourceMap } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { walkProject } from "@codenhub/file-scanner";
import type * as Postcss from "postcss";
import type { AcceptedPlugin } from "postcss";
import { compile, NodePackageImporter } from "sass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parse, purge, serialize } from "../preset/index.ts";
import { type Config, css as cssFile, type Source } from "../source.ts";
import { growth, MAX_GROWTH } from "../test-utils.ts";
import { frisket } from "./plugin.ts";
import { inliner } from "./test-utils.ts";

// Walked as before, and counted, so a test can tell how often the project was walked.
vi.mock(import("@codenhub/file-scanner"), async (actual) => {
  const scanner = await actual();

  return { ...scanner, walkProject: vi.fn(scanner.walkProject) };
});

/* CI runs this suite against other PostCSS releases installed under this name
   (`.github/workflows/postcss.yml`). */
const postcss = ((await import(process.env.POSTCSS_UNDER_TEST ?? "postcss")) as typeof Postcss).default;

let project: string;
let cwd: string;

beforeEach(async () => {
  // As the system resolves it, so a Windows 8.3 short name in the temporary folder does not differ from what the plugin reports.
  project = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-postcss-")));
  // The plugin reads the working directory.
  cwd = process.cwd();
  process.chdir(project);
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(project, { recursive: true, force: true, maxRetries: 5 });
});

/* A package's source that replaces its imports: `fixture-kit`, its complete
   stylesheet, and `fixture-kit/extra`, an entry of its own. */
const KIT = ".btn{color:red}.card{color:blue}";
const EXTRA = ".badge{color:gray}.chip{color:black}";

function kit(): Source {
  const classes = new Set(["btn", "card", "badge", "chip"]);

  return {
    name: "fixture-kit",
    delivery: { replaces: ["fixture-kit", "fixture-kit/extra"] },
    isClass: (word) => classes.has(word),
    css: (found, entry) => serialize(purge(parse(entry === "fixture-kit/extra" ? EXTRA : KIT), found)),
  };
}

// A package's source with a stylesheet of its own, after `fixture-marks`: a rule for each `mk-` class found.
function marks(): Source {
  return {
    name: "fixture-marks",
    delivery: { module: "virtual:marks.css", after: "fixture-marks" },
    isClass: (word) => /^mk-[a-z]+$/.test(word),
    css: (found) =>
      [...found]
        .toSorted()
        .map((name) => `.${name}{content:"${name.slice(3)}"}`)
        .join(""),
  };
}

async function writeFiles(files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(project, name);

    // oxlint-disable-next-line no-await-in-loop -- a handful of small files
    await mkdir(path.dirname(file), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await writeFile(file, text);
  }
}

// The stylesheet `from` as the plugin leaves it, with the messages it reported.
async function run(css: string, config: Config, from = path.join(project, "src", "app.css")) {
  return postcss([frisket(config)]).process(css, { from });
}

describe("frisket/postcss: an import a source replaces", () => {
  it("stops a later replacement from putting a nested import after rules", async () => {
    await writeFiles({
      "index.html": '<div class="page"></div>',
      "src/base.css": ".page{display:flex}",
      "src/theme.css": '@import "./reset.css";.page{color:blue}',
      "src/reset.css": "body{margin:0}",
    });

    await expect(
      run('@import "./base.css";@import "./theme.css";', { stylesheets: ["src/base.css", "src/theme.css"] }),
    ).rejects.toThrow(/theme\.css.*reset\.css.*base\.css.*ignored/);
  });

  it("becomes the CSS the source writes for the classes the project's files name", async () => {
    await writeFiles({ "index.html": `<button class="btn">Save</button>` });

    const { css } = await run(`@import "fixture-kit";\n.own{color:teal}`, { presets: [kit()] });

    expect(css).toBe(`.btn{color:red}\n.own{color:teal}`);
  });

  it("becomes each entry's own CSS, named by a string or a url()", async () => {
    await writeFiles({ "index.html": `<button class="btn chip">Save</button>` });

    const { css } = await run(`@import url(fixture-kit);@import 'fixture-kit/extra';`, { presets: [kit()] });

    expect(css).toBe(`.btn{color:red}.chip{color:black}`);
  });

  it("becomes the source's CSS where Parcel's npm: prefix names the package", async () => {
    await writeFiles({ "index.html": `<button class="btn">Save</button>` });

    expect((await run(`@import "npm:fixture-kit";`, { presets: [kit()] })).css).toBe(".btn{color:red}");
  });

  it("may follow other imports, which it leaves for postcss-import", async () => {
    await writeFiles({ "index.html": `<button class="btn">Save</button>` });

    const { css } = await run(`@import "./base.css";\n@import "fixture-kit";`, { presets: [kit()] });

    expect(css).toBe(`@import "./base.css";\n.btn{color:red}`);
  });

  it("fails naming an import that follows it, which would be ignored after its rules", async () => {
    await expect(run(`@import "fixture-kit";\n@import "./base.css";`, { presets: [kit()] })).rejects.toThrow(
      `frisket/postcss: @import "./base.css" follows @import "fixture-kit", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "fixture-kit".`,
    );
  });

  it("fails naming an import with conditions, whose rules it cannot wrap", async () => {
    await expect(run(`@import "fixture-kit" layer(vendor);`, { presets: [kit()] })).rejects.toThrow(
      `frisket/postcss: @import "fixture-kit" has conditions (layer(vendor)), which frisket cannot keep; import it plainly.`,
    );
  });

  it("leaves a stylesheet that imports no source alone, reading no file", async () => {
    const input = `@import "./base.css";\n.own{color:teal}`;
    const result = await run(input, { presets: [kit()], content: ["templates/*.html"] });

    expect(result.css).toBe(input);
    expect(result.messages).toEqual([]);
  });
});

describe("frisket/postcss: scan", () => {
  it("reads the project's files and content's together by default", async () => {
    await writeFiles({ "index.html": '<p class="btn">', "shared/page.html": '<p class="card">' });
    await writeFile(path.join(project, ".gitignore"), "shared/\n");

    const { css } = await run(`@import "fixture-kit";`, { presets: [kit()], content: ["shared/*.html"] });

    expect(css).toBe(".btn{color:red}.card{color:blue}");
  });

  it("with scan: false, reads only the files content names", async () => {
    await writeFiles({ "index.html": '<p class="btn">', "shared/page.html": '<p class="card">' });

    const { css } = await run(`@import "fixture-kit";`, { presets: [kit()], content: ["shared/*.html"], scan: false });

    expect(css).toBe(".card{color:blue}");
  });

  it("with scan: false and no content, fails naming content", async () => {
    await expect(run(`@import "fixture-kit";`, { presets: [kit()], scan: false })).rejects.toThrow(
      'frisket/postcss: the configuration: scan is false, so only content is read, and it names no file; list the files to read, as in content: ["src/**/*.html"], or remove scan: false.',
    );
  });
});

describe("frisket/postcss: a plain stylesheet", () => {
  const WIDGETS = ".widget{color:red}.gadget{color:blue}";

  it("warns where an unclosed block opened and keeps its declarations", async () => {
    await writeFiles({ "index.html": '<p class="widget">Hi</p>', "src/widgets.css": "\n.widget{color:red" });

    const result = await run('@import "./widgets.css";', { stylesheets: [cssFile("src/widgets.css")] });

    expect(result.css).toBe("\n.widget{color:red}");
    expect(result.warnings().map(({ plugin, text }) => [plugin, text])).toEqual([
      ["frisket", "src/widgets.css:2: a block opened here is never closed; frisket closed it at the end of the file."],
    ]);
  });

  it("keeps a rule after a keep comment, and warns where a keep start has no end", async () => {
    await writeFiles({
      "index.html": "<p>Hi</p>",
      "src/widgets.css": "/* frisket keep */.tip{color:red}.gone{color:blue}\n/* frisket keep start */\n.toast{a:b}",
    });

    const result = await run('@import "./widgets.css";', { stylesheets: [cssFile("src/widgets.css")] });

    expect(result.css).toContain(".tip{color:red}");
    expect(result.css).toContain(".toast{a:b}");
    expect(result.css).not.toContain(".gone");
    expect(result.warnings().map(({ plugin, text }) => [plugin, text])).toEqual([
      [
        "frisket",
        "src/widgets.css:2: /* frisket keep start */ has no end; frisket kept every rule after it to the end of its block.",
      ],
    ]);
  });

  it("warns once which classes a file builds at runtime lost their rules", async () => {
    await writeFiles({
      "index.html": '<p class="widget">Hi</p>',
      "src/size.js": "export const size = (s) => `size-${s}`;",
      "src/widgets.css": ".widget{color:red}.size-sm{color:blue}.size-lg{color:tan}",
    });

    const plugin = frisket({ stylesheets: [cssFile("src/widgets.css")] });
    const first = await postcss([plugin]).process('@import "./widgets.css";', {
      from: path.join(project, "src", "app.css"),
    });
    const second = await postcss([plugin]).process('@import "./widgets.css";', {
      from: path.join(project, "src", "app.css"),
    });

    expect(first.warnings().map(({ plugin, text }) => [plugin, text])).toEqual([
      [
        "frisket",
        'src/size.js builds class names that start with "size-" at runtime, and no file writes .size-lg, .size-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".size-{lg,sm}".',
      ],
    ]);
    expect(second.warnings()).toEqual([]);
  });

  it("says no rules of a class built at runtime were dropped from a listed stylesheet the run did not trim", async () => {
    await writeFiles({
      "index.html": '<p class="app">Hi</p>',
      "src/size.js": "export const size = (s) => `size-${s}`;",
      "src/widgets.css": ".widget{color:red}.size-sm{color:blue}.size-lg{color:tan}",
      "src/app.css": ".app{color:red}",
    });

    // `app.css` is trimmed; `widgets.css`, imported by nothing, is not.
    const plugin = frisket({ stylesheets: [cssFile("src/widgets.css"), cssFile("src/app.css")] });
    const result = await postcss([plugin]).process(".app{color:red}", { from: path.join(project, "src", "app.css") });

    expect(result.warnings().filter(({ text }) => text.includes("at runtime"))).toEqual([]);
  });

  it("maps rules and declarations to the original file after trimming and rebasing", async () => {
    const original =
      ".unused{\n  color:red\n}\n  .widget{background:url(./badge.svg);--unused:0;color:blue}.widget{color:tan}";

    await writeFiles({ "index.html": '<p class="widget"></p>', "src/vendor/widgets.css": original });

    const result = await postcss([
      frisket({ stylesheets: [cssFile("src/vendor/widgets.css")], dropUnreferenced: true }),
    ]).process('@import "./vendor/widgets.css";', {
      from: path.join(project, "src/app.css"),
      to: path.join(project, "out.css"),
      map: { inline: false },
    });
    const map = new SourceMap(JSON.parse(result.map.toString()));
    const line = result.css.split("\n").findIndex((text) => text.includes(".widget"));
    const generated = result.css.split("\n")[line]!;

    expect(generated).toContain("url(./vendor/badge.svg);color:blue");
    expect(result.css).not.toContain(".unused");
    for (const start of [".widget{background", "color:blue", ".widget{color:tan"]) {
      expect(map.findEntry(line, generated.indexOf(start))).toMatchObject({
        originalSource: "src/vendor/widgets.css",
        originalLine: 3,
        originalColumn: original.split("\n")[3]!.indexOf(start),
      });
    }
    expect(result.map.toJSON().sourcesContent).toContain(original);
  });

  it("maps the listed file it trims in place to that file's original lines", async () => {
    const original =
      ".unused{\n  color:red\n}\n  .widget{background:url(./badge.svg);--unused:0;color:blue}.widget{color:tan}";

    await writeFiles({ "index.html": '<p class="widget"></p>', "src/app.css": original });

    const result = await postcss([frisket({ stylesheets: [cssFile("src/app.css")], dropUnreferenced: true })]).process(
      original,
      { from: path.join(project, "src/app.css"), to: path.join(project, "out.css"), map: { inline: false } },
    );
    const map = new SourceMap(JSON.parse(result.map.toString()));
    const lines = result.css.split("\n");

    expect(result.css).not.toContain(".unused");
    expect(result.css).not.toContain("--unused");
    for (const start of [".widget{background", "color:blue", ".widget{color:tan"]) {
      const line = lines.findIndex((text) => text.includes(start));

      expect(map.findEntry(line, lines[line]!.indexOf(start))).toMatchObject({
        originalSource: "src/app.css",
        originalLine: 3,
        originalColumn: original.split("\n")[3]!.indexOf(start),
      });
    }
    expect(result.map.toJSON().sourcesContent).toContain(original);
  });

  it("maps a listed file and the listed stylesheet it imports each to its own lines", async () => {
    const app = '@import "./vendor/widgets.css";\n.unused{margin:0}\n.page{color:var(--accent)}';
    const widgets = ":root{--unused:red;--accent:teal}\n.gadget{color:red}\n.widget{color:blue}";

    await writeFiles({
      "index.html": '<p class="page widget"></p>',
      "src/app.css": app,
      "src/vendor/widgets.css": widgets,
    });

    const result = await postcss([
      frisket({ stylesheets: [cssFile("src/app.css"), cssFile("src/vendor/widgets.css")], dropUnreferenced: true }),
    ]).process(app, {
      from: path.join(project, "src/app.css"),
      to: path.join(project, "out.css"),
      map: { inline: false },
    });
    const map = new SourceMap(JSON.parse(result.map.toString()));
    const lines = result.css.split("\n");
    const expected = [
      ["--accent:teal", "src/vendor/widgets.css", widgets],
      [".widget{color:blue}", "src/vendor/widgets.css", widgets],
      [".page{color", "src/app.css", app],
    ] as const;

    expect(result.css).not.toMatch(/unused|gadget/);
    for (const [start, originalSource, original] of expected) {
      const line = lines.findIndex((text) => text.includes(start));
      const originalLine = original.split("\n").findIndex((text) => text.includes(start));

      expect(map.findEntry(line, lines[line]!.indexOf(start))).toMatchObject({
        originalSource,
        originalLine,
        originalColumn: original.split("\n")[originalLine]!.indexOf(start),
      });
    }
  });

  it("maps the end of each rule it writes to that rule's closing brace in the original file", async () => {
    const original = ".unused{color:red}\n  .widget{color:blue}\n.widget{color:tan}";

    await writeFiles({ "index.html": '<p class="widget"></p>', "src/vendor/widgets.css": original });

    const result = await postcss([frisket({ stylesheets: [cssFile("src/vendor/widgets.css")] })]).process(
      '@import "./vendor/widgets.css";',
      { from: path.join(project, "src/app.css"), to: path.join(project, "out.css"), map: { inline: false } },
    );
    const map = new SourceMap(JSON.parse(result.map.toString()));
    const lines = result.css.split("\n");
    const originals = original.split("\n");

    for (const rule of [".widget{color:blue}", ".widget{color:tan}"]) {
      const line = lines.findIndex((text) => text.includes(rule));
      const originalLine = originals.findIndex((text) => text.includes(rule));

      expect(map.findEntry(line, lines[line]!.indexOf(rule) + rule.length - 1)).toMatchObject({
        originalSource: "src/vendor/widgets.css",
        originalLine,
        originalColumn: originals[originalLine]!.indexOf(rule) + rule.length - 1,
      });
    }
  });

  it("trims the file PostCSS processes and watches the templates it read", async () => {
    await writeFiles({ "templates/page.html": '<p class="widget"></p>', "src/app.css": WIDGETS });
    const from = path.join(project, "src", "app.css");
    const { css, messages } = await run(WIDGETS, {
      stylesheets: [cssFile("./src/app.css")],
      content: ["templates/*.html"],
    });

    expect(css).toBe(".widget{color:red}");
    // `src` too: dropUnreferenced reads the project's stylesheets for what they mention.
    expect(messages).toEqual([
      { type: "dir-dependency", plugin: "frisket", dir: path.join(project, "templates"), glob: "**/*", parent: from },
      { type: "dir-dependency", plugin: "frisket", dir: path.join(project, "src"), glob: "**/*", parent: from },
    ]);
  });

  it("writes a preset without a delivery at the top of the first listed stylesheet, after its statements", async () => {
    await writeFiles({ "templates/page.html": '<p class="widget mt-4"></p>', "src/app.css": WIDGETS });
    const { css } = await run(`@layer a,b;${WIDGETS}`, {
      stylesheets: [cssFile("./src/app.css")],
      presets: [{ name: "app", rules: [{ name: "mt-4", css: "margin-top:1rem" }] }],
      content: ["templates/*.html"],
    });

    expect(css).toBe("@layer a,b;.mt-4{margin-top:1rem}.widget{color:red}");
  });

  it("fails naming the preset without a delivery when it lists no stylesheet to write it with", () => {
    expect(() => frisket({ presets: [{ name: "app", rules: [] }] })).toThrow(
      /^frisket\/postcss: the preset app has no delivery, so its CSS is written with the first stylesheet, and stylesheets lists none; /,
    );
  });

  it("leaves an unlisted file of the same name alone without scanning the project", async () => {
    await writeFiles({ "vendor/app.css": WIDGETS, "src/app.css": WIDGETS });

    const { css, messages } = await run(WIDGETS, { stylesheets: [cssFile("vendor/app.css")], content: ["missing/*"] });

    expect(css).toBe(WIDGETS);
    expect(messages).toEqual([]);
  });

  it("judges the rules an earlier plugin left, keeping relative paths and what keep names", async () => {
    await writeFiles({ "src/app.css": WIDGETS, "index.html": '<p class="added"></p>' });
    const earlier: AcceptedPlugin = {
      postcssPlugin: "fixture-earlier",
      Once(root) {
        root.append(".added{background:url(badge.svg)}table{margin:0}");
      },
    };

    const { css } = await postcss([
      earlier,
      frisket({ stylesheets: [cssFile("src/app.css")], keep: [".gadget"] }),
    ]).process(WIDGETS, { from: path.join(project, "src", "app.css") });

    expect(css).toBe(".gadget{color:blue}.added{background:url(badge.svg)}");
  });

  it("trims a listed file and its listed import once each, judging references and reporting drops together", async () => {
    const app = '@import "./vendor/widgets.css";.page{color:var(--accent)}.unused{margin:0}';
    await writeFiles({
      "index.html": '<p class="page widget"></p>',
      "src/app.css": app,
      "src/vendor/widgets.css":
        ":root{--accent:teal;--unused:red}.widget{background:url(./badge.svg)}.gadget{color:red}",
    });

    const { css } = await run(app, {
      stylesheets: [cssFile("src/app.css"), cssFile("src/vendor/widgets.css")],
      dropUnreferenced: true,
      report: "report.json",
    });

    expect(css).toBe(":root{--accent:teal}.widget{background:url(./vendor/badge.svg)}.page{color:var(--accent)}");
    const report = JSON.parse(await readFile(path.join(project, "report.json"), "utf8"));

    expect(report.selectors).toHaveLength(2);
    expect(report.selectors).toContainEqual({ source: "src/app.css", selector: ".unused", missing: [".unused"] });
    expect(report.selectors).toContainEqual({
      source: "src/vendor/widgets.css",
      selector: ".gadget",
      missing: [".gadget"],
    });
    expect(report.summary).toBe("Dropped 2 selectors and 1 custom property.");
  });

  it("trims each of two stylesheets run at once with its own text, as a bundler runs them", async () => {
    const app = '@import "./vendor/widgets.css";';
    await writeFiles({
      "index.html": '<p class="widget"></p>',
      "src/app.css": app,
      "src/vendor/widgets.css": ".widget{color:red}.gadget{color:red}",
    });
    const plugin = frisket({ stylesheets: [cssFile("src/vendor/widgets.css")] });
    const processor = postcss([plugin]);

    // The listed file as an earlier plugin left it, and the stylesheet that imports it as it reads on disk.
    const [own, importer] = await Promise.all([
      processor.process(".widget{color:blue}.gadget{color:blue}", {
        from: path.join(project, "src", "vendor", "widgets.css"),
      }),
      processor.process(app, { from: path.join(project, "src", "app.css") }),
    ]);

    expect(own.css).toBe(".widget{color:blue}");
    expect(importer.css).toBe(".widget{color:red}");
  });

  it("is trimmed where a stylesheet imports it, by a path relative to that stylesheet", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });

    const { css } = await run(`@import "./vendor/widgets.css";`, { stylesheets: [cssFile("src/vendor/widgets.css")] });

    expect(css).toBe(`.widget{color:red}`);
  });

  it("is wrapped in the conditions of the import that reaches it, as a browser applies them", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });
    const stylesheets = [cssFile("src/vendor/widgets.css")];

    const { css: layered } = await run(`@import "./vendor/widgets.css" layer(vendor);\n.own{}`, { stylesheets });
    const { css: all } = await run(
      `@import url(./vendor/widgets.css) layer supports(display: grid) screen and (min-width: 40em);`,
      { stylesheets },
    );

    expect(layered).toBe(`@layer vendor{.widget{color:red}}\n.own{}`);
    expect(all).toBe(`@media screen and (min-width: 40em){@supports (display: grid){@layer{.widget{color:red}}}}`);
  });

  it("reads what an import names and its conditions, with spaces inside url() and layer()", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });
    const stylesheets = [cssFile("src/vendor/widgets.css")];

    const { css: quoted } = await run(`@import url( "./vendor/widgets.css" ) layer( base ) print ;`, { stylesheets });
    const { css: bare } = await run(`@import url(\t./vendor/widgets.css\n) layer(\n) supports(display: grid);`, {
      stylesheets,
    });

    expect(quoted).toBe(`@media print{@layer base{.widget{color:red}}}`);
    expect(bare).toBe(`@supports (display: grid){@layer{.widget{color:red}}}`);
  });

  it("reads an import's url() past a long run of whitespace in linear time", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });
    const stylesheets = [cssFile("src/vendor/widgets.css")];

    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth(async (scale) => {
        const spaces = space.repeat(12_500 * scale);
        const { css } = await run(`@import url("./vendor/widgets.css"${spaces}x);`, { stylesheets });

        expect(css).toBe(`@import url("./vendor/widgets.css"${spaces}x);`);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 60_000);

  it("reads an import's layer past long runs of whitespace in linear time", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });
    const stylesheets = [cssFile("src/vendor/widgets.css")];

    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth(async (scale) => {
        const spaces = space.repeat(12_500 * scale);
        const { css } = await run(`@import "./vendor/widgets.css" layer(${spaces}vendor${spaces}x${spaces});`, {
          stylesheets,
        });

        expect(css).toBe(`@layer vendor${spaces}x{.widget{color:red}}`);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 60_000);

  it("fails naming an import with conditions around a stylesheet that keeps an @import, which cannot stand in a block", async () => {
    await writeFiles({ "src/vendor/widgets.css": `@import "./reset.css";${WIDGETS}` });

    await expect(
      run(`@import "./vendor/widgets.css" layer(vendor);`, { stylesheets: [cssFile("src/vendor/widgets.css")] }),
    ).rejects.toThrow(
      `frisket/postcss: @import "./vendor/widgets.css" has conditions (layer(vendor)), which frisket cannot write around the @import "./vendor/reset.css" it holds; import it plainly.`,
    );
  });

  it("keeps its relative paths reaching the same files from the stylesheet that imports it", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `@import "./reset.css";.widget{background:url(./badge.svg)}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, { stylesheets: [cssFile("src/vendor/widgets.css")] });

    expect(css).toBe(`@import "./vendor/reset.css";.widget{background:url(./vendor/badge.svg)}`);
  });

  it("drops the rules of an element, id, or attribute no file shows", async () => {
    await writeFiles({
      "index.html": `<main id="app" data-state="open"><p class="widget">Hi</p></main>`,
      "src/vendor/widgets.css": `${WIDGETS}main{margin:0}table{margin:0}#app,#nav{color:red}[data-state],[data-theme]{color:blue}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, { stylesheets: [cssFile("src/vendor/widgets.css")] });

    expect(css).toBe(`.widget{color:red}main{margin:0}#app{color:red}[data-state]{color:blue}`);
  });

  it("keeps what keep names though no file shows it", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `${WIDGETS}table{margin:0}#app,#nav{color:red}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      keep: [".gadget", "table", "#app"],
    });

    expect(css).toBe(`.widget{color:red}.gadget{color:blue}table{margin:0}#app{color:red}`);
  });

  it("reads a file with the reader languages maps its ending to", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "views/gadget.pug": "aside\n",
      "src/vendor/widgets.css": WIDGETS,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      languages: { ".pug": () => ({ classes: ["gadget"], elements: [], ids: [], attributes: [] }) },
    });

    expect(css).toBe(WIDGETS);
  });

  it("keeps the classes braces give, and everything inside a name followed by *", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `${WIDGETS}.gap-x{margin:0}.gap-y{margin:1px}.gap-z{margin:2px}.cms td .cell{color:red}.cms+aside{color:blue}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      keep: [".gap-{x,y}", ".cms *"],
    });

    expect(css).toBe(`.widget{color:red}.gap-x{margin:0}.gap-y{margin:1px}.cms td .cell{color:red}`);
  });

  it("keeps each class and name a keep pattern matches", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `${WIDGETS}.gizmo{color:green}[data-gadget]{margin:0}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      keep: [/gadget/],
    });

    expect(css).toBe(`.widget{color:red}.gadget{color:blue}[data-gadget]{margin:0}`);
  });

  it("drops, with dropUnreferenced, the custom properties and keyframes nothing reads, a project stylesheet included", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/theme.css": `.banner{color:var(--accent)}`,
      "src/vendor/widgets.css": `:root{--accent:teal;--unused:red}.widget{animation:pulse 1s}@keyframes pulse{to{opacity:0}}@keyframes gone{to{opacity:1}}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      dropUnreferenced: true,
    });

    expect(css).toBe(`:root{--accent:teal}.widget{animation:pulse 1s}@keyframes pulse{to{opacity:0}}`);
  });

  it("keeps, with dropUnreferenced, the keyframes a plain word in keep names", async () => {
    await writeFiles({
      "index.html": `<p>Hi</p>`,
      "src/vendor/widgets.css": `@keyframes pulse{to{opacity:0}}@keyframes gone{to{opacity:1}}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      keep: ["pulse"],
      dropUnreferenced: true,
    });

    expect(css).toBe(`@keyframes pulse{to{opacity:0}}`);
  });

  it("drops, with dropUnreferenced listing kinds, only what nothing reads of those kinds", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `:root{--unused:red}.widget{color:red}@keyframes gone{to{opacity:1}}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      dropUnreferenced: ["keyframes"],
    });

    expect(css).toBe(`:root{--unused:red}.widget{color:red}`);
  });

  it("keeps, with dropUnreferenced, what a listed stylesheet processed in another run reads", async () => {
    const tokens =
      ":root{--accent:teal;--unused:red}@keyframes pulse{to{opacity:0}}@keyframes gone{to{opacity:1}}" +
      '@font-face{font-family:"Brand Sans";src:url(./brand.woff2)}@font-face{font-family:Lost;src:url(./lost.woff2)}';
    const app = '.page{color:var(--accent);animation:pulse 1s;font-family:"Brand Sans"}';

    await writeFiles({ "index.html": '<p class="page">Hi</p>', "src/tokens.css": tokens, "src/app.css": app });
    const processor = postcss([
      frisket({ stylesheets: [cssFile("src/tokens.css"), cssFile("src/app.css")], dropUnreferenced: true }),
    ]);

    // Each in a run of its own, as a bundler processes two stylesheets a script imports.
    const own = await processor.process(tokens, { from: path.join(project, "src", "tokens.css") });
    const reader = await processor.process(app, { from: path.join(project, "src", "app.css") });

    expect(own.css).toBe(
      ':root{--accent:teal}@keyframes pulse{to{opacity:0}}@font-face{font-family:"Brand Sans";src:url(./brand.woff2)}',
    );
    expect(reader.css).toBe(app);
  });

  it("rejects a dropUnreferenced that lists an unknown kind", async () => {
    await expect(
      run(`.own{color:teal}`, { presets: [kit()], dropUnreferenced: ["variables"] as never }),
    ).rejects.toThrow('dropUnreferenced holds "variables", which is not a kind');
  });

  it("writes a report of each selector dropped and the names it lacks", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `${WIDGETS}table td{margin:0}`,
    });

    await run(`@import "./vendor/widgets.css";`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      report: "out/report.json",
    });

    const report = JSON.parse(await readFile(path.join(project, "out", "report.json"), "utf8"));

    expect(report.selectors).toContainEqual({
      source: "src/vendor/widgets.css",
      selector: "table td",
      missing: ["table", "td"],
    });
    expect(report.selectors).not.toContainEqual(expect.objectContaining({ selector: ".widget" }));
    expect(report.summary).toBe(`Dropped ${report.selectors.length} selectors.`);
  });

  it("refuses to write the report over a file that is not a report", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });

    await expect(
      run(`@import "./vendor/widgets.css";`, {
        stylesheets: [cssFile("src/vendor/widgets.css")],
        report: "index.html",
      }),
    ).rejects.toThrow(/it holds something other than a report frisket wrote/);
    expect(await readFile(path.join(project, "index.html"), "utf8")).toBe(`<p class="widget">Hi</p>`);
  });

  it("reads the stylesheet again on each run, so an edit to it reaches the next", async () => {
    await writeFiles({ "index.html": `<p class="widget badge">Hi</p>`, "src/vendor/widgets.css": WIDGETS });

    const plugin = frisket({ stylesheets: [cssFile("src/vendor/widgets.css")] });
    const from = path.join(project, "src", "app.css");
    const input = `@import "./vendor/widgets.css";`;

    expect((await postcss([plugin]).process(input, { from })).css).toBe(`.widget{color:red}`);

    await writeFiles({ "src/vendor/widgets.css": ".widget{color:green}.badge{color:teal}" });

    expect((await postcss([plugin]).process(input, { from })).css).toBe(`.widget{color:green}.badge{color:teal}`);
  });

  it("leaves another stylesheet of the same name alone", async () => {
    await writeFiles({ "src/vendor/widgets.css": WIDGETS, "src/other/widgets.css": ".other{color:red}" });

    const input = `@import "./other/widgets.css";`;

    expect((await run(input, { stylesheets: [cssFile("src/vendor/widgets.css")] })).css).toBe(input);
  });
});

describe("frisket/postcss: a stylesheet compiled from Sass, Less, or Stylus", () => {
  // What postcss-loader, Next.js, or Angular hands PostCSS after Sass compiles `src/app.scss`.
  const COMPILED = ".widget{color:red}.gadget{color:blue}";

  it.each(["src/app.scss", "src/app.sass", "src/app.less", "src/app.styl"])(
    "trims %s in place, from the CSS its preprocessor hands over",
    async (name) => {
      await writeFiles({ "index.html": '<p class="widget"></p>', [name]: "$tone: red\n.widget\n  color: $tone\n" });

      const { css } = await run(COMPILED, { stylesheets: [cssFile(name)] }, path.join(project, name));

      expect(css).toBe(".widget{color:red}");
    },
  );

  // As Turbopack names it: relative to the project, which PostCSS resolves from the working directory, with `.css` added.
  it.each(["src/app.scss", "src/app.sass", "src/app.less", "src/app.styl"])(
    "trims %s in place where the build names it with .css added, a file that does not exist",
    async (name) => {
      await writeFiles({ "index.html": '<p class="widget"></p>', [name]: "" });

      const { css } = await run(COMPILED, { stylesheets: [cssFile(name)] }, `${name}.css`);

      expect(css).toBe(".widget{color:red}");
    },
  );

  it.each(["src/app.css", "src/other.scss.css"])(
    "leaves %s whole, which names no listed file with .css added",
    async (from) => {
      await writeFiles({ "index.html": '<p class="widget"></p>', "src/app.scss": "", "src/other.scss": "" });

      expect((await run(COMPILED, { stylesheets: [cssFile("src/app.scss")] }, from)).css).toBe(COMPILED);
    },
  );

  it("reads its classes from the CSS handed over in each run", async () => {
    await writeFiles({ "index.html": '<p class="widget badge"></p>', "src/app.scss": "" });
    const plugin = frisket({ stylesheets: [cssFile("src/app.scss")] });
    const from = path.join(project, "src", "app.scss");

    expect((await postcss([plugin]).process(COMPILED, { from })).css).toBe(".widget{color:red}");
    expect((await postcss([plugin]).process(`${COMPILED}.badge{color:teal}`, { from })).css).toBe(
      ".widget{color:red}.badge{color:teal}",
    );
  });

  it("replaces no import of it, which PostCSS never compiles", async () => {
    await writeFiles({ "index.html": '<p class="widget"></p>', "src/app.scss": ".widget{color:red}" });
    const input = `@import "./app.scss";\n.own{color:teal}`;

    expect(
      (await run(input, { stylesheets: [cssFile("src/app.scss")] }, path.join(project, "src", "main.css"))).css,
    ).toBe(input);
  });

  it("keeps, with dropUnreferenced, a custom property only its Sass source reads", async () => {
    const tokens = ":root{--accent:teal;--unused:red}";

    await writeFiles({
      "index.html": "<p></p>",
      "src/tokens.css": tokens,
      "src/app.scss": ".widget { color: var(--accent); }\n",
    });

    const { css } = await run(
      tokens,
      { stylesheets: [cssFile("src/tokens.css"), cssFile("src/app.scss")], dropUnreferenced: true },
      path.join(project, "src", "tokens.css"),
    );

    expect(css).toBe(":root{--accent:teal}");
  });

  describe("with @compose", () => {
    const from = () => path.join(project, "src", "app.scss");
    const md = { md: "@media (width >= 48rem){$s{$b}}" };

    // The CSS Sass compiles from `src/app.scss`, which stays on disk as Sass, as a build hands it to PostCSS.
    async function compiled(scss: string): Promise<string> {
      await writeFiles({ "index.html": '<button class="btn-save"></button>', "src/app.scss": scss });

      return compile(from(), { style: "compressed" }).css;
    }

    it("composes its own classes from the CSS handed over, never from the Sass source", async () => {
      const css = await compiled("$tone: red;\n.widget { color: $tone; }\n.btn-save { @compose widget; }\n");

      expect((await run(css, { stylesheets: [cssFile("src/app.scss")] }, from())).css).toBe(".btn-save{color:red}");
    });

    it("composes its own classes from the CSS handed over when it is not listed", async () => {
      const css = await compiled("$tone: red;\n.widget { color: $tone; }\n.btn-save { @compose widget; }\n");

      expect((await run(css, { presets: [kit()] }, from())).css).toBe(".widget{color:red}.btn-save{color:red}");
    });

    it("composes a class of its own under a variant", async () => {
      const css = await compiled("$tone: red;\n.widget { color: $tone; }\n.btn-save { @compose md:widget; }\n");

      expect(
        (await run(css, { presets: [{ ...kit(), variants: md }], stylesheets: [cssFile("src/app.scss")] }, from())).css,
      ).toBe("@media (width >= 48rem){.btn-save{color:red}}");
    });

    it("composes its own classes together, for a selector that needs both", async () => {
      const css = await compiled(
        ".button { padding: 1rem; }\n.button.is-primary { background: blue; }\n.btn-save { @compose button is-primary; }\n",
      );

      expect((await run(css, { stylesheets: [cssFile("src/app.scss")] }, from())).css).toBe(
        ".btn-save{padding:1rem}.btn-save.btn-save{background:blue}",
      );
    });
  });
});

describe("frisket/postcss: a listed stylesheet of a package", () => {
  const BOOTSTRAP = ".btn{color:red}.card{color:blue}";
  const LISTED = "./node_modules/bootstrap/dist/css/bootstrap.css";

  /* `bootstrap` as pnpm installs it: a link in `node_modules` to its folder in
     `node_modules/.pnpm`, its stylesheet named by its `style` field. */
  beforeEach(async () => {
    const store = "node_modules/.pnpm/bootstrap@5.3.9/node_modules/bootstrap";

    await writeFiles({
      "index.html": `<button class="btn">Save</button>`,
      [`${store}/package.json`]: JSON.stringify({
        name: "bootstrap",
        main: "dist/js/bootstrap.js",
        style: "dist/css/bootstrap.css",
      }),
      [`${store}/dist/css/bootstrap.css`]: BOOTSTRAP,
      [`${store}/dist/css/bootstrap-grid.css`]: ".row{display:flex}",
      [`${store}/dist/js/bootstrap.js`]: "",
      "node_modules/other/package.json": JSON.stringify({ name: "other", style: "other.css" }),
      "node_modules/other/other.css": ".other{color:gray}",
    });
    // A junction needs no privilege on Windows, and is a plain link elsewhere.
    await symlink(path.join(project, store), path.join(project, "node_modules", "bootstrap"), "junction");
  });

  it.each([
    `@import "bootstrap/dist/css/bootstrap.css";`,
    `@import 'bootstrap/dist/css/bootstrap';`,
    `@import url("bootstrap/dist/css/bootstrap.css");`,
    `@import url(bootstrap/dist/css/bootstrap.css);`,
    `@import "~bootstrap/dist/css/bootstrap.css";`,
    `@import "bootstrap";`,
    `@import "~bootstrap";`,
    `@import "npm:bootstrap/dist/css/bootstrap.css";`,
    `@import "npm:bootstrap";`,
    // As Sass leaves a plain CSS import of a `pkg:` URL for the next tool.
    `@import "pkg:bootstrap/dist/css/bootstrap.css";`,
  ])("is trimmed where a stylesheet imports it by its package: %s", async (input) => {
    expect((await run(input, { stylesheets: [LISTED] })).css).toBe(".btn{color:red}");
  });

  it("is reported as a dependency of the stylesheet that imports it, so a watching bundler runs again when it changes", async () => {
    const from = path.join(project, "src", "app.css");
    const { messages } = await run(`@import "~bootstrap";`, { stylesheets: [LISTED] }, from);

    expect(messages).toContainEqual({
      type: "dependency",
      plugin: "frisket",
      file: await realpath(path.join(project, LISTED)),
      parent: from,
    });
  });

  it("is trimmed where an import reaches it through the package's exports, by the style condition", async () => {
    await writeFiles({
      "node_modules/kit/package.json": JSON.stringify({
        name: "kit",
        exports: {
          ".": { types: "./index.d.ts", import: "./index.js", style: "./dist/kit.css" },
          "./css/*": { style: "./dist/*" },
        },
      }),
      "node_modules/kit/index.js": "",
      "node_modules/kit/dist/kit.css": BOOTSTRAP,
    });

    const stylesheets = ["./node_modules/kit/dist/kit.css"];

    expect((await run(`@import "kit";`, { stylesheets })).css).toBe(".btn{color:red}");
    expect((await run(`@import "kit/css/kit.css";`, { stylesheets })).css).toBe(".btn{color:red}");
  });

  it("is resolved from the importing stylesheet's folder, as the nearest node_modules holds the package", async () => {
    await writeFiles({
      "app/node_modules/bootstrap/package.json": JSON.stringify({ name: "bootstrap", style: "bootstrap.css" }),
      "app/node_modules/bootstrap/bootstrap.css": ".nested{color:red}",
    });

    const input = `@import "bootstrap";`;
    const from = path.join(project, "app", "src", "app.css");

    expect((await run(input, { stylesheets: [LISTED] }, from)).css).toBe(input);
    expect((await run(input, { stylesheets: ["./app/node_modules/bootstrap/bootstrap.css"] }, from)).css).toBe("");
  });

  it.each([
    `@import "bootstrap/dist/css/bootstrap-grid.css";`,
    `@import "other";`,
    `@import "missing/dist/missing.css";`,
    `@import "https://cdn.example/bootstrap.css";`,
  ])("leaves an import that reaches another stylesheet as written: %s", async (input) => {
    expect((await run(input, { stylesheets: [LISTED] })).css).toBe(input);
  });

  it("is trimmed in place when PostCSS processes it through the package's link, as a JavaScript import has a bundler do", async () => {
    const from = path.join(project, "node_modules", "bootstrap", "dist", "css", "bootstrap.css");

    expect((await run(BOOTSTRAP, { stylesheets: [LISTED] }, from)).css).toBe(".btn{color:red}");
  });

  /* A bare entry names no file, so the plugin reads the import as the
     package's and fails on the file, rather than ship the whole stylesheet. */
  it.each([`@import "bootstrap/dist/css/bootstrap.css";`, `@import "bootstrap";`])(
    "fails naming the plugin and the path to list for a bare entry an import reaches: %s",
    async (input) => {
      const error = await run(input, { stylesheets: ["bootstrap/dist/css/bootstrap.css"] }).then(
        () => undefined,
        (failure: unknown) => failure as Error,
      );

      expect(error?.message).toMatch(
        /^frisket\/postcss: cannot read bootstrap\/dist\/css\/bootstrap\.css; a package's stylesheet is listed by its path, as "\.\/node_modules\/bootstrap\/dist\/css\/bootstrap\.css": ENOENT/,
      );
      expect(error?.cause).toBeUndefined();
    },
  );

  it("fails naming the plugin for a bare entry PostCSS processes the file of", async () => {
    const from = path.join(project, "node_modules", "bootstrap", "dist", "css", "bootstrap.css");

    await expect(run(BOOTSTRAP, { stylesheets: ["bootstrap/dist/css/bootstrap.css"] }, from)).rejects.toThrow(
      /^frisket\/postcss: cannot read bootstrap\/dist\/css\/bootstrap\.css; a package's stylesheet is listed by its path/,
    );
  });

  /* Sass compiles in what a `pkg:` URL loads before PostCSS runs, so no import
     is left to replace; listing the project's own Sass file trims all of it. */
  it("is trimmed with the Sass file that loads it by a pkg: URL, when that file is listed", async () => {
    await writeFiles({
      "index.html": `<button class="btn own">Save</button>`,
      "src/styles.scss": `@use "pkg:bootstrap/dist/css/bootstrap";\n.own{color:teal}\n.unused{color:gray}\n`,
    });

    const from = path.join(project, "src", "styles.scss");
    const compiled = compile(from, { importers: [new NodePackageImporter(project)], style: "compressed" }).css;

    expect(compiled).toBe(`${BOOTSTRAP}.own{color:teal}.unused{color:gray}`);
    expect((await run(compiled, { stylesheets: [LISTED] }, from)).css).toBe(compiled);
    expect((await run(compiled, { stylesheets: [cssFile("src/styles.scss")] }, from)).css).toBe(
      ".btn{color:red}.own{color:teal}",
    );
  });
});

describe("frisket/postcss: a stylesheet of a source's own", () => {
  it("is appended to the stylesheet that imports the import it follows", async () => {
    await writeFiles({ "index.html": `<i class="mk-star"></i>` });

    const { css } = await run(`@import "fixture-marks";\n.own{color:teal}`, { presets: [marks()] });

    expect(css).toBe(`@import "fixture-marks";\n.own{color:teal}\n.mk-star{content:"star"}`);
  });

  it("is not appended to a stylesheet that does not import it", async () => {
    await writeFiles({ "index.html": `<i class="mk-star"></i>` });

    expect((await run(`.own{color:teal}`, { presets: [marks()] })).css).toBe(`.own{color:teal}`);
  });
});

describe("frisket/postcss: an import inliner after it", () => {
  const PARTIALS = {
    "index.html": `<button class="btn"></button><p class="widget"></p>`,
    "node_modules/fixture-kit/index.css": KIT,
    "src/vendor/widgets.css": ".gadget{color:blue}.widget{color:red}",
    "src/partials.css": `@import "fixture-kit";@import "./vendor/widgets.css";.o{color:red}`,
  };
  const main = path.join("src", "main.css");

  async function inlined(css: string, config: Config, plugins?: AcceptedPlugin[]) {
    return postcss(plugins ?? [frisket(config), inliner()]).process(css, { from: path.join(project, main) });
  }

  it.each([
    [" screen", " print", "@media screen{.widget{color:red}}.o{color:red}@media print{.widget{color:red}}"],
    [" layer(base)", " layer(theme)", "@layer base{.widget{color:red}}.o{color:red}@layer theme{.widget{color:red}}"],
    ["", " print", ".widget{color:red}.o{color:red}@media print{.widget{color:red}}"],
    [" screen", "", "@media screen{.widget{color:red}}.o{color:red}.widget{color:red}"],
    [" screen", " screen", ".o{color:red}@media screen{.widget{color:red}}"],
  ])(
    "judges an indirect import under '%s' and a direct one under '%s' by their conditions",
    async (inner, direct, expected) => {
      await writeFiles({
        ...PARTIALS,
        "src/partials.css": `@import "./vendor/widgets.css"${inner};.o{color:red}`,
      });

      const { css } = await inlined(`@import "./partials.css";@import "./vendor/widgets.css"${direct};`, {
        stylesheets: ["src/vendor/widgets.css"],
      });

      expect(css).toBe(expected);
    },
  );

  it("keeps a property read only by a preset an inlined stylesheet imports", async () => {
    const sheet = '@import "./partials.css";:root{--accent:red;--unused:gray}';
    await writeFiles({
      ...PARTIALS,
      "src/main.css": sheet,
      "src/partials.css": '@import "fixture-kit";',
    });

    const { css } = await inlined(sheet, {
      stylesheets: ["src/main.css"],
      presets: [{ ...kit(), css: () => ".btn{color:var(--accent)}" }],
    });

    expect(css).toBe(".btn{color:var(--accent)}:root{--accent:red}");
  });

  it("trims a listed stylesheet and a package an inlined stylesheet imports", async () => {
    await writeFiles(PARTIALS);

    const { css, root } = await inlined(`@import "./partials.css";.page{color:red}`, {
      presets: [kit()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    expect(css).toBe(".btn{color:red}.widget{color:red}.o{color:red}.page{color:red}");
    // Where the rule is in the listed file, for a source map.
    expect(root.nodes[1]!.source).toMatchObject({
      input: { file: path.join(project, "src", "vendor", "widgets.css") },
      start: { line: 1, column: 20 },
    });
  });

  it("trims a listed stylesheet's inlined rules as they stand, with what a plugin after the inliner changed", async () => {
    await writeFiles({ ...PARTIALS, "src/partials.css": `@import "./vendor/widgets.css";.o{color:red}` });

    const recolor: AcceptedPlugin = {
      postcssPlugin: "fixture-recolor",
      Once(root) {
        root.walkDecls((decl) => {
          decl.value = "green";
        });
      },
    };
    const { css } = await postcss([
      frisket({ stylesheets: [cssFile("src/vendor/widgets.css")] }),
      inliner(),
      recolor,
    ]).process(`@import "./partials.css";.page{color:red}`, { from: path.join(project, main) });

    expect(css).toBe(".widget{color:green}.o{color:green}.page{color:green}");
  });

  it("writes a preset without a delivery at the top of the first listed stylesheet the inliner writes in", async () => {
    await writeFiles({
      ...PARTIALS,
      "index.html": `<p class="widget mt-4"></p>`,
      "src/Page.jsx": "export const Page = () => <Modal />;\n",
      "src/partials.css": `@import "./vendor/widgets.css";.o{color:red}`,
    });

    const result = await inlined(`@import "./partials.css";.page{color:red}`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
      presets: [
        {
          name: "app",
          rules: [{ name: "mt-4", css: "margin-top:1rem" }],
          stylesheets: () => [{ css: "dialog{margin:0}", keys: {} }],
        },
      ],
    });

    expect(result.css).toBe(".mt-4{margin-top:1rem}.widget{color:red}.o{color:red}.page{color:red}");
    // The preset's stylesheet lost a rule this run trimmed, which it says.
    expect(result.warnings().map(({ text }) => text)).toEqual([
      expect.stringMatching(/^app lost 1 rule that needs elements or attributes no file shows, as dialog, /),
    ]);
  });

  it("writes a package imported at the top and by an inlined stylesheet once, where the top import was", async () => {
    await writeFiles({
      "index.html": `<button class="btn"></button>`,
      "node_modules/fixture-kit/index.css": KIT,
      "src/other.css": `@import "fixture-kit";.o{color:red}`,
    });

    const { css } = await inlined(`@import "./other.css";@import "fixture-kit";.b{color:red}`, { presets: [kit()] });

    expect(css).toBe(".o{color:red}.btn{color:red}.b{color:red}");
  });

  it("writes the trimmed rules of a nested import with conditions inside the block the inliner wrote", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/partials.css": `@import "fixture-kit";@import "./vendor/widgets.css" layer(vendor);.o{color:red}`,
    });

    const { css } = await inlined(`@import "./partials.css";.page{color:red}`, {
      presets: [kit()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    expect(css).toBe(".btn{color:red}@layer vendor{.widget{color:red}}.o{color:red}.page{color:red}");
  });

  it("trims an import two inlined stylesheets down", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/a.css": `@import "./b.css";.a{color:red}`,
      "src/b.css": `@import "./vendor/widgets.css";@import "fixture-kit";.b{color:red}`,
    });

    const { css } = await inlined(`@import "./a.css";.page{color:red}`, {
      presets: [kit()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    expect(css).toBe(".widget{color:red}.btn{color:red}.b{color:red}.a{color:red}.page{color:red}");
  });

  it("trims a listed stylesheet the inliner wrote in around its own import, each rule where it was", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/vendor/widgets.css": `@layer base, kit;@import "fixture-kit";.gadget{color:blue}.widget{color:red}`,
      "src/partials.css": `@import "./vendor/widgets.css";.o{color:red}`,
    });

    const { css } = await inlined(`@import "./partials.css";.page{color:red}`, {
      presets: [kit()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    expect(css).toBe("@layer base, kit;.btn{color:red}.widget{color:red}.o{color:red}.page{color:red}");
  });

  it("writes a listed stylesheet two inlined stylesheets import under different conditions once under each", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/a.css": `@import "./vendor/widgets.css";.a{color:red}`,
      "src/b.css": `@import "./vendor/widgets.css";.b{color:red}`,
    });

    const { css } = await inlined(`@import "./a.css";@import "./b.css" layer(late);.page{color:red}`, {
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    expect(css).toBe(
      ".widget{color:red}.a{color:red}@layer late{.widget{color:red}}@layer late{.b{color:red}}.page{color:red}",
    );
  });

  // As a browser applies each copy, so the last wins, and as frisket's own bundling writes it.
  it("writes a listed stylesheet an inliner that keeps duplicates wrote twice under the same conditions once, at the last", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/a.css": `@import "./vendor/widgets.css";.a{color:red}`,
      "src/b.css": `@import "./vendor/widgets.css";.b{color:red}`,
    });

    const config = { stylesheets: [cssFile("src/vendor/widgets.css")] };
    const { css } = await inlined(`@import "./a.css";@import "./b.css";.page{color:red}`, config, [
      frisket(config),
      inliner([], { skipDuplicates: false }),
    ]);

    expect(css).toBe(".a{color:red}.widget{color:red}.b{color:red}.page{color:red}");
  });

  it("writes a listed stylesheet an inliner that keeps duplicates wrote three times once under each set of conditions, at the last", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/a.css": `@import "./vendor/widgets.css";.a{color:red}`,
      "src/b.css": `@import "./vendor/widgets.css";.b{color:red}`,
      "src/c.css": `@import "./vendor/widgets.css";.c{color:red}`,
    });

    const config = { stylesheets: [cssFile("src/vendor/widgets.css")] };
    const { css } = await inlined(
      `@import "./a.css";@import "./b.css" layer(late);@import "./c.css";.page{color:red}`,
      config,
      [frisket(config), inliner([], { skipDuplicates: false })],
    );

    expect(css).toBe(
      ".a{color:red}@layer late{.widget{color:red}}@layer late{.b{color:red}}.widget{color:red}.c{color:red}.page{color:red}",
    );
  });

  it("names where it stood each layer the earlier copy it removes named first", async () => {
    await writeFiles({
      ...PARTIALS,
      "src/vendor/widgets.css": "@layer w{@layer inner{.widget{color:red}}}",
      "src/other.css": "@layer o{.widget{color:blue}}",
      "src/partials.css": `@import "./vendor/widgets.css";@import "./other.css";@import "./vendor/widgets.css";`,
    });

    const config = { stylesheets: [cssFile("src/vendor/widgets.css")] };
    const { css } = await inlined(`@import "./partials.css";.page{color:red}`, config, [
      frisket(config),
      inliner([], { skipDuplicates: false }),
    ]);

    expect(css).toBe(
      "@layer w, w.inner;@layer o{.widget{color:blue}}@layer w{@layer inner{.widget{color:red}}}.page{color:red}",
    );
  });

  it("trims each stylesheet of the project an inliner writes in when no sources are listed", async () => {
    await writeFiles({
      "index.html": `<p class="page o widget"></p>`,
      "src/main.css": `@import "./partials.css";.page{color:red}.gone{color:red}`,
      "src/partials.css": `@import "./vendor/widgets.css";.o{color:red}.lost{color:red}`,
      "src/vendor/widgets.css": ".widget{color:red}.gadget{color:blue}",
    });

    const { css } = await inlined(`@import "./partials.css";.page{color:red}.gone{color:red}`, {
      content: [],
    } as unknown as Config);

    expect(css).toBe(".widget{color:red}.o{color:red}.page{color:red}");
  });

  it("judges what inlined listed stylesheets declare and read together, and reports what it dropped", async () => {
    await writeFiles({
      "index.html": `<p class="widget"></p>`,
      "src/partials.css": `@import "./tokens.css";@import "./vendor/widgets.css";`,
      "src/tokens.css": ":root{--accent:teal;--unused:red}",
      "src/vendor/widgets.css": ".widget{color:var(--accent)}.gadget{color:blue}",
    });

    const { css } = await inlined(`@import "./partials.css";.page{color:red}`, {
      stylesheets: [cssFile("src/tokens.css"), cssFile("src/vendor/widgets.css")],
      dropUnreferenced: true,
      report: "report.json",
    });

    expect(css).toBe(":root{--accent:teal}.widget{color:var(--accent)}.page{color:red}");
    const report = JSON.parse(await readFile(path.join(project, "report.json"), "utf8"));

    expect(report.selectors).toEqual([{ source: "src/vendor/widgets.css", selector: ".gadget", missing: [".gadget"] }]);
    expect(report.summary).toBe("Dropped 1 selector and 1 custom property.");
  });

  it("gives the same output when the inliner runs frisket on each file it inlines", async () => {
    await writeFiles(PARTIALS);

    const config = { presets: [kit()], stylesheets: [cssFile("src/vendor/widgets.css")] };
    const shared = frisket(config);

    for (const plugins of [
      [frisket(config), inliner([frisket(config)])],
      [shared, inliner([shared])],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one setup at a time, as a project has one
      const { css } = await inlined(`@import "./partials.css";.page{color:red}`, config, plugins);

      expect(css).toBe(".btn{color:red}.widget{color:red}.o{color:red}.page{color:red}");
    }
  });

  it("leaves what an inliner writes in from files no source lists as it wrote it", async () => {
    await writeFiles({ ...PARTIALS, "src/partials.css": ".o{color:red}.unused{color:blue}" });

    const { css } = await inlined(`@import "./partials.css";.page{color:red}`, {
      presets: [kit()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    expect(css).toBe(".o{color:red}.unused{color:blue}.page{color:red}");
  });
});

describe("frisket/postcss: which files are read", () => {
  it("reads every file under the working directory, leaving out what .gitignore excludes", async () => {
    await writeFiles({
      ".gitignore": "dist/\n",
      "src/views/page.html": `<button class="btn">Save</button>`,
      "dist/bundle.js": `"card"`,
    });

    const { css } = await run(`@import "fixture-kit";`, { presets: [kit()] });

    expect(css).toBe(`.btn{color:red}`);
  });

  it("reads the files outside the working directory a content entry names", async () => {
    const shared = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-postcss-shared-")));

    try {
      await writeFile(path.join(shared, "card.html"), `<div class="card"></div>`);

      const { css } = await run(`@import "fixture-kit";`, {
        presets: [kit()],
        content: [`${path.relative(project, shared).split(path.sep).join("/")}/*.html`],
      });

      expect(css).toBe(`.card{color:blue}`);
    } finally {
      await rm(shared, { recursive: true, force: true });
    }
  });

  it("fails naming a content entry that matches no file", async () => {
    await expect(run(`@import "fixture-kit";`, { presets: [kit()], content: ["templates/*.html"] })).rejects.toThrow(
      `frisket/postcss: content "templates/*.html" matches no file in ${project.replaceAll("\\", "/")}; check the path, which is read from the working directory.`,
    );
  });

  it("reports each content folder and each folder it read, but not the working directory, as dependencies", async () => {
    await writeFiles({
      ".gitignore": "dist/\n",
      "index.html": `<div class="btn"></div>`,
      "src/views/page.html": `<div class="card"></div>`,
      "dist/old.html": `<div class="chip"></div>`,
      "shared/card.html": `<div class="badge"></div>`,
    });

    const from = path.join(project, "src", "app.css");
    const { messages } = await run(`@import "fixture-kit";`, { presets: [kit()], content: ["shared/*.html"] }, from);
    const dependency = (type: string, key: string, at: string) => ({
      type,
      plugin: "frisket",
      [key]: path.join(project, at),
      ...(type === "dir-dependency" && { glob: "**/*" }),
      parent: from,
    });

    // The output in `dist`, which .gitignore leaves out, would start the next build of a bundler watching it.
    expect(messages).toEqual([
      dependency("dir-dependency", "dir", "shared"),
      dependency("dir-dependency", "dir", "src"),
      dependency("dependency", "file", ".gitignore"),
      dependency("dependency", "file", "index.html"),
    ]);
  });

  it("reports the folders a content entry from the working directory reads, not the directory itself", async () => {
    await writeFiles({ "views/card.html": `<div class="card"></div>` });

    const from = path.join(project, "src", "app.css");
    const { messages } = await run(`@import "fixture-kit";`, { presets: [kit()], content: ["**/*.html"] }, from);

    expect(messages).toEqual([
      { type: "dir-dependency", plugin: "frisket", dir: path.join(project, "views"), glob: "**/*", parent: from },
    ]);
  });
  it("leaves out the files a ! entry matches, and reports no folder of its own", async () => {
    await writeFiles({
      "src/views/page.html": `<div class="btn"></div>`,
      "stories/card.stories.html": `<div class="card"></div>`,
    });

    const from = path.join(project, "src", "app.css");
    const { css, messages } = await run(`@import "fixture-kit";`, { presets: [kit()], content: ["!stories/**"] }, from);

    expect(css).toBe(`.btn{color:red}`);
    expect(messages).toEqual([
      { type: "dir-dependency", plugin: "frisket", dir: path.join(project, "src"), glob: "**/*", parent: from },
    ]);
  });
});

describe("frisket/postcss: a run after another", () => {
  // The texts the plugin read, as a source that tells a copy of its files is handed each one.
  let read: string[];
  const counting = (): Source => ({
    ...kit(),
    isCopy: (text) => {
      read.push(text);
      return false;
    },
  });
  const twice = async (between: () => Promise<void>, config: Config = { presets: [counting()] }) => {
    const from = path.join(project, "src", "app.css");
    const plugin = frisket(config);
    const input = `@import "fixture-kit";\n@import "fixture-kit/extra";`;
    const first = (await postcss([plugin]).process(input, { from })).css;

    await between();
    read = [];

    return { first, second: (await postcss([plugin]).process(input, { from })).css };
  };

  beforeEach(() => {
    read = [];
    /* A file changed this close to the scan that read it is read again, so
       the clock runs ahead of the files written for each test. */
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads again only the files changed since, and finds the class an edit adds", async () => {
    await writeFiles({ "a.html": `<b class="btn"></b>`, "b.html": `<i></i>` });

    const { first, second } = await twice(() => writeFiles({ "a.html": `<b class="btn card"></b>` }));

    expect(first).toBe(".btn{color:red}");
    expect(second).toBe(".btn{color:red}.card{color:blue}");
    expect(read).toEqual([`<b class="btn card"></b>`]);
  });

  it("reads again a file a source took for a copy of its own, which shows its classes once it is not one", async () => {
    await writeFiles({ "a.html": `<b class="btn"></b>` });

    let isCopy = true;
    const source: Source = {
      ...kit(),
      isCopy: (text) => {
        read.push(text);
        return isCopy;
      },
    };
    const { first, second } = await twice(
      async () => {
        isCopy = false;
      },
      { presets: [source] },
    );

    expect(first).toBe("");
    expect(second).toBe(".btn{color:red}");
    expect(read).toEqual([`<b class="btn"></b>`]);
  });

  it("reads nothing again when no file changed", async () => {
    await writeFiles({ "a.html": `<b class="btn"></b>` });

    const { second } = await twice(async () => {});

    expect(second).toBe(".btn{color:red}");
    expect(read).toEqual([]);
  });

  it("drops the class of a file deleted since", async () => {
    await writeFiles({ "a.html": `<b class="btn"></b>`, "b.html": `<b class="card"></b>` });

    const { first, second } = await twice(() => rm(path.join(project, "b.html")));

    expect(first).toBe(".btn{color:red}.card{color:blue}");
    expect(second).toBe(".btn{color:red}");
  });

  it("finds the class of a file created since", async () => {
    await writeFiles({ "a.html": `<b class="btn"></b>` });

    const { second } = await twice(() => writeFiles({ "b.html": `<b class="badge"></b>` }));

    expect(second).toBe(".btn{color:red}\n.badge{color:gray}");
    expect(read).toEqual([`<b class="badge"></b>`]);
  });

  it("drops the class of a file a .gitignore written since leaves out", async () => {
    await writeFiles({ "a.html": `<b class="btn"></b>`, "dist/b.html": `<b class="card"></b>` });

    const { second } = await twice(() => writeFiles({ ".gitignore": "dist/\n" }));

    expect(second).toBe(".btn{color:red}");
  });

  it("finds a class a file showed before once a stylesheet edit defines it", async () => {
    await writeFiles({
      "index.html": `<p class="widget badge">Hi</p>`,
      "src/vendor/widgets.css": ".widget{color:red}",
    });

    const from = path.join(project, "src", "app.css");
    const plugin = frisket({ stylesheets: [cssFile("src/vendor/widgets.css")] });
    const input = `@import "./vendor/widgets.css";`;

    expect((await postcss([plugin]).process(input, { from })).css).toBe(`.widget{color:red}`);

    await writeFiles({ "src/vendor/widgets.css": ".widget{color:red}.badge{color:teal}" });

    expect((await postcss([plugin]).process(input, { from })).css).toBe(`.widget{color:red}.badge{color:teal}`);
  });

  it("reads no file again for a stylesheet edit, whether it leaves its classes or adds one a file shows", async () => {
    const page = `<p class="widget badge">Hi</p>`;

    await writeFiles({ "index.html": page, "src/vendor/widgets.css": ".widget{color:red}" });

    const from = path.join(project, "src", "app.css");
    const plugin = frisket({ presets: [counting()], stylesheets: [cssFile("src/vendor/widgets.css")] });
    const input = `@import "./vendor/widgets.css";`;
    const runAfter = async (text: string): Promise<string> => {
      await writeFiles({ "src/vendor/widgets.css": text });
      read = [];

      return (await postcss([plugin]).process(input, { from })).css;
    };

    await postcss([plugin]).process(input, { from });

    expect(await runAfter(".widget{color:teal}")).toBe(".widget{color:teal}");
    expect(read).toEqual([]);
    expect(await runAfter(".widget{color:teal}.badge{color:gray}")).toBe(".widget{color:teal}.badge{color:gray}");
    expect(read).toEqual([]);
  });

  it("reads again a file changed close to the scan that read it, whose edit its time may not show", async () => {
    vi.useRealTimers();
    await writeFiles({ "a.html": `<b class="btn"></b>` });

    await twice(async () => {});

    expect(read).toEqual([`<b class="btn"></b>`]);
  });
});

describe("frisket/postcss: @compose", () => {
  const composing = (): Source => ({
    ...kit(),
    compose: (name) => ({ btn: "@layer components{&{padding:1rem}}", card: "&:hover{color:blue}" })[name],
  });

  it("becomes the rules of the classes it names, with the rule's class for &", async () => {
    const { css } = await run(`.btn-save{@compose btn card;margin:0}`, { presets: [composing()] });

    expect(css).toBe(`@layer components{.btn-save{padding:1rem}}.btn-save:hover{color:blue}.btn-save{margin:0}`);
  });

  it("writes a composed class under each variant a page names, after the stylesheet's rules", async () => {
    const variants = { md: "@media (width >= 48rem){$s{$b}}", lg: "@media (width >= 64rem){$s{$b}}" };
    await writeFiles({ "index.html": `<p class="btn-save lg:btn-save">Hi</p>` });

    const { css } = await run(`.btn-save{@compose btn;margin:0}a{}`, { presets: [{ ...composing(), variants }] });

    expect(css).toBe(
      "@layer components{.btn-save{padding:1rem}}.btn-save{margin:0}a{}" +
        String.raw`@layer components{@media (width >= 64rem){.lg\:btn-save{padding:1rem}}}@media (width >= 64rem){.lg\:btn-save{margin:0}}`,
    );
  });

  it("writes a class whose name is not ASCII under a variant a page names", async () => {
    const variants = { md: "@media (width >= 48rem){$s{$b}}" };
    await writeFiles({ "index.html": `<p class="md:café">Hi</p>` });

    const { css } = await run(`.café{@compose btn}`, { presets: [{ ...composing(), variants }] });

    expect(css).toContain(String.raw`@layer components{@media (width >= 48rem){.md\:café{padding:1rem}}}`);
  });

  it("watches the files it read for the forms under a variant, in a stylesheet that only composes", async () => {
    const variants = { md: "@media (width >= 48rem){$s{$b}}" };
    await writeFiles({ "templates/page.html": `<p class="md:btn-save">Hi</p>` });
    const from = path.join(project, "src", "app.css");

    const { css, messages } = await run(`.btn-save{@compose btn}`, {
      presets: [{ ...composing(), variants }],
      content: ["templates/*.html"],
    });

    expect(css).toContain(String.raw`.md\:btn-save{padding:1rem}`);
    expect(messages).toEqual([
      { type: "dir-dependency", plugin: "frisket", dir: path.join(project, "templates"), glob: "**/*", parent: from },
    ]);
  });

  it("watches nothing in a stylesheet that only composes, with no source that gives variants", async () => {
    await writeFiles({ "templates/page.html": `<p class="btn-save">Hi</p>` });

    const { messages } = await run(`.btn-save{@compose btn}`, {
      presets: [composing()],
      content: ["templates/*.html"],
    });

    expect(messages).toEqual([]);
  });

  it("reports the listed stylesheet it composes from as a dependency, so a watching bundler runs again when it changes", async () => {
    await writeFiles({ "templates/page.html": `<p class="btn-save">Hi</p>`, "src/vendor/kit.css": ".btn{color:red}" });
    const stylesheets = [cssFile("src/vendor/kit.css")];

    const composed = await run(`.btn-save{@compose btn}`, { stylesheets, content: ["templates/*.html"] });
    const plain = await run(`.btn-save{color:red}`, { stylesheets, content: ["templates/*.html"] });

    expect(composed.css).toBe(".btn-save{color:red}");
    expect(composed.messages).toEqual([
      {
        type: "dependency",
        plugin: "frisket",
        file: path.join(project, "src", "vendor", "kit.css"),
        parent: path.join(project, "src", "app.css"),
      },
    ]);
    expect(plain.messages).toEqual([]);
  });

  it("reports the stylesheet a listed stylesheet, or one it imports, composes from as a dependency", async () => {
    const app = `@import "./widgets.css";.btn-save{@compose btn}`;

    await writeFiles({
      "templates/page.html": `<p class="btn-save btn-edit">Hi</p>`,
      "styles/kit.css": ".btn{color:red}",
      "styles/cards.css": ".card{color:blue}",
      "src/widgets.css": ".btn-edit{@compose card}",
      "src/app.css": app,
    });

    const { css, messages } = await run(app, { content: [] } as unknown as Config);

    expect(css).toBe(".btn-edit{color:blue}.btn-save{color:red}");
    for (const file of ["kit.css", "cards.css"]) {
      expect(messages).toContainEqual({
        type: "dependency",
        plugin: "frisket",
        file: path.join(project, "styles", file),
        parent: path.join(project, "src", "app.css"),
      });
    }
  });

  it("is expanded in rules another plugin adds after frisket reads the stylesheet, as postcss-import inlines them", async () => {
    const inline: AcceptedPlugin = {
      postcssPlugin: "fixture-inline",
      Once(root, { postcss }) {
        root.append(postcss.parse(`.btn-save{@compose btn}`).nodes);
      },
    };
    const { css } = await postcss([frisket({ presets: [composing()] }), inline]).process(`a{}`, {
      from: path.join(project, "src", "app.css"),
    });

    expect(css).toBe(`a{}@layer components{.btn-save{padding:1rem}}`);
  });

  it("is expanded in a plain stylesheet a stylesheet imports, which is trimmed after", async () => {
    await writeFiles({
      "index.html": `<p class="btn-save">Hi</p>`,
      "src/vendor/widgets.css": `.btn-save{@compose btn}.btn-unused{@compose btn}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, {
      presets: [composing()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });

    // `.btn-unused`'s layer goes with its rule, since `.btn-save`'s names it first.
    expect(css).toBe(`@layer components{.btn-save{padding:1rem}}`);
  });

  it("composes the classes of a plain stylesheet, keeping its paths and what the copy reads", async () => {
    const app = '@import "../vendor/kit/kit.css";.btn-save{@compose btn spinner}';

    await writeFiles({
      "index.html": `<p class="btn-save"></p>`,
      "vendor/kit/kit.css":
        ":root{--kit-speed:1s;--kit-unused:0}@keyframes kit-spin{to{rotate:1turn}}" +
        ".btn{background:url(./bg.png)}.btn:not(.btn:disabled):hover{color:red}" +
        ".spinner{animation:kit-spin var(--kit-speed)}.card{color:blue}",
      "src/app.css": app,
    });

    const { css } = await run(app, { stylesheets: [cssFile("vendor/kit/kit.css")], dropUnreferenced: true });

    expect(css).toBe(
      ":root{--kit-speed:1s}@keyframes kit-spin{to{rotate:1turn}}" +
        ".btn-save{background:url(../vendor/kit/bg.png)}.btn-save:not(.btn-save:disabled):hover{color:red}" +
        ".btn-save{animation:kit-spin var(--kit-speed)}",
    );
  });

  it("reads a plain stylesheet again on each run that only composes from it, so an edit reaches the next", async () => {
    await writeFiles({ "vendor/kit.css": ".btn{color:red}" });

    const plugin = frisket({ stylesheets: [cssFile("vendor/kit.css")] });
    const from = path.join(project, "src", "app.css");
    const input = ".save{@compose btn}";

    expect((await postcss([plugin]).process(input, { from })).css).toBe(".save{color:red}");

    await writeFiles({ "vendor/kit.css": ".btn{color:blue}" });

    expect((await postcss([plugin]).process(input, { from })).css).toBe(".save{color:blue}");
  });

  it("composes from a listed file as an earlier plugin left it, in rules added after frisket reads it", async () => {
    const file = path.join(project, "src", "vendor", "widgets.css");

    await writeFiles({ "index.html": `<p class="btn"></p>`, "src/vendor/widgets.css": ".btn{color:red}" });

    const recolor: AcceptedPlugin = {
      postcssPlugin: "fixture-recolor",
      Once(root) {
        root.walkDecls((decl) => {
          decl.value = "green";
        });
      },
    };
    const inline: AcceptedPlugin = {
      postcssPlugin: "fixture-inline",
      Once(root, { postcss }) {
        root.append(postcss.parse(`.save{@compose btn}`).nodes);
      },
    };
    const { css } = await postcss([
      recolor,
      frisket({ stylesheets: [cssFile("src/vendor/widgets.css")] }),
      inline,
    ]).process(".btn{color:red}", { from: file });

    expect(css).toBe(".btn{color:green}.save{color:green}");
  });

  it("keeps what a resolvable @compose reads beside one the scan cannot resolve", async () => {
    await writeFiles({
      "index.html": `<p class="busy"></p>`,
      "vendor/kit/kit.css":
        ":root{--kit-speed:1s}@keyframes kit-spin{to{rotate:1turn}}" +
        ".btn{color:red}.spinner{animation:kit-spin var(--kit-speed)}",
      // On disk, `helper` is composed in a file this one imports, which only the final expansion sees.
      "src/app.css": ".local{@compose helper}.busy{@compose spinner}",
    });

    const { css } = await run(
      `@import "../vendor/kit/kit.css";.helper{@compose btn}.local{@compose helper}.busy{@compose spinner}`,
      {
        stylesheets: [cssFile("vendor/kit/kit.css")],
        dropUnreferenced: true,
      },
    );

    expect(css).toContain("@keyframes kit-spin");
    expect(css).toContain("--kit-speed:1s");
  });

  it("reads nothing composed from a copy of a source's stylesheet a content entry names", async () => {
    const widgets = ".unused{@compose spinner}";

    await writeFiles({
      "index.html": `<p></p>`,
      "vendor/kit/kit.css":
        ":root{--kit-speed:1s}@keyframes kit-spin{to{rotate:1turn}}" +
        ".btn{color:red}.spinner{animation:kit-spin var(--kit-speed)}",
      "src/widgets.css": widgets,
      "public/widgets.css": widgets,
    });

    // The listed stylesheet is written in the same run, so only the copy could keep what its dropped rule reads.
    const { css } = await run(`@import "../vendor/kit/kit.css";@import "./widgets.css";`, {
      stylesheets: [cssFile("vendor/kit/kit.css"), cssFile("src/widgets.css")],
      content: ["index.html", "public/widgets.css"],
      dropUnreferenced: true,
    });

    expect(css).not.toContain("kit-spin");
  });

  it("keeps the source of expanded and nested rules when the importer also composes", async () => {
    const original =
      ".unused{color:red}\n  .btn-save{@compose btn}\n@media print{.unused{color:red} .btn-save{color:tan}}";

    await writeFiles({ "index.html": '<p class="btn-save"></p>', "src/vendor/widgets.css": original });

    const result = await run('@import "./vendor/widgets.css";.local{@compose card}', {
      presets: [composing()],
      stylesheets: [cssFile("src/vendor/widgets.css")],
    });
    const starts: unknown[] = [];

    result.root.walkRules(".btn-save", (rule) => {
      starts.push([rule.source?.input.file, rule.source?.start]);
    });
    expect(starts).toMatchObject([
      [path.join(project, "src/vendor/widgets.css"), { line: 2, column: 3 }],
      [
        path.join(project, "src/vendor/widgets.css"),
        { line: 3, column: original.split("\n")[2]!.indexOf(".btn-save") + 1 },
      ],
    ]);
  });

  it("is expanded before trimming the listed file PostCSS processes", async () => {
    const app = ".btn-save{@compose btn}.btn-unused{@compose card}";
    await writeFiles({ "index.html": '<p class="btn-save"></p>', "src/app.css": app });

    const { css } = await run(app, { presets: [composing()], stylesheets: [cssFile("src/app.css")] });

    expect(css).toBe("@layer components{.btn-save{padding:1rem}}");
  });

  it("composes the classes of a listed stylesheet together, for a selector that needs both", async () => {
    await writeFiles({ "src/vendor/bulma.css": ".button{padding:1rem}.button.is-primary{background:blue}" });

    const { css } = await run(`.btn-save{@compose button is-primary}`, {
      stylesheets: [cssFile("src/vendor/bulma.css")],
    });

    expect(css).toBe(".btn-save{padding:1rem}.btn-save.btn-save{background:blue}");
  });

  it("composes a class of the stylesheet itself that no source composes", async () => {
    const { css } = await run(`.card{padding:1rem}\n.panel{@compose card}`, { presets: [kit()] });

    expect(css).toBe(".card{padding:1rem}\n.panel{padding:1rem}");
  });

  it("gives a class a source composes the stylesheet's own rules for it after the source's", async () => {
    const { css } = await run(`.btn{border-radius:0}\n.btn-save{@compose btn}`, { presets: [composing()] });

    expect(css).toBe(".btn{border-radius:0}\n@layer components{.btn-save{padding:1rem}}.btn-save{border-radius:0}");
  });

  it("composes a composed class of the stylesheet whose name is escaped", async () => {
    const { css } = await run(
      String.raw`.w-1\/2{@compose btn}
.half{@compose w-1\2f 2}`,
      { presets: [composing()] },
    );

    expect(css).toBe(String.raw`@layer components{.w-1\/2{padding:1rem}}` + "\n@layer components{.half{padding:1rem}}");
  });

  it("takes the stylesheet's own classes as an earlier plugin left them", async () => {
    const recolor: AcceptedPlugin = {
      postcssPlugin: "fixture-recolor",
      Once(root) {
        root.walkDecls((decl) => {
          decl.value = "green";
        });
      },
    };
    const { css } = await postcss([recolor, frisket({ presets: [kit()] })]).process(
      ".card{color:red}\n.panel{@compose card}",
      { from: path.join(project, "src", "app.css") },
    );

    expect(css).toBe(".card{color:green}\n.panel{color:green}");
  });

  it("takes the stylesheet's own classes as it was handed over, not from what a later plugin inlined", async () => {
    const inline: AcceptedPlugin = {
      postcssPlugin: "fixture-inline",
      Once(root, { postcss }) {
        root.prepend(postcss.parse(`.card{padding:1rem}`).nodes);
      },
    };

    await expect(
      postcss([frisket({ presets: [kit()] }), inline]).process(".panel{@compose card}", {
        from: path.join(project, "src", "app.css"),
      }),
    ).rejects.toThrow('no preset or stylesheet composes "card"');
  });

  it("fails naming the plugin, the stylesheet, and the line", async () => {
    await expect(run(`a{}\n.x{@compose nope}`, { presets: [composing()] })).rejects.toThrow(
      `frisket/postcss: src/app.css:2: no preset or stylesheet composes "nope"`,
    );
  });
});

describe("frisket/postcss: no sources", () => {
  it("trims each stylesheet of the project it processes, and an import of one, warning of nothing", async () => {
    await writeFiles({
      "index.html": `<p class="card">Hi</p>`,
      "src/app.css": ".card{margin:0}.unused-app{margin:1px}",
      "src/base.css": ".card{padding:0}.unused-base{padding:1px}",
    });

    const own = await run(".card{margin:0}.unused-app{margin:1px}", { content: [] } as unknown as Config);
    const imported = await run('@import "./base.css";', { content: [] } as unknown as Config);

    expect(own.css).toBe(".card{margin:0}");
    expect(imported.css).toBe(".card{padding:0}");
    expect([...own.warnings(), ...imported.warnings()]).toEqual([]);
  });

  it("walks the project once to list its stylesheets and find the files that use them", async () => {
    await writeFiles({
      "index.html": `<p class="card">Hi</p>`,
      "src/app.css": ".card{margin:0}.unused-app{margin:1px}",
    });
    vi.mocked(walkProject).mockClear();

    const { css } = await run(".card{margin:0}.unused-app{margin:1px}", { content: [] } as unknown as Config);

    expect(css).toBe(".card{margin:0}");
    expect(vi.mocked(walkProject)).toHaveBeenCalledOnce();
  });

  it("leaves a package's stylesheet whole, as it is not listed", async () => {
    await writeFiles({
      "index.html": `<p class="card">Hi</p>`,
      "node_modules/kit/kit.css": ".card{margin:0}.unused{margin:1px}",
    });

    const { css } = await run(
      ".card{margin:0}.unused{margin:1px}",
      { content: [] } as unknown as Config,
      path.join(project, "node_modules", "kit", "kit.css"),
    );

    expect(css).toBe(".card{margin:0}.unused{margin:1px}");
  });

  it("keeps, with dropUnreferenced, the custom property only a CSS module of the project reads", async () => {
    const globals = ":root{--accent:teal;--unused:red}";

    await writeFiles({
      "src/page.tsx":
        'import styles from "./page.module.css";\nexport const Page = () => <h1 className={styles.title} />;',
      "src/page.module.css": ".title{color:var(--accent)}",
      "src/globals.css": globals,
    });

    const { css } = await run(
      globals,
      { content: [], dropUnreferenced: true } as unknown as Config,
      path.join(project, "src", "globals.css"),
    );

    expect(css).toBe(":root{--accent:teal}");
  });

  it("composes a class of a stylesheet of the project from its own classes", async () => {
    const text = ".card{padding:1rem}\n.panel{@compose card}\n.unused{margin:0}";
    await writeFiles({ "index.html": `<p class="panel">Hi</p>`, "src/app.css": text });

    const { css } = await run(text, { content: [] } as unknown as Config);

    // The line break before `.panel` stays where `.card` was dropped.
    expect(css).toBe("\n.panel{padding:1rem}");
  });

  it("composes the classes of the CSS compiled from a Sass stylesheet from its own, though it is not listed", async () => {
    await writeFiles({
      "index.html": `<p class="btn-save">Hi</p>`,
      "src/app.css": ".card{margin:0}",
      "src/app.scss": "$tone: red;\n.widget { color: $tone; }\n.btn-save { @compose widget; }\n",
    });
    const from = path.join(project, "src", "app.scss");

    const { css } = await run(compile(from, { style: "compressed" }).css, { content: [] } as unknown as Config, from);

    expect(css).toBe(".widget{color:red}.btn-save{color:red}");
  });

  it("leaves the CSS compiled from a Sass stylesheet whole, as only a .css file is trimmed unlisted", async () => {
    await writeFiles({
      "index.html": `<p class="card">Hi</p>`,
      "src/app.css": ".card{margin:0}",
      "src/styles.scss": ".card{margin:0}.unused{margin:1px}",
    });

    const { css } = await run(
      ".card{margin:0}.unused{margin:1px}",
      { content: [] } as unknown as Config,
      path.join(project, "src", "styles.scss"),
    );

    expect(css).toBe(".card{margin:0}.unused{margin:1px}");
  });

  it("says in one line that the project holds no .css file to trim", async () => {
    await writeFiles({ "index.html": `<p class="card">Hi</p>`, "src/app.pcss": ".card{margin:0}" });

    const result = await run(
      ".card{margin:0}",
      { content: [] } as unknown as Config,
      path.join(project, "src", "app.pcss"),
    );

    expect(result.warnings().map(({ plugin, text }) => [plugin, text])).toEqual([
      [
        "frisket",
        "the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in stylesheets.",
      ],
    ]);
  });
});

describe("frisket/postcss: the configuration", () => {
  /* Next.js and Angular take a plugin by its name, with options from JSON or an
     object they pass on, so a configuration holding sources cannot be written there. */
  it.each([
    ["no argument", undefined],
    ["an empty object", {}],
  ])("loads frisket.config.mjs from the working directory, given %s", async (_, given) => {
    await writeFiles({
      "frisket.config.mjs": `import { css } from ${JSON.stringify(pathToFileURL(path.resolve(cwd, "src/index.ts")).href)};
export default { stylesheets: [css("./vendor/widgets.css")] };
`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "index.html": `<p class="used"></p>`,
    });

    const { css } = await postcss([frisket(given as Config)]).process(`@import "../vendor/widgets.css";`, {
      from: path.join(project, "src", "app.css"),
    });

    expect(css).toBe(".used{color:red}");
  });

  it("trims a stylesheet a config lists by its path", async () => {
    await writeFiles({
      "frisket.config.mjs": `export default { stylesheets: ["./vendor/widgets.css"] };\n`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "index.html": `<p class="used"></p>`,
    });

    const { css } = await postcss([frisket()]).process(`@import "../vendor/widgets.css";`, {
      from: path.join(project, "src", "app.css"),
    });

    expect(css).toBe(".used{color:red}");
  });

  it("ignores bundle in a config file the command shares, trimming as it would without it", async () => {
    await writeFiles({
      "frisket.config.mjs": `export default { stylesheets: ["./vendor/widgets.css"], bundle: true };\n`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "index.html": `<p class="used"></p>`,
    });

    const { css } = await postcss([frisket()]).process(`@import "../vendor/widgets.css";`, {
      from: path.join(project, "src", "app.css"),
    });

    expect(css).toBe(".used{color:red}");
  });

  it("fails naming the plugin and the key, given a key no configuration holds", () => {
    expect(() => frisket({ presets: [kit()], Keep: [".show"] } as Config)).toThrow(
      'frisket/postcss: the configuration: unknown key "Keep"; did you mean "keep"?',
    );
  });

  it("fails naming the config file and the key, when the file holds a key no configuration holds", async () => {
    await writeFiles({
      "frisket.config.mjs": `export default { stylesheets: ["./vendor/widgets.css"], keeps: [".show"] };\n`,
      "vendor/widgets.css": ".used{color:red}",
    });

    await expect(
      postcss([frisket({} as Config)]).process(`@import "../vendor/widgets.css";`, {
        from: path.join(project, "src", "app.css"),
      }),
    ).rejects.toThrow('frisket/postcss: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?');
  });

  it("fails naming the plugin, given no configuration and no config file", async () => {
    await expect(run(`@import "fixture-kit";`, undefined as unknown as Config)).rejects.toThrow(
      /^frisket\/postcss: no frisket\.config\.js, frisket\.config\.mjs, frisket\.config\.ts, or frisket\.config\.mts in /,
    );
  });

  /* postcss-load-config and Next.js's webpack build call require(name)(options). */
  it("is what require() returns from the built package", () => {
    const required = createRequire(import.meta.url)("../../dist/postcss.js") as unknown;

    expect(typeof required).toBe("function");
    expect((required as { postcss?: boolean }).postcss).toBe(true);
  });

  it("fails naming the plugin and the source for a source with no delivery", () => {
    expect(() => frisket({ presets: [{ ...kit(), delivery: undefined as never }] })).toThrow(
      /^frisket\/postcss: the configuration: preset 1, fixture-kit, has no delivery; /,
    );
  });

  it("fails naming the plugin and an example for a content that is not a list", () => {
    expect(() => frisket({ presets: [kit()], content: "src" as unknown as string[] })).toThrow(
      `frisket/postcss: content must be an array of paths or globs, as in content: ["../shared/**/*.html"].`,
    );
  });
});

/* Checked on the first run, whatever the stylesheet, so a listed file that no
   stylesheet imports, as a typo for the one meant, stops the build as it does
   on the other routes, rather than ship the stylesheet whole without a word. */
describe("frisket/postcss: a listed file that cannot be read", () => {
  const COMPILED = ".widget{color:red}.gadget{color:blue}";

  it("fails for a missing .css file no stylesheet imports", async () => {
    await writeFiles({ "index.html": '<p class="widget"></p>', "src/globals.css": COMPILED });

    const error = await run(
      COMPILED,
      { stylesheets: ["./src/global.css"] },
      path.join(project, "src", "globals.css"),
    ).then(
      () => undefined,
      (failure: unknown) => failure as Error,
    );

    expect(error?.message).toMatch(/^frisket\/postcss: cannot read \.\/src\/global\.css: ENOENT/);
    expect(error?.cause).toBeUndefined();
  });

  // A Sass file is never imported as CSS, so no run read it, under either name a build hands its CSS over by.
  it.each([
    ["webpack", "app/globals.scss"],
    ["Turbopack", "app/globals.scss.css"],
  ])("fails for a missing Sass file, as %s names the stylesheet compiled", async (_, from) => {
    await writeFiles({ "index.html": '<p class="widget"></p>', "app/globals.scss": ".widget { color: red; }\n" });

    await expect(run(COMPILED, { stylesheets: ["./app/global.scss"] }, from)).rejects.toThrow(
      /^frisket\/postcss: cannot read \.\/app\/global\.scss: ENOENT/,
    );
  });

  it("fails with the path to list for a package's stylesheet named by its package", async () => {
    await writeFiles({ "index.html": "<p></p>", "node_modules/bootstrap/dist/css/bootstrap.css": ".btn{color:red}" });

    await expect(run(".own{color:teal}", { stylesheets: ["bootstrap/dist/css/bootstrap.css"] })).rejects.toThrow(
      /^frisket\/postcss: cannot read bootstrap\/dist\/css\/bootstrap\.css; a package's stylesheet is listed by its path, as "\.\/node_modules\/bootstrap\/dist\/css\/bootstrap\.css": ENOENT/,
    );
  });

  it("leaves a stylesheet that imports nothing listed as it is, when each listed file can be read", async () => {
    await writeFiles({ "index.html": "<p></p>", "src/widgets.css": COMPILED, "src/theme.scss": "" });
    const input = ".own{color:teal}";

    expect((await run(input, { stylesheets: ["./src/widgets.css", "./src/theme.scss"] })).css).toBe(input);
  });

  it("reads no file for css(file, { text }), which need not exist", async () => {
    await writeFiles({ "index.html": "<p></p>" });
    const input = ".own{color:teal}";

    expect((await run(input, { stylesheets: [cssFile("./src/missing.css", { text: COMPILED })] })).css).toBe(input);
  });

  // A missing file has no real path for an import to reach, so the plugin sets up again after the failure.
  it.each([
    ["a configuration", (): Config | undefined => ({ stylesheets: ["./src/widgets.css"] })],
    ["the config file", (): Config | undefined => undefined],
  ])("checks again on the next run, so a file created since is trimmed with no restart, given %s", async (_, given) => {
    await writeFiles({
      "frisket.config.mjs": `export default { stylesheets: ["./src/widgets.css"] };\n`,
      "index.html": '<p class="widget"></p>',
    });
    const plugin = frisket(given());
    const processed = () =>
      postcss([plugin]).process(`@import "./widgets.css";`, { from: path.join(project, "src", "app.css") });

    await expect(processed()).rejects.toThrow(/^frisket\/postcss: cannot read \.\/src\/widgets\.css: ENOENT/);
    await writeFiles({ "src/widgets.css": COMPILED });
    expect((await processed()).css).toBe(".widget{color:red}");
  });

  it("checks on the first run only, leaving a file deleted since to a run that reads the listed files", async () => {
    await writeFiles({ "index.html": '<p class="widget"></p>', "src/widgets.css": COMPILED, "src/theme.css": "" });
    const plugin = frisket({ stylesheets: ["./src/widgets.css", "./src/theme.css"] });
    const processed = (name: string) =>
      postcss([plugin]).process(".own{color:teal}", { from: path.join(project, "src", name) });

    expect((await processed("app.css")).css).toBe(".own{color:teal}");
    await rm(path.join(project, "src", "widgets.css"));
    expect((await processed("app.css")).css).toBe(".own{color:teal}");
    await expect(processed("theme.css")).rejects.toThrow(
      /^frisket\/postcss: cannot read \.\/src\/widgets\.css: ENOENT/,
    );
  });
});

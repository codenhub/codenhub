import { realpathSync, writeFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { walkProject } from "@codenhub/file-scanner";
import { NodePackageImporter } from "sass";
import type * as Vite from "vite";
import type { InlineConfig, Logger, Plugin, ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { frisket as postcssFrisket } from "../postcss/plugin.ts";
import { type Config, cssFile, type Source, stylesheetOf } from "../source.ts";
import { parse, purge, serialize } from "../trim.ts";
import frisket from "../vite.ts";

// Walked as before, and counted, so a test can tell how often the project was walked.
vi.mock(import("@codenhub/file-scanner"), async (actual) => {
  const scanner = await actual();

  return { ...scanner, walkProject: vi.fn(scanner.walkProject) };
});

/* CI runs this suite against other Vite releases installed under this name,
   since Vitest needs a Vite of its own (`.github/workflows/vite.yml`). */
const vite = (await import(process.env.VITE_UNDER_TEST ?? "vite")) as typeof Vite;
const viteMajor = Number.parseInt(vite.version, 10);
const viteMinor = Number.parseInt(vite.version.split(".")[1], 10);
// Windows links a file only with Developer Mode on or as an administrator.
const canLinkFiles = await probeFileLinks();

let project: string;
let cwd: string;

beforeEach(async () => {
  // As the system resolves it, so a Windows 8.3 short name in the temporary folder does not differ from what Vite reports.
  project = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-vite-")));
  await writeFiles({ "package.json": `{ "name": "fixture", "private": true, "type": "module" }\n` });
  // A plain stylesheet's source reads its file from the working directory.
  cwd = process.cwd();
  process.chdir(project);
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(project, { recursive: true, force: true, maxRetries: 5 });
});

/* A package's source that replaces its imports: `fixture-kit`, its complete
   stylesheet, and `fixture-kit/extra`, an entry of its own. */
const KIT = ".btn{color:red}.card{color:blue}.alert{color:green}";
const EXTRA = ".badge{color:gray}.chip{color:black}";

function kit(stylesheet = KIT): Source {
  const classes = new Set(["btn", "card", "alert", "badge", "chip"]);

  return {
    name: "fixture-kit",
    delivery: { replaces: ["fixture-kit", "fixture-kit/extra"] },
    isClass: (word) => classes.has(word),
    isCopy: (text) => text.includes(KIT),
    css: (found, entry) => serialize(purge(parse(entry === "fixture-kit/extra" ? EXTRA : stylesheet), found)),
  };
}

/* A package's source with a stylesheet of its own: a rule for each `mk-` class found. */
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

/* The chokidar 3 that Vite 5 and 6 bundle drops a change to a file within
   50 ms of its last one and never reports it, so a test that writes a file
   twice in a row waits that long. Seen on Linux in about 1 run in 50. */
const WATCHER_THROTTLE = 60;
const lastWrites = new Map<string, number>();

async function writeFiles(files: Record<string, string>): Promise<void> {
  await Promise.all(
    Object.entries(files).map(async ([name, text]) => {
      const file = path.join(project, name);
      const wait = (lastWrites.get(file) ?? -Infinity) + WATCHER_THROTTLE - performance.now();

      if (wait > 0) {
        await delay(wait);
      }
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
      lastWrites.set(file, performance.now());
    }),
  );
}

async function probeFileLinks(): Promise<boolean> {
  const folder = await mkdtemp(path.join(tmpdir(), "frisket-vite-link-"));

  try {
    await writeFile(path.join(folder, "target"), "");
    await symlink(path.join(folder, "target"), path.join(folder, "link"), "file");

    return true;
  } catch (error) {
    if ((error as { code?: string }).code !== "EPERM") {
      throw error;
    }

    return false;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// A configuration of `sources`, each a stylesheet or a preset by what it is.
const listing = (sources: readonly Source[]): Config => ({
  presets: sources.filter((source) => stylesheetOf(source) === undefined),
  stylesheets: sources.filter((source) => stylesheetOf(source) !== undefined),
});

// The CSS a production build emits, every file of it in name order, and its pages.
async function build(
  sources: readonly Source[] = [kit()],
  config: InlineConfig = {},
  content?: string[],
): Promise<{ css: string; html: string }> {
  await vite.build({
    root: project,
    configFile: false,
    logLevel: "silent",
    plugins: [frisket({ ...listing(sources), content })],
    ...config,
  });

  const folder = path.join(project, config.build?.outDir ?? "dist");
  const files = (await readdir(folder, { recursive: true })).toSorted();
  const read = (extension: string) =>
    Promise.all(
      files.filter((name) => name.endsWith(extension)).map((name) => readFile(path.join(folder, name), "utf8")),
    );

  return { css: (await read(".css")).join(""), html: (await read(".html")).join("") };
}

async function serve(sources: readonly Source[], config: InlineConfig = {}): Promise<ViteDevServer> {
  return vite.createServer({
    root: project,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true, watch: null },
    plugins: [frisket(listing(sources))],
    ...config,
  });
}

// A module's exports, loaded through a dev server the way server-side rendering loads them.
async function loadInDev(url: string, sources: readonly Source[]): Promise<Record<string, string>> {
  const server = await serve(sources);

  try {
    return (await server.ssrLoadModule(url)) as Record<string, string>;
  } finally {
    await server.close();
  }
}

// Decode the map in the stylesheet Vite injects into the page, before the module's own JS map.
async function mappedCss(server: ViteDevServer, url: string) {
  const module = await server.transformRequest(url);
  const css = JSON.parse(/__vite__css\s*=\s*("(?:[^"\\]|\\.)*")/.exec(module!.code)![1]!) as string;

  expect(css.match(/sourceMappingURL=/g)).toHaveLength(1);
  const encoded = /sourceMappingURL=data:[^,]+,([\w+/=]+)/.exec(css)![1]!;
  const map = new SourceMap(JSON.parse(Buffer.from(encoded, "base64").toString()));

  return { css, map };
}

// Collects the warnings a build or server logs. Rolldown adds a `[PLUGIN_TIMINGS]` notice when a build runs slowly,
// as on a loaded machine, so it is left out: it says nothing about frisket (#913).
function collectingLogger(warnings: string[]): Logger {
  const logger = vite.createLogger("silent");
  const collect = (message: string) => {
    if (!message.includes("[PLUGIN_TIMINGS]")) {
      warnings.push(message);
    }
  };

  return { ...logger, warn: collect, warnOnce: collect };
}

async function readCss(folder: string): Promise<string> {
  const files = (await readdir(folder, { recursive: true })).filter((name) => name.endsWith(".css")).toSorted();

  return (await Promise.all(files.map((name) => readFile(path.join(folder, name), "utf8")))).join("");
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function hasRuleFor(css: string, name: string): boolean {
  return css.includes(`.${name}{`);
}

const PAGE = (body: string, script = "/main.js") =>
  `<!doctype html><html><head><script type="module" src="${script}"></script></head><body>${body}</body></html>\n`;

describe("frisket/vite: an import a source replaces", () => {
  it("resolves to the CSS the source writes for the classes the project's files name", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    const { css } = await build();

    expect(hasRuleFor(css, "btn")).toBe(true);
    expect(hasRuleFor(css, "card")).toBe(false);
  });

  it("drops the rules of an element no file shows, and keeps those of one a file does", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    const { css } = await build([kit(`${KIT}table{color:navy}button{color:teal}`)]);

    expect(css).not.toContain("table{");
    expect(css).toContain("button{color:teal}");
  });

  it("resolves a Sass pkg: URL of the package's name to the CSS the source writes", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn">Save</button>`),
      "main.js": `import "./app.scss";\n`,
      "app.scss": `@use "pkg:fixture-kit";\n`,
    });

    const { css } = await build(undefined, {
      css: { preprocessorOptions: { scss: { importers: [new NodePackageImporter(project)] } } },
    });

    expect(hasRuleFor(css, "btn")).toBe(true);
    expect(hasRuleFor(css, "card")).toBe(false);
  });

  it("keeps what keep names though no file shows it", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    const { css } = await build(undefined, {
      plugins: [frisket({ presets: [kit(`${KIT}table{color:navy}`)], keep: ["table", ".card"] })],
    });

    expect(css).toContain("table{color:navy}");
    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "alert")).toBe(false);
  });

  it("keeps everything inside an element followed by * in keep, and the classes braces give", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    const { css } = await build(undefined, {
      plugins: [
        frisket({
          presets: [kit(`${KIT}article h2 > em{color:navy}article+aside{color:teal}`)],
          keep: ["article *", ".{card,alert}"],
        }),
      ],
    });

    expect(css).toContain("article h2>em{color:navy}");
    expect(css).not.toContain("aside");
    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "alert")).toBe(true);
  });

  it("keeps each element a keep pattern matches", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    const { css } = await build(undefined, {
      plugins: [frisket({ presets: [kit(`${KIT}table{color:navy}thead{color:teal}`)], keep: [/^tab/] })],
    });

    expect(css).toContain("table{color:navy}");
    expect(css).not.toContain("thead{");
  });

  it("reads a file with the reader languages maps its ending to", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn">Save</button>`),
      "main.js": `import "fixture-kit";\n`,
      "views/card.pug": "article\n",
    });

    const { css } = await build(undefined, {
      plugins: [
        frisket({
          presets: [kit()],
          languages: { ".pug": async () => ({ classes: ["card"], elements: [], ids: [], attributes: [] }) },
        }),
      ],
    });

    expect(hasRuleFor(css, "card")).toBe(true);
  });

  it("drops, with dropUnreferenced listing kinds, only what nothing reads of those kinds", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn">Save</button>`),
      "main.js": `import "fixture-kit";\n`,
    });

    const { css } = await build(undefined, {
      plugins: [
        frisket({
          presets: [kit(`:root{--unused:red}.btn{color:navy}@keyframes gone{to{opacity:1}}`)],
          dropUnreferenced: ["property"],
        }),
      ],
    });

    expect(css).not.toContain("--unused");
    expect(css).toContain("@keyframes gone");
  });

  it("drops, with dropUnreferenced, the custom properties nothing reads, a project stylesheet included", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn">Save</button>`),
      "main.js": `import "fixture-kit";\nimport "./theme.css";\n`,
      "theme.css": `.banner{color:var(--accent)}\n`,
    });

    const { css } = await build(undefined, {
      plugins: [
        frisket({
          presets: [kit(`:root{--accent:teal;--unused:red;--brand:navy}.btn{color:var(--brand)}`)],
          dropUnreferenced: true,
        }),
      ],
    });

    expect(css).toContain("--accent:teal");
    expect(css).toContain("--brand:navy");
    expect(css).not.toContain("--unused");
  });

  it("writes a report of each selector dropped and the names it lacks", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    await build(undefined, {
      plugins: [frisket({ presets: [kit(`${KIT}table td{margin:0}`)], report: "report.json" })],
    });

    expect(JSON.parse(await readFile(path.join(project, "report.json"), "utf8"))).toEqual({
      frisket: "report",
      summary: "Dropped 1 selector.",
      selectors: [{ source: "fixture-kit", selector: "table td", missing: ["table", "td"] }],
      unreferenced: [],
      kept: [
        { source: "fixture-kit", selector: ".btn", keptBy: null, names: [{ name: ".btn", reason: "from index.html" }] },
      ],
    });
  });

  it("writes each entry the source names for that entry", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn badge">Save</button>`),
      "entry.js": `export { default } from "fixture-kit/extra?raw";\n`,
    });

    const { default: css } = await loadInDev("/entry.js", [kit()]);

    expect(css).toBe(".badge{color:gray}");
  });

  it.each([
    ["a stylesheet", { "main.js": `import "./app.css";\n`, "app.css": `@import "fixture-kit";\n` }],
    ["a ?url import", { "main.js": `import href from "fixture-kit?url";\nconsole.log(href);\n` }],
  ])("resolves through %s, and warns of nothing", async (_route, files) => {
    const warnings: string[] = [];

    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), ...files });

    // Vite 5.0 inlines a `?url` stylesheet this small as a data URL, which emits no file to read.
    const { css } = await build([kit()], {
      build: { assetsInlineLimit: 0 },
      customLogger: collectingLogger(warnings),
    });

    expect(hasRuleFor(css, "btn")).toBe(true);
    expect(hasRuleFor(css, "card")).toBe(false);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([]);
  });

  it("keeps a project's own alias for an import, and warns once naming it", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<button class="btn">Save</button>`),
      "main.js": `import "fixture-kit";\n`,
      "vendor/kit.css": ".vendored{color:red}",
    });

    const { css } = await build([kit()], {
      customLogger: collectingLogger(warnings),
      logLevel: "warn",
      resolve: { alias: { "fixture-kit": path.join(project, "vendor/kit.css") } },
    });

    expect(css).toContain(".vendored{");
    expect(warnings.filter((warning) => warning.includes('resolve.alias already maps "fixture-kit"'))).toHaveLength(1);
  });
});

describe("frisket/vite: a plain stylesheet", () => {
  const WIDGETS = ".widget{color:red}.gadget{color:blue}";

  it("warns where an unclosed block opened and still builds the stylesheet", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/widgets.css": "\n.widget{color:red",
    });

    const { css } = await build([cssFile("src/widgets.css")], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(warnings).toContain(
      "frisket/vite: src/widgets.css:2: a block opened here is never closed; frisket closed it at the end of the file.",
    );
  });

  it("writes a preset without a delivery at the top of the first listed stylesheet", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget mt-4">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/widgets.css": WIDGETS,
    });

    const { css } = await build(undefined, {
      plugins: [
        frisket({
          stylesheets: [cssFile("src/widgets.css")],
          presets: [{ name: "app", rules: [{ name: "mt-4", css: "margin-top:1rem" }] }],
        }),
      ],
    });

    expect(css).toMatch(/\.mt-4\{margin-top:1rem\}\s*\.widget\{color:red\}/);
    expect(hasRuleFor(css, "gadget")).toBe(false);
  });

  it("fails on a stylesheet nested more than a thousand levels deep, naming it and the line", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/widgets.css": `${".widget{\n".repeat(1002)}color:red${"}".repeat(1002)}`,
    });

    await expect(build([cssFile("src/widgets.css")])).rejects.toThrow(
      "src/widgets.css:1001: nests more than 1000 levels deep",
    );
  });

  it("builds a nested selector past a million characters with its parents written in", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="a b">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/widgets.css": `${".a,.b{\n".repeat(30)}color:red${"}".repeat(30)}`,
    });

    // Vite's minifier writes nesting out for older browsers, here 2³⁰ selectors, so the build targets current ones.
    const { css } = await build([cssFile("src/widgets.css")], { build: { cssTarget: "esnext" } });

    expect(css).toContain("color:red");
  }, 10_000);

  it("logs once, after a build, how much of the stylesheet it kept", async () => {
    const infos: string[] = [];
    const logger = vite.createLogger("silent");

    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/widgets.css": WIDGETS,
    });

    await build([cssFile("src/widgets.css")], {
      customLogger: { ...logger, info: (message) => infos.push(message) },
    });

    expect(infos.filter((info) => info.startsWith("frisket/vite:"))).toEqual([
      "frisket/vite: src/widgets.css: kept 18 of 37 bytes, 51% trimmed",
    ]);
  });

  it("keeps a rule after a keep comment, and warns where a keep end has no start", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<p>Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/widgets.css": "/* frisket keep */.tip{color:red}.gadget{color:blue}\n/* frisket keep end */",
    });

    const { css } = await build([cssFile("src/widgets.css")], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "tip")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(warnings).toContain(
      "frisket/vite: src/widgets.css:2: /* frisket keep end */ has no start; frisket ignored it.",
    );
  });

  it("warns once which classes a file builds at runtime lost their rules", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";\nexport const size = (s) => `widget size-${s}`;',
      "src/widgets.css": ".widget{color:red}.size-sm{color:blue}.size-lg{color:tan}",
    });

    await build([cssFile("src/widgets.css")], { customLogger: collectingLogger(warnings) });

    expect(warnings.filter((warning) => warning.includes("at runtime"))).toEqual([
      'frisket/vite: src/main.js builds class names that start with "size-" at runtime, and no file writes .size-lg, .size-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".size-{lg,sm}".',
    ]);
  });

  it("warns of the rules a preset without a delivery lost, written with the first stylesheet", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<p class="widget mt-4">Hi</p>`, "/src/main.js"),
      "src/main.js": 'import "./widgets.css";',
      "src/Page.jsx": "export const Page = () => <Modal />;\n",
      "src/widgets.css": ".widget{color:red}",
    });

    const plugins = frisket({
      stylesheets: ["src/widgets.css"],
      presets: [
        {
          name: "app",
          rules: [{ name: "mt-4", css: "margin-top:1rem" }],
          stylesheets: () => [{ css: "dialog{margin:0}", keys: {} }],
        },
      ],
    });

    await vite.build({ root: project, configFile: false, customLogger: collectingLogger(warnings), plugins });

    expect(warnings.filter((warning) => warning.includes(" lost "))).toEqual([
      expect.stringMatching(
        /^frisket\/vite: app lost 1 rule that needs elements or attributes no file shows, as dialog, /,
      ),
    ]);
  });

  const BUTTONS = ["check", "close", "group", "lg", "link", "primary", "secondary", "sm", "toolbar"]
    .map((variant) => `.btn-${variant}{color:red}`)
    .join("");
  const BUTTON_FILES = {
    "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
    "src/main.js": 'import "./widgets.css";\nimport { button } from "./Button.js";\nbutton();',
    "src/Button.js": "export const button = (variant = 'secondary') => 'btn ' + 'btn-' + variant;",
    "src/widgets.css": `.widget{color:red}.btn{color:blue}${BUTTONS}`,
  };

  it("warns of a class built at runtime after Vite's banner, suggesting first what its file writes", async () => {
    const lines: string[] = [];
    const logger = collectingLogger(lines);

    await writeFiles(BUTTON_FILES);
    await build([cssFile("src/widgets.css")], {
      customLogger: { ...logger, info: (message) => lines.push(message) },
    });

    const banner = lines.findIndex((line) => line.includes("building"));
    const notice = lines.findIndex((line) => line.includes("at runtime"));

    expect(banner).toBeGreaterThanOrEqual(0);
    expect(notice).toBeGreaterThan(banner);
    expect(lines[notice]).toContain('add those to keep, as ".btn-{secondary,check,close}"');
  });

  it("warns in dev of a class built at runtime once a page loads the stylesheet, not as the server starts", async () => {
    const warnings: string[] = [];

    await writeFiles(BUTTON_FILES);

    const server = await serve([cssFile("src/widgets.css")], { customLogger: collectingLogger(warnings) });

    try {
      expect(warnings.filter((warning) => warning.includes("at runtime"))).toEqual([]);
      await server.transformRequest("/src/main.js");
      await vi.waitFor(() => expect(warnings.filter((warning) => warning.includes("at runtime"))).toHaveLength(1));
    } finally {
      await server.close();
    }
  });

  it.each(["script", "stylesheet"])("maps the CSS a %s imports back to the original rules in dev", async (route) => {
    const original = ".unused{\n  color:red\n}\n  .widget{background:url(./badge.svg);color:blue}.widget{color:tan}";

    await writeFiles({
      "index.html": PAGE('<p class="widget"></p>', "/src/main.js"),
      "src/main.js": 'import "./vendor/widgets.css";',
      "src/app.css": '@import "./vendor/widgets.css";',
      "src/vendor/widgets.css": original,
      "src/vendor/badge.svg": "<svg/>",
    });

    const server = await serve([cssFile("src/vendor/widgets.css")], {
      css: { devSourcemap: true },
      build: { assetsInlineLimit: 0 },
    });

    try {
      const script = await server.transformRequest("/src/main.js");
      const url =
        route === "script" ? /["']([^"']*\/frisket\/[^"']*\.css)["']/.exec(script!.code)![1]! : "/src/app.css";
      const { css, map } = await mappedCss(server, url);

      expect(css).not.toContain(".unused");
      expect(css).toContain("/src/vendor/badge.svg");
      for (const start of [".widget{background", "color:blue", ".widget{color:tan"]) {
        const lines = css.split("\n");
        const line = lines.findIndex((text) => text.includes(start));

        expect(map.findEntry(line, lines[line]!.indexOf(start))).toMatchObject({
          originalSource: expect.stringMatching(/\/src\/vendor\/widgets\.css$/),
          originalLine: 3,
          originalColumn: original.split("\n")[3]!.indexOf(start),
        });
      }
      expect(map.payload.sourcesContent).toContain(original);
    } finally {
      await server.close();
    }
  });

  it.each([
    ["a script", { "src/main.js": `import "./vendor/widgets.css";\n` }],
    ["a stylesheet", { "src/main.js": `import "./app.css";\n`, "src/app.css": `@import "./vendor/widgets.css";\n` }],
    [
      "a stylesheet in another folder",
      { "src/main.js": `import "./app/app.css";\n`, "src/app/app.css": `@import "../vendor/widgets.css";\n` },
    ],
  ])("is trimmed where %s imports it", async (_route, files) => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/vendor/widgets.css": WIDGETS,
      ...files,
    });

    const { css } = await build([cssFile("src/vendor/widgets.css")]);

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
  });

  it("is trimmed where another listed stylesheet imports it", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget card">Hi</p>`, "/src/main.js"),
      "src/main.js": `import "./app.css";\n`,
      "src/app.css": `@import "./vendor/widgets.css";.card{margin:0}.unused{margin:1px}`,
      "src/vendor/widgets.css": WIDGETS,
    });

    const infos: string[] = [];
    const warnings: string[] = [];
    const logger = collectingLogger(warnings);
    const { css } = await build([cssFile("src/vendor/widgets.css"), cssFile("src/app.css")], {
      customLogger: { ...logger, info: (message) => infos.push(message) },
    });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "unused")).toBe(false);
    // It reached the page through app.css's copy, which imports its copy.
    expect(warnings).toEqual([]);
    // Each measured as its file writes it, the @import as written too, not as it names the copy.
    expect(infos.filter((info) => info.startsWith("frisket/vite:"))).toEqual([
      "frisket/vite: src/vendor/widgets.css: kept 18 of 37 bytes, 51% trimmed",
      "frisket/vite: src/app.css: kept 46 of 65 bytes, 29% trimmed",
    ]);
  });

  it("hands PostCSS the trimmed copy of a JavaScript import, so frisket/postcss does not scan again", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/main.js": `import "./vendor/widgets.css";`,
      "src/vendor/widgets.css": WIDGETS,
    });
    const sources = [cssFile("src/vendor/widgets.css")];
    // A second scan would fail on the unmatched content entry.
    const { css } = await build(sources, {
      css: { postcss: { plugins: [postcssFrisket({ stylesheets: sources, content: ["missing/*"] })] } },
    });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
  });

  it("leaves another stylesheet of the same name whole", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/vendor/widgets.css": WIDGETS,
      "src/other/widgets.css": ".other{color:red}.unused{color:blue}",
      "src/main.js": `import "./vendor/widgets.css";\nimport "./other/widgets.css";\n`,
    });

    const { css } = await build([cssFile("src/vendor/widgets.css")]);

    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(hasRuleFor(css, "unused")).toBe(true);
  });

  it("trims each of two configured stylesheets of the same name", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget other">Hi</p>`, "/src/main.js"),
      "src/vendor/widgets.css": WIDGETS,
      "src/other/widgets.css": ".other{color:green}.unused{color:blue}",
      "src/main.js": `import "./vendor/widgets.css";\nimport "./other/widgets.css";\n`,
    });

    const { css } = await build([cssFile("src/vendor/widgets.css"), cssFile("src/other/widgets.css")]);

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "other")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(hasRuleFor(css, "unused")).toBe(false);
  });

  it("keeps the files it imports and the files its rules name, by paths relative to it", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
      "src/vendor/widgets.css": `@import "./reset.css";.widget{background:url(./badge.svg)}${WIDGETS}`,
      "src/vendor/reset.css": ".reset{margin:0}",
      "src/vendor/badge.svg": `<svg xmlns="http://www.w3.org/2000/svg"></svg>\n`,
      "src/main.js": `import "./vendor/widgets.css";\n`,
    });

    const { css } = await build([cssFile("src/vendor/widgets.css")], { build: { assetsInlineLimit: 0 } });

    expect(hasRuleFor(css, "reset")).toBe(true);
    expect(css).toMatch(/url\("?\/assets\/badge-[\w-]+\.svg"?\)/);
    expect(hasRuleFor(css, "gadget")).toBe(false);
  });
});

describe("frisket/vite: every way an import names a plain stylesheet", () => {
  const WIDGETS = ".widget{color:red}.gadget{color:blue}";
  const PACKAGE = {
    "node_modules/fixture-css/package.json": '{ "name": "fixture-css", "style": "dist/widgets.css" }\n',
    "node_modules/fixture-css/dist/widgets.css": WIDGETS,
  };
  const LISTED = "node_modules/fixture-css/dist/widgets.css";

  it.each([
    ["a script, by the package's path", { "main.js": 'import "fixture-css/dist/widgets.css";' }],
    [
      "a stylesheet, by the package's path",
      { "main.js": 'import "./app.css";', "app.css": '@import "fixture-css/dist/widgets.css";' },
    ],
    [
      "a stylesheet, by url()",
      { "main.js": 'import "./app.css";', "app.css": '@import url("fixture-css/dist/widgets.css");' },
    ],
    ["a stylesheet, by the package's name", { "main.js": 'import "./app.css";', "app.css": '@import "fixture-css";' }],
    [
      "a stylesheet, by a name beside it",
      { "main.js": 'import "./src/app.css";', "src/app.css": '@import "widgets.css";', "src/widgets.css": WIDGETS },
    ],
    [
      "a Sass stylesheet, by @use without .css",
      { "main.js": 'import "./app.scss";', "app.scss": '@use "fixture-css/dist/widgets";' },
    ],
    [
      "a Sass stylesheet, by @use with .css",
      { "main.js": 'import "./app.scss";', "app.scss": '@use "fixture-css/dist/widgets.css";' },
    ],
    [
      "a Sass stylesheet, by a plain CSS @import",
      { "main.js": 'import "./app.scss";', "app.scss": '@import "fixture-css/dist/widgets.css";' },
    ],
  ])("trims the stylesheet an import from %s reaches", async (_route, files: Record<string, string>) => {
    await writeFiles({ ...PACKAGE, "index.html": PAGE(`<p class="widget">Hi</p>`), ...files });
    const warnings: string[] = [];
    const listed = "src/widgets.css" in files ? "src/widgets.css" : LISTED;

    const { css } = await build([cssFile(listed)], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(warnings.filter((warning) => /frisket|customResolver|deprecated/i.test(warning))).toEqual([]);
  });

  it("leaves a Sass @use of the package's name to the Sass entry it has", async () => {
    await writeFiles({
      "node_modules/fixture-css/package.json":
        '{ "name": "fixture-css", "style": "dist/widgets.css", "sass": "scss/index.scss" }\n',
      "node_modules/fixture-css/dist/widgets.css": WIDGETS,
      "node_modules/fixture-css/scss/index.scss": "$tone: red !default;\n.sassy{color:$tone}",
      "index.html": PAGE(`<p class="widget sassy">Hi</p>`),
      "main.js": 'import "./app.scss";',
      "app.scss": '@use "fixture-css" with ($tone: blue);',
    });

    const { css } = await build([cssFile(LISTED)], { customLogger: collectingLogger([]) });

    expect(hasRuleFor(css, "sassy")).toBe(true);
    expect(hasRuleFor(css, "widget")).toBe(false);
  });

  // Sass's own importer of `pkg:` URLs, which a project adds itself. Vite 5 calls Sass's legacy API, which takes it as
  // `pkgImporter`, an option the types of the workspace's Vite no longer name.
  const SASS_PACKAGES = (): InlineConfig => ({
    css: {
      preprocessorOptions: {
        scss:
          viteMajor === 5
            ? ({ pkgImporter: new NodePackageImporter(project) } as object)
            : { importers: [new NodePackageImporter(project)] },
      },
    },
  });

  it.each([
    ["by its path", '@use "pkg:fixture-css/dist/widgets";'],
    ["by its path with .css", '@use "pkg:fixture-css/dist/widgets.css";'],
    ["by its name", '@use "pkg:fixture-css";'],
    ["by a plain CSS @import", '@import "pkg:fixture-css/dist/widgets.css";'],
  ])("trims the stylesheet a Sass pkg: URL reaches %s", async (_route, use) => {
    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": 'import "./app.scss";',
      "app.scss": use,
    });
    const warnings: string[] = [];

    const { css } = await build([cssFile(LISTED)], { ...SASS_PACKAGES(), customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([]);
  });

  // Sass reads the first of the `sass`, `style`, and `default` conditions, and the `sass` field before the `style` field.
  it.each([
    ["exports, style first", { exports: { ".": { style: "./dist/widgets.css", sass: "./scss/index.scss" } } }, true],
    ["exports, sass first", { exports: { ".": { sass: "./scss/index.scss", style: "./dist/widgets.css" } } }, false],
    ["fields", { style: "dist/widgets.css", sass: "scss/index.scss" }, false],
  ])("reaches the entry Sass's package importer picks for a pkg: URL, by %s", async (_route, entries, isTrimmed) => {
    await writeFiles({
      "node_modules/fixture-css/package.json": JSON.stringify({ name: "fixture-css", ...entries }),
      "node_modules/fixture-css/dist/widgets.css": WIDGETS,
      "node_modules/fixture-css/scss/index.scss": ".sassy{color:red}",
      "index.html": PAGE(`<p class="widget sassy">Hi</p>`),
      "main.js": 'import "./app.scss";',
      "app.scss": '@use "pkg:fixture-css";',
    });

    const { css } = await build([cssFile(LISTED)], { ...SASS_PACKAGES(), customLogger: collectingLogger([]) });

    expect(hasRuleFor(css, "widget")).toBe(isTrimmed);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(hasRuleFor(css, "sassy")).toBe(!isTrimmed);
  });

  it("trims what a Sass pkg: URL compiles in, the package's Sass entry too, when the Sass file is listed", async () => {
    await writeFiles({
      "node_modules/fixture-css/package.json": JSON.stringify({
        name: "fixture-css",
        exports: { ".": { sass: "./scss/index.scss", style: "./dist/widgets.css" } },
      }),
      "node_modules/fixture-css/dist/widgets.css": WIDGETS,
      "node_modules/fixture-css/scss/index.scss": ".sassy{color:red}.unused{color:gray}",
      "index.html": PAGE(`<p class="sassy">Hi</p>`),
      "main.js": 'import "./app.scss";',
      "app.scss": '@use "pkg:fixture-css";',
    });

    const { css } = await build([cssFile("app.scss")], { ...SASS_PACKAGES(), customLogger: collectingLogger([]) });

    expect(hasRuleFor(css, "sassy")).toBe(true);
    expect(hasRuleFor(css, "unused")).toBe(false);
  });

  it("leaves a Sass @use to the Sass file beside a listed stylesheet of the same name", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget sassy">Hi</p>`),
      "main.js": 'import "./src/app.scss";',
      "src/app.scss": '@use "./widgets" as w;\n.app{color:w.$tone}',
      "src/widgets.scss": "$tone: red;\n.sassy{color:$tone}",
      "src/widgets.css": WIDGETS,
    });

    const { css } = await build([cssFile("src/widgets.css")], { customLogger: collectingLogger([]) });

    // From widgets.scss, its variable read, and nothing from widgets.css.
    expect(css.trim()).toBe(".sassy,.app{color:red}");
  });

  it("trims the stylesheet a Sass style block of a component reaches by @use", async () => {
    // As @vitejs/plugin-vue serves a `<style lang="scss">` block: the component's path, its language in the query.
    const block = path.join(project, "src", "App.vue") + "?vue&type=style&index=0&lang.scss";
    const component: Vite.Plugin = {
      name: "component",
      resolveId: (id) => (id.startsWith("/src/App.vue?") ? block : undefined),
      load: (id) => (id === block ? '@use "fixture-css/dist/widgets";\n' : undefined),
    };

    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": 'import "/src/App.vue?vue&type=style&index=0&lang.scss";',
    });

    const { css } = await build(undefined, { plugins: [component, frisket({ stylesheets: [cssFile(LISTED)] })] });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
  });

  it("trims the stylesheet a stylesheet reaches by the package's name, as pnpm links the package", async () => {
    const store = "node_modules/.pnpm/fixture-css@1.0.0/node_modules/fixture-css";
    const warnings: string[] = [];

    await writeFiles({
      [`${store}/package.json`]: PACKAGE["node_modules/fixture-css/package.json"],
      [`${store}/dist/widgets.css`]: WIDGETS,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": 'import "./app.css";',
      "app.css": '@import "fixture-css";',
    });
    await symlink(path.join(project, store), path.join(project, "node_modules/fixture-css"), "junction");

    const { css } = await build([cssFile(LISTED)], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([]);
  });

  it("leaves an import of another file of the same name as written", async () => {
    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": 'import "fixture-css/dist/widgets.css";\nimport "./vendor/widgets.css";',
      "vendor/widgets.css": ".gizmo{color:tan}",
    });

    const { css } = await build([cssFile(LISTED)]);

    expect(hasRuleFor(css, "gizmo")).toBe(true);
    expect(hasRuleFor(css, "gadget")).toBe(false);
  });

  it("warns of a listed stylesheet no import reached, and logs nothing kept for it", async () => {
    const infos: string[] = [];
    const warnings: string[] = [];
    const logger = collectingLogger(warnings);

    await writeFiles({
      ...PACKAGE,
      "node_modules/fixture-css/dist/widgets.min.css": WIDGETS,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": 'import "fixture-css/dist/widgets.min.css";',
    });

    const { css } = await build([cssFile(LISTED)], {
      customLogger: { ...logger, info: (message) => infos.push(message) },
    });

    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(infos.filter((info) => info.startsWith("frisket/vite:"))).toEqual([]);
    expect(warnings).toEqual([
      `frisket/vite: no import reached ${LISTED}, so nothing was trimmed for it; import the file stylesheets lists, as an import of another copy of it, such as a .min.css, ships whole.`,
    ]);
  });

  it("says no rules of a class built at runtime were dropped from a listed stylesheet no import reached", async () => {
    const warnings: string[] = [];

    await writeFiles({
      ...PACKAGE,
      "node_modules/fixture-css/dist/widgets.min.css": WIDGETS,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      // The shipped copy holds every rule, `gadget-`'s among them.
      "main.js": 'import "fixture-css/dist/widgets.min.css";\nexport const gadget = (s) => `gadget-${s}`;',
      [LISTED]: `${WIDGETS}.gadget-lg{color:tan}`,
    });

    await build([cssFile(LISTED)], { customLogger: collectingLogger(warnings) });

    expect(warnings).toEqual([
      `frisket/vite: no import reached ${LISTED}, so nothing was trimmed for it; import the file stylesheets lists, as an import of another copy of it, such as a .min.css, ships whole.`,
    ]);
  });
});

describe("frisket/vite: a package's stylesheet stylesheets does not list", () => {
  const WIDGETS = ".widget{color:red}.gadget{color:blue}";
  const UNLISTED = "node_modules/fixture-css/dist/widgets.css";
  const PACKAGE = {
    "node_modules/fixture-css/package.json": '{ "name": "fixture-css", "style": "dist/widgets.css" }\n',
    [UNLISTED]: WIDGETS,
  };
  const WARNING = `frisket/vite: ${UNLISTED} ships whole, all 37 bytes of it, as stylesheets does not list it; to trim it, add "./${UNLISTED}" to stylesheets.`;

  it("warns once that a stylesheet scripts import ships whole, naming its size and the entry to add", async () => {
    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="widget card">Hi</p>`),
      "main.js": `import "fixture-css/dist/widgets.css";\nimport "./other.js";\nimport "./src/app.css";`,
      "other.js": 'import "fixture-css/dist/widgets.css";',
      "src/app.css": ".card{margin:0}",
    });
    const warnings: string[] = [];

    const { css } = await build([cssFile("src/app.css")], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([WARNING]);
  });

  it("warns that a stylesheet a listed stylesheet's @import reaches ships whole", async () => {
    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="widget card">Hi</p>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": '@import "fixture-css";.card{margin:0}.unused{margin:1px}',
    });
    const warnings: string[] = [];

    const { css } = await build([cssFile("src/app.css")], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(hasRuleFor(css, "unused")).toBe(false);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([WARNING]);
  });

  it("warns that a stylesheet another package's stylesheet's @import reaches ships whole", async () => {
    await writeFiles({
      ...PACKAGE,
      "node_modules/fixture-theme/package.json": '{ "name": "fixture-theme" }\n',
      "node_modules/fixture-theme/theme.css": '@import "fixture-css";.theme{margin:0}',
      "index.html": PAGE(`<p class="widget card">Hi</p>`),
      "main.js": 'import "fixture-theme/theme.css";\nimport "./src/app.css";',
      "src/app.css": ".card{margin:0}",
    });
    const warnings: string[] = [];

    const { css } = await build([cssFile("src/app.css")], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:")).toSorted()).toEqual(
      [
        `frisket/vite: node_modules/fixture-theme/theme.css ships whole, all 38 bytes of it, as stylesheets does not list it; to trim it, add "./node_modules/fixture-theme/theme.css" to stylesheets.`,
        WARNING,
      ].toSorted(),
    );
  });

  it("does not warn of the stylesheet a preset's own CSS comes after", async () => {
    await writeFiles({
      "node_modules/fixture-marks/package.json": '{ "name": "fixture-marks", "style": "base.css" }\n',
      "node_modules/fixture-marks/base.css": ".mk-base{margin:0}",
      "index.html": PAGE(`<p class="mk-star">Hi</p>`),
      "main.js": 'import "fixture-marks/base.css";',
    });
    const warnings: string[] = [];

    await build([marks()], { customLogger: collectingLogger(warnings) });

    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([]);
  });

  it("does not warn of a build only for the server", async () => {
    await writeFiles({
      ...PACKAGE,
      "entry.js": 'import "fixture-css/dist/widgets.css";\nimport "./src/app.css";\nexport const x = 1;',
      "src/app.css": ".card{margin:0}",
    });
    const warnings: string[] = [];

    await build([cssFile("src/app.css")], {
      customLogger: collectingLogger(warnings),
      build: { ssr: "entry.js" },
    });

    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([]);
  });
});

describe("frisket/vite: a CSS module", () => {
  const FILES = {
    "index.html": PAGE(`<p class="ghost">Hi</p>`, "/src/main.js"),
    "src/Button.module.css": '.primary{composes:base from "./base.module.css";color:red}.ghost{color:blue}',
    "src/base.module.css": ".base{margin:0}",
    // Used, not only exported: before Vite 8, a build drops a CSS module whose classes no code reads.
    "src/main.js":
      'import styles from "./Button.module.css";\nexport const primary = styles.primary;\nglobalThis.primary = primary;\n',
  };

  it("keeps the classes the files that import it read, and stays a module", async () => {
    await writeFiles(FILES);

    const { css } = await build([cssFile("src/Button.module.css")]);

    expect(css).toMatch(/\._primary_[\w-]+\{/);
    expect(css).not.toMatch(/ghost/);
    expect(css).toMatch(/\._base_[\w-]+\{/);
  });

  it("gives the importer the class names Vite hashes, those it composes included", async () => {
    await writeFiles(FILES);

    const { primary } = await loadInDev("/src/main.js", [cssFile("src/Button.module.css")]);

    expect(primary).toMatch(/^_primary_[\w-]+ _base_[\w-]+$/);
  });
});

describe("frisket/vite: a stylesheet of a source's own", () => {
  it("is linked from every page of a build, as an asset", async () => {
    await writeFiles({
      "index.html": PAGE(`<i class="mk-star"></i>`),
      "about.html": PAGE(`<p>About</p>`),
      "main.js": `console.log("app");\n`,
    });

    const { css, html } = await build([marks()], {
      build: { rollupOptions: { input: [path.join(project, "index.html"), path.join(project, "about.html")] } },
    });

    expect(css).toBe(`.mk-star{content:"star"}`);
    expect(html.match(/<link rel="stylesheet" href="\/assets\/marks-[\w-]+\.css">/g)).toHaveLength(2);
  });

  it("is served as its module, and linked from every page in dev", async () => {
    await writeFiles({ "index.html": PAGE(`<i class="mk-star"></i>`), "main.js": "" });

    const server = await serve([marks()], { appType: "spa" });

    try {
      const html = await server.transformIndexHtml(
        "/index.html",
        await readFile(path.join(project, "index.html"), "utf8"),
      );
      const module = await server.transformRequest("/@id/virtual:marks.css");

      expect(html).toContain(`<script type="module" src="/@id/virtual:marks.css"></script>`);
      expect(module?.code).toContain(String.raw`.mk-star{content:\"star\"}`);
    } finally {
      await server.close();
    }
  });

  it("is served as CSS for a module name with no extension", async () => {
    await writeFiles({ "index.html": PAGE(`<i class="mk-star"></i>`), "main.js": "" });

    const source: Source = { ...marks(), delivery: { module: "virtual:marks", after: "fixture-marks" } };
    const server = await serve([source], { appType: "spa" });

    try {
      const html = await server.transformIndexHtml(
        "/index.html",
        await readFile(path.join(project, "index.html"), "utf8"),
      );
      const module = await server.transformRequest("/@id/virtual:marks.css");

      expect(html).toContain(`<script type="module" src="/@id/virtual:marks.css"></script>`);
      expect(module?.code).toContain(String.raw`.mk-star{content:\"star\"}`);
      expect((await build([source])).css).toBe(`.mk-star{content:"star"}`);
    } finally {
      await server.close();
    }
  });

  it("is written beside a source that replaces imports, each with its own classes", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn"><i class="mk-star"></i></button>`),
      "main.js": `import "fixture-kit";\n`,
    });

    const { css } = await build([kit(), marks()]);

    expect(hasRuleFor(css, "btn")).toBe(true);
    expect(css).toContain(`.mk-star{content:"star"}`);
    expect(hasRuleFor(css, "card")).toBe(false);
  });
});

// A page naming `btn`, with a script importing both entries of `kit()`, so a rule of either shows a class read.
const BUTTON_PAGE = {
  "index.html": PAGE(`<button class="btn">Save</button>`),
  "main.js": `import "fixture-kit";\nimport "fixture-kit/extra";\n`,
};

describe("frisket/vite: which files are read", () => {
  it("reads every file under the root, in any folder", async () => {
    await writeFiles({ ...BUTTON_PAGE, "src/deep/er/note.txt": "alert\n" });

    expect(hasRuleFor((await build()).css, "alert")).toBe(true);
  });

  it("leaves out an earlier build's output, which names the classes that build kept", async () => {
    await writeFiles({ ...BUTTON_PAGE, "dist/assets/old.js": `const a = "alert";\n` });

    expect(hasRuleFor((await build()).css, "alert")).toBe(false);
  });

  it("leaves out an output folder named by build.outDir", async () => {
    await writeFiles({ ...BUTTON_PAGE, "www/old.js": `const a = "alert";\n` });

    expect(hasRuleFor((await build([kit()], { build: { outDir: "www" } })).css, "alert")).toBe(false);
  });

  it.runIf(viteMajor >= 6)("leaves out each environment's output folder", async () => {
    await writeFiles({ ...BUTTON_PAGE, "dist-ssr/old.js": `const a = "alert";\n` });

    const { css } = await build([kit()], { environments: { ssr: { build: { outDir: "dist-ssr" } } } });

    expect(hasRuleFor(css, "alert")).toBe(false);
  });

  it("leaves out Vite's cache folder, where it keeps generated code", async () => {
    await writeFiles({ ...BUTTON_PAGE, "cache/deps/chunk.js": `const a = "alert";\n` });

    expect(hasRuleFor((await build([kit()], { cacheDir: "cache" })).css, "alert")).toBe(false);
  });

  it("leaves out stylesheets, where a property value is a word too", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn">Save</button>`),
      "main.js": `import "./app.css";\n`,
      "app.css": `@import "fixture-kit";\n.note { animation: alert 1s; }\n`,
      "theme.scss": `.x { animation: card 1s; }\n`,
    });

    const { css } = await build();

    expect(hasRuleFor(css, "alert")).toBe(false);
    expect(hasRuleFor(css, "card")).toBe(false);
  });

  it("leaves out a binary file, and reads a UTF-16 one", async () => {
    await writeFiles(BUTTON_PAGE);
    await writeFile(
      path.join(project, "photo.png"),
      Buffer.concat([Buffer.from([0x89, 0, 0, 0]), Buffer.from(" alert ")]),
    );
    await writeFile(
      path.join(project, "notes.txt"),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(" card ", "utf16le")]),
    );
    await writeFile(
      path.join(project, "big-endian.txt"),
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(" badge ", "utf16le").swap16()]),
    );

    const { css } = await build();

    expect(hasRuleFor(css, "alert")).toBe(false);
    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "badge")).toBe(true);
  });

  it("reads a file whose name a glob would read as a pattern, as route files have", async () => {
    await writeFiles({
      ...BUTTON_PAGE,
      "src/routes/[slug].vue": `<template><div class="alert"></div></template>\n`,
      "src/routes/(group)/+page.svelte": `<div class="card"></div>\n`,
      "src/routes/{a,b}.astro": `<div class="badge"></div>\n`,
    });

    const { css } = await build();

    expect(hasRuleFor(css, "alert")).toBe(true);
    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "badge")).toBe(true);
  });

  it("leaves out what .gitignore excludes", async () => {
    await writeFiles({
      ...BUTTON_PAGE,
      ".gitignore": "coverage/\n",
      "coverage/index.html": `<div class="alert"></div>\n`,
    });

    expect(hasRuleFor((await build()).css, "alert")).toBe(false);
  });

  it("does not follow a link to a folder", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "frisket-vite-outside-"));

    try {
      await writeFile(path.join(outside, "note.txt"), "alert\n");
      await writeFiles(BUTTON_PAGE);
      await symlink(outside, path.join(project, "linked"), "junction");

      expect(hasRuleFor((await build()).css, "alert")).toBe(false);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(!canLinkFiles)("reads a file a link points to", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "frisket-vite-outside-"));

    try {
      await writeFile(path.join(outside, "note.txt"), "alert\n");
      await writeFiles(BUTTON_PAGE);
      await symlink(path.join(outside, "note.txt"), path.join(project, "note.txt"), "file");

      expect(hasRuleFor((await build()).css, "alert")).toBe(true);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  // Windows grants an administrator every folder, and so does Unix its root user.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "fails naming a folder it cannot read, and how to fix it",
    async () => {
      await writeFiles({ ...BUTTON_PAGE, "locked/note.txt": "alert\n" });
      await chmod(path.join(project, "locked"), 0o000);

      try {
        await expect(build()).rejects.toThrow(
          `frisket/vite: cannot read "${path.join(project, "locked")}" (EACCES); fix its permissions or add it to .gitignore.`,
        );
      } finally {
        await chmod(path.join(project, "locked"), 0o700);
      }
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "fails naming a .gitignore it cannot read, and how to fix it",
    async () => {
      await writeFiles({ ...BUTTON_PAGE, "src/.gitignore": "*.log\n" });
      await chmod(path.join(project, "src", ".gitignore"), 0o000);

      await expect(build()).rejects.toThrow(
        `frisket/vite: cannot read "${path.join(project, "src", ".gitignore")}" (EACCES); fix its permissions or remove it.`,
      );
    },
  );

  it("leaves out a file a source takes for a copy of its own stylesheet", async () => {
    await writeFiles({ ...BUTTON_PAGE, "public/kit.txt": KIT });

    expect(hasRuleFor((await build()).css, "alert")).toBe(false);
  });

  it("leaves out a file that starts as the stylesheets the command writes do", async () => {
    await writeFiles({ ...BUTTON_PAGE, "public/old.js": `/*! frisket */\nconst a = "alert";\n` });

    expect(hasRuleFor((await build()).css, "alert")).toBe(false);
  });

  it("writes a project that names none of a source's classes, with no warning", async () => {
    await writeFiles({ "index.html": PAGE(`<p>Hello</p>`), "main.js": `import "fixture-kit";\n` });
    const warnings: string[] = [];

    const { css } = await build([kit()], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "btn")).toBe(false);
    expect(warnings).toEqual([]);
  });
});

describe("frisket/vite: content", () => {
  let outside: string;

  beforeEach(async () => {
    outside = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-vite-shared-")));
  });

  afterEach(async () => {
    await rm(outside, { recursive: true, force: true });
  });

  // An entry for a file in the folder outside the root, relative to the root as a project writes it.
  function shared(name: string): string {
    return path.relative(project, path.join(outside, name)).split(path.sep).join("/");
  }

  it("reads the files outside the root an entry names, relative to the root", async () => {
    await writeFiles(BUTTON_PAGE);
    await mkdir(path.join(outside, "cards"));
    await writeFile(path.join(outside, "cards", "card.html"), `<div class="card"></div>\n`);

    const { css } = await build([kit()], {}, [shared("**/*.html")]);

    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "alert")).toBe(false);
  });

  it("reads an entry from the root as Vite names it, when Vite keeps the link that names it", async () => {
    // The project is in project/app, and Vite is given a link to it in the other folder. Each has a shared folder beside it.
    const root = path.join(outside, "app");

    await writeFiles({ "app/index.html": BUTTON_PAGE["index.html"], "app/main.js": BUTTON_PAGE["main.js"] });
    await writeFiles({ "shared/card.txt": "alert\n" });
    await symlink(path.join(project, "app"), root, "junction");
    await mkdir(path.join(outside, "shared"));
    await writeFile(path.join(outside, "shared", "card.txt"), "card\n");
    // Vite 8 and newer resolve the root to its real path unless told to keep links.
    await vite.build({
      root,
      configFile: false,
      logLevel: "silent",
      resolve: { preserveSymlinks: true },
      plugins: [frisket({ presets: [kit()], content: ["../shared/*.txt"] })],
    });

    const css = await readCss(path.join(project, "app", "dist"));

    // `../shared` is read beside the link, as Vite reads `build.outDir: "../out"`, not beside the folder it links to.
    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "alert")).toBe(false);
  });

  it("reads a file an entry names even where .gitignore leaves it out", async () => {
    await writeFiles({ ...BUTTON_PAGE, ".gitignore": "generated/\n", "generated/classes.txt": "alert\n" });

    expect(hasRuleFor((await build([kit()], {}, ["generated/classes.txt"])).css, "alert")).toBe(true);
  });

  it("with scan: false, reads only the files content names", async () => {
    await writeFiles({ ...BUTTON_PAGE, "notes/alert.txt": "alert\n" });
    await vite.build({
      root: project,
      configFile: false,
      logLevel: "silent",
      plugins: [frisket({ presets: [kit()], content: ["notes/*.txt"], scan: false })],
    });

    const css = await readCss(path.join(project, "dist"));

    expect(hasRuleFor(css, "alert")).toBe(true);
    expect(hasRuleFor(css, "btn")).toBe(false);
  });

  it("fails naming an entry that matches no file, and the root it was read from", async () => {
    await writeFiles(BUTTON_PAGE);

    await expect(build([kit()], {}, ["templates/**/*.html"])).rejects.toThrow(
      `frisket/vite: content "templates/**/*.html" matches no file in ${project.replaceAll("\\", "/")}; check the path, which is read from the Vite root.`,
    );
  });

  it("fails naming an entry that is a folder, with the glob that reads it", async () => {
    await writeFiles(BUTTON_PAGE);

    await expect(build([kit()], {}, [shared("")])).rejects.toThrow(
      `frisket/vite: content "${shared("")}" is a folder in ${project.replaceAll("\\", "/")}, not a file; name the files in it, as in "${shared("")}/**/*".`,
    );
  });

  it.each([
    ["a string", "src/**/*.html"],
    ["an array holding a number", [1]],
    ["null", null],
  ])("fails for a content that is %s, when the configuration calls it", (_case, content) => {
    expect(() => frisket({ presets: [kit()], content } as unknown as Config)).toThrow(
      `frisket/vite: content must be an array of paths or globs, as in content: ["../shared/**/*.html"].`,
    );
  });

  it.each([[""], ["  "]])("fails for a content entry of %j", (entry) => {
    expect(() => frisket({ presets: [kit()], content: ["src/*.html", entry] })).toThrow(
      `frisket/vite: content holds an empty entry; remove it or name a path or glob.`,
    );
  });

  describe("! entries", () => {
    it("leaves out a file under the root a ! entry matches, which the project's files would read", async () => {
      await writeFiles({ ...BUTTON_PAGE, "src/card.stories.txt": "alert\n", "src/card.txt": "card\n" });

      expect(hasRuleFor((await build([kit()], {}, [])).css, "alert")).toBe(true);

      const { css } = await build([kit()], {}, ["!**/*.stories.*"]);

      expect(hasRuleFor(css, "alert")).toBe(false);
      expect(hasRuleFor(css, "card")).toBe(true);
    });

    it("leaves out a file outside the root another entry names, matched from the root", async () => {
      await writeFiles(BUTTON_PAGE);
      await mkdir(path.join(outside, "cards"));
      await writeFile(path.join(outside, "cards", "card.html"), `<div class="card"></div>\n`);
      await writeFile(path.join(outside, "cards", "old.html"), `<div class="alert"></div>\n`);

      const { css } = await build([kit()], {}, [shared("cards/*.html"), `!${shared("cards/old.html")}`]);

      expect(hasRuleFor(css, "card")).toBe(true);
      expect(hasRuleFor(css, "alert")).toBe(false);
    });

    it("fails naming an entry whose every file a ! entry leaves out", async () => {
      await writeFiles({ ...BUTTON_PAGE, "src/card.stories.txt": "alert\n" });

      await expect(build([kit()], {}, ["src/*.stories.txt", "!**/*.stories.*"])).rejects.toThrow(
        `frisket/vite: content "src/*.stories.txt" matches only files a ! entry leaves out; name the files to read.`,
      );
    });

    it("fails on a ! entry that names a folder, with the glob that does", async () => {
      await writeFiles({ ...BUTTON_PAGE, "stories/card.txt": "alert\n" });

      await expect(build([kit()], {}, ["!stories"])).rejects.toThrow(
        `frisket/vite: content "!stories" is a folder, and leaves out no file; leave out the files in it, as in "!stories/**".`,
      );
    });

    it.each([
      ["!", `frisket/vite: content "!" leaves out nothing; write a glob after the !, as in "!**/*.stories.*".`],
      ["!!x", `frisket/vite: content "!!x" starts with more than one !; write one, as in "!x".`],
    ])("fails for the ! entry %j, when the configuration calls it", (entry, message) => {
      expect(() => frisket({ presets: [kit()], content: [entry] })).toThrow(message);
    });
  });
});

describe("frisket/vite: @compose", () => {
  it.each(["image-set", "-webkit-image-set"])("emits the images a composed %s lists as strings", async (fn) => {
    await writeFiles({
      "index.html": PAGE('<div class="panel"></div>'),
      "main.js": 'import "./kit/kit.css";import "./app.css";',
      "kit/kit.css": `.card{background:${fn}("./a.png" 1x,'./b.png?mode=dark#top' 2x)}`,
      "kit/a.png": "small",
      "kit/b.png": "large",
      "app.css": ".panel{@compose card}",
    });

    const { css } = await build([cssFile("kit/kit.css")], { build: { cssMinify: false, assetsInlineLimit: 0 } });
    const assets = (await readdir(path.join(project, "dist", "assets"))).filter((name) => name.endsWith(".png"));

    expect(assets).toHaveLength(2);
    expect(css).toContain(`/assets/${assets.find((name) => name.startsWith("a-"))}`);
    expect(css).toContain(`/assets/${assets.find((name) => name.startsWith("b-"))}?mode=dark#top`);
  });

  const composing = (): Source => ({
    ...kit(),
    compose: (name) => ({ btn: "@layer components{&{padding:1rem}}", card: "&:hover{color:blue}" })[name],
  });

  it.each([
    ["a script imports", { "src/main.js": `import "./app.css";\n`, "src/app.css": `.btn-save{@compose btn card}\n` }],
    [
      "another stylesheet imports",
      {
        "src/main.js": `import "./app.css";\n`,
        "src/app.css": `@import "./parts/buttons.css";\n`,
        "src/parts/buttons.css": `.btn-save{@compose btn card}\n`,
      },
    ],
  ])("becomes the rules of the classes it names, in a stylesheet %s", async (_route, files) => {
    await writeFiles({ "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"), ...files });

    const { css } = await build([composing()]);

    expect(css).toContain(".btn-save{padding:1rem}");
    expect(css).toContain(".btn-save:hover{color:#00f}");
    expect(css).not.toContain("@compose");
  });

  it("writes a composed class under each variant a page names, and no other", async () => {
    const variants = { md: "@media (width >= 48rem){$s{$b}}", lg: "@media (width >= 64rem){$s{$b}}" };
    await writeFiles({
      "index.html": PAGE(`<button class="btn-save md:btn-save">Save</button>`, "/src/main.js"),
      "src/main.js": `import "./app.css";\n`,
      "src/app.css": `.btn-save{@compose btn}\n`,
    });

    const { css } = await build([{ ...composing(), variants }]);

    /* After the plain rule, in the same layer, inside the variant's query. Each
       Vite's minifier writes it its own way: Lightning CSS joins the two
       `@layer components` blocks and keeps `width>=48rem`, while esbuild, before
       Vite 8, keeps both blocks and writes `min-width:48rem`. */
    expect(css).toMatch(
      /@layer components\{\.btn-save\{padding:1rem\}(?:\}@layer components\{)?@media ?\((?:width ?>= ?|min-width:)48rem\)\{\.md\\:btn-save\{padding:1rem\}\}\}/,
    );
    expect(css).not.toContain("64rem");
  });

  it("is expanded in a plain stylesheet, which is trimmed after", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"),
      "src/main.js": `import "./vendor/widgets.css";\n`,
      "src/vendor/widgets.css": `.btn-save{@compose btn}.btn-unused{@compose card}\n`,
    });

    const { css } = await build([composing(), cssFile("src/vendor/widgets.css")]);

    expect(css).toContain(".btn-save{padding:1rem}");
    expect(css).not.toContain("btn-unused");
  });

  it("composes the classes of a plain stylesheet, keeping what the copy reads", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"),
      "src/main.js": `import "../vendor/kit/kit.css";\nimport "./styles/app.css";\n`,
      "vendor/kit/kit.css":
        ":root{--kit-speed:1s;--kit-unused:0}@keyframes kit-spin{to{rotate:1turn}}" +
        ".btn{padding:1rem}.btn:not(.btn:disabled):hover{color:red}" +
        ".spinner{animation:kit-spin var(--kit-speed)}.card{color:blue}",
      "src/styles/app.css": ".btn-save{@compose btn spinner}\n",
    });

    const { css } = await build(undefined, {
      plugins: [frisket({ stylesheets: [cssFile("vendor/kit/kit.css")], dropUnreferenced: true })],
    });

    expect(css).toContain(".btn-save:not(.btn-save:disabled):hover{color:red}");
    expect(css).toContain(".btn-save{padding:1rem}");
    expect(css).toContain("@keyframes kit-spin");
    expect(css).toContain("--kit-speed:1s");
    expect(css).not.toContain("--kit-unused");
    expect(css).not.toContain(".card");
  });

  describe("a relative url() a composed rule brings", () => {
    const FILES = {
      "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"),
      "src/main.js": `import "./styles/app.css";\n`,
      "vendor/kit/kit.css":
        ".btn{background:url(./bg.png?v=1);mask:url(data:image/png;base64,AA==);border-image:url(./bg.png?v=2#frame)}.card{color:blue}",
      "vendor/kit/bg.png": "png",
      "src/styles/app.css": ".btn-save{@compose btn}\n",
    };

    it("is emitted as an asset of the build", async () => {
      await writeFiles(FILES);

      const { css } = await build([cssFile("vendor/kit/kit.css")], { build: { assetsInlineLimit: 0 } });
      const asset = /url\("?\/assets\/(bg-[\w-]+\.png)\?v=1"?\)/.exec(css)?.[1];

      expect(asset).toBeDefined();
      expect(await readFile(path.join(project, "dist", "assets", asset!), "utf8")).toBe("png");
      expect(css).toContain("url(data:image/png;base64,AA==)");
      expect(css).toMatch(/url\("?\/assets\/bg-[\w-]+\.png\?v=2#frame"?\)/);
    });

    it("is emitted when its quoted path holds a space or a parenthesis", async () => {
      await writeFiles({
        ...FILES,
        "vendor/kit/kit.css": `.btn{background:url("./bg image.png");mask:url('./mask(1).png')}`,
        "vendor/kit/bg image.png": "png",
        "vendor/kit/mask(1).png": "mask",
      });

      const { css } = await build([cssFile("vendor/kit/kit.css")], { build: { assetsInlineLimit: 0 } });

      // Vite escapes the space and the parentheses of the name it emits, as `bg%20image` or `bg\ image` and `mask\(1\)`.
      expect(css).toMatch(/url\("?\/assets\/bg(?:%20|\\ )image-[\w-]+\.png"?\)/);
      expect(css).toMatch(/url\("?\/assets\/mask\\?\(1\\?\)-[\w-]+\.png"?\)/);
    });

    it("is served from where it is in dev", async () => {
      await writeFiles(FILES);
      const server = await serve([cssFile("vendor/kit/kit.css")]);

      try {
        const code = (await server.transformRequest("/src/styles/app.css"))?.code ?? "";

        expect(code).toContain("url(/vendor/kit/bg.png?v=1)");
      } finally {
        await server.close();
      }
    });
  });

  it("maps composed rules through an importer that also composes", async () => {
    await writeFiles({
      "index.html": '<p class="widget"></p>',
      "src/widgets.css": ".unused{color:red}\n    .widget{@compose btn card}",
      "src/app.css": '@import "./widgets.css";.local{@compose card}',
    });
    const server = await serve([composing(), cssFile("src/widgets.css")], { css: { devSourcemap: true } });

    try {
      const { css, map } = await mappedCss(server, "/src/app.css");
      const lines = css.split("\n");
      const line = lines.findIndex((text) => text.includes(".widget:hover"));

      expect(css).toContain(".local:hover");
      expect(map.findEntry(line, lines[line]!.indexOf(".widget:hover"))).toMatchObject({
        originalSource: expect.stringMatching(/\/src\/widgets\.css$/),
        originalLine: 1,
        originalColumn: 4,
      });
    } finally {
      await server.close();
    }
  });

  describe("a class of the stylesheet itself", () => {
    const FILES = {
      "index.html": PAGE(`<div class="panel"></div>`, "/src/main.js"),
      "src/main.js": `import "./app.css";\n`,
      "src/app.css": ".card{padding:1rem;background:url(./bg.png)}\n.panel{@compose card}\n",
      "src/bg.png": "png",
    };

    it("composes where no source does, its relative url() emitted", async () => {
      await writeFiles(FILES);

      const { css } = await build([kit()], { build: { assetsInlineLimit: 0 } });

      // The minifier joins the copy to the rule it copies, as `.card,.panel{…}`.
      expect(css).toMatch(/\.panel\{[^}]*url\("?\/assets\/bg-[\w-]+\.png"?\)/);
      expect(css).not.toContain("./bg.png");
    });

    it("composes in dev", async () => {
      await writeFiles(FILES);
      const server = await serve([kit()]);

      try {
        const code = (await server.transformRequest("/src/app.css"))?.code ?? "";

        expect(code).toContain(".panel{padding:1rem;background:url(/src/bg.png)}");
      } finally {
        await server.close();
      }
    });

    it("composes a composed class of the stylesheet whose name is escaped", async () => {
      await writeFiles({
        ...FILES,
        "src/app.css":
          String.raw`.card{padding:1rem}
.w-1\/2{@compose card}
.half{@compose w-1\2f 2}` + "\n",
      });
      const server = await serve([kit()]);

      try {
        const code = (await server.transformRequest("/src/app.css"))?.code ?? "";

        expect(code).toContain(".half{padding:1rem}");
        expect(code).not.toContain("@compose");
      } finally {
        await server.close();
      }
    });

    it("is one the file holds as written, not one of a file it imports", async () => {
      await writeFiles({
        ...FILES,
        "src/app.css": `@import "./card.css";\n.panel{@compose card}\n`,
        "src/card.css": ".card{padding:1rem}\n",
      });

      await expect(build([kit()])).rejects.toThrow('no preset or stylesheet composes "card"');
    });
  });

  it("fails naming the stylesheet and the line", async () => {
    await writeFiles({
      "index.html": PAGE("", "/src/main.js"),
      "src/main.js": `import "./app.css";\n`,
      "src/app.css": `a{color:red}\n.x{@compose nope}\n`,
    });

    await expect(build([composing()])).rejects.toThrow(`src/app.css:2: no preset or stylesheet composes "nope"`);
  });
});

describe("frisket/vite: the written files", () => {
  it("keeps the CSS of overlapping builds of one project separate", async () => {
    await writeFiles({
      "index.html": PAGE(""),
      "main.js": 'import "./app.css";',
      "app.css": ".desktop{display:flex}.mobile{display:block}",
    });
    const variant = (name: string) => frisket({ stylesheets: ["app.css"], keep: [`.${name}`] });
    // Between writing the first build's copy and loading it, run a second build with its own keep list.
    const first = await build([], {
      plugins: [
        variant("desktop"),
        {
          name: "other-build",
          async buildStart() {
            const other = await build([], { plugins: [variant("mobile")], build: { outDir: "dist/mobile" } });

            expect(other.css).toContain(".mobile{display:block}");
          },
        },
      ],
    });

    expect(first.css).toContain(".desktop{display:flex}");
    expect(first.css).not.toContain(".mobile");
  });

  const folder = () => path.join(project, "node_modules", ".vite", "frisket");

  async function writtenFiles(): Promise<string[]> {
    const names = await readdir(folder(), { recursive: true });

    return names.filter((name) => name.endsWith(".css")).map((name) => path.join(folder(), name));
  }

  it("keeps a watching build's copies at their alias paths after a build error", async () => {
    await writeFiles(BUTTON_PAGE);
    let copies: string[] = [];
    const watcher = (await vite.build({
      root: project,
      configFile: false,
      logLevel: "silent",
      plugins: [
        frisket({ presets: [kit()] }),
        {
          name: "failed-build",
          async buildStart() {
            copies = await writtenFiles();
            throw new Error("failed build");
          },
        },
      ],
      build: { watch: {} },
    })) as unknown as BuildWatcher;

    try {
      let failed = false;

      watcher.on("event", ({ code }) => {
        failed ||= code === "ERROR";
      });
      await vi.waitFor(() => expect(failed).toBe(true), WAIT);
      expect(copies.length).toBeGreaterThan(0);
      expect(await writtenFiles()).toEqual(copies);
    } finally {
      await watcher.close();
    }
  });

  it("writes each one again only when its bytes change", async () => {
    await writeFiles(BUTTON_PAGE);
    await build();

    const files = await writtenFiles();
    const past = new Date("2020-01-01T00:00:00Z");

    expect(files.length).toBeGreaterThan(0);
    await Promise.all(files.map((file) => utimes(file, past, past)));
    await build();

    const times = await Promise.all(files.map(async (file) => (await stat(file)).mtime));

    expect(times).toEqual(files.map(() => past));
  });

  it("emits each with the name of the stylesheet it trims, as Vite does without the plugin", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="card">Hi</p>`),
      "about.html": PAGE(`<p class="card">About</p>`, "/about.js"),
      "main.js": `import "./src/app.css";\nimport url from "./src/urlsheet.css?url";\nconsole.log(url);\n`,
      "about.js": `import "./src/app.css";\n`,
      "src/app.css": ".card{margin:0}.unused{margin:1px}",
      "src/urlsheet.css": ".card{color:red}.unused{color:blue}",
    });
    // Two entries that share a stylesheet, which Vite emits as a file of its own.
    // Vite 5.0 writes a `?url` stylesheet under assetsInlineLimit into the script as a data URL, so none is inlined.
    await build([cssFile("src/app.css"), cssFile("src/urlsheet.css")], {
      build: {
        assetsInlineLimit: 0,
        rollupOptions: { input: [path.join(project, "index.html"), path.join(project, "about.html")] },
      },
    });

    const emitted = (await readdir(path.join(project, "dist", "assets"))).filter((name) => name.endsWith(".css"));

    expect(emitted.map((name) => name.replace(/-[\w-]{8}\.css$/, "-<hash>.css")).toSorted()).toEqual([
      "app-<hash>.css",
      "urlsheet-<hash>.css",
    ]);
  });

  it("keeps them in Vite's cache folder for a project without package.json", async () => {
    await rm(path.join(project, "package.json"));
    await writeFiles({ "index.html": PAGE(`<p>Hello</p>`), "main.js": `import "fixture-kit";\n` });
    await build();

    const { cacheDir } = await vite.resolveConfig({ root: project, configFile: false, logLevel: "silent" }, "build");

    expect((await readdir(path.join(cacheDir, "frisket"), { recursive: true })).length).toBeGreaterThan(0);
  });

  it("leaves no temporary file beside them", async () => {
    await writeFiles({ "index.html": PAGE(`<p>Hello</p>`), "main.js": `import "fixture-kit";\n` });
    await build();

    expect((await readdir(folder(), { recursive: true })).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("fails naming the folder it cannot write them to, and how to fix it", async () => {
    await writeFiles({ "index.html": PAGE(`<p>Hello</p>`), "main.js": `import "fixture-kit";\n`, blocker: "a file" });

    await expect(build([kit()], { cacheDir: "blocker/cache" })).rejects.toThrow(
      new RegExp(
        String.raw`^frisket/vite: cannot write to "${escapeRegExp(path.join(project, "blocker", "cache", "frisket").replaceAll("\\", "/"))}[^"]*": [^()]+ \(E[A-Z]+\); fix that, or set cacheDir to a folder you can write to\.$`,
      ),
    );
  });
});

describe("frisket/vite: vite preview", () => {
  // Vite 5.0 does not tell a plugin it is a preview; 5.1 passes `isPreview`.
  it.skipIf(viteMajor === 5 && viteMinor < 1)(
    "starts without reading the project or writing a file, since it serves a finished build",
    async () => {
      await writeFiles({
        "index.html": PAGE(`<button class="btn">Save</button>`),
        "main.js": `console.log("app");\n`,
        blocker: "a file",
      });
      await vite.build({ root: project, configFile: false, logLevel: "silent" });

      // A content entry that matches nothing and a cache folder it cannot write to each fail a start that reads the project.
      const server = await vite.preview({
        root: project,
        configFile: false,
        logLevel: "silent",
        cacheDir: "blocker/cache",
        preview: { port: 0, open: false },
        plugins: [frisket({ presets: [kit()], content: ["templates/**/*.html"] })],
      });

      try {
        expect(server.resolvedUrls?.local.length).toBeGreaterThan(0);
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.httpServer.close((error) => (error ? reject(error) : resolve()));
        });
      }
    },
  );
});

describe("frisket/vite: Node.js", () => {
  it("fails naming both versions on a Node.js older than 24, when the configuration calls it", () => {
    const actual = Object.getOwnPropertyDescriptor(process.versions, "node") as PropertyDescriptor;

    Object.defineProperty(process.versions, "node", { ...actual, value: "22.12.0" });
    try {
      expect(() => frisket({ presets: [kit()] })).toThrow(
        "frisket/vite: this plugin needs Node.js 24 or newer; this is Node.js 22.12.0.",
      );
    } finally {
      Object.defineProperty(process.versions, "node", actual);
    }
  });
});

describe("frisket/vite: a project's own alias", () => {
  const VENDORED = {
    "index.html": PAGE(`<button class="btn">Save</button>`),
    "main.js": `import "fixture-kit";\n`,
    "vendor/kit.css": `.vendored{color:red}\n`,
  };

  function warningFor(name: string): string {
    return `frisket/vite: resolve.alias already maps "${name}", so that import keeps your alias and is not replaced; remove the alias to replace it.`;
  }

  it("keeps the project's alias for an import, and warns once naming it", async () => {
    await writeFiles(VENDORED);
    const warnings: string[] = [];

    const { css } = await build([kit()], {
      customLogger: collectingLogger(warnings),
      resolve: { alias: [{ find: /^fixture-kit$/, replacement: path.join(project, "vendor/kit.css") }] },
    });

    expect(css).toContain(".vendored{");
    expect(warnings).toEqual([warningFor("fixture-kit")]);
  });

  it("warns once for an alias that maps the package and every path below it", async () => {
    await writeFiles(VENDORED);
    const warnings: string[] = [];

    const { css } = await build([kit()], {
      customLogger: collectingLogger(warnings),
      resolve: { alias: { "fixture-kit": path.join(project, "vendor/kit.css") } },
    });

    expect(css).toContain(".vendored{");
    expect(warnings).toEqual([warningFor("fixture-kit")]);
  });

  it("still replaces an import the project's alias does not map", async () => {
    await writeFiles({
      "index.html": PAGE(`<button class="btn badge">Save</button>`),
      "entry.js": `export { default } from "fixture-kit/extra?raw";\n`,
    });

    const server = await serve([kit()], {
      customLogger: collectingLogger([]),
      resolve: { alias: [{ find: /^fixture-kit$/, replacement: path.join(project, "vendor/kit.css") }] },
    });

    try {
      const { default: css } = (await server.ssrLoadModule("/entry.js")) as Record<string, string>;

      expect(css).toBe(".badge{color:gray}");
    } finally {
      await server.close();
    }
  });

  it("maps no import a project alias for a longer name would", async () => {
    await writeFiles({ ...VENDORED, "main.js": `import "fixture-kit";\nimport "fixture-kit-extra";\n` });
    await writeFiles({ "vendor/extra.css": `.extra{color:blue}\n` });
    const warnings: string[] = [];

    const { css } = await build([kit()], {
      customLogger: collectingLogger(warnings),
      resolve: { alias: { "fixture-kit-extra": path.join(project, "vendor/extra.css") } },
    });

    expect(css).toContain(".extra{");
    expect(hasRuleFor(css, "btn")).toBe(true);
    expect(hasRuleFor(css, "alert")).toBe(false);
    expect(warnings).toEqual([]);
  });
});

// What a dev server sends its page over the WebSocket, as much of it as the tests read.
interface HotMessage {
  type: string;
  updates?: { type: string; path: string }[];
  err?: { message: string };
}

interface DevServer {
  server: ViteDevServer;
  // Every message the server sent the page, in order.
  messages: HotMessage[];
  // A module as the page fetches it, or a stylesheet as a <link> fetches it with `text/css`.
  fetch: (url: string, accept?: string) => Promise<string>;
  // A module and every module it imports, fetched as a page would, so the server knows the page uses them. The URLs fetched.
  load: (url: string) => Promise<string[]>;
  /* The first message after the `from`th that `test` accepts, waiting for it.
     A test that waits more than once names each wait, so a timeout says which. */
  waitFor: (test: (message: HotMessage) => boolean, from: number, what?: string) => Promise<HotMessage>;
  // Waits until the server's watcher reports a file written in the folder, so a change made next is not missed.
  watching: (folder: string) => Promise<void>;
  // Waits until the server's watcher reports the file at `name` in the project written again with its own text.
  watchingFile: (name: string) => Promise<void>;
  // Sends the server an event, as a page's `import.meta.hot.send` does.
  send: (event: string, data: unknown) => void;
}

const WAIT = { timeout: 10_000, interval: 50 };

/* Written at once, so the text lands before the read that waits on an empty
   file polls again: an async write queues behind the server's own file work
   and, on a busy machine, lands after that wait has given up. */
function writeNow(file: string, text: string): void {
  writeFileSync(file, text);
}

// A dev server on a free port with a page connected to it, closed once `use` settles.
async function withDevServer(
  use: (dev: DevServer) => Promise<void>,
  config: Config = { presets: [kit()] },
  viteConfig: InlineConfig = {},
): Promise<void> {
  const server = await vite.createServer({
    root: project,
    configFile: false,
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0 },
    optimizeDeps: { noDiscovery: true },
    plugins: [frisket(config)],
    ...viteConfig,
  });
  let socket: WebSocket | undefined;

  try {
    await server.listen();

    const address = server.httpServer?.address();

    if (typeof address !== "object" || address === null) {
      throw new Error("the dev server listens on no port");
    }

    const { port } = address;
    const origin = `http://127.0.0.1:${port}`;
    // Vite 5.4.12 and newer refuse a page that does not send the token the page's client script holds.
    const token = (server.config as { webSocketToken?: string }).webSocketToken;
    const messages: HotMessage[] = [];

    socket = new WebSocket(`ws://127.0.0.1:${port}/${token === undefined ? "" : `?token=${token}`}`, "vite-hmr");
    socket.addEventListener("message", (event) => messages.push(JSON.parse(String(event.data)) as HotMessage));

    const fetchText = async (url: string, accept = "*/*"): Promise<string> => {
      const response = await fetch(`${origin}${url}`, { headers: { accept } });

      expect({ url, status: response.status }).toStrictEqual({ url, status: 200 });

      return response.text();
    };
    const load = async (url: string, seen = new Set<string>()): Promise<string[]> => {
      seen.add(url);

      const code = await fetchText(url);
      const imports = [...code.matchAll(/\b(?:from|import)\s*["'](\/[^"']+)["']/g)].map(([, found]) => found);

      await Promise.all(
        imports.filter((found) => !found.startsWith("/@vite/") && !seen.has(found)).map((found) => load(found, seen)),
      );

      return [...seen];
    };
    const waitFor = (test: (message: HotMessage) => boolean, from: number, what?: string): Promise<HotMessage> =>
      vi.waitFor(() => {
        const found = messages.slice(from).find(test);

        if (found === undefined) {
          const among = `among ${JSON.stringify(messages.slice(from))}`;

          throw new Error(what === undefined ? `no such message ${among}` : `no ${what} ${among}`);
        }

        return found;
      }, WAIT);
    const watching = async (folder: string): Promise<void> => {
      const probe = path.join(folder, "watcher-probe.txt");
      let isSeen = false;
      const onEvent = (file: string): void => {
        isSeen ||= path.resolve(file) === probe;
      };

      await mkdir(folder, { recursive: true });
      server.watcher.on("add", onEvent).on("change", onEvent);
      try {
        await vi.waitFor(async () => {
          if (!isSeen) {
            await writeFile(probe, `${Date.now()}\n`);
            throw new Error(`the watcher never reported ${probe}`);
          }
        }, WAIT);
      } finally {
        server.watcher.off("add", onEvent).off("change", onEvent);
      }
    };

    // For a file watched on its own, outside any folder the watcher reads: a probe beside it goes unreported.
    const watchingFile = async (name: string): Promise<void> => {
      const file = path.join(project, name);
      const text = await readFile(file, "utf8");
      let isSeen = false;
      const onEvent = (changed: string): void => {
        isSeen ||= path.resolve(changed) === file;
      };

      server.watcher.on("change", onEvent);
      try {
        await vi.waitFor(async () => {
          if (!isSeen) {
            await writeFiles({ [name]: text });
            throw new Error(`the watcher never reported ${file}`);
          }
        }, WAIT);
      } finally {
        server.watcher.off("change", onEvent);
      }
    };

    await waitFor((message) => message.type === "connected", 0);
    await watching(server.config.root);
    const send = (event: string, data: unknown): void => socket?.send(JSON.stringify({ type: "custom", event, data }));

    await use({ server, messages, fetch: fetchText, load, waitFor, watching, watchingFile, send });
  } finally {
    socket?.close();
    await server.close();
  }
}

// Whether the message updates the module at `url` in place, whatever query Vite adds, as the page's client matches it.
function updates(message: HotMessage, url: string): boolean {
  return message.type === "update" && message.updates?.some((update) => update.path.split("?")[0] === url) === true;
}

// A module that takes its own updates, as a framework's component does, so a change to it updates in place.
const VIEW = (markup: string) => `export const view = ${JSON.stringify(markup)};\nimport.meta.hot?.accept();\n`;

// The URL the page loads `marks()`'s own module by, as the tag the plugin adds to every page names it: a script, which holds the CSS as text.
const MARKS = "/@id/virtual:marks.css";

// Whether the message updates `marks()`'s own module in place, whichever spelling of its id Vite sends.
function updatesMarks(message: HotMessage): boolean {
  return (
    message.type === "update" && message.updates?.some((update) => update.path.includes("virtual:marks.css")) === true
  );
}

// A watcher can take seconds to report a change on a loaded machine.
describe("frisket/vite: live update", { timeout: 40_000 }, () => {
  const SCRIPT_PAGE = {
    "index.html": PAGE(`<p>Hello</p>`),
    "main.js": `import "fixture-kit";\nimport "./view.js";\n`,
    "view.js": VIEW(`<p>Hi</p>`),
  };
  const BUTTON = `<button class="btn">Save</button>`;
  const STAR = `<i class="mk-star"></i>`;

  // The URL of the stylesheet `fixture-kit` resolves to, which the page loaded through main.js.
  async function loadPage(dev: DevServer): Promise<string> {
    const stylesheet = (await dev.load("/main.js")).find((url) => url.includes("/.vite/frisket/"));

    expect(stylesheet).toBeDefined();

    return stylesheet as string;
  }

  it("updates a stylesheet a script imports, in place, when a file names a new class", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);

      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(BUTTON) });
      await dev.waitFor((message) => updates(message, stylesheet), from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
    });
  });

  it("updates its own stylesheet, in place, when a file names a new class", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");
        await dev.load(MARKS);

        expect(hasRuleFor(await dev.fetch(MARKS), "mk-star")).toBe(false);

        const from = dev.messages.length;

        await writeFiles({ "view.js": VIEW(STAR) });
        await dev.waitFor(updatesMarks, from);

        expect(hasRuleFor(await dev.fetch(MARKS), "mk-star")).toBe(true);
      },
      { presets: [kit(), marks()] },
    );
  });

  it("updates a plain stylesheet's trimmed copy when the stylesheet itself changes", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./vendor/widgets.css";
import "./view.js";
`,
      "view.js": VIEW(`<p class="widget badge">Hi</p>`),
      "vendor/widgets.css": ".widget{color:red}.gadget{color:blue}",
    });
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "badge")).toBe(false);

        const from = dev.messages.length;

        await writeFiles({ "vendor/widgets.css": ".widget{color:green}.gadget{color:blue}\n.badge{color:teal" });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        const css = await dev.fetch(stylesheet, "text/css");

        expect(hasRuleFor(css, "badge")).toBe(true);
        expect(css).toContain("color:green");
        expect(hasRuleFor(css, "gadget")).toBe(false);
        expect(warnings).toContain(
          "frisket/vite: vendor/widgets.css:2: a block opened here is never closed; frisket closed it at the end of the file.",
        );
      },
      { stylesheets: [cssFile("vendor/widgets.css")] },
      { customLogger: collectingLogger(warnings) },
    );
  });

  it("keeps a preset without a delivery after the preset its stylesheet imports, and after the stylesheet changes", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./vendor/app.css";
import "./view.js";
`,
      "view.js": VIEW(`<p class="btn mt-4 widget badge">Hi</p>`),
      "vendor/app.css": `@import "fixture-kit";\n.widget{color:red}\n`,
    });
    // The kit's layer comes first, then the preset's, as the command writes them.
    const expectOrdered = (css: string) => {
      expect(css).not.toContain("frisket-keeps-order");
      expect(css.indexOf("@layer kit")).toBeGreaterThan(-1);
      expect(css.indexOf("@layer kit")).toBeLessThan(css.indexOf("@layer app"));
    };

    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);

        expectOrdered(await dev.fetch(stylesheet, "text/css"));

        const from = dev.messages.length;

        await writeFiles({ "vendor/app.css": `@import "fixture-kit";\n.widget{color:red}\n.badge{color:teal}\n` });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        const css = await dev.fetch(stylesheet, "text/css");

        expect(hasRuleFor(css, "badge")).toBe(true);
        expectOrdered(css);
      },
      {
        stylesheets: [cssFile("vendor/app.css")],
        presets: [
          kit("@layer kit{.btn{color:red}.card{color:blue}}"),
          { name: "app", layers: ["app"], rules: [{ name: "mt-4", css: "margin-top:1rem", layer: "app" }] },
        ],
      },
    );
  });

  it("reads no file again for a change to a plain stylesheet, whether it leaves its classes or adds one a file shows", async () => {
    const view = VIEW(`<p class="widget badge">Hi</p>`);
    // The texts the plugin read, as a source that tells a copy of its files is handed each one, past the watcher's probes.
    const read: string[] = [];
    const counting: Source = {
      ...kit(),
      isCopy: (text) => {
        read.push(text);
        return false;
      },
    };
    const readSince = (): string[] => read.filter((text) => !/^\d+\n$/.test(text));

    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./vendor/widgets.css";\nimport "./view.js";\n`,
      "view.js": view,
      "vendor/widgets.css": ".widget{color:red}.gadget{color:blue}",
    });
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const change = async (text: string): Promise<string> => {
          const from = dev.messages.length;

          read.length = 0;
          await writeFiles({ "vendor/widgets.css": text });
          await dev.waitFor((message) => updates(message, stylesheet), from);

          return dev.fetch(stylesheet, "text/css");
        };

        expect(await change(".widget{color:green}.gadget{color:blue}")).toContain(".widget{color:green}");
        expect(readSince()).toEqual([]);

        const css = await change(".widget{color:green}.gadget{color:blue}.badge{color:teal}");

        expect(hasRuleFor(css, "badge")).toBe(true);
        expect(readSince()).toEqual([]);
      },
      { presets: [counting], stylesheets: [cssFile("vendor/widgets.css")] },
    );
  });

  it("updates a plain stylesheet's trimmed copy when another listed stylesheet it imports changes", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./app.css";\nimport "./view.js";\n`,
      "view.js": VIEW(`<p class="widget card badge">Hi</p>`),
      "app.css": `@import "./vendor/widgets.css";.card{margin:0}`,
      "vendor/widgets.css": ".widget{color:red}.gadget{color:blue}",
    });
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const before = await dev.fetch(stylesheet, "text/css");

        expect(hasRuleFor(before, "gadget")).toBe(false);
        expect(hasRuleFor(before, "badge")).toBe(false);

        const from = dev.messages.length;

        await writeFiles({ "vendor/widgets.css": ".widget{color:green}.gadget{color:blue}.badge{color:teal}" });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        const css = await dev.fetch(stylesheet, "text/css");

        expect(hasRuleFor(css, "badge")).toBe(true);
        expect(css).toContain("color:green");
        expect(hasRuleFor(css, "gadget")).toBe(false);
        expect(hasRuleFor(css, "card")).toBe(true);
      },
      { stylesheets: [cssFile("vendor/widgets.css"), cssFile("app.css")] },
    );
  });

  it("expands a plain stylesheet again when a stylesheet it composes from changes", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./vendor/kit.css";\nimport "./app.css";\nimport "./view.js";\n`,
      "view.js": VIEW(`<button class="btn-save">Save</button>`),
      "vendor/kit.css": ".btn{color:red}",
      "app.css": ".btn-save{@compose btn}",
    });
    await withDevServer(
      async (dev) => {
        const stylesheet = (await dev.load("/main.js")).find((url) => /\/\.vite\/frisket\/.*app/.test(url));

        expect(stylesheet).toBeDefined();
        expect(await dev.fetch(stylesheet!, "text/css")).toContain("color:red");

        const from = dev.messages.length;

        await writeFiles({ "vendor/kit.css": ".btn{color:blue}" });
        await dev.waitFor((message) => updates(message, stylesheet!), from);

        expect(await dev.fetch(stylesheet!, "text/css")).toContain("color:blue");
      },
      { stylesheets: [cssFile("vendor/kit.css"), cssFile("app.css")] },
    );
  });

  it("expands a composing stylesheet again when a page names a new form of its class under a variant", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./app.css";\nimport "./view.js";\n`,
      "view.js": VIEW(`<button class="btn-save">Save</button>`),
      "vendor/kit.css": ".btn{color:red}",
      "app.css": ".btn-save{@compose btn}",
    });
    await withDevServer(
      async (dev) => {
        const stylesheet = (await dev.load("/main.js")).find((url) => url.endsWith("/app.css"));

        expect(stylesheet).toBeDefined();
        expect(await dev.fetch(stylesheet!, "text/css")).not.toContain("48rem");

        const from = dev.messages.length;

        await writeFiles({ "view.js": VIEW(`<button class="btn-save md:btn-save">Save</button>`) });
        await dev.waitFor((message) => updates(message, stylesheet!), from);

        expect(await dev.fetch(stylesheet!, "text/css")).toContain(
          String.raw`.btn-save{color:red}@media (width >= 48rem){.md\:btn-save{color:red}}`,
        );
      },
      { presets: [{ ...cssFile("vendor/kit.css"), variants: { md: "@media (width >= 48rem){$s{$b}}" } }] },
    );
  });

  it("expands a stylesheet that is no source again when a stylesheet it composes from changes", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./vendor/kit.css";\nimport "./app.css";\nimport "./view.js";\n`,
      "view.js": VIEW(`<button class="btn-save">Save</button>`),
      "vendor/kit.css": ".btn{color:red}",
      "app.css": ".btn-save{@compose btn}",
    });
    await withDevServer(
      async (dev) => {
        const stylesheet = (await dev.load("/main.js")).find((url) => url.endsWith("/app.css"));

        expect(stylesheet).toBeDefined();
        expect(await dev.fetch(stylesheet!, "text/css")).toContain("color:red");

        const from = dev.messages.length;

        await writeFiles({ "vendor/kit.css": ".btn{color:blue}" });
        await dev.waitFor((message) => updates(message, stylesheet!), from);

        expect(await dev.fetch(stylesheet!, "text/css")).toContain("color:blue");
      },
      { stylesheets: [cssFile("vendor/kit.css")] },
    );
  });

  it("keeps the changed file's own update beside the stylesheet's", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(BUTTON) });

      const message = await dev.waitFor((sent) => updates(sent, stylesheet), from);

      expect(updates(message, "/view.js")).toBe(true);
    });
  });

  it("drops a class's rule once no file names it", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "view.js": VIEW(BUTTON) });
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);

      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(`<p>Hi</p>`) });
      await dev.waitFor((message) => updates(message, stylesheet), from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);
    });
  });

  /* Writing a file empties it before its text lands, and the watcher can report
     it in between. Chokidar 3 drops a second change within 50 ms, so the write
     that follows may never be reported. The watcher is told to leave the file
     alone here, and the report is sent by hand while the file is empty. */
  it("reads a file reported while it was still empty, once its text lands", async () => {
    await writeFiles(SCRIPT_PAGE);

    const view = path.join(project, "view.js");

    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const from = dev.messages.length;

        await writeFile(view, "");
        dev.server.watcher.emit("change", view);
        await delay(30);
        writeNow(view, VIEW(BUTTON));
        await dev.waitFor((message) => updates(message, stylesheet), from);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
      },
      undefined,
      { server: { host: "127.0.0.1", port: 0, watch: { ignored: [view] } } },
    );
  });

  it("updates a stylesheet when a file shows a new element, though it names the same classes", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "view.js": VIEW(BUTTON) });
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);

        expect(await dev.fetch(stylesheet, "text/css")).not.toContain("table{");

        const from = dev.messages.length;

        await writeFiles({ "view.js": VIEW(`${BUTTON}<table></table>`) });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        expect(await dev.fetch(stylesheet, "text/css")).toContain("table{color:navy}");
      },
      { presets: [kit(`${KIT}table{color:navy}`)] },
    );
  });

  it("reads a plain stylesheet reported while it was still empty, once its text lands", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./vendor/widgets.css";\n`,
      "view.js": VIEW(`<p class="widget badge">Hi</p>`),
      "vendor/widgets.css": ".widget{color:red}",
    });

    const widgets = path.join(project, "vendor/widgets.css");

    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const from = dev.messages.length;

        await writeFile(widgets, "");
        dev.server.watcher.emit("change", widgets);
        await delay(30);
        writeNow(widgets, ".widget{color:red}.badge{color:teal}");
        await dev.waitFor((message) => updates(message, stylesheet), from);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "badge")).toBe(true);
      },
      { stylesheets: [cssFile("vendor/widgets.css")] },
      { server: { host: "127.0.0.1", port: 0, watch: { ignored: [widgets] } } },
    );
  });

  it("reads a .gitignore reported while it was still empty, once its text lands", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "drafts/card.txt": BUTTON, ".gitignore": "*.log\n" });

    const ignore = path.join(project, ".gitignore");

    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const from = dev.messages.length;

        await writeFile(ignore, "");
        dev.server.watcher.emit("change", ignore);
        await delay(30);
        writeNow(ignore, "*.log\ndrafts/\n");
        await dev.waitFor((message) => updates(message, stylesheet), from);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);
      },
      undefined,
      { server: { host: "127.0.0.1", port: 0, watch: { ignored: [ignore] } } },
    );
  });

  it("sends no stylesheet update for a change that names the same classes", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "view.js": VIEW(BUTTON) });
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(`<button class="btn">Send</button>`) });

      const message = await dev.waitFor((sent) => updates(sent, "/view.js"), from);

      expect(updates(message, stylesheet)).toBe(false);
    });
  });

  it("updates only the stylesheets whose written bytes change", async () => {
    await writeFiles({
      ...SCRIPT_PAGE,
      "main.js": `import "fixture-kit";\nimport "fixture-kit/extra";\nimport "./view.js";\n`,
    });
    await withDevServer(async (dev) => {
      const written = (await dev.load("/main.js")).filter((url) => url.includes("/.vite/frisket/"));
      const extra = written.find((url) => url.endsWith("extra.css")) as string;
      const whole = written.find((url) => url !== extra) as string;

      expect(written).toHaveLength(2);

      const from = dev.messages.length;

      // `fixture-kit` styles `.card`, and `fixture-kit/extra` does not.
      await writeFiles({ "view.js": VIEW(`<div class="card">K</div>`) });

      const message = await dev.waitFor((sent) => updates(sent, whole), from);

      expect(hasRuleFor(await dev.fetch(whole, "text/css"), "card")).toBe(true);
      expect(updates(message, extra)).toBe(false);
    });
  });

  it("updates the stylesheet when a later plugin picks the modules a change updates, as a framework's does", async () => {
    // Says it handled the change and nothing else updates, as @vitejs/plugin-vue does for a part of a component.
    const picky: Plugin = { name: "picky", hotUpdate: () => [], handleHotUpdate: () => [] };

    await writeFiles(SCRIPT_PAGE);
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const from = dev.messages.length;

        await writeFiles({ "src/card.txt": BUTTON });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
      },
      undefined,
      { plugins: [frisket({ presets: [kit()] }), picky] },
    );
  });

  it("updates a stylesheet that imports a replaced one through the stylesheet a page links", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`).replace("</head>", `<link rel="stylesheet" href="/main.css"></head>`),
      "main.js": `import "./view.js";\n`,
      "main.css": `@import "fixture-kit";\n`,
      "view.js": VIEW(`<p>Hi</p>`),
    });
    await withDevServer(async (dev) => {
      await dev.load("/main.js");

      expect(hasRuleFor(await dev.fetch("/main.css", "text/css"), "btn")).toBe(false);

      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(BUTTON) });
      await dev.waitFor((message) => updates(message, "/main.css"), from);

      expect(hasRuleFor(await dev.fetch("/main.css", "text/css"), "btn")).toBe(true);
    });
  });

  it("reads a file created under the root", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const from = dev.messages.length;

      await writeFiles({ "src/card.txt": BUTTON });
      await dev.waitFor((message) => updates(message, stylesheet), from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
    });
  });

  it("reads no file a ! entry leaves out, when one is created", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);
        const from = dev.messages.length;

        await writeFiles({ "src/card.stories.txt": `<i class="alert"></i>` });
        await delay(500);
        await writeFiles({ "src/card.txt": BUTTON });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        const css = await dev.fetch(stylesheet, "text/css");

        expect(hasRuleFor(css, "btn")).toBe(true);
        expect(hasRuleFor(css, "alert")).toBe(false);
      },
      { presets: [kit()], content: ["!**/*.stories.*"] },
    );
  });

  it("drops the classes of a file deleted", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "src/card.txt": BUTTON });
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const from = dev.messages.length;

      await rm(path.join(project, "src", "card.txt"));
      await dev.waitFor((message) => updates(message, stylesheet), from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);
    });
  });

  it("drops the classes of a file deleted from its own stylesheet", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "src/star.txt": STAR });
    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");
        await dev.load(MARKS);

        expect(hasRuleFor(await dev.fetch(MARKS), "mk-star")).toBe(true);

        const from = dev.messages.length;

        await rm(path.join(project, "src", "star.txt"));
        await dev.waitFor(updatesMarks, from);

        expect(hasRuleFor(await dev.fetch(MARKS), "mk-star")).toBe(false);
      },
      { presets: [kit(), marks()] },
    );
  });

  // Vite's own watcher leaves out a build's output folder unless the build keeps what is there.
  it.each([
    ["a folder .gitignore leaves out", "drafts/old.js", { ".gitignore": "drafts/\n" }, {}],
    ["a build's output folder", "dist/assets/old.js", {}, { build: { emptyOutDir: false } }],
  ])("leaves out a file created in %s", async (_, name, files, config) => {
    await writeFiles({ ...SCRIPT_PAGE, ...files });
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);

        await writeFiles({ [name]: BUTTON });
        await dev.watching(path.dirname(path.join(project, name)));

        // A change that does update the stylesheet, made after the one above, so the server has handled both.
        const from = dev.messages.length;

        await writeFiles({ "view.js": VIEW(`<div class="alert">Saved</div>`) });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        const css = await dev.fetch(stylesheet, "text/css");

        expect(hasRuleFor(css, "alert")).toBe(true);
        expect(hasRuleFor(css, "btn")).toBe(false);
      },
      undefined,
      config,
    );
  });

  it("reloads the page for an HTML change, and the page it reloads gets the new stylesheet", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);

      const from = dev.messages.length;

      await writeFiles({ "index.html": PAGE(BUTTON) });
      await dev.waitFor((message) => message.type === "full-reload", from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
    });
  });

  it("reloads the page for an HTML change, and the page it reloads gets its own stylesheet anew", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");
        await dev.load(MARKS);

        expect(hasRuleFor(await dev.fetch(MARKS), "mk-star")).toBe(false);

        const from = dev.messages.length;

        await writeFiles({ "index.html": PAGE(STAR) });
        await dev.waitFor((message) => message.type === "full-reload", from);

        expect(hasRuleFor(await dev.fetch(MARKS), "mk-star")).toBe(true);
      },
      { presets: [kit(), marks()] },
    );
  });

  it("reads the root again when a .gitignore changes", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "drafts/card.txt": BUTTON });
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);

      const from = dev.messages.length;

      await writeFiles({ ".gitignore": "drafts/\n" });
      await dev.waitFor((message) => updates(message, stylesheet), from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);
    });
  });

  it("reads the root again when a .gitignore above it changes", async () => {
    const app = Object.fromEntries(
      Object.entries({ ...SCRIPT_PAGE, "drafts/card.txt": BUTTON }).map(([name, text]) => [`app/${name}`, text]),
    );

    await writeFiles({ ...app, ".git/HEAD": "ref: refs/heads/main\n", ".gitignore": "*.log\n" });
    await withDevServer(
      async (dev) => {
        const stylesheet = await loadPage(dev);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
        // The plugin adds the file to the watcher as the server starts, which can still be setting up.
        await dev.watchingFile(".gitignore");

        const from = dev.messages.length;

        await writeFiles({ ".gitignore": "*.log\ndrafts/\n" });
        await dev.waitFor((message) => updates(message, stylesheet), from);

        expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);
      },
      undefined,
      { root: path.join(project, "app") },
    );
  });

  it("writes the files again into a cache folder deleted while the server runs", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const from = dev.messages.length;

      await rm(path.join(project, "node_modules", ".vite", "frisket"), { recursive: true });
      await writeFiles({ "view.js": VIEW(BUTTON) });
      await dev.waitFor((message) => updates(message, stylesheet), from);

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
    });
  });

  it("shows the page an error for a file it cannot write, and writes it once it can", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const cache = path.join(project, "node_modules", ".vite", "frisket");
      let from = dev.messages.length;

      // A file where the folder was, so the folder cannot be created again.
      await rm(cache, { recursive: true });
      await writeFile(cache, "");
      await writeFiles({ "view.js": VIEW(BUTTON) });

      const message = await dev.waitFor((sent) => sent.type === "error", from, "error for the failed write");

      expect(message.err?.message).toMatch(/^frisket\/vite: cannot write to ".+"/);

      // The next change names no new class, and the stylesheet is still written.
      from = dev.messages.length;
      await rm(cache);
      await writeFiles({ "view.js": VIEW(`<button class="btn">Send</button>`) });
      await dev.waitFor((sent) => updates(sent, stylesheet), from, "stylesheet update once it can write");

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
    });
  });

  it("updates the page for a file it wrote while writing another failed", async () => {
    await writeFiles(SCRIPT_PAGE);
    await withDevServer(async (dev) => {
      const stylesheet = await loadPage(dev);
      const cache = path.join(project, "node_modules", ".vite", "frisket");
      const key = (await readdir(cache)).find((name) => !name.startsWith(".")) ?? "";
      const blocked = path.join(
        cache,
        key,
        (await readdir(path.join(cache, key), { recursive: true })).find((name) => name.endsWith("extra.css")) ?? "",
      );
      let from = dev.messages.length;

      // The stylesheet the page loads is written; the entry beside it, a folder now, is not.
      await rm(blocked);
      await mkdir(blocked);
      await writeFiles({ "view.js": VIEW(BUTTON) });
      await dev.waitFor((sent) => sent.type === "error", from, "error for the entry it cannot write");

      from = dev.messages.length;
      await rm(blocked, { recursive: true });
      await writeFiles({ "view.js": VIEW(`<button class="btn">Send</button>`) });
      await dev.waitFor((sent) => updates(sent, stylesheet), from, "stylesheet update once it can write");

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
    });
  });

  it("updates the stylesheet server-side rendering loads", async () => {
    await writeFiles({ ...SCRIPT_PAGE, "entry.js": `export { default } from "fixture-kit?inline";\n` });
    await withDevServer(async (dev) => {
      const before = (await dev.server.ssrLoadModule("/entry.js")) as { default: string };

      expect(hasRuleFor(before.default, "btn")).toBe(false);

      await writeFiles({ "src/card.txt": BUTTON });
      await vi.waitFor(async () => {
        const after = (await dev.server.ssrLoadModule("/entry.js")) as { default: string };

        expect(hasRuleFor(after.default, "btn")).toBe(true);
      }, WAIT);
    });
  });

  it("updates the stylesheet server-side rendering loads after a burst of changes, as a checkout makes", async () => {
    const others = Array.from({ length: 40 }, (_, index) => `src/other-${index}.txt`);

    await writeFiles({
      ...SCRIPT_PAGE,
      ...Object.fromEntries(others.map((name) => [name, "Other\n"])),
      "src/card.txt": "Card\n",
      "entry.js": `export { default } from "fixture-kit?inline";\n`,
    });
    await withDevServer(async (dev) => {
      const before = (await dev.server.ssrLoadModule("/entry.js")) as { default: string };

      expect(hasRuleFor(before.default, "btn")).toBe(false);

      // Reported all at once, the change that adds a class first, so the others are in flight while it is.
      await writeFile(path.join(project, "src", "card.txt"), BUTTON);
      for (const name of ["src/card.txt", ...others]) {
        dev.server.watcher.emit("change", path.join(project, name));
      }
      await vi.waitFor(async () => {
        const after = (await dev.server.ssrLoadModule("/entry.js")) as { default: string };

        expect(hasRuleFor(after.default, "btn")).toBe(true);
      }, WAIT);
    });
  });

  it("updates the stylesheet server-side rendering loads when one file is reported twice in one millisecond", async () => {
    await writeFiles({
      ...SCRIPT_PAGE,
      "src/card.txt": "Card\n",
      "entry.js": `export { default } from "fixture-kit?inline";\n`,
    });
    await withDevServer(async (dev) => {
      const before = (await dev.server.ssrLoadModule("/entry.js")) as { default: string };

      expect(hasRuleFor(before.default, "btn")).toBe(false);

      await writeFile(path.join(project, "src", "card.txt"), BUTTON);

      // Vite 6 stamps each change with the clock, so the watcher's own report of the file can share the stamp of another's.
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());

      try {
        dev.server.watcher.emit("change", path.join(project, "src", "card.txt"));
        dev.server.watcher.emit("change", path.join(project, "src", "card.txt"));
        await vi.waitFor(async () => {
          const after = (await dev.server.ssrLoadModule("/entry.js")) as { default: string };

          expect(hasRuleFor(after.default, "btn")).toBe(true);
        }, WAIT);
      } finally {
        clock.mockRestore();
      }
    });
  });

  describe("with two dev servers that share the plugin, as Nuxt runs", () => {
    /* Nuxt passes one `frisket()` to two dev servers: the client's, then the
       server's, each with a cache folder of its own, and the server's without
       HMR, so no change ever reaches its `hotUpdate`. */
    async function withNuxtServers(
      use: (dev: DevServer, ssr: ViteDevServer) => Promise<void>,
      config: Config,
    ): Promise<void> {
      const plugins = frisket(config);

      await withDevServer(
        async (dev) => {
          const ssr = await vite.createServer({
            root: project,
            configFile: false,
            logLevel: "silent",
            appType: "custom",
            cacheDir: "node_modules/.cache/vite/server",
            server: { middlewareMode: true, hmr: false },
            optimizeDeps: { noDiscovery: true },
            plugins,
          });

          try {
            await use(dev, ssr);
          } finally {
            await ssr.close();
          }
        },
        config,
        { cacheDir: "node_modules/.cache/vite/client", plugins },
      );
    }

    // The URL the client loads the stylesheet by, which main.js imports.
    async function loadClient(dev: DevServer): Promise<string> {
      const stylesheet = (await dev.load("/main.js")).find((url) => url.includes("/frisket/"));

      expect(stylesheet).toBeDefined();

      return stylesheet as string;
    }

    async function expectRuleInBoth(dev: DevServer, ssr: ViteDevServer): Promise<void> {
      const stylesheet = await loadClient(dev);
      const before = (await ssr.ssrLoadModule("/entry.js")) as { default: string };

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(false);
      expect(hasRuleFor(before.default, "btn")).toBe(false);

      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(BUTTON) });
      await dev.waitFor((message) => updates(message, stylesheet), from, "client stylesheet update");

      expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
      await vi.waitFor(async () => {
        const after = (await ssr.ssrLoadModule("/entry.js")) as { default: string };

        expect(hasRuleFor(after.default, "btn")).toBe(true);
      }, WAIT);
    }

    it("updates an import a source replaces in the client and in the server", async () => {
      await writeFiles({ ...SCRIPT_PAGE, "entry.js": `export { default } from "fixture-kit?inline";\n` });
      await withNuxtServers(expectRuleInBoth, { presets: [kit()] });
    });

    it("updates a plain stylesheet's trimmed copy in the client and in the server", async () => {
      await writeFiles({
        "index.html": PAGE(`<p>Hello</p>`),
        "main.js": `import "./vendor/kit.css";\nimport "./view.js";\n`,
        "view.js": VIEW(`<p>Hi</p>`),
        "vendor/kit.css": KIT,
        "entry.js": `export { default } from "./vendor/kit.css?inline";\n`,
      });
      await withNuxtServers(expectRuleInBoth, { stylesheets: [cssFile("vendor/kit.css")] });
    });

    it("lists the project's stylesheets for both servers with no sources, and updates both", async () => {
      await writeFiles({
        "index.html": PAGE(`<p>Hello</p>`),
        "main.js": `import "./src/kit.css";\nimport "./view.js";\n`,
        "view.js": VIEW(`<p>Hi</p>`),
        "src/kit.css": KIT,
        "entry.js": `export { default } from "./src/kit.css?inline";\n`,
      });
      await withNuxtServers(expectRuleInBoth, { stylesheets: [] });
    });

    it("updates in the client and in the server a stylesheet of the project that another one imports", async () => {
      await writeFiles({
        "index.html": PAGE(`<p>Hello</p>`),
        "main.js": `import "./src/app.css";\nimport "./view.js";\n`,
        "view.js": VIEW(`<p>Hi</p>`),
        "src/app.css": `@import "./kit.css";.card{margin:0}`,
        "src/kit.css": KIT,
        "entry.js": `export { default } from "./src/app.css?inline";\n`,
      });
      await withNuxtServers(expectRuleInBoth, { stylesheets: [] });
    });

    it("updates the client's stylesheet for a file created, though the server without HMR reports it first", async () => {
      await writeFiles(SCRIPT_PAGE);
      await withNuxtServers(
        async (dev, ssr) => {
          const stylesheet = await loadClient(dev);
          const from = dev.messages.length;
          const card = path.join(project, "src", "card.txt");

          await mkdir(path.dirname(card), { recursive: true });
          writeNow(card, BUTTON);
          // Vite 5 tells the plugin of a created file once per server, so the server without HMR could take the change.
          ssr.watcher.emit("add", card);
          await dev.waitFor((message) => updates(message, stylesheet), from, "client stylesheet update");

          expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
        },
        { presets: [kit()] },
      );
    });

    it("updates in the client and in the server a stylesheet a Sass stylesheet's compile rewrites", async () => {
      await writeFiles({
        "index.html": PAGE(`<p>Hello</p>`),
        "main.js": `import "./tokens.css";\nimport "./view.js";\n`,
        "view.js": VIEW(`<p class="widget">Hi</p>`),
        "tokens.css": ":root{--accent:teal;--unused:red}",
        // Sass builds the name, so only the compiled CSS reads --accent.
        "app.scss": "$name: acc;\n.widget { color: var(--#{$name}ent); }\n",
        "entry.js": `export { default } from "./tokens.css?inline";\n`,
      });
      await withNuxtServers(
        async (dev, ssr) => {
          const stylesheet = await loadClient(dev);
          const before = (await ssr.ssrLoadModule("/entry.js")) as { default: string };

          expect(await dev.fetch(stylesheet, "text/css")).not.toContain("--accent");
          expect(before.default).not.toContain("--accent");

          const from = dev.messages.length;

          // The page loads the Sass stylesheet, which the client's server compiles.
          await dev.fetch("/app.scss");
          await dev.waitFor((message) => updates(message, stylesheet), from, "client stylesheet update");

          expect(await dev.fetch(stylesheet, "text/css")).toContain("--accent");
          await vi.waitFor(async () => {
            const after = (await ssr.ssrLoadModule("/entry.js")) as { default: string };

            expect(after.default).toContain("--accent");
          }, WAIT);
        },
        { stylesheets: [cssFile("tokens.css"), cssFile("app.scss")], dropUnreferenced: true },
      );
    });

    it("updates in the client and in the server a stylesheet that composes, when it or one it composes from changes", async () => {
      await writeFiles({
        "index.html": PAGE(`<p>Hello</p>`),
        "main.js": `import "./app.css";\nimport "./view.js";\n`,
        "view.js": VIEW(`<button class="btn-save">Save</button>`),
        "vendor/kit.css": ".btn{color:red}",
        // `card` is the stylesheet's own class, which no source composes.
        "app.css": ".card{padding:1rem}\n.btn-save{@compose btn card}\n",
        "entry.js": `export { default } from "./app.css?inline";\n`,
      });
      await withNuxtServers(
        async (dev, ssr) => {
          const stylesheet = (await dev.load("/main.js")).find((url) => url.endsWith("/app.css"));
          const expectInBoth = async (from: number, text: string): Promise<void> => {
            await dev.waitFor((message) => updates(message, stylesheet!), from, "client stylesheet update");

            expect(await dev.fetch(stylesheet!, "text/css")).toContain(text);
            await vi.waitFor(async () => {
              const after = (await ssr.ssrLoadModule("/entry.js")) as { default: string };

              expect(after.default).toContain(text);
            }, WAIT);
          };

          expect(stylesheet).toBeDefined();
          expect(await dev.fetch(stylesheet!, "text/css")).toContain("color:red");
          expect(((await ssr.ssrLoadModule("/entry.js")) as { default: string }).default).toContain("color:red");

          let from = dev.messages.length;

          await writeFiles({ "vendor/kit.css": ".btn{color:blue}" });
          await expectInBoth(from, "color:blue");

          from = dev.messages.length;
          await writeFiles({ "app.css": ".card{padding:2rem}\n.btn-save{@compose btn card}\n" });
          await expectInBoth(from, ".btn-save{padding:2rem}");
        },
        { stylesheets: [cssFile("vendor/kit.css")] },
      );
    });
  });

  it("shows the terminal an error for a file it cannot write, after a file is created", async () => {
    const errors: string[] = [];
    const logger = vite.createLogger("silent");

    await writeFiles(SCRIPT_PAGE);
    await withDevServer(
      async (dev) => {
        await loadPage(dev);

        const cache = path.join(project, "node_modules", ".vite", "frisket");
        const from = dev.messages.length;

        // A file where the folder was, so the folder cannot be created again.
        await rm(cache, { recursive: true });
        await writeFile(cache, "");
        await writeFiles({ "src/card.txt": BUTTON });
        await dev.waitFor((sent) => sent.type === "error", from, "error on the page");
        await vi.waitFor(() => {
          expect(errors.some((message) => message.includes("frisket/vite: cannot write to"))).toBe(true);
        }, WAIT);
      },
      undefined,
      { customLogger: { ...logger, error: (message) => errors.push(message) } },
    );
  });

  it("keeps what a linked package's stylesheet starts to read", async () => {
    // Linked, as a workspace links its packages: Vite watches a file it loads from outside node_modules.
    const outside = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-vite-linked-")));
    const reading = (name: string) => writeFile(path.join(outside, "ui.css"), `.ui{color:var(${name})}\n`);

    try {
      // Vite 7 and older resolve no package without one.
      await writeFile(path.join(outside, "package.json"), '{ "name": "ui" }\n');
      await reading("--old");
      await writeFiles({
        "index.html": PAGE(`<p class="ui">Hello</p>`),
        "app.css": ":root{--old:red;--new:blue}\n",
        "main.js": `import "./app.css";\nimport "ui/ui.css";\n`,
      });
      await mkdir(path.join(project, "node_modules"), { recursive: true });
      await symlink(outside, path.join(project, "node_modules", "ui"), "junction");
      await withDevServer(
        async (dev) => {
          await dev.load("/main.js");

          const before = await dev.fetch("/app.css", "text/css");

          expect([before.includes("--old"), before.includes("--new")]).toEqual([true, false]);

          // Written again until it shows: on a loaded machine the watcher can miss a write outside the root.
          await vi.waitFor(
            async () => {
              await reading("--new");

              const css = await dev.fetch("/app.css", "text/css");

              expect([css.includes("--old"), css.includes("--new")]).toEqual([false, true]);
            },
            { ...WAIT, interval: 300 },
          );
        },
        { stylesheets: ["./app.css"] },
        { server: { host: "127.0.0.1", port: 0, fs: { strict: false } } },
      );
    } finally {
      await rm(outside, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  describe("with content outside the root", () => {
    // A component no module of the page imports, as in a shared library the project names in content.
    const CARD = (markup: string) => `export const Card = () => ${markup};\n`;
    let outside: string;

    beforeEach(async () => {
      outside = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-vite-shared-")));
      await mkdir(path.join(outside, "cards"));
      await writeFile(path.join(outside, "cards", "a.tsx"), CARD("<p>Card</p>"));
    });

    afterEach(async () => {
      await rm(outside, { recursive: true, force: true, maxRetries: 5 });
    });

    const entry = () => path.relative(project, path.join(outside, "cards")).split(path.sep).join("/") + "/*.tsx";

    it("follows a file an entry names", async () => {
      await writeFiles(SCRIPT_PAGE);
      await withDevServer(
        async (dev) => {
          const stylesheet = await loadPage(dev);

          await dev.watching(path.join(outside, "cards"));

          const from = dev.messages.length;

          // Written again until an update comes: on a loaded machine the watcher can miss a write outside the root.
          await vi.waitFor(
            async () => {
              if (!dev.messages.slice(from).some((message) => updates(message, stylesheet))) {
                await writeFile(path.join(outside, "cards", "a.tsx"), CARD(BUTTON));
                throw new Error(`no stylesheet update among ${JSON.stringify(dev.messages.slice(from))}`);
              }
            },
            { ...WAIT, interval: 300 },
          );

          expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
        },
        { presets: [kit()], content: [entry()] },
      );
    });

    it("reads a file created where an entry reads", async () => {
      await writeFiles(SCRIPT_PAGE);
      await withDevServer(
        async (dev) => {
          const stylesheet = await loadPage(dev);

          await dev.watching(path.join(outside, "cards"));

          const from = dev.messages.length;

          await writeFile(path.join(outside, "cards", "b.tsx"), CARD(BUTTON));
          await dev.waitFor((message) => updates(message, stylesheet), from);

          expect(hasRuleFor(await dev.fetch(stylesheet, "text/css"), "btn")).toBe(true);
        },
        { presets: [kit()], content: [entry()] },
      );
    });
  });

  it("updates its own stylesheet when a file names a new class", async () => {
    await writeFiles({ "index.html": PAGE(`<i class="mk-star"></i>`), "main.js": "" });

    const server = await vite.createServer({
      root: project,
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true },
      plugins: [frisket({ presets: [marks()] })],
    });

    try {
      await server.transformRequest("/@id/virtual:marks.css");
      await writeFiles({ "page.html": `<i class="mk-moon"></i>` });

      let code = "";

      for (let attempt = 0; attempt < 100 && !code.includes("mk-moon"); attempt += 1) {
        // oxlint-disable-next-line no-await-in-loop -- polls until the watcher reports the change
        await delay(100);
        // oxlint-disable-next-line no-await-in-loop -- as above
        code = (await server.transformRequest("/@id/virtual:marks.css"))?.code ?? "";
      }

      expect(code).toContain("mk-moon");
    } finally {
      await server.close();
    }
  });
});

// A page that shows `.widget` only, so the trim drops `.gadget` and `.menu.show`.
describe("frisket/vite: the guard", { timeout: 40_000 }, () => {
  const FILES = {
    "index.html": PAGE(`<p class="widget menu">Hi</p>`),
    "main.js": `import "./widgets.css";\nimport "./style.css";\n`,
    "widgets.css": ".widget{color:red}.gadget{color:blue}.menu.show{display:block}",
    "style.css": "p{margin:0}",
  };
  const CONFIG: Config = { stylesheets: [cssFile("widgets.css")] };
  const GUARD = "/@id/__x00__virtual:frisket-guard";
  const IMPORTS_GUARD = /import\s*["']\/@id\/__x00__virtual:frisket-guard["']/;

  it("serves the page the selectors the trim removed, with the names that bring each back", async () => {
    await writeFiles(FILES);
    await withDevServer(async (dev) => {
      await dev.load("/main.js");

      const guard = await dev.fetch(GUARD);

      expect(guard).toContain('"selector":".gadget"');
      expect(guard).toContain('"selector":".menu.show","source":"widgets.css","missing":[".show"]');
      expect(guard).not.toContain('"selector":".widget"');
    }, CONFIG);
  });

  it("is loaded by every page, through the HTML and through each stylesheet a script imports", async () => {
    await writeFiles(FILES);
    await withDevServer(async (dev) => {
      await dev.load("/main.js");

      expect(await dev.fetch("/")).toContain(`<script type="module" src="${GUARD}"></script>`);
      expect(await dev.fetch("/widgets.css")).toMatch(IMPORTS_GUARD);
      expect(await dev.fetch("/style.css")).toMatch(IMPORTS_GUARD);
    }, CONFIG);
  });

  /* The guard imports the client back, for its `import.meta.hot`: a static import of it from the
     client is a cycle that runs the guard before the client is ready, which throws on every page. */
  it("is loaded through Vite's client once the client has run, for a framework that writes its own HTML and inlines its stylesheets", async () => {
    await writeFiles(FILES);
    await withDevServer(async (dev) => {
      const client = await dev.fetch("/@vite/client");

      expect(client).toMatch(/import\(\s*["']\/@id\/__x00__virtual:frisket-guard["']\s*\)/);
      expect(client).not.toMatch(IMPORTS_GUARD);
    }, CONFIG);
    await withDevServer(
      async (dev) => {
        expect(await dev.fetch("/@vite/client")).not.toMatch(/frisket-guard/);
      },
      CONFIG,
      { plugins: [frisket(CONFIG, { guard: false })] },
    );
  });

  it("is not loaded by a stylesheet imported as text or rendered on the server", async () => {
    await writeFiles(FILES);
    await withDevServer(async (dev) => {
      expect(await dev.fetch("/style.css?inline")).not.toMatch(/frisket-guard/);
      expect(await dev.fetch("/style.css?raw")).not.toMatch(/frisket-guard/);
      expect((await dev.server.transformRequest("/style.css", { ssr: true }))?.code).not.toMatch(/frisket-guard/);
    }, CONFIG);
  });

  it("prints a selector a page reports once, and nothing for one the server did not send", async () => {
    await writeFiles(FILES);

    const warnings: string[] = [];

    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");
        await dev.fetch(GUARD);
        dev.send("frisket:match", { source: "made up", selector: "body", page: "/" });
        dev.send("frisket:match", { source: "widgets.css", selector: ".menu.show", page: "/docs" });
        dev.send("frisket:match", { source: "widgets.css", selector: ".menu.show", page: "/docs" });
        const own = () => warnings.filter((warning) => warning.includes("frisket/vite:"));

        await vi.waitFor(() => expect(own()).toHaveLength(1), WAIT);
        // Long enough for a second line, which would be a bug, to arrive.
        await delay(200);

        expect(own()).toStrictEqual([
          expect.stringContaining(
            'frisket/vite: .menu.show (widgets.css) matched an element at /docs; add to keep: [".show"]',
          ),
        ]);
        // A page loaded now, as on a reload, no longer tests it, and so warns of it no more.
        expect(await dev.fetch(GUARD)).not.toContain('"selector":".menu.show"');
        expect(await dev.fetch(GUARD)).toContain('"selector":".gadget"');
      },
      CONFIG,
      // As Vite runs for a person: Vite 8 prints the page's warnings itself when it detects an AI agent.
      { customLogger: collectingLogger(warnings), server: { host: "127.0.0.1", port: 0, forwardConsole: false } },
    );
  });

  describe("with a second server, as Nuxt runs one without HMR", () => {
    const REPORT = { source: "widgets.css", selector: ".menu.show", page: "/docs" };

    // A server without HMR beside `dev`, with the plugins given, as Nuxt creates the server's after the client's.
    async function withSecondServer(plugins: Plugin[], use: (second: ViteDevServer) => Promise<void>): Promise<void> {
      const second = await vite.createServer({
        root: project,
        configFile: false,
        logLevel: "silent",
        appType: "custom",
        cacheDir: "node_modules/.cache/vite/server",
        server: { middlewareMode: true, hmr: false },
        optimizeDeps: { noDiscovery: true },
        plugins,
      });

      try {
        await use(second);
      } finally {
        await second.close();
      }
    }

    // What a page of `server` tests, as its guard module serves it now.
    async function guardOf(server: ViteDevServer): Promise<string> {
      return (await server.transformRequest("virtual:frisket-guard"))?.code ?? "";
    }

    it("tests in no page of either server a selector a page of one reported, when they share the plugin", async () => {
      await writeFiles(FILES);

      const plugins = frisket(CONFIG);

      await withDevServer(
        async (dev) => {
          await withSecondServer(plugins, async (second) => {
            await dev.load("/main.js");
            await dev.fetch(GUARD);
            dev.send("frisket:match", REPORT);
            await vi.waitFor(async () => expect(await dev.fetch(GUARD)).not.toContain('"selector":".menu.show"'), WAIT);

            expect(await dev.fetch(GUARD)).toContain('"selector":".gadget"');
            expect(await guardOf(second)).not.toContain('"selector":".menu.show"');
            expect(await guardOf(second)).toContain('"selector":".gadget"');
          });
        },
        CONFIG,
        { cacheDir: "node_modules/.cache/vite/client", plugins },
      );
    });

    it("still tests a selector a page of another plugin's server reported", async () => {
      await writeFiles(FILES);
      await withDevServer(
        async (dev) => {
          await withSecondServer(frisket(CONFIG), async (second) => {
            await dev.load("/main.js");
            await dev.fetch(GUARD);
            dev.send("frisket:match", REPORT);
            await vi.waitFor(async () => expect(await dev.fetch(GUARD)).not.toContain('"selector":".menu.show"'), WAIT);

            expect(await guardOf(second)).toContain('"selector":".menu.show"');
          });
        },
        CONFIG,
        { cacheDir: "node_modules/.cache/vite/client" },
      );
    });
  });

  // Vite 8 prints the page's own warning, the same line, instead.
  it.skipIf(viteMajor < 8)("prints nothing of its own when Vite prints the page's warnings", async () => {
    await writeFiles(FILES);

    const warnings: string[] = [];

    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");
        await dev.fetch(GUARD);
        dev.send("frisket:match", { source: "widgets.css", selector: ".menu.show", page: "/docs" });
        await delay(200);

        expect(warnings.filter((warning) => warning.includes("frisket/vite:"))).toStrictEqual([]);
      },
      CONFIG,
      { customLogger: collectingLogger(warnings), server: { host: "127.0.0.1", port: 0, forwardConsole: true } },
    );
  });

  it("is not served or loaded with guard: false", async () => {
    await writeFiles(FILES);
    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");

        expect(await dev.fetch("/")).not.toMatch(/frisket-guard/);
        expect(await dev.fetch("/widgets.css")).not.toMatch(/frisket-guard/);
        expect(await dev.fetch("/style.css")).not.toMatch(/frisket-guard/);
      },
      CONFIG,
      { plugins: [frisket(CONFIG, { guard: false })] },
    );
  });

  it("sends the page the selectors the trim removes after a file changes", async () => {
    await writeFiles({ ...FILES, "main.js": `${FILES["main.js"]}import "./view.js";\n`, "view.js": VIEW("") });
    await withDevServer(async (dev) => {
      await dev.load("/main.js");

      expect(await dev.fetch(GUARD)).toContain('"selector":".gadget"');

      const from = dev.messages.length;

      await writeFiles({ "view.js": VIEW(`<p class="gadget">Hi</p>`) });
      await dev.waitFor(
        (message) =>
          message.type === "update" &&
          message.updates?.some((update) => update.path.includes("virtual:frisket-guard")) === true,
        from,
      );

      expect(await dev.fetch(GUARD)).not.toContain('"selector":".gadget"');
    }, CONFIG);
  });

  it.each([
    ["no object", "off", "the second argument must be an object"],
    ["a guard that is not true or false", { guard: "false" }, 'guard must be true or false.*it is "false"'],
  ])("fails when its options are %s", (_case, options, message) => {
    expect(() => frisket(CONFIG, options as never)).toThrow(new RegExp(`^frisket/vite: ${message}`));
  });

  it("leaves a build without it", async () => {
    await writeFiles(FILES);

    const { css, html } = await build([cssFile("widgets.css")]);
    const folder = path.join(project, "dist");
    const scripts = (await readdir(folder, { recursive: true })).filter((name) => name.endsWith(".js"));
    const js = await Promise.all(scripts.map((name) => readFile(path.join(folder, name), "utf8")));

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(scripts).not.toHaveLength(0);
    expect([html, ...js].join("")).not.toMatch(/frisket|runGuard/);
  });
});

// Sass stands for Less and Stylus too, which Vite compiles the same way.
describe("frisket/vite: a stylesheet compiled from Sass", { timeout: 40_000 }, () => {
  const SASS = "$tone: red;\n.widget { color: $tone; }\n.badge { color: teal; }\n.gadget { color: blue; }\n";
  const FILES = {
    "index.html": PAGE(`<p class="widget">Hi</p>`, "/src/main.js"),
    "src/main.js": 'import "./app.scss";',
    "src/app.scss": SASS,
  };

  it("trims the CSS Vite compiles from it, and logs once how much it kept", async () => {
    const infos: string[] = [];
    const logger = vite.createLogger("silent");

    await writeFiles(FILES);

    const { css } = await build([cssFile("src/app.scss")], {
      customLogger: { ...logger, info: (message) => infos.push(message) },
    });

    expect(hasRuleFor(css, "widget")).toBe(true);
    expect(css).not.toMatch(/badge|gadget/);
    expect(infos.filter((info) => info.startsWith("frisket/vite:"))).toEqual([
      expect.stringMatching(
        new RegExp(`^frisket/vite: ${escapeRegExp("src/app.scss")}: kept \\d+ of \\d+ bytes, \\d+% trimmed$`),
      ),
    ]);
  });

  it("reports the selectors it dropped", async () => {
    await writeFiles(FILES);
    await vite.build({
      root: project,
      configFile: false,
      logLevel: "silent",
      plugins: [frisket({ stylesheets: [cssFile("src/app.scss")], report: "report.json" })],
    });

    const report = JSON.parse(await readFile(path.join(project, "report.json"), "utf8"));

    expect(report.selectors).toEqual([
      { source: "src/app.scss", selector: ".badge", missing: [".badge"] },
      { source: "src/app.scss", selector: ".gadget", missing: [".gadget"] },
    ]);
  });

  it("expands each @compose Sass leaves in it from its own classes", async () => {
    await writeFiles({
      ...FILES,
      "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"),
      "src/app.scss": `${SASS}.btn-save { @compose widget; }\n`,
    });

    const { css } = await build([cssFile("src/app.scss")]);

    expect(css).toContain(".btn-save{color:red}");
    expect(css).not.toMatch(/widget|@compose/);
  });

  it("composes a class of its own under a variant", async () => {
    await writeFiles({
      ...FILES,
      "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"),
      "src/app.scss": `${SASS}.btn-save { @compose md:widget; }\n`,
    });

    const { css } = await build([
      cssFile("src/app.scss"),
      { ...kit(), variants: { md: "@media (width >= 48rem){$s{$b}}" } },
    ]);

    // Each Vite's minifier writes the query its own way, as `width>=48rem` or `min-width:48rem`.
    expect(css).toMatch(/@media ?\((?:width ?>= ?|min-width:)48rem\)\{\.btn-save\{color:red\}\}/);
    expect(css).not.toMatch(/widget|@compose/);
  });

  it("composes its own classes together, for a selector that needs both", async () => {
    await writeFiles({
      ...FILES,
      "index.html": PAGE(`<button class="btn-save">Save</button>`, "/src/main.js"),
      "src/app.scss": `.button { padding: 1rem; }\n.button.is-primary { background: blue; }\n.btn-save { @compose button is-primary; }\n`,
    });

    const { css } = await build([cssFile("src/app.scss")]);

    expect(css).toContain(".btn-save{padding:1rem}");
    expect(css).toMatch(/\.btn-save\.btn-save\{background:(?:blue|#00f)\}/);
  });

  // Its text as written is Sass, which `@compose` never reads as CSS.
  it("offers no classes of its own to compose when it is not listed", async () => {
    await writeFiles({ ...FILES, "src/app.scss": `${SASS}.btn-save { @compose widget; }\n` });

    await expect(build([kit()])).rejects.toThrow('no preset or stylesheet composes "widget"');
  });

  it("judges, with dropUnreferenced, the custom properties it reads with the other stylesheets'", async () => {
    await writeFiles({
      ...FILES,
      "src/main.js": 'import "./tokens.css";\nimport "./app.scss";',
      "src/tokens.css": ":root{--accent:teal;--unused:red}",
      "src/app.scss": ".widget { color: var(--accent); }\n",
    });

    await vite.build({
      root: project,
      configFile: false,
      logLevel: "silent",
      plugins: [frisket({ stylesheets: [cssFile("src/tokens.css"), cssFile("src/app.scss")], dropUnreferenced: true })],
    });

    const css = await readCss(path.join(project, "dist"));

    expect(css).toContain("--accent:teal");
    expect(css).not.toContain("--unused");
  });

  it("warns of one no import reached, as a partial another Sass file uses, and leaves it whole", async () => {
    const warnings: string[] = [];

    await writeFiles({ ...FILES, "src/app.scss": '@use "widgets";\n', "src/_widgets.scss": SASS });

    const { css } = await build([cssFile("src/_widgets.scss")], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(warnings).toEqual([
      `frisket/vite: no import reached src/_widgets.scss, so nothing was trimmed for it; list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.`,
    ]);
  });

  it("trims it imported ?inline, and leaves it alone imported ?raw", async () => {
    await writeFiles({
      ...FILES,
      "src/main.js":
        'export { default as inline } from "./app.scss?inline";\nexport { default as raw } from "./app.scss?raw";\n',
    });

    const { inline, raw } = await loadInDev("/src/main.js", [cssFile("src/app.scss")]);

    expect(inline).toContain(".widget");
    expect(inline).not.toMatch(/badge|gadget/);
    expect(raw).toBe(SASS);
  });

  it("maps the CSS it serves in dev to the Sass file's lines", async () => {
    await writeFiles(FILES);

    const server = await serve([cssFile("src/app.scss")], { css: { devSourcemap: true } });

    try {
      const { css, map } = await mappedCss(server, "/src/app.scss");
      const lines = css.split("\n");
      const line = lines.findIndex((text) => text.includes(".widget"));

      expect(css).not.toMatch(/badge|gadget/);
      expect(map.findEntry(line, lines[line]!.indexOf(".widget"))).toMatchObject({
        originalSource: expect.stringMatching(/\/src\/app\.scss$/),
        originalLine: 1,
        originalColumn: 0,
      });
    } finally {
      await server.close();
    }
  });

  it("updates it in place in dev when a file names a new class, and when the Sass file changes", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./app.scss";\nimport "./view.js";\n`,
      "view.js": VIEW(`<p class="widget">Hi</p>`),
      "app.scss": SASS,
    });
    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");

        expect(await dev.fetch("/app.scss", "text/css")).not.toContain(".badge");

        let from = dev.messages.length;

        await writeFiles({ "view.js": VIEW(`<p class="widget badge">Hi</p>`) });
        await dev.waitFor((message) => updates(message, "/app.scss"), from, "update of /app.scss");

        expect(await dev.fetch("/app.scss", "text/css")).toContain(".badge");

        from = dev.messages.length;
        await writeFiles({ "app.scss": SASS.replace("red", "green") });
        await dev.waitFor((message) => updates(message, "/app.scss"), from, "update of /app.scss");

        const css = await dev.fetch("/app.scss", "text/css");

        expect(css).toContain("green");
        expect(css).not.toContain(".gadget");
      },
      { stylesheets: [cssFile("app.scss")] },
    );
  });

  it("has the guard test in the page the selectors it removed", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": `import "./app.scss";\n`,
      "app.scss": SASS,
    });
    await withDevServer(
      async (dev) => {
        await dev.load("/main.js");

        expect(await dev.fetch("/app.scss")).toMatch(/import\s*["']\/@id\/__x00__virtual:frisket-guard["']/);
        expect(await dev.fetch("/@id/__x00__virtual:frisket-guard")).toContain(
          '"selector":".gadget","source":"app.scss"',
        );
      },
      { stylesheets: [cssFile("app.scss")] },
    );
  });
});

describe("frisket/vite: no sources", () => {
  const PACKAGE = {
    "node_modules/fixture-css/package.json": '{ "name": "fixture-css", "style": "widgets.css" }\n',
    "node_modules/fixture-css/widgets.css": ".widget{color:red}.gadget{color:blue}",
  };

  it("trims each stylesheet of the project an import reaches, and writes a package's whole, warning of it alone", async () => {
    const warnings: string[] = [];

    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="card widget">Hi</p>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": '@import "fixture-css";.card{margin:0}.unused-app{margin:1px}',
      "src/print.css": ".unused-print{color:black}",
    });

    const { css } = await build([], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "unused-app")).toBe(false);
    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([
      'frisket/vite: node_modules/fixture-css/widgets.css ships whole, all 37 bytes of it, as stylesheets does not list it; to trim it, add "./node_modules/fixture-css/widgets.css" to stylesheets.',
    ]);
  });

  it("walks the project once to list its stylesheets and find the files that use them", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="card">Hi</p>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": ".card{margin:0}.unused-app{margin:1px}",
    });
    vi.mocked(walkProject).mockClear();

    const { css } = await build([]);

    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "unused-app")).toBe(false);
    expect(vi.mocked(walkProject)).toHaveBeenCalledOnce();
  });

  it("walks the project again for its files when a plugin configured after it moves the output folder", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="card">Hi</p>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": ".card{margin:0}.stale{margin:1px}",
      "out/index.html": PAGE(`<p class="stale">Old</p>`),
    });

    await vite.build({
      root: project,
      configFile: false,
      logLevel: "silent",
      plugins: [
        frisket({ stylesheets: [] }),
        { name: "moves-output", config: { order: "post", handler: () => ({ build: { outDir: "out" } }) } },
      ],
    });

    const folder = path.join(project, "out", "assets");
    const files = await readdir(folder);
    const css = await readFile(
      path.join(
        folder,
        files.find((name) => name.endsWith(".css"))!,
      ),
      "utf8",
    );

    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "stale")).toBe(false);
  });

  it("trims each stylesheet of the project another one imports, at every depth", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="card primary btn">Hi</p>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": '@import "./base.css";.card{margin:0}.unused-app{margin:1px}',
      "src/base.css": '@import "./reset.css";.primary{color:blue}.unused-base{color:green}',
      "src/reset.css": ".btn{margin:0}.unused-reset{margin:1px}",
    });

    const { css } = await build([]);

    expect(["card", "primary", "btn"].filter((name) => !hasRuleFor(css, name))).toEqual([]);
    expect(css).not.toMatch(/\.unused-/);
  });

  it("lists none of the stylesheets a build wrote, so a second build writes the copies of the first", async () => {
    const cache = path.join(project, "node_modules", ".vite", "frisket");
    // Each folder of the plugin's cache, with the copies in it.
    const copies = async (): Promise<[string, string[]][]> =>
      Promise.all(
        (await readdir(cache)).map(async (folder): Promise<[string, string[]]> => [
          folder,
          (await readdir(path.join(cache, folder), { recursive: true })).toSorted(),
        ]),
      );

    // No `.gitignore` leaves the output out.
    await writeFiles({
      "index.html": PAGE(`<p class="card">Hi</p>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": ".card{margin:0}.unused-app{margin:1px}",
    });
    await build([]);

    const first = await copies();

    await build([]);

    expect(first).toHaveLength(1);
    expect(await copies()).toEqual(first);
  });

  it("says only that a package's stylesheet ships whole when no import of the project's stylesheets reached one", async () => {
    const warnings: string[] = [];

    await writeFiles({
      ...PACKAGE,
      "index.html": PAGE(`<p class="widget">Hi</p>`),
      "main.js": 'import "fixture-css/widgets.css";',
      "src/unused.css": ".unused{color:black}",
    });

    const { css } = await build([], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "gadget")).toBe(true);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([
      'frisket/vite: node_modules/fixture-css/widgets.css ships whole, all 37 bytes of it, as stylesheets does not list it; to trim it, add "./node_modules/fixture-css/widgets.css" to stylesheets.',
    ]);
  });

  it("composes a class of a stylesheet of the project from its own classes", async () => {
    await writeFiles({
      "index.html": PAGE(`<div class="panel">Hi</div>`),
      "main.js": 'import "./src/app.css";',
      "src/app.css": ".card{padding:1rem}\n.panel{@compose card}\n.unused{margin:0}\n",
    });

    const { css } = await build([]);

    expect(css).toContain(".panel{padding:1rem}");
    expect(css).not.toMatch(/@compose|\.unused/);
  });

  it("ships a Sass stylesheet whole, as only a .css file is trimmed unlisted, and says nothing was trimmed", async () => {
    const warnings: string[] = [];

    await writeFiles({
      "index.html": PAGE(`<p class="card">Hi</p>`),
      "main.js": 'import "./src/app.scss";',
      "src/app.scss": ".card{margin:0}.unused-app{margin:1px}",
    });

    const { css } = await build([], { customLogger: collectingLogger(warnings) });

    expect(hasRuleFor(css, "card")).toBe(true);
    expect(hasRuleFor(css, "unused-app")).toBe(true);
    expect(warnings.filter((warning) => warning.startsWith("frisket/vite:"))).toEqual([
      "frisket/vite: no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in stylesheets.",
    ]);
  });
});

describe("frisket/vite: the configuration", () => {
  it.each([
    [
      "a preset with no delivery and no stylesheet to write it with",
      { presets: [{ name: "x" }] },
      "the preset x has no delivery, so its CSS is written with the first stylesheet, and stylesheets lists none",
    ],
    ["an empty path", { stylesheets: [""] }, "stylesheet 1 is an empty path"],
    [
      "a source with no delivery",
      { presets: [{ ...kit(), delivery: undefined }] },
      "preset 1, fixture-kit, has no delivery",
    ],
    [
      "a source whose delivery is neither shape",
      { presets: [{ ...kit(), delivery: { replaces: "fixture-kit" } }] },
      "preset 1, fixture-kit, has a delivery that is neither",
    ],
    ["an empty content entry", { presets: [kit()], content: [" "] }, "content holds an empty entry"],
    [
      "scan: false and no content",
      { presets: [kit()], scan: false, content: ["!**/*.test.*"] },
      "scan is false, so only content is read, and it names no file",
    ],
    [
      "a keep entry that is a whole selector",
      { presets: [kit()], keep: [".card .title"] },
      'keep holds ".card .title"',
    ],
    [
      "a languages ending without its dot",
      { presets: [kit()], languages: { pug: "HTML" } },
      'languages names "pug", which is not a file name ending',
    ],
    ["an unknown key", { presets: [kit()], keeps: [".show"] }, 'unknown key "keeps"; did you mean "keep"\\?'],
  ])("fails when it holds %s", (_case, config, message) => {
    expect(() => frisket(config as never)).toThrow(new RegExp(`^frisket/vite: .*${message}`));
  });

  it("takes a preset with no delivery beside a listed stylesheet, read once Vite's root is known", async () => {
    await writeFiles({
      "index.html": PAGE(`<p class="mt-4 used"></p>`),
      "main.js": `import "./vendor/widgets.css";\n`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
    });

    const plugins = frisket({
      stylesheets: ["./vendor/widgets.css"],
      presets: [{ name: "app", rules: [{ name: "mt-4", css: "margin-top:1rem" }] }],
    });

    await vite.build({ root: project, configFile: false, logLevel: "silent", plugins });

    const folder = path.join(project, "dist", "assets");
    const [file] = (await readdir(folder)).filter((name) => name.endsWith(".css"));

    expect(await readFile(path.join(folder, file ?? ""), "utf8")).toBe(".mt-4{margin-top:1rem}.used{color:red}\n");
  });

  it("reads frisket.config.* from Vite's root, given no configuration, and its paths from there", async () => {
    await writeFiles({
      "web/frisket.config.mjs": `export default { stylesheets: ["./vendor/widgets.css"] };\n`,
      "web/vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "web/index.html": PAGE(`<p class="used"></p>`),
      "web/main.js": `import "./vendor/widgets.css";\n`,
    });

    // From the folder above, as `vite web` or a workspace's script run from the top does.
    await vite.build({ root: "web", configFile: false, logLevel: "silent", plugins: [frisket()] });

    const folder = path.join(project, "web", "dist", "assets");
    const [file] = (await readdir(folder)).filter((name) => name.endsWith(".css"));

    expect(await readFile(path.join(folder, file ?? ""), "utf8")).toBe(".used{color:red}\n");
  });

  it("reads a css() path of the configuration passed to it from Vite's root", async () => {
    await writeFiles({
      "web/vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "web/index.html": PAGE(`<p class="used"></p>`),
      "web/main.js": `import "./vendor/widgets.css";\n`,
    });

    await vite.build({
      root: "web",
      configFile: false,
      logLevel: "silent",
      plugins: [frisket({ stylesheets: [cssFile("vendor/widgets.css")] })],
    });

    const folder = path.join(project, "web", "dist", "assets");
    const [file] = (await readdir(folder)).filter((name) => name.endsWith(".css"));

    expect(await readFile(path.join(folder, file ?? ""), "utf8")).toBe(".used{color:red}\n");
  });

  it("loads a config file that awaits at its top level", async () => {
    await writeFiles({
      "frisket.config.mjs": `await Promise.resolve();\nexport default { stylesheets: ["./vendor/widgets.css"] };\n`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "index.html": PAGE(`<p class="used"></p>`),
      "main.js": `import "./vendor/widgets.css";\n`,
    });

    await vite.build({ root: project, configFile: false, logLevel: "silent", plugins: [frisket()] });

    const folder = path.join(project, "dist", "assets");
    const [file] = (await readdir(folder)).filter((name) => name.endsWith(".css"));

    expect(await readFile(path.join(folder, file ?? ""), "utf8")).toBe(".used{color:red}\n");
  });

  it("reads frisket.config.* from the working directory, given no configuration", async () => {
    await writeFiles({
      "frisket.config.mjs": `export default { stylesheets: ["./vendor/widgets.css"] };\n`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "index.html": PAGE(`<p class="used"></p>`),
      "main.js": `import "./vendor/widgets.css";\n`,
    });

    await vite.build({ root: project, configFile: false, logLevel: "silent", plugins: [frisket()] });

    const folder = path.join(project, "dist", "assets");
    const [file] = (await readdir(folder)).filter((name) => name.endsWith(".css"));

    expect(await readFile(path.join(folder, file ?? ""), "utf8")).toBe(".used{color:red}\n");
  });

  it("ignores bundle in a config file the command shares, trimming as it would without it", async () => {
    await writeFiles({
      "frisket.config.mjs": `export default { stylesheets: ["./vendor/widgets.css"], bundle: true };\n`,
      "vendor/widgets.css": ".used{color:red}.unused{color:blue}",
      "index.html": PAGE(`<p class="used"></p>`),
      "main.js": `import "./vendor/widgets.css";\n`,
    });

    await vite.build({ root: project, configFile: false, logLevel: "silent", plugins: [frisket()] });

    const folder = path.join(project, "dist", "assets");
    const [file] = (await readdir(folder)).filter((name) => name.endsWith(".css"));

    expect(await readFile(path.join(folder, file ?? ""), "utf8")).toBe(".used{color:red}\n");
  });

  it("fails naming the plugin, given no configuration and no config file", async () => {
    await expect(
      vite.build({ root: project, configFile: false, logLevel: "silent", plugins: [frisket()] }),
    ).rejects.toThrow(
      /^frisket\/vite: no frisket\.config\.js, frisket\.config\.mjs, frisket\.config\.ts, or frisket\.config\.mts in .*or pass frisket\(\{ stylesheets: \[\.\.\.\] \}\)/,
    );
  });

  it("refuses a config file that exports a list, which only the command builds", async () => {
    await writeFiles({
      "frisket.config.mjs": `export default [{ stylesheets: ["./a.css"], output: "a.out.css" }];\n`,
    });

    await expect(
      vite.build({ root: project, configFile: false, logLevel: "silent", plugins: [frisket()] }),
    ).rejects.toThrow(/^frisket\/vite: frisket\.config\.mjs exports a list of configs/);
  });

  it("fails naming the source that failed", async () => {
    await writeFiles({ "index.html": PAGE(`<button class="btn">Save</button>`), "main.js": `import "fixture-kit";\n` });

    const failing: Source = {
      ...kit(),
      css: () => {
        throw new Error("no data");
      },
    };

    await expect(build([failing])).rejects.toThrow("fixture-kit: no data");
  });
});

// What Rollup's and Rolldown's watchers share, as much of it as the tests use.
interface BuildWatcher {
  on: ((name: "event", listener: (event: { code: string; error?: Error }) => void) => unknown) &
    ((name: "change", listener: (id: string) => void) => unknown);
  close: () => Promise<void>;
}

interface WatchedBuild {
  // Makes a change, repeating it until the watcher reports one, and returns the CSS the build after it emits.
  rebuild: (change: () => Promise<void>) => Promise<string>;
  // Each file the watcher has reported changed, in order.
  changed: () => readonly string[];
}

// A build in watch mode, its first build ended, closed once `use` settles.
async function withWatchedBuild(
  use: (build: WatchedBuild) => Promise<void>,
  config: Config = { presets: [kit()] },
  viteConfig: InlineConfig = {},
): Promise<void> {
  const watcher = (await vite.build({
    root: project,
    configFile: false,
    logLevel: "silent",
    plugins: [frisket(config)],
    build: { watch: {} },
    ...viteConfig,
  })) as unknown as BuildWatcher;
  let starts = 0;
  let ends = 0;
  // Each file the watcher has reported changed, before the build it starts.
  const changed: string[] = [];
  let failure: Error | undefined;

  watcher.on("change", (id) => {
    changed.push(id);
  });
  watcher.on("event", (event) => {
    starts += event.code === "START" ? 1 : 0;
    ends += event.code === "END" ? 1 : 0;
    failure = event.code === "ERROR" ? event.error : failure;
  });

  const ended = async (count: number): Promise<void> => {
    await vi.waitFor(() => {
      if (failure !== undefined) {
        throw failure;
      }
      expect(ends).toBeGreaterThanOrEqual(count);
    }, WAIT);
  };

  try {
    await ended(1);
    await use({
      rebuild: async (change) => {
        const before = starts;
        const reported = changed.length;

        /* The watcher takes a moment to watch a file after the build that added it, so a change it missed is made
           again. Only one it has not reported: a busy machine can take longer than the interval to start the build
           for a change it saw, and making that change again starts a second build. */
        await vi.waitFor(
          async () => {
            if (starts === before) {
              if (changed.length === reported) {
                await change();
              }
              throw new Error("no build started");
            }
          },
          { ...WAIT, interval: 300 },
        );
        await vi.waitFor(() => expect(ends).toBe(starts), WAIT);
        if (failure !== undefined) {
          throw failure;
        }

        return readCss(path.join(project, "dist"));
      },
      changed: () => changed,
    });
  } finally {
    await watcher.close();
  }
}

describe("frisket/vite: build --watch", { timeout: 40_000 }, () => {
  const BUTTON = `<button class="btn">Save</button>`;

  it("rebuilds with the classes a changed file names, though no module imports it", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "fixture-kit";\n`,
      "card.txt": "Card\n",
    });
    await withWatchedBuild(async ({ rebuild }) => {
      const css = await rebuild(() => writeFiles({ "card.txt": BUTTON }));

      expect(hasRuleFor(css, "btn")).toBe(true);
    });
  });

  it("reads again at a rebuild only the file that changed", async () => {
    const card = `<p class="card">Card</p>`;
    // The texts the plugin read, as a source that tells a copy of its files is handed each one.
    const read: string[] = [];
    const counting: Source = {
      ...kit(),
      isCopy: (text) => {
        read.push(text);
        return text.includes(KIT);
      },
    };

    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "fixture-kit";\n`,
      "card.txt": "Card\n",
      "list.txt": "List\n",
    });
    // A scan trusts a file's stamp once its last change is two seconds old, so the clock runs a minute ahead.
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 60_000);
    try {
      await withWatchedBuild(
        async ({ rebuild }) => {
          await rebuild(() => writeFiles({ "card.txt": BUTTON }));
          read.length = 0;

          const css = await rebuild(() => writeFiles({ "card.txt": card }));

          expect(hasRuleFor(css, "card")).toBe(true);
          expect(new Set(read)).toEqual(new Set([card]));
        },
        { presets: [counting] },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts no build from its own copy for a change that rewrites the CSS a source writes", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "fixture-kit";\n`,
      "card.txt": "Card\n",
    });
    await withWatchedBuild(async ({ rebuild, changed }) => {
      await rebuild(() => writeFiles({ "card.txt": BUTTON }));

      const before = changed().length;
      const css = await rebuild(() => writeFiles({ "card.txt": `<p class="card">Card</p>` }));

      // A build the plugin's own write starts follows within milliseconds of the one before it.
      await delay(1000);

      /* Only the edited file starts a build, never the copy frisket writes. The count of builds is no measure:
         on a busy machine, `rebuild` makes its change again when the watcher is slow to report it, and that
         second write starts a second build of its own. */
      expect(hasRuleFor(css, "card")).toBe(true);
      expect(
        changed()
          .slice(before)
          .filter((id) => path.basename(id) !== "card.txt"),
      ).toEqual([]);
    });
  });

  it("rebuilds a stylesheet that imports a replaced one", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./app.css";\n`,
      "app.css": `@import "fixture-kit";\n`,
      "card.txt": "Card\n",
    });
    await withWatchedBuild(async ({ rebuild }) => {
      const css = await rebuild(() => writeFiles({ "card.txt": BUTTON }));

      expect(hasRuleFor(css, "btn")).toBe(true);
    });
  });

  it("rebuilds a stylesheet compiled from Sass with the classes a changed file names", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "./app.scss";\n`,
      "app.scss": ".btn { color: red; }\n.card { color: blue; }\n",
      "card.txt": "Card\n",
    });
    await withWatchedBuild(
      async ({ rebuild }) => {
        const css = await rebuild(() => writeFiles({ "card.txt": BUTTON }));

        expect(hasRuleFor(css, "btn")).toBe(true);
        expect(hasRuleFor(css, "card")).toBe(false);
      },
      { stylesheets: [cssFile("app.scss")] },
    );
  });

  it("rebuilds with the rules a listed stylesheet gains", async () => {
    await writeFiles({
      "index.html": PAGE(BUTTON),
      "main.js": `import "./widgets.css";\n`,
      "widgets.css": ".card { color: blue; }\n",
    });
    await withWatchedBuild(
      async ({ rebuild }) => {
        const css = await rebuild(() =>
          writeFiles({ "widgets.css": ".btn { color: red; }\n.card { color: blue; }\n" }),
        );

        expect(hasRuleFor(css, "btn")).toBe(true);
        expect(hasRuleFor(css, "card")).toBe(false);
      },
      { stylesheets: [cssFile("widgets.css")] },
    );
  });

  it("rebuilds with the rules a listed stylesheet another listed one imports gains", async () => {
    await writeFiles({
      "index.html": PAGE(BUTTON),
      "main.js": `import "./app.css";\n`,
      "app.css": `@import "./base.css";\n.app { color: green; }\n`,
      "base.css": ".card { color: blue; }\n",
    });
    await withWatchedBuild(
      async ({ rebuild }) => {
        const css = await rebuild(() => writeFiles({ "base.css": ".btn { color: red; }\n.card { color: blue; }\n" }));

        expect(hasRuleFor(css, "btn")).toBe(true);
        expect(hasRuleFor(css, "card")).toBe(false);
      },
      { stylesheets: [cssFile("base.css"), cssFile("app.css")] },
    );
  });

  it("drops the classes of a file deleted", async () => {
    await writeFiles({ "index.html": PAGE(`<p>Hello</p>`), "main.js": `import "fixture-kit";\n`, "card.txt": BUTTON });
    await withWatchedBuild(async ({ rebuild }) => {
      const css = await rebuild(() => rm(path.join(project, "card.txt"), { force: true }));

      expect(hasRuleFor(css, "btn")).toBe(false);
    });
  });

  it("drops the classes of the last file a content entry matched, and keeps building", async () => {
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      "main.js": `import "fixture-kit";\n`,
      "templates/card.html": BUTTON,
    });
    await withWatchedBuild(
      async ({ rebuild }) => {
        const css = await rebuild(() => rm(path.join(project, "templates/card.html"), { force: true }));

        expect(hasRuleFor(css, "btn")).toBe(false);
      },
      { presets: [kit()], content: ["templates/*.html"] },
    );
  });

  it("leaves out the output it wrote, for a root named through a link and no output folder yet", async () => {
    // A link stands for any root spelled other than its real path: a subst drive, an 8.3 name, a path in another case.
    const other = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-vite-link-")));
    const root = path.join(other, "app");
    const readScripts = async (): Promise<string> => {
      const folder = path.join(project, "dist", "assets");
      const files = (await readdir(folder)).filter((name) => name.endsWith(".js"));

      return (await Promise.all(files.map((name) => readFile(path.join(folder, name), "utf8")))).join("");
    };

    await symlink(project, root, "junction");
    await writeFiles({
      "index.html": PAGE(`<p>Hello</p>`),
      // The stylesheet's text lands in the script the build writes, which then names every class it kept.
      "main.js": `import css from "fixture-kit?inline";\ndocument.head.append(Object.assign(document.createElement("style"), { textContent: css }));\n`,
      "card.txt": BUTTON,
    });
    try {
      await withWatchedBuild(
        async ({ rebuild }) => {
          expect(hasRuleFor(await readScripts(), "btn")).toBe(true);

          await rebuild(() => writeFiles({ "card.txt": "Card\n" }));

          expect(hasRuleFor(await readScripts(), "btn")).toBe(false);
        },
        undefined,
        // Vite 8 and newer resolve the root to its real path unless told to keep links.
        { root, resolve: { preserveSymlinks: true } },
      );
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  it("reads a file created while it runs at the next rebuild", async () => {
    await writeFiles({ "index.html": PAGE(`<p>Hello</p>`), "main.js": `import "fixture-kit";\n` });
    await withWatchedBuild(async ({ rebuild }) => {
      // Nothing watches the new file's folder, so the module edited after it starts the rebuild.
      const css = await rebuild(async () => {
        await writeFiles({ "card.txt": BUTTON });
        await writeFiles({ "main.js": `import "fixture-kit";\n// card\n` });
      });

      expect(hasRuleFor(css, "btn")).toBe(true);
    });
  });
});

describe("frisket/vite: paths", () => {
  it("writes for a root whose path holds a space, a $, and brackets", async () => {
    const root = path.join(project, "my app $& [v2]");

    await writeFiles({
      "my app $& [v2]/package.json": `{ "name": "app", "private": true, "type": "module" }\n`,
      "my app $& [v2]/index.html": PAGE(`<button class="btn">Save</button>`),
      "my app $& [v2]/main.js": `import "fixture-kit";\n`,
    });

    await vite.build({ root, configFile: false, logLevel: "silent", plugins: [frisket({ presets: [kit()] })] });
    const css = await readCss(path.join(root, "dist"));

    expect(hasRuleFor(css, "btn")).toBe(true);
    expect(hasRuleFor(css, "alert")).toBe(false);
  });
});

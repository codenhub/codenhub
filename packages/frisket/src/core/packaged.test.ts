import { describe, expect, it } from "vitest";

import { NOTHING } from "./claims.ts";
import { Engine } from "./engine.ts";
import { posix } from "./paths.ts";
import { CssFile, type Source } from "./stylesheet.ts";

/* A disk of stylesheets under `/app/node_modules`, `linked` a package a
   workspace links from outside it. */
const DISK: Record<string, string> = {
  "/app/node_modules/swiper/swiper.css": ".swiper{color:var(--swiper)}",
  "/app/node_modules/@acme/ui/ui.css": '@import"parts.css";@import "../../swiper/swiper.css";.ui{color:var(--ui)}',
  "/app/node_modules/@acme/ui/parts.css": '@import "./ui.css";.part{color:var(--part)}',
  "/app/node_modules/swiper/LOUD.CSS": ".loud{color:var(--swiper)}",
  "/app/node_modules/plain/index.js": "var(--script)",
  "/packages/linked/linked.css": '@import "./more.css";.linked{color:var(--linked)}',
  "/packages/linked/more.css": ".more{color:var(--more)}",
};
const PACKAGES: Record<string, string> = {
  "swiper/css": "/app/node_modules/swiper/swiper.css",
  "swiper/swiper.css": "/app/node_modules/swiper/swiper.css",
  "swiper/LOUD.CSS": "/app/node_modules/swiper/LOUD.CSS",
  "~swiper/css": "/app/node_modules/swiper/swiper.css",
  "@acme/ui/ui.css": "/app/node_modules/@acme/ui/ui.css",
  plain: "/app/node_modules/plain/index.js",
  "linked/linked.css": "/packages/linked/linked.css",
};
const NAMES = ["--swiper", "--ui", "--part", "--linked", "--more", "--script"];

function engineOf(options: { sources?: Source[]; app?: string; disk?: Record<string, string> } = {}) {
  const disk = options.disk ?? DISK;
  const app = new CssFile("app.css", {
    resolved: "/app/app.css",
    readText: () => `${options.app ?? ""}:root{${NAMES.map((name) => `${name}:0`).join(";")}}`,
    paths: posix,
  });
  const engine = new Engine({
    sources: [app, ...(options.sources ?? [])],
    keep: NOTHING,
    kinds: new Set(["property"]),
    host: {
      paths: posix,
      realPath: (file) => posix.resolve(file),
      fileOf: () => undefined,
      resolveImport: (request, dir) =>
        /^[./]/.test(request)
          ? [posix.resolve(dir, request)].find((file) => Object.hasOwn(disk, file))
          : PACKAGES[request],
      readFile: (file) => {
        if (!Object.hasOwn(disk, file)) {
          throw new Error("ENOENT");
        }

        return disk[file]!;
      },
    },
  });

  return { app, engine };
}

// The custom properties `app.css` keeps when a project's one other file, `file`, holds `text`.
async function keptWith(
  file: string,
  text: string,
  options: Parameters<typeof engineOf>[0] & { isStylesheet?: boolean } = {},
): Promise<string[]> {
  const { app, engine } = engineOf(options);

  await engine.load();

  const candidates =
    options.isStylesheet === true ? engine.claims.mentions(file, text) : await engine.claims.read(file, text);

  engine.use(engine.claims.usage([[file, candidates]], NOTHING));

  const { report } = await engine.emit([{ source: app }]);
  const dropped = report.unreferenced.map(({ name }) => name);

  return NAMES.filter((name) => !dropped.includes(name));
}

describe("what the stylesheets of the packages a project loads read", () => {
  it("counts a property escaped in a package stylesheet", async () => {
    const disk = { "/app/node_modules/swiper/swiper.css": String.raw`.a{color:var(\2d -swiper)}` };

    expect(await keptWith("/app/main.js", 'import "swiper/css";', { disk })).toEqual(["--swiper"]);
  });

  it.each([
    ["a side-effect import", "main.js", 'import "swiper/css";'],
    ["a minified import", "main.js", "import'swiper/css'"],
    ["a dynamic import", "main.js", 'await import("swiper/css")'],
    ["a dynamic import with a comment", "main.js", 'import(/* webpackChunkName: "a" */ "swiper/css")'],
    ["a dynamic import with a line comment", "main.js", 'import(\n  // The slider.\n  "swiper/css"\n)'],
    ["a require", "main.cjs", "require('swiper/css')"],
    ["an import of the file's text or address", "main.js", 'import css from "swiper/swiper.css?inline";'],
    ["a style block's import", "App.vue", '<style>@import "swiper/css";</style>'],
    ["an address below node_modules", "index.html", '<link rel="stylesheet" href="/node_modules/swiper/swiper.css">'],
    ["an address in capitals", "index.html", '<link rel="stylesheet" href="/node_modules/swiper/LOUD.CSS">'],
    ["a configuration's path", "angular.json", '{ "styles": ["node_modules/swiper/swiper.css"] }'],
    ["a relative path through node_modules", "a/main.js", 'import "../node_modules/swiper/swiper.css";'],
  ])("counts for %s", async (_, file, text) => {
    expect(await keptWith(`/app/${file}`, text)).toEqual(["--swiper"]);
  });

  const IMPORTS = [
    ["@import", '@import "swiper/css" layer(vendor);'],
    ["@import with url()", "@import url(swiper/css);"],
    ["@import with a quoted url()", "@import url( 'swiper/css' );"],
    ["@import after comments", '@import/* a */ /* b */"swiper/css";'],
    ["@import with a comment before url()", "@import /* a */ url(swiper/css);"],
    ["@import in capitals", "@IMPORT URL(swiper/css);"],
    ["webpack's prefix", '@import "~swiper/css";'],
  ];

  it.each([...IMPORTS, ["Sass's @use", '@use "swiper/css";']])(
    "counts for %s in a stylesheet no source lists",
    async (_, text) => {
      expect(await keptWith("/app/other.scss", text!, { isStylesheet: true })).toEqual(["--swiper"]);
    },
  );

  it.each(IMPORTS)("counts for %s in a listed stylesheet", async (_, text) => {
    expect(await keptWith("/app/main.js", "", { app: text })).toEqual(["--swiper"]);
  });

  it("counts a package source import with a tool prefix", async () => {
    const source: Source = {
      name: "swiper",
      delivery: { replaces: ["swiper/css"] },
      isClass: () => false,
      css: () => ".swiper{color:var(--swiper)}",
    };

    const { engine } = engineOf({ sources: [source] });
    const candidates = engine.claims.mentions("/app/main.css", '@import "~swiper/css";');

    expect(candidates.names).toContain("!import:swiper/css");
  });

  it("follows the package's own imports, once each", async () => {
    expect(await keptWith("/app/main.js", 'import "@acme/ui/ui.css";')).toEqual(["--swiper", "--ui", "--part"]);
  });

  it("counts for a package a workspace links from outside node_modules, and what it imports", async () => {
    expect(await keptWith("/app/main.js", 'import "linked/linked.css";')).toEqual(["--linked", "--more"]);
  });

  it.each([
    ["a package not installed", 'import "missing/css"; import "missing/missing.css";'],
    ["a package's script", 'import "plain";'],
    ["a URL", '<link href="https://example.com/swiper/swiper.css">'],
    ["a name in plain text", "Install swiper/css first."],
  ])("ignores %s", async (_, text) => {
    expect(await keptWith("/app/main.js", text)).toEqual([]);
  });

  it("ignores an import a source replaces, and a file a source lists", async () => {
    const kit = (replaces: string): Source => ({
      name: "kit",
      delivery: { replaces: [replaces] },
      isClass: () => false,
      css: () => "",
    });
    const listed = new CssFile("swiper/css", {
      resolved: "/app/node_modules/swiper/swiper.css",
      readText: () => ".swiper{color:var(--swiper)}",
      paths: posix,
    });

    expect(await keptWith("/app/main.js", 'import "swiper/css";', { sources: [kit("swiper/css")] })).toEqual([]);
    expect(await keptWith("/app/main.js", 'import "swiper/swiper.css";', { sources: [kit("swiper/css")] })).toEqual([]);
    expect(await keptWith("/app/main.js", 'import "swiper/css";', { sources: [listed] })).toEqual([]);
  });

  it("reads a package's stylesheet again once it changed, as a workspace's does while a dev server runs", async () => {
    const disk = { ...DISK };
    const { app, engine } = engineOf({ disk });

    await engine.load();
    engine.use(
      engine.claims.usage(
        [["/app/a.js", await engine.claims.read("/app/a.js", 'import "linked/linked.css"')]],
        NOTHING,
      ),
    );

    const droppedNow = async () => (await engine.emit([{ source: app }])).report.unreferenced.map(({ name }) => name);

    expect(await droppedNow()).toContain("--ui");
    disk["/packages/linked/linked.css"] = ".linked{color:var(--ui)}";
    expect(await droppedNow()).not.toContain("--ui");
  });

  it("tells that a package's stylesheet changed, and that one deleted came back, but not that nothing did", async () => {
    const disk = { ...DISK };
    const { app, engine } = engineOf({ disk });

    await engine.load();
    engine.use(
      engine.claims.usage(
        [["/app/a.js", await engine.claims.read("/app/a.js", 'import "linked/linked.css"')]],
        NOTHING,
      ),
    );

    const versionNow = async () => {
      await engine.emit([{ source: app }]);

      return engine.packagedVersion;
    };
    const first = await versionNow();

    expect(await versionNow()).toBe(first);
    disk["/packages/linked/more.css"] = ".more{color:var(--ui)}";
    const changed = await versionNow();

    expect(changed).toBeGreaterThan(first);
    // A package built again deletes its files first; a copy written meanwhile dropped what they read.
    delete disk["/packages/linked/more.css"];
    await versionNow();
    disk["/packages/linked/more.css"] = ".more{color:var(--ui)}";
    expect(await versionNow()).toBeGreaterThan(changed);
  });

  it("reads a file's imports in linear time", async () => {
    const { engine } = engineOf();
    const text = `${'import "'.repeat(20_000)}${"import ".repeat(20_000)}${"@import url(".repeat(20_000)}${"import/*".repeat(20_000)}${"import/**/".repeat(20_000)}${" ".repeat(50_000)}`;
    const start = performance.now();

    engine.claims.mentions("/app/other.scss", text);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

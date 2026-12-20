import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import postcss from "postcss";
import { build as viteBuild } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { build as browserBuild, css as browserCss } from "./browser.ts";
import { run } from "./command.ts";
import { type DroppedSelector, type Report, reportOf } from "./core/report.ts";
import { build } from "./index.ts";
import { frisket as postcssFrisket } from "./postcss/plugin.ts";
import { inliner } from "./postcss/test-utils.ts";
import type { Config } from "./source.ts";
import { format, parse } from "./tree.ts";
import frisketVite from "./vite.ts";

/* Every route that trims runs the same fixture project, each in a copy of its
   own, and must write the same CSS and the same report, so the routes can move
   onto one engine without one of them changing unseen. */

/* A package's source that replaces its import, `fixture-kit`, as the other
   suites' fixture sources do: a rule per class it is handed, in a layer of its
   own, rules no class claims, and `compose` for `@compose`. A module outside
   every project, so the command's config can import it and no route reads it
   for classes. */
const KIT = String.raw`
const RULES = {
  "k-btn": "@layer kit{&{padding:1rem}&:hover{opacity:.9}}",
  "k-card": "@layer kit{&{border:1px solid}}",
  "k-unused": "@layer kit{&{color:red}}",
};
export function kit() {
  return {
    name: "fixture-kit",
    delivery: { replaces: ["fixture-kit"] },
    isClass: (word) => word in RULES,
    css: (found) =>
      ":root{--kit-gap:1rem;--kit-unused:0}" +
      Object.keys(RULES).filter((name) => found.has(name)).map((name) => RULES[name].replaceAll("&", "." + name)).join("") +
      "dialog{margin:0}button{cursor:pointer;gap:var(--kit-gap)}",
    compose: (name) => RULES[name],
  };
}
`;

// Named in `content`, so the command and `build()` read what the plugins' walk of the project reads.
const CONTENT = ["index.html", "src/main.js", "src/App.jsx", "src/Card.vue"];

const PROJECT: Readonly<Record<string, string>> = {
  "package.json": `{ "name": "fixture", "private": true, "type": "module" }\n`,
  "index.html": `<!doctype html>
<html>
  <head><script type="module" src="/src/main.js"></script></head>
  <body>
    <main class="layout md:grid w-1/2">
      <button class="btn-save btn-danger tag">Save</button>
      <article class="card prose"><p class="lead">Hi</p></article>
      <table><tr><td>1</td></tr></table>
    </main>
  </body>
</html>
`,
  "src/main.js": `import "./app.css";\n`,
  "src/App.jsx": `export function App({ open }) {
  return (
    <div className={open ? "drawer is-open" : "drawer"} style={{ "--tone": "red" }}>
      <span className="ic-star k-card" />
    </div>
  );
}
`,
  "src/Card.vue": `<template>
  <section class="panel" :class="{ 'card-raised': raised }"><slot /></section>
</template>
<script setup>
defineProps({ raised: Boolean });
</script>
`,
};

const dropped = (selector: string, missing: string[], source = "src/app.css"): DroppedSelector => ({
  source,
  selector,
  missing,
});

interface Fixture {
  readonly name: string;
  // The configuration's keys besides `sources`, `content`, and `report`, as JavaScript.
  readonly options: string;
  // `src/app.css`, listed first in `sources`, the kit after it.
  readonly stylesheet: string;
  // The report the command writes, which pins what the fixture exercises.
  readonly report: Report;
  // What a route writes today where it differs from the command and the docs say it should not.
  readonly drift?: Partial<Record<RouteName, Partial<Output>>>;
}

const FIXTURES: readonly Fixture[] = [
  {
    name: "a plain stylesheet with keep and @compose",
    options: `keep: [".pinned", "dialog", ".gap-{1,2}", ".prose *"]`,
    // The layer statement comes before the import, since Vite's inliner moves one after it above the inlined rules.
    stylesheet: String.raw`@layer base, components;
@import "fixture-kit";

.layout {
  display: block;
  & > .lead { margin: 0; }
  &:hover .ghost { color: red; }
}
.unused { color: gray; }
.md\:grid { display: grid; }
.w-1\/2 { width: 50%; }
.lg\:flex { display: flex; }
.card:not(.card-raised) { box-shadow: none; }
:is(.drawer, .missing) > .ic-star { color: gold; }
:is(.absent, .missing) .ic-star { color: silver; }
.panel:has(.lead) { padding: 1rem; }
.panel:has(.nope) { padding: 2rem; }
.lead:not(.lead) { color: red; }
table td { padding: 0; }
ul li { margin: 0; }
@media (width >= 48rem) {
  .md\:grid { gap: 1rem; }
  .gone { color: red; }
}
@supports (display: grid) {
  .layout { display: grid; }
  .gone { display: grid; }
}
@layer components {
  .is-open { display: block; }
  .hidden { display: none; }
}
@layer base {
  .gone { margin: 0; }
}
.pinned { color: teal; }
.gap-1 { gap: 1px; }
.gap-2 { gap: 2px; }
.gap-3 { gap: 3px; }
.prose p { margin: 1em; }
.prose .note { color: gray; }
.chip { border-radius: 9px; }
.chip:hover { opacity: .8; }
.tag { @compose chip; }
.btn-save { @compose k-btn; color: navy; }
.btn-danger { @compose btn-save; color: red; }
.btn-unused { @compose k-btn; }
`,
    report: reportOf(
      [
        dropped("&:hover .ghost", [".ghost"]),
        dropped(".unused", [".unused"]),
        dropped(String.raw`.lg\:flex`, [String.raw`.lg\:flex`]),
        dropped(":is(.absent, .missing) .ic-star", [".absent", ".missing"]),
        dropped(".panel:has(.nope)", [".nope"]),
        dropped(".lead:not(.lead)", []),
        dropped(".gone", [".gone"]),
        dropped(".gone", [".gone"]),
        dropped(".hidden", [".hidden"]),
        dropped(".gone", [".gone"]),
        dropped(".gap-3", [".gap-3"]),
        dropped(".chip", [".chip"]),
        dropped(".chip:hover", [".chip"]),
        dropped(".btn-unused", [".btn-unused"]),
        dropped(".btn-unused:hover", [".btn-unused"]),
        dropped("ul li", ["ul", "li"]),
      ],
      [],
    ),
    drift: {
      /* DRIFT: with the layer statement before the import, the inliner writes
         src/app.css in two runs around the kit; the plugin keeps the statement
         and removes the other run, so none of the stylesheet's rules ship and
         the report is empty, where design.md ("an import inliner after the
         plugin") writes each listed input once, trimmed, at its first run. */
      "frisket/postcss after an import inliner": {
        css: `@layer base, components;
:root{--kit-gap:1rem;--kit-unused:0}
@layer kit{.k-card{border:1px solid}}
dialog{margin:0}
button{cursor:pointer;gap:var(--kit-gap)}`,
        report: reportOf([], []),
      },
    },
  },
  {
    name: "dropUnreferenced",
    options: `dropUnreferenced: true, keep: ["--pinned"]`,
    stylesheet: String.raw`@import "fixture-kit";

:root { --brand: navy; --unused: red; --accent: teal; --tone: blue; --pinned: 0; }
@property --angle { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
@property --spare { syntax: "<length>"; inherits: false; initial-value: 0px; }
@keyframes spin { to { rotate: 1turn; } }
@keyframes fade { to { opacity: 0; } }
@font-face { font-family: "Brand Sans"; src: local("Arial"); }
@font-face { font-family: "Ghost Font"; src: local("Arial"); }
.layout { color: var(--brand); animation: spin 1s; font-family: "Brand Sans", sans-serif; }
.lead { transform: rotate(var(--angle)); }
.unused { color: var(--accent); animation: fade 1s; font-family: "Ghost Font"; }
`,
    report: reportOf(
      [dropped(".unused", [".unused"]), dropped("dialog", ["dialog"], "fixture-kit")],
      [
        { kind: "property", name: "--unused" },
        { kind: "property", name: "--accent" },
        { kind: "property", name: "--spare" },
        { kind: "property", name: "--kit-unused" },
        { kind: "keyframes", name: "fade" },
        { kind: "font-face", name: "Ghost Font" },
      ],
    ),
    drift: {
      /* DRIFT: the plugin reports the kit, which src/app.css imports, before
         the stylesheet, where every other route reports in the order of
         `sources`, the order their CSS is written (docs/configuration.md#sources). */
      "frisket/postcss after an import inliner": {
        report: reportOf(
          [dropped("dialog", ["dialog"], "fixture-kit"), dropped(".unused", [".unused"])],
          [
            { kind: "property", name: "--kit-unused" },
            { kind: "property", name: "--unused" },
            { kind: "property", name: "--accent" },
            { kind: "property", name: "--spare" },
            { kind: "keyframes", name: "fade" },
            { kind: "font-face", name: "Ghost Font" },
          ],
        ),
      },
    },
  },
];

interface Output {
  readonly css: string;
  readonly report: Report;
}

const OUTPUT = "out/app.css";
const REPORT = "report.json";

const readReport = async (project: string) => JSON.parse(await readFile(path.join(project, REPORT), "utf8")) as Report;

/* Each route as a project runs it, from the project's folder. The command
   writes readable CSS, since its minifying is its own; the others never minify,
   and Vite is told not to. */
const ROUTES = {
  async command(project: string, configFile: string): Promise<Output> {
    const stderr: string[] = [];
    const code = await run(["build", "--config", configFile, "--no-minify", "-o", OUTPUT], {
      cwd: project,
      nodeVersion: process.versions.node,
      stdout: () => {},
      stderr: (line) => stderr.push(line),
    });

    if (code !== 0) {
      throw new Error(stderr.join("\n"));
    }

    return { css: await readFile(path.join(project, OUTPUT), "utf8"), report: await readReport(project) };
  },
  "build()": (project: string, _: string, config: Config): Promise<Output> =>
    build(config, { cwd: project, output: OUTPUT, minify: false }),
  async "frisket/browser"(project: string, _: string, config: Config): Promise<Output> {
    const text = (file: string) => readFile(path.join(project, file), "utf8");
    const { content = [], sources = [], ...rest } = config;
    const files = await Promise.all(content.map(async (file) => ({ path: file, text: await text(file) })));
    const given = await Promise.all(
      sources.map(async (source) =>
        typeof source === "string" ? browserCss(source, { text: await text(source) }) : source,
      ),
    );

    return browserBuild({ ...rest, sources: given }, { files, output: OUTPUT });
  },
  async "frisket/vite"(project: string, _: string, config: Config): Promise<Output> {
    await viteBuild({
      root: project,
      configFile: false,
      logLevel: "silent",
      plugins: [frisketVite(config)],
      build: { minify: false, cssMinify: false },
    });

    const folder = path.join(project, "dist");
    const files = (await readdir(folder, { recursive: true })).filter((name) => name.endsWith(".css")).toSorted();
    const css = await Promise.all(files.map((name) => readFile(path.join(folder, name), "utf8")));

    return { css: css.join(""), report: await readReport(project) };
  },
  async "frisket/postcss"(project: string, _: string, config: Config): Promise<Output> {
    const from = path.join(project, "src", "app.css");
    const { css } = await postcss([postcssFrisket(config)]).process(await readFile(from, "utf8"), { from });

    return { css, report: await readReport(project) };
  },
  /* The stylesheet two imports down, which only an inliner after the plugin
     writes in, so the plugin finds its rules and the kit's at the end. */
  async "frisket/postcss after an import inliner"(project: string, _: string, config: Config): Promise<Output> {
    const from = path.join(project, "src", "main.css");

    await writeProject(project, {
      "src/main.css": `@import "./parts.css";\n`,
      "src/parts.css": `@import "./app.css";\n`,
      "node_modules/fixture-kit/index.css": ".k-btn{padding:1rem}.k-card{border:1px solid}.k-unused{color:red}",
    });

    const { css } = await postcss([postcssFrisket(config), inliner()]).process(await readFile(from, "utf8"), {
      from,
    });

    return { css, report: await readReport(project) };
  },
};

type RouteName = keyof typeof ROUTES;

const OTHER_ROUTES = (Object.keys(ROUTES) as RouteName[]).filter((route) => route !== "command");

/* The command, `build()`, and `frisket/browser` start with the head that marks a
   file a build wrote; a plugin hands its CSS to a bundler and writes none. Laid
   out one declaration to a line, so whitespace does not count, but a rule kept,
   dropped, or moved does. */
const normalized = (css: string): string => format(parse(css.replace(/^\/\*! frisket \*\/\n/, "")));

/* DRIFT: the Vite plugin lists a selector once per source however many rules
   dropped it (`#writeReport` in src/vite/builder.ts, meant for a source
   delivering several entries), where every other route lists each rule; the
   report is one format for every route (docs/configuration.md#report, `Report`
   in src/core/report.ts). */
function oncePerSource(report: Report): Report {
  const seen = new Set<string>();
  const selectors = report.selectors.filter(({ source, selector, missing }) => {
    const key = JSON.stringify([source, selector, missing]);
    const isNew = !seen.has(key);

    seen.add(key);

    return isNew;
  });

  return reportOf(selectors, report.unreferenced);
}

const REPORT_DRIFT: Partial<Record<RouteName, (report: Report) => Report>> = { "frisket/vite": oncePerSource };

let root: string;

beforeAll(async () => {
  // As the system resolves it, so a Windows 8.3 short name in the temporary folder does not differ from what Vite reports.
  root = realpathSync.native(await mkdtemp(path.join(tmpdir(), "frisket-routes-")));
  await writeFile(path.join(root, "kit.mjs"), KIT);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

async function writeProject(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
  await Promise.all(
    Object.entries(files).map(async ([name, text]) => {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), text);
    }),
  );
}

describe.each(FIXTURES.map((fixture, index) => ({ ...fixture, index })))("$name", (fixture) => {
  const outputs = new Map<RouteName, Output | Error>();
  const outputOf = (route: RouteName): Output => {
    const output = outputs.get(route);

    if (output === undefined || output instanceof Error) {
      throw output ?? new Error(`${route} did not run.`);
    }

    return output;
  };

  // Every route once, in turn, since each runs from its project's folder: a `css(file)` source and the plugins read the working directory.
  beforeAll(async () => {
    const folder = path.join(root, String(fixture.index));
    const configFile = path.join(folder, "frisket.config.mjs");

    await mkdir(folder, { recursive: true });
    await writeFile(
      configFile,
      `import { kit } from "../kit.mjs";\nexport default { sources: ["src/app.css", kit()], content: ${JSON.stringify(CONTENT)}, report: ${JSON.stringify(REPORT)}, ${fixture.options} };\n`,
    );

    const { default: config } = (await import(pathToFileURL(configFile).href)) as { default: Config };
    const cwd = process.cwd();

    for (const route of Object.keys(ROUTES) as RouteName[]) {
      const project = path.join(folder, route.replaceAll(/\W/g, "_"));

      // oxlint-disable-next-line no-await-in-loop -- one route at a time, as above
      await writeProject(project, { ...PROJECT, "src/app.css": fixture.stylesheet });
      process.chdir(project);
      try {
        // oxlint-disable-next-line no-await-in-loop -- as above
        outputs.set(route, await ROUTES[route](project, configFile, config));
      } catch (error) {
        outputs.set(route, error as Error);
      } finally {
        process.chdir(cwd);
      }
    }
  }, 60_000);

  it("the command writes the report the fixture expects", () => {
    expect(outputOf("command").report).toEqual(fixture.report);
  });

  it.each(OTHER_ROUTES)("%s writes the command's CSS", (route) => {
    expect(normalized(outputOf(route).css)).toBe(normalized(fixture.drift?.[route]?.css ?? outputOf("command").css));
  });

  it.each(OTHER_ROUTES)("%s writes the command's report", (route) => {
    const expected = outputOf("command").report;

    expect(outputOf(route).report).toEqual(
      fixture.drift?.[route]?.report ?? REPORT_DRIFT[route]?.(expected) ?? expected,
    );
  });
});

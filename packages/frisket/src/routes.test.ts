import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import postcss from "postcss";
import { build as viteBuild, createLogger } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { build as browserBuild, css as browserCss } from "./browser.ts";
import { run } from "./command.ts";
import { type DroppedSelector, type KeptSelector, type Report, reportOf } from "./core/report.ts";
import { build } from "./index.ts";
import { frisket as postcssFrisket } from "./postcss/plugin.ts";
import { inliner } from "./postcss/test-utils.ts";
import { keptLine } from "./savings.ts";
import type { Config } from "./source.ts";
import { format, parse } from "./trim.ts";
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

const SPACE = { 2: ".5rem", 4: "1rem" };
/* A preset of the kind 0.8 writes: rules under variants, stacked or not, with
   arbitrary values and a theme, and a stylesheet it ships, trimmed to the
   classes found. No delivery, so its CSS goes with the first stylesheet. */
export function ui() {
  return {
    name: "fixture-ui",
    layers: ["theme", "components", "utilities"],
    variants: { md: "@media (width>=48rem){$s{$b}}", hover: "$s:hover{$b}", dark: ".dark $s{$b}" },
    theme: { "--ui-brand": "#0af", "--ui-gap": "1rem", "--ui-unused": "0" },
    classes: ["ui-card", "ui-unused", "ui-row"],
    rules: [
      { name: "flex", css: "display:flex", layer: "utilities" },
      { name: "text-brand", css: "color:var(--ui-brand)", layer: "utilities" },
      {
        root: "p",
        arbitrary: true,
        layer: "utilities",
        write: (value) => {
          const size = value?.kind === "arbitrary" ? value.text : SPACE[value?.text ?? ""];
          return size && "padding:" + size;
        },
      },
      { root: "gap", layer: "utilities", write: (value) => (value?.text === "ui" ? "gap:var(--ui-gap)" : undefined) },
    ],
    stylesheets: () => [
      {
        css: "@layer components{.ui-card{border:1px solid}.ui-unused{color:red}menu{margin:0}}@layer utilities{.ui-row{display:flex}}",
        keys: { utilities: [0] },
      },
    ],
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

const kept = (selector: string, names: [string, string][], source = "src/app.css"): KeptSelector => ({
  source,
  selector,
  keptBy: null,
  names: names.map(([name, reason]) => ({ name, reason })),
});

interface Fixture {
  readonly name: string;
  // The configuration's keys besides `presets`, `stylesheets`, `content`, and `report`, as JavaScript.
  readonly options: string;
  // `presets`, as JavaScript calling the kit module's exports; `kit()` when left out.
  readonly presets?: string;
  // `stylesheets`, `src/app.css` first; `src/app.css` alone when left out.
  readonly stylesheets?: readonly string[];
  // `src/app.css`, listed in `stylesheets`, which come after the presets.
  readonly stylesheet: string;
  // The report the command writes, which pins what the fixture exercises, but for what it kept.
  readonly report: Report;
  // Selectors the command's report lists as kept, each with what kept it, among the others.
  readonly kept?: readonly KeptSelector[];
  // Files the project holds besides `PROJECT`'s, each but a stylesheet read as `content` names it.
  readonly files?: Readonly<Record<string, string>>;
  // The notices every route gives, each once, besides any other.
  readonly notices?: readonly string[];
  // What no route writes, as the command lays it out, as an empty layer.
  readonly absent?: readonly string[];
  // What a route writes unlike the command, a known defect or limit each check of which is expected to fail until it is fixed.
  readonly diverges?: Readonly<Partial<Record<RouteName, readonly Check[]>>>;
}

type Check = "css" | "report" | "notices" | "kept";

const FIXTURES: readonly Fixture[] = [
  {
    name: "a plain stylesheet with keep and @compose",
    // dropUnreferenced is off: the fixture after it exercises it.
    options: `dropUnreferenced: false, keep: [".pinned", "dialog", ".gap-{1,2}", ".prose *"]`,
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
        dropped(":is(.layout):hover .ghost", [".ghost"]),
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
    kept: [
      kept(".layout", [[".layout", "from index.html"]]),
      kept("& > .lead", [
        [".layout", "from index.html"],
        [".lead", "from index.html"],
      ]),
      kept(":is(.drawer, .missing) > .ic-star", [
        [".drawer", "from src/App.jsx"],
        [".ic-star", "from src/App.jsx"],
      ]),
      kept("table td", [
        ["table", "from index.html"],
        ["td", "from index.html"],
      ]),
      kept(".pinned", [[".pinned", 'from keep ".pinned"']]),
      kept(".prose .note", [
        [".prose", "from index.html"],
        [".note", 'from keep ".prose *"'],
      ]),
      kept(".k-card", [[".k-card", "from src/App.jsx"]], "fixture-kit"),
      kept("dialog", [["dialog", 'from keep "dialog"']], "fixture-kit"),
    ],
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
  {
    name: "a project whose files render components",
    options: "dropUnreferenced: false",
    files: {
      "src/Nav.jsx": `export function Nav() {
  return (
    <nav className="card">
      <Link href="/">Home</Link>
      <ChevronDown />
    </nav>
  );
}
`,
    },
    stylesheet: `@import "fixture-kit";

a { color: inherit; }
svg { display: block; }
.card a { text-decoration: none; }
.nope a { color: red; }
[data-theme=dark] .card { color: white; }
#missing a { color: blue; }
`,
    report: reportOf(
      [
        dropped("dialog", ["dialog"], "fixture-kit"),
        dropped(".nope a", [".nope"]),
        dropped("#missing a", ["#missing"]),
      ],
      [],
    ),
    notices: [
      'fixture-kit lost 1 rule that needs elements or attributes no file shows, as dialog, though the project renders components whose markup frisket does not read, as <ChevronDown>, <Link>. If they render it, add it to keep, as "dialog".',
    ],
  },
  {
    name: "a preset's rules under stacked variants and arbitrary values, with no delivery",
    options: "dropUnreferenced: false",
    presets: "ui()",
    files: {
      "src/Ui.jsx": `export function Ui() {
  return (
    <Menu>
      <div className="flex md:hover:flex hover:md:p-2 p-[3px] md:p-[1.5rem] md:p-4 dark:text-brand ui-card cta md:hover:cta" />
    </Menu>
  );
}
`,
    },
    /* A preset class reading a theme value, composed under a variant and not; the second rule
       composes for no page, and a page names the first under two variants. */
    stylesheet: `.cta { @compose md:text-brand gap-ui; }
.cta-ghost { @compose text-brand; }
.cta:hover { opacity: .9; }
`,
    report: reportOf([dropped("menu", ["menu"], "fixture-ui"), dropped(".cta-ghost", [".cta-ghost"])], []),
    notices: [
      'fixture-ui lost 1 rule that needs elements or attributes no file shows, as menu, though the project renders components whose markup frisket does not read, as <Menu>. If they render it, add it to keep, as "menu".',
    ],
    // A composed class under a variant no page names leaves no layer it was written in behind.
    absent: ["@layer utilities {\n}"],
  },
  {
    name: "a preset without a delivery beside an import of another preset",
    options: "dropUnreferenced: false",
    presets: "kit(), ui()",
    files: { "src/Ui.jsx": `export const Ui = () => <div className="flex cta" />;\n` },
    stylesheet: `@import "fixture-kit";

.cta { @compose text-brand; }
`,
    report: reportOf([dropped("dialog", ["dialog"], "fixture-kit"), dropped("menu", ["menu"], "fixture-ui")], []),
    /* Every route writes the preset without a delivery at the top of the stylesheet, after its
       statements, the kit's import among them, so the kit's layer comes first, on Vite too,
       whose inliner moves an `@layer` statement among the imports above the inlined kit. */
  },
  {
    name: "nested rules under conditions, and an import of a listed stylesheet with layer() and media",
    options: "dropUnreferenced: false",
    stylesheets: ["src/app.css", "src/base.css"],
    files: {
      "src/base.css": `.layout { margin: 0; }
.unused-base { margin: 1px; }
.card {
  & .lead { color: gray; }
  & .ghost { color: red; }
}
`,
    },
    stylesheet: `@layer base, components;
@import "fixture-kit";
@import "./base.css" layer(base) (width >= 40rem);

.panel {
  padding: 1rem;
  & .lead { margin: 0; }
  & .gone { margin: 1px; }
  @media (width >= 48rem) {
    &.card-raised { padding: 2rem; }
    &.nope { padding: 3rem; }
  }
  @supports (display: grid) {
    .drawer & { display: grid; }
    .absent & { display: grid; }
  }
  @layer components {
    &:has(.lead) { color: navy; }
    &:has(.missing) { color: red; }
  }
}
@layer components {
  @media (width >= 48rem) {
    @supports (gap: 1rem) {
      .layout { gap: 1rem; }
      .gone { gap: 0; }
    }
  }
}
@container (width > 10rem) {
  .tag { font-size: 1rem; }
  .gone { font-size: 2rem; }
}
@media print {
  .gone { display: none; }
}
`,
    report: reportOf(
      [
        dropped("dialog", ["dialog"], "fixture-kit"),
        dropped(":is(.panel) .gone", [".gone"]),
        dropped(":is(.panel).nope", [".nope"]),
        dropped(".absent :is(.panel)", [".absent"]),
        dropped(":is(.panel):has(.missing)", [".missing"]),
        dropped(".gone", [".gone"]),
        dropped(".gone", [".gone"]),
        dropped(".gone", [".gone"]),
        dropped(".unused-base", [".unused-base"], "src/base.css"),
        dropped(":is(.card) .ghost", [".ghost"], "src/base.css"),
      ],
      [],
    ),
  },
  {
    name: "dropUnreferenced through chains of references",
    options: "dropUnreferenced: true",
    stylesheet: `@import "fixture-kit";

:root {
  --space: 4px;
  --gap: calc(var(--space) * 2);
  --orphan-base: 1px;
  --orphan: calc(var(--orphan-base) * 2);
  --spin-time: 1s;
  --fade-time: 2s;
  --brand-font: "Brand Sans";
}
@media (width >= 48rem) {
  :root { --space: 8px; --orphan-base: 2px; }
}
@keyframes spin { from { rotate: 0deg; } to { rotate: var(--turn); } }
@keyframes fade { to { opacity: var(--fade-to); } }
:root { --turn: 1turn; --fade-to: 0; }
@font-face { font-family: "Brand Sans"; src: local("Arial"); }
@font-face { font-family: "Ghost Font"; src: local("Arial"); }
.layout { gap: var(--gap); animation: spin var(--spin-time); }
.lead { font-family: var(--brand-font), sans-serif; }
.unused { padding: var(--orphan); animation: fade var(--fade-time); font-family: "Ghost Font"; }
`,
    report: reportOf(
      [dropped("dialog", ["dialog"], "fixture-kit"), dropped(".unused", [".unused"])],
      [
        { kind: "property", name: "--kit-unused" },
        { kind: "property", name: "--orphan-base" },
        { kind: "property", name: "--orphan" },
        { kind: "property", name: "--fade-time" },
        { kind: "property", name: "--fade-to" },
        { kind: "keyframes", name: "fade" },
        { kind: "font-face", name: "Ghost Font" },
      ],
    ),
  },
  {
    name: "dropUnreferenced beside a package whose stylesheet a component imports",
    options: "dropUnreferenced: true",
    // A component no page's script reaches, so every route writes the project's stylesheet alone.
    files: {
      "src/Widget.jsx": `import "fixture-widget/css";
import "not-installed/css";
export const Widget = () => <div className="widget" />;
`,
      "node_modules/fixture-widget/package.json": `{ "name": "fixture-widget", "exports": { "./css": "./dist/widget.css" } }`,
      "node_modules/fixture-widget/dist/widget.css": `@import "./parts.css";
.widget { color: var(--widget-color); animation: widget-in 1s; }
`,
      "node_modules/fixture-widget/dist/parts.css": `@import url(more.css);
.widget-part { gap: var(--widget-gap); }
`,
      "node_modules/fixture-widget/dist/more.css": ".widget-more { margin: var(--widget-margin); }",
      // What the kit's import names, which its source replaces, so what it reads is not on the page.
      "node_modules/fixture-kit/index.css": ".kit { margin: var(--kit-unused); padding: var(--unused); }",
    },
    stylesheet: `@import "fixture-kit";

:root { --widget-color: purple; --widget-gap: 1px; --widget-margin: 2px; --unused: 0; }
@keyframes widget-in { to { opacity: 1; } }
@keyframes fade { to { opacity: 0; } }
`,
    report: reportOf(
      [dropped("dialog", ["dialog"], "fixture-kit")],
      [
        { kind: "property", name: "--kit-unused" },
        { kind: "property", name: "--unused" },
        { kind: "keyframes", name: "fade" },
      ],
    ),
    // The browser build reads only the files it is given, so it finds no package.
    diverges: { "frisket/browser": ["css", "report", "kept"] },
  },
  {
    name: "escaped class names",
    options: `dropUnreferenced: false, keep: [".w-\\\\[2rem\\\\]"]`,
    files: {
      "src/Escaped.jsx": `export const Escaped = () => (
  <p className="2xl:p-4 [mask-type:luminance] text-[#0af] w-[calc(100%-1rem)] a.b café group-[.is-open]:block !mt-0 10%">x</p>
);
`,
    },
    stylesheet: String.raw`@import "fixture-kit";

.\32 xl\:p-4 { padding: 1rem; }
.\33 xl\:p-4 { padding: 2rem; }
.\[mask-type\:luminance\] { mask-type: luminance; }
.text-\[\#0af\] { color: #0af; }
.text-\[\#f00\] { color: #f00; }
.w-\[calc\(100\%-1rem\)\] { width: calc(100% - 1rem); }
.a\.b { color: teal; }
.caf\e9 { color: brown; }
.caf\e9-2 { color: tan; }
.group-\[\.is-open\]\:block { display: block; }
.\!mt-0 { margin-top: 0 !important; }
.\31 0\% { width: 10%; }
.\32 0\% { width: 20%; }
.w-\[2rem\] { width: 2rem; }
.tag { @compose a\.b; }
`,
    report: reportOf(
      [
        dropped("dialog", ["dialog"], "fixture-kit"),
        dropped(String.raw`.\33 xl\:p-4`, [String.raw`.\33 xl\:p-4`]),
        dropped(String.raw`.text-\[\#f00\]`, [String.raw`.text-\[\#f00\]`]),
        dropped(String.raw`.caf\e9-2`, [".café-2"]),
        dropped(String.raw`.\32 0\%`, [String.raw`.\32 0\%`]),
      ],
      [],
    ),
  },
];

interface Output {
  readonly css: string;
  readonly report: Report;
  // The notices the route gives, without its label.
  readonly notices: readonly string[];
  // The line saying how much of `src/app.css` the trim kept, on a route that prints one.
  readonly kept?: string;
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
    const stdout: string[] = [];

    // A config file's relative paths start at its folder, so the project's own takes the shared one.
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      `export { default } from ${JSON.stringify(pathToFileURL(configFile).href)};\n`,
    );

    const code = await run(["build", "--config", "frisket.config.mjs", "--no-minify", "-o", OUTPUT], {
      cwd: project,
      nodeVersion: process.versions.node,
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
    });

    if (code !== 0) {
      throw new Error(stderr.join("\n"));
    }

    return {
      css: await readFile(path.join(project, OUTPUT), "utf8"),
      report: await readReport(project),
      notices: stderr.map((line) => line.replace(/^frisket: /, "")),
      kept: stdout.find((line) => line.startsWith("src/app.css: kept ")),
    };
  },
  "build()": (project: string, _: string, config: Config): Promise<Output> =>
    build(config, { cwd: project, output: OUTPUT, minify: false }),
  async "frisket/browser"(project: string, _: string, config: Config): Promise<Output> {
    const text = (file: string) => readFile(path.join(project, file), "utf8");
    const { content = [], stylesheets = [], ...rest } = config;
    const files = await Promise.all(content.map(async (file) => ({ path: file, text: await text(file) })));
    const given = await Promise.all(
      stylesheets.map(async (source) =>
        typeof source === "string" ? browserCss(source, { text: await text(source) }) : source,
      ),
    );

    // No route's config bundles or maps, which the browser refuses.
    const { css, report, sizes, notices } = await browserBuild(
      { ...rest, bundle: undefined, sourceMap: undefined, stylesheets: given },
      { files, output: OUTPUT },
    );
    const app = sizes.find(({ source }) => source === "src/app.css");

    return {
      css,
      report,
      notices,
      kept: app && keptLine({ ...app, file: path.join(project, app.source) }, project),
    };
  },
  async "frisket/vite"(project: string, _: string, config: Config): Promise<Output> {
    const logged: string[] = [];
    const warned: string[] = [];
    const logger = createLogger("silent");

    await viteBuild({
      root: project,
      configFile: false,
      customLogger: {
        ...logger,
        info: (line) => {
          logged.push(line);
        },
        warn: (line) => {
          warned.push(line.replace(/^frisket\/vite: /, ""));
        },
      },
      plugins: [frisketVite(config)],
      build: { minify: false, cssMinify: false },
    });

    const folder = path.join(project, "dist");
    const files = (await readdir(folder, { recursive: true })).filter((name) => name.endsWith(".css")).toSorted();
    const css = await Promise.all(files.map((name) => readFile(path.join(folder, name), "utf8")));

    return {
      css: css.join(""),
      report: await readReport(project),
      notices: warned,
      kept: logged.find((line) => line.startsWith("frisket/vite: src/app.css: kept "))?.slice("frisket/vite: ".length),
    };
  },
  async "frisket/postcss"(project: string, _: string, config: Config): Promise<Output> {
    const from = path.join(project, "src", "app.css");
    const { css, messages } = await postcss([postcssFrisket(config)]).process(await readFile(from, "utf8"), { from });

    return { css, report: await readReport(project), notices: warningsOf(messages) };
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

    const { css, messages } = await postcss([postcssFrisket(config), inliner()]).process(await readFile(from, "utf8"), {
      from,
    });

    return { css, report: await readReport(project), notices: warningsOf(messages) };
  },
};

// The text of each warning PostCSS gives.
function warningsOf(messages: readonly { type: string; text?: string }[]): string[] {
  return messages.flatMap((message) =>
    message.type === "warning" && message.text !== undefined ? [message.text] : [],
  );
}

type RouteName = keyof typeof ROUTES;

const OTHER_ROUTES = (Object.keys(ROUTES) as RouteName[]).filter((route) => route !== "command");

// The other routes that say how much of a stylesheet the trim kept, in a line or in sizes the line is written from. PostCSS says nothing, and `build()` returns no sizes.
const MEASURING_ROUTES: readonly RouteName[] = ["frisket/browser", "frisket/vite"];

/* The command, `build()`, and `frisket/browser` start with the head that marks a
   file a build wrote; a plugin hands its CSS to a bundler and writes none. Laid
   out one declaration to a line, so whitespace does not count, but a rule kept,
   dropped, or moved does. */
const normalized = (css: string): string => format(parse(css.replace(/^\/\*! frisket \*\/\n/, "")));

// The files the command and `build()` read: `CONTENT`, and each file of the fixture's own but its stylesheets and packages.
const contentOf = (fixture: Fixture): string[] => [
  ...CONTENT,
  ...Object.keys(fixture.files ?? {}).filter((file) => !file.endsWith(".css") && !file.startsWith("node_modules/")),
];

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
      `import { kit, ui } from "../kit.mjs";\nexport default { presets: [${fixture.presets ?? "kit()"}], stylesheets: ${JSON.stringify(fixture.stylesheets ?? ["src/app.css"])}, content: ${JSON.stringify(contentOf(fixture))}, report: ${JSON.stringify(REPORT)}, ${fixture.options} };\n`,
    );

    const { default: config } = (await import(pathToFileURL(configFile).href)) as { default: Config };
    const cwd = process.cwd();

    for (const route of Object.keys(ROUTES) as RouteName[]) {
      const project = path.join(folder, route.replaceAll(/\W/g, "_"));

      // oxlint-disable-next-line no-await-in-loop -- one route at a time, as above
      await writeProject(project, { ...PROJECT, ...fixture.files, "src/app.css": fixture.stylesheet });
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
    const { kept: listed, ...report } = outputOf("command").report;

    expect({ ...report, kept: [] }).toEqual(fixture.report);
    expect(listed.length).toBeGreaterThan(0);
    for (const each of fixture.kept ?? []) {
      expect(listed).toContainEqual(each);
    }
  });

  // A check the fixture records as diverging is expected to fail, so fixing the defect fails it until the record goes.
  const fails = (route: RouteName, check: Check) => ({ fails: fixture.diverges?.[route]?.includes(check) === true });

  for (const route of OTHER_ROUTES) {
    it(`${route} writes the command's CSS`, fails(route, "css"), () => {
      expect(normalized(outputOf(route).css)).toBe(normalized(outputOf("command").css));
    });

    it(`${route} writes the command's report`, fails(route, "report"), () => {
      expect(outputOf(route).report).toEqual(outputOf("command").report);
    });
  }

  for (const route of Object.keys(ROUTES) as RouteName[]) {
    it(`${route} writes nothing the fixture says is absent`, () => {
      for (const absent of fixture.absent ?? []) {
        expect(normalized(outputOf(route).css)).not.toContain(absent);
      }
    });

    it(`${route} gives each notice the fixture expects, once`, fails(route, "notices"), () => {
      const { notices } = outputOf(route);

      for (const notice of fixture.notices ?? []) {
        expect(notices.filter((each) => each === notice)).toEqual([notice]);
      }
    });
  }

  // Measured alike, though the command lays its output out again and Vite rewrites its paths for its cache folder.
  for (const route of MEASURING_ROUTES) {
    it(`${route} says it kept what the command says`, fails(route, "kept"), () => {
      expect(outputOf("command").kept).toMatch(/^src\/app\.css: kept \d+ of \d+ bytes, \d+% trimmed$/);
      expect(outputOf(route).kept).toBe(outputOf("command").kept);
    });
  }
});

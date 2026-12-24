import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { readText } from "@codenhub/file-scanner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { build as buildCss } from "./build.ts";
import { run } from "./command.ts";
import type * as MinifyModule from "./minify.ts";
import { minify, NOT_MINIFIED } from "./minify.ts";
import { css as cssFile, defineConfig } from "./source.ts";
import type * as WatchModule from "./watch.ts";
import { type Watch, watch } from "./watch.ts";

/* The tests read what was trimmed, so the stylesheet is left as the sources
   wrote it unless a test asks Lightning CSS for it. */
vi.mock(import("./minify.ts"), async (actual) => ({
  ...(await actual()),
  minify: vi.fn(async (css: string) => ({ css, notice: undefined })),
}));

// Read as before, and counted, so a test can tell how often the project was read.
vi.mock(import("@codenhub/file-scanner"), async (actual) => {
  const scanner = await actual();

  return { ...scanner, readText: vi.fn(scanner.readText) };
});

// Watched as before, so a test can stand in for a folder that cannot be watched.
vi.mock(import("./watch.ts"), async (actual) => {
  const watching = await actual();

  return { ...watching, watch: vi.fn(watching.watch) };
});

const { watch: actualWatch } = await vi.importActual<typeof WatchModule>("./watch.ts");

// How many times the command read each file named `name`, by `content` or by the walk.
const readsOf = (name: string) =>
  vi.mocked(readText).mock.calls.filter(([file]) => path.basename(file) === name).length;

const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
  engines: { node: string };
};

/* Two fixture sources, as a package's would be: each claims a fixed list of
   classes and writes, into its own layer, one rule per class it is handed, so
   the output shows which words each source got. `log` records each call. */
const FIXTURES = String.raw`
export const log = [];
export function fixture(name, classes, layer, extra = {}) {
  return {
    name,
    delivery: { replaces: [name] },
    isClass: (word) => classes.includes(word),
    css(found, entry) {
      log.push({ name, found: [...found], entry });
      const rules = [...found].sort().map((c) => "." + c.replace(/[.:/]/g, "\\$&") + "{--" + name + ":1}");
      return "@layer " + layer + "{" + rules.join("") + "}";
    },
    ...extra,
  };
}
`;

/* The tests name the files to read with content, so the config reads nothing
   else: the project's other files, the fixtures among them, name classes too.
   The fixtures' rules declare custom properties no file reads, kept as written. */
const CONFIG = `
import { fixture } from "./fixtures.mjs";

export default {
  scan: false,
  dropUnreferenced: false,
  presets: [
    fixture("styles", ["btn", "primary", "data-table", "px-1"], "components"),
    fixture("icons", ["ic-heart", "px-1.5"], "utilities"),
  ],
};
`;

let root: string;
let project: string;
let stdout: string[];
let stderr: string[];
let nodeVersion: string;

/* Windows lets only an administrator or developer mode create a symbolic link. */
const canSymlink = await (async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "frisket-link-"));

  try {
    await symlink(path.join(folder, "target"), path.join(folder, "link"), "file");

    return true;
  } catch {
    return false;
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
})();

beforeEach(async () => {
  vi.mocked(minify).mockClear();
  vi.mocked(readText).mockClear();
  root = await mkdtemp(path.join(tmpdir(), "frisket-command-"));
  project = path.join(root, "project");
  await mkdir(path.join(project, "app", "views"), { recursive: true });
  await writeFile(path.join(project, "app", "views", "show.html"), '<button class="btn primary">Save</button>\n');
  await writeFile(path.join(project, "fixtures.mjs"), FIXTURES);
  await writeFile(path.join(project, "frisket.config.mjs"), CONFIG);
  stdout = [];
  stderr = [];
  nodeVersion = process.versions.node;
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

// A path as the command names it, with `/` on Windows too.
function slashed(file: string): string {
  return file.replaceAll("\\", "/");
}

function build(...argv: string[]): Promise<number> {
  return run(argv, {
    cwd: project,
    nodeVersion,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
}

function readOutput(name = "app.css"): Promise<string> {
  return readFile(path.join(project, name), "utf8");
}

/* Each config is imported once per process, as Node.js caches a module by its
   URL, so a test that needs another one writes it under a name of its own. */
async function writeConfig(name: string, presets: string, content?: string[]): Promise<string> {
  await writeFile(
    path.join(project, name),
    `import { fixture } from "./fixtures.mjs";\nexport default { dropUnreferenced: false, presets: [${presets}]${content === undefined ? "" : `, content: ${JSON.stringify(content)}`} };\n`,
  );

  return name;
}

describe("build", () => {
  it("writes the head, then each source's CSS in the order the config lists them, and no layer order of its own", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */\n@layer components{.btn{--styles:1}.primary{--styles:1}}@layer utilities{}`,
    );
  });

  // A path given with `\`, as Windows writes one, is named with `/` too.
  it("names every file with / in its lines, notices, and report, on every system", async () => {
    await mkdir(path.join(project, "styles", "parts"), { recursive: true });
    await writeFile(path.join(project, "styles", "parts", "app.css"), ".btn{color:red}.gone{color:blue}.open{");
    const sheet = path.join("styles", "parts", "app.css");
    const output = path.join(project, "dist", "app.css").replaceAll("\\", "/");
    const cwd = process.cwd();

    // From the project, as a shell runs the command, which names a stylesheet from the folder it runs in.
    process.chdir(project);
    try {
      expect(
        await build(
          "build",
          sheet,
          "--no-scan",
          "--content",
          "app/views/*.html",
          "-o",
          path.join("dist", "app.css"),
          "--report",
          path.join("dist", "report.json"),
        ),
      ).toBe(0);
    } finally {
      process.chdir(cwd);
    }

    expect(stderr).toEqual([
      "frisket: styles/parts/app.css:1: a block opened here is never closed; frisket closed it at the end of the file.",
    ]);
    expect(stdout).toEqual([
      expect.stringMatching(new RegExp(`^${output.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\d+ bytes$`)),
      `${output.replace(/app\.css$/, "report.json")}: Dropped 2 selectors.`,
      expect.stringMatching(/^styles\/parts\/app\.css: kept \d+ of \d+ bytes, \d+% trimmed$/),
    ]);
    expect(
      (JSON.parse(await readOutput(path.join("dist", "report.json"))) as { selectors: { source: string }[] }).selectors,
    ).toEqual([
      expect.objectContaining({ source: "styles/parts/app.css" }),
      expect.objectContaining({ source: "styles/parts/app.css" }),
    ]);
  });

  it("names a stylesheet it cannot read with /, in the system's reason too", async () => {
    const cwd = process.cwd();

    process.chdir(project);
    try {
      expect(await build("build", path.join("styles", "missing.css"), "-o", "app.css")).toBe(2);
    } finally {
      process.chdir(cwd);
    }

    expect(stderr).toEqual([expect.stringMatching(/^frisket: cannot read styles\/missing\.css: ENOENT\b/)]);
    expect(stderr[0]).not.toContain("\\");
  });

  it("drops the rules of an element, id, or attribute no file shows, and leaves classes to each source", async () => {
    await writeFile(
      path.join(project, "elements.config.mjs"),
      `export default { presets: [{ name: "elements", delivery: { replaces: ["elements"] }, isClass: () => false, css: () => "button{color:red}table{color:blue}#main,[data-x]{color:green}.card{color:navy}" }] };\n`,
    );

    expect(
      await build(
        "build",
        "--no-scan",
        "--config",
        "elements.config.mjs",
        "--content",
        "app/views/**/*.html",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    expect(await readOutput()).toBe(`/*! frisket */\nbutton{color:red}.card{color:navy}`);
  });

  it("reads a file whose ending languages names as that language", async () => {
    await writeFile(path.join(project, "app", "views", "show.tpl"), '<p class="btn">primary</p>\n');
    await writeFile(
      path.join(project, "languages.config.mjs"),
      `import { fixture } from "./fixtures.mjs";
export default { dropUnreferenced: false, presets: [fixture("styles", ["btn", "primary"], "components")], languages: { ".tpl": "HTML" } };
`,
    );

    expect(
      await build(
        "build",
        "--no-scan",
        "--config",
        "languages.config.mjs",
        "--content",
        "app/views/*.tpl",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    // Read as words, `primary` in the prose would keep its rule too.
    expect(await readOutput()).toBe(`/*! frisket */\n@layer components{.btn{--styles:1}}`);
  });

  it("keeps what keep names as though a file showed it, a class handed to the source that claims it", async () => {
    await writeFile(
      path.join(project, "keep.config.mjs"),
      `import { fixture } from "./fixtures.mjs";
export default {
  presets: [
    fixture("styles", ["btn", "prose", "md:flex"], "components", { css: (found) => [...found].sort().map((c) => "." + c + "{color:red}").join("") + "TABLE{color:blue}#app{color:green}[data-theme]{color:teal}#nav,[data-mode]{color:navy}" }),
  ],
  keep: ["table", " .prose ", ".md\\\\:flex", "#app", "[ Data-Theme ]"],
};
`,
    );

    expect(
      await build(
        "build",
        "--no-scan",
        "--config",
        "keep.config.mjs",
        "--content",
        "app/views/**/*.html",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */\n.btn{color:red}.md:flex{color:red}.prose{color:red}TABLE{color:blue}#app{color:green}[data-theme]{color:teal}`,
    );
  });

  it("offers each class expanded from braces to a package source", async () => {
    await writeFile(
      path.join(project, "braces.config.mjs"),
      'import { fixture } from "./fixtures.mjs";\n' +
        'export default { dropUnreferenced: false, presets: [fixture("kit", ["btn-primary", "btn-danger", "btn-other"], "components")], keep: [".btn-{primary,danger}"] };\n',
    );

    expect(
      await build(
        "build",
        "--no-scan",
        "--config",
        "braces.config.mjs",
        "--content",
        "app/views/**/*.html",
        "-o",
        "app.css",
      ),
    ).toBe(0);
    expect(await readOutput()).toBe("/*! frisket */\n@layer components{.btn-danger{--kit:1}.btn-primary{--kit:1}}");
  });

  it("keeps each stylesheet class braces give, and everything inside a name followed by *", async () => {
    await writeFile(
      path.join(project, "prose.css"),
      ".col-1{order:1}.col-2{order:2}.col-3{order:3}.col-4{order:4}" +
        ".prose{margin:0}.prose h1{color:red}.prose>ul .tag[data-x]{color:blue}.prose+.aside{color:gray}.panel h1{color:teal}\n",
    );
    await writeFile(
      path.join(project, "prose.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default {
  stylesheets: [css(${JSON.stringify(path.join(project, "prose.css"))})],
  keep: [".col-{1..3}", ".prose *"],
};
`,
    );

    expect(
      await build("build", "--config", "prose.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    expect(await readOutput()).toBe(
      "/*! frisket */\n.col-1{order:1}.col-2{order:2}.col-3{order:3}.prose{margin:0}.prose h1{color:red}.prose>ul .tag[data-x]{color:blue}\n",
    );
  });

  it("keeps each stylesheet class, element, id, and attribute a keep pattern matches, and no package class", async () => {
    await writeFile(
      path.join(project, "widgets.css"),
      ".modal-open{color:red}.modal-backdrop{color:blue}.btn{color:navy}.card{color:gray}[data-modal]{color:teal}#modal-root{margin:0}#nav{margin:1px}\n",
    );
    await writeFile(
      path.join(project, "pattern.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
import { fixture } from "./fixtures.mjs";
export default {
  presets: [
    fixture("kit", ["modal-kit"], "components"),
  ],
  stylesheets: [
    css(${JSON.stringify(path.join(project, "widgets.css"))}),
  ],
  keep: [/^modal-/g, /^data-modal$/],
};
`,
    );

    expect(
      await build(
        "build",
        "--no-scan",
        "--config",
        "pattern.config.mjs",
        "--content",
        "app/views/**/*.html",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */\n@layer components{}.modal-open{color:red}.modal-backdrop{color:blue}.btn{color:navy}[data-modal]{color:teal}#modal-root{margin:0}\n`,
    );
  });

  it("drops, with dropUnreferenced, the custom properties, keyframes, and fonts no file or kept rule reads, across sources", async () => {
    await writeFile(
      path.join(project, "tokens.css"),
      ":root{--brand:navy;--unused:red;--kept:teal;--mentioned:gray}@keyframes spin{to{rotate:1turn}}@keyframes fade{to{opacity:0}}@font-face{font-family:Inter;src:url(inter.woff2)}@font-face{font-family:Gone;src:url(gone.woff2)}\n",
    );
    await writeFile(path.join(project, "widgets.css"), ".btn{color:var(--brand);animation:spin 1s;font:1rem Inter}\n");
    await writeFile(path.join(project, "app", "views", "note.html"), '<p style="color: var(--mentioned)">Note</p>\n');
    await writeFile(
      path.join(project, "unused.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default {
  stylesheets: [css(${JSON.stringify(path.join(project, "tokens.css"))}), css(${JSON.stringify(path.join(project, "widgets.css"))})],
  keep: ["--kept"],
  dropUnreferenced: true,
};
`,
    );

    expect(
      await build("build", "--config", "unused.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    expect(await readOutput()).toBe(
      "/*! frisket */\n:root{--brand:navy;--kept:teal;--mentioned:gray}@keyframes spin{to{rotate:1turn}}@font-face{font-family:Inter;src:url(./inter.woff2)}\n.btn{color:var(--brand);animation:spin 1s;font:1rem Inter}\n",
    );
  });

  describe("dropUnreferenced by default", () => {
    // Writes tokens.css, a config trimming it with `options`, and a page using .btn; returns the output.
    const trimmed = async (options: string, files: Record<string, string> = {}) => {
      await writeFile(
        path.join(project, "tokens.css"),
        ":root{--brand:navy;--unused:red;--walked:teal;--styled:gray}.btn{color:var(--brand)}\n",
      );
      await writeFile(path.join(project, "app", "views", "page.html"), '<button class="btn">Save</button>\n');
      await Promise.all(
        Object.entries(files).map(async ([file, text]) => {
          await mkdir(path.dirname(path.join(project, file)), { recursive: true });
          await writeFile(path.join(project, file), text);
        }),
      );
      await writeFile(
        path.join(project, "default.config.mjs"),
        `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { stylesheets: [css(${JSON.stringify(path.join(project, "tokens.css"))})], ${options} };
`,
      );

      expect(
        await build("build", "--config", "default.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
      ).toBe(0);

      return readOutput();
    };

    it("drops a custom property nothing reads when the config leaves dropUnreferenced out", async () => {
      expect(await trimmed("")).toBe("/*! frisket */\n:root{--brand:navy}.btn{color:var(--brand)}\n");
    });

    it("keeps every custom property with dropUnreferenced: false", async () => {
      expect(await trimmed("dropUnreferenced: false")).toBe(
        "/*! frisket */\n:root{--brand:navy;--unused:red;--walked:teal;--styled:gray}.btn{color:var(--brand)}\n",
      );
    });

    it("keeps a custom property a project file mentions, though content does not name the file, a stylesheet included", async () => {
      const output = await trimmed("", {
        "scripts/theme.js": 'document.body.style.color = "var(--walked)";\n',
        "styles/other.css": ".card{color:var(--styled)}\n",
      });

      expect(output).toBe("/*! frisket */\n:root{--brand:navy;--walked:teal;--styled:gray}.btn{color:var(--brand)}\n");
    });
  });

  it.each([
    ["property", ["--unused", "@property --gone"]],
    ["keyframes", ["@keyframes fade"]],
    ["font-face", ["font-family:Gone"]],
  ])("drops, with dropUnreferenced: [%j], only what nothing reads of that kind", async (kind, gone) => {
    const everything = ["--unused", "@property --gone", "@keyframes fade", "font-family:Gone"];

    await writeFile(
      path.join(project, "tokens.css"),
      '.btn{color:var(--brand);animation:spin 1s;font:1rem Inter}:root{--brand:navy;--unused:red}@property --gone{syntax:"*";inherits:false}@keyframes spin{to{rotate:1turn}}@keyframes fade{to{opacity:0}}@font-face{font-family:Inter;font-display:swap}@font-face{font-family:Gone;font-display:swap}\n',
    );
    await writeFile(path.join(project, "app", "views", "page.html"), '<button class="btn">Save</button>\n');
    await writeFile(
      path.join(project, "kinds.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { stylesheets: [css(${JSON.stringify(path.join(project, "tokens.css"))})], dropUnreferenced: [${JSON.stringify(kind)}] };
`,
    );

    expect(
      await build("build", "--config", "kinds.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    const output = await readOutput();

    expect(output).toContain("--brand:navy");
    expect(output).toContain("@keyframes spin");
    expect(output).toContain("font-family:Inter");
    expect(everything.filter((text) => output.includes(text))).toEqual(
      everything.filter((text) => !gone.includes(text)),
    );
  });

  it("writes a report of each selector dropped, the names it lacks, and what dropUnreferenced dropped", async () => {
    await writeFile(
      path.join(project, "widgets.css"),
      ":root{--brand:navy;--unused:red}.btn{color:var(--brand)}.card{color:gray}table td{margin:0}@keyframes fade{to{opacity:0}}\n",
    );
    await writeFile(
      path.join(project, "report.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { stylesheets: [css(${JSON.stringify(path.join(project, "widgets.css"))})], dropUnreferenced: true, report: "reports/frisket.json" };
`,
    );

    expect(
      await build("build", "--config", "report.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    const file = path.join(project, "reports", "frisket.json");

    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      frisket: "report",
      summary: "Dropped 2 selectors, 1 custom property and 1 @keyframes rule.",
      selectors: [
        {
          source: slashed(path.join(project, "widgets.css")),
          selector: ".card",
          missing: [".card"],
        },
        {
          source: slashed(path.join(project, "widgets.css")),
          selector: "table td",
          missing: ["table", "td"],
        },
      ],
      unreferenced: [
        { kind: "property", name: "--unused" },
        { kind: "keyframes", name: "fade" },
      ],
      kept: [
        { source: slashed(path.join(project, "widgets.css")), selector: ":root", keptBy: null, names: [] },
        {
          source: slashed(path.join(project, "widgets.css")),
          selector: ".btn",
          keptBy: null,
          names: [{ name: ".btn", reason: "from app/views/show.html and 1 more file" }],
        },
      ],
    });
    expect(stdout[1]).toBe(`${slashed(file)}: Dropped 2 selectors, 1 custom property and 1 @keyframes rule.`);

    // A report the content names is never read back for the names it lists, and --report takes the config's place.
    expect(
      await build(
        "build",
        "--config",
        "report.config.mjs",
        "--content",
        "app/views/**/*.html",
        "--content",
        "reports/*.json",
        "-o",
        "app.css",
        "--report",
        "again.json",
      ),
    ).toBe(0);
    expect(JSON.parse(await readFile(path.join(project, "again.json"), "utf8")).selectors).toHaveLength(2);
  });

  // The reproduction in #869, with a stylesheet shaped as @codenhub/styles' is.
  it("keeps no rule for a keyword, a comment, prose, or a tag, and drops a nested rule whose class is missing", async () => {
    await writeFile(
      path.join(project, "app.css"),
      [
        "table{border-collapse:collapse}pre,code{font-family:monospace}",
        ".btn{color:red}.primary{color:blue}.switch{color:green}.code{color:gray}.box{color:navy}.quote{color:teal}",
        ".table{width:100%}.surface{color:black}.progress{color:white}",
        ".card{color:red;.title{color:blue}}",
        "",
      ].join("\n"),
    );
    await writeFile(
      path.join(project, "issue.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { stylesheets: [css(${JSON.stringify(path.join(project, "app.css"))})] };
`,
    );
    await writeFile(
      path.join(project, "app", "views", "show.html"),
      `<button class="btn primary">Save</button>\n<div class="card"><table><!-- surface --></table></div>\n`,
    );
    await writeFile(
      path.join(project, "app", "views", "app.js"),
      `// the code box\nswitch (progress) { case 1: break; }\nconst t = "cta.quote";\n`,
    );

    expect(
      await build(
        "build",
        "--config",
        "issue.config.mjs",
        "--content",
        "app/views/show.html",
        "--content",
        "app/views/app.js",
        "-o",
        "app.out.css",
      ),
    ).toBe(0);

    expect(await readOutput("app.out.css")).toBe(
      `/*! frisket */\ntable{border-collapse:collapse}\n.btn{color:red}.primary{color:blue}.quote{color:teal}\n.card{color:red;}\n`,
    );
  });

  it("rewrites a plain stylesheet's relative paths to reach the same files from the output", async () => {
    const widgets = path.join(project, "vendor", "widgets.css");

    await mkdir(path.dirname(widgets));
    await writeFile(widgets, "");
    await writeFile(
      path.join(project, "widgets.config.mjs"),
      `export default { presets: [{ name: "widgets", delivery: { replaces: [${JSON.stringify(widgets)}] }, isClass: (word) => word === "btn", css: () => '@import "./reset.css";.btn{background:url(badge.svg)}' }] };
`,
    );

    expect(
      await build("build", "--config", "widgets.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */
@import "./vendor/reset.css";.btn{background:url(./vendor/badge.svg)}`,
    );
  });

  it("names each stylesheet in its kept line by one path, run from a link to the project", async () => {
    // A junction on Windows, which needs no administrator, and a link elsewhere.
    const link = path.join(root, "link");

    await symlink(project, link, process.platform === "win32" ? "junction" : "dir");
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "css"));
    await writeFile(path.join(project, "css", "app.css"), '@import "./part.css";.btn{color:red}');
    await writeFile(path.join(project, "css", "part.css"), ".primary{color:blue}.unused{color:gray}");

    expect(
      await run(["build", "css/app.css", "--bundle", "--content", "app/views/**/*.html", "-o", "dist/app.css"], {
        cwd: link,
        nodeVersion,
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      }),
    ).toBe(0);
    expect(stderr).toEqual([]);
    expect(
      stdout
        .filter((line) => line.includes(": kept "))
        .map((line) => line.slice(0, line.indexOf(":")))
        .toSorted(),
    ).toEqual(["css/app.css", "css/part.css"]);
  });

  it("rewrites the paths as into an existing folder, on the build that makes the output's folder", async () => {
    /* Run from a link to the project, so the path given and the path the system
       resolves differ, as a Windows 8.3 short name or macOS's /var does for the
       temporary folder. A junction on Windows, which needs no administrator. */
    const link = path.join(root, "link");

    await symlink(project, link, process.platform === "win32" ? "junction" : "dir");
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "app.css"), '@import "./base.css";.btn{background:url(./dot.png)}');
    await writeFile(path.join(project, "plain.config.mjs"), 'export default { content: ["app/views/**/*.html"] };\n');

    expect(
      await run(["build", "src/app.css", "--config", "plain.config.mjs", "-o", "dist/app.css"], {
        cwd: link,
        nodeVersion,
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      }),
    ).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput("dist/app.css")).toBe(
      '/*! frisket */\n@import "../src/base.css";.btn{background:url(../src/dot.png)}',
    );
  });

  it("rewrites the paths an image-set() lists as strings, as it rewrites a url()", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "css"));
    await writeFile(
      path.join(project, "css", "app.css"),
      '.btn{background-image:image-set("./s1.png" 1x,"./s2.png" 2x)}.primary{background-image:-webkit-image-set("./s1.png" 1x,"./s2.png" 2x),url(./s1.png)}',
    );

    expect(await build("build", "css/app.css", "--content", "app/views/**/*.html", "-o", "static/app.css")).toBe(0);
    expect(await readOutput("static/app.css")).toBe(
      '/*! frisket */\n.btn{background-image:image-set("../css/s1.png" 1x,"../css/s2.png" 2x)}.primary{background-image:-webkit-image-set("../css/s1.png" 1x,"../css/s2.png" 2x),url(../css/s1.png)}',
    );
  });

  it("expands each @compose in a plain stylesheet, and trims a composed class no file names", async () => {
    await writeFile(
      path.join(project, "app.src.css"),
      ".btn-save{@compose btn primary;margin:0}\n.btn-unused{@compose btn}\n.card{color:red}",
    );
    await writeFile(
      path.join(project, "compose.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
import { fixture } from "./fixtures.mjs";
const rules = { btn: "@layer components{&{padding:1rem}}", primary: "&:hover{color:blue}" };
export default { presets: [fixture("kit", [], "components", { compose: (name) => rules[name] })], stylesheets: [css(${JSON.stringify(path.join(project, "app.src.css"))})] };
`,
    );
    await writeFile(path.join(project, "app", "views", "show.html"), '<button class="btn-save">Save</button>\n');

    expect(
      await build("build", "--config", "compose.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */
@layer components{}@layer components{.btn-save{padding:1rem}}.btn-save:hover{color:blue}.btn-save{margin:0}`,
    );
  });

  it("writes a composed class under each variant a file names, and no other", async () => {
    await writeFile(path.join(project, "app.src.css"), ".btn-save{@compose btn;margin:0}\n.card{color:red}");
    await writeFile(
      path.join(project, "compose.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
import { fixture } from "./fixtures.mjs";
const variants = { md: "@media (width >= 48rem){$s{$b}}", lg: "@media (width >= 64rem){$s{$b}}" };
export default { presets: [fixture("kit", [], "components", { compose: (name) => ({ btn: "&{padding:1rem}" })[name], variants })], stylesheets: [css(${JSON.stringify(path.join(project, "app.src.css"))})] };
`,
    );
    await writeFile(path.join(project, "app", "views", "show.html"), '<button class="md:btn-save">Save</button>\n');

    expect(
      await build("build", "--config", "compose.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    expect(await readOutput()).toBe(
      String.raw`/*! frisket */
@layer components{}@media (width >= 48rem){.md\:btn-save{padding:1rem}}@media (width >= 48rem){.md\:btn-save{margin:0}}`,
    );
  });

  it("writes a composed class under each stack of variants a file names, as a preset reads and sorts one", async () => {
    await writeFile(path.join(project, "app.src.css"), ".btn-save{@compose btn;margin:0}\n.card{color:red}");
    await writeFile(
      path.join(project, "compose.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
import { fixture } from "./fixtures.mjs";
const variants = { md: "@media (width >= 48rem){$s{$b}}", hover: "$s:hover{$b}" };
export default { presets: [fixture("kit", [], "components", { compose: (name) => ({ btn: "&{padding:1rem}" })[name], variants })], stylesheets: [css(${JSON.stringify(path.join(project, "app.src.css"))})] };
`,
    );
    await writeFile(
      path.join(project, "app", "views", "show.html"),
      '<button class="md:hover:btn-save hover:btn-save md:md:btn-save hover:card:btn-save">Save</button>\n',
    );

    expect(
      await build("build", "--config", "compose.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    // The parts of md:md:btn-save and hover:card:btn-save keep .btn-save and .card as words; neither is a stack.
    expect(await readOutput()).toBe(
      String.raw`/*! frisket */
@layer components{}.btn-save{padding:1rem}.btn-save{margin:0}
.card{color:red}.hover\:btn-save:hover{padding:1rem}.hover\:btn-save:hover{margin:0}@media (width >= 48rem){.md\:hover\:btn-save:hover{padding:1rem}}@media (width >= 48rem){.md\:hover\:btn-save:hover{margin:0}}`,
    );
  });

  it("composes the classes of a plain stylesheet, keeping its paths and what the copy reads", async () => {
    const kit = path.join(project, "vendor", "kit", "kit.css");
    const app = path.join(project, "styles", "app.src.css");

    await mkdir(path.dirname(kit), { recursive: true });
    await mkdir(path.dirname(app), { recursive: true });
    await writeFile(
      kit,
      ":root{--kit-speed:1s;--kit-unused:0}@keyframes kit-spin{to{rotate:1turn}}@keyframes kit-unused{to{opacity:0}}" +
        ".btn{background:url(./bg.png)}.btn:not(.btn:disabled):hover{color:red}" +
        ".spinner{animation:kit-spin var(--kit-speed)}.card{color:blue}",
    );
    await writeFile(app, ".btn-save{@compose btn spinner}");
    await writeFile(
      path.join(project, "kit.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { dropUnreferenced: true, stylesheets: [css(${JSON.stringify(kit)}), css(${JSON.stringify(app)})] };
`,
    );
    await writeFile(path.join(project, "app", "views", "show.html"), '<button class="btn-save">Save</button>\n');

    expect(
      await build(
        "build",
        "--no-scan",
        "--config",
        "kit.config.mjs",
        "--content",
        "app/views/**/*.html",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */
:root{--kit-speed:1s}@keyframes kit-spin{to{rotate:1turn}}.btn-save{background:url(./vendor/kit/bg.png)}.btn-save:not(.btn-save:disabled):hover{color:red}.btn-save{animation:kit-spin var(--kit-speed)}`,
    );
  });

  // A composed class whose rules hold one no variant can wrap, which fails only under a variant a file names.
  const writeSpinning = async (page: string): Promise<void> => {
    await writeFile(path.join(project, "app.src.css"), ".card{color:red}\n.btn-save{@compose btn}");
    await writeFile(
      path.join(project, "compose.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
import { fixture } from "./fixtures.mjs";
const variants = { md: "@media (width >= 48rem){$s{$b}}" };
const compose = () => "&{rotate:0}@keyframes spin{to{rotate:1turn}}";
export default { presets: [fixture("kit", [], "components", { compose, variants })], stylesheets: [css(${JSON.stringify(path.join(project, "app.src.css"))})] };
`,
    );
    await writeFile(path.join(project, "app", "views", "show.html"), `${page}\n`);
  };

  it("writes a composed class whose rules no variant can wrap when no file names it under one", async () => {
    await writeSpinning('<button class="btn-save">Save</button>');

    expect(
      await build("build", "--config", "compose.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);
    expect(await readOutput()).toContain("@keyframes spin");
  });

  it("fails naming the stylesheet and line of a composed class whose rules no variant can wrap, named under one", async () => {
    await writeSpinning('<button class="md:btn-save">Save</button>');

    expect(
      await build("build", "--config", "compose.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(2);
    expect(stderr).toEqual([expect.stringMatching(/^frisket: .*app\.src\.css:2: /)]);
  });

  it("fails naming the stylesheet and line of a @compose it cannot expand", async () => {
    await writeFile(path.join(project, "app.src.css"), ".card{color:red}\n.x{@compose nope}");
    await writeFile(
      path.join(project, "broken.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { stylesheets: [css(${JSON.stringify(path.join(project, "app.src.css"))})] };
`,
    );

    expect(
      await build("build", "--config", "broken.config.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(2);
    expect(stderr).toEqual([
      `frisket: ${slashed(path.join(project, "app.src.css"))}:2: no preset or stylesheet composes "nope"`,
    ]);
  });

  it("reports the output path and its size in bytes", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    const { size } = await stat(path.join(project, "app.css"));

    expect(stdout).toEqual([`${slashed(path.join(project, "app.css"))} ${size} bytes`]);
    expect(stderr).toEqual([]);
  });

  it("hands each source only the words it claimed", async () => {
    await writeFile(path.join(project, "app", "views", "icon.html"), '<i class="ic-heart unknown"></i>\n');

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    const css = await readOutput();

    expect(css).toContain("@layer components{.btn{--styles:1}.primary{--styles:1}}");
    expect(css).toContain("@layer utilities{.ic-heart{--icons:1}}");
    expect(css).not.toContain("unknown");
  });

  // `px-1.5` names a half step; split at its dot it would keep `px-1` too, on a page that names only `px-1.5`.
  it("reads a word no source claims again by its parts, and a claimed one whole", async () => {
    await writeFile(
      path.join(project, "app", "views", "show.html"),
      '<div class="px-1.5"></div><a class:primary={on}></a><script>el.className = styles.btn;</script>\n',
    );

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    const css = await readOutput();

    expect(css).toContain("@layer components{.btn{--styles:1}.primary{--styles:1}}");
    expect(css).toContain(String.raw`@layer utilities{.px-1\.5{--icons:1}}`);
  });

  it("hands a word two sources claim to both", async () => {
    const config = await writeConfig(
      "both.config.mjs",
      'fixture("one", ["btn"], "components"), fixture("two", ["btn"], "utilities")',
    );

    expect(await build("build", "--config", config, "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect(await readOutput()).toContain("@layer components{.btn{--one:1}}@layer utilities{.btn{--two:1}}");
  });

  it("asks a source for the stylesheet the command writes, with no entry", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    const { log } = (await import(path.join(project, "fixtures.mjs"))) as {
      log: { name: string; found: string[]; entry: unknown }[];
    };

    expect(log.at(-2)).toEqual({
      name: "styles",
      found: ["btn", "primary"],
      entry: undefined,
    });
    expect(log.at(-1)).toEqual({ name: "icons", found: [], entry: undefined });
  });

  it("reads classes from every --content entry", async () => {
    await writeFile(path.join(project, "app", "table.erb"), '<table class="data-table">\n');

    expect(await build("build", "--content", "app/views/**/*.html", "--content", "app/*.erb", "-o", "app.css")).toBe(0);
    expect(await readOutput()).toContain(".data-table{");
  });

  it("reads the config's content, and the --content entries beside it", async () => {
    await writeFile(path.join(project, "app", "table.erb"), '<table class="data-table">\n');
    const config = await writeConfig("content.config.mjs", 'fixture("styles", ["btn", "data-table"], "components")', [
      "app/views/**/*.html",
    ]);

    expect(await build("build", "--no-scan", "--config", config, "-o", "only.css")).toBe(0);
    expect(await readOutput("only.css")).toContain("@layer components{.btn{--styles:1}}");

    expect(await build("build", "--no-scan", "--config", config, "--content", "app/*.erb", "-o", "both.css")).toBe(0);
    expect(await readOutput("both.css")).toContain("@layer components{.btn{--styles:1}.data-table{--styles:1}}");
  });

  it("writes the config's output when no --output is given, and --output over it", async () => {
    await writeFile(
      path.join(project, "output.config.mjs"),
      'import { fixture } from "./fixtures.mjs";\nexport default { dropUnreferenced: false, presets: [fixture("styles", ["btn"], "components")], content: ["app/views/**/*.html"], output: "static/app.css" };\n',
    );

    expect(await build("build", "--config", "output.config.mjs")).toBe(0);
    expect(await readOutput("static/app.css")).toContain(".btn{--styles:1}");

    expect(await build("build", "--config", "output.config.mjs", "-o", "given.css")).toBe(0);
    expect(await readOutput("given.css")).toContain(".btn{--styles:1}");
  });

  it.each([
    ["a number", "number", "42"],
    ["only spaces", "spaces", '"  "'],
    ["-", "dash", '"-"'],
  ])("rejects a config output that is %s", async (_, key, value) => {
    const name = `output-${key}.config.mjs`;

    await writeFile(
      path.join(project, name),
      `import { fixture } from "./fixtures.mjs";\nexport default { presets: [fixture("styles", ["btn"], "components")], output: ${value} };\n`,
    );

    expect(await build("build", "--config", name, "--content", "app/views/**/*.html")).toBe(2);
    expect(stderr[0]).toBe(
      `frisket: --config ${name}: output is not a file to write; name a stylesheet, as in output: "static/app.css".`,
    );
  });

  it("trims each stylesheet the command names, with no config", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "vendor"));
    await writeFile(path.join(project, "vendor", "kit.css"), ".btn{color:red}.card{color:blue}");
    await writeFile(path.join(project, "site.css"), ".primary{color:green}.unused{color:gray}");

    expect(
      await build("build", "vendor/kit.css", "site.css", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);

    const css = await readOutput();

    expect(css).toMatch(/\.btn\{color:red\}[^]*\.primary\{color:green\}/);
    expect(css).not.toMatch(/card|unused/);
  });

  it("reports how much of each stylesheet it kept, after the output's size", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(path.join(project, "site.css"), ".primary{color:green}.unused{color:gray}");

    expect(await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css", "--no-minify")).toBe(
      0,
    );

    const { size } = await stat(path.join(project, "app.css"));

    // The stylesheet as its file lays it out, 40 bytes, and the rule it kept, not the output laid out again.
    expect(stdout).toEqual([
      `${slashed(path.join(project, "app.css"))} ${size} bytes`,
      "site.css: kept 21 of 40 bytes, 47% trimmed",
    ]);
  });

  it("writes and measures what it kept when the minifier refuses only a rule the trim removed", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    // An old browser's hack, which Lightning CSS cannot parse.
    await writeFile(path.join(project, "site.css"), ".primary{color:green}.legacy{*zoom:1}");
    const { minify: real } = await vi.importActual<typeof MinifyModule>("./minify.ts");
    vi.mocked(minify).mockImplementation(real);

    try {
      expect(await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    } finally {
      vi.mocked(minify).mockImplementation(async (css: string) => ({ css, notice: undefined }));
    }
    expect(await readFile(path.join(project, "app.css"), "utf8")).toBe("/*! frisket */\n.primary{color:green}");
    expect(stdout).toEqual([
      expect.stringMatching(/app\.css \d+ bytes$/),
      "site.css: kept 21 of 37 bytes, 43% trimmed",
    ]);
  });

  it("measures what it kept as the stylesheet's file lays it out, not as Lightning CSS minifies it", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    // Lightning CSS writes `#ff0000` as `red` and drops the spaces, which the sizes leave out: 54 bytes as written.
    await writeFile(path.join(project, "site.css"), ".primary { color: #ff0000; }\n.unused { color: gray; }\n");
    const { minify: real } = await vi.importActual<typeof MinifyModule>("./minify.ts");
    vi.mocked(minify).mockImplementation(real);

    try {
      expect(await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    } finally {
      vi.mocked(minify).mockImplementation(async (css: string) => ({ css, notice: undefined }));
    }
    expect(await readFile(path.join(project, "app.css"), "utf8")).toBe("/*! frisket */\n.primary{color:red}");
    expect(stdout[1]).toBe("site.css: kept 29 of 54 bytes, 46% trimmed");
  });

  it.each([[["--no-minify"]], [[]]])(
    "measures the stylesheet before its paths are rewritten, minified or not (%j)",
    async (flags) => {
      await rm(path.join(project, "frisket.config.mjs"));
      await mkdir(path.join(project, "src"));
      // Rewritten to reach the image from dist, the path grows in the output, but not in what is measured.
      await writeFile(path.join(project, "src", "styles.css"), ".primary{background:url(./img.png)}");

      expect(
        await build("build", "src/styles.css", "--content", "app/views/**/*.html", "-o", "dist/app.css", ...flags),
      ).toBe(0);

      expect(await readOutput("dist/app.css")).toContain("../src/img.png");
      expect(stdout[1]).toBe("src/styles.css: kept 35 of 35 bytes, 0% trimmed");
    },
  );

  it("adds each stylesheet the command names after the config's presets and stylesheets", async () => {
    await writeFile(path.join(project, "site.css"), ".primary{color:green}");

    expect(await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect(await readOutput()).toMatch(/--styles:1[^]*\.primary\{color:green\}/);
  });

  it("trims a stylesheet the config already lists once, though the command names it too", async () => {
    await writeFile(path.join(project, "site.css"), ".primary{color:green}");
    await writeFile(path.join(project, "frisket.config.mjs"), 'export default { stylesheets: ["./site.css"] };\n');

    const cwd = process.cwd();
    process.chdir(project);

    try {
      const code = await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css", "--no-minify");

      expect(stderr).toEqual([]);
      expect(code).toBe(0);
      expect((await readOutput()).match(/\.primary/g)).toHaveLength(1);
      expect(stdout.filter((line) => line.startsWith("site.css: kept"))).toHaveLength(1);
    } finally {
      process.chdir(cwd);
    }
  });

  it.each(["frisket.config.js", "frisket.config.mjs"])("reads %s from the working directory", async (name) => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(path.join(project, "package.json"), '{ "type": "module" }\n');
    await writeConfig(name, 'fixture("named", ["btn"], "components")');

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect(await readOutput()).toContain(".btn{--named:1}");
  });

  it.each(["frisket.config.ts", "frisket.config.mts"])("reads %s, a TypeScript config", async (name) => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(
      path.join(project, name),
      'import { fixture } from "./fixtures.mjs";\nconst presets: unknown[] = [fixture("typed", ["btn"], "components")];\nexport default { dropUnreferenced: false, presets };\n',
    );

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect(await readOutput()).toContain(".btn{--typed:1}");
  });

  it("reads the config --config names, relative to the working directory", async () => {
    await mkdir(path.join(project, "config"));
    await writeFile(path.join(project, "config", "fixtures.mjs"), FIXTURES);
    await writeFile(
      path.join(project, "config", "build.mjs"),
      'import { fixture } from "./fixtures.mjs";\nexport default { dropUnreferenced: false, presets: [fixture("given", ["btn"], "components")] };\n',
    );

    expect(
      await build("build", "--config", "config/build.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);
    expect(await readOutput()).toContain(".btn{--given:1}");
  });

  it("awaits a source's CSS and its answer to whether a file is a copy", async () => {
    await writeFile(path.join(project, "app", "views", "copy.html"), '<div class="data-table">copy</div>\n');
    const config = await writeConfig(
      "async.config.mjs",
      `fixture("styles", ["btn", "data-table"], "components", {
        isCopy: async (text) => text.includes("copy"),
        css: async (found) => "@layer components{" + [...found].sort().map((c) => "." + c + "{}").join("") + "}",
      })`,
    );

    expect(
      await build("build", "--no-scan", "--config", config, "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(0);
    expect(await readOutput()).toContain("@layer components{.btn{}}");
  });

  it("does not scan the directory it runs in beyond its content", async () => {
    await writeFile(path.join(project, "notes.html"), '<div class="data-table"></div>\n');

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect(await readOutput()).not.toContain("data-table");
  });

  it("keeps a wildcard out of node_modules unless the entry names it", async () => {
    await mkdir(path.join(project, "node_modules", "dep"), { recursive: true });
    await writeFile(path.join(project, "node_modules", "dep", "demo.htm"), '<div class="data-table"></div>\n');

    expect(await build("build", "--content", "**/*.html", "--content", "**/*.htm", "-o", "skipped.css")).toBe(2);
    expect(stderr.join("\n")).toContain('"**/*.htm" matches no file');

    expect(
      await build("build", "--content", "**/*.html", "--content", "node_modules/**/*.htm", "-o", "named.css"),
    ).toBe(0);
    expect(await readOutput("named.css")).toContain(".data-table{");
  });

  it("does not read its own output as content when a glob matches it", async () => {
    const argv = ["build", "--content", "app/views/**/*", "-o", "app/views/app.css"];

    expect(await build(...argv)).toBe(0);
    const first = await readOutput("app/views/app.css");

    await writeFile(path.join(project, "app", "views", "show.html"), "<p>no classes</p>\n");
    expect(await build(...argv)).toBe(0);
    expect(await readOutput("app/views/app.css")).not.toBe(first);
    expect(await readOutput("app/views/app.css")).not.toContain(".btn{");
  });

  // Django's collectstatic copies a build's output into staticfiles/, and a second build may be told to read that folder.
  it("does not read a file that starts with its head, which an earlier build wrote", async () => {
    await mkdir(path.join(project, "staticfiles"));
    await writeFile(path.join(project, "staticfiles", "old.css"), "/*! frisket */\n.data-table{}\n");

    expect(await build("build", "--content", "app/views/**/*", "--content", "staticfiles/*", "-o", "app.css")).toBe(0);
    expect(await readOutput()).not.toContain("data-table");
  });

  it("does not read a file a source takes for a copy of its own", async () => {
    await writeFile(path.join(project, "app", "views", "list.json"), '["data-table"]\n');
    const config = await writeConfig(
      "copy.config.mjs",
      'fixture("styles", ["btn", "data-table"], "components", { isCopy: (text) => text.startsWith("[") })',
    );

    expect(await build("build", "--no-scan", "--config", config, "--content", "app/views/**/*", "-o", "app.css")).toBe(
      0,
    );
    expect(await readOutput()).toContain("@layer components{.btn{--styles:1}}");
  });

  it("keeps the output readable with --no-minify", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css", "--no-minify")).toBe(0);

    const css = await readOutput();

    expect(css.startsWith("/*! frisket */\n")).toBe(true);
    expect(css).toContain("@layer components {\n  .btn {\n    --styles:1;\n  }\n");
  });

  it("minifies with Lightning CSS, which merges what it can", async () => {
    const { minify: real } = await vi.importActual<typeof MinifyModule>("./minify.ts");
    vi.mocked(minify).mockImplementationOnce(real);

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    expect(await readOutput()).toBe(`/*! frisket */\n@layer components{.btn,.primary{--styles:1}}@layer utilities;`);
    expect(stderr).toEqual([]);
  });

  it("writes the stylesheet as the sources return it, and says why, without Lightning CSS", async () => {
    vi.mocked(minify).mockImplementationOnce(async (css) => ({
      css,
      notice: NOT_MINIFIED,
    }));

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */\n@layer components{.btn{--styles:1}.primary{--styles:1}}@layer utilities{}`,
    );
    expect(stderr).toEqual([`frisket: ${NOT_MINIFIED}`]);
  });

  it("leaves Lightning CSS out with --no-minify", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css", "--no-minify")).toBe(0);

    expect(minify).not.toHaveBeenCalled();
    expect(stderr).toEqual([]);
  });

  it("reports the opening brace of an unclosed block and still writes the rule", async () => {
    const file = path.join(project, "widgets.css");

    await writeFile(file, '/* { */\n.btn\n{ content:"}"; color:red');
    expect(
      await build("build", "widgets.css", "--content", "app/views/**/*.html", "-o", "app.css", "--no-minify"),
    ).toBe(0);
    expect(await readOutput()).toContain('.btn {\n  content: "}";\n  color: red;\n}');
    expect(stderr).toEqual([
      `frisket: ${slashed(path.relative(process.cwd(), file))}:3: a block opened here is never closed; frisket closed it at the end of the file.`,
    ]);
  });

  it("says which classes a file builds at runtime lost their rules, and stops once keep names them", async () => {
    await writeFile(path.join(project, "widgets.css"), ".size-sm{a:b}.size-lg{a:b}.btn{a:b}");
    await writeFile(path.join(project, "app", "size.js"), "export const size = (s) => `btn size-${s}`;\n");

    expect(await build("build", "widgets.css", "--content", "app/**/*.{html,js}", "-o", "app.css")).toBe(0);
    expect(stderr).toEqual([
      'frisket: app/size.js builds class names that start with "size-" at runtime, and no file writes .size-lg, ' +
        '.size-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".size-{lg,sm}".',
    ]);

    await writeFile(
      path.join(project, "kept.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};\n` +
        `export default { stylesheets: [css(${JSON.stringify(path.join(project, "widgets.css"))})], keep: [".size-{lg,sm}"] };\n`,
    );
    stderr = [];
    expect([
      await build(
        "build",
        "--config",
        "kept.config.mjs",
        "--content",
        "app/**/*.{html,js}",
        "-o",
        "app.css",
        "--no-minify",
      ),
      stderr,
    ]).toEqual([0, []]);
    expect(await readOutput()).toContain(".size-lg");
  });

  it("creates the output's parent directories", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "public/assets/app.css")).toBe(0);
    expect(await readOutput("public/assets/app.css")).toContain(".btn{");
  });

  it("leaves no temporary file beside the output", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect((await readdir(project)).sort()).toEqual(["app", "app.css", "fixtures.mjs", "frisket.config.mjs"]);
  });

  it.skipIf(!canSymlink)("does not read its own output through a link a glob matches", async () => {
    const argv = ["build", "--content", "app/views/*", "-o", "app.css"];

    expect(await build(...argv)).toBe(0);
    await symlink(path.join(project, "app.css"), path.join(project, "app", "views", "alias.css"), "file");
    await writeFile(path.join(project, "app", "views", "show.html"), "<p>no classes</p>\n");

    expect(await build(...argv)).toBe(0);
    expect(await readOutput()).not.toContain(".btn{");
  });

  it.skipIf(!canSymlink)("replaces an --output that is a link, and leaves the file it led to", async () => {
    await writeFile(path.join(project, "real.css"), "");
    await symlink(path.join(project, "real.css"), path.join(project, "app.css"), "file");

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect((await lstat(path.join(project, "app.css"))).isSymbolicLink()).toBe(false);
    expect(await readOutput("real.css")).toBe("");
  });

  /* The stylesheet is renamed over the output, so it would take the mode a new
     file gets: a `0640` file would come back `0644`, readable by everyone. */
  it.skipIf(process.platform === "win32").each([
    ["0640", 0o640],
    ["0444", 0o444],
  ])("keeps the mode %s of the stylesheet it replaces", async (_, mode) => {
    const file = path.join(project, "app.css");

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    await chmod(file, mode);
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css", "--no-minify")).toBe(0);
    expect((await stat(file)).mode & 0o777).toBe(mode);
  });
});

describe("why", () => {
  it("shows where a class was used and every source that claimed it, without writing or changing the build", async () => {
    await writeFile(path.join(project, "vendor.css"), ".btn{color:red}.btn-lg{color:blue}");
    await writeFile(path.join(project, "page.html"), '<!-- btn -->\r\n<p id="btn" class="other\r\n btn btn">');
    await writeFile(
      path.join(project, "site.mjs"),
      CONFIG.replace("presets:", 'output: "out.css", report: "log.json", content: ["page.html"], presets:'),
    );
    const inputs = ["vendor.css", "--config", "site.mjs", "--content", "app/views/*.html"];

    expect(await build("why", ".btn", ...inputs)).toBe(0);
    expect(stdout.join("\n")).toBe(
      [
        ".btn found in page.html:3, app/views/show.html:1",
        "Claimed by styles, vendor.css",
        "styles: .btn kept",
        "  .btn from page.html:3",
        "vendor.css: .btn kept",
        "  .btn from page.html:3",
      ].join("\n"),
    );
    expect(stderr).toEqual([]);
    expect(await readdir(project)).not.toContain("out.css");
    expect(await readdir(project)).not.toContain("log.json");
    expect(minify).not.toHaveBeenCalled();
    expect(await build("build", ...inputs)).toBe(0);
    expect(await readOutput("out.css")).toBe(
      "/*! frisket */\n@layer components{.btn{--styles:1}.primary{--styles:1}}@layer utilities{}.btn{color:red}",
    );
    expect(JSON.parse(await readOutput("log.json"))).toMatchObject({
      selectors: [{ selector: ".btn-lg", missing: [".btn-lg"] }],
    });
  });

  it("says what a preset's class does, as the preset describes it", async () => {
    await writeFile(path.join(project, "page.html"), '<p class="flex">');
    await writeFile(
      path.join(project, "site.mjs"),
      'export default { scan: false, content: ["page.html"], presets: [{ name: "kit", delivery: { replaces: ["kit"] }, rules: [{ name: "flex", css: "display:flex" }], describe: (name) => (name === "flex" ? "display: flex" : undefined) }] };\n',
    );

    expect(await build("why", ".flex", "--config", "site.mjs")).toBe(0);
    expect(stdout.join("\n")).toBe(
      [
        ".flex found in page.html:1",
        "Claimed by kit",
        "  kit: display: flex",
        "kit: .flex kept",
        "  .flex from page.html:1",
      ].join("\n"),
    );
  });

  it("says what a stacked class does, under each variant from the outermost", async () => {
    await writeFile(path.join(project, "page.html"), '<p class="md:hover:flex">');
    await writeFile(
      path.join(project, "site.mjs"),
      'export default { scan: false, content: ["page.html"], presets: [{ name: "kit", delivery: { replaces: ["kit"] }, variants: { md: "@media (width>=48rem){$s{$b}}", hover: "$s:hover{$b}" }, rules: [{ name: "flex", css: "display:flex" }], describe: (name) => (name === "flex" ? "display: flex" : undefined) }] };\n',
    );

    expect(await build("why", ".md\\:hover\\:flex", "--config", "site.mjs")).toBe(0);
    expect(stdout.join("\n")).toContain("  kit: display: flex, under md, then hover");
  });

  it("writes a preset without a delivery first, before the stylesheets", async () => {
    await writeFile(path.join(project, "page.html"), '<p class="mt-4 widget">');
    await writeFile(path.join(project, "app.css"), ".widget{color:red}.gadget{color:blue}");
    await writeFile(
      path.join(project, "site.mjs"),
      `export default { scan: false, content: ["page.html"], stylesheets: [${JSON.stringify(path.join(project, "app.css"))}], presets: [{ name: "app", rules: [{ name: "mt-4", css: "margin-top:1rem" }] }] };\n`,
    );

    expect(await build("build", "--config", "site.mjs", "-o", "out.css")).toBe(0);
    expect(await readOutput("out.css")).toBe("/*! frisket */\n.mt-4{margin-top:1rem}.widget{color:red}");
  });

  it("names the files that import a CSS module and read the class", async () => {
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "Button.module.css"), ".primary{color:red}.icon-only{color:blue}");
    await writeFile(
      path.join(project, "src", "Button.jsx"),
      'import s from "./Button.module.css";\ns.primary; s.iconOnly;',
    );
    await writeFile(path.join(project, "src", "Card.jsx"), 'import s from "./Button.module.css";\nrender(s);');

    expect(await build("why", ".icon-only", "src/Button.module.css", "--content", "src/*.jsx")).toBe(0);
    expect(stdout).toEqual([
      ".icon-only read from src/Button.module.css in src/Button.jsx, src/Card.jsx (the whole object)",
      "Claimed by src/Button.module.css",
      "src/Button.module.css: .icon-only kept",
      "  .icon-only read in src/Button.jsx, src/Card.jsx (the whole object)",
    ]);
  });

  it("explains a rule kept for the components a project renders, and a package's rule dropped though one may need it", async () => {
    await mkdir(path.join(project, "src"));
    await mkdir(path.join(project, "node_modules", "kit"), { recursive: true });
    await writeFile(path.join(project, "src", "Nav.jsx"), '<nav className="card"><Link href="/">Home</Link></nav>;');
    await writeFile(path.join(project, "src", "app.css"), ".card a{color:inherit}");
    await writeFile(path.join(project, "node_modules", "kit", "kit.css"), "a[aria-current]{font-weight:700}");

    expect(await build("why", "a", "src/app.css", "node_modules/kit/kit.css", "--content", "src/*.jsx")).toBe(0);
    expect(stdout).toEqual([
      "a not found",
      "src/app.css: .card a kept",
      "  .card from src/Nav.jsx:1",
      "  a kept, since the project renders markup frisket does not read, as <Link>, which may hold it",
      "node_modules/kit/kit.css: a[aria-current] dropped (missing a, [aria-current])",
      '  the project renders markup frisket does not read, as <Link>, which may hold a, [aria-current]; keep "a", "[aria-current]" brings the rule back',
    ]);
  });

  it("gives the components explanation in --json where the text shows it", async () => {
    await mkdir(path.join(project, "src"));
    await mkdir(path.join(project, "node_modules", "kit"), { recursive: true });
    await writeFile(path.join(project, "src", "Nav.jsx"), '<nav className="card"><Link href="/">Home</Link></nav>;');
    await writeFile(path.join(project, "src", "app.css"), ".card a{color:inherit}");
    await writeFile(path.join(project, "node_modules", "kit", "kit.css"), "a[aria-current]{font-weight:700}");

    expect(await build("why", "a", "src/app.css", "node_modules/kit/kit.css", "--content", "src/*.jsx", "--json")).toBe(
      0,
    );
    expect(JSON.parse(stdout[0]!).configs[0].selectors).toEqual([
      {
        source: "src/app.css",
        selector: ".card a",
        kept: true,
        keptBy: null,
        names: [
          { name: ".card", reason: "from src/Nav.jsx:1" },
          {
            name: "a",
            reason: "kept, since the project renders markup frisket does not read, as <Link>, which may hold it",
          },
        ],
        missing: [],
        reason: null,
      },
      {
        source: "node_modules/kit/kit.css",
        selector: "a[aria-current]",
        kept: false,
        keptBy: null,
        names: [],
        missing: ["a", "[aria-current]"],
        reason:
          'the project renders markup frisket does not read, as <Link>, which may hold a, [aria-current]; keep "a", "[aria-current]" brings the rule back',
      },
    ]);
  });

  it("explains an element and a class kept by the config", async () => {
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      CONFIG.replace("presets:", 'keep: ["table", /^modal-/], presets:'),
    );
    await writeFile(path.join(project, "vendor.css"), "TABLE.modal-open{color:red}");

    expect(await build("why", "table", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout.join("\n")).toBe(
      'table from keep "table"\nvendor.css: TABLE.modal-open kept\n  table from keep "table"\n  .modal-open from keep /^modal-/',
    );
  });

  it("reads each file as the config's languages say, for where a name shows and for a class no source claims", async () => {
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      CONFIG.replace(
        "presets:",
        'languages: { ".tpl": "HTML", ".pug": () => ({ classes: ["spare"], elements: [], ids: [], attributes: [] }) }, presets:',
      ),
    );
    await writeFile(path.join(project, "vendor.css"), ".card{color:red}");
    await writeFile(path.join(project, "page.tpl"), '<p>card</p>\n<p class="card"></p>');
    await writeFile(path.join(project, "page.pug"), "p nothing here");

    expect(await build("why", ".card", "vendor.css", "--content", "page.tpl")).toBe(0);
    expect(stdout).toEqual([
      ".card found in page.tpl:2",
      "Claimed by vendor.css",
      "vendor.css: .card kept",
      "  .card from page.tpl:2",
    ]);
    stdout.length = 0;
    expect(await build("why", ".spare", "vendor.css", "--content", "page.pug")).toBe(0);
    expect(stdout).toEqual([".spare found in page.pug", ".spare appears in no stylesheet."]);
  });

  it("explains what braces and a name followed by * keep", async () => {
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      CONFIG.replace("presets:", 'keep: [".btn-{primary,danger}", ".prose *"], presets:'),
    );
    await writeFile(path.join(project, "vendor.css"), ".btn-danger{color:red}.prose td .cell{color:blue}");
    await writeFile(path.join(project, "page.html"), '<article class="prose"></article>');

    expect(await build("why", ".btn-danger", "vendor.css", "--content", "page.html")).toBe(0);
    expect(stdout).toEqual([
      '.btn-danger from keep ".btn-{primary,danger}"',
      "Claimed by vendor.css",
      "vendor.css: .btn-danger kept",
      '  .btn-danger from keep ".btn-{primary,danger}"',
    ]);
    stdout.length = 0;
    expect(await build("why", ".prose td .cell", "vendor.css", "--content", "page.html")).toBe(0);
    expect(stdout).toEqual([
      "vendor.css: .prose td .cell kept",
      "  .prose from page.html:1",
      '  td from keep ".prose *"',
      '  .cell from keep ".prose *"',
    ]);
  });

  it("explains each copy of a selector after pruning its declarations", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(
      path.join(project, "vendor.css"),
      "/* frisket keep */.btn{color:red}.btn{color:blue}.btn{--unused:0}",
    );

    expect(await build("why", ".btn", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual([
      ".btn found in app/views/show.html:1",
      "Claimed by vendor.css",
      "vendor.css: .btn kept",
      "  kept by /* frisket keep */ at vendor.css:1",
      "vendor.css: .btn kept",
      "  .btn from app/views/show.html:1",
      "vendor.css: .btn dropped (dropUnreferenced emptied the rule)",
    ]);
  });

  it("counts a bundled stylesheet's reads when explaining what kept a rule", async () => {
    await writeFile(path.join(project, "tokens.css"), '@import "./bundle.css";.btn{--accent:red}');
    await writeFile(path.join(project, "bundle.css"), ".other{color:var(--accent)}");
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      'export default { stylesheets: ["./tokens.css"], bundle: true, scan: false, content: ["app/views/*.html"] };',
    );

    expect(await build("why", ".btn")).toBe(0);
    expect(stdout).toContain("tokens.css: .btn kept");
  });

  it("names the keep comment and its line for a rule it kept", async () => {
    await writeFile(
      path.join(project, "vendor.css"),
      ".tip{a:b}\n/* frisket keep */\n.tip.show, #tip{opacity:1}\n/* frisket keep start */\n@media print{.tip{color:red}}",
    );

    expect(await build("why", ".tip", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual([
      ".tip not found",
      "Claimed by vendor.css",
      "vendor.css: .tip.show kept",
      "  kept by /* frisket keep */ at vendor.css:2",
      "vendor.css: .tip kept",
      "  kept by /* frisket keep start */ at vendor.css:4",
      "vendor.css: .tip dropped (missing .tip)",
    ]);
  });

  it("lists missing names and distinguishes a selector that can never match", async () => {
    await writeFile(
      path.join(project, "vendor.css"),
      ".btn:is(.primary,.off) #main[data-state]{color:red}.btn:not(.btn){color:blue}",
    );
    expect(await build("why", ".btn", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toContain(
      "vendor.css: .btn:is(.primary,.off) #main[data-state] dropped (missing #main, [data-state])",
    );
    expect(stdout).toContain("vendor.css: .btn:not(.btn) dropped (can never match)");
  });

  it("matches a whole selector across whitespace and prints it as written", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(path.join(project, "vendor.css"), ".nav, .nav   .dropdown-menu{color:red}");
    expect(await build("why", ".nav .dropdown-menu", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual(["vendor.css: .nav   .dropdown-menu dropped (missing .nav, .dropdown-menu)"]);
  });

  it("reports a name even if no stylesheet uses it, limiting the files shown", async () => {
    await Promise.all(
      ["a", "b", "c", "d", "e"].map((name) =>
        writeFile(path.join(project, `${name}.tsx`), '// spare\nconst view = <div>\n<span className="spare" /></div>'),
      ),
    );
    expect(await build("why", ".spare", "--content", "*.tsx")).toBe(0);
    expect(stdout[0]).toMatch(/^\.spare found in (?:[a-e]\.tsx:3, ){2}[a-e]\.tsx:3 and 2 more files$/);
    expect(stdout).toContain(".spare appears in no stylesheet.");
  });

  it("finds escaped names and ignores the wrong role", async () => {
    await writeFile(path.join(project, "vendor.css"), ".md\\:flex{display:flex}");
    await writeFile(path.join(project, "page.html"), '<div id="md:flex">');
    expect(await build("why", ".md\\:flex", "vendor.css", "--content", "page.html")).toBe(0);
    expect(stdout).toEqual([
      ".md\\:flex not found",
      "Claimed by vendor.css",
      "vendor.css: .md\\:flex dropped (missing .md\\:flex)",
    ]);
  });

  it("names the files that build a class not found at runtime, and the keep entry for it", async () => {
    await writeFile(path.join(project, "vendor.css"), ".size-sm{a:b}");
    await writeFile(path.join(project, "size.js"), "export const a = `size-${s}`, b = 'size-' + s;");
    expect(await build("why", ".size-sm", "vendor.css", "--content", "size.js")).toBe(0);
    expect(stdout).toEqual([
      ".size-sm not found",
      'size.js builds class names that start with "size-" at runtime; if it builds this one, add ".size-sm" to keep',
      "Claimed by vendor.css",
      "vendor.css: .size-sm dropped (missing .size-sm)",
    ]);
  });

  it("tells a selector with a pseudo-class from an escaped class, and says how to ask about the class", async () => {
    await writeFile(path.join(project, "vendor.css"), ".btn:hover{color:red}.md\\:flex{display:flex}");
    expect(await build("why", ".btn:hover", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual(["vendor.css: .btn:hover kept", "  .btn from app/views/show.html:1"]);

    stdout.length = 0;
    expect(await build("why", "md:flex", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual(["No selector matches md:flex. To ask about the class md:flex, write '.md\\:flex'."]);
  });

  it("says when a bare name matches nothing but the class or id of that name would", async () => {
    await writeFile(path.join(project, "vendor.css"), ".dropdown-menu{a:b}#dropdown-menu{a:b}.panel{a:b}#sidebar{a:b}");
    await writeFile(path.join(project, "menu.html"), '<ul class="dropdown-menu"></ul>');

    expect(await build("why", "dropdown-menu", "vendor.css", "--content", "menu.html")).toBe(0);
    expect(stdout).toEqual([
      "dropdown-menu not found",
      "dropdown-menu appears in no stylesheet, as an element; .dropdown-menu and #dropdown-menu do, so ask about one of them, as in frisket why .dropdown-menu.",
    ]);

    stdout.length = 0;
    expect(await build("why", "panel", "vendor.css", "--content", "menu.html")).toBe(0);
    expect(stdout.at(-1)).toBe(
      "panel appears in no stylesheet, as an element; .panel does, so ask about it, as in frisket why .panel.",
    );

    // Quoted, since a shell reads an unquoted # as the start of a comment.
    stdout.length = 0;
    expect(await build("why", "sidebar", "vendor.css", "--content", "menu.html")).toBe(0);
    expect(stdout.at(-1)).toBe(
      'sidebar appears in no stylesheet, as an element; #sidebar does, so ask about it, as in frisket why "#sidebar".',
    );

    stdout.length = 0;
    expect(await build("why", "aside", "vendor.css", "--content", "menu.html")).toBe(0);
    expect(stdout.at(-1)).toBe("aside appears in no stylesheet.");
  });

  it("names the source that kept a class no file shows", async () => {
    await writeConfig("own.mjs", 'fixture("styles", ["btn"], "components", { css: () => ".dark .btn{color:red}" })');
    expect(await build("why", "--no-scan", ".btn", "--config", "own.mjs", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual([
      ".btn found in app/views/show.html:1",
      "Claimed by styles",
      "styles: .dark .btn kept",
      "  .dark kept by styles",
      "  .btn from app/views/show.html:1",
    ]);
  });

  it("names no keep pattern for a package source's class, since patterns keep only css() stylesheets' classes", async () => {
    await writeFile(
      path.join(project, "own.mjs"),
      'import { fixture } from "./fixtures.mjs";\nexport default { keep: [/^dark$/], presets: [fixture("styles", ["btn", "dark"], "components", { css: () => ".dark .btn{color:red}" })] };\n',
    );
    expect(await build("why", "--no-scan", ".dark", "--config", "own.mjs", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual([
      ".dark not found",
      "Claimed by styles",
      "styles: .dark .btn kept",
      "  .dark kept by styles",
      "  .btn from app/views/show.html:1",
    ]);
  });

  it("reads no element name in a pseudo-class argument that is not a selector", async () => {
    await writeFile(path.join(project, "vendor.css"), ":lang(en) .btn{color:red}li:nth-child(2n+1 of en){color:blue}");
    expect(await build("why", "en", "vendor.css", "--content", "app/views/*.html")).toBe(0);
    expect(stdout).toEqual(["en not found", "vendor.css: li:nth-child(2n+1 of en) dropped (missing li)"]);
  });

  it("refuses --watch", async () => {
    expect(await build("why", ".btn", "--content", "app/views/*.html", "--watch")).toBe(2);
    expect(stderr).toEqual(['frisket: --watch works only with build; run "frisket why" again after a change.']);
  });

  it.each([[], [" "], [".btn["]])("rejects a bad query %j", async (...args) => {
    expect(await build("why", ...args)).toBe(2);
    expect(stderr[0]).toMatch(/^frisket: .*query/);
  });

  describe("--json", () => {
    it("writes what it answers for a name as one JSON document, and nothing else on stdout", async () => {
      await writeFile(path.join(project, "vendor.css"), ".btn{color:red}.btn .gone{color:blue}");
      await writeFile(path.join(project, "page.html"), '<p class="btn">');

      expect(await build("why", ".btn", "vendor.css", "--content", "page.html", "--json")).toBe(0);
      expect(stdout).toHaveLength(1);
      expect(JSON.parse(stdout[0]!)).toEqual({
        frisket: "why",
        query: ".btn",
        configs: [
          {
            config: null,
            name: {
              name: ".btn",
              foundIn: ["page.html:1"],
              moreFiles: 0,
              keep: null,
              readFrom: [],
              always: null,
              built: [],
              claimedBy: ["styles", "vendor.css"],
              descriptions: [],
            },
            selectors: [
              {
                source: "styles",
                selector: ".btn",
                kept: true,
                keptBy: null,
                names: [{ name: ".btn", reason: "from page.html:1" }],
                missing: [],
                reason: null,
              },
              {
                source: "vendor.css",
                selector: ".btn",
                kept: true,
                keptBy: null,
                names: [{ name: ".btn", reason: "from page.html:1" }],
                missing: [],
                reason: null,
              },
              {
                source: "vendor.css",
                selector: ".btn .gone",
                kept: false,
                keptBy: null,
                names: [],
                missing: [".gone"],
                reason: null,
              },
            ],
            unmatched: null,
          },
        ],
      });
      expect(stderr).toEqual([]);
    });

    it("writes null for the name of a whole selector, and what it says when none matches", async () => {
      await writeFile(path.join(project, "vendor.css"), ".btn{color:red}");

      expect(await build("why", ".nav .item", "vendor.css", "--content", "app/views/*.html", "--json")).toBe(0);
      expect(JSON.parse(stdout[0]!)).toEqual({
        frisket: "why",
        query: ".nav .item",
        configs: [{ config: null, name: null, selectors: [], unmatched: "No selector matches .nav .item." }],
      });
    });

    it("names each config of a list", async () => {
      await writeFile(path.join(project, "a.css"), ".btn{color:red}");
      await writeFile(
        path.join(project, "list.config.mjs"),
        'export default [{ scan: false, content: ["app/views/*.html"], stylesheets: ["./a.css"], output: "a.out.css" }, { scan: false, content: ["app/views/*.html"], stylesheets: ["./a.css"], output: "b.out.css" }];\n',
      );

      expect(await build("why", ".nav .item", "--config", "list.config.mjs", "--json")).toBe(0);
      expect(JSON.parse(stdout[0]!).configs.map(({ config }: { config: string }) => config)).toEqual([
        "--config list.config.mjs, config 1",
        "--config list.config.mjs, config 2",
      ]);
    });

    it("writes nothing on stdout when it fails, and exits with 2", async () => {
      expect(await build("why", ".btn", "--content", "missing/*.html", "--json")).toBe(2);
      expect(stdout).toEqual([]);
      expect(stderr).toEqual([expect.stringMatching(/^frisket: --content "missing\/\*\.html" matches no file/)]);
    });
  });
});

describe("check", () => {
  const args = ["check", "site.css", "--content", "app/views/**/*.html"];

  beforeEach(async () => {
    await mkdir(path.join(project, "dist"));
    await writeFile(path.join(project, "site.css"), ".btn{color:red}.note:hover{color:blue}.unused{color:gray}");
    await writeFile(path.join(project, "dist", "index.html"), '<button class="btn note">Save</button>');
  });

  it("counts pages once, even with two matches and overlapping globs, and writes nothing", async () => {
    await writeFile(path.join(project, "dist", "post.html"), '<p class="note"></p><p class="note"></p>');
    await writeFile(
      path.join(project, "check-writes.mjs"),
      CONFIG.replace("presets:", 'output: "out.css", report: "report.json", presets:'),
    );
    const before = await readdir(project);

    expect(
      await build(...args, "--config", "check-writes.mjs", "--pages", "dist/index.html", "--pages", "dist/*.html"),
    ).toBe(1);
    expect(stderr).toEqual([]);
    expect(stdout).toEqual([
      // The source is named as the report names it, relative to the process's folder, which a test does not change.
      expect.stringMatching(
        /^\.note:hover \([^)]*site\.css\) matches dist\/index\.html \(2 pages\)\. Add to keep: \["\.note"\]$/,
      ),
      "Checked 2 pages: 1 removed selector matches an element.",
      'To keep every selector above, add to keep: [".note"]',
    ]);
    expect(await readdir(project)).toEqual(before);
    expect(minify).not.toHaveBeenCalled();
  });

  it.each([[[]], [["--no-scan", "--content", "**/*.html"]]])(
    "keeps the checked pages out of the trim with %j",
    async (options) => {
      await rm(path.join(project, "frisket.config.mjs"));

      expect(await build("check", "site.css", ...options, "--pages", "dist/*.html", "--json")).toBe(1);
      expect(JSON.parse(stdout[0]!).configs[0].keep).toEqual([".note"]);
    },
  );

  it("leaves the checked pages out before discovering linked stylesheets", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(path.join(project, "layout.html"), '<link rel="stylesheet" href="site.css">');
    await writeFile(
      path.join(project, "dist/index.html"),
      '<link rel="stylesheet" href="missing.css"><b class="note"></b>',
    );

    expect(await build("check", "--pages", "dist/*.html", "--json")).toBe(1);
    expect(JSON.parse(stdout[0]!).configs[0].keep).toEqual([".note"]);
  });

  it("refuses a content entry left with only checked pages, even beside a source", async () => {
    expect(await build(...args, "--content", "dist/*.html", "--pages", "dist/index.html", "--json")).toBe(2);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([
      'frisket: --content "dist/*.html" matches only pages being checked; name the source files instead.',
    ]);
  });

  it("trims as the config's languages and keep say before it checks", async () => {
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      CONFIG.replace(
        "presets:",
        'languages: { ".pug": () => ({ classes: ["card", "prose"], elements: [], ids: [], attributes: [] }) }, keep: [".btn-{primary,danger}", ".prose *"], presets:',
      ),
    );
    await writeFile(
      path.join(project, "site.css"),
      ".card{color:red}.btn-danger{color:red}.prose td .cell{color:blue}.gone{color:gray}",
    );
    await writeFile(path.join(project, "page.pug"), "p nothing here");
    await writeFile(
      path.join(project, "dist", "index.html"),
      '<p class="card gone"></p><b class="btn-danger"></b><article class="prose"><table><tr><td><i class="cell"></i></td></tr></table></article>',
    );

    expect(await build("check", "site.css", "--content", "page.pug", "--pages", "dist/*.html")).toBe(1);
    expect(stdout).toEqual([
      expect.stringMatching(
        /^\.gone \([^)]*site\.css\) matches dist\/index\.html \(1 page\)\. Add to keep: \["\.gone"\]$/,
      ),
      "Checked 1 page: 1 removed selector matches an element.",
      'To keep every selector above, add to keep: [".gone"]',
    ]);
  });

  it("checks the full nested selector, including inside conditional rules", async () => {
    await writeFile(
      path.join(project, "site.css"),
      ".btn{& > .icon:hover::before{color:red}}.other{.icon{color:blue}}@media print{.print{display:block}}",
    );
    await writeFile(path.join(project, "dist", "post.html"), '<div class="btn"><span class="icon print"></span></div>');

    expect(await build(...args, "--pages", "dist/*.html")).toBe(1);
    expect(stdout).toEqual([
      expect.stringContaining(":is(.btn) > .icon:hover::before"),
      expect.stringContaining(".print"),
      "Checked 2 pages: 2 removed selectors match an element.",
      'To keep every selector above, add to keep: [".icon",".print"]',
    ]);
  });

  it("ignores state, pseudo-elements and unsupported pseudos without losing structure, escapes or quoted values", async () => {
    await writeFile(
      path.join(project, "site.css"),
      [
        ".note:not(:hover):has(> :is(.tag:focus-visible))",
        ".note:future-state(x)::part(label)",
        ".note > :hover",
        '.md\\:tag[data-label=":hover"]:first-child',
        ".note:where(:empty)",
        ".note:not(.note)",
        '.note[data-label="other"]',
        ".tag:nth-child(2)",
        ".tag:disabled",
        ".tag:checked",
      ].join(",") + "{color:red}",
    );
    await writeFile(
      path.join(project, "dist", "post.html"),
      '<div class="note"><input type="checkbox" checked class="tag md:tag" data-label=":hover"></div>',
    );

    expect(await build(...args, "--pages", "dist/post.html")).toBe(1);
    expect(stdout).toEqual([
      expect.stringContaining(".note:not(:hover)"),
      expect.stringContaining(".note:future-state"),
      expect.stringContaining(".note > :hover"),
      expect.stringContaining('.md\\:tag[data-label=":hover"]'),
      expect.stringContaining(".tag:checked"),
      "Checked 1 page: 5 removed selectors match an element.",
      String.raw`To keep every selector above, add to keep: [".note",".tag",".md\\:tag","[data-label]"]`,
    ]);
  });

  it("names a selector a stylesheet removes more than once once", async () => {
    await writeFile(
      path.join(project, "site.css"),
      ".btn{color:red}.note:hover{color:blue}@media print{.note:hover{color:black}}@media (width>1px){.note:hover{a:b}}",
    );

    expect(await build(...args, "--pages", "dist/index.html")).toBe(1);
    expect(stdout).toEqual([
      expect.stringMatching(/^\.note:hover \([^)]*site\.css\) matches dist\/index\.html \(1 page\)\./),
      "Checked 1 page: 1 removed selector matches an element.",
      'To keep every selector above, add to keep: [".note"]',
    ]);
  });

  it("never reads the source map beside the config's output for classes, as build does not", async () => {
    await writeFile(path.join(project, ".gitignore"), "dist/\n");
    await writeFile(
      path.join(project, "check-map.mjs"),
      CONFIG.replace("scan: false,", 'output: "out.css", sourceMap: true,'),
    );
    await writeFile(path.join(project, "out.css.map"), JSON.stringify({ sourcesContent: [".note:hover{}"] }));

    expect(await build("check", "site.css", "--config", "check-map.mjs", "--pages", "dist/*.html")).toBe(1);
    expect(stdout[0]).toMatch(/^\.note:hover \(/);
  });

  it("succeeds when no removed selector matches, honoring keep and config content", async () => {
    await writeFile(
      path.join(project, "check-keeps.mjs"),
      CONFIG.replace("presets:", 'keep: [".note"], content: ["app/views/**/*.html"], presets:'),
    );
    expect(await build("check", "site.css", "--config", "check-keeps.mjs", "--pages", "dist/*.html")).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout).toEqual(["Checked 1 page: 0 removed selectors match an element."]);
  });

  it.each([
    [["--output", "app.css"], "--output"],
    [["--report", "r.json"], "--report"],
    [["--watch"], "--watch"],
    [["--no-minify"], "--no-minify"],
  ])("refuses %j, which only build takes", async (option, name) => {
    expect(await build(...args, "--pages", "dist/*.html", ...option)).toBe(2);
    expect(stderr).toEqual([`frisket: ${name} is for frisket build; check writes nothing.`]);
  });

  describe("--json", () => {
    it("writes each match as one JSON document, and nothing else on stdout, exiting with 1", async () => {
      await writeFile(path.join(project, "dist", "post.html"), '<p class="note"></p>');

      expect(await build(...args, "--pages", "dist/*.html", "--json")).toBe(1);
      expect(stdout).toHaveLength(1);
      expect(JSON.parse(stdout[0]!)).toEqual({
        frisket: "check",
        configs: [
          {
            config: null,
            summary: "Checked 2 pages: 1 removed selector matches an element.",
            pages: 2,
            matches: [
              {
                source: expect.stringMatching(/site\.css$/),
                selector: ".note:hover",
                missing: [".note"],
                pages: ["dist/index.html", "dist/post.html"],
                reason: null,
              },
            ],
            keep: [".note"],
          },
        ],
      });
      expect(stderr).toEqual([]);
    });

    it("writes an empty list of matches, exiting with 0", async () => {
      await writeFile(path.join(project, "dist", "index.html"), '<button class="btn">Save</button>');

      expect(await build(...args, "--pages", "dist/*.html", "--json")).toBe(0);
      expect(JSON.parse(stdout[0]!)).toEqual({
        frisket: "check",
        configs: [
          {
            config: null,
            summary: "Checked 1 page: 0 removed selectors match an element.",
            pages: 1,
            matches: [],
            keep: [],
          },
        ],
      });
    });

    it("gives the reason a selector cannot be checked, with no pages", async () => {
      await writeFile(path.join(project, "site.css"), ".btn{color:red}.gone:nth-child(x){color:blue}");

      expect(await build(...args, "--pages", "dist/*.html", "--json")).toBe(1);
      const [match] = JSON.parse(stdout[0]!).configs[0].matches;

      expect(match).toMatchObject({ selector: ".gone:nth-child(x)", pages: [], reason: expect.any(String) });
    });

    it("refuses --json for build, which prints only where it wrote", async () => {
      expect(await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css", "--json")).toBe(2);
      expect(stderr).toEqual([
        "frisket: --json is for frisket why and frisket check; build prints only the files it wrote, and --report writes what it removed as JSON.",
      ]);
    });
  });

  it("refuses --pages for build", async () => {
    expect(
      await build("build", "site.css", "--content", "app/views/**/*.html", "-o", "app.css", "--pages", "dist/*.html"),
    ).toBe(2);
    expect(stderr).toEqual([
      'frisket: --pages is for frisket check; run "frisket check --pages <glob>" after the build.',
    ]);
  });

  it("reads the pages a single config names, given no --pages", async () => {
    await writeFile(
      path.join(project, "check-pages.mjs"),
      `export default { stylesheets: [${JSON.stringify(path.join(project, "site.css"))}], pages: ["dist/*.html"] };\n`,
    );

    await writeFile(path.join(project, "dist", "gone.html"), '<p class="unused"></p>');

    expect(await build("check", "--no-scan", "--config", "check-pages.mjs", "--content", "app/views/**/*.html")).toBe(
      1,
    );
    expect(stdout).toContainEqual(expect.stringMatching(/^\.unused \([^)]*\) matches dist\/gone\.html/));
  });

  it("refuses pages that are not a list", async () => {
    await writeFile(
      path.join(project, "check-pages.mjs"),
      `export default { stylesheets: [${JSON.stringify(path.join(project, "site.css"))}], pages: "dist/*.html" };\n`,
    );

    expect(await build("check", "--config", "check-pages.mjs")).toBe(2);
    expect(stderr).toEqual(["frisket: --config check-pages.mjs: pages is not a list of paths or globs."]);
  });

  it("refuses an empty pages list, which would check no page", async () => {
    await writeFile(
      path.join(project, "check-pages.mjs"),
      `export default { stylesheets: [${JSON.stringify(path.join(project, "site.css"))}], pages: [] };\n`,
    );

    expect(await build("check", "--config", "check-pages.mjs", "--pages", "dist/*.html")).toBe(2);
    expect(stderr).toEqual([
      'frisket: --config check-pages.mjs: pages is empty; name the HTML your build wrote, as in pages: ["dist/**/*.html"], or leave it out for --pages.',
    ]);
  });

  it.each([[], ["--pages", " "], ["--pages", "dist/*.html", "--pages", "missing/*.html"]])(
    "requires each --pages glob to name a file (%j)",
    async (...pages) => {
      expect(await build(...args, ...pages)).toBe(2);
      expect(stderr[0]).toContain(pages.length > 2 ? "missing/*.html" : "--pages");
      expect(stdout).toEqual([]);
    },
  );

  it.each(["css-select", "htmlparser2"])("names the install command without %s", async (peer) => {
    vi.doMock(peer, () => {
      throw Object.assign(new Error(`Cannot find package '${peer}'`), { code: "ERR_MODULE_NOT_FOUND" });
    });
    try {
      expect(await build(...args, "--pages", "dist/*.html")).toBe(2);
      expect(stderr[0]).toContain("npm install -D htmlparser2 css-select");
    } finally {
      vi.doUnmock(peer);
    }
  });
});

describe("--watch", () => {
  const WATCHING = "watching for changes; press Ctrl+C to stop.";
  const settled = () => new Promise((resolve) => setTimeout(resolve, 400));
  /* A wait on the watch: one build on a loaded machine takes longer than
     vi.waitFor's default second, which failed a test whose build was
     only slow, so every wait here gives the watch the same five. */
  const WAIT = { timeout: 5000 };
  const builds = () => stdout.filter((line) => line.endsWith(" bytes")).length;
  /* Written whole before the watcher's settle timer can run: an async write
     opens, writes, and closes in separate steps, which a busy machine spreads
     past the settle time, so the file's creation and its text build twice. */
  const writeNow = (file: string, text: string) => writeFileSync(path.join(project, file), text);
  /* Each watch a test starts, stopped after it even when an assertion fails first:
     one left running outlives the project the outer afterEach removes, builds
     again, and reports into the next test's stderr, as it did on CI (#1138). */
  const running: { stop: AbortController; done: Promise<number> }[] = [];

  afterEach(async () => {
    for (const { stop } of running) {
      stop.abort();
    }
    await Promise.allSettled(running.splice(0).map(({ done }) => done));
  });

  async function watching(...argv: string[]) {
    const stop = new AbortController();
    const done = run(["build", ...argv, "--watch"], {
      cwd: project,
      nodeVersion,
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      signal: stop.signal,
    });

    running.push({ stop, done });

    await vi.waitFor(() => expect(stdout).toContain(WATCHING), WAIT);

    return { stop, done };
  }

  it("with no content, builds again for a file the project's walk reads, and not for one .gitignore leaves out", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "tmp"));
    writeNow(".gitignore", "tmp/\n");
    writeNow("site.css", ".btn{color:red}.later{color:blue}");
    const { stop, done } = await watching("site.css", "-o", path.join("static", "app.css"));

    await settled();
    writeNow(path.join("tmp", "page.html"), '<p class="later">x</p>\n');
    await settled();
    expect(builds()).toBe(1);
    writeNow(path.join("app", "views", "show.html"), '<p class="later">x</p>\n');
    await vi.waitFor(async () => expect(await readOutput(path.join("static", "app.css"))).toContain(".later"), WAIT);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("says when each build again ran, how long it took, and which file changed", async () => {
    writeNow(path.join("app", "views", "index.html"), '<p class="btn">x</p>\n');
    const { stop, done } = await watching("--content", "app/views/*.html", "-o", "app.css");

    await settled();
    writeNow(path.join("app", "views", "show.html"), '<p class="primary">x</p>\n');
    await vi.waitFor(() => expect(builds()).toBe(2), WAIT);
    await vi.waitFor(
      () =>
        expect(stdout.at(-1)).toMatch(/^\d\d:\d\d:\d\d built again in \d+ ms, after app\/views\/show\.html changed\.$/),
      WAIT,
    );
    // Printed after the build's own lines, once it knows how long it took.
    expect(stdout.at(-2)).toMatch(/ bytes$/);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("says how many files changed when more than one did", async () => {
    writeNow(path.join("app", "views", "index.html"), '<p class="btn">x</p>\n');
    const { stop, done } = await watching("--content", "app/views/*.html", "-o", "app.css");

    await settled();
    writeNow(path.join("app", "views", "show.html"), '<p class="primary">x</p>\n');
    writeNow(path.join("app", "views", "edit.html"), '<p class="primary">x</p>\n');
    await vi.waitFor(() => expect(stdout.at(-1)).toMatch(/ built again in \d+ ms, after 2 files changed\.$/), WAIT);

    stop.abort();
    expect(await done).toBe(0);
  });

  it("reads again only the files changed since the build before", async () => {
    writeNow(path.join("app", "views", "index.html"), '<p class="btn">x</p>\n');
    const { stop, done } = await watching("--content", "app/views/*.html", "-o", "app.css");

    await settled();
    /* A file changed this close to the build that read it is read again, so
       the clock runs ahead of the files written, once the watch has started. */
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    try {
      writeNow(path.join("app", "views", "show.html"), '<p class="primary">x</p>\n');
      await vi.waitFor(() => expect(builds()).toBe(2), WAIT);
      vi.mocked(readText).mockClear();
      writeNow(path.join("app", "views", "show.html"), '<p class="data-table">x</p>\n');
      await vi.waitFor(async () => expect(await readOutput("app.css")).toContain(".data-table"), WAIT);
    } finally {
      vi.useRealTimers();
    }

    expect(readsOf("show.html")).toBe(1);
    expect(readsOf("index.html")).toBe(0);
    expect(await readOutput("app.css")).toContain(".btn");
    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("reuses settled pages for linked stylesheets and drops what a deleted file showed", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    writeNow("a.css", ".btn{color:red}.later{color:blue}.layout{color:green}");
    writeNow("b.css", ".btn{color:gray}.later{color:yellow}.layout{color:pink}");
    writeNow(
      "layout.html",
      '<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><div class="layout">',
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    try {
      const { stop, done } = await watching("-o", "static");

      await settled();
      vi.mocked(readText).mockClear();
      writeNow("added.html", '<p class="later">');
      await vi.waitFor(() => expect(builds()).toBe(4), WAIT);
      expect(readsOf("layout.html")).toBe(0);
      expect(readsOf("show.html")).toBe(0);
      expect(readsOf("added.html")).toBe(1);
      expect(await readOutput("static/a.css")).toContain(".later{color:blue}");
      expect(await readOutput("static/b.css")).toContain(".later{color:yellow}");

      await rm(path.join(project, "added.html"));
      await vi.waitFor(() => expect(builds()).toBe(6), WAIT);
      const outputs = await Promise.all([readOutput("static/a.css"), readOutput("static/b.css")]);
      for (const css of outputs) {
        expect(css).toContain(".layout");
        expect(css).toContain(".btn");
        expect(css).not.toContain(".later");
      }
      expect(readsOf("layout.html")).toBe(0);
      stop.abort();
      expect(await done).toBe(0);
      expect(stderr).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks a settled page's link again when the stylesheet disappears and comes back", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    writeNow("theme.css", ".btn{color:red}");
    writeNow("layout.html", '<link rel="stylesheet" href="/theme.css">');
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    try {
      const { stop, done } = await watching("-o", "static");

      await settled();
      vi.mocked(readText).mockClear();
      await rm(path.join(project, "theme.css"));
      await vi.waitFor(() => expect(stderr[0]).toContain("no page of the project links"), WAIT);
      expect(await readOutput("static/theme.css")).toContain(".btn{color:red}");
      writeNow("theme.css", ".btn{color:green}");
      await vi.waitFor(async () => expect(await readOutput("static/theme.css")).toContain(".btn{color:green}"), WAIT);
      expect(readsOf("layout.html")).toBe(0);
      stop.abort();
      expect(await done).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("builds each stylesheet a page links again, into its own file, when a page changes", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    writeNow("a.css", ".btn{color:red}.later{color:blue}");
    writeNow("b.css", ".primary{color:green}.later{color:gray}");
    writeNow(
      path.join("app", "views", "layout.html"),
      '<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css">',
    );
    const { stop, done } = await watching("--content", "app/views/**/*.html", "-o", "static");

    await settled();
    writeNow(path.join("app", "views", "show.html"), '<p class="later">x</p>\n');
    await vi.waitFor(async () => {
      expect(await readOutput(path.join("static", "a.css"))).toContain(".later{color:blue}");
      expect(await readOutput(path.join("static", "b.css"))).toContain(".later{color:gray}");
    }, WAIT);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("reads the project once for the first build and once for each build again, for the 3 stylesheets a page links", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    for (const [name, color] of [
      ["a", "blue"],
      ["b", "gray"],
      ["c", "green"],
    ]) {
      writeNow(`${name}.css`, `.btn{color:red}.later{color:${color}}`);
    }
    writeNow(
      path.join("app", "views", "layout.html"),
      ["a", "b", "c"].map((name) => `<link rel="stylesheet" href="/${name}.css">`).join(""),
    );
    const { stop, done } = await watching("-o", "static");

    await settled();
    expect(builds()).toBe(3);
    expect(readsOf("layout.html")).toBe(1);
    vi.mocked(readText).mockClear();
    writeNow(path.join("app", "views", "show.html"), '<p class="later">x</p>\n');
    await vi.waitFor(async () => {
      expect(await readOutput(path.join("static", "a.css"))).toContain(".later{color:blue}");
      expect(await readOutput(path.join("static", "b.css"))).toContain(".later{color:gray}");
      expect(await readOutput(path.join("static", "c.css"))).toContain(".later{color:green}");
    }, WAIT);
    await settled();
    expect(builds()).toBe(6);
    expect(readsOf("layout.html")).toBe(1);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it.each([
    ["a page", "the stylesheets a page links", [], "app/views/show.html", '<p class="later">x</p>\n', ".later{"],
    ["a page", "a stylesheet named", ["css/a.css"], "app/views/show.html", '<p class="later">x</p>\n', ".later{"],
    [
      "a stylesheet a page links",
      "--content in another folder",
      ["--content", "app/views/**/*.html"],
      "css/a.css",
      ".btn{color:green}.later{color:blue}",
      ".btn{color:green}",
    ],
  ])("builds again for %s saved while the first build runs, building %s", async (...row) => {
    const [, , argv, saved, text, shown] = row;
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "css"));
    writeNow(path.join("css", "a.css"), ".btn{color:red}.later{color:blue}");
    writeNow(path.join("app", "views", "layout.html"), '<link rel="stylesheet" href="/css/a.css">');
    // Saved once the first build has read the project and trimmed, before it writes.
    vi.mocked(minify).mockImplementationOnce(async (css) => {
      writeNow(saved, text);

      return { css, notice: undefined };
    });
    const output = argv.length === 1 ? path.join("static", "app.css") : path.join("static", "css", "a.css");
    const { stop, done } = await watching(...argv, "-o", argv.length === 1 ? output : "static");

    await vi.waitFor(async () => expect(await readOutput(output)).toContain(shown), WAIT);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("builds again once for a deleted folder it watches, and sees it when it comes back", async () => {
    const { stop, done } = await watching("--no-scan", "--content", "app/views/**/*.html", "-o", "app.css");
    const again = () => stdout.filter((line) => line.includes("built again") || line.includes("failed to build again"));

    await rm(path.join(project, "app", "views"), { recursive: true, maxRetries: 5 });
    await vi.waitFor(() => expect(again()).toHaveLength(1), WAIT);
    await settled();
    expect(again()).toEqual([expect.stringContaining("failed to build again")]);

    await mkdir(path.join(project, "app", "views"));
    writeNow("app/views/back.html", '<a class="btn">');
    await vi.waitFor(() => expect(again().at(-1)).toContain(" built again"), WAIT);

    stop.abort();
    expect(await done).toBe(0);
  });

  /* Real folders, since only Linux watches each folder inside a watched one. A
     folder nobody may read stands in for one another user owns, such as a
     database container's; root may read every one. */
  describe.skipIf(process.platform === "win32" || process.getuid?.() === 0)("with a folder it cannot read", () => {
    const data = () => path.join(project, "data", "db");

    beforeEach(async () => {
      await rm(path.join(project, "frisket.config.mjs"));
      await mkdir(data(), { recursive: true });
      writeNow("data/db/rows.html", "");
      writeNow(".gitignore", "data/\n");
      writeNow("page.html", '<a class="btn">');
      writeNow("site.css", ".btn{color:red}.card{color:blue}");
    });
    afterEach(async () => {
      await chmod(data(), 0o700);
    });

    const savedPageBuildsAgain = async () => {
      const before = builds();

      writeNow("page.html", '<a class="btn card">');
      await vi.waitFor(() => expect(builds()).toBeGreaterThan(before), WAIT);
      expect(await readOutput("app.css")).toContain(".card");
    };

    it("watches the rest of the project when .gitignore leaves it out", async () => {
      await chmod(data(), 0o000);
      const { stop, done } = await watching("site.css", "-o", "app.css");

      await savedPageBuildsAgain();
      stop.abort();
      expect(await done).toBe(0);
      expect(stderr).toEqual([]);
    });

    it("keeps watching when one it watched can no longer be read", async () => {
      const { stop, done } = await watching("site.css", "-o", "app.css");

      await chmod(data(), 0o000);
      await settled();
      await savedPageBuildsAgain();
      stop.abort();
      expect(await done).toBe(0);
      expect(stderr).toEqual([]);
    });

    it("fails on one the build reads, saying how to leave it out", async () => {
      await rm(path.join(project, ".gitignore"));
      await chmod(data(), 0o000);

      expect(await build("build", "site.css", "-o", "app.css", "--watch")).toBe(2);
      expect(stderr).toEqual(['frisket: cannot read "data/db" (EACCES); fix its permissions or add it to .gitignore.']);
    });
  });

  it("watches no folder for a ! entry, which names no file to read", async () => {
    const { stop, done } = await watching(
      "--content",
      "app/views/**/*.html",
      "--content",
      "!**/*.stories.*",
      "-o",
      "app.css",
    );

    await settled();
    writeNow("notes.html", '<i class="ic-heart"></i>\n');
    await settled();
    expect(builds()).toBe(1);

    stop.abort();
    expect(await done).toBe(0);
  });

  it("builds again when a content file changes, and not when it writes its own output", async () => {
    // The output sits in the folder it watches, so a build that saw its own write would never stop.
    const { stop, done } = await watching("--content", "app/views/**/*.html", "-o", "app/views/app.css");

    await settled();
    expect(builds()).toBe(1);

    writeNow("app/views/new.html", '<i class="ic-heart"></i>\n');
    await vi.waitFor(async () => expect(await readOutput("app/views/app.css")).toContain(".ic-heart{"), WAIT);
    await settled();
    expect(builds()).toBe(2);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("builds once for a save, with its output in a folder inside one it watches", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    writeNow("site.css", ".btn{color:red}.later{color:blue}");
    writeNow("index.html", '<b class="btn">x</b>\n');
    const { stop, done } = await watching("site.css", "--content", "*.html", "-o", "static/app.css");

    await settled();
    expect(builds()).toBe(1);
    writeNow("index.html", '<b class="btn later">x</b>\n');
    await vi.waitFor(async () => expect(await readOutput("static/app.css")).toContain(".later{"), WAIT);
    await settled();
    await settled();
    expect(builds()).toBe(2);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("with --bundle, builds once when an image a kept rule names changes", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "img"));
    writeNow(path.join("img", "dot.png"), "one");
    writeNow("site.css", ".btn{background:url(./img/dot.png)}");
    writeNow("index.html", '<b class="btn">x</b>\n');
    // Its writes land before the watch starts, which builds again for a change it sees as it starts.
    await settled();
    const { stop, done } = await watching("site.css", "--bundle", "--content", "*.html", "-o", "dist/app.css");

    await settled();
    // Under load, Windows can report the folder made above after the first build, which builds once more.
    const first = builds();

    writeNow(path.join("img", "dot.png"), "two");
    await vi.waitFor(async () => expect(await readdir(path.join(project, "dist", "assets"))).toHaveLength(2), WAIT);
    await settled();
    await settled();
    expect(builds()).toBe(first + 1);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("knows its own output in a folder it watches through a link", async () => {
    // A junction on Windows, which needs no administrator, and a link elsewhere.
    await symlink(
      path.join(project, "app", "views"),
      path.join(project, "alias"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const { stop, done } = await watching("--content", "alias/**/*.html", "-o", "app/views/app.css");

    writeNow("app/views/new.html", '<i class="ic-heart"></i>\n');
    await vi.waitFor(async () => expect(await readOutput("app/views/app.css")).toContain(".ic-heart{"), WAIT);
    await settled();
    expect(builds()).toBe(2);

    stop.abort();
    expect(await done).toBe(0);
  });

  it("builds again when a css() stylesheet outside the content changes", async () => {
    const sheet = path.join(root, "vendor", "widgets.css");
    const source = pathToFileURL(path.join(import.meta.dirname, "source.ts")).href;

    await mkdir(path.dirname(sheet));
    await writeFile(sheet, ".btn{color:red}\n");
    await writeFile(
      path.join(project, "sheet.config.mjs"),
      `import { css } from ${JSON.stringify(source)};\nexport default { stylesheets: [css(${JSON.stringify(sheet)})] };\n`,
    );
    const { stop, done } = await watching(
      "--config",
      "sheet.config.mjs",
      "--content",
      "app/views/**/*.html",
      "-o",
      "app.css",
    );

    await writeFile(sheet, ".btn{color:blue}\n");
    await vi.waitFor(async () => expect(await readOutput()).toContain("color:blue"), WAIT);

    stop.abort();
    expect(await done).toBe(0);
  });

  it("builds again when a stylesheet the command names changes, with no config", async () => {
    const sheet = path.join(root, "vendor", "widgets.css");

    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.dirname(sheet));
    await writeFile(sheet, ".btn{color:red}\n");
    const { stop, done } = await watching(sheet, "--content", "app/views/**/*.html", "-o", "app.css");

    await writeFile(sheet, ".btn{color:blue}\n");
    await vi.waitFor(async () => expect(await readOutput()).toContain("color:blue"), WAIT);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("builds again when a file the bundle read changes, one it reaches after a change included", async () => {
    const kit = path.join(project, "node_modules", "kit");
    const extra = path.join(root, "vendor", "extra.css");

    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(kit, { recursive: true });
    await mkdir(path.dirname(extra));
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
    await writeFile(path.join(kit, "kit.css"), ".btn{color:red}\n");
    // With no sources, extra.css is the project's own and trimmed, so it holds a class the page uses.
    await writeFile(extra, ".btn{color:green}\n");
    writeNow(path.join("src", "app.css"), '@import "kit";\n');
    const { stop, done } = await watching(
      "src/app.css",
      "--content",
      "app/views/**/*.html",
      "-o",
      "app.css",
      "--bundle",
    );

    await writeFile(path.join(kit, "kit.css"), ".btn{color:blue}\n");
    await vi.waitFor(async () => expect(await readOutput()).toContain("color:blue"), WAIT);
    writeNow(path.join("src", "app.css"), '@import "kit";@import "../../vendor/extra.css";\n');
    await vi.waitFor(async () => expect(await readOutput()).toContain("color:green"), WAIT);
    await writeFile(extra, ".btn{color:purple}\n");
    await vi.waitFor(async () => expect(await readOutput()).toContain("color:purple"), WAIT);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("builds again when a file a bundled url() names changes, under its new name", async () => {
    const dot = path.join(root, "vendor", "dot.png");
    const named = (bytes: string) => `dot-${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}.png`;

    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.dirname(dot));
    await mkdir(path.join(project, "src"));
    await writeFile(dot, "dot");
    writeNow(path.join("src", "app.css"), ".btn{background:url(../../vendor/dot.png)}\n");
    const { stop, done } = await watching(
      "src/app.css",
      "--content",
      "app/views/**/*.html",
      "-o",
      "app.css",
      "--bundle",
    );

    expect(await readOutput()).toContain(`url(./assets/${named("dot")})`);
    await writeFile(dot, "a bigger dot");
    await vi.waitFor(async () => expect(await readOutput()).toContain(`url(./assets/${named("a bigger dot")})`), WAIT);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("prints a failed build's error, keeps the last stylesheet, and keeps watching", async () => {
    const { stop, done } = await watching("--content", "app/views/*.html", "-o", "app.css");
    const page = path.join(project, "app", "views", "show.html");

    await rm(page);
    await vi.waitFor(
      () => expect(stderr.join("\n")).toMatch(/^frisket: --content "app\/views\/\*\.html" matches no file/),
      WAIT,
    );
    expect(await readOutput()).toContain(".btn{");
    await vi.waitFor(
      () => expect(stdout.at(-1)).toMatch(/ failed to build again in \d+ ms, after app\/views\/show\.html changed\.$/),
      WAIT,
    );

    await writeFile(page, '<i class="data-table"></i>\n');
    await vi.waitFor(async () => expect(await readOutput()).toContain(".data-table{"), WAIT);

    stop.abort();
    expect(await done).toBe(0);
  });

  it("asks for a restart when the config changes, rather than build with the one it loaded", async () => {
    const { stop, done } = await watching("--content", "app/views/**/*.html", "-o", "app.css");

    await writeFile(path.join(project, "frisket.config.mjs"), `${CONFIG}\n// edited\n`);
    await vi.waitFor(
      () => expect(stderr).toContain("frisket: frisket.config.mjs changed; restart the command to use it."),
      WAIT,
    );

    stop.abort();
    expect(await done).toBe(0);
    expect(builds()).toBe(1);
  });

  it("exits with 2 when the first build fails, without watching", async () => {
    expect(await build("build", "--content", "missing/*.html", "-o", "app.css", "--watch")).toBe(2);
    expect(stdout).toEqual([]);
  });
});

describe("build()", () => {
  async function sourcesOf(name: string): Promise<NonNullable<Parameters<typeof buildCss>[0]["presets"]>> {
    const { fixture } = (await import(pathToFileURL(path.join(project, "fixtures.mjs")).href)) as {
      fixture: (
        name: string,
        classes: string[],
        layer: string,
      ) => NonNullable<Parameters<typeof buildCss>[0]["presets"]>[number];
    };

    return [fixture(name, ["btn", "primary", "px-1"], "components")];
  }

  it("returns the stylesheet the command writes, and writes no file", async () => {
    const { css } = await buildCss(
      { scan: false, dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: project, content: ["app/views/**/*.html"] },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.btn{--api:1}.primary{--api:1}}`);
    expect(await readdir(project)).not.toContain("app.css");
  });

  it("reads a file with the reader languages maps its ending to, waiting for one that returns a promise", async () => {
    // A reader as a project would write over a Pug parser: here, the classes of the first tag.
    const pug = async (text: string) => ({
      classes: [text.split(" ")[0]!.split(".").slice(1).join(" ")],
      elements: [text.split(".")[0]!],
      ids: [],
      attributes: [],
    });
    const { css } = await buildCss(
      { scan: false, dropUnreferenced: false, presets: await sourcesOf("api"), languages: { ".pug": pug } },
      { cwd: project, files: [{ path: "views/page.pug", text: "p.primary Save the btn" }] },
    );

    // Read as words, `btn` in the text would keep its rule too.
    expect(css).toBe(`/*! frisket */\n@layer components{.primary{--api:1}}`);
  });

  it("returns what the command would print on stderr as notices", async () => {
    vi.mocked(minify).mockImplementationOnce(async (css) => ({
      css,
      notice: NOT_MINIFIED,
    }));

    const { notices } = await buildCss(
      { presets: await sourcesOf("api") },
      { cwd: project, content: ["app/views/**/*.html"] },
    );

    expect(notices).toEqual([NOT_MINIFIED]);
  });

  it("reports each open block before trimming, alongside the minifier notice", async () => {
    vi.mocked(minify).mockImplementationOnce(async (css) => ({ css, notice: NOT_MINIFIED }));

    const text = '/* } */\r\n.a{content:"{";background:url("}")}\r\n@media print {\r\n.gone {color:red';
    const { notices } = await buildCss(
      { stylesheets: [cssFile("src/widgets.css", { text })] },
      { files: [{ path: "index.html", text: "<p></p>" }] },
    );

    expect(notices).toEqual([
      "src/widgets.css:3: a block opened here is never closed; frisket closed it at the end of the file.",
      "src/widgets.css:4: a block opened here is never closed; frisket closed it at the end of the file.",
      NOT_MINIFIED,
    ]);
  });

  it("reads the configuration's content beside its own, and formats with minify: false", async () => {
    await writeFile(path.join(project, "extra.html"), '<i class="px-1"></i>\n');

    const { css } = await buildCss(
      { dropUnreferenced: false, presets: await sourcesOf("api"), content: ["extra.html"] },
      { cwd: project, content: ["app/views/**/*.html"], minify: false },
    );

    expect(css).toContain(".px-1 {");
    expect(css).toContain(".btn {");
  });

  it("never reads its output for classes", async () => {
    await writeFile(path.join(project, "app", "views", "built.html"), '<i class="px-1"></i>\n');

    const { css } = await buildCss(
      { scan: false, presets: await sourcesOf("api") },
      {
        cwd: project,
        content: ["app/views/**/*.html"],
        output: "app/views/built.html",
      },
    );

    expect(css).not.toContain("px-1");
  });

  it("never reads the configuration's report for classes, as the command does not", async () => {
    // The config file names px-1 too, and the build reads the project.
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(path.join(project, "report.json"), '{"selectors":[{"selector":".px-1"}]}\n');

    const { css } = await buildCss(
      { dropUnreferenced: false, presets: await sourcesOf("api"), report: "report.json" },
      { cwd: project },
    );

    expect(css).toContain(".btn");
    expect(css).not.toContain("px-1");
  });

  it("returns what it removed and why, though the configuration names no report", async () => {
    await writeFile(path.join(project, "widgets.css"), ".btn{color:red}.gone{color:blue}table td{margin:0}\n");
    const { css: cssOf } = await import("./source.ts");

    const { css, report } = await buildCss(
      { stylesheets: [cssOf(path.join(project, "widgets.css"))] },
      { cwd: project, content: ["app/views/**/*.html"] },
    );

    expect(css).toContain(".btn{color:red}");
    expect(report).toEqual({
      frisket: "report",
      summary: "Dropped 2 selectors.",
      selectors: [
        {
          source: slashed(path.join(project, "widgets.css")),
          selector: ".gone",
          missing: [".gone"],
        },
        {
          source: slashed(path.join(project, "widgets.css")),
          selector: "table td",
          missing: ["table", "td"],
        },
      ],
      unreferenced: [],
      kept: [
        {
          source: slashed(path.join(project, "widgets.css")),
          selector: ".btn",
          keptBy: null,
          names: [{ name: ".btn", reason: "from app/views/show.html and 1 more file" }],
        },
      ],
    });
    expect(await readdir(project)).not.toContain("frisket-report.json");
  });

  it("reports every name a selector lacks, its classes and elements alike", async () => {
    await writeFile(path.join(project, "widgets.css"), "table.card{color:red}aside.btn{color:blue}\n");
    const { css: cssOf } = await import("./source.ts");
    const stylesheets = [cssOf(path.join(project, "widgets.css"))];

    const { report } = await buildCss({ stylesheets }, { cwd: project, content: ["app/views/**/*.html"] });
    const { report: kept } = await buildCss(
      { stylesheets, keep: [".card"] },
      { cwd: project, content: ["app/views/**/*.html"] },
    );

    expect(report.selectors.map(({ selector, missing }) => [selector, missing])).toEqual([
      ["table.card", ["table", ".card"]],
      ["aside.btn", ["aside"]],
    ]);
    expect(kept.selectors.map(({ selector, missing }) => [selector, missing])).toEqual([
      ["table.card", ["table"]],
      ["aside.btn", ["aside"]],
    ]);
  });

  it("reads the files it is given as text, each by the language its path names, with no content", async () => {
    const { css } = await buildCss(
      { scan: false, dropUnreferenced: false, presets: await sourcesOf("api") },
      {
        cwd: project,
        files: [
          { path: "views/page.html", text: '<b class="btn">' },
          { path: "widget.ts", text: 'el.classList.add("px-1"); // primary' },
        ],
      },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.btn{--api:1}.px-1{--api:1}}`);
  });

  it("reads the files it is given beside its content", async () => {
    const { css } = await buildCss(
      { dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: project, content: ["app/views/**/*.html"], files: [{ path: "x.html", text: '<i class="px-1">' }] },
    );

    expect(css).toContain(".px-1{");
    expect(css).toContain(".btn{");
  });

  it("trims a stylesheet given as text, from text alone", async () => {
    const { css: cssOf } = await import("./source.ts");

    const { css } = await buildCss(
      { stylesheets: [cssOf(path.join(project, "in-memory.css"), { text: ".btn{color:red}.gone{color:blue}" })] },
      { cwd: project, files: [{ path: "page.html", text: '<b class="btn">' }] },
    );

    expect(css).toBe("/*! frisket */\n.btn{color:red}");
  });

  it.each([
    ["files alone", undefined, ":root{}"],
    ["files with scan: true", true, ":root{--read:0}"],
  ])(
    "reads the packages the files import, for what they read, only when it reads the project: %s",
    async (_, scan, kept) => {
      const { css: cssOf } = await import("./source.ts");
      const folder = path.join(project, "node_modules", "swiper");

      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "swiper.css"), ".swiper{color:var(--read)}");

      const { css } = await buildCss(
        {
          stylesheets: [cssOf(path.join(project, "in-memory.css"), { text: ".btn{color:red}:root{--read:0}" })],
          ...(scan !== undefined && { scan }),
        },
        {
          cwd: project,
          files: [{ path: "main.js", text: 'import "swiper/swiper.css"; el.className = "btn";' }],
        },
      );

      expect(css).toBe(`/*! frisket */\n.btn{color:red}${kept === ":root{}" ? "" : kept}`);
    },
  );

  it("reads a path in stylesheets as the stylesheet css() names", async () => {
    const file = path.join(project, "widgets.css");
    await writeFile(file, ".btn{color:red}.gone{color:blue}");

    const { css } = await buildCss(
      { stylesheets: [file] },
      { cwd: project, files: [{ path: "page.html", text: '<b class="btn">' }] },
    );

    expect(css).toBe("/*! frisket */\n.btn{color:red}");
  });

  it("lists each stylesheet a glob in stylesheets matches, in path order, and a file whose name holds brackets as itself", async () => {
    await mkdir(path.join(project, "styles", "[slug]"), { recursive: true });
    await writeFile(path.join(project, "styles", "b.css"), ".btn{color:red}.gone-b{color:red}");
    await writeFile(path.join(project, "styles", "a.css"), ".btn{color:blue}.gone-a{color:blue}");
    await writeFile(path.join(project, "styles", "[slug]", "page.css"), ".btn{color:green}");
    const cwd = process.cwd();
    process.chdir(project);

    try {
      const files = [{ path: "page.html", text: '<b class="btn">' }];
      const { css } = await buildCss({ stylesheets: ["styles/*.css"] }, { cwd: project, files });
      const { css: bracketed } = await buildCss({ stylesheets: ["styles/[slug]/page.css"] }, { cwd: project, files });

      expect(css).toBe("/*! frisket */\n.btn{color:blue}.btn{color:red}");
      expect(bracketed).toBe("/*! frisket */\n.btn{color:green}");
      await expect(buildCss({ stylesheets: ["styles/*.scss"] }, { cwd: project, files })).rejects.toThrow(
        `stylesheets "styles/*.scss" matches no file in ${slashed(project)};`,
      );
      await writeFile(path.join(project, "styles", "b.scss"), "$tone: red;\n.btn { color: $tone; }\n");
      await expect(buildCss({ stylesheets: ["styles/*.scss"] }, { cwd: project, files })).rejects.toThrow(
        "css(styles/b.scss): the frisket command and build() compile no Sass, Less, or Stylus;",
      );
    } finally {
      process.chdir(cwd);
    }
  });

  describe("a configuration the command shares", () => {
    beforeEach(async () => {
      await mkdir(path.join(project, "src"));
      await writeFile(path.join(project, "src", "app.css"), ".btn{background:url(./img.png)}.gone{color:red}");
    });

    // Builds from the folder above the project, as a script that is not run from its root does.
    async function fromAbove(config: Parameters<typeof buildCss>[0], options: Parameters<typeof buildCss>[1]) {
      const cwd = process.cwd();
      process.chdir(root);

      try {
        return (await buildCss(config, options)).css;
      } finally {
        process.chdir(cwd);
      }
    }

    it("takes the configuration's output, so each url() reaches its file from there", async () => {
      const { css } = await buildCss(
        { stylesheets: [cssFile(path.join(project, "src", "app.css"))], output: "static/app.css" },
        { cwd: project, content: ["app/views/**/*.html"] },
      );

      expect(css).toBe("/*! frisket */\n.btn{background:url(../src/img.png)}");
    });

    it("takes its own output over the configuration's", async () => {
      const { css } = await buildCss(
        { stylesheets: [cssFile(path.join(project, "src", "app.css"))], output: "static/app.css" },
        { cwd: project, content: ["app/views/**/*.html"], output: "app.css" },
      );

      expect(css).toBe("/*! frisket */\n.btn{background:url(./src/img.png)}");
    });

    it.each(["static/", "static\\"])(
      "refuses an output of %j, given or in the configuration, which names a folder",
      async (output) => {
        const stylesheets = [cssFile(path.join(project, "src", "app.css"))];
        const refused = new TypeError(
          `build(): output ${output} is a folder, not a file; name the stylesheet's file, as ${output}app.css.`,
        );

        await expect(
          buildCss({ stylesheets, output }, { cwd: project, content: ["app/views/**/*.html"] }),
        ).rejects.toThrow(refused);
        await expect(
          buildCss({ stylesheets }, { cwd: project, content: ["app/views/**/*.html"], output }),
        ).rejects.toThrow(refused);
      },
    );

    it.each(["src/app.css", "./src/app.css", "src/*.css"])(
      "reads %s in stylesheets from cwd, as it reads content",
      async (entry) => {
        const css = await fromAbove(
          { stylesheets: [entry], content: ["app/views/**/*.html"], output: "static/app.css" },
          { cwd: "project" },
        );

        expect(css).toBe("/*! frisket */\n.btn{background:url(../src/img.png)}");
      },
    );

    it("reads a css() path from cwd, as it reads a path in stylesheets", async () => {
      const css = await fromAbove(
        { stylesheets: [cssFile("src/app.css")], content: ["app/views/**/*.html"], output: "static/app.css" },
        { cwd: "project" },
      );

      expect(css).toBe("/*! frisket */\n.btn{background:url(../src/img.png)}");
    });

    it("names a path in stylesheets read from cwd by its path from the working directory, when it cannot read it", async () => {
      await expect(
        fromAbove({ stylesheets: ["src/missing.css"] }, { cwd: "project", content: ["app/views/**/*.html"] }),
      ).rejects.toThrow(/^cannot read project\/src\/missing\.css: /);
    });
  });

  describe("a config file in another folder", () => {
    // A config in `web`, run from the project's root, as a workspace's script run from the top does.
    beforeEach(async () => {
      await mkdir(path.join(project, "web", "src"), { recursive: true });
      await mkdir(path.join(project, "web", "pages"), { recursive: true });
      await writeFile(path.join(project, "web", "src", "app.css"), ".btn{color:red}.gone{color:blue}");
      await writeFile(path.join(project, "web", "src", "more.css"), ".primary{color:green}.lost{color:gray}");
      await writeFile(path.join(project, "web", "pages", "index.html"), '<p class="btn primary"></p>\n');
      await writeFile(
        path.join(project, "web", "frisket.config.mjs"),
        `import { css } from ${JSON.stringify(pathToFileURL(path.resolve("src/index.ts")).href)};
export default { stylesheets: ["./src/app.css", css("src/more.css")], content: ["pages/*.html", "!pages/skip.html"], scan: false, output: "dist/app.css", report: "dist/report.json" };
`,
      );
    });

    it("reads each relative path of the config from its folder", async () => {
      expect(await build("build", "--config", "web/frisket.config.mjs", "--no-minify")).toBe(0);

      expect(stderr).toEqual([]);
      expect(await readFile(path.join(project, "web", "dist", "app.css"), "utf8")).toBe(
        "/*! frisket */\n.btn {\n  color: red;\n}\n.primary {\n  color: green;\n}\n",
      );
      expect(JSON.parse(await readFile(path.join(project, "web", "dist", "report.json"), "utf8"))).toMatchObject({
        frisket: "report",
      });
    });

    it("reads the command line's paths from the folder it runs in", async () => {
      expect(
        await build("build", "--config", "web/frisket.config.mjs", "--content", "app/views/*.html", "-o", "out.css"),
      ).toBe(0);

      expect(await readFile(path.join(project, "out.css"), "utf8")).toBe(
        "/*! frisket */\n.btn{color:red}.primary{color:green}",
      );
    });

    it("reads its pages from its folder, for check", async () => {
      await writeFile(
        path.join(project, "web", "check.config.mjs"),
        `export default { stylesheets: ["./src/app.css"], content: ["../app/views/*.html"], scan: false, pages: ["pages/*.html"] };\n`,
      );

      expect(await build("check", "--config", "web/check.config.mjs")).toBe(0);
      expect(stdout).toEqual(["Checked 1 page: 0 removed selectors match an element."]);
    });
  });

  it("writes a listed stylesheet an import reaches by its package's name there, once", async () => {
    const kit = path.join(project, "node_modules", "kit");
    await mkdir(kit, { recursive: true });
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
    await writeFile(path.join(kit, "kit.css"), ".btn{color:red}.unused{color:blue}");
    await writeFile(path.join(project, "src", "app.css"), '@import "kit";.card{padding:0}');

    const { css } = await buildCss(
      { stylesheets: [cssFile(path.join(kit, "kit.css")), cssFile(path.join(project, "src", "app.css"))] },
      { cwd: project, files: [{ path: "page.html", text: '<b class="btn card">' }], output: "dist/app.css" },
    );

    expect(css).toBe("/*! frisket */\n.btn{color:red}.card{padding:0}");
  });

  it("writes a preset where a listed stylesheet imports it, once, though presets come first", async () => {
    const [kit] = await sourcesOf("kit");
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "app.css"), '@import "kit";@import "~kit";.card{padding:0}');
    const app = cssFile(path.join(project, "src", "app.css"));
    const files = [{ path: "page.html", text: '<b class="btn card">' }];

    const { css } = await buildCss(
      { scan: false, dropUnreferenced: false, presets: [kit!], stylesheets: [app] },
      { cwd: project, files, output: "dist/app.css" },
    );

    // The dropped first copy names its layer where it stood.
    expect(css).toBe("/*! frisket */\n@layer components;@layer components{.btn{--kit:1}}.card{padding:0}");
  });

  it("writes a package's source where a listed stylesheet imports it through Parcel's npm:", async () => {
    const [kit] = await sourcesOf("kit");
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "app.css"), '@import "npm:kit";.card{padding:0}');

    const { css } = await buildCss(
      {
        scan: false,
        dropUnreferenced: false,
        presets: [kit!],
        stylesheets: [cssFile(path.join(project, "src", "app.css"))],
      },
      { cwd: project, files: [{ path: "page.html", text: '<b class="btn card">' }], output: "dist/app.css" },
    );

    expect(css).toBe("/*! frisket */\n@layer components{.btn{--kit:1}}.card{padding:0}");
  });

  it("writes a listed stylesheet an import reaches through Parcel's npm: there", async () => {
    const kit = path.join(project, "node_modules", "kit");
    await mkdir(kit, { recursive: true });
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
    await writeFile(path.join(kit, "kit.css"), ".btn{color:red}.unused{color:blue}");
    await writeFile(path.join(project, "src", "app.css"), '@import "npm:kit/kit.css";.card{padding:0}');

    const { css } = await buildCss(
      { stylesheets: [cssFile(path.join(project, "src", "app.css")), cssFile(path.join(kit, "kit.css"))] },
      { cwd: project, files: [{ path: "page.html", text: '<b class="btn card">' }], output: "dist/app.css" },
    );

    expect(css).toBe("/*! frisket */\n.btn{color:red}.card{padding:0}");
  });

  it("wraps a listed stylesheet in the conditions of the import that reaches it, as a browser applies them", async () => {
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "vendor.css"), "@layer a, b;.btn{color:red}.unused{color:blue}");
    const files = [{ path: "page.html", text: '<b class="btn card">' }];
    const built: string[] = [];

    for (const imported of [
      '"./vendor.css" layer(vendor)',
      "url(./vendor.css) layer supports(display: grid) screen and (min-width: 40em)",
      "'./vendor.css' print",
      '"./vendor.css" supports((display: grid) and (gap: 1rem))',
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one import at a time, rewriting the same file
      await writeFile(path.join(project, "src", "app.css"), `@import ${imported};.card{padding:0}`);
      const stylesheets = [
        cssFile(path.join(project, "src", "vendor.css")),
        cssFile(path.join(project, "src", "app.css")),
      ];

      // oxlint-disable-next-line no-await-in-loop -- as above
      built.push((await buildCss({ stylesheets }, { cwd: project, files })).css);
    }

    expect(built).toEqual([
      "/*! frisket */\n@layer vendor{@layer a, b;.btn{color:red}}.card{padding:0}",
      "/*! frisket */\n@media screen and (min-width: 40em){@supports (display: grid){@layer{@layer a, b;.btn{color:red}}}}.card{padding:0}",
      "/*! frisket */\n@media print{@layer a, b;.btn{color:red}}.card{padding:0}",
      "/*! frisket */\n@supports ((display: grid) and (gap: 1rem)){@layer a, b;.btn{color:red}}.card{padding:0}",
    ]);
  });

  it("refuses conditions on an import of a listed stylesheet that keeps an @import, which cannot stand in a block", async () => {
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "vendor.css"), '@import "./reset.css";.btn{color:red}');
    await writeFile(path.join(project, "src", "app.css"), '@import "./vendor.css" layer(vendor);.card{padding:0}');
    const [vendor, app] = ["vendor.css", "app.css"].map((name) => path.join(project, "src", name));

    await expect(
      buildCss(
        { stylesheets: [cssFile(vendor!), cssFile(app!)] },
        { cwd: project, files: [{ path: "page.html", text: '<b class="btn card">' }] },
      ),
    ).rejects.toThrow(
      `${slashed(app!)}: @import "./vendor.css" has conditions (layer(vendor)), which frisket cannot write around the @import "./reset.css" in ${slashed(vendor!)}; list that file in stylesheets too, or import "./vendor.css" plainly.`,
    );
  });

  it("refuses an import a package's source replaces with conditions, which would nest the layers it declares", async () => {
    const [kit] = await sourcesOf("kit");
    await mkdir(path.join(project, "src"));
    await writeFile(path.join(project, "src", "app.css"), '@import "kit" layer(vendor);.card{padding:0}');

    await expect(
      buildCss(
        { presets: [kit!], stylesheets: [cssFile(path.join(project, "src", "app.css"))] },
        { cwd: project, files: [{ path: "page.html", text: '<b class="btn card">' }] },
      ),
    ).rejects.toThrow(
      `${slashed(path.join(project, "src", "app.css"))}: @import "kit" has conditions (layer(vendor)), which frisket cannot keep; import it plainly.`,
    );
  });

  describe("a CSS module", () => {
    const BUTTON = ".primary{color:red}.ghost{color:blue}.icon-only{color:green}";

    async function trimmed(files: Record<string, string>, module = BUTTON, extra: string[] = []): Promise<string> {
      const file = path.join(project, "src", "Button.module.css");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, module);
      const { css } = await buildCss(
        { scan: false, stylesheets: [file, ...extra.map((name) => path.join(project, "src", name))] },
        { cwd: project, files: Object.entries(files).map(([name, text]) => ({ path: name, text })) },
      );

      return css.replace("/*! frisket */\n", "");
    }

    it("keeps the classes the files that import it read, whatever other files show", async () => {
      expect(
        await trimmed({
          "src/Button.jsx":
            'import styles from "./Button.module.css";\nexport const b = <b className={styles.primary} />;',
          "src/page.html": '<p class="ghost">',
        }),
      ).toBe(".primary{color:red}");
    });

    it("keeps a class read in camelCase, by a quoted key, by destructuring, or as a named import", async () => {
      const imports = {
        "src/a.js": 'import s from "./Button.module.css"; s.iconOnly;',
        "src/b.js": 'import s from "../src/Button.module.css"; s["ghost"];',
        "src/c.js": 'import { primary } from "@/components/Button.module.css";',
      };

      expect(await trimmed(imports)).toBe(BUTTON);
      expect(await trimmed({ "src/d.js": 'import s from "./Button.module.css"; const { ghost: g } = s;' })).toBe(
        ".ghost{color:blue}",
      );
    });

    it.each([
      'import s from "./Button.module.css"; s[name];',
      'import s from "./Button.module.css"; render(s);',
      'import s from "./Button.module.css"; export default s;',
      'import s from "./Button.module.css"; const { ...rest } = s;',
      "import s from './Button.module.css'; import(`./Button.module.css`);",
      'import * as s from "./Button.module.css"; s.primary;',
      'export { default } from "./Button.module.css";',
    ])("keeps every class when a file uses the object some other way: %s", async (code) => {
      expect(await trimmed({ "src/a.js": code })).toBe(BUTTON);
    });

    it("is judged against the whole project when no file imports it", async () => {
      expect(await trimmed({ "src/page.html": '<p class="ghost">' })).toBe(".ghost{color:blue}");
    });

    it("keeps what a kept class composes, in its own module and in the module it names", async () => {
      await mkdir(path.join(project, "src"), { recursive: true });
      await writeFile(path.join(project, "src", "base.module.css"), ".base{margin:0}.unused{margin:1px}");

      expect(
        await trimmed(
          { "src/a.js": 'import s from "./Button.module.css"; s.primary;' },
          '.primary{composes:ghost;composes:base from "./base.module.css";color:red}.ghost{color:blue}.icon-only{color:green}',
          ["base.module.css"],
        ),
      ).toBe(
        '.primary{composes:ghost;composes:base from "./base.module.css";color:red}.ghost{color:blue}.base{margin:0}',
      );
    });

    it("judges a module no file imports against the whole project, with what another module composes from it", async () => {
      await mkdir(path.join(project, "src"), { recursive: true });
      await writeFile(
        path.join(project, "src", "base.module.css"),
        ".base{margin:0}.shown{margin:1px}.unused{margin:2px}",
      );

      expect(
        await trimmed(
          { "src/a.js": 'import s from "./Button.module.css"; s.primary;', "src/page.html": '<p class="shown">' },
          '.primary{color:red}.ghost{composes:base from "./base.module.css"}',
          ["base.module.css"],
        ),
      ).toBe(".primary{color:red}.base{margin:0}.shown{margin:1px}");
    });

    it("judges a :global class, an element, and the keep list against the whole project", async () => {
      const module =
        ":global(.dark) .primary{color:red}.ghost :global(.wide){color:blue}.icon-only{color:green}table{color:navy}";
      const file = path.join(project, "src", "Button.module.css");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, module);
      const { css } = await buildCss(
        { stylesheets: [file], keep: [".icon-only"] },
        {
          cwd: project,
          files: [
            { path: "src/a.js", text: 'import s from "./Button.module.css"; s.primary;' },
            { path: "src/page.html", text: '<body class="dark"><p class="wide">' },
          ],
        },
      );

      expect(css).toBe("/*! frisket */\n:global(.dark) .primary{color:red}.icon-only{color:green}");
    });
  });

  it("keeps a class whose name holds brackets, parentheses, `!`, `@`, or a letter outside ASCII", async () => {
    const { css: cssOf } = await import("./source.ts");
    const text = String.raw`.w-\[calc\(100\%-2rem\)\]{a:1}.bg-\(--brand\){a:2}.\!mt-0{a:3}.\@lg\:flex{a:4}.café{a:5}.\[\&\>svg\]\:size-4>svg{a:6}.gone-\[1px\]{a:7}`;

    const { css } = await buildCss(
      { stylesheets: [cssOf(path.join(project, "in-memory.css"), { text })] },
      {
        cwd: project,
        files: [
          { path: "page.html", text: '<b class="w-[calc(100%-2rem)] bg-(--brand) !mt-0 @lg:flex café">' },
          { path: "icon.tsx", text: 'export const I = () => <span className="[&>svg]:size-4"><svg /></span>;' },
        ],
      },
    );

    expect(css).not.toContain("gone");
    expect(css.match(/\{a:\d\}/g)).toEqual(["{a:1}", "{a:2}", "{a:3}", "{a:4}", "{a:5}", "{a:6}"]);
  });

  it.each([
    [[{ path: "", text: "" }], "build(): files[0] needs a path, the file's name, which picks how its text is read."],
    [[{ path: "a.html" }], "build(): files[0] needs a text, the file's content as a string."],
    [{ path: "a.html", text: "" }, "build(): files is not a list of { path, text }."],
  ])("refuses files of %j", async (files, message) => {
    await expect(
      buildCss({ presets: await sourcesOf("api") }, { cwd: project, files: files as never }),
    ).rejects.toThrow(new TypeError(message));
  });

  it("reads the project from cwd with neither content nor files", async () => {
    const { css } = await buildCss(
      { dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: path.join(project, "app") },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.btn{--api:1}.primary{--api:1}}`);
  });

  it("given files, reads only those and content, not the project", async () => {
    await writeFile(path.join(project, "app", "extra.html"), '<i class="px-1"></i>\n');

    const { css } = await buildCss(
      { dropUnreferenced: false, presets: await sourcesOf("api") },
      {
        cwd: path.join(project, "app"),
        content: ["extra.html"],
        files: [{ path: "page.html", text: '<b class="btn">' }],
      },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.btn{--api:1}.px-1{--api:1}}`);
  });

  it("given an empty files array, reads content alone, not the project", async () => {
    await writeFile(path.join(project, "app", "extra.html"), '<i class="px-1"></i>\n');

    const { css } = await buildCss(
      { dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: path.join(project, "app"), content: ["extra.html"], files: [] },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.px-1{--api:1}}`);
  });

  it("given an empty files array and no content, fails rather than reading the project", async () => {
    await expect(
      buildCss({ presets: await sourcesOf("api") }, { cwd: path.join(project, "app"), files: [] }),
    ).rejects.toThrow(
      new Error(
        "build(): files is empty and no content is given, so there is nothing to read; pass the files, or leave files out to read the files under cwd.",
      ),
    );
  });

  it("given files and scan: true, reads them beside the project", async () => {
    const { css } = await buildCss(
      { scan: true, dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: path.join(project, "app"), files: [{ path: "extra.html", text: '<b class="px-1">' }] },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.btn{--api:1}.primary{--api:1}.px-1{--api:1}}`);
  });

  it.each([
    ["the project", { scan: true }, {}],
    ["content", {}, { content: ["views/show.html"] }],
  ])("reads a file held in memory in place of the same file in %s", async (_, config, given) => {
    const { css } = await buildCss(
      { ...config, dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: path.join(project, "app"), ...given, files: [{ path: "views/show.html", text: '<b class="px-1">' }] },
    );

    expect(css).not.toContain(".primary");
    expect(css).toContain(".px-1");
  });

  it("with scan: false, fails with neither content nor files", async () => {
    await expect(
      buildCss({ scan: false, presets: await sourcesOf("api") }, { cwd: project, files: [] }),
    ).rejects.toThrow(
      new Error(
        'build(): scan is false, so only content and files are read, and neither is given; pass them, as in build(config, { content: ["src/**/*.html"] }).',
      ),
    );
  });

  it("with scan: false, reads only the files it is given", async () => {
    const { css } = await buildCss(
      { scan: false, dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: project, files: [{ path: "extra.html", text: '<b class="px-1">' }] },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.px-1{--api:1}}`);
  });

  it("fails on a content entry that matches no file", async () => {
    await expect(
      buildCss({ presets: await sourcesOf("api") }, { cwd: project, content: ["missing/**/*.html"] }),
    ).rejects.toThrow(/missing\/\*\*\/\*\.html/);
  });

  it.each([
    [{ content: ["app/views/**/*.html"], minfy: false }, 'build(): unknown option "minfy"; did you mean "minify"?'],
    [
      { Content: ["app/views/**/*.html"], files: [{ path: "x.html", text: "<i>" }] },
      'build(): unknown option "Content"; did you mean "content"?',
    ],
    [
      { content: ["app/views/**/*.html"], purge: true },
      'build(): unknown option "purge"; build() takes content, files, cwd, output, and minify.',
    ],
  ])("refuses the unknown option of %j", async (options, message) => {
    await expect(buildCss({ presets: await sourcesOf("api") }, { cwd: project, ...options } as never)).rejects.toThrow(
      new TypeError(message),
    );
  });

  it("refuses an unknown option before it reads a file the configuration names", async () => {
    await expect(
      buildCss({ stylesheets: ["missing/*.css"] }, { cwd: project, contnt: ["app/views/**/*.html"] } as never),
    ).rejects.toThrow(new TypeError('build(): unknown option "contnt"; did you mean "content"?'));
  });

  it("takes an option it knows given as undefined", async () => {
    const { css } = await buildCss(
      { scan: false, dropUnreferenced: false, presets: await sourcesOf("api") },
      { cwd: project, content: ["app/views/**/*.html"], files: undefined, output: undefined, minify: undefined },
    );

    expect(css).toBe(`/*! frisket */\n@layer components{.btn{--api:1}.primary{--api:1}}`);
  });

  it.each([
    ["the configuration's content", ["app/views/**/*.html", ""], undefined],
    ["its own content", undefined, [""]],
    ["its own content, beside a file", undefined, ["app/views/**/*.html", "  "]],
  ])("fails on an empty entry in %s, naming content", async (_, content, given) => {
    await expect(
      buildCss({ presets: await sourcesOf("api"), content }, { cwd: project, content: given }),
    ).rejects.toThrow(new Error("build(): content holds an empty entry; remove it or name a path or glob."));
  });

  it("checks the configuration it is given", async () => {
    await expect(buildCss({} as never, { cwd: project, content: ["app/views/**/*.html"] })).rejects.toThrow(
      /^build\(\)/,
    );
  });

  it("fails on a key no configuration holds", async () => {
    await expect(
      buildCss({ presets: await sourcesOf("api"), dropUnrefrenced: true } as never, {
        cwd: project,
        content: ["app/views/**/*.html"],
      }),
    ).rejects.toThrow('build(): unknown key "dropUnrefrenced"; did you mean "dropUnreferenced"?');
  });
});

describe("reading the project", () => {
  beforeEach(async () => {
    await rm(path.join(project, "frisket.config.mjs"));
  });

  it("reads the project as the plugins do: not .gitignore's files, node_modules, stylesheets, binaries, the output, or the report", async () => {
    await writeFile(path.join(project, ".gitignore"), "tmp/\n");
    await mkdir(path.join(project, "tmp"));
    await writeFile(path.join(project, "tmp", "page.html"), '<p class="hidden-away">x</p>\n');
    await mkdir(path.join(project, "node_modules", "kit"), { recursive: true });
    await writeFile(path.join(project, "node_modules", "kit", "page.html"), '<p class="vendored">x</p>\n');
    await writeFile(path.join(project, "app", "main.js"), 'button.classList.add("scripted");\n');
    await writeFile(path.join(project, "app", "theme.css"), ".x{border:1px solid}\n");
    await writeFile(path.join(project, "app", "logo.png"), "\0\0pictured");
    await writeFile(
      path.join(project, "site.css"),
      ".btn{color:red}.scripted{color:blue}.hidden-away{color:green}.vendored{color:gray}.solid{color:black}.pictured{color:pink}",
    );
    await writeFile(
      path.join(project, "walk.config.mjs"),
      `export default { stylesheets: [${JSON.stringify(path.join(project, "site.css"))}], output: "static/app.css", report: "frisket-report.json" };\n`,
    );

    expect(await build("build", "--config", "walk.config.mjs")).toBe(0);
    // The report the first build wrote names each selector it removed, which would keep them all.
    expect(await build("build", "--config", "walk.config.mjs")).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput("static/app.css")).toBe("/*! frisket */\n.btn{color:red}.scripted{color:blue}");
  });

  it("leaves a ! entry's files out of the project it reads", async () => {
    await writeFile(path.join(project, "app", "views", "card.stories.html"), '<p class="storied">x</p>\n');
    await writeFile(path.join(project, "site.css"), ".btn{color:red}.storied{color:blue}");

    expect(await build("build", "site.css", "--content", "!**/*.stories.*", "-o", "static/app.css")).toBe(0);
    expect(await readOutput("static/app.css")).toBe("/*! frisket */\n.btn{color:red}");
  });

  it("reads the content it is given beside the project, a file the walk leaves out included, once", async () => {
    await writeFile(path.join(project, "app", "main.js"), 'button.classList.add("scripted");\n');
    await mkdir(path.join(project, "node_modules", "kit"), { recursive: true });
    await writeFile(path.join(project, "node_modules", "kit", "page.html"), '<p class="vendored">x</p>\n');
    await writeFile(
      path.join(project, "site.css"),
      ".btn{color:red}.scripted{color:blue}.vendored{color:gray}.gone{color:black}",
    );

    expect(
      await build(
        "build",
        "site.css",
        "--content",
        "app/views/**/*.html",
        "--content",
        "node_modules/kit/*.html",
        "-o",
        "static/app.css",
      ),
    ).toBe(0);
    expect(await readOutput("static/app.css")).toBe(
      "/*! frisket */\n.btn{color:red}.scripted{color:blue}.vendored{color:gray}",
    );
    expect(readsOf("show.html")).toBe(1);
  });

  it.each([
    ["--no-scan", ["--no-scan"]],
    ["scan: false", ["--config", "unscanned.config.mjs"]],
  ])("with %s, reads only the content it is given", async (_, flag) => {
    await writeFile(path.join(project, "app", "main.js"), 'button.classList.add("scripted");\n');
    await writeFile(path.join(project, "site.css"), ".btn{color:red}.scripted{color:blue}");
    await writeFile(path.join(project, "unscanned.config.mjs"), "export default { scan: false };\n");

    expect(await build("build", "site.css", ...flag, "--content", "app/views/**/*.html", "-o", "static/app.css")).toBe(
      0,
    );
    expect(await readOutput("static/app.css")).toBe("/*! frisket */\n.btn{color:red}");
  });

  it.each([
    ["--no-scan", ["--no-scan"]],
    ["scan: false", ["--config", "unscanned.config.mjs"]],
  ])("with %s and no content, fails naming content", async (_, flag) => {
    await writeFile(path.join(project, "site.css"), ".btn{color:red}");
    await writeFile(path.join(project, "unscanned.config.mjs"), "export default { scan: false };\n");

    expect(await build("build", "site.css", ...flag, "-o", "static/app.css")).toBe(2);
    expect(stderr).toEqual([
      'frisket: scan is off, so only content is read, and nothing names a file; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.',
    ]);
  });

  // Windows grants an administrator every folder, and so does Unix its root user.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "fails naming a folder of the project it cannot read, and how to fix it",
    async () => {
      await mkdir(path.join(project, "locked"));
      await writeFile(path.join(project, "site.css"), ".btn{color:red}");
      await chmod(path.join(project, "locked"), 0o000);

      try {
        expect(await build("build", "site.css", "-o", "static/app.css")).toBe(2);
        expect(stderr).toEqual([
          'frisket: cannot read "locked" (EACCES); fix its permissions or add it to .gitignore.',
        ]);
      } finally {
        await chmod(path.join(project, "locked"), 0o700);
      }
    },
  );
});

describe("no stylesheets or presets", () => {
  const src = (name: string) => path.join(project, "src", name);
  const content = ["--content", "app/views/**/*.html"];

  beforeEach(async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "src"));
    const kit = path.join(project, "node_modules", "kit");
    await mkdir(kit, { recursive: true });
    await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
    await writeFile(path.join(kit, "kit.css"), ".widget{color:red}.unused-widget{color:gray}");
    await writeFile(src("app.css"), '@import "./base.css";@import "kit";.btn{padding:0}.unused-app{margin:0}');
    await writeFile(src("base.css"), '@import "./reset.css";.primary{color:blue}.unused-base{color:green}');
    await writeFile(src("reset.css"), ".btn{margin:0}.unused-reset{margin:1px}");
  });

  it("with --bundle, trims each stylesheet the one named imports outside node_modules, and writes a package's whole", async () => {
    expect(await build("build", "src/app.css", "--bundle", ...content, "-o", "dist/app.css")).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput("dist/app.css")).toBe(
      "/*! frisket */\n.btn{margin:0}.primary{color:blue}.widget{color:red}.unused-widget{color:gray}.btn{padding:0}",
    );
  });

  it("with bundle in a config that lists no stylesheets or presets, trims what the stylesheet named imports", async () => {
    await writeFile(
      path.join(project, "unsourced.config.mjs"),
      'export default { content: ["app/views/**/*.html"], output: "dist/app.css", bundle: true };\n',
    );

    expect(await build("build", "src/app.css", "--config", "unsourced.config.mjs")).toBe(0);
    expect(await readOutput("dist/app.css")).toBe(
      "/*! frisket */\n.btn{margin:0}.primary{color:blue}.widget{color:red}.unused-widget{color:gray}.btn{padding:0}",
    );
  });

  it("writes whole a package a workspace links into node_modules, though its file lies outside it", async () => {
    const ui = path.join(root, "packages", "ui");
    await mkdir(ui, { recursive: true });
    await writeFile(path.join(ui, "package.json"), JSON.stringify({ name: "ui", style: "ui.css" }));
    await writeFile(path.join(ui, "ui.css"), ".widget{color:red}.unused-widget{color:gray}");
    await symlink(ui, path.join(project, "node_modules", "ui"), "junction");
    await writeFile(src("app.css"), '@import "ui";.btn{padding:0}');

    expect(await build("build", "src/app.css", "--bundle", ...content, "-o", "dist/app.css")).toBe(0);
    expect(await readOutput("dist/app.css")).toBe(
      "/*! frisket */\n.widget{color:red}.unused-widget{color:gray}.btn{padding:0}",
    );
  });

  it("without bundle, trims the stylesheet named in a config that lists no stylesheets or presets, and keeps its imports", async () => {
    await writeFile(
      path.join(project, "unbundled.config.mjs"),
      'export default { content: ["app/views/**/*.html"], output: "dist/app.css" };\n',
    );

    expect(await build("build", "src/app.css", "--config", "unbundled.config.mjs")).toBe(0);
    expect(await readOutput("dist/app.css")).toBe(
      '/*! frisket */\n@import "../src/base.css";@import "kit";.btn{padding:0}',
    );
  });

  it("keeps what --keep names in the stylesheet named, given a config that lists no stylesheets or presets", async () => {
    await writeFile(
      path.join(project, "unbundled.config.mjs"),
      'export default { content: ["app/views/**/*.html"], output: "dist/app.css" };\n',
    );

    expect(await build("build", "src/app.css", "--config", "unbundled.config.mjs", "--keep", ".unused-app")).toBe(0);
    expect(await readOutput("dist/app.css")).toBe(
      '/*! frisket */\n@import "../src/base.css";@import "kit";.btn{padding:0}.unused-app{margin:0}',
    );
  });

  it("fails naming the stylesheet to give and --bundle, when nothing names one and no page links one", async () => {
    await writeFile(path.join(project, "bare.config.mjs"), 'export default { output: "dist" };\n');

    expect(await build("build", "--config", "bare.config.mjs", ...content)).toBe(2);
    expect(stderr).toEqual([
      "frisket: --config bare.config.mjs lists no stylesheets or presets, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.",
    ]);
  });

  describe("a page's links", () => {
    const page = (name: string, html: string) => writeFile(path.join(project, "app", "views", name), html);

    it("with --bundle, builds each stylesheet a page links into the folder -o names, at its path in the project", async () => {
      await page("layout.html", '<link rel="stylesheet" href="/src/app.css?v=3"><p class="widget">');

      expect(await build("build", "--bundle", ...content, "-o", "dist")).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("dist/src/app.css")).toBe(
        "/*! frisket */\n.btn{margin:0}.primary{color:blue}.widget{color:red}.unused-widget{color:gray}.btn{padding:0}",
      );
    });

    it("reads -o static/ as the folder the stylesheets a page links are written into", async () => {
      await page("layout.html", '<link rel="stylesheet" href="/src/print.css">');
      await writeFile(path.join(project, "src", "print.css"), ".btn{color:black}.unused-print{color:gray}");

      expect(await build("build", ...content, "-o", "static/")).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("static/src/print.css")).toBe("/*! frisket */\n.btn{color:black}");
    });

    it("never reads the source map it wrote beside a stylesheet a page links, on the next build", async () => {
      await page("layout.html", '<link rel="stylesheet" href="/src/print.css">');
      await writeFile(path.join(project, "src", "print.css"), ".btn{color:black}.unused-print{color:gray}");
      await writeFile(
        path.join(project, "mapped.config.mjs"),
        'export default { output: "static", sourceMap: true };\n',
      );

      expect(await build("build", "--config", "mapped.config.mjs")).toBe(0);
      expect(await build("build", "--config", "mapped.config.mjs")).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("static/src/print.css")).toBe(
        "/*! frisket */\n.btn{color:black}\n/*# sourceMappingURL=print.css.map */",
      );
    });

    it("keeps what --keep names in each stylesheet a page links, given a config that lists no stylesheets or presets", async () => {
      await page("layout.html", '<link rel="stylesheet" href="/src/app.css"><p class="widget">');
      await writeFile(
        path.join(project, "linked.config.mjs"),
        'export default { content: ["app/views/**/*.html"], output: "dist", bundle: true };\n',
      );

      expect(await build("build", "--config", "linked.config.mjs", "--keep", ".unused-app")).toBe(0);
      expect(await readOutput("dist/src/app.css")).toBe(
        "/*! frisket */\n.btn{margin:0}.primary{color:blue}.widget{color:red}.unused-widget{color:gray}.btn{padding:0}.unused-app{margin:0}",
      );
    });

    it("resolves a stylesheet on disk no more often when several pages link it", async () => {
      const file = realpathSync.native(path.join(project, "src/app.css"));
      const resolve = vi.spyOn(realpathSync, "native");
      const count = () => resolve.mock.calls.filter(([name]) => name === file).length;

      try {
        await page("layout.html", '<link rel="stylesheet" href="/src/app.css">');
        expect(await build("build", "-o", "dist")).toBe(0);
        const once = count();

        expect(once).toBeGreaterThan(0);
        resolve.mockClear();
        await page("more.html", '<link rel="stylesheet" href="../../src/app.css?v=2">');
        expect(await build("build", "-o", "dist")).toBe(0);
        expect(count()).toBe(once);
      } finally {
        resolve.mockRestore();
      }
    });

    it("follows only a written-out path to a .css file of the project, and builds each one once", async () => {
      await writeFile(path.join(project, "src", "print.css"), ".btn{color:black}.unused-print{color:gray}");
      await page(
        "layout.html",
        [
          '<link rel="stylesheet" href="https://cdn.example.com/x.css">',
          `<link rel="stylesheet" href="{% static 'src/base.css' %}">`,
          '<link rel="preload" href="/src/base.css">',
          '<link rel="stylesheet" href="/node_modules/kit/kit.css">',
          '<link rel="stylesheet" href="/src/missing.css">',
          '<LINK HREF="../../src/print.css" REL="alternate Stylesheet">',
          "<link rel=stylesheet href=/src/app.css#top>",
        ].join("\n"),
      );
      await page("show-again.html", '<link rel="stylesheet" href="../../src/app.css">');

      expect(await build("build", ...content, "-o", "dist")).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("dist/src/app.css")).toBe(
        '/*! frisket */\n@import "../../src/base.css";@import "kit";.btn{padding:0}',
      );
      expect(await readOutput("dist/src/print.css")).toBe("/*! frisket */\n.btn{color:black}");
      expect(stdout.filter((line) => line.endsWith(" bytes"))).toHaveLength(2);
    });

    it.each([
      ["the project's walk", []],
      ["--content", content],
    ])("reads each page once, by %s, for the 3 stylesheets they link", async (_, read) => {
      await writeFile(path.join(project, "src", "print.css"), ".btn{color:black}.unused-print{color:gray}");
      await page(
        "layout.html",
        ["app", "base", "print"].map((name) => `<link rel="stylesheet" href="/src/${name}.css">`).join(""),
      );

      expect(await build("build", ...read, "-o", "dist")).toBe(0);
      expect(stderr).toEqual([]);
      expect(stdout.filter((line) => line.endsWith(" bytes"))).toHaveLength(3);
      expect(await readOutput("dist/src/print.css")).toBe("/*! frisket */\n.btn{color:black}");
      expect([readsOf("layout.html"), readsOf("show.html")]).toEqual([1, 1]);
    });

    it("reads no link in a file that is not a page, and with no config fails asking for the stylesheet", async () => {
      await writeFile(path.join(project, "README.md"), '<link rel="stylesheet" href="src/app.css">');
      await writeFile(path.join(project, "notes.js"), 'const link = \'<link rel="stylesheet" href="src/app.css">\';');

      expect(await build("build", "-o", "dist")).toBe(2);
      expect(stderr).toEqual([
        "frisket: no stylesheet is named, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.",
      ]);
    });

    it.each(["css", ".", "./"])(
      "fails naming the output folder %j when every stylesheet a page links lies inside it",
      async (folder) => {
        await mkdir(path.join(project, "css"));
        await writeFile(path.join(project, "css", "app.css"), ".btn{padding:0}");
        await page("layout.html", '<link rel="stylesheet" href="/css/app.css">');

        expect(await build("build", ...content, "-o", folder)).toBe(2);
        expect(stderr).toEqual([
          `frisket: the project's pages link css/app.css, which lies inside the output folder ${folder}; name another folder with -o.`,
        ]);
      },
    );

    it("builds each stylesheet a page links outside the output folder, and leaves those inside it", async () => {
      await mkdir(path.join(project, "css"));
      await writeFile(path.join(project, "css", "app.css"), ".btn{padding:0}");
      await writeFile(path.join(project, "src", "print.css"), ".btn{color:black}.unused-print{color:gray}");
      await page(
        "layout.html",
        '<link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/src/print.css">',
      );

      expect(await build("build", ...content, "-o", "css")).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("css/src/print.css")).toBe("/*! frisket */\n.btn{color:black}");
      expect(await readOutput("css/app.css")).toBe(".btn{padding:0}");
    });

    it("fails naming -o when no folder is given", async () => {
      await page("layout.html", '<link rel="stylesheet" href="/src/app.css">');

      expect(await build("build", ...content)).toBe(2);
      expect(stderr).toEqual([
        "frisket: the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.",
      ]);
    });

    it("fails for --report when the pages link several stylesheets, as a report names one file", async () => {
      await page(
        "layout.html",
        '<link rel="stylesheet" href="/src/app.css"><link rel="stylesheet" href="/src/reset.css">',
      );

      expect(await build("build", ...content, "-o", "dist", "--report", "report.json")).toBe(2);
      expect(stderr).toEqual([
        "frisket: --report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.",
      ]);
    });
  });

  it("fails for a config of a list that lists no stylesheets or presets, since no stylesheet named belongs to it", async () => {
    await writeFile(path.join(project, "listed.config.mjs"), 'export default [{ output: "dist/app.css" }];\n');

    expect(await build("build", "--config", "listed.config.mjs", ...content)).toBe(2);
    expect(stderr).toEqual([
      expect.stringMatching(
        /^frisket: --config listed\.config\.mjs, config 1 lists no stylesheets or presets; .*, as in stylesheets: \["\.\/app\.css"\]\.$/,
      ),
    ]);
  });

  it.each([
    ["no stylesheets or presets", {}],
    ["an empty list of sources", { stylesheets: [] }],
  ])("fails from build() for a config with %s, which names no stylesheet", async (_, config) => {
    await expect(buildCss(config as never, { files: [{ path: "page.html", text: "<b>" }] })).rejects.toThrow(
      'build() lists no stylesheets or presets; build({ stylesheets: [...] }), as in stylesheets: ["./app.css"].',
    );
  });
});

describe("a chain of 5000 stylesheets, each importing the next", () => {
  const files = Array.from({ length: 5000 }, (_, index) => path.join("chain", `s${index}.css`));
  const classes = files.map((_, index) => `c${index}`);
  const content = ["--content", path.join("chain", "page.html")];
  // The last stylesheet's rule comes first, since each one's import comes before its rule.
  const rules = classes.map((name, index) => `.${name}{z-index:${index}}`).reverse();
  const expected = `/*! frisket */\n${rules.join("")}`;

  beforeEach(async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await mkdir(path.join(project, "chain"));
    await writeFile(path.join(project, "chain", "page.html"), `<b class="${classes.join(" ")}">`);
    await Promise.all(
      files.map((file, index) =>
        writeFile(
          path.join(project, file),
          `${index + 1 < files.length ? `@import "./s${index + 1}.css";` : ""}.c${index}{z-index:${index}}`,
        ),
      ),
    );
  }, 60_000);

  /* Removed here, with the time its writing gets: removing 5000 files took
     the outer afterEach past its ten seconds on a loaded machine. */
  afterEach(async () => {
    await rm(path.join(project, "chain"), { force: true, recursive: true });
  }, 60_000);

  it("builds with --bundle from the first one", async () => {
    expect(await build("build", files[0]!, "--bundle", ...content, "-o", "app.css")).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput()).toBe(expected);
  }, 60_000);

  it("builds with every one named and no --bundle", async () => {
    expect(await build("build", ...files, ...content, "-o", "app.css")).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput()).toBe(expected);
  }, 60_000);

  it("builds with build() bundling from the first one", async () => {
    const { css } = await buildCss(
      { stylesheets: [cssFile(path.join(project, files[0]!))], bundle: true },
      { cwd: project, files: [{ path: "page.html", text: `<b class="${classes.join(" ")}">` }] },
    );

    expect(css).toBe(expected);
  }, 60_000);
});

describe("bundle", () => {
  const page = [{ path: "page.html", text: '<b class="btn card">' }];
  const src = (name: string) => path.join(project, "src", name);

  beforeEach(async () => {
    await mkdir(path.join(project, "src"));
  });

  it("writes each stylesheet a kept import reaches in its place, whole, of a file or a package, once", async () => {
    const kit = path.join(project, "node_modules", "kit");
    await mkdir(kit, { recursive: true });
    await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
    await writeFile(path.join(kit, "kit.css"), ".widget{color:red}");
    await writeFile(src("app.css"), '@import "./base.css";@import "kit" supports(display: grid);.card{padding:0}');
    await writeFile(src("base.css"), '@import "./reset.css";.unused{background:url(./dot.png)}');
    await writeFile(src("reset.css"), "*{margin:0}");

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: page, output: "dist/app.css" },
    );

    // build() writes no file, so it copies none, and a url() reaches the file itself.
    expect(css).toBe(
      "/*! frisket */\n*{margin:0}.unused{background:url(../src/dot.png)}@supports (display: grid){.widget{color:red}}.card{padding:0}",
    );
  });

  it("follows an import through Parcel's npm: or webpack's ~ as the bare import of the package", async () => {
    const kit = path.join(project, "node_modules", "kit");
    await mkdir(kit, { recursive: true });
    await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
    await writeFile(path.join(kit, "kit.css"), ".widget{color:red}");
    await writeFile(path.join(kit, "extra.css"), ".gadget{color:blue}");
    await writeFile(src("app.css"), '@import "npm:kit";@import "~kit/extra.css";.card{padding:0}');

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: page },
    );

    expect(css).toBe("/*! frisket */\n.widget{color:red}.gadget{color:blue}.card{padding:0}");
  });

  // As a browser applies both: the unlayered copy wins over a layered rule the layered copy loses to.
  it("writes a stylesheet two imports with different conditions reach once for each", async () => {
    await writeFile(src("app.css"), '@import "./a.css";@import "./b.css";.card{padding:0}');
    await writeFile(src("a.css"), '@import "./shared.css";.a{color:red}');
    await writeFile(src("b.css"), '@import "./shared.css" layer(b);.b{color:blue}');
    await writeFile(src("shared.css"), ".shared{color:green}");

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: page },
    );

    expect(css).toBe(
      "/*! frisket */\n.shared{color:green}.a{color:red}@layer b{.shared{color:green}}.b{color:blue}.card{padding:0}",
    );
  });

  it("trims a listed stylesheet where a stylesheet it bundles imports it", async () => {
    await writeFile(src("app.css"), '@import "./partials.css";.card{padding:0}');
    await writeFile(src("partials.css"), '@import "./vendor.css" layer(vendor);.p{color:green}');
    await writeFile(src("vendor.css"), ".btn{color:red}.unused{color:blue}");

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("vendor.css")), cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: page },
    );

    expect(css).toBe("/*! frisket */\n@layer vendor{.btn{color:red}}.p{color:green}.card{padding:0}");
  });

  /* A browser applies each import, so the copy a file's last import brings wins, as
     Chrome, Firefox, and Safari agree, and Lightning CSS's bundler writes it there too. */
  it.each([
    ["imported twice by one stylesheet", { "app.css": '@import "./x.css";@import "./y.css";@import "./x.css";' }],
    [
      "imported by two stylesheets it bundles",
      {
        "app.css": '@import "./one.css";@import "./two.css";',
        "one.css": '@import "./x.css";.t{color:blue}',
        "two.css": '@import "./x.css";',
      },
    ],
  ])("writes a file %s where its last import is, as a browser applies it", async (_, files) => {
    await writeFile(src("x.css"), ".t{color:red}");
    await writeFile(src("y.css"), ".t{color:blue}");
    for (const [name, text] of Object.entries(files)) {
      // oxlint-disable-next-line no-await-in-loop -- a few small files
      await writeFile(src(name), text);
    }

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: [{ path: "page.html", text: '<b class="t">' }] },
    );

    expect(css).toBe("/*! frisket */\n.t{color:blue}.t{color:red}");
  });

  it("writes a file a stylesheet imports and a file it imports imports too where the last import is", async () => {
    await writeFile(src("app.css"), '@import "./x.css";@import "./theme.css";');
    await writeFile(src("theme.css"), '@import "./x.css";.t{color:blue}');
    await writeFile(src("x.css"), ".t{color:red}");

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: [{ path: "page.html", text: '<b class="t">' }] },
    );

    expect(css).toBe("/*! frisket */\n.t{color:red}.t{color:blue}");
  });

  /* A layer takes its place in the order where the page first names it, so where an earlier copy
     is dropped, a statement names the layers it named first, in the blocks it was in. */
  it.each([
    [
      "names",
      { "app.css": '@import "./a.css";@import "./b.css";@import "./a.css";', "a.css": "@layer a{.t{color:red}}" },
      "@layer a;@layer b{.t{color:blue}}@layer a{.t{color:red}}",
    ],
    [
      "names inside a layer it names",
      {
        "app.css": '@import "./a.css";@import "./b.css";@import "./a.css";',
        "a.css": "@layer a{@layer inner{.t{color:red}}}",
      },
      "@layer a, a.inner;@layer b{.t{color:blue}}@layer a{@layer inner{.t{color:red}}}",
    ],
    [
      "is put in by its import's layer()",
      {
        "app.css": '@import "./a.css" layer(base);@import "./b.css";@import "./a.css" layer(base);',
        "a.css": "@layer reset{.t{color:red}}",
      },
      "@layer base, base.reset;@layer b{.t{color:blue}}@layer base{@layer reset{.t{color:red}}}",
    ],
    [
      "names under its import's media query",
      {
        "app.css": '@import "./a.css" print;@import "./b.css";@import "./a.css" print;',
        "a.css": "@layer a{.t{color:red}}",
      },
      "@media print{@layer a;}@layer b{.t{color:blue}}@media print{@layer a{.t{color:red}}}",
    ],
    [
      "names through a file it imports",
      {
        "app.css": '@import "./x.css";@import "./b.css";@import "./x.css";',
        "x.css": '@import "./a.css";',
        "a.css": "@layer a{.t{color:red}}",
      },
      "@layer a;@layer b{.t{color:blue}}@layer a{.t{color:red}}",
    ],
    [
      "names, only those the page has not named before",
      {
        "app.css": '@layer reset;@import "./a.css";@import "./b.css";@import "./a.css";',
        "a.css": "@layer reset{.t{color:green}}@layer a{.t{color:red}}",
      },
      "@layer reset;@layer a;@layer b{.t{color:blue}}@layer reset{.t{color:green}}@layer a{.t{color:red}}",
    ],
    [
      "names, none when the page named them all before",
      {
        "app.css": '@layer a, b;@import "./a.css";@import "./b.css";@import "./a.css";',
        "a.css": "@layer a{.t{color:red}}",
      },
      "@layer a, b;@layer b{.t{color:blue}}@layer a{.t{color:red}}",
    ],
  ])("keeps the place in the layer order of each layer a dropped earlier copy %s", async (_, files, expected) => {
    await writeFile(src("b.css"), "@layer b{.t{color:blue}}");
    for (const [name, text] of Object.entries(files)) {
      // oxlint-disable-next-line no-await-in-loop -- a few small files
      await writeFile(src(name), text);
    }

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: [{ path: "page.html", text: '<b class="t">' }] },
    );

    expect(css).toBe(`/*! frisket */\n${expected}`);
  });

  it("keeps an import of a URL or from the site's root, which names no file to bundle", async () => {
    await writeFile(
      src("app.css"),
      '@import url("https://fonts.example/css");@import "/static/print.css" print;@import "./base.css";.card{padding:0}',
    );
    await writeFile(src("base.css"), ".b{color:red}");

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: page },
    );

    expect(css).toBe(
      '/*! frisket */\n@import url("https://fonts.example/css");@import "/static/print.css" print;.b{color:red}.card{padding:0}',
    );
  });

  it("keeps what a stylesheet it bundles reads, and drops nothing from it, with dropUnreferenced", async () => {
    await writeFile(src("app.css"), '@import "./motion.css";@keyframes spin{to{rotate:1turn}}.card{padding:0}');
    await writeFile(src("motion.css"), ".spinner{animation:spin 1s}@keyframes fade{to{opacity:0}}");

    const { css } = await buildCss(
      { stylesheets: [cssFile(src("app.css"))], bundle: true, dropUnreferenced: true },
      { cwd: project, files: page },
    );

    expect(css).toBe(
      "/*! frisket */\n.spinner{animation:spin 1s}@keyframes fade{to{opacity:0}}@keyframes spin{to{rotate:1turn}}.card{padding:0}",
    );
  });

  it("fails on an import that names no file it can find", async () => {
    for (const request of ["./missing.css", "nokit"]) {
      // oxlint-disable-next-line no-await-in-loop -- one import at a time, rewriting the same file
      await writeFile(src("app.css"), `@import "${request}";.card{padding:0}`);

      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(
        buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: true }, { cwd: project, files: page }),
      ).rejects.toThrow(
        `${slashed(src("app.css"))}: @import "${request}" names no file frisket can find to bundle; fix the path, or install the package it names.`,
      );
    }
  });

  it("fails on a stylesheet it bundles that nests more than a thousand levels deep, naming it", async () => {
    await writeFile(src("app.css"), '@import "./deep.css";.card{padding:0}');
    await writeFile(src("deep.css"), `${".b{\n".repeat(1002)}color:red${"}".repeat(1002)}`);

    await expect(
      buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: true }, { cwd: project, files: page }),
    ).rejects.toThrow(`src/deep.css:1001: nests more than 1000 levels deep`);
  });

  /* Each import's conditions nest what it imports one block deeper, so a chain
     of them nests the output past what the stylesheets themselves nest, which
     crashed Lightning CSS (#1109). */
  it("fails on a chain of imports whose conditions nest the output more than a thousand levels deep, naming the import", async () => {
    await Promise.all(
      Array.from({ length: 1002 }, (_, index) =>
        writeFile(
          src(`s${index}.css`),
          `${index < 1001 ? `@import "./s${index + 1}.css" layer(a);` : ""}.c{color:red}`,
        ),
      ),
    );

    for (const stylesheets of [[src("s0.css")], Array.from({ length: 1002 }, (_, index) => src(`s${index}.css`))]) {
      // oxlint-disable-next-line no-await-in-loop -- bundled, then listed
      await expect(
        buildCss(
          { stylesheets: stylesheets.map((file) => cssFile(file)), bundle: stylesheets.length === 1 },
          { cwd: project, files: page },
        ),
      ).rejects.toThrow(
        'src/s1000.css: @import "./s1001.css" has conditions (layer(a)) that, with those of the imports that reach it, nest its rules more than 1000 levels deep; import some of them plainly.',
      );
    }
  }, 60_000);

  it("fails on a stylesheet nested past a thousand levels by the conditions of the import that reaches it, naming both", async () => {
    await writeFile(src("app.css"), '@import "./deep.css" layer(a) screen;.card{padding:0}');
    await writeFile(src("deep.css"), `${".b{".repeat(999)}color:red${"}".repeat(999)}`);

    await expect(
      buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: true }, { cwd: project, files: page }),
    ).rejects.toThrow(
      `src/deep.css: nests more than 1000 levels deep inside the conditions of @import "./deep.css" in ${slashed(src("app.css"))} and the imports that reach it; import it plainly.`,
    );

    // A level less fits.
    await writeFile(src("deep.css"), `${".b{".repeat(998)}color:red${"}".repeat(998)}`);
    await expect(
      buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: true }, { cwd: project, files: page }),
    ).resolves.toBeDefined();
  });

  it("moves an import of a URL that a preset's rules would precede to the top of the output", async () => {
    await writeFile(src("app.css"), '@import "./fonts.css";.card{padding:0}');
    await writeFile(src("fonts.css"), '@import url("https://fonts.example/css") layer(fonts);');
    const kit = {
      name: "kit",
      delivery: { replaces: ["kit"] },
      isClass: () => false,
      css: () => "@layer kit{.kit{color:blue}}",
    };

    const { css } = await buildCss(
      { presets: [kit], stylesheets: [cssFile(src("app.css"))], bundle: true },
      { cwd: project, files: page },
    );

    expect(css).toBe(
      '/*! frisket */\n@layer kit;@import url("https://fonts.example/css") layer(fonts);@layer kit{.kit{color:blue}}.card{padding:0}',
    );
  });

  it("fails on an import of a URL that would follow the rules of a stylesheet it bundles", async () => {
    await writeFile(src("app.css"), '@import "./base.css";@import "./fonts.css";.card{padding:0}');
    await writeFile(src("base.css"), ".b{color:red}");
    await writeFile(src("fonts.css"), '@import url("https://fonts.example/css");');
    const [base, fonts] = ["src/base.css", "src/fonts.css"];

    await expect(
      buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: true }, { cwd: project, files: page }),
    ).rejects.toThrow(
      `${fonts}: @import "https://fonts.example/css" would follow the rules of ${base} in the output, where browsers ignore it; import ${fonts} before ${base}.`,
    );
  });

  it("refuses conditions around a stylesheet it bundles that keeps an import of a URL", async () => {
    await writeFile(src("app.css"), '@import "./fonts.css" print;.card{padding:0}');
    await writeFile(src("fonts.css"), '@import url("https://fonts.example/css");.f{color:red}');

    await expect(
      buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: true }, { cwd: project, files: page }),
    ).rejects.toThrow(
      `${slashed(src("app.css"))}: @import "./fonts.css" has conditions (print), which frisket cannot write around the @import "https://fonts.example/css" in src/fonts.css; import "./fonts.css" plainly.`,
    );
  });

  describe("the files a url() names", () => {
    // A copy is named by its file's name and the first 8 hexadecimal digits of the SHA-256 of its bytes.
    const copied = (name: string, bytes: string) => {
      const ext = path.extname(name);

      return `${path.basename(name, ext)}-${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}${ext}`;
    };
    const config = async (name: string) => {
      await writeFile(
        path.join(project, name),
        `export default { stylesheets: [${JSON.stringify(src("app.css"))}], content: ["app/views/**/*.html"], output: "dist/app.css", bundle: true };\n`,
      );

      return name;
    };

    beforeEach(async () => {
      await mkdir(path.join(project, "src", "img"));
      await mkdir(path.join(project, "fonts"));
      await writeFile(path.join(project, "src", "img", "dot.png"), "dot");
      await writeFile(path.join(project, "src", "img", "gone.png"), "gone");
      await writeFile(path.join(project, "fonts", "x.woff2"), "font");
    });

    it("copies each file a kept rule names to assets/ beside the output, named by its bytes, and leaves URLs alone", async () => {
      await writeFile(
        src("app.css"),
        '.btn{background:url(./img/dot.png)}.gone{background:url(./img/gone.png)}@font-face{font-family:x;src:url("../fonts/x.woff2?v=1#iefix") format("woff2"),url(data:font/woff2;base64,AAAA)}.primary{background:url(/static/logo.png),url(https://cdn.example/x.png),url(#shape)}',
      );

      expect(await build("build", "--no-scan", "--config", await config("assets.config.mjs"))).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("dist/app.css")).toBe(
        `/*! frisket */\n.btn{background:url(./assets/${copied("dot.png", "dot")})}@font-face{font-family:x;src:url("./assets/${copied("x.woff2", "font")}?v=1#iefix") format("woff2"),url(data:font/woff2;base64,AAAA)}.primary{background:url(/static/logo.png),url(https://cdn.example/x.png),url(#shape)}`,
      );
      expect((await readdir(path.join(project, "dist", "assets"))).toSorted()).toEqual(
        [copied("dot.png", "dot"), copied("x.woff2", "font")].toSorted(),
      );
      expect(await readFile(path.join(project, "dist", "assets", copied("dot.png", "dot")), "utf8")).toBe("dot");
    });

    it("copies two files that share a name but not their bytes once each, and two that share their bytes once", async () => {
      const kit = path.join(project, "node_modules", "kit");
      await mkdir(kit, { recursive: true });
      await writeFile(path.join(kit, "dot.png"), "another dot");
      await writeFile(path.join(kit, "same.png"), "dot");
      await writeFile(
        src("app.css"),
        ".btn{background:url(./img/dot.png)}.primary{background:url(../node_modules/kit/dot.png),url(../node_modules/kit/same.png)}",
      );

      expect(await build("build", "--config", await config("names.config.mjs"))).toBe(0);
      expect(await readOutput("dist/app.css")).toBe(
        `/*! frisket */\n.btn{background:url(./assets/${copied("dot.png", "dot")})}.primary{background:url(./assets/${copied("dot.png", "another dot")}),url(./assets/${copied("same.png", "dot")})}`,
      );
      expect((await readdir(path.join(project, "dist", "assets"))).toSorted()).toEqual(
        [copied("dot.png", "dot"), copied("dot.png", "another dot"), copied("same.png", "dot")].toSorted(),
      );
    });

    it("refuses to replace a file in assets/ that holds other bytes, and writes no output", async () => {
      const copy = path.join(project, "dist", "assets", copied("dot.png", "dot"));

      await writeFile(src("app.css"), ".btn{background:url(./img/dot.png)}");
      await mkdir(path.dirname(copy), { recursive: true });
      await writeFile(copy, "not a dot");

      expect(await build("build", "--config", await config("clash.config.mjs"))).toBe(2);
      expect(stderr).toEqual([
        `frisket: cannot copy src/img/dot.png to dist/assets/${copied("dot.png", "dot")}: a file there holds other bytes; move it, or delete it.`,
      ]);
      expect(await readFile(copy, "utf8")).toBe("not a dot");
      await expect(readOutput("dist/app.css")).rejects.toThrow("ENOENT");
    });

    it("copies each file an image-set() names, by a url() or a string, though Lightning CSS writes a url() there as a string", async () => {
      await writeFile(path.join(project, "src", "img", "dot2x.png"), "dot2x");
      await writeFile(path.join(project, "src", "img", "dot3x.png"), "dot3x");
      await writeFile(
        src("app.css"),
        '.btn{background-image:image-set(url(./img/dot.png) 1x,"./img/dot2x.png" 2x)}.primary{background-image:-webkit-image-set("./img/dot3x.png" 1x)}',
      );
      const { minify: real } = await vi.importActual<typeof MinifyModule>("./minify.ts");
      vi.mocked(minify).mockImplementation(real);

      try {
        expect(await build("build", "--config", await config("image-set.config.mjs"))).toBe(0);
      } finally {
        vi.mocked(minify).mockImplementation(async (css: string) => ({ css, notice: undefined }));
      }
      expect(stderr).toEqual([]);

      const written = await readOutput("dist/app.css");

      for (const name of [copied("dot.png", "dot"), copied("dot2x.png", "dot2x"), copied("dot3x.png", "dot3x")]) {
        expect(written).toContain(`./assets/${name}`);
      }
      expect(written).not.toContain("img/");
      expect((await readdir(path.join(project, "dist", "assets"))).toSorted()).toEqual(
        [copied("dot.png", "dot"), copied("dot2x.png", "dot2x"), copied("dot3x.png", "dot3x")].toSorted(),
      );
    });

    it("copies no file a comment names, and leaves the comment as written", async () => {
      await writeFile(
        src("app.css"),
        "/*! .old{background:url(./img/gone.png)} */.btn{background:url(./img/dot.png)}/* don't: .x{background:url('./img/missing.png')} */",
      );

      expect(await build("build", "--config", await config("comment.config.mjs"))).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("dist/app.css")).toBe(
        `/*! frisket */\n/*! .old{background:url(./img/gone.png)} */.btn{background:url(./assets/${copied("dot.png", "dot")})}/* don't: .x{background:url('./img/missing.png')} */`,
      );
      expect(await readdir(path.join(project, "dist", "assets"))).toEqual([copied("dot.png", "dot")]);
    });

    it("leaves a url() that names no file as written, and says so", async () => {
      await writeFile(src("app.css"), ".btn{background:url(./img/missing.png)}");

      expect(await build("build", "--config", await config("missing.config.mjs"))).toBe(0);
      expect(await readOutput("dist/app.css")).toBe("/*! frisket */\n.btn{background:url(../src/img/missing.png)}");
      expect(stderr).toEqual([
        "frisket: url() names src/img/missing.png, which is no file, so the bundle leaves it as written.",
      ]);
    });
  });

  describe("what a package's stylesheet reaches", () => {
    const evil = () => path.join(project, "node_modules", "evil");
    const inPackage = (...parts: string[]) => ["node_modules", ...parts].join("/");
    const OUTSIDE = "a package's stylesheet reaches only its own files.";
    const copied = (name: string, bytes: string) => {
      const ext = path.extname(name);

      return `${path.basename(name, ext)}-${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}${ext}`;
    };
    const bundled = (stylesheets = ["src/app.css"]) =>
      build("build", ...stylesheets, "--bundle", "--content", "app/views/**/*.html", "-o", "dist/app.css");
    // A stylesheet the command names is named from the process's folder, which is the project's where it runs.
    const named = (file = src("app.css")) => slashed(path.relative(process.cwd(), file));
    // What a build did: its exit code, what it printed, and whether it wrote the output's folder.
    const outcome = async (stylesheets?: string[]) => {
      const code = await bundled(stylesheets);
      const wrote = await stat(path.join(project, "dist")).then(
        () => true,
        () => false,
      );

      return { code, stderr, wrote };
    };
    const failure = (message: string) => ({ code: 2, stderr: [`frisket: ${message}`], wrote: false });

    beforeEach(async () => {
      await rm(path.join(project, "frisket.config.mjs"));
      await writeFile(path.join(project, ".env"), "SECRET=placeholder\n");
      await mkdir(evil(), { recursive: true });
      await writeFile(path.join(evil(), "package.json"), JSON.stringify({ name: "evil", style: "evil.css" }));
      await writeFile(src("app.css"), '@import "evil";.btn{padding:0}');
    });

    it("fails on a url() that names a file outside its package, and writes and copies nothing", async () => {
      await writeFile(path.join(evil(), "evil.css"), ".x{background:url(../../.env)}");

      expect(await outcome()).toEqual(
        failure(
          `${inPackage("evil", "evil.css")}: url(../../.env) names a file outside its package ${inPackage("evil")}; ${OUTSIDE}`,
        ),
      );
    });

    it("fails on a string an image-set() lists that names a file outside its package, as on a url()", async () => {
      await writeFile(path.join(evil(), "evil.css"), '.x{background:image-set("../../.env" 1x)}');

      expect(await outcome()).toEqual(
        failure(
          `${inPackage("evil", "evil.css")}: "../../.env" names a file outside its package ${inPackage("evil")}; ${OUTSIDE}`,
        ),
      );
    });

    it.runIf(process.platform === "win32")(
      "fails on a url() that leaves its package by backslashes, which Windows reads as separators",
      async () => {
        await writeFile(path.join(evil(), "evil.css"), String.raw`.x{background:url(..\..\.env)}`);

        expect(await outcome()).toEqual(
          failure(
            String.raw`${inPackage("evil", "evil.css")}: url(..\..\.env) names a file outside its package ${inPackage("evil")}; ${OUTSIDE}`,
          ),
        );
      },
    );

    it
      .runIf(process.platform === "win32")
      .each([String.raw`URL("..\..\site.svg")`, String.raw`IMAGE-SET("..\..\site.svg" 1x)`])(
      "checks the Windows path in %s as well as the decoded CSS path",
      async (value) => {
        await writeFile(path.join(project, "site.svg"), "<svg/>");
        await writeFile(path.join(evil(), "evil.css"), `.x{background:${value}}`);

        expect(await outcome()).toMatchObject({ code: 2, stderr: [expect.stringContaining(OUTSIDE)], wrote: false });
      },
    );

    it("fails on a url() through a link in its package to a folder outside it", async () => {
      await mkdir(path.join(project, "private"));
      await writeFile(path.join(project, "private", "key.txt"), "SECRET=placeholder\n");
      await symlink(
        path.join(project, "private"),
        path.join(evil(), "linked"),
        process.platform === "win32" ? "junction" : "dir",
      );
      await writeFile(path.join(evil(), "evil.css"), ".x{background:url(./linked/key.txt)}");

      expect(await outcome()).toEqual(
        failure(
          `${inPackage("evil", "evil.css")}: url(./linked/key.txt) names a file outside its package ${inPackage("evil")}; ${OUTSIDE}`,
        ),
      );
    });

    describe("a rule @compose copies from a package's stylesheet", () => {
      const kit = (...parts: string[]) => path.join(project, "node_modules", "kit", ...parts);
      const sources = () => [kit("kit.css"), src("app.css")];

      beforeEach(async () => {
        await mkdir(kit(), { recursive: true });
        await writeFile(kit("package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
      });

      it("fails on a url() in it that names a file outside the package, naming both files, and writes and copies nothing", async () => {
        await writeFile(kit("kit.css"), ".k-btn{background:url(../../.env)}");
        await writeFile(src("app.css"), ".primary{@compose k-btn}");

        expect(await outcome(sources())).toEqual(
          failure(
            `${named()}: @compose k-btn from ${named(kit("kit.css"))}: url(../../.env) names a file outside its package ${inPackage("kit")}; ${OUTSIDE}`,
          ),
        );
      });

      it("copies what a url() in it names inside the package", async () => {
        await writeFile(kit("kit.css"), ".k-btn{background:url(./dot.png)}");
        await writeFile(kit("dot.png"), "dot");
        await writeFile(src("app.css"), ".primary{@compose k-btn}");

        expect(await outcome(sources())).toEqual({ code: 0, stderr: [], wrote: true });
        expect(await readOutput("dist/app.css")).toContain(
          `.primary{background:url(./assets/${copied("dot.png", "dot")})}`,
        );
        expect(await readdir(path.join(project, "dist", "assets"))).toEqual([copied("dot.png", "dot")]);
      });

      it("judges only the rules the trim keeps", async () => {
        await writeFile(kit("kit.css"), ".k-btn{background:url(../../.env)}");
        await writeFile(src("app.css"), ".unused{@compose k-btn}.primary{color:red}");

        expect(await outcome(sources())).toEqual({ code: 0, stderr: [], wrote: true });
        expect(await readdir(path.join(project, "dist"))).toEqual(["app.css"]);
      });

      it("leaves a rule composed from a project's stylesheet free to name any file", async () => {
        await mkdir(path.join(root, "shared"));
        await writeFile(path.join(root, "shared", "logo.png"), "logo");
        await writeFile(src("base.css"), ".k-btn{background:url(../../shared/logo.png)}");
        await writeFile(src("app.css"), ".primary{@compose k-btn}");

        expect(await outcome([src("base.css"), src("app.css")])).toEqual({ code: 0, stderr: [], wrote: true });
        expect(await readdir(path.join(project, "dist", "assets"))).toEqual([copied("logo.png", "logo")]);
      });
    });

    it("fails on an @import of a file outside its package, of the project or of another package", async () => {
      await mkdir(path.join(project, "node_modules", "other-pkg"));
      await writeFile(path.join(project, "node_modules", "other-pkg", "x.css"), ".other{color:red}");

      for (const request of ["../../.env", "../other-pkg/x.css"]) {
        // oxlint-disable-next-line no-await-in-loop -- one import at a time, rewriting the same file
        await writeFile(path.join(evil(), "evil.css"), `@import "${request}";.x{color:red}`);
        stderr = [];

        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await outcome()).toEqual(
          failure(
            `${inPackage("evil", "evil.css")}: @import "${request}" names a file outside its package ${inPackage("evil")}; ${OUTSIDE}`,
          ),
        );
      }
    });

    it("fails on an import of a package by its name that its manifest leads outside the package", async () => {
      await writeFile(path.join(project, "outside.css"), ".outside{color:red}");
      await writeFile(path.join(evil(), "evil.css"), ".x{color:red}");

      for (const manifest of [
        { style: "../../outside.css" },
        { exports: { ".": { style: "./../../outside.css" } } },
        { main: "../../outside.css" },
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one manifest at a time, rewriting the same file
        await writeFile(path.join(evil(), "package.json"), JSON.stringify({ name: "evil", ...manifest }));
        stderr = [];

        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await outcome()).toEqual(
          failure(
            `${named()}: @import "evil" resolves to outside.css, outside the package ${inPackage("evil")}; ${OUTSIDE}`,
          ),
        );
      }
    });

    it("fails on an import that reaches a file that is not CSS, from the project or from a package", async () => {
      await writeFile(src("notes.txt"), "plain notes\n");
      await writeFile(path.join(evil(), "x.txt"), "plain notes\n");

      await writeFile(src("app.css"), '@import "./notes.txt";.btn{padding:0}');
      expect(await outcome()).toEqual(
        failure(`${named()}: @import "./notes.txt" is not a .css file; the bundle imports only CSS.`),
      );

      await writeFile(src("app.css"), '@import "evil";.btn{padding:0}');
      await writeFile(path.join(evil(), "evil.css"), '@import "./x.txt";.x{color:red}');
      stderr = [];
      expect(await outcome()).toEqual(
        failure(`${inPackage("evil", "evil.css")}: @import "./x.txt" is not a .css file; the bundle imports only CSS.`),
      );
    });

    it("bundles and copies what a package's stylesheet names inside its package, and a project's stylesheet names anywhere", async () => {
      const kit = path.join(project, "node_modules", "kit");
      const otherKit = path.join(project, "node_modules", "other-kit");
      await mkdir(path.join(kit, "css"), { recursive: true });
      await mkdir(path.join(kit, "fonts"));
      await mkdir(otherKit);
      await mkdir(path.join(root, "shared"));
      await writeFile(path.join(kit, "package.json"), JSON.stringify({ name: "kit", style: "css/kit.css" }));
      await writeFile(
        path.join(kit, "css", "kit.css"),
        '@import "./other.css";@import "other-kit";.k{background:url(./font.woff2)}.f{background:url(../fonts/a.woff2)}',
      );
      await writeFile(path.join(kit, "css", "other.css"), ".o{color:red}");
      await writeFile(path.join(kit, "css", "font.woff2"), "font");
      await writeFile(path.join(kit, "fonts", "a.woff2"), "a");
      await writeFile(path.join(otherKit, "package.json"), JSON.stringify({ name: "other-kit", style: "o.css" }));
      await writeFile(path.join(otherKit, "o.css"), ".ok{color:blue}");
      await writeFile(path.join(root, "shared", "logo.png"), "logo");
      await writeFile(src("app.css"), '@import "kit";.btn{background:url(../../shared/logo.png)}');

      expect(await bundled()).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("dist/app.css")).toBe(
        `/*! frisket */\n.o{color:red}.ok{color:blue}.k{background:url(./assets/${copied("font.woff2", "font")})}.f{background:url(./assets/${copied("a.woff2", "a")})}.btn{background:url(./assets/${copied("logo.png", "logo")})}`,
      );
    });

    it("copies what a package's stylesheet names inside its package where pnpm links the package", async () => {
      const stored = path.join(project, "node_modules", ".pnpm", "kit@1.0.0", "node_modules", "kit");
      await mkdir(stored, { recursive: true });
      await writeFile(path.join(stored, "package.json"), JSON.stringify({ name: "kit", style: "kit.css" }));
      await writeFile(path.join(stored, "kit.css"), ".k{background:url(./font.woff2)}");
      await writeFile(path.join(stored, "font.woff2"), "font");
      await symlink(
        stored,
        path.join(project, "node_modules", "kit"),
        process.platform === "win32" ? "junction" : "dir",
      );
      await writeFile(src("app.css"), '@import "kit";.btn{padding:0}');

      expect(await bundled()).toBe(0);
      expect(stderr).toEqual([]);
      expect(await readOutput("dist/app.css")).toBe(
        `/*! frisket */\n.k{background:url(./assets/${copied("font.woff2", "font")})}.btn{padding:0}`,
      );
    });
  });

  it("is not true or false", async () => {
    await expect(
      buildCss({ stylesheets: [cssFile(src("app.css"))], bundle: "yes" } as never, { cwd: project, files: page }),
    ).rejects.toThrow(
      "build(): bundle is not true or false; write bundle: true to write each stylesheet an @import reaches in its place.",
    );
  });

  it("is turned on by --bundle or by the config, for every config of a list", async () => {
    await writeFile(src("app.css"), '@import "./base.css";.btn{color:red}');
    await writeFile(src("base.css"), ".b{color:blue}");
    await writeFile(
      path.join(project, "bundle.config.mjs"),
      `export default { stylesheets: [${JSON.stringify(src("app.css"))}], content: ["app/views/**/*.html"], output: "dist/app.css" };\n`,
    );
    await writeFile(
      path.join(project, "bundles.config.mjs"),
      `const entry = { stylesheets: [${JSON.stringify(src("app.css"))}], content: ["app/views/**/*.html"] };\nexport default [{ ...entry, output: "dist/a.css", bundle: true }, { ...entry, output: "dist/b.css" }];\n`,
    );

    expect(await build("build", "--config", "bundle.config.mjs", "--no-minify")).toBe(0);
    expect(await readOutput("dist/app.css")).toContain('@import "../src/base.css";');
    expect(await build("build", "--config", "bundle.config.mjs", "--bundle", "--no-minify")).toBe(0);
    expect(await readOutput("dist/app.css")).toBe(
      "/*! frisket */\n.b {\n  color: blue;\n}\n.btn {\n  color: red;\n}\n",
    );
    expect(await build("build", "--config", "bundles.config.mjs", "--no-minify")).toBe(0);
    expect(await readOutput("dist/a.css")).not.toContain("@import");
    expect(await readOutput("dist/b.css")).toContain("@import");
    expect(await build("build", "--config", "bundles.config.mjs", "--bundle", "--no-minify")).toBe(0);
    expect(await readOutput("dist/b.css")).not.toContain("@import");
  });
});

describe("content ! entries", () => {
  const STORY = '<table class="data-table"></table>\n';

  async function failureOf(...argv: string[]): Promise<string> {
    expect(await build(...argv)).toBe(2);
    expect(stderr).toHaveLength(1);

    return stderr[0] ?? "";
  }

  beforeEach(async () => {
    await writeFile(path.join(project, "app", "views", "table.stories.html"), STORY);
  });

  it("reads a file no ! entry matches", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);

    expect(await readOutput()).toContain(".data-table{");
  });

  it("leaves out the files a ! entry matches, from every other entry", async () => {
    expect(
      await build("build", "--content", "app/views/**/*.html", "--content", "!**/*.stories.*", "-o", "app.css"),
    ).toBe(0);

    expect(await readOutput()).toBe(
      `/*! frisket */\n@layer components{.btn{--styles:1}.primary{--styles:1}}@layer utilities{}`,
    );
  });

  it("reads a ! entry in the config from the folder the command runs in, with a leading ./", async () => {
    const config = await writeConfig("stories.config.mjs", 'fixture("styles", ["btn", "data-table"], "components")', [
      "app/views/**/*.html",
      "!./app/views/*.stories.html",
    ]);

    expect(await build("build", "--no-scan", "--config", config, "-o", "app.css")).toBe(0);

    expect(await readOutput()).not.toContain(".data-table{");
  });

  it("builds with a ! entry that matches no file", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "--content", "!**/*.none.*", "-o", "app.css")).toBe(
      0,
    );

    expect(await readOutput()).toContain(".data-table{");
  });

  it("fails on an entry whose every file a ! entry leaves out", async () => {
    expect(
      await failureOf(
        "build",
        "--content",
        "app/views/**/*.html",
        "--content",
        "app/views/*.stories.html",
        "--content",
        "!**/*.stories.*",
        "-o",
        "app.css",
      ),
    ).toBe(
      'frisket: --content "app/views/*.stories.html" matches only files a ! entry leaves out; name the files to read.',
    );
  });

  it.each([
    ["!", 'frisket: content "!" leaves out nothing; write a glob after the !, as in "!**/*.stories.*".'],
    ["! ", 'frisket: content "! " leaves out nothing; write a glob after the !, as in "!**/*.stories.*".'],
    [
      "!!**/*.stories.*",
      'frisket: content "!!**/*.stories.*" starts with more than one !; write one, as in "!**/*.stories.*".',
    ],
  ])("fails on the ! entry %j", async (entry, message) => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "--content", entry, "-o", "app.css")).toBe(
      message,
    );
  });

  it.each(["app/views", "app/views/"])(
    "fails on a ! entry that names the folder %j, with the glob that does",
    async (folder) => {
      expect(
        await failureOf("build", "--content", "app/views/**/*.html", "--content", `!${folder}`, "-o", "app.css"),
      ).toBe(
        `frisket: content "!${folder}" is a folder, and leaves out no file; leave out the files in it, as in "!app/views/**".`,
      );
    },
  );

  it("leaves out files from build()'s content, and never a file given as text", async () => {
    const { fixture } = (await import(pathToFileURL(path.join(project, "fixtures.mjs")).href)) as {
      fixture: (
        name: string,
        classes: string[],
        layer: string,
      ) => NonNullable<Parameters<typeof buildCss>[0]["presets"]>[number];
    };
    const presets = [fixture("api", ["btn", "data-table", "px-1"], "components")];

    const fromDisk = await buildCss(
      { scan: false, dropUnreferenced: false, presets },
      { cwd: project, content: ["app/views/**/*.html", "!**/*.stories.*"] },
    );
    const fromText = await buildCss(
      { scan: false, dropUnreferenced: false, presets },
      { cwd: project, content: ["!**/*.stories.*"], files: [{ path: "a.stories.html", text: '<p class="px-1"></p>' }] },
    );

    expect(fromDisk.css).not.toContain(".data-table{");
    expect(fromText.css).toContain(".px-1{");
  });

  it("answers why from the files left after the ! entries", async () => {
    expect(await build("why", ".data-table", "--content", "app/views/**/*.html", "--content", "!**/*.stories.*")).toBe(
      0,
    );

    expect(stdout[0]).toBe(".data-table not found");
  });
});

describe("keep comments", () => {
  const PAGE = [{ path: "index.html", text: "<p></p>" }];

  async function trimmed(text: string, extra: Partial<Parameters<typeof buildCss>[0]> = {}) {
    // Read from the working directory, with no walk of it, so each notice names the file as written.
    return buildCss({ stylesheets: [cssFile("src/widgets.css", { text })], scan: false, ...extra }, { files: PAGE });
  }

  it("keeps the rule after /* frisket keep */ whole, with every selector and nested rule", async () => {
    const { css, report, notices } = await trimmed(
      "/* frisket keep */\n.tip.show, table #x[data-y]{opacity:1;& .icon{color:red}}\n.gone{color:blue}",
    );

    expect(css).toContain(".tip.show, table #x[data-y]{opacity:1;& .icon{color:red}}");
    expect(css).not.toContain(".gone");
    expect(report.selectors.map(({ selector }) => selector)).toEqual([".gone"]);
    expect(notices).toEqual([]);
  });

  it("keeps an at-rule whole, past whitespace and other comments", async () => {
    const { css } = await trimmed("/* frisket keep */\n/* print */\n@media print{.a{color:red}#b{color:blue}}.c{a:b}");

    expect(css).toContain("@media print{.a{color:red}#b{color:blue}}");
    expect(css).not.toContain(".c{");
  });

  it.each(["/* frisket: keep */", "/* FRISKET KEEP */", "/* frisket keep it */", "/*! frisket keep */"])(
    "reads %s as an ordinary comment",
    async (comment) => {
      const { css } = await trimmed(`${comment}\n.tip{a:b}`);

      expect(css).not.toContain(".tip");
    },
  );

  it("reads the comment's text trimmed", async () => {
    const { css } = await trimmed("/*\n  frisket keep\n*/.tip{a:b}");

    expect(css).toContain(".tip{a:b}");
  });

  it("keeps only the rule after the comment, not one after a declaration or rule between", async () => {
    const { css } = await trimmed(
      "/* frisket keep */.a{a:b}.b{a:b}.c{color:red;/* frisket keep */color:blue;& .d{a:b}}",
    );

    expect(css).toContain(".a{a:b}");
    expect(css).not.toContain(".b{");
    expect(css).not.toContain(".c");
  });

  it("keeps every rule between start and end, at the level where they stand", async () => {
    const { css, notices } = await trimmed(
      ".a{a:b}\n/* frisket keep start */\n.b{a:b}\n@media print{.c{a:b}}\n/* frisket keep end */\n.d{a:b}" +
        "@media screen{.e{a:b}/* frisket keep start */.f{a:b}/* frisket keep end */.g{a:b}}",
    );

    expect(css).toContain(".b{a:b}");
    expect(css).toContain("@media print{.c{a:b}}");
    expect(css).toContain(".f{a:b}");
    for (const gone of [".a{", ".d{", ".e{", ".g{"]) {
      expect(css).not.toContain(gone);
    }
    expect(notices).toEqual([]);
  });

  it("keeps to the end of its block after a start with no end, with a notice naming its line", async () => {
    const { css, notices } = await trimmed(
      "@media print{\n.a{a:b}\n/* frisket keep start */\n.b{a:b}.c{a:b}}\n.d{a:b}",
    );

    expect(css).toContain(".b{a:b}.c{a:b}");
    expect(css).not.toContain(".a{");
    expect(css).not.toContain(".d{");
    expect(notices).toEqual([
      "src/widgets.css:3: /* frisket keep start */ has no end; frisket kept every rule after it to the end of its block.",
    ]);
  });

  it("ignores an end with no start, with a notice naming its line", async () => {
    const { css, notices } = await trimmed(".a{a:b}\r\n/* frisket keep end */\r\n.b{a:b}");

    expect(css).not.toContain(".a{");
    expect(css).not.toContain(".b{");
    expect(notices).toEqual(["src/widgets.css:2: /* frisket keep end */ has no start; frisket ignored it."]);
  });

  it("keeps what a kept rule reads under dropUnreferenced", async () => {
    const { css } = await trimmed(
      ":root{--tone:red;--unused:blue}@keyframes spin{to{rotate:1turn}}@keyframes fade{}" +
        "/* frisket keep */.tip{color:var(--tone);animation:spin 1s}",
      { dropUnreferenced: true },
    );

    expect(css).toContain("--tone:red");
    expect(css).toContain("@keyframes spin");
    expect(css).not.toContain("--unused");
    expect(css).not.toContain("@keyframes fade");
  });

  it("keeps the keyframes and font family a plain keep word names under dropUnreferenced, and none a class names", async () => {
    const { css } = await trimmed(
      "@keyframes spin{to{rotate:1turn}}@keyframes Pulse{}@keyframes fade{}" +
        '@font-face{font-family:"Brand";src:url(brand.woff2)}@font-face{font-family:Other;src:url(other.woff2)}',
      { dropUnreferenced: true, keep: ["spin", "{pulse,brand}", ".fade", ".other"] },
    );

    expect(css).toContain("@keyframes spin");
    expect(css).toContain("@keyframes Pulse");
    expect(css).toContain('font-family:"Brand"');
    expect(css).not.toContain("@keyframes fade");
    expect(css).not.toContain("Other");
  });

  it("reads no keep comment in a package source's CSS", async () => {
    const kit = {
      name: "kit",
      delivery: { replaces: ["kit"] },
      isClass: () => false,
      css: () => "/* frisket keep */#nav{color:red}/* frisket keep start */table{color:blue}",
    };
    const { css, notices } = await buildCss({ presets: [kit] }, { cwd: project, files: PAGE });

    expect(css).not.toContain("#nav{");
    expect(css).not.toContain("table{");
    expect(notices).toEqual([]);
  });
});

describe("a nested selector longer than a million characters with its parents written in", () => {
  const PAGE = [{ path: "index.html", text: '<p class="a b"></p>' }];
  // `.a,.b{` nested in itself, one rule to a line: each level doubles the selectors under it.
  const lists = (levels: number) => `${".a,.b{\n".repeat(levels)}color:red${"}".repeat(levels)}`;
  const trimmed = (...stylesheets: NonNullable<Parameters<typeof buildCss>[0]["stylesheets"]>) =>
    buildCss({ stylesheets }, { cwd: project, files: PAGE });

  it("trims selector lists nested 17 levels deep", async () => {
    const { css } = await trimmed(cssFile("src/widgets.css", { text: lists(17) }));

    expect(css).toContain("color:red");
  });

  it.each([18, 30])(
    "trims selector lists nested %i levels deep",
    async (levels) => {
      const { css } = await trimmed(cssFile("src/widgets.css", { text: lists(levels) }));

      expect(css).toContain("color:red");
    },
    5000,
  );

  it("trims them in a rule a keep comment keeps", async () => {
    const { css } = await trimmed(cssFile("src/widgets.css", { text: `/* frisket keep */\n${lists(30)}` }));

    expect(css).toContain("color:red");
  }, 5000);

  it("trims them after @compose expands the stylesheet", async () => {
    const kit = cssFile("src/kit.css", { text: ".btn{\ncolor:red;\nbackground:blue\n}" });
    const { css } = await trimmed(kit, cssFile("src/widgets.css", { text: `.save{@compose btn}\n${lists(18)}` }));

    expect(css).toContain("color:red");
  });
});

describe("--keep", () => {
  it("keeps each name it gives, its braces expanded, with no config", async () => {
    await rm(path.join(project, "frisket.config.mjs"));
    await writeFile(
      path.join(project, "site.css"),
      ".show{opacity:1}.col-1{order:1}.col-2{order:2}.col-3{order:3}table{color:blue}.unused{color:gray}",
    );

    expect(
      await build(
        "build",
        "site.css",
        "--content",
        "app/views/**/*.html",
        "--keep",
        ".show",
        "--keep",
        ".col-{1..2}",
        "--keep=table",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    expect(await readOutput()).toBe("/*! frisket */\n.show{opacity:1}.col-1{order:1}.col-2{order:2}table{color:blue}");
  });

  it("adds its entries to the config's keep", async () => {
    await writeFile(
      path.join(project, "more.config.mjs"),
      'import { fixture } from "./fixtures.mjs";\n' +
        'export default { dropUnreferenced: false, scan: false, presets: [fixture("kit", ["btn", "alpha", "beta", "gamma"], "components")], keep: [".alpha"] };\n',
    );

    expect(
      await build(
        "build",
        "--config",
        "more.config.mjs",
        "--content",
        "app/views/**/*.html",
        "--keep",
        ".beta",
        "-o",
        "app.css",
      ),
    ).toBe(0);

    expect(await readOutput()).toBe("/*! frisket */\n@layer components{.alpha{--kit:1}.beta{--kit:1}.btn{--kit:1}}");
  });

  it("is the keep entry why gives as the reason", async () => {
    await writeFile(path.join(project, "vendor.css"), "TABLE{color:red}");

    expect(await build("why", "table", "vendor.css", "--content", "app/views/*.html", "--keep", "table")).toBe(0);
    expect(stdout.join("\n")).toBe('table from keep "table"\nvendor.css: TABLE kept\n  table from keep "table"');
  });
});

describe("defineConfig", () => {
  it("returns the configuration it is given", () => {
    const config = { stylesheets: [] };

    expect(defineConfig(config)).toBe(config);
  });

  it("returns a list of configurations as given, each typed", () => {
    const configs = [
      { stylesheets: [], output: "site.css" },
      { stylesheets: [], output: "admin.css" },
    ];
    const typed: readonly { readonly output?: string }[] = defineConfig(configs);

    expect(typed).toBe(configs);
    // @ts-expect-error -- each entry of the list is a configuration, checked as one
    defineConfig([{ stylesheets: [], output: 1 }]);
  });
});

describe("failures", () => {
  /* Runs a build that has to fail, and returns its one line on stderr. */
  async function failureOf(...argv: string[]): Promise<string> {
    expect(await build(...argv)).toBe(2);
    expect(stdout).toEqual([]);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).not.toMatch(/\n\s+at /);

    return stderr[0] ?? "";
  }

  // A quoted variable left empty by a script would name the working directory.
  it.each(["", "  "])("takes a --content of %j as missing", async (entry) => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "--content", entry, "-o", "app.css")).toMatch(
      /^frisket: missing --content;/,
    );
  });

  it("rejects a build without --output", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html")).toBe(
      "frisket: missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.",
    );
  });

  it("takes an --output of only spaces as missing", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "  ")).toMatch(
      /^frisket: missing --output;/,
    );
  });

  it("rejects an unknown flag by name", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css", "--purge")).toBe(
      'frisket: unknown option "--purge"; run "frisket --help" for the options.',
    );
  });

  it("rejects a flag given without its value", async () => {
    expect(await failureOf("build", "-o", "app.css", "--content")).toMatch(/"--content" is missing its value/);
  });

  // `-c` is the config file in Vite, ESLint, and postcss-cli, and was `--content` here until 0.8.
  it.each([["-c", "app/views/**/*.html"], ["-capp/views/**/*.html"], ["-c"]])(
    "refuses %j, naming --content and --config",
    async (...args) => {
      expect(await failureOf("build", ...args, "-o", "app.css")).toBe(
        "frisket: -c is not an option, since other tools read it as the config file; write --content <glob> for the files to read for classes, or --config <file> for the config file.",
      );
    },
  );

  it.each([
    ["-o", "--output"],
    ["--content", "--content"],
    ["--keep", "--keep"],
  ])("says how to give %s a value that starts with a dash", async (flag, name) => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css", flag, "-a.css")).toBe(
      `frisket: option "${name}" is missing its value; to give it a value that starts with a dash, write ${name}=-a.css.`,
    );
  });

  it.each([
    [["--content", "-o", "out.css"], "--content"],
    [["--content", "a.html", "-o", "--no-minify"], "--output"],
    [["--content", "a.html", "--output", "--config", "x.mjs"], "--output"],
  ])("says only that a value is missing when %j gives the next option instead", async (args, name) => {
    expect(await failureOf("build", ...args)).toBe(
      `frisket: option "${name}" is missing its value; run "frisket --help" for the options.`,
    );
  });

  it("refuses a pattern in --keep, which only the config can hold", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "--keep", "/^modal-/", "-o", "app.css")).toBe(
      'frisket: --keep "/^modal-/" is a pattern, which the command line cannot give; name each class, as --keep ".modal-{open,backdrop}", or put the pattern in the config\'s keep, as keep: [/^modal-/].',
    );
  });

  it.each([
    [
      "table td",
      'frisket: --keep: keep holds "table td", which is not one element, class, id, attribute, or custom property name; write each as "table", ".prose", "#app", "[data-theme]", or "--brand", with " *" after it to keep everything inside it too, as ".prose *".',
    ],
    [".col-{1..3", 'frisket: --keep: keep holds ".col-{1..3", which has a { that is never closed.'],
  ])("refuses --keep %j", async (entry, message) => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "--keep", entry, "-o", "app.css")).toBe(
      message,
    );
  });

  it.each([[["why", ".btn"]], [["check", "--pages", "dist/*.html"]]])(
    "refuses a --keep entry that is not one name for %j too",
    async (command) => {
      expect(await failureOf(...command, "--content", "app/views/**/*.html", "--keep", "table td")).toMatch(
        /^frisket: --keep: keep holds "table td"/,
      );
    },
  );

  it("refuses --output given twice", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "a.css", "--output=b.css")).toBe(
      "frisket: --output is given more than once; name one stylesheet to write.",
    );
  });

  it("refuses --config given twice", async () => {
    expect(await failureOf("build", "--config", "a.mjs", "--config", "b.mjs", "-o", "app.css")).toBe(
      "frisket: --config is given more than once; name one config file.",
    );
  });

  it.each([
    [["--report", "a.json", "--report=b.json"], "--report is given more than once; name one file to write."],
    [["--report", "-"], "--report is not a file to write; name one, as in --report frisket-report.json."],
    [["--report", " "], "--report is not a file to write; name one, as in --report frisket-report.json."],
  ])("refuses the report options %j", async (args, message) => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "a.css", ...args)).toBe(
      `frisket: ${message}`,
    );
  });

  it("refuses a report that is the output", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css", "--report", "./app.css")).toBe(
      "frisket: the report and the output are both app.css; name another file for the report.",
    );
  });

  it("refuses a report at the source map path before writing either file", async () => {
    expect(
      await failureOf(
        "build",
        "--content",
        "app/views/**/*.html",
        "-o",
        "app.css",
        "--source-map",
        "--report",
        "./app.css.map",
      ),
    ).toBe("frisket: the report and the source map are both app.css.map; name another file for the report.");
    await expect(readOutput()).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readOutput("app.css.map")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses to write the report over a file that is not a report, and replaces an earlier report", async () => {
    const page = path.join(project, "app", "views", "show.html");

    expect(
      await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css", "--report", "app/views/show.html"),
    ).toBe(
      "frisket: cannot write --report app/views/show.html: it holds something other than a report frisket wrote; name another file, or delete it first.",
    );
    expect(await readFile(page, "utf8")).toBe('<button class="btn primary">Save</button>\n');
    await expect(readFile(path.join(project, "app.css"), "utf8")).rejects.toThrow(/ENOENT/);

    await writeFile(path.join(project, "old.json"), '{ "frisket": "report", "summary": "Dropped 0 selectors." }\n');
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css", "--report", "old.json")).toBe(0);
    expect(JSON.parse(await readFile(path.join(project, "old.json"), "utf8"))).toMatchObject({ frisket: "report" });
  });

  it("refuses - as the output, which would name a file -", async () => {
    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "-")).toMatch(
      /^frisket: --output - would write/,
    );
  });

  it("rejects extra arguments, which an unquoted glob expanded by the shell produces", async () => {
    expect(await failureOf("build", "--content", "app/views/a.html", "app/views/b.html", "-o", "app.css")).toMatch(
      /"app\/views\/b\.html".*quote/,
    );
  });

  it("names the stylesheet argument it cannot read", async () => {
    expect(await failureOf("build", "missing.css", "--content", "app/views/**/*.html", "-o", "app.css")).toMatch(
      /^frisket: cannot read \S*missing\.css: /,
    );
  });

  it("refuses a Sass stylesheet, naming the plugins and the compiled .css file", async () => {
    await writeFile(path.join(project, "site.scss"), "$tone: green;\n.primary { color: $tone; }\n");
    await writeFile(path.join(project, "sass.config.mjs"), 'export default { stylesheets: ["./site.scss"] };\n');

    const message = await failureOf(
      "build",
      "--config",
      "sass.config.mjs",
      "--content",
      "app/views/**/*.html",
      "-o",
      "app.css",
    );

    expect(message).toMatch(/^frisket: css\(\S*site\.scss\): /);
    expect(message).toMatch(
      /\): the frisket command and build\(\) compile no Sass, Less, or Stylus; list the \.css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it\.$/,
    );
  });

  it.each(["app.scss", "app.sass", "app.less", "app.styl", "app.stylus"])(
    "refuses %s named on the command line, naming the plugins and the compiled .css file",
    async (name) => {
      await writeFile(path.join(project, name), ".primary { color: green; }\n");

      expect(await failureOf("build", name, "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
        `frisket: ${name}: the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.`,
      );
    },
  );

  it("fails on a --config that names no file, though a stylesheet is named", async () => {
    await writeFile(path.join(project, "site.css"), ".primary{color:green}");

    expect(
      await failureOf("build", "site.css", "--config", "nope.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toMatch(/^frisket: --config nope\.mjs names no file/);
  });

  it("rejects a missing command", async () => {
    expect(await failureOf("--content", "app/views/**/*.html", "-o", "app.css")).toMatch(
      /^frisket: missing command;.*build/,
    );
  });

  it("rejects an unknown command", async () => {
    expect(await failureOf("watch", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      'frisket: unknown command "watch"; use "build", "why" or "check".',
    );
  });

  it("rejects a Node.js older than the engines floor, naming both versions", async () => {
    const floor = Number(/^>=(\d+)$/.exec(manifest.engines.node)?.[1]);
    nodeVersion = `${floor - 1}.12.0`;

    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      `frisket: this command needs Node.js ${floor} or newer; this is Node.js ${floor - 1}.12.0.`,
    );
  });

  it("with no config and no stylesheet named, fails when no page links one", async () => {
    await rm(path.join(project, "frisket.config.mjs"));

    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: no stylesheet is named, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.",
    );
  });

  it("rejects a --config that names no file", async () => {
    expect(
      await failureOf("build", "--config", "missing.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toBe(`frisket: --config missing.mjs names no file in ${slashed(project)}.`);
  });

  it("names the config when loading it fails", async () => {
    await writeFile(path.join(project, "broken.mjs"), "export default {;\n");

    expect(
      await failureOf("build", "--config", "broken.mjs", "--content", "app/views/**/*.html", "-o", "app.css"),
    ).toMatch(/^frisket: cannot load --config broken\.mjs: /);
  });

  it.each([
    ["no default export", "export const stylesheets = [];", "exports no default object"],
    ["no stylesheets or presets", "export default {};", "lists no stylesheets or presets"],
    ["an empty list of stylesheets", "export default { stylesheets: [] };", "lists no stylesheets or presets"],
    ["an empty path in stylesheets", 'export default { stylesheets: [" "] };', "stylesheet 1 is an empty path"],
    [
      "a 0.7 source with no css method",
      'export default { presets: [{ name: "x", isClass: () => true }] };',
      "preset 1, x, is not a preset",
    ],
    ["a preset with no name", "export default { presets: [{ rules: [] }] };", "preset 1 is not a preset"],
    [
      "a preset with layers that are not names",
      'export default { presets: [{ name: "x", delivery: { replaces: ["x"] }, layers: ["a b"] }] };',
      "preset 1, x, has layers that are not layer names",
    ],
    [
      "a preset with both css and stylesheets",
      'export default { presets: [{ name: "x", delivery: { replaces: ["x"] }, css: () => "", stylesheets: () => [] }] };',
      "x has both css and stylesheets",
    ],
    [
      "a source with no delivery",
      'export default { presets: [{ name: "x", isClass: () => true, css: () => "" }] };',
      "preset 1, x, has no delivery",
    ],
    [
      "variants that are not CSS by name",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "", variants: { md: 1 } }] };',
      "preset 1, x, has variants that are not CSS by name",
    ],
    [
      "a variant named with a colon",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "", variants: { "md:x": "$s{$b}" } }] };',
      'preset 1, x, has the variant "md:x", which no class can be written under',
    ],
    [
      "a variant named with a space",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "", variants: { "md x": "$s{$b}" } }] };',
      'preset 1, x, has the variant "md x", which no class can be written under',
    ],
    [
      "a variant named with nothing",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "", variants: { "": "$s{$b}" } }] };',
      'preset 1, x, has the variant "", which no class can be written under',
    ],
    [
      "content that is not a list",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], content: "a.html" };',
      "content",
    ],
    [
      "keep that is not a list",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keep: "table" };',
      "keep is not a list",
    ],
    [
      "a keep entry that is a whole selector",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keep: ["table td"] };',
      'keep holds "table td", which is not one element, class, id, attribute, or custom property name',
    ],
    [
      "a keep entry with an attribute value",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keep: ["[data-theme=dark]"] };',
      'keep holds "[data-theme=dark]"',
    ],
    [
      "a keep entry with unclosed braces",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keep: [".btn-{a,b"] };',
      'keep holds ".btn-{a,b"',
    ],
    [
      "a keep entry whose braces give too many names",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keep: [".x-{1..200}-{1..200}"] };',
      'keep holds ".x-{1..200}-{1..200}"',
    ],
    [
      "a report that is not a file name",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], report: 42 };',
      'report is not a file to write; name one, as in report: "frisket-report.json".',
    ],
    [
      "a dropUnreferenced that is neither a boolean nor a list",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], dropUnreferenced: "yes" };',
      'dropUnreferenced is not true, false, or a list of kinds; write it as dropUnreferenced: ["property", "keyframes", "font-face"].',
    ],
    [
      "a dropUnreferenced that is an empty list",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], dropUnreferenced: [] };',
      'dropUnreferenced lists no kinds; name one, as in dropUnreferenced: ["keyframes"], or write false.',
    ],
    [
      "a dropUnreferenced that lists an unknown kind",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], dropUnreferenced: ["variables"] };',
      'dropUnreferenced holds "variables", which is not a kind; name "property", "keyframes", or "font-face".',
    ],
    [
      "a dropUnreferenced that lists a kind that is not a string",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], dropUnreferenced: [true] };',
      'dropUnreferenced holds true, which is not a kind; name "property", "keyframes", or "font-face".',
    ],
    [
      "a dropUnreferenced that lists a kind twice",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], dropUnreferenced: ["keyframes", "keyframes"] };',
      'dropUnreferenced lists "keyframes" twice; name each kind once.',
    ],
    [
      "languages that is not an object",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], languages: [".tpl"] };',
      'languages is not an object of file name endings; write it as languages: { ".tpl": "HTML" }.',
    ],
    [
      "a languages ending without its dot",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], languages: { tpl: "HTML" } };',
      'languages names "tpl", which is not a file name ending; write one in lowercase with its dot, as ".tpl".',
    ],
    [
      "a languages name no language has",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], languages: { ".tpl": "Htm" } };',
      'languages maps ".tpl" to "Htm", which is no language',
    ],
    [
      "an unknown key",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keeps: [".show"] };',
      '--config an-unknown-key.mjs: unknown key "keeps"; did you mean "keep"?',
    ],
    [
      "an empty content entry",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], content: ["app/views/**/*.html", ""] };',
      "--config an-empty-content-entry.mjs: content holds an empty entry; remove it or name a path or glob.",
    ],
    [
      "a keep entry that is neither a name nor a pattern",
      'export default { presets: [{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }], keep: [42] };',
      'keep holds 42, which is not one element, class, id, attribute, or custom property name; write each as "table", ".prose", "#app", "[data-theme]", or "--brand", with " *" after it to keep everything inside it too, as ".prose *", or as a pattern, as /^modal-/.',
    ],
  ])("rejects a config with %s", async (_, text, message) => {
    const name = `${_.replaceAll(" ", "-")}.mjs`;

    await writeFile(path.join(project, name), `${text}\n`);

    expect(await failureOf("build", "--config", name, "--content", "app/views/**/*.html", "-o", "app.css")).toContain(
      message,
    );
  });

  it("names the file and the ending when a reader languages maps fails", async () => {
    await writeFile(path.join(project, "app", "views", "page.pug"), "p.btn\n");
    await writeFile(
      path.join(project, "pug-throws.config.mjs"),
      `import { fixture } from "./fixtures.mjs";
export default {
  presets: [fixture("styles", ["btn"], "components")],
  languages: { ".pug": () => { throw new Error("no parser"); } },
};
`,
    );

    const message = await failureOf(
      "build",
      "--config",
      "pug-throws.config.mjs",
      "--content",
      "app/views/*.pug",
      "-o",
      "app.css",
    );

    expect(message).toMatch(/^frisket: cannot read ".*page\.pug" with the reader for "\.pug": no parser$/);
  });

  it("names the source whose CSS fails", async () => {
    const config = await writeConfig(
      "throws.config.mjs",
      'fixture("broken", ["btn"], "components", { css: () => { throw new Error("no data for btn"); } })',
    );

    expect(await failureOf("build", "--config", config, "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: broken: no data for btn",
    );
  });

  it("refuses CSS that is not a string, naming the source", async () => {
    const config = await writeConfig(
      "returns.config.mjs",
      'fixture("odd", ["btn"], "components", { css: () => undefined })',
    );

    expect(await failureOf("build", "--config", config, "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: odd: its CSS is undefined, not a string.",
    );
  });

  it("names the source whose CSS nests more than a thousand levels deep", async () => {
    const config = await writeConfig(
      "deep.config.mjs",
      'fixture("deep", ["btn"], "components", { css: () => ".btn{".repeat(1002) + "color:red" + "}".repeat(1002) })',
    );

    expect(await failureOf("build", "--config", config, "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: deep:1: nests more than 1000 levels deep",
    );
  });

  it("builds a source whose nested selector passes a million characters with its parents written in", async () => {
    const config = await writeConfig(
      "lists.config.mjs",
      'fixture("lists", ["btn"], "components", { css: () => ".btn,.b{\\n".repeat(30) + "color:red" + "}".repeat(30) })',
    );

    expect(await build("build", "--config", config, "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
  }, 10_000);

  it("builds a stylesheet whose nested selector passes a million characters with its parents written in", async () => {
    await writeFile(path.join(project, "lists.css"), `${".a,.b{\n".repeat(30)}color:red${"}".repeat(30)}`);

    expect(await build("build", "lists.css", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
  }, 10_000);

  // Both write each selector out with its parents written in, which no string holds past a few dozen levels.
  it.each([
    ["check", "lists.css", "--pages", "built.html"],
    ["why", ".a", "lists.css"],
  ])(
    "fails %s on a stylesheet whose nested selector passes a million characters with its parents written in",
    async (...argv) => {
      const file = path.join(project, "lists.css");

      await writeFile(path.join(project, "built.html"), "<p></p>");
      await writeFile(file, `${".a,.b{\n".repeat(30)}color:red${"}".repeat(30)}`);

      expect(await failureOf(...argv, "--content", "app/views/**/*.html")).toBe(
        `frisket: ${slashed(path.relative(process.cwd(), file))}: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out`,
      );
    },
    10_000,
  );

  it("rejects a --content entry that matches no file, naming it and the folder it was read from with /", async () => {
    expect(await failureOf("build", "--content", "app/view/**/*.html", "-o", "app.css")).toBe(
      `frisket: --content "app/view/**/*.html" matches no file in ${slashed(project)}; check the path, or run from the project root.`,
    );
    stderr = [];
    expect(await failureOf("build", "--content", "app/views", "-o", "app.css")).toBe(
      `frisket: --content "app/views" is a folder in ${slashed(project)}, not a file; name the files in it, as in "app/views/**/*".`,
    );
  });

  it("rejects a --content entry that matches only the --output", async () => {
    expect(await build("build", "--content", "app/views/**/*.html", "-o", "public/s.css")).toBe(0);
    stdout = [];

    expect(await failureOf("build", "--content", "public/*.css", "-o", "public/s.css")).toBe(
      'frisket: --content "public/*.css" matches only --output public/s.css, which is never read for classes; name the files to read.',
    );
  });

  it("refuses an --output that is a folder, and leaves it", async () => {
    await mkdir(path.join(project, "app.css"));

    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: --output app.css is a folder, not a file; name a stylesheet to write.",
    );
  });

  it.each(["static/", "static\\"])(
    "refuses an --output of %j, which names a folder, and writes nothing",
    async (output) => {
      expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", output)).toBe(
        `frisket: --output ${output} is a folder, not a file; name a stylesheet to write.`,
      );
      expect((await readdir(project)).filter((name) => name.startsWith("static"))).toEqual([]);
    },
  );

  it("refuses a config's output that ends in /, which names a folder, and writes nothing", async () => {
    await writeFile(
      path.join(project, "folder.config.mjs"),
      'import { fixture } from "./fixtures.mjs";\nexport default { presets: [fixture("styles", ["btn"], "components")], output: "dist/" };\n',
    );

    expect(await failureOf("build", "--config", "folder.config.mjs", "--content", "app/views/**/*.html")).toBe(
      "frisket: --output dist/ is a folder, not a file; name a stylesheet to write.",
    );
    expect((await readdir(project)).filter((name) => name.startsWith("dist"))).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("refuses an --output that is a pipe, and leaves it", async () => {
    const pipe = path.join(project, "app.css");

    execFileSync("mkfifo", [pipe]);

    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: --output app.css is a pipe, not a file; name a stylesheet to write.",
    );
    expect((await lstat(pipe)).isFIFO()).toBe(true);
  });

  it("refuses an output that is also a --content file, and leaves it", async () => {
    expect(await failureOf("build", "--content", "app/views/show.html", "-o", "app/views/show.html")).toBe(
      "frisket: --output app/views/show.html is also a --content file; name a stylesheet to write.",
    );
    expect(await readFile(path.join(project, "app", "views", "show.html"), "utf8")).toContain("btn primary");
  });

  it.each([
    ["a rule", ".mine { color: red; }\n"],
    ["a layer order", "@layer theme, base, components, utilities;\n"],
    ["another banner", "/*! normalize.css v8.0.1 | MIT License */\nhtml { line-height: 1.15; }\n"],
    ["a rule before the head", ".mine { color: red; }\n/*! frisket */\n"],
    ["whitespace past the bytes it reads", `${" ".repeat(2048)}.mine { color: red; }`],
    // Another tool's build, as the retired `chs build` of `@codenhub/styles` wrote, which frisket did not write either.
    [
      "another tool's head",
      "/*! tailwindcss v4.3.5 | MIT License | https://tailwindcss.com */\n/*! @codenhub/styles | Apache-2.0 */\n.btn{}",
    ],
  ])("refuses to replace a file that starts with %s, and leaves it", async (_, css) => {
    await writeFile(path.join(project, "app.css"), css);

    expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(
      "frisket: --output app.css holds something this command did not write; move it or name another file.",
    );
    expect(await readOutput()).toBe(css);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses a file it cannot read, and leaves it",
    async () => {
      const file = path.join(project, "app.css");

      await writeFile(file, ".mine { color: red; }");
      await chmod(file, 0o200);

      expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "app.css")).toMatch(
        /^frisket: cannot read --output app\.css to check/,
      );
      await chmod(file, 0o600);
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "names the --output it cannot write, not the file it writes through",
    async () => {
      await mkdir(path.join(project, "locked"), { mode: 0o555 });

      try {
        expect(await failureOf("build", "--content", "app/views/**/*.html", "-o", "locked/app.css")).toBe(
          "frisket: cannot write --output locked/app.css: permission denied (EACCES); check that you can write to it and to its folder, or name another file.",
        );
      } finally {
        await chmod(path.join(project, "locked"), 0o755);
      }
    },
  );
});

describe("a list of configs", () => {
  beforeEach(async () => {
    await mkdir(path.join(project, "styles"));
    await mkdir(path.join(project, "admin"));
    await writeFile(path.join(project, "styles", "site.css"), ".hero{color:red}.primary{color:green}");
    await writeFile(path.join(project, "styles", "admin.css"), ".hero{display:none}.panel{color:blue}.unused{a:b}");
    await writeFile(path.join(project, "app", "views", "home.html"), '<h1 class="hero"></h1>\n');
    await writeFile(path.join(project, "admin", "index.html"), '<div class="hero panel"></div>\n');
  });

  const sheet = (name: string) => JSON.stringify(path.join(project, "styles", name));

  /* A config file exporting `entries`, under a name of its own, as each config is imported once. */
  async function listOf(name: string, entries: string[]): Promise<string> {
    await writeFile(path.join(project, name), `export default [\n${entries.join(",\n")}\n];\n`);

    return name;
  }

  // The site's config and the admin's, each with `more` keys after its own.
  function siteAndAdmin(name: string, more = ["", ""]): Promise<string> {
    return listOf(name, [
      `{ stylesheets: [${sheet("site.css")}], content: ["app/views/**/*.html"], output: "dist/site.css"${more[0]} }`,
      `{ stylesheets: [${sheet("admin.css")}], content: ["admin/**/*.html"], output: "dist/admin.css"${more[1]} }`,
    ]);
  }

  it("adds each --keep entry to every config's keep", async () => {
    const name = await siteAndAdmin("kept.mjs");

    expect(await build("build", "--config", name, "--keep", ".unused", "--no-minify")).toBe(0);
    expect(await readOutput("dist/admin.css")).toMatch(/\.unused/);
  });

  it.each([
    ["sourceMap: true", 'output: "dist/site.css.map"', []],
    ["", 'output: "dist/admin.css", report: "dist/site.css.map"', ["--source-map"]],
  ] as const)("refuses a second config's %s %s at a source map path before writing", async (mapping, second, flags) => {
    const name = await listOf("overlap.mjs", [
      `{ stylesheets: [${sheet("site.css")}], output: "dist/site.css", ${mapping} }`,
      `{ stylesheets: [${sheet("admin.css")}], ${second} }`,
    ]);

    expect(await build("build", "--config", name, ...flags)).toBe(2);
    expect(stderr[0]).toContain("config 1 and config 2 both write dist/site.css.map, as source map and");
    await expect(readOutput("dist/site.css")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("excludes every config's checked pages from the shared project", async () => {
    const name = await siteAndAdmin("separate.mjs", [', pages: ["first.html"]', ', pages: ["second.html"]']);
    await writeFile(path.join(project, "first.html"), '<div class="unused"></div>');
    await writeFile(path.join(project, "second.html"), '<div class="unused"></div>');

    expect(await build("check", "--config", name, "--json")).toBe(1);
    expect(JSON.parse(stdout[0]!).configs[1].keep).toEqual([".unused"]);
  });

  it.each([["dist/site.css.map"], ["dist/site.css"]])(
    "refuses a report at %s in a later config before writing the first output",
    async (report) => {
      const name = await siteAndAdmin("collision.mjs", [", sourceMap: true", `, report: "${report}"`]);

      expect(await build("build", "--config", name)).toBe(2);
      expect(stderr[0]).toContain(`config 1 and config 2 both write ${report}`);
      await expect(readOutput("dist/site.css")).rejects.toMatchObject({ code: "ENOENT" });
    },
  );

  it("builds each config as its own stylesheet, with its own content, keep, and report", async () => {
    const name = await siteAndAdmin("each.mjs", ["", ', keep: [".unused"], report: "dist/admin.json"']);

    expect(await build("build", "--config", name, "--no-minify")).toBe(0);
    expect(stderr).toEqual([]);

    const siteCss = await readOutput("dist/site.css");
    const adminCss = await readOutput("dist/admin.css");

    // The admin's `.hero{display:none}` stays out of the site's stylesheet.
    expect(siteCss).toMatch(/\.hero \{\s*color: red;/);
    expect(siteCss).not.toMatch(/display|panel|unused/);
    expect(adminCss).toMatch(/\.hero \{\s*display: none;[^]*\.panel[^]*\.unused/);
    expect(adminCss).not.toMatch(/red|green/);
    expect(JSON.parse(await readOutput("dist/admin.json"))).toMatchObject({ selectors: [] });
    expect(stdout).toEqual([
      expect.stringMatching(/dist\/site\.css \d+ bytes$/),
      expect.stringMatching(/^styles\/site\.css: kept \d+ of \d+ bytes, \d+% trimmed$/),
      expect.stringMatching(/dist\/admin\.css \d+ bytes$/),
      expect.stringMatching(/dist\/admin\.json: /),
      expect.stringMatching(/^styles\/admin\.css: kept \d+ of \d+ bytes, 0% trimmed$/),
    ]);
  });

  it("adds --content to each config's content", async () => {
    const name = await listOf("content.mjs", [
      `{ stylesheets: [${sheet("site.css")}], output: "dist/site.css" }`,
      `{ stylesheets: [${sheet("admin.css")}], content: ["admin/**/*.html"], output: "dist/admin.css" }`,
    ]);

    expect(await build("build", "--config", name, "--content", "app/views/**/*.html", "--no-minify")).toBe(0);
    expect(await readOutput("dist/site.css")).toMatch(/\.hero[^]*\.primary/);
    expect(await readOutput("dist/admin.css")).toMatch(/\.hero[^]*\.panel/);
  });

  it.each([
    [["-o", "app.css"], "--output"],
    [["--report", "r.json"], "--report"],
  ])("refuses %j, which names no one config's file", async (option, flag) => {
    const name = await siteAndAdmin(`flag-${flag.slice(2)}.mjs`);

    expect(await build("build", "--config", name, ...option)).toBe(2);
    expect(stderr).toEqual([
      `frisket: --config ${name} exports a list of configs, so ${flag} names no one config's file; set ${flag.slice(2)} in each config instead.`,
    ]);
  });

  it.each(["build", "why", "check"])("refuses a stylesheet named on the command line with %s", async (command) => {
    const name = await siteAndAdmin(`named-${command}.mjs`);
    const query = command === "why" ? [".hero"] : [];
    const pages = command === "check" ? ["--pages", "admin/*.html"] : [];

    expect(await build(command, ...query, "extra.css", "--config", name, ...pages)).toBe(2);
    expect(stderr).toEqual([
      `frisket: --config ${name} exports a list of configs, so extra.css belongs to no one config; list it in the stylesheets of the config it is for.`,
    ]);
  });

  it("names the config whose build fails", async () => {
    const name = await listOf("failing.mjs", [
      `{ stylesheets: [${sheet("site.css")}], content: ["app/views/**/*.html"], output: "dist/site.css" }`,
      `{ stylesheets: [${sheet("admin.css")}], content: ["missing/*.html"], output: "dist/admin.css" }`,
    ]);

    expect(await build("build", "--config", name)).toBe(2);
    expect(stderr).toEqual([
      expect.stringMatching(/^frisket: --config failing\.mjs, config 2: --content "missing\/\*\.html" matches no file/),
    ]);
  });

  it("names the config of each notice", async () => {
    await writeFile(path.join(project, "admin", "size.js"), "export const size = (s) => `size-${s}`;\n");
    await writeFile(path.join(project, "styles", "admin.css"), ".size-sm{a:b}");
    const name = await listOf("notices.mjs", [
      `{ stylesheets: [${sheet("site.css")}], content: ["app/views/**/*.html"], output: "dist/site.css" }`,
      `{ stylesheets: [${sheet("admin.css")}], content: ["admin/**/*.js"], output: "dist/admin.css" }`,
    ]);

    expect(await build("build", "--config", name)).toBe(0);
    expect(stderr).toEqual([
      expect.stringMatching(/^frisket: --config notices\.mjs, config 2: admin\/size\.js builds class names/),
    ]);
  });

  it("answers why for each config, under its name", async () => {
    const name = await siteAndAdmin("why.mjs");

    expect(await build("why", "--no-scan", ".panel", "--config", name)).toBe(0);
    expect(stdout).toEqual([
      "--config why.mjs, config 1:",
      "  .panel not found",
      "  .panel appears in no stylesheet.",
      "--config why.mjs, config 2:",
      "  .panel found in admin/index.html:1",
      "  Claimed by styles/admin.css",
      "  styles/admin.css: .panel kept",
      "    .panel from admin/index.html:1",
    ]);
  });

  it("checks each config, and fails when one removed a selector a page uses", async () => {
    const name = await siteAndAdmin("check.mjs");

    await mkdir(path.join(project, "dist"));
    await writeFile(path.join(project, "dist", "index.html"), '<p class="unused"></p>');

    expect(await build("check", "--no-scan", "--config", name, "--pages", "dist/*.html")).toBe(1);
    expect(stderr).toEqual([]);
    expect(stdout).toEqual([
      "--config check.mjs, config 1:",
      "  Checked 1 page: 0 removed selectors match an element.",
      "--config check.mjs, config 2:",
      expect.stringMatching(
        /^ {2}\.unused \([^)]*admin\.css\) matches dist\/index\.html \(1 page\)\. Add to keep: \["\.unused"\]$/,
      ),
      "  Checked 1 page: 1 removed selector matches an element.",
      '  To keep every selector above, add to keep: [".unused"]',
    ]);
  });

  it("checks each config against the pages it names", async () => {
    const name = await siteAndAdmin("pages.mjs", [', pages: ["dist/site/*.html"]', ', pages: ["dist/admin/*.html"]']);

    await mkdir(path.join(project, "dist", "site"), { recursive: true });
    await mkdir(path.join(project, "dist", "admin"), { recursive: true });
    await writeFile(path.join(project, "dist", "site", "index.html"), '<h1 class="hero"></h1>');
    // The admin's trim keeps .primary out of nothing: only the site's removed it, and this is no site page.
    await writeFile(path.join(project, "dist", "admin", "index.html"), '<div class="panel primary"></div>');

    expect(await build("check", "--config", name)).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout).toEqual([
      "--config pages.mjs, config 1:",
      "  Checked 1 page: 0 removed selectors match an element.",
      "--config pages.mjs, config 2:",
      "  Checked 1 page: 0 removed selectors match an element.",
    ]);
  });

  it("checks a config that names no pages against --pages", async () => {
    const name = await siteAndAdmin("some-pages.mjs", [', pages: ["dist/site/*.html"]', ""]);

    await mkdir(path.join(project, "dist", "site"), { recursive: true });
    await writeFile(path.join(project, "dist", "site", "index.html"), '<h1 class="hero"></h1>');
    await writeFile(path.join(project, "dist", "other.html"), '<p class="unused"></p>');

    expect(await build("check", "--no-scan", "--config", name, "--pages", "dist/*.html")).toBe(1);
    expect(stdout).toEqual([
      "--config some-pages.mjs, config 1:",
      "  Checked 1 page: 0 removed selectors match an element.",
      "--config some-pages.mjs, config 2:",
      expect.stringMatching(/^ {2}\.unused \([^)]*admin\.css\) matches dist\/other\.html \(1 page\)\./),
      "  Checked 1 page: 1 removed selector matches an element.",
      '  To keep every selector above, add to keep: [".unused"]',
    ]);
  });

  it("fails naming the config that has no pages, given no --pages", async () => {
    const name = await siteAndAdmin("no-pages.mjs", [', pages: ["dist/site/*.html"]', ""]);

    await mkdir(path.join(project, "dist", "site"), { recursive: true });
    await writeFile(path.join(project, "dist", "site", "index.html"), '<h1 class="hero"></h1>');

    expect(await build("check", "--config", name)).toBe(2);
    expect(stderr).toEqual([
      'frisket: --config no-pages.mjs, config 2: missing --pages; name the HTML your build wrote, as in --pages "dist/**/*.html", or list it as pages in the config, after building the site.',
    ]);
  });

  it("fails naming the config whose pages match no file", async () => {
    const name = await siteAndAdmin("lost-pages.mjs", [', pages: ["dist/site/*.html"]', ', pages: ["nowhere/*.html"]']);

    await mkdir(path.join(project, "dist", "site"), { recursive: true });
    await writeFile(path.join(project, "dist", "site", "index.html"), '<h1 class="hero"></h1>');

    expect(await build("check", "--config", name)).toBe(2);
    expect(stderr[0]).toBe(
      `frisket: --config lost-pages.mjs, config 2: pages "nowhere/*.html" matches no file in ${slashed(project)}; check the path, or run from the project root.`,
    );
  });

  it("with --watch, builds again only the config whose files changed", async () => {
    const name = await siteAndAdmin("watch.mjs");
    const stop = new AbortController();
    const done = run(["build", "--no-scan", "--config", name, "--watch"], {
      cwd: project,
      nodeVersion,
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      signal: stop.signal,
    });
    const built = (output: string) => stdout.filter((line) => line.endsWith(" bytes") && line.includes(output)).length;

    await vi.waitFor(() => expect(stdout).toContain("watching for changes; press Ctrl+C to stop."), { timeout: 5000 });
    writeFileSync(path.join(project, "admin", "new.html"), '<p class="unused"></p>\n');
    await vi.waitFor(async () => expect(await readOutput("dist/admin.css")).toContain(".unused"), { timeout: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect([built("site.css"), built("admin.css")]).toEqual([1, 2]);

    stop.abort();
    expect(await done).toBe(0);
    expect(stderr).toEqual([]);
  });

  it("with --watch, asks once for a restart when the file changes, and builds no config again", async () => {
    const name = await siteAndAdmin("restart.mjs");
    const stop = new AbortController();
    // Every config reads the project, the config file among its files.
    const done = run(["build", "--config", name, "--watch"], {
      cwd: project,
      nodeVersion,
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      signal: stop.signal,
    });

    await vi.waitFor(() => expect(stdout).toContain("watching for changes; press Ctrl+C to stop."), { timeout: 5000 });
    await writeFile(path.join(project, name), `${await readFile(path.join(project, name), "utf8")}// edited\n`);
    await vi.waitFor(
      () => expect(stderr).toEqual([`frisket: --config ${name} changed; restart the command to use it.`]),
      {
        timeout: 5000,
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 400));

    stop.abort();
    expect(await done).toBe(0);
    expect(stdout.filter((line) => line.endsWith(" bytes"))).toHaveLength(2);
    expect(stderr).toHaveLength(1);
  });

  describe("with --watch, a folder that cannot be watched", () => {
    const UNWATCHABLE =
      "cannot watch admin/secret: permission denied (EACCES); check that you can read it and every folder in it.";
    // Each watch the command started, with how often it was closed.
    let started: { close: ReturnType<typeof vi.fn> }[];

    beforeEach(() => {
      started = [];
    });
    afterEach(() => {
      vi.mocked(watch).mockImplementation(actualWatch);
    });

    function startingWith(fail: (watching: Watch, index: number) => Watch): void {
      vi.mocked(watch).mockImplementation((options) => {
        const watching = actualWatch(options);
        const close = vi.fn(watching.close);

        started.push({ close });

        return fail({ ...watching, close }, started.length - 1);
      });
    }

    it("stops every config's watch, and exits with 2, when one cannot watch a folder its build again read", async () => {
      const name = await siteAndAdmin("unwatched.mjs");
      startingWith((watching, index) =>
        index === 1 ? { ...watching, run: () => Promise.reject(new Error(UNWATCHABLE)) } : watching,
      );

      expect(await build("build", "--no-scan", "--config", name, "--watch")).toBe(2);
      expect(stderr).toEqual([`frisket: ${UNWATCHABLE}`]);
      expect(started.map(({ close }) => close.mock.calls.length > 0)).toEqual([true, true]);
    });

    it("closes the watches it started, and exits with 2, when a later config's cannot start", async () => {
      const name = await siteAndAdmin("unstarted.mjs");
      vi.mocked(watch).mockImplementation((options) => {
        if (started.length === 1) {
          throw new Error(UNWATCHABLE);
        }
        const watching = actualWatch(options);
        const close = vi.fn(watching.close);

        started.push({ close });

        return { ...watching, close };
      });

      expect(await build("build", "--no-scan", "--config", name, "--watch")).toBe(2);
      expect(stderr).toEqual([`frisket: ${UNWATCHABLE}`]);
      expect(started.map(({ close }) => close.mock.calls.length > 0)).toEqual([true]);
    });
  });
});

describe("replacing an output", () => {
  it.each([
    ["it wrote", "/*! frisket */\n@layer theme{}"],
    ["of no bytes", ""],
    ["of whitespace alone", "﻿\r\n  \n"],
  ])("replaces a file %s", async (_, css) => {
    await writeFile(path.join(project, "app.css"), css);

    expect(await build("build", "--content", "app/views/**/*.html", "-o", "app.css")).toBe(0);
    expect(await readOutput()).toMatch(/^\/\*! frisket \*\/\n/);
  });
});

/* Every other test runs the command's code; these run the file `bin` names, as
   an installed package does. */
describe("the command", () => {
  const cli = path.resolve(import.meta.dirname, "cli.ts");
  const spawn = (...argv: string[]) =>
    spawnSync(process.execPath, [cli, ...argv], {
      cwd: project,
      encoding: "utf8",
    });

  it("builds and prints one line on stdout", async () => {
    const result = spawn("build", "--content", "app/views/**/*.html", "-o", "app.css");
    const { size } = await stat(path.join(project, "app.css"));

    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(`${slashed(path.join(project, "app.css"))} ${size} bytes\n`);
    expect(result.status).toBe(0);
  });

  it("fails with one frisket: line on stderr", () => {
    const result = spawn("build", "--content", "missing/**/*.html", "-o", "app.css");

    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^frisket: --content [^\n]*\n$/);
  });

  it("prints usage with --help", () => {
    const result = spawn("--help");

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^Usage: frisket build /);
    expect(result.stdout).toContain("--config <file>");
    expect(result.stdout).toContain("frisket check [<stylesheet.css> ...] --pages <glob>");
  });

  it("prints the package version with --version", () => {
    expect(spawn("--version").stdout).toBe(`${manifest.version}\n`);
  });

  /* An installed package runs `dist/cli.js`, and the config's `import "frisket"`
     loads `dist/index.js`: the two must share one copy of the code that knows a
     `css()` source, or the command treats it as a package's (#937). */
  it("knows a css() source made by the built package", async () => {
    const dist = path.resolve(import.meta.dirname, "../dist");
    await writeFile(path.join(project, "app.css"), ".cta{@compose btn;color:red}.gone{color:blue}\n");
    await writeFile(
      path.join(project, "built.config.mjs"),
      `import { css } from ${JSON.stringify(pathToFileURL(path.join(dist, "index.js")).href)};
import { fixture } from "./fixtures.mjs";
export default {
  presets: [fixture("kit", [], "components", { compose: (name) => (name === "btn" ? "&{padding:1rem}" : undefined) })], stylesheets: [css("./app.css")],
  content: ["page.html"],
  output: "out.css",
  report: "report.json",
};
`,
    );
    await writeFile(path.join(project, "page.html"), '<a class="cta"></a>\n');

    const result = spawnSync(process.execPath, [path.join(dist, "cli.js"), "build", "--config", "built.config.mjs"], {
      cwd: project,
      encoding: "utf8",
    });

    expect(result.stderr).toBe("");
    // Lightning CSS, when installed, may merge the composed rule into the class's own.
    const output = await readOutput("out.css");

    expect(output).toMatch(/\.cta\{[^}]*padding:1rem/);
    expect(output).toMatch(/\.cta\{[^}]*color:red/);
    expect(JSON.parse(await readOutput("report.json")).selectors).toContainEqual({
      source: "./app.css",
      selector: ".gone",
      missing: [".gone"],
    });
  });
});

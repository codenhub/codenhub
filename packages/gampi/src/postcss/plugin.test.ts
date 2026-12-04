import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parse, purge, serialize } from "../index.ts";
import { type Config, css as cssFile, type Source } from "../source.ts";
import { gampi } from "./plugin.ts";

let project: string;
let cwd: string;

beforeEach(async () => {
  // As the system resolves it, so a Windows 8.3 short name in the temporary folder does not differ from what the plugin reports.
  project = realpathSync.native(await mkdtemp(path.join(tmpdir(), "gampi-postcss-")));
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
  return postcss([gampi(config)]).process(css, { from });
}

describe("gampi/postcss: an import a source replaces", () => {
  it("becomes the CSS the source writes for the classes the project's files name", async () => {
    await writeFiles({ "index.html": `<button class="btn">Save</button>` });

    const { css } = await run(`@import "fixture-kit";\n.own{color:teal}`, { sources: [kit()] });

    expect(css).toBe(`.btn{color:red}\n.own{color:teal}`);
  });

  it("becomes each entry's own CSS, named by a string or a url()", async () => {
    await writeFiles({ "index.html": `<button class="btn chip">Save</button>` });

    const { css } = await run(`@import url(fixture-kit);@import 'fixture-kit/extra';`, { sources: [kit()] });

    expect(css).toBe(`.btn{color:red}.chip{color:black}`);
  });

  it("may follow other imports, which it leaves for postcss-import", async () => {
    await writeFiles({ "index.html": `<button class="btn">Save</button>` });

    const { css } = await run(`@import "./base.css";\n@import "fixture-kit";`, { sources: [kit()] });

    expect(css).toBe(`@import "./base.css";\n.btn{color:red}`);
  });

  it("fails naming an import that follows it, which would be ignored after its rules", async () => {
    await expect(run(`@import "fixture-kit";\n@import "./base.css";`, { sources: [kit()] })).rejects.toThrow(
      `gampi/postcss: @import "./base.css" follows @import "fixture-kit", which gampi replaces with rules, and an @import after a rule is ignored; move it above @import "fixture-kit".`,
    );
  });

  it("fails naming an import with conditions, whose rules it cannot wrap", async () => {
    await expect(run(`@import "fixture-kit" layer(vendor);`, { sources: [kit()] })).rejects.toThrow(
      `gampi/postcss: @import "fixture-kit" has conditions (layer(vendor)), which gampi cannot keep; import it plainly.`,
    );
  });

  it("leaves a stylesheet that imports no source alone, reading no file", async () => {
    const input = `@import "./base.css";\n.own{color:teal}`;
    const result = await run(input, { sources: [kit()], content: ["templates/*.html"] });

    expect(result.css).toBe(input);
    expect(result.messages).toEqual([]);
  });
});

describe("gampi/postcss: a plain stylesheet", () => {
  const WIDGETS = ".widget{color:red}.gadget{color:blue}";

  it("is trimmed where a stylesheet imports it, by a path relative to that stylesheet", async () => {
    await writeFiles({ "index.html": `<p class="widget">Hi</p>`, "src/vendor/widgets.css": WIDGETS });

    const { css } = await run(`@import "./vendor/widgets.css";`, { sources: [cssFile("src/vendor/widgets.css")] });

    expect(css).toBe(`.widget{color:red}`);
  });

  it("keeps its relative paths reaching the same files from the stylesheet that imports it", async () => {
    await writeFiles({
      "index.html": `<p class="widget">Hi</p>`,
      "src/vendor/widgets.css": `@import "./reset.css";.widget{background:url(./badge.svg)}`,
    });

    const { css } = await run(`@import "./vendor/widgets.css";`, { sources: [cssFile("src/vendor/widgets.css")] });

    expect(css).toBe(`@import "./vendor/reset.css";.widget{background:url(./vendor/badge.svg)}`);
  });

  it("reads the stylesheet again on each run, so an edit to it reaches the next", async () => {
    await writeFiles({ "index.html": `<p class="widget badge">Hi</p>`, "src/vendor/widgets.css": WIDGETS });

    const plugin = gampi({ sources: [cssFile("src/vendor/widgets.css")] });
    const from = path.join(project, "src", "app.css");
    const input = `@import "./vendor/widgets.css";`;

    expect((await postcss([plugin]).process(input, { from })).css).toBe(`.widget{color:red}`);

    await writeFiles({ "src/vendor/widgets.css": ".widget{color:green}.badge{color:teal}" });

    expect((await postcss([plugin]).process(input, { from })).css).toBe(`.widget{color:green}.badge{color:teal}`);
  });

  it("leaves another stylesheet of the same name alone", async () => {
    await writeFiles({ "src/vendor/widgets.css": WIDGETS, "src/other/widgets.css": ".other{color:red}" });

    const input = `@import "./other/widgets.css";`;

    expect((await run(input, { sources: [cssFile("src/vendor/widgets.css")] })).css).toBe(input);
  });
});

describe("gampi/postcss: a stylesheet of a source's own", () => {
  it("is appended to the stylesheet that imports the import it follows", async () => {
    await writeFiles({ "index.html": `<i class="mk-star"></i>` });

    const { css } = await run(`@import "fixture-marks";\n.own{color:teal}`, { sources: [marks()] });

    expect(css).toBe(`@import "fixture-marks";\n.own{color:teal}\n.mk-star{content:"star"}`);
  });

  it("is not appended to a stylesheet that does not import it", async () => {
    await writeFiles({ "index.html": `<i class="mk-star"></i>` });

    expect((await run(`.own{color:teal}`, { sources: [marks()] })).css).toBe(`.own{color:teal}`);
  });
});

describe("gampi/postcss: which files are read", () => {
  it("reads every file under the working directory, leaving out what .gitignore excludes", async () => {
    await writeFiles({
      ".gitignore": "dist/\n",
      "src/views/page.html": `<button class="btn">Save</button>`,
      "dist/bundle.js": `"card"`,
    });

    const { css } = await run(`@import "fixture-kit";`, { sources: [kit()] });

    expect(css).toBe(`.btn{color:red}`);
  });

  it("reads the files outside the working directory a content entry names", async () => {
    const shared = realpathSync.native(await mkdtemp(path.join(tmpdir(), "gampi-postcss-shared-")));

    try {
      await writeFile(path.join(shared, "card.html"), `<div class="card"></div>`);

      const { css } = await run(`@import "fixture-kit";`, {
        sources: [kit()],
        content: [`${path.relative(project, shared).split(path.sep).join("/")}/*.html`],
      });

      expect(css).toBe(`.card{color:blue}`);
    } finally {
      await rm(shared, { recursive: true, force: true });
    }
  });

  it("fails naming a content entry that matches no file", async () => {
    await expect(run(`@import "fixture-kit";`, { sources: [kit()], content: ["templates/*.html"] })).rejects.toThrow(
      `gampi/postcss: content "templates/*.html" matches no file in ${project}; check the path, which is read from the working directory.`,
    );
  });

  it("reports the working directory and each content folder as dependencies", async () => {
    await writeFiles({ "templates/card.html": `<div class="card"></div>` });

    const from = path.join(project, "src", "app.css");
    const { messages } = await run(`@import "fixture-kit";`, { sources: [kit()], content: ["templates/*.html"] }, from);

    expect(messages).toEqual([
      { type: "dir-dependency", plugin: "gampi", dir: project, glob: "**/*", parent: from },
      { type: "dir-dependency", plugin: "gampi", dir: path.join(project, "templates"), glob: "**/*", parent: from },
    ]);
  });
});

describe("gampi/postcss: the configuration", () => {
  it("fails naming the plugin for a configuration with no sources", () => {
    expect(() => gampi({} as Config)).toThrow(/^gampi\/postcss: /);
  });

  it("fails naming the plugin and the source for a source with no delivery", () => {
    expect(() => gampi({ sources: [{ ...kit(), delivery: undefined as never }] })).toThrow(
      /^gampi\/postcss: the configuration: source 1, fixture-kit, has no delivery; /,
    );
  });

  it("fails naming the plugin and an example for a content that is not a list", () => {
    expect(() => gampi({ sources: [kit()], content: "src" as unknown as string[] })).toThrow(
      `gampi/postcss: content must be an array of paths or globs, as in content: ["../shared/**/*.html"].`,
    );
  });
});

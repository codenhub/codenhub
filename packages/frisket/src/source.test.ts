import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { css, loadStylesheets, type Source, stylesheetOf } from "./source.ts";

const STYLESHEET = String.raw`/*! widgets | MIT */
.card { color: red; }
.card .title, .other { font-weight: bold; }
@media (width >= 48rem) { .md\:card { padding: 1rem; } }
body { margin: 0; }
`;

let folder: string;
let file: string;

/** `file` as messages name it, with `/` on Windows too. */
function slashed(file: string): string {
  return file.replaceAll("\\", "/");
}

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "frisket-source-"));
  file = path.join(folder, "widgets.css");
  await writeFile(file, STYLESHEET);
});

afterEach(async () => {
  await rm(folder, { force: true, recursive: true });
});

describe("css", () => {
  it("is named after the file and replaces imports of it", () => {
    const source = css(file);

    expect(source.name).toBe(slashed(file));
    expect(source.delivery).toEqual({ replaces: [file] });
  });

  it("claims the classes the stylesheet defines, compiled variants among them", () => {
    const source = css(file);

    expect(["card", "title", "other", "md:card"].filter((word) => source.isClass(word))).toEqual([
      "card",
      "title",
      "other",
      "md:card",
    ]);
  });

  // A selector does not say which class a rule belongs to, so a variant the stylesheet does not compile is not written.
  it("claims no variant the stylesheet does not compile, and no other word", () => {
    const source = css(file);

    expect(["hover:card", "md:other", "body", "widgets"].some((word) => source.isClass(word))).toBe(false);
  });

  it("keeps the rules that can match the classes found, and every rule that names no class", async () => {
    const written = await css(file).css(new Set(["card"]));

    expect(written).toContain(".card { color: red; }");
    expect(written).toContain("/*! widgets | MIT */");
    expect(written).toContain("body { margin: 0; }");
    expect(written).not.toContain(".title");
    expect(written).not.toContain(".other");
    expect(written).not.toContain("@media");
  });

  it("keeps a selector of a list only when it can match", async () => {
    const written = await css(file).css(new Set(["card", "title"]));

    expect(written).toMatch(/\.card \.title\s*\{/);
    expect(written).not.toContain(".other");
  });

  // A project that reads its whole `src/` reads the stylesheet too, which names every class it holds.
  it("takes the stylesheet itself for a copy, and nothing else", () => {
    const source = css(file);

    expect(source.isCopy?.(STYLESHEET)).toBe(true);
    expect(source.isCopy?.('<div class="card">')).toBe(false);
  });

  it("reads the stylesheet relative to the working directory", () => {
    const relative = path.relative(process.cwd(), file);

    expect(css(relative).isClass("card")).toBe(true);
  });

  it("reads the text it is given in place of the file, which need not exist", async () => {
    const missing = path.join(folder, "missing.css");
    const source = css(missing, { text: ".chip{color:red}.gone{color:blue}" });

    expect(source.name).toBe(slashed(missing));
    expect(source.isClass("chip")).toBe(true);
    expect(source.isClass("card")).toBe(false);
    expect(source.isCopy?.(".chip{color:red}.gone{color:blue}")).toBe(true);
    expect(await source.css(new Set(["chip"]), undefined)).toBe(".chip{color:red}");
  });

  it("expands a @compose in the text it is given once loaded", async () => {
    const kit: Source = {
      name: "fixture-kit",
      delivery: { replaces: ["fixture-kit"] },
      isClass: () => false,
      css: () => "",
      compose: (name) => (name === "btn" ? "&{padding:1rem}" : undefined),
    };
    const source = css(path.join(folder, "missing.css"), { text: ".btn-save{@compose btn}" });

    await loadStylesheets([kit, source]);

    expect(await source.css(new Set(["btn-save"]), undefined)).toBe(".btn-save{padding:1rem}");
  });

  it.each([
    [{ txt: ".a{x:1}" }, 'css(): unknown option "txt"; did you mean "text"?'],
    [{ body: ".a{x:1}" }, 'css(): unknown option "body"; css() takes text.'],
  ])("refuses the unknown option %j before reading the file", (options, message) => {
    expect(() => css("nope.css", options as never)).toThrow(new TypeError(message));
  });

  it("takes text given as undefined, and reads the file", () => {
    expect(css(file, { text: undefined }).isClass("card")).toBe(true);
  });

  it("refuses a text that is not a string", () => {
    expect(() => css(file, { text: 42 as never })).toThrow(new TypeError(`css(${file}): text is not a string.`));
  });

  it("names the file it cannot read", () => {
    const missing = path.join(folder, "missing.css");

    expect(() => css(missing).isClass("card")).toThrow(`cannot read ${slashed(missing)}`);
  });

  describe("a path that names no file, from the folder it is read from", () => {
    // Reads `file` from `folder`, as a project's command does from its root.
    function readFrom(file: string): () => boolean {
      return () => {
        const cwd = process.cwd();

        process.chdir(folder);
        try {
          return css(file).isClass("card");
        } finally {
          process.chdir(cwd);
        }
      };
    }

    it("points it at its path under node_modules, when a package there holds it", async () => {
      await mkdir(path.join(folder, "node_modules", "kit"), { recursive: true });
      await writeFile(path.join(folder, "node_modules", "kit", "kit.css"), ".card{x:1}");

      expect(readFrom("kit/kit.css")).toThrow(
        'cannot read kit/kit.css; a package\'s stylesheet is listed by its path, as "./node_modules/kit/kit.css": ',
      );
    });

    it.each(["src/app.css", "no-such-package/dist/x.css"])(
      "gives %s no hint, when no package under node_modules holds it",
      (missing) => {
        expect(readFrom(missing)).toThrow(new RegExp(`^cannot read ${missing.replaceAll(/[./]/g, "\\$&")}: `));
      },
    );
  });

  it("gives no hint for a path into node_modules that is missing", () => {
    expect(() => css("node_modules/no-such-package/dist/x.css").isClass("card")).toThrow(
      /^cannot read node_modules\/no-such-package\/dist\/x\.css: /,
    );
  });

  it.each(["app.scss", "app.sass", "app.less", "app.styl", "app.stylus"])(
    "takes %s, which claims nothing until a plugin hands over the CSS compiled from it",
    async (name) => {
      const compiled = path.join(folder, name);

      await writeFile(compiled, "$tone: red;\n.card { color: $tone; }\n");

      const source = css(compiled);

      expect(stylesheetOf(source)!.isCompiled).toBe(true);
      expect(source.isClass("card")).toBe(false);

      await stylesheetOf(source)!.load([source], undefined, ".card{color:red}.other{color:blue}");

      expect(source.isClass("card")).toBe(true);
      expect(await source.css(new Set(["card"]))).toBe(".card{color:red}");
    },
  );

  it("keeps a compiled stylesheet's CSS when loaded again, never reading its source", async () => {
    const compiled = path.join(folder, "app.scss");

    await writeFile(compiled, ".source{color:red}");

    const source = css(compiled);

    await stylesheetOf(source)!.load([source], undefined, ".card{color:red}");
    await loadStylesheets([source]);

    expect(source.isClass("card")).toBe(true);
    expect(source.isClass("source")).toBe(false);
  });

  it("composes a compiled stylesheet's own classes, and none of them for another stylesheet", async () => {
    const compiled = css(path.join(folder, "app.scss"));
    const plain = css(file);

    await stylesheetOf(compiled)!.load([compiled, plain], undefined, ".btn{padding:1rem}.btn-save{@compose btn}");

    expect(await compiled.css(new Set(["btn-save"]))).toBe(".btn-save{padding:1rem}");
    expect(compiled.compose!("btn")).toBeUndefined();
  });

  it("refuses text for a compiled stylesheet, since text is CSS", () => {
    const compiled = path.join(folder, "app.scss");

    expect(() => css(compiled, { text: ".card{}" })).toThrow(
      `css(${compiled}): text is CSS, so it names a .css file; the CSS of a Sass, Less, or Stylus file is the one its build compiles.`,
    );
  });

  it.each(["card.module.scss", "card.module.sass", "card.module.less", "card.module.styl"])(
    "refuses %s, a CSS module compiled from one",
    (name) => {
      const compiled = path.join(folder, name);

      expect(() => css(compiled)).toThrow(
        `css(${compiled}): frisket trims a CSS module only as a .module.css file; leave this one out of stylesheets, and it ships whole.`,
      );
    },
  );

  it("fails naming the file when read directly with a @compose in it", async () => {
    await writeFile(file, ".btn-save{@compose btn}");

    expect(() => css(file).isClass("btn-save")).toThrow(
      `${slashed(file)} uses @compose, which only the frisket command and plugins expand.`,
    );
  });

  it("claims and trims a composed class once loaded with the sources that compose it", async () => {
    await writeFile(file, ".btn-save{@compose btn}.btn-unused{@compose btn}");

    const kit: Source = {
      name: "fixture-kit",
      delivery: { replaces: ["fixture-kit"] },
      isClass: () => false,
      css: () => "",
      compose: (name) => (name === "btn" ? "&{padding:1rem}" : undefined),
    };
    const source = css(file);

    await loadStylesheets([kit, source]);

    expect(source.isClass("btn-save")).toBe(true);
    expect(source.isClass("btn")).toBe(false);
    expect(await source.css(new Set(["btn-save"]))).toBe(".btn-save{padding:1rem}");
  });
});

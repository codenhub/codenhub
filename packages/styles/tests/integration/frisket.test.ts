import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { LAYER_ORDER, LAYERS, VARIANTS } from "@codenhub/style-system";
import { classesOf, findClasses, parse } from "frisket/preset";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { styles } from "../../src/frisket";
import { findPackageRoot, readAestheticNames } from "../../src/trim";
import { frisketBuild } from "../frisket-build";
import { type Asked, asked } from "../preset-source";

const packageRoot = path.resolve(import.meta.dirname, "../..");
const PAGE = '<div class="card md:primary px-1.5 md:flex-col"><button class="btn soft">Save</button></div>\n';
const BUTTON = '<button class="btn primary">Save</button>\n';
// What the complete stylesheet the preset writes starts with: Tailwind's banner, then the package's head.
const HEADED = /^\/\*! tailwindcss [^*]*\*\/\n\/\*! @codenhub\/styles \| Apache-2\.0 \*\/\n/;

// The classes `frisket build` hands the preset: the words of `text` it claims.
function claimed(source: Asked, text: string): Set<string> {
  return new Set(findClasses(text, { has: (word: string) => source.isClass(word) }));
}

// What the preset writes for a project whose files hold `text`.
async function cssFor(text: string, aesthetics: readonly string[] = []): Promise<string> {
  const source = asked(styles({ aesthetics }));

  return await source.css(claimed(source, text));
}

/* A rule whose selector list starts with the class. A class can also appear
   inside another class's selector, as `.neutral.tooltip-bubble` and
   `:is(.data-table, .data-table tr).neutral` do in the `neutral` family rules
   that ship with every build, without its component being built. */
function ruleFor(className: string): RegExp {
  return new RegExp(String.raw`(?:^|[{}])\s*\.${className}(?![\w-])`);
}

describe("styles()", () => {
  it("claims the package's classes and the utilities, under the variants", () => {
    const source = asked(styles());

    expect(["btn", "md:primary", "px-1.5", "md:flex-col"].filter((word) => source.isClass(word))).toEqual([
      "btn",
      "md:primary",
      "px-1.5",
      "md:flex-col",
    ]);
    expect(source.isClass("save")).toBe(false);
    expect(source.isClass("md:save")).toBe(false);
  });

  it("fails on an aesthetic the package does not ship", () => {
    expect(() => styles({ aesthetics: ["nope"] })).toThrow(/unknown aesthetic "nope"; choose from /);
  });

  /* `./aesthetics/tw` is the Tailwind source of every aesthetic, an export
     beside the aesthetics, not one of them. */
  it("does not take the Tailwind source of the aesthetics for an aesthetic", () => {
    expect(() => styles({ aesthetics: ["tw"] })).toThrow(
      'unknown aesthetic "tw"; choose from chunky-tile, cyber, glass, neobrutalism, pixel, sketch.',
    );
  });

  it("replaces each import of the package's stylesheets", () => {
    const { delivery } = styles();

    expect(delivery).toEqual({
      replaces: [
        "@codenhub/styles",
        "@codenhub/styles/components",
        "@codenhub/styles/native",
        "@codenhub/styles/aesthetics",
        ...readAestheticNames().map((name) => `@codenhub/styles/aesthetics/${name}`),
      ],
    });
  });

  it("writes an entry trimmed, with the utilities only in a complete stylesheet", async () => {
    const source = asked(styles());
    const found = claimed(source, PAGE);
    const native = await source.css(found, "@codenhub/styles/native");
    const [aesthetic] = readAestheticNames();
    const untrimmed = await readFile(path.join(packageRoot, "dist", "native.css"), "utf8");

    expect(native).toContain(".px-1\\.5{");
    expect(native).toContain(".md\\:primary");
    expect(native.length).toBeLessThan(untrimmed.length);
    expect(await source.css(found, `@codenhub/styles/aesthetics/${aesthetic}`)).not.toContain(".px-1\\.5{");
  });

  it("fails on an entry it does not replace", async () => {
    await expect(asked(styles()).css(new Set(), "@codenhub/styles/tw")).rejects.toThrow(
      "@codenhub/styles does not replace @codenhub/styles/tw.",
    );
  });
});

describe("the complete stylesheet it writes", () => {
  it("holds only the classes the files use", async () => {
    const css = await cssFor(BUTTON);

    expect(css).toMatch(ruleFor("btn"));
    expect(css).not.toMatch(ruleFor("data-table"));
    expect(css).not.toMatch(ruleFor("tooltip-bubble"));
  });

  it("keeps a variant of a class the files use", async () => {
    const css = await cssFor('<button class="btn md:lg hover:primary">Save</button>\n');

    expect(css).toContain(String.raw`.md\:lg{`);
    expect(css).toContain(String.raw`.hover\:primary:hover{`);
    expect(css).not.toContain(String.raw`.md\:sm{`);
    expect(css).not.toContain(String.raw`.focus\:primary`);
  });

  it("writes a utility under stacked variants, the outermost first", async () => {
    const css = await cssFor('<div class="md:hover:flex">Save</div>\n');

    expect(css).toContain(
      String.raw`@media (min-width:48rem){@media (hover:hover){.md\:hover\:flex:hover{display:flex}}}`,
    );
  });

  it("writes a stacked utility after the single variants below its highest one", async () => {
    const css = await cssFor('<div class="sm:lg:mt-2 md:mt-4 lg:mt-1 xl:mt-3">Save</div>\n');
    const at = (name: string) => css.indexOf(String.raw`.${name.replaceAll(":", "\\:")}{`);

    expect(at("md:mt-4")).toBeLessThan(at("sm:lg:mt-2"));
    expect(at("lg:mt-1")).toBeLessThan(at("sm:lg:mt-2"));
    expect(at("sm:lg:mt-2")).toBeLessThan(at("xl:mt-3"));
  });

  it("writes the Tailwind utilities the files use, with the theme values they read", async () => {
    const css = await cssFor('<div class="mt-4 md:flex hover:underline max-w-md mt-13">Save</div>\n');

    expect(css).toContain(".mt-4{margin-top:calc(var(--spacing) * 4)}");
    expect(css).toContain(String.raw`@media (min-width:48rem){.md\:flex{display:flex}}`);
    expect(css).toContain(String.raw`@media (hover:hover){.hover\:underline:hover{text-decoration-line:underline}}`);
    expect(css).toContain(".max-w-md{max-width:var(--container-md)}");
    expect(css).toContain("--container-md:28rem");
    // Off the list: Tailwind compiles any step, the generator only those it names.
    expect(css).not.toContain(".mt-13");
    expect(css).not.toContain("--container-lg");
  });

  it("writes the variants and utilities 0.14.0 added, group-hover under the group marker", async () => {
    const css = await cssFor(
      '<a class="card group"><span class="invisible group-hover:visible group-hover:primary">→</span>' +
        '<button class="btn disabled:soft motion-reduce:flex focus-within:pill -mt-4 truncate cursor-pointer">Go</button></a>\n',
    );

    expect(css).toContain(String.raw`:is(:where(.group):hover .group-hover\:visible){visibility:visible}`);
    expect(css).toContain(String.raw`:is(:where(.group):hover .group-hover\:primary){--intent-color:`);
    expect(css).toContain(String.raw`.disabled\:soft:disabled{`);
    expect(css).toContain(String.raw`.focus-within\:pill:focus-within{`);
    expect(css).toContain(String.raw`@media (prefers-reduced-motion:reduce){.motion-reduce\:flex:not(`);
    expect(css).toContain(".-mt-4{margin-top:calc(var(--spacing) * -4)}");
    expect(css).toContain(".truncate{");
    expect(css).toContain(".cursor-pointer{cursor:pointer}");
  });

  it("writes no utility and no theme value the files do not use", async () => {
    const css = await cssFor(BUTTON);

    expect(css).not.toMatch(ruleFor("mt-4"));
    expect(css).not.toContain("--container-md");
  });

  it("finds a class written as a framework's class directive", async () => {
    expect(await cssFor("<div class:soft={isQuiet}></div>\n")).toMatch(ruleFor("soft"));
  });

  it("starts with the package's head after Tailwind's banner, then the layer order", async () => {
    const css = await cssFor(BUTTON);

    expect(css).toMatch(HEADED);
    expect(css.replace(HEADED, "").startsWith(LAYER_ORDER)).toBe(true);
  });

  it("writes the layer order for an aesthetic alone", async () => {
    const [name] = readAestheticNames();
    const css = await asked(styles()).css(new Set(["btn"]), `@codenhub/styles/aesthetics/${name}`);

    expect(css.replace(/^(?:\/\*![^]*?\*\/\n?)*/, "").startsWith(LAYER_ORDER)).toBe(true);
  });

  /* `.theme-dark` is written by a script at run time, so no file names it. */
  it("keeps the classes a page gets at run time", async () => {
    expect(await cssFor(BUTTON)).toContain(".theme-dark");
  });

  it("is the complete stylesheet when the files name every class", async () => {
    const complete = await readFile(path.join(packageRoot, "dist", "index.css"), "utf8");
    // Read with frisket's own parser, so an escaped name such as `md\:lg` is named whole.
    const names = classesOf(parse(complete));

    // With the layer order, which the preset writes after the head.
    expect(await cssFor([...names].join(" "))).toBe(complete.replace(HEADED, (head) => head + LAYER_ORDER));
  });

  it("adds each aesthetic asked for after the package's own, and no other", async () => {
    const aesthetics = readAestheticNames().slice(0, 2);
    const plain = await cssFor(BUTTON);
    const css = await cssFor(BUTTON, aesthetics);

    expect(aesthetics).toHaveLength(2);
    expect(plain).not.toMatch(ruleFor(aesthetics[0]!));
    expect(css.startsWith(plain)).toBe(true);
    expect(css).toMatch(ruleFor(aesthetics[0]!));
    expect(css).toMatch(ruleFor(aesthetics[1]!));
  });

  /* Every browser StyleKit supports has `color-mix()` and `@property`, so
     Tailwind's fallbacks for older ones would be bytes that never apply. */
  it("writes no fallback for a browser below the supported ones", async () => {
    const css = await cssFor('<div class="btn mt-4 md:flex"></div>\n');

    expect(css).not.toContain("color-mix(in lab, red, red)");
    expect(css).not.toContain("@layer properties");
  });
});

/* Django's collectstatic copies the package's dist/ into staticfiles/, and a
   second build can name the first one's output: each names every class it
   holds, so read as content the whole stylesheet shipped. */
describe("a copy of the package's files", () => {
  it("claims every file the package ships under dist/", async () => {
    const source = styles();
    const dist = path.join(packageRoot, "dist");
    const files = (await readdir(dist, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());

    const missed = await Promise.all(
      files.map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name);

        return (await source.isCopy!(await readFile(file, "utf8"))) ? [] : [path.relative(dist, file)];
      }),
    );

    expect(files.length).toBeGreaterThan(0);
    expect(missed.flat()).toEqual([]);
  });

  it("claims what an earlier version shipped: its class list and its tables", async () => {
    const source = styles();
    const classes = JSON.parse(await readFile(path.join(packageRoot, "dist", "classes.json"), "utf8")) as {
      classes: string[];
    };
    const table = JSON.parse(await readFile(path.join(packageRoot, "dist", "utilities.json"), "utf8")) as {
      tailwind: string;
    };

    // A class list as 0.9.0 to 0.11.0 shipped it, in purge/classes.json, and an older version's class table.
    expect(await source.isCopy!(JSON.stringify(classes.classes.slice(1), undefined, 2))).toBe(true);
    expect(await source.isCopy!(JSON.stringify({ ...classes, classes: classes.classes.slice(1) }, undefined, 2))).toBe(
      true,
    );
    // And an older version's utility table, which names every utility and, in 0.12.0, the variants.
    expect(
      await source.isCopy!(JSON.stringify({ ...table, tailwind: "4.0.0", variants: VARIANTS }, undefined, 2)),
    ).toBe(true);
  });

  it("claims a stylesheet the preset wrote", async () => {
    expect(await styles().isCopy!(await cssFor(BUTTON))).toBe(true);
  });

  it("does not claim a project's file, or a safelist written as a JSON list of classes", async () => {
    const source = styles();

    expect(await source.isCopy!(PAGE)).toBe(false);
    expect(await source.isCopy!('["data-table"]\n')).toBe(false);
  });
});

/* frisket 0.5.0 judges elements, ids, and attribute names itself after the
   source writes, so the command's output is the source's, less the rules for
   what the page does not show, such as `[data-theme=dark]` and `table`. The
   classes stay the source's to judge. */
describe("frisket build", () => {
  /* Lightning CSS, which minifies the command's output, folds the source's
     layer statement into the layers' first blocks, so the order is read from
     where each layer first appears. */
  it("writes its head, then the source's head, the four layers in order, and the classes the source writes", async () => {
    const built = frisketBuild({ "views/show.html": PAGE });
    const written = await cssFor(PAGE);
    const named = [...built.matchAll(/@layer ([\w.,\s]+)[{;]/g)].flatMap((match) =>
      match[1]!.split(",").map((name) => name.trim()),
    );

    expect(built.startsWith("/*! frisket */\n")).toBe(true);
    expect(built.slice("/*! frisket */\n".length)).toMatch(HEADED);
    // A sublayer, as `families` nested in `utilities`, comes after the four.
    expect([...new Set(named)].slice(0, LAYERS.length)).toEqual(LAYERS);
    expect(classesOf(parse(built))).toEqual(classesOf(parse(written)));
  });

  it("drops the rules for elements and attributes no file shows", async () => {
    const built = frisketBuild({ "views/show.html": PAGE });
    const written = await cssFor(PAGE);

    expect(written).toContain("[data-theme=dark]");
    expect(written).toMatch(/(?:^|[{}])table\{/);
    expect(built).not.toContain("[data-theme=dark]");
    expect(built).not.toMatch(/(?:^|[{}])table\{/);
    expect(built).toMatch(/(?:^|[{}])button\{/);
  });

  it("adds the aesthetics the configuration asks for", async () => {
    const aesthetics = readAestheticNames().slice(0, 1);

    expect(classesOf(parse(frisketBuild({ "views/show.html": PAGE }, aesthetics)))).toEqual(
      classesOf(parse(await cssFor(PAGE, aesthetics))),
    );
  });

  it("loads the built preset, which imports only Node.js built-ins and frisket/preset", async () => {
    const bundle = await readFile(path.join(packageRoot, "dist", "frisket.js"), "utf8");
    const imports = bundle.split("\n").filter((line) => line.startsWith("import "));

    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((line) => !/ from "(?:node:[\w/]+|frisket\/preset)";$/.test(line))).toEqual([]);
    expect(bundle).not.toMatch(/\b(?:require|import)\(/);
  });
});

/* The preset runs from `src/trim/` in the tests and from `dist/` once built,
   two different depths below the package root, so the root is found by
   walking up. */
describe("findPackageRoot", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "styles-root-test-"));
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it("returns the nearest folder above that holds a package.json", async () => {
    const nested = path.join(root, "pkg", "dist", "deep");

    await mkdir(nested, { recursive: true });
    await writeFile(path.join(root, "pkg", "package.json"), "{}\n");

    expect(findPackageRoot(nested)).toBe(path.join(root, "pkg"));
  });

  it("returns the folder itself when it holds the package.json", async () => {
    await writeFile(path.join(root, "package.json"), "{}\n");

    expect(findPackageRoot(root)).toBe(root);
  });
});

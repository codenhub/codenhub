import path from "node:path";

import { describe, expect, it } from "vitest";

import { addBuilt, type Built, builtNotices } from "./built.ts";
import { shownByKeep } from "./core/keep.ts";
import { cssFile as css, type Source } from "./source.ts";

const cwd = path.resolve("project");
const file = (name: string) => path.join(cwd, name);

function notices(
  stylesheet: string,
  builds: Record<string, string[]>,
  used: string[] = [],
  inside?: ReadonlySet<string>,
  words: Record<string, string[]> = {},
): string[] {
  const source = css("app.css", { text: stylesheet });
  const built: Built = new Map();

  for (const [name, prefixes] of Object.entries(builds)) {
    addBuilt(built, file(name), prefixes, new Set(words[name]));
  }

  return builtNotices(built, [source], new Map<Source, Set<string>>([[source, new Set(used)]]), inside, cwd);
}

describe("builtNotices", () => {
  it("names the dropped classes a start of a built name reaches, and the keep entry for them", () => {
    expect(notices(".size-sm{a:b}.size-lg{a:b}.card{a:b}", { "src/App.tsx": ["size-"] }, ["card"])).toEqual([
      'src/App.tsx builds class names that start with "size-" at runtime, and no file writes .size-lg, .size-sm whole, ' +
        'so their rules were dropped. If the code can build them, add them to keep, as ".size-{lg,sm}".',
    ]);
  });

  it("leaves out the classes a file writes whole, and says nothing when none is left", () => {
    expect(notices(".size-sm{a:b}.size-lg{a:b}", { "a.js": ["size-"] }, ["size-lg"])[0]).toContain('".size-sm"');
    expect(notices(".size-sm{a:b}", { "a.js": ["size-"] }, ["size-sm"])).toEqual([]);
  });

  it("leaves out a class whose rules the trim kept for another reason", () => {
    // `keep: [".prose *"]` keeps what is inside `.prose`, and an `:is()` stays while one branch is found.
    expect(notices(".prose .tone-red{a:b}", { "a.js": ["tone-"] }, ["prose"], new Set([".prose"]))).toEqual([]);
    expect(notices(":is(.tone-red,.card){a:b}", { "a.js": ["tone-"] }, ["card"])).toEqual([]);
    expect(notices(":is(.tone-red,.card){a:b}.tone-blue{a:b}", { "a.js": ["tone-"] }, ["card"])[0]).toContain(
      'as ".tone-blue".',
    );
  });

  it("says nothing for a start no class of the stylesheet has", () => {
    expect(notices(".card{a:b}", { "a.js": ["api/users-", "size-"] })).toEqual([]);
  });

  it("asks for only the classes the code builds when there are many, and counts what a pattern would keep", () => {
    const classes = Array.from({ length: 12 }, (_, n) => `.btn-${n}{a:b}`).join("");
    const [notice] = notices(classes, { "a.js": ["btn-"], "b.js": ["btn-"], "c.js": ["btn-"] });

    expect(notice).toBe(
      'a.js, b.js, and 1 more file build class names that start with "btn-" at runtime, and no file writes 12 classes, ' +
        "as .btn-0, .btn-1, .btn-10 whole, so their rules were dropped. If the code builds some of them, add those to keep, " +
        'as ".btn-{0,1,10}"; the pattern /^btn-/ keeps all 12, so add it only if the code can build any of them.',
    );
  });

  it("suggests first the classes whose rest a file that builds the start writes as a string", () => {
    const variants = ["check", "close", "group", "lg", "link", "outline-dark", "primary", "secondary", "sm", "toolbar"];
    const classes = variants.map((variant) => `.btn-${variant}{a:b}`).join("");
    const [notice] = notices(
      classes,
      { "Button.js": ["btn-"], "Other.js": [] },
      [],
      undefined,
      // `"btn-" + variant` with `variant = "secondary"`; another file's words do not count.
      { "Button.js": ["btn", "btn-", "secondary", "outline-dark"], "Other.js": ["primary"] },
    );

    expect(notice).toContain("no file writes 10 classes, as .btn-outline-dark, .btn-secondary, .btn-check whole");
    expect(notice).toContain('add those to keep, as ".btn-{outline-dark,secondary,check}"');
  });

  it("gives one notice for starts that overlap, under the shortest", () => {
    const found = notices(".d-none{a:b}.d-block{a:b}.d-md-none{a:b}.text-red{a:b}", {
      "a.js": ["d-"],
      "b.js": ["d-md-", "text-"],
    });

    expect(found).toEqual([
      'a.js and b.js build class names that start with "d-" at runtime, and no file writes .d-block, .d-md-none, ' +
        '.d-none whole, so their rules were dropped. If the code can build them, add them to keep, as ".d-{block,md-none,none}".',
      'b.js builds class names that start with "text-" at runtime, and no file writes .text-red whole, so their rules ' +
        'were dropped. If the code can build them, add them to keep, as ".text-red".',
    ]);
  });

  it("suggests first, among starts that overlap, the classes whose rest after its own start a file writes", () => {
    const [notice] = notices(
      ".d-none{a:b}.d-block{a:b}.d-md-none{a:b}.d-md-flex{a:b}",
      { "a.js": ["d-"], "b.js": ["d-md-"] },
      [],
      undefined,
      // `"d-md-" + size` with `size = "none"`, which is not `d-none`.
      { "b.js": ["none"] },
    );

    expect(notice).toContain('add them to keep, as ".d-{md-none,block,md-flex,none}"');
  });

  it("writes each name as keep reads it, escaping the characters keep reserves", () => {
    const entryOf = (notice: string) => JSON.parse(/as (".*")\.$/.exec(notice)![1]!) as string;

    expect(notices(".md\\:flex{a:b}", { "a.js": ["md:"] })[0]).toContain('as ".md:flex".');
    for (const [stylesheet, prefix, kept] of [
      [".cols-\\[1fr\\2c 2fr\\]{a:b}", "cols-", ["cols-[1fr,2fr]"]],
      [".w-\\[10px\\]{a:b}.w-\\{a\\}{a:b}", "w-", ["w-[10px]", "w-{a}"]],
    ] as const) {
      const entry = entryOf(notices(stylesheet, { "a.js": [prefix] })[0]!);

      expect([...shownByKeep([entry], "test").classes].toSorted()).toEqual(kept);
    }
  });
});

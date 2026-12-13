import path from "node:path";

import { describe, expect, it } from "vitest";

import { addBuilt, type Built, builtNotices } from "./built.ts";
import { shownByKeep } from "./claims.ts";
import { css, type Source } from "./source.ts";

const cwd = path.resolve("project");
const file = (name: string) => path.join(cwd, name);

function notices(
  stylesheet: string,
  builds: Record<string, string[]>,
  used: string[] = [],
  inside?: ReadonlySet<string>,
): string[] {
  const source = css("app.css", { text: stylesheet });
  const built: Built = new Map();

  for (const [name, prefixes] of Object.entries(builds)) {
    addBuilt(built, file(name), prefixes);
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

  it("gives a pattern for many classes and counts the files past two", () => {
    const classes = Array.from({ length: 12 }, (_, n) => `.btn-${n}{a:b}`).join("");
    const [notice] = notices(classes, { "a.js": ["btn-"], "b.js": ["btn-"], "c.js": ["btn-"] });

    expect(notice).toContain("a.js, b.js, and 1 more file build");
    expect(notice).toContain("no file writes 12 classes, as .btn-0, .btn-1, .btn-10 whole");
    expect(notice).toContain("as /^btn-/.");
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

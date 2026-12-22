/* The bytes the package's `frisket` source wrote with frisket 0.7, recorded
   before it became a 0.8 preset, which must write the same. Each file under
   `tests/fixtures/frisket-0.7/` is what the 0.7 source returned for one set of
   classes, so a difference here is a change to what a project ships. A
   deliberate one updates the files with `vitest -u`, and says why in the
   changelog. */
import path from "node:path";

import { findClasses } from "frisket/preset";
import { describe, expect, it } from "vitest";

import { styles, type StylesOptions } from "../../src/frisket";
import { type Asked, asked } from "../preset-source";

const FIXTURES = path.resolve(import.meta.dirname, "../fixtures/frisket-0.7");

function sourceOf(options?: StylesOptions): Asked {
  return asked(styles(options));
}

/* A page that names the package's classes, plain and under variants, and
   utilities: plain, negative, under each kind of variant, reading a theme
   value the stylesheet lacks (`max-w-2xl`, `font-serif`), and a fraction. The
   last words are no class of the package. A word under stacked variants,
   which 0.7 did not claim, is left out; frisket.test.ts tests what one
   writes. */
const PAGE = [
  "btn primary soft card alert-icon md:primary hover:soft 2xl:compact group-hover:active dark:ghost",
  "flex md:flex-col px-1.5 mt-4 -m-2 -mt-2 basis-1 max-w-2xl font-serif leading-loose text-2xl aspect-video",
  "w-1/2 z-10 gap-4 grid-cols-3 hover:underline focus-visible:underline sm:hidden lg:grid-cols-3 dark:hidden",
  "motion-reduce:hidden group-hover:flex disabled:hidden",
  "save md:save",
].join(" ");

const ENTRIES = [
  "@codenhub/styles",
  "@codenhub/styles/components",
  "@codenhub/styles/native",
  "@codenhub/styles/aesthetics",
  "@codenhub/styles/aesthetics/glass",
];

function claimed(source: Asked, text: string): Set<string> {
  return new Set(findClasses(text, { has: (word: string) => source.isClass(word) }));
}

const fixture = (name: string) => path.join(FIXTURES, `${name}.css.snap`);

describe("styles() writes the bytes frisket 0.7 wrote", () => {
  it("claims the words it claimed", async () => {
    const source = sourceOf();
    const words = PAGE.split(" ");

    await expect(`${words.filter((word) => source.isClass(word)).join("\n")}\n`).toMatchFileSnapshot(
      fixture("claimed"),
    );
  });

  it("writes the complete stylesheet for frisket build", async () => {
    const source = sourceOf();

    await expect(await source.css(claimed(source, PAGE))).toMatchFileSnapshot(fixture("complete"));
  });

  it("writes the complete stylesheet with no class found", async () => {
    await expect(await sourceOf().css(new Set())).toMatchFileSnapshot(fixture("complete-empty"));
  });

  it("writes the aesthetics after the complete stylesheet", async () => {
    const source = sourceOf({ aesthetics: ["glass", "pixel"] });

    await expect(await source.css(claimed(source, PAGE))).toMatchFileSnapshot(fixture("complete-aesthetics"));
  });

  it.each(ENTRIES)("writes the stylesheet that replaces %s", async (entry) => {
    const source = sourceOf();
    const name = entry.replace("@codenhub/styles", "entry").replaceAll("/", "-");

    await expect(await source.css(claimed(source, PAGE), entry)).toMatchFileSnapshot(fixture(name));
  });

  it("composes the classes it composed", async () => {
    const source = sourceOf();
    const names = ["btn", "card", "alert-icon", "primary", "auto-grid", "flex", "mt-4", "save"];
    const composed = await Promise.all(
      names.map(async (name) => `${name}: ${(await source.compose?.(name)) ?? "(none)"}`),
    );

    await expect(`${composed.join("\n")}\n`).toMatchFileSnapshot(fixture("composed"));
  });
});

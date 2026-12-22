/* The bytes the package's `frisket` source wrote with frisket 0.7, recorded
   before it became a 0.8 preset, which must write the same. Each file under
   `tests/fixtures/frisket-0.7/` is what the 0.7 source returned for one set of
   classes, so a difference here is a change to what a project ships. A
   deliberate one updates the files with `vitest -u`, and says why in the
   changelog. */
import { readFileSync } from "node:fs";
import path from "node:path";

import { findClasses } from "frisket/preset";
import { describe, expect, it, vi } from "vitest";

import type { IconFamilyData } from "../../src/core/types.js";
import { icons, type IconsOptions } from "../../src/frisket.js";
import { type Asked, asked } from "../preset-source.js";

const packageRoot = path.resolve(import.meta.dirname, "../..");
const FIXTURES = path.join(packageRoot, "tests/fixtures/frisket-0.7");

const family = (prefix: string) =>
  JSON.parse(readFileSync(path.join(packageRoot, "data", prefix, "icons.json"), "utf8")) as IconFamilyData;
const FAMILIES = [family("lucide"), family("line-md")];

function sourceOf(options: IconsOptions = {}): Asked {
  return asked(icons({ defaultPrefix: "lucide", families: FAMILIES, ...options }));
}

/* Icons of both families, by the default family and by prefix, with a
   stroke width and an animated icon's static fallback, under variants, and
   the size, motion, and hover classes of the base rules. The last words are
   no class of the package, and `nope:ic-xl`, under a variant the package
   lacks, is read by its parts. It stands where 0.7's page held
   `md:hover:ic-xl`, which 0.7 read the same way and a 0.8 preset claims
   whole, under stacked variants. */
const PAGE = [
  "ic ic-heart ic-search md:ic-arrow-left ic-lucide-house ic-heart/1.5 ic-search/3 hover:ic-heart",
  "ic-line-md-account-alert-loop ic-line-md-account-add/1.5 md:ic-lg ic-xs dark:ic-sm ic-anim-spin",
  "ic-on-hover ic-trigger nope:ic-xl ic-nope",
  "icon my-ic-heart ic- ic-heart/x ic-[x] -ic-heart",
].join(" ");

function claimed(source: Asked, text: string): Set<string> {
  return new Set(findClasses(text, { has: (word: string) => source.isClass(word) }));
}

const fixture = (name: string) => path.join(FIXTURES, `${name}.css.snap`);

describe("icons() writes the bytes frisket 0.7 wrote", () => {
  it("claims the words it claimed", async () => {
    const source = sourceOf();
    const words = PAGE.split(" ");

    await expect(`${words.filter((word) => source.isClass(word)).join("\n")}\n`).toMatchFileSnapshot(
      fixture("claimed"),
    );
    await expect(`${[...claimed(source, PAGE)].join("\n")}\n`).toMatchFileSnapshot(fixture("found"));
  });

  it.each<[string, IconsOptions]>([
    ["default", {}],
    ["prefix", { prefix: "ux" }],
    ["no-base", { injectBase: false }],
    ["stroke-width", { strokeWidth: 1.25 }],
  ])("writes the icons' CSS with options %s", async (name, options) => {
    const source = sourceOf(options);
    const page = options.prefix === undefined ? PAGE : PAGE.replaceAll("ic-", `${options.prefix}-`);

    await expect(await source.css(claimed(source, page))).toMatchFileSnapshot(fixture(name));
  });

  it("writes the base rules alone with no class found", async () => {
    await expect(await sourceOf().css(new Set())).toMatchFileSnapshot(fixture("empty"));
    expect(await sourceOf({ injectBase: false }).css(new Set())).toBe("");
  });

  it("writes no banner, and warns, with attribution off", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      const source = sourceOf({ attribution: "off" });

      await expect(await source.css(claimed(source, PAGE))).toMatchFileSnapshot(fixture("attribution-off"));
      await expect(`${warn.mock.calls.map((call) => String(call[0])).join("\n")}\n`).toMatchFileSnapshot(
        fixture("attribution-off-warning"),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

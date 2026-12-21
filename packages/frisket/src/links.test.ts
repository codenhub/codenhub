import { describe, expect, it } from "vitest";

import { stylesheetHrefs } from "./links.ts";
import { growth, MAX_GROWTH } from "./test-utils.ts";

describe("stylesheetHrefs", () => {
  it("reads the href of each link whose rel holds stylesheet, in any case", () => {
    expect(
      stylesheetHrefs(
        `<link rel="stylesheet" href="a.css"><LINK REL="Stylesheet" HREF='b.css'><link href="c.css" rel="icon">` +
          `<link\nrel="preload stylesheet"\nhref=d.css/><link rel="stylesheet" href="e.css" href="f.css">`,
      ),
    ).toEqual(["a.css", "b.css", "d.css/", "e.css"]);
  });

  it("reads a tag to the > that ends it, past a < before it", () => {
    expect(
      stylesheetHrefs(`<link rel="stylesheet" title="a<b" href="a.css"><linkx rel="stylesheet" href="b.css">`),
    ).toEqual(["a.css"]);
    expect(stylesheetHrefs(`<link rel="stylesheet" href="a.css" <link rel="stylesheet" href="b.css">`)).toEqual([
      "a.css",
    ]);
    expect(stylesheetHrefs(`<link rel="stylesheet" href="a.css"`)).toEqual([]);
  });

  it("reads links that never end in linear time", async () => {
    expect(
      await growth((scale) =>
        expect(stylesheetHrefs(`<link rel="stylesheet" href="a.css">${"<link ".repeat(5000 * scale)}`)).toEqual([
          "a.css",
        ]),
      ),
    ).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("reads a link with a long attribute name in linear time", async () => {
    expect(
      await growth((scale) =>
        expect(stylesheetHrefs(`<link ${"a".repeat(12_500 * scale)} rel="stylesheet" href="a.css">`)).toEqual([
          "a.css",
        ]),
      ),
    ).toBeLessThan(MAX_GROWTH);
  }, 30_000);
});

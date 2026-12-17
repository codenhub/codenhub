import { describe, expect, it } from "vitest";

import { forMatching, loadPeers, matchPages } from "./check.ts";

describe("forMatching", () => {
  it.each([
    // Pseudo-elements, as either syntax writes them, and states are left out.
    [".a::before", ".a"],
    [".a:before", ".a"],
    [".a::part(label):hover", ".a"],
    [".a:HOVER:focus-visible", ".a"],
    [".a:checked", ".a"],
    [".a:future-state(x)", ".a"],
    // A compound left empty matches any element.
    [":hover", "*"],
    [".a > :hover", ".a > *"],
    // Structure stays.
    [".a:nth-child(2n+1)", ".a:nth-child(2n+1)"],
    ["li:nth-child(2 of .x)", "li:nth-child(2 of .x)"],
    [".a:where(:empty)", ".a:where(:empty)"],
    [".a:not(.a)", ".a:not(.a)"],
    [".a:disabled", ".a:disabled"],
    [".a:first-child + .b", ".a:first-child + .b"],
    // A state inside a selector list or :has() is left out of its argument.
    [".a:is(.b:hover, .c)", ".a:is(.b, .c)"],
    [".a:has(> .b:focus)", ".a:has(> .b)"],
    // Counting by a state cannot be tested.
    ["li:nth-child(2 of .x:hover)", "li"],
    // Escapes, attribute values, and strings are not read as pseudo-classes.
    [".md\\:hover", ".md\\:hover"],
    ['.md\\:tag[data-label=":hover"]:first-child', '.md\\:tag[data-label=":hover"]:first-child'],
    ["[title='a)b']:hover", "[title='a)b']"],
  ])("%s → %s", (selector, expected) => {
    expect(forMatching(selector)).toBe(expected);
  });

  /* An element may or may not be in a state, so inside a negation a state reads
     as absent: `:not(:hover)` must not turn into `:not(*)`, which never matches. */
  it.each([
    [".a:not(:hover)", ".a"],
    [".a:not(.b:hover)", ".a"],
    [".a:not(.b, .c:focus)", ".a:not(.b)"],
    [".a:not(:is(.b:hover))", ".a"],
    [".a:not(:has(.b:hover))", ".a"],
    [".a:not(.b:future(x))", ".a"],
    [":not(:hover)", "*"],
    [".a:not(:not(:hover))", ".a:not(:not(*))"],
    [".a:not(:is(.b, .c:hover))", ".a:not(:is(.b))"],
  ])("keeps %s able to match, as %s", (selector, expected) => {
    expect(forMatching(selector)).toBe(expected);
  });

  it.each([
    ["selector lists", ":is(", ".a:hover", ".a"],
    ["negations", ".a:not(", ".b:hover", ".b"],
    ["relative selectors", ":has(> ", ".a:hover", ".a"],
  ])("reads %s nested a thousand deep", (_, open, inner, expected) => {
    expect(forMatching(`${open.repeat(1000)}${inner}${")".repeat(1000)}`)).toBe(
      `${open.repeat(1000)}${expected}${")".repeat(1000)}`,
    );
  });
});

describe("matchPages", () => {
  const removed = (selector: string) => ({ source: "app.css", selector, missing: [".a"] });

  it("lists the pages each selector matches, and counts one it cannot read as a match", async () => {
    const pages = [
      { file: "one.html", text: '<ul class="a"><li>x</li></ul>' },
      { file: "two.html", text: '<ol><li class="a">x</li></ol>' },
    ];

    expect(
      matchPages(
        [removed(".a > li"), removed("li.a:hover"), removed(".a:not(.a)"), removed(".a:nth-child(x)")],
        pages,
        await loadPeers(),
      ),
    ).toEqual({
      matches: [
        { ...removed(".a > li"), pages: ["one.html"] },
        { ...removed("li.a:hover"), pages: ["two.html"] },
        { ...removed(".a:nth-child(x)"), pages: [], reason: expect.any(String) },
      ],
      pageCount: 2,
    });
  });
});

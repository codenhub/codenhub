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
    // An escape in its name, as CSS reads it.
    [".a:hov\\65r", ".a"],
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

  it("checks deeply nested descendant rules without reporting an uncheckable match", async () => {
    const selector = ":is(".repeat(999) + ".a" + ") .a".repeat(999);
    const pages = [{ file: "page.html", text: '<p class="a"></p>' }];

    expect(matchPages([removed(selector)], pages, await loadPeers()).matches).toHaveLength(0);
  });

  it.each([
    [
      '<table class="grid"><col><col> <tr><td class="price">10</td></tr> <!-- row --> <tr></tr></table>',
      [
        "tbody > tr > .price",
        ".grid > tbody > tr:first-child",
        "tbody tr + tr",
        "colgroup > col + col",
        "table.grid > colgroup + tbody",
        "table:has(tbody)",
      ],
      ["table > tr", ".grid > col", "tbody + tbody", "table:not(:has(tbody))"],
    ],
    [
      "<table><tbody><td>A</td><td>B</td></tbody></table><table><tr></tr></table>",
      ["tbody > tr > td + td", "table + table > tbody:only-child"],
      ["tbody > td", "table > tr", "table > tbody > tbody"],
    ],
    [
      "<table><col><tr><td>one</td></tr></table>",
      ["table > colgroup > col", "table > tbody > tr", "table > tbody > tr > td"],
      ["table > tr > col", "table > col > tr"],
    ],
    [
      "<table><td>A</td><td>B</td></table>",
      ["table > tbody > tr > td", "table > tbody > tr > td + td"],
      ["table > td", "table > tr > td"],
    ],
  ] as const)("matches the browser's implied elements in %s", async (text, yes, no) => {
    const selectors = [...yes, ...no].map(removed);
    const { matches } = matchPages(selectors, [{ file: "page.html", text }], await loadPeers());

    expect(matches.map(({ selector }) => selector)).toEqual(yes);
  });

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

  it("tests a selector only on the pages that hold each class and id it needs", async () => {
    const peers = await loadPeers();
    const tested: string[] = [];
    const counting = {
      ...peers,
      compile(selector: string) {
        const test = peers.compile(selector);

        return typeof test === "function"
          ? (page: ReturnType<typeof peers.parse>) => {
              tested.push(selector);

              return test(page);
            }
          : test;
      },
    };
    const pages = [
      { file: "one.html", text: '<div id="main" class="card"><a class="btn">x</a></div>' },
      { file: "two.html", text: '<ul class="nav"><li class="item">x</li></ul>' },
    ];

    expect(
      matchPages(
        [removed(".card .btn"), removed(".nav > .item"), removed("#main"), removed(".x:not(.card)")],
        pages,
        counting,
      ).matches.map(({ selector, pages: matched }) => [selector, matched]),
    ).toEqual([
      [".card .btn", ["one.html"]],
      [".nav > .item", ["two.html"]],
      ["#main", ["one.html"]],
    ]);
    expect(tested).toEqual([".card .btn", "#main", ".nav > .item"]);
  });

  it("finds what testing every selector on every page finds", async () => {
    const peers = await loadPeers();
    const pages = [
      { file: "card.html", text: '<div id="main" class="card  shadow"><a class="btn" href="/x">x</a></div>' },
      {
        file: "nav.html",
        text: '<ul class="nav"><li class="item active">x</li><li class="md:flex">y</li><li class="123">z</li></ul>',
      },
      { file: "case.html", text: '<p class="A">x</p><span class="a&#xa0;b">y</span><i class="">z</i>' },
      {
        file: "inside.html",
        text: '<svg><use class="icon"/></svg><template><b class="tpl">t</b></template><script class="js">x</script>',
      },
    ];
    const selectors = [
      ".card .btn",
      "#main > .btn",
      "#other",
      ".missing",
      ".card:not(.missing)",
      ".missing:not(.card)",
      ":not(.card)",
      ":is(.card, .missing) .btn",
      ":is(.missing, .nope)",
      ":is(.missing) .btn",
      ":where(.nav) .item",
      ":where(.nope) .item",
      "ul:has(.active)",
      "ul:has(> .missing)",
      "ul:has(.missing, .item)",
      "li:nth-child(1 of .item)",
      "li:nth-child(1 of .nope)",
      '[class~="card"]',
      '[id="main"]',
      '[class="nope"]',
      'a[href="/x"].btn',
      '[class~="missing"].btn',
      ".item.active",
      ".item.nope",
      String.raw`.md\:flex`,
      String.raw`.md\:nope`,
      String.raw`.\31 23`,
      String.raw`#\6d ain`,
      String.raw`#\6D ain`,
      ".A",
      ".a",
      ".b",
      ".tpl",
      ".js",
      ".icon",
      ".card, .nope",
      ".nope, .nada",
      "*",
      "li",
    ];
    const reference = selectors.flatMap((selector) => {
      const testable = forMatching(selector);
      const test = testable === undefined ? undefined : peers.compile(testable);

      if (test === undefined || test instanceof Error) {
        return test === undefined ? [] : [{ ...removed(selector), pages: [], reason: test.message }];
      }

      const matched = pages.filter(({ text }) => test(peers.parse(text))).map(({ file }) => file);

      return matched.length === 0 ? [] : [{ ...removed(selector), pages: matched }];
    });

    expect(reference.length).toBeGreaterThan(20);
    expect(matchPages(selectors.map(removed), pages, peers)).toEqual({ matches: reference, pageCount: pages.length });
  });

  /* Counted rather than timed, since a busy machine slows any time bound past
     it: testing every selector on every page is 1,200,300 tests. */
  it("tests a removed selector only on the pages that hold its classes and ids, parsing each page once", async () => {
    const peers = await loadPeers();
    let parsed = 0;
    let tested = 0;
    const counted: typeof peers = {
      parse(html) {
        parsed += 1;

        return peers.parse(html);
      },
      compile(selector) {
        const test = peers.compile(selector);

        return test instanceof Error
          ? test
          : (page) => {
              tested += 1;

              return test(page);
            };
      },
    };
    const selectors = Array.from({ length: 4000 }, (_, index) => {
      const forms = [
        `.unused-${index}`,
        `.nav-${index} > .item-${index}:hover`,
        `#panel-${index}`,
        `.card .unused-${index}:not(.btn)`,
        `[data-x="${index}"].unused-${index}`,
        `:is(.card) .unused-${index}::before`,
      ];

      return removed(forms[index % forms.length]!);
    });
    const card = '<div class="card"><h5 class="card-title">T</h5><p class="card-text">x</p><a class="btn">x</a></div>';
    const page = `<main class="container">${card.repeat(40)}</main>`;
    const pages = Array.from({ length: 300 }, (_, index) => ({ file: `${index}.html`, text: page }));
    const { matches, pageCount } = matchPages([...selectors, removed(".card > .btn")], pages, counted);

    expect(pageCount).toBe(300);
    expect(parsed).toBe(300);
    // `.card > .btn` alone, on each page.
    expect(tested).toBe(300);
    expect(matches.map(({ selector, pages: matched }) => [selector, matched.length])).toEqual([[".card > .btn", 300]]);
  }, 120_000);
});

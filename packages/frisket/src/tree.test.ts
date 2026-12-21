import { describe, expect, it } from "vitest";

import {
  canMatch,
  classesOf,
  classSelector,
  eachKeepComment,
  eachSelector,
  format,
  namesIn,
  parse,
  purge,
  purgeReporting,
  purgeWithin,
  serialize,
  trimFound,
} from "./tree.ts";

const purged = (css: string, ...used: string[]) => serialize(purge(parse(css), new Set(used)));

describe("canMatch", () => {
  const used = new Set(["btn", "primary", "md:lg"]);

  it.each([
    [".btn", true],
    [".btn.primary", true],
    [".btn.soft", false],
    [".card .btn", false],
    ["button", true],
    // A class inside `:not()` is one the element must not have, so it is never required.
    [".btn:not(.disabled)", true],
    [":where(.stack:not(.tight))", false],
    // One branch is enough.
    [":is(.card,.btn)", true],
    [":where(.card,.panel)", false],
    [".btn:has(>.icon)", false],
    [":is(.card,.btn):not(.soft):hover", true],
    // An escaped class name, as a variant is written.
    [String.raw`.md\:lg`, true],
    [String.raw`.md\:sm`, false],
    // Not classes: a number, an attribute value, a string.
    ['[data-x=".card"]', true],
    ["a[href$=.pdf]", true],
    // A compound that requires what its own `:not()` excludes matches no element.
    [".btn:not(.btn)", false],
    [":where(.btn:not(.primary,.btn))", false],
    ["button:not(button)", false],
    ["[open]:not([open])", false],
    ["#main:not(#main)", false],
    // Only an argument that is exactly a required simple selector: these can match.
    [".btn:not(.btn.primary)", true],
    [".btn :not(.btn)", true],
    [".btn:not(.primary)", true],
    [".btn:not(.primary),.primary", true],
    // A comment holds no exclusion, and a namespace prefix names no element.
    [".btn/*:not(.btn)*/", true],
    ["svg|*:not(svg)", true],
  ])("%s -> %s", (selector, expected) => {
    expect(canMatch(selector, used)).toBe(expected);
  });
});

describe("purge", () => {
  it("drops a rule no used class can match and keeps the rest", () => {
    expect(purged(".btn{color:red}.card{color:blue}p{margin:0}", "btn")).toBe(".btn{color:red}p{margin:0}");
  });

  it("keeps only the selectors of a list that can match", () => {
    expect(purged(".btn,.card,a{color:red}", "btn")).toBe(".btn,a{color:red}");
  });

  it("keeps an emptied layer where it stands, since that fixes the layer order", () => {
    expect(purged("@layer components{.card{color:blue}}@layer utilities{.btn{color:red}}", "btn")).toBe(
      "@layer components{}@layer utilities{.btn{color:red}}",
    );
  });

  it("drops a media block left with nothing but empty layers", () => {
    expect(purged("@media (min-width:48rem){@layer families{.card{color:blue}}}.btn{color:red}", "btn")).toBe(
      ".btn{color:red}",
    );
  });

  // A stylesheet written by hand, which `css(file)` trims, leaves whitespace between its rules.
  it("drops a media block left with nothing but whitespace and comments", () => {
    expect(
      purged("@media (min-width:48rem) {\n  .card { color: blue; }\n  /* card */\n}\n.btn{color:red}", "btn"),
    ).toBe("\n.btn{color:red}");
  });

  it("keeps at-rules that hold no selectors whole", () => {
    const css = '@property --x{syntax:"*";inherits:false}@keyframes spin{to{rotate:1turn}}';

    expect(purged(css)).toBe(css);
  });

  it.each([
    [".zz{background:url(a}b.png)}", ".b{x:1}"],
    [".zz{background:url(a{b.png)}", ".b{x:1}"],
    [".zz{background:URL(data:image/svg+xml,<svg>{</svg>)}", ".b{x:1}"],
    [".zz{mask:url( a\\)}b.png )}", ".b{x:1}"],
  ])("reads an unquoted url %s as text, braces and all", (rule, next) => {
    expect(purged(rule + next, "b")).toBe(next);
    expect(purged(rule + next, "zz")).toBe(rule);
  });

  it("reads a custom property holding braces as a declaration, not a nested rule", () => {
    expect(purged(".card{--x:{a:b};color:red;.title{color:blue}}", "card")).toBe(".card{--x:{a:b};color:red;}");
    expect(purged(".card{--x:{a:b};color:red}", "card")).toBe(".card{--x:{a:b};color:red}");
  });

  it("reads braces and semicolons inside a string or a url as text", () => {
    const css = '.btn{content:"};.card{";background:url("data:image/svg+xml;utf8,<svg>{}</svg>")}.card{color:blue}';

    expect(purged(css, "btn")).toBe(css.slice(0, css.indexOf(".card{color")));
  });

  // The package's head comment follows Tailwind's banner on a line of its own.
  it("reads a comment after a newline as a comment, not as the next prelude", () => {
    const css = "/*! banner */\n/*! notice */@layer theme{.card{color:red}}@layer components{.btn{color:blue}}";

    expect(parse(css).map((node) => node.kind)).toEqual(["comment", "comment", "group", "group"]);
    expect(purged(css, "btn")).toBe("/*! banner */\n/*! notice */@layer theme{}@layer components{.btn{color:blue}}");
  });

  describe("nested rules", () => {
    const CARD = ".card{color:blue;.title{color:red}&:hover{color:green}}";

    it("drops a nested rule whose own class is not used, and keeps the parent's declarations", () => {
      expect(purged(CARD, "card")).toBe(".card{color:blue;&:hover{color:green}}");
    });

    it("keeps a nested rule whose classes are used", () => {
      expect(purged(CARD, "card", "title")).toBe(CARD);
    });

    // `.title` nested in `.card` is `.card .title`, which no element matches without a `.card` around it.
    it("drops the whole rule when its parent cannot match", () => {
      expect(purged(CARD, "title")).toBe("");
    });

    it("drops a parent left with no declaration and no nested rule", () => {
      expect(purged(".card{&.active{color:red}}", "card")).toBe("");
    });

    it("keeps only the selectors of a nested list that can match", () => {
      expect(purged(".card{.a,.b{color:red}}", "card", "b")).toBe(".card{.b{color:red}}");
    });

    it("judges a nested rule by the parent's selectors that can match", () => {
      expect(purged(".card,.panel{& .title{color:red}}", "card", "title")).toBe(".card,.panel{& .title{color:red}}");
      expect(purged(".card,.panel{& .title{color:red}}", "panel")).toBe("");
    });

    // `&` takes the highest specificity in the list, so dropping `#unused.foo` would let `.card .title .label` win.
    it("keeps a parent's whole selector list while a nested rule stays, and trims it once none does", () => {
      const css = ".card{.title,#unused.foo{& .label{color:red}}}";

      expect(purged(css, "card", "title", "label")).toBe(css);
      expect(purged(".card,.panel{color:red;& .title{color:blue}}", "panel")).toBe(".panel{color:red;}");
    });

    it("reads an escaped ampersand as part of a class, not as the parent", () => {
      expect(purged(String.raw`.card{.foo\&bar{color:red}}`, "card", "foo&bar")).toBe(
        String.raw`.card{.foo\&bar{color:red}}`,
      );
      expect(purged(String.raw`.card{.foo\&bar{color:red}}`, "foo&bar")).toBe("");
    });

    it("judges a rule nested two deep by both rules around it", () => {
      const css = ".card{.body{.title{color:red}}}";

      expect(purged(css, "card", "body", "title")).toBe(css);
      expect(purged(css, "card", "title")).toBe("");
    });

    it("drops a rule nested three deep whose class is not used, and keeps the rules around it", () => {
      expect(purged(".x{color:red;.y{color:red;.z{color:red;.gone{color:blue}}}}", "x", "y", "z")).toBe(
        ".x{color:red;.y{color:red;.z{color:red;}}}",
      );
    });

    it("drops a rule nested three deep that excludes what it requires, and keeps one that matches without it", () => {
      expect(purged(".card{.x{.y{color:red;&.card:not(.card){color:blue}}}}", "card", "x", "y")).toBe(
        ".card{.x{.y{color:red;}}}",
      );
      expect(purged(".card{.x{.y{color:red;&:not(.card){color:blue}}}}", "card", "x", "y")).toBe(
        ".card{.x{.y{color:red;&:not(.card){color:blue}}}}",
      );
    });

    it("judges the rules inside a nested media block, and drops the block once it is empty", () => {
      const css = ".card{color:red;@media (min-width:48rem){.title{color:blue}}}";

      expect(purged(css, "card", "title")).toBe(css);
      expect(purged(css, "card")).toBe(".card{color:red;}");
    });

    it("keeps a nested media block that holds declarations", () => {
      const css = ".card{@media (min-width:48rem){color:blue}}";

      expect(purged(css, "card")).toBe(css);
    });

    // The declarations in a nested media block apply to the parent's elements, which no element can be.
    it("drops a parent that cannot match, with the nested media blocks that hold only its declarations", () => {
      expect(purged(".zz{ @media print{x:1} }.btn{color:red}", "btn")).toBe(".btn{color:red}");
      expect(purged(".zz{@media print{@supports (a:b){x:1}}}", "btn")).toBe("");
    });

    it("keeps a parent that cannot match around a media block a frisket keep comment keeps", () => {
      const css = ".zz{/* frisket keep */@media print{x:1}}";

      expect(serialize(purgeWithin(parse(css), new Set(), new Set()))).toBe(css);
    });

    it("keeps a parent that cannot match while a media block nested in it holds a rule that can", () => {
      const css = ".zz{@media print{x:1;:not(&) .title{color:blue}}}";

      expect(purged(css, "title")).toBe(css);
    });

    // `:not(&)` requires the parent to be absent, so the rule can match where the parent's class is not used.
    it("keeps a nested rule that matches without its parent, under the parent's whole selector", () => {
      expect(purged(".card{color:red;:not(&) .title{color:blue}}", "title")).toBe(
        ".card{color:red;:not(&) .title{color:blue}}",
      );
    });

    it("trims a hand-written nested rule", () => {
      const css = ".card {\n  color: blue;\n\n  .title {\n    color: red;\n  }\n}\n";

      expect(purged(css, "card")).toBe(".card {\n  color: blue;\n}\n");
    });

    it("claims the classes a nested selector names", () => {
      expect([...classesOf(parse(CARD))]).toEqual(["card", "title"]);
    });
  });

  it("drops a selector that excludes what it requires, and still claims its classes", () => {
    const css = ":where(.btn:not(.btn,.primary)){color:red}.btn{color:blue}";

    expect(purged(css, "btn", "primary")).toBe(".btn{color:blue}");
    expect([...classesOf(parse(css))]).toEqual(["btn", "primary"]);
  });

  it("reads an escape outside Unicode as U+FFFD rather than throwing", () => {
    expect(canMatch(String.raw`.\FFFFFF`, new Set(["�"]))).toBe(true);
    expect(canMatch(String.raw`.\0 x`, new Set(["�x"]))).toBe(true);
  });
});

describe("trimFound", () => {
  // `words` are what the files show; element and attribute names are compared as written in lowercase.
  const trimmed = (css: string, ...words: string[]) =>
    serialize(
      trimFound(parse(css), {
        elements: new Set(words.map((word) => word.toLowerCase())),
        ids: new Set(words),
        attributes: new Set(words.map((word) => word.toLowerCase())),
      }),
    );
  const isKept = (selector: string, ...words: string[]) => trimmed(`${selector}{color:red}`, ...words) !== "";

  it.each([
    // Elements, without regard to case.
    ["table", ["table"], true],
    ["table", [], false],
    ["TABLE", ["table"], true],
    ["table td", ["table"], false],
    ["table td", ["table", "td"], true],
    // Ids and attribute names; an attribute's value is never required.
    ["#main", ["main"], true],
    ["#main", [], false],
    ["[data-state=open]", ["data-state"], true],
    // JSX's `readOnly` is the attribute `readonly`, and HTML matches attribute names without regard to case.
    ["input[readonly]", ["input", "readOnly"], true],
    ["[READONLY]", ["readonly"], true],
    ['[data-state="open" i]', [], false],
    ["[ data-state ]", ["data-state"], true],
    // The browser sets `open` on a `<details>` or `<dialog>` itself.
    ["details[open]", ["details"], true],
    // Classes are each source's to judge.
    [".btn", [], true],
    [".card table", ["table"], true],
    [".card table", [], false],
    // What requires nothing.
    ["*", [], true],
    ["html", [], true],
    ["body > *", [], true],
    [":root", [], true],
    ["::before", [], true],
    ["::-webkit-scrollbar", [], true],
    [":lang(fr)", [], true],
    ["::part(label)", [], true],
    [":nth-child(2n of li)", [], true],
    ["*|*", [], true],
    // Inside `:not()` nothing is required, and of `:is()`'s selectors one is enough.
    [":not(table)", [], true],
    [":is(table,ul) li", ["ul", "li"], true],
    [":where(table,ul)", [], false],
    ["a:has(img)", ["a"], false],
    // A namespace prefix is not an element.
    ["svg|circle", ["circle"], true],
    /* Markup writes an attribute's namespace with a prefix of its own, as
       `xlink:href`, which a stylesheet's prefix need not equal, so a selector
       that names a namespace, or any, is not judged by the attribute. */
    ["[xlink|href]", ["xlink:href"], true],
    ["[xlink|href]", [], true],
    ["[*|href]", ["xlink:href"], true],
    // `|` alone names no namespace, as markup writes the attribute without a prefix.
    ["[|href]", ["href"], true],
    ["[|href]", [], false],
    ["[lang|=en]", [], false],
  ] as const)("%s, found %j -> %s", (selector, words, expected) => {
    expect(isKept(selector, ...words)).toBe(expected);
  });

  it("keeps only the selectors of a list that can match", () => {
    expect(trimmed("table,ul,.btn{color:red}", "ul")).toBe("ul,.btn{color:red}");
  });

  it("keeps a custom property holding braces in a rule that stays", () => {
    expect(trimmed("div{--x:{a:b};color:red}", "div")).toBe("div{--x:{a:b};color:red}");
    expect(trimmed("div{--x:{a:b};color:red;p{color:blue}}", "div")).toBe("div{--x:{a:b};color:red;}");
  });

  it("judges nested rules by their parent's selector", () => {
    expect(trimmed("table{color:red;td{color:blue}}", "table")).toBe("table{color:red;}");
    expect(trimmed(".card{&#main{color:blue}}")).toBe("");
  });

  it("keeps at-rules that hold no selectors whole", () => {
    const css = "@font-face{font-family:x}@keyframes spin{from{rotate:0}to{rotate:1turn}}";

    expect(trimmed(css)).toBe(css);
  });

  it("drops a selector that excludes what it requires", () => {
    expect(trimmed("table:not(table){color:red}", "table")).toBe("");
  });
});

describe("everything inside a kept name", () => {
  const isKept = (selector: string, words: readonly string[], inside: readonly string[]) =>
    serialize(
      trimFound(parse(`${selector}{color:red}`), {
        elements: new Set(words.map((word) => word.toLowerCase())),
        ids: new Set(words),
        attributes: new Set(words.map((word) => word.toLowerCase())),
        inside: new Set(inside),
      }),
    ) !== "";

  it.each([
    // After a descendant or child combinator, nothing is required.
    ["article h1", ["article"], ["<article"], true],
    ["ARTICLE H1", ["article"], ["<article"], true],
    ["article > ul li[data-x]#y", ["article"], ["<article"], true],
    ["article:hover h1", ["article"], ["<article"], true],
    ["article /* c */ > h1", ["article"], ["<article"], true],
    ["#cms td", ["cms"], ["#cms"], true],
    ["[data-cms] td", ["data-cms"], ["[data-cms"], true],
    [".prose h1", [], [".prose"], true],
    [".prose.lead h1", [], [".prose"], true],
    // The name itself, and what comes before it, are judged as usual.
    ["article h1", [], ["<article"], false],
    ["article[data-x] h1", ["article"], ["<article"], false],
    ["main article h1", ["article"], ["<article"], false],
    ["p + article h1", ["article"], ["<article"], false],
    ["p + article h1", ["article", "p"], ["<article"], true],
    ["h1 article", ["article"], ["<article"], false],
    // A sibling combinator after it is judged as usual.
    ["article + p", ["article"], ["<article"], false],
    ["article ~ p", ["article"], ["<article"], false],
    ["article + p", ["article", "p"], ["<article"], true],
    ["article+p h1", ["article", "p"], ["<article"], false],
    // A nested rule's parent, which `:is()` wraps, holds it; `:not()` does not.
    [":is(article) h1", ["article"], ["<article"], true],
    [":where(main article) h1", ["main", "article"], ["<article"], true],
    [":not(article) h1", [], ["<article"], false],
    [":is(article h1)", ["article"], ["<article"], true],
    // Without `inside`, as before.
    ["article h1", ["article"], [], false],
  ] as const)("%s, found %j, inside %j -> %s", (selector, words, inside, expected) => {
    expect(isKept(selector, words, inside)).toBe(expected);
  });

  it("keeps a rule nested in the name's", () => {
    expect(
      serialize(
        trimFound(parse("article{margin:0;h1{color:red}}"), {
          elements: new Set(["article"]),
          ids: new Set(),
          attributes: new Set(),
          inside: new Set(["<article"]),
        }),
      ),
    ).toBe("article{margin:0;h1{color:red}}");
  });

  it("frees the classes after it, and reports only what the rest lacks", () => {
    const seen: [string, readonly string[]][] = [];
    const css = ".prose .lead{color:red}.prose>.x .y{color:red}.prose+.note{color:red}.panel .lead{color:red}";

    expect(
      serialize(
        purgeWithin(parse(css), new Set(["prose"]), new Set([".prose"]), (selector, missing) =>
          seen.push([selector, missing]),
        ),
      ),
    ).toBe(".prose .lead{color:red}.prose>.x .y{color:red}");
    expect(seen).toEqual([
      [".prose+.note", [".note"]],
      [".panel .lead", [".panel", ".lead"]],
    ]);
  });
});

describe("what a trim reports", () => {
  const found = (...words: string[]) => ({ elements: new Set(words), ids: new Set(words), attributes: new Set(words) });
  const dropped = (trim: (onDrop: (selector: string, missing: readonly string[]) => void) => void) => {
    const seen: [string, readonly string[]][] = [];

    trim((selector, missing) => seen.push([selector, missing]));

    return seen;
  };

  it("names each removed selector and every name it lacks, in its role", () => {
    expect(
      dropped((onDrop) =>
        trimFound(parse("table td,ul{color:red}#main[data-state] p{color:blue}"), found("ul", "p"), onDrop),
      ),
    ).toEqual([
      ["table td", ["table", "td"]],
      ["#main[data-state] p", ["#main", "[data-state]"]],
    ]);
  });

  it("names the classes a purge lacks, escaped as a selector writes them", () => {
    expect(dropped((onDrop) => purgeReporting(parse(".btn,.md\\:flex{color:red}"), new Set(["btn"]), onDrop))).toEqual([
      [".md\\:flex", [".md\\:flex"]],
    ]);
  });

  it("names no name of a :not(), which requires none, and every one of an :is() that fails", () => {
    expect(dropped((onDrop) => trimFound(parse(":not(table) td{color:red}"), found(), onDrop))).toEqual([
      [":not(table) td", ["td"]],
    ]);
    expect(dropped((onDrop) => trimFound(parse(":is(table,ul) li{color:red}"), found("li"), onDrop))).toEqual([
      [":is(table,ul) li", ["table", "ul"]],
    ]);
  });

  it("names nothing for a selector that can never match", () => {
    expect(dropped((onDrop) => trimFound(parse("table:not(table){color:red}"), found("table"), onDrop))).toEqual([
      ["table:not(table)", []],
    ]);
    expect(dropped((onDrop) => trimFound(parse("table:not(table){color:red}"), found(), onDrop))).toEqual([
      ["table:not(table)", []],
    ]);
    expect(dropped((onDrop) => purgeReporting(parse(".btn:not(.btn){color:red}"), new Set(), onDrop))).toEqual([
      [".btn:not(.btn)", []],
    ]);
  });

  it("names what the other branches of an :is() lack once one can never match", () => {
    expect(dropped((onDrop) => purgeReporting(parse(":is(.a:not(.a),.b) td{color:red}"), new Set(), onDrop))).toEqual([
      [":is(.a:not(.a),.b) td", [".b"]],
    ]);
  });

  it("names a nested rule removed with its own selector, and not a parent that stays whole", () => {
    expect(dropped((onDrop) => trimFound(parse("table,ul{color:red;td{color:blue}}"), found("ul"), onDrop))).toEqual([
      ["td", ["td"]],
      ["table", ["table"]],
    ]);
  });
});

describe("classSelector", () => {
  it("escapes a class as Lightning CSS writes it", () => {
    expect(classSelector("mt-4")).toBe(".mt-4");
    expect(classSelector("md:flex")).toBe(String.raw`.md\:flex`);
    expect(classSelector("2xl:flex")).toBe(String.raw`.\32 xl\:flex`);
    expect(classSelector("-mt-4")).toBe(".-mt-4");
    expect(classSelector("-1")).toBe(String.raw`.-\31 `);
    expect(classSelector("w-1/2")).toBe(String.raw`.w-1\/2`);
  });

  it("is the selector purge reads back as the class", () => {
    for (const name of ["2xl:flex", "md:hover", "w-1/2"]) {
      expect(classesOf(parse(`${classSelector(name)}{color:red}`))).toEqual(new Set([name]));
    }
  });
});

describe("format", () => {
  it("writes one declaration to a line", () => {
    expect(format(parse("@layer a{.btn,.card{color:red;margin:0}}"))).toBe(
      "@layer a {\n  .btn,\n  .card {\n    color: red;\n    margin: 0;\n  }\n}\n",
    );
  });

  it("spaces only the declaration colon, leaving strings, URLs, comments and custom values alone", () => {
    const css = '.a{color :  red;content:"a:b;c";src:url(data:x;y:z);--a:x;--b:  a:b;--c:;width:/* x:y */1px}';

    expect(format(parse(css))).toBe(
      '.a {\n  color: red;\n  content: "a:b;c";\n  src: url(data:x;y:z);\n  --a:x;\n  --b:  a:b;\n  --c:;\n  width: /* x:y */1px;\n}\n',
    );
  });

  it.each(["@media print", "@layer a", "@container a", "@supports (a:b)", "@scope", "@starting-style"])(
    "leaves no blank line where a rule was dropped from %s",
    (group) => {
      const tree = parse(group + " {\n  .a{x:y}\n  .gone{x:z}\n}\n");

      expect(format(purge(tree, new Set(["a"])))).toBe(group + " {\n  .a {\n    x: y;\n  }\n}\n");
    },
  );

  it("writes comments between declarations and at the end without a semicolon", () => {
    expect(format(parse(".a{color:red;/* x:y; */ background:blue; /* } */ }"))).toBe(
      ".a {\n  color: red;\n  /* x:y; */\n  background: blue;\n  /* } */\n}\n",
    );
  });

  it("lays out declarations and nested blocks in at-rules kept whole", () => {
    const css =
      '@font-face { font-family: Unused; src: url(./a.woff2); }@property --x{syntax:"*";inherits:false}' +
      '@counter-style dot{system:cyclic;symbols:"."}@keyframes fade{from{opacity:0}to{opacity:1}}' +
      '@page{margin:0;@top-left{content:"a:b"}size:A4}';

    expect(format(parse(css))).toBe(
      "@font-face {\n  font-family: Unused;\n  src: url(./a.woff2);\n}\n" +
        '@property --x {\n  syntax: "*";\n  inherits: false;\n}\n' +
        '@counter-style dot {\n  system: cyclic;\n  symbols: ".";\n}\n' +
        "@keyframes fade {\n  from {\n    opacity: 0;\n  }\n  to {\n    opacity: 1;\n  }\n}\n" +
        '@page {\n  margin: 0;\n  @top-left {\n    content: "a:b";\n  }\n  size: A4;\n}\n',
    );
  });

  it("lays out rules nested in a style rule, adding no semicolon after them", () => {
    const css =
      ".card{padding:1rem;@media (min-width:40rem){padding:2rem}&.is-active{outline:1px solid;.x{color:red}}--v:{a}}";

    expect(format(parse(css))).toBe(
      ".card {\n  padding: 1rem;\n  @media (min-width:40rem) {\n    padding: 2rem;\n  }\n" +
        "  &.is-active {\n    outline: 1px solid;\n    .x {\n      color: red;\n    }\n  }\n  --v:{a};\n}\n",
    );
  });

  it("lays out a nested rule purge kept", () => {
    const tree = purge(parse(".card { padding: 1rem; &.on { outline: 0; } .gone { x: y } }"), new Set(["card", "on"]));

    expect(format(tree)).toBe(".card {\n  padding: 1rem;\n  &.on {\n    outline: 0;\n  }\n}\n");
  });

  /* `--x: ;` is a custom property whose value is a space, which Lightning CSS
     keeps in the minified build; trimmed to `--x:;`, it became one whose value
     is empty, which the readable build should not change. */
  it("keeps a custom property whose value is whitespace as a single space", () => {
    expect(format(parse(".box{--_d-holds-ink:  ;color:red}"))).toBe(".box {\n  --_d-holds-ink: ;\n  color: red;\n}\n");
  });

  // Trimmed, `foo\ ;` became `foo\;`, which escapes the semicolon and runs the next declaration into the value.
  it("keeps an escaped space that ends a value, at the top and nested", () => {
    expect(format(parse(".a{--x:foo\\ ;color:red;&{--y:a\\\\ ;b:c}}"))).toBe(
      ".a {\n  --x:foo\\ ;\n  color: red;\n  & {\n    --y:a\\\\;\n    b: c;\n  }\n}\n",
    );
  });
});

describe("namesIn", () => {
  it("reads no element in an argument that is not a selector, as :lang(en) or :nth-child(2n+1)", () => {
    expect(namesIn("p:lang(en):dir(rtl):nth-child(2n+1):NTH-OF-TYPE(odd)::part(label)", true)).toEqual([
      { role: "element", name: "p" },
    ]);
  });

  it("reads the selectors in :is(), :where(), :not(), :has(), and after of in :nth-child()", () => {
    expect(
      namesIn("a:is(b,.c):where(d):not(#e):has([f]):nth-child(2n+1 of g, .h):nth-last-child(odd OF i)", true),
    ).toEqual([
      { role: "element", name: "a" },
      { role: "element", name: "b" },
      { role: "class", name: "c" },
      { role: "element", name: "d" },
      { role: "id", name: "e" },
      { role: "attribute", name: "f" },
      { role: "element", name: "g" },
      { role: "class", name: "h" },
      { role: "element", name: "i" },
    ]);
  });
});

describe("rules nested a thousand deep", () => {
  // The rule nested in them is the thousandth level.
  const nested = (inner: string) => `${".a{".repeat(999)}${inner}${"}".repeat(999)}`;
  const resolved = `${":is(".repeat(999)}.a${") .a".repeat(998)}) .gone`;

  it("trims them within five seconds", () => {
    const css = nested("color:red;.gone{color:blue}");
    const start = performance.now();

    expect(purged(css, "a")).toBe(nested("color:red;"));
    expect(performance.now() - start).toBeLessThan(5000);
  }, 20_000);

  it("reports the rule nested in them within five seconds", () => {
    const seen: [string, readonly string[], string][] = [];
    const start = performance.now();

    expect(
      serialize(
        purgeReporting(parse(nested(".gone{color:red}")), new Set(["a"]), (selector, missing, full) =>
          seen.push([selector, missing, full.text]),
        ),
      ),
    ).toBe("");
    expect(seen).toEqual([[".gone", [".gone"], resolved]]);
    expect(performance.now() - start).toBeLessThan(5000);
  }, 20_000);

  it("reports each of them within five seconds when none is used", () => {
    const seen: [string, readonly string[]][] = [];
    const start = performance.now();

    expect(
      serialize(
        purgeReporting(parse(nested("color:red")), new Set(), (selector, missing) => seen.push([selector, missing])),
      ),
    ).toBe("");
    expect(seen).toEqual(Array.from({ length: 999 }, () => [".a", [".a"]]));
    expect(performance.now() - start).toBeLessThan(5000);
  }, 20_000);

  it("keeps the rule a keep comment marks in them within five seconds", () => {
    const css = nested("/* frisket keep */.gone{color:red}");
    const kept: [string, string, string, number][] = [];
    const start = performance.now();

    expect(serialize(purgeWithin(parse(css), new Set(["a"]), new Set()))).toBe(css);
    eachKeepComment(parse(css), {
      kept: (selector, full, comment, at) => kept.push([selector, full.text, comment, at]),
      unmatched: () => undefined,
    });
    expect(kept).toEqual([[".gone", resolved, "/* frisket keep */", 2997]]);
    expect(performance.now() - start).toBeLessThan(5000);
  }, 20_000);

  it("resolves each selector in them within five seconds", () => {
    const seen: string[] = [];
    const start = performance.now();

    eachSelector(parse(nested(".gone{color:red}")), (_, full) => seen.push(full.text));
    expect(seen).toHaveLength(1000);
    expect(seen.at(-1)).toBe(resolved);
    expect(performance.now() - start).toBeLessThan(5000);
  }, 20_000);
});

describe("a stylesheet nested more than a thousand levels deep", () => {
  it.each([
    ["rules", `${".a{\n".repeat(3000)}color:red${"}".repeat(3000)}`, 1001],
    ["at-rules", `${"@media screen{\n".repeat(3000)}.a{color:red}${"}".repeat(3000)}`, 1001],
    ["rules never closed", ".a{\n".repeat(10_000), 1001],
    ["selectors in :is()", `${":is(\n".repeat(2000)}.a${")".repeat(2000)}{color:red}`, 1001],
    ["selectors in :not()", `${".a:not(\n".repeat(4000)}.b${")".repeat(4000)}{color:red}`, 1001],
  ])("fails to parse %s, naming the line past the limit", (_, css, line) => {
    expect(() => parse(css)).toThrow(`line ${line}: nests more than 1000 levels deep`);
  });

  it.each([
    ["rules", `${".a{".repeat(1000)}color:red${"}".repeat(1000)}`],
    ["at-rules", `${"@media screen{".repeat(999)}.a{color:red}${"}".repeat(999)}`],
    ["selectors in :is()", `${":is(".repeat(1000)}.a${")".repeat(1000)}{color:red}`],
  ])("trims %s nested a thousand levels deep", (_, css) => {
    expect(purged(css, "a")).toBe(css);
  });

  it("counts the parentheses of a selector apart from the rules it is nested in", () => {
    const css = `${".a{".repeat(999)}${":is(".repeat(1000)}&${")".repeat(1000)}{color:red}${"}".repeat(999)}`;

    expect(purged(css, "a")).toBe(css);
  });

  it("reads a custom property's braces as no block", () => {
    const css = `${".a{".repeat(1000)}--x:{{}};${"}".repeat(1000)}`;

    expect(purged(css, "a")).toBe(css);
  });

  it("refuses canMatch a selector nested deeper", () => {
    expect(canMatch(`${":is(".repeat(1000)}.a${")".repeat(1000)}`, new Set(["a"]))).toBe(true);
    expect(() => canMatch(`${":is(".repeat(1001)}.a${")".repeat(1001)}`, new Set(["a"]))).toThrow(
      "line 1: nests more than 1000 levels deep",
    );
  });
});

describe("a nested selector longer than a million characters with its parents written in", () => {
  // Each level doubles the selectors under it: written in, the 30th level's would take billions of characters.
  const lists = (levels: number, inner = "color:red") => `${".a,.b{\n".repeat(levels)}${inner}${"}".repeat(levels)}`;

  it.each([17, 30])(
    "trims selector lists nested %i levels deep",
    (levels) => {
      expect(purged(lists(levels), "a", "b")).toBe(lists(levels));
      expect(purged(lists(levels, "color:red;.c{color:blue}"), "a", "b")).toBe(lists(levels, "color:red;"));
    },
    5000,
  );

  it("reports them", () => {
    const seen: string[] = [];

    expect(serialize(purgeReporting(parse(lists(30)), new Set(), (selector) => seen.push(selector)))).toBe("");
    expect(seen).toHaveLength(60);
  }, 5000);

  it("resolves each selector in them", () => {
    let count = 0;

    eachSelector(parse(lists(30)), () => count++);
    expect(count).toBe(60);
  }, 5000);

  it("tells what a keep comment keeps in them", () => {
    const kept: string[] = [];
    const visitor = { kept: (selector: string) => kept.push(selector), unmatched: () => undefined };

    eachKeepComment(parse(lists(30, "/* frisket keep */.c{color:red}")), visitor);
    expect(kept).toEqual([".c"]);
  }, 5000);

  // `:is(.a)` and a space before the selector, or `:is(.a)` in place of each `&`, made a million characters.
  it.each([
    ["after its parent", ".b".padEnd(999_992, "b")],
    ["in place of &", "&.b".padEnd(999_994, "b")],
    ["after its parent, past an escaped &", String.raw`.b\&`.padEnd(999_992, "b")],
    ["in place of each &", `&.b${"&".repeat(10)}`.padEnd(999_934, "b")],
  ])("trims a selector a million characters long or longer with its parent written %s", (_, selector) => {
    expect(purged(`.a{${selector}{color:red}}`, "a")).toBe("");
    expect(purged(`.a{${selector}b{color:red}}`, "a")).toBe("");
  });
});

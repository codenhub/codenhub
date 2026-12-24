import { describe, expect, it } from "vitest";

import { growth, MAX_GROWTH, seeded } from "../test-utils.ts";
import {
  type Block,
  format,
  isBlock,
  MAX_DEPTH,
  NestingError,
  type Node,
  parse,
  parseAt,
  parseSelectors,
  print,
  serialize,
  unclosedBlockLines,
} from "./index.ts";
import { Token, Tokenizer } from "./tokens.ts";

function tokens(css: string): string[] {
  const names = Object.fromEntries(Object.entries(Token).map(([name, type]) => [type, name]));
  const tokenizer = new Tokenizer(css);
  const read: string[] = [];

  while (tokenizer.next() !== Token.eof) {
    read.push(`${names[tokenizer.type]} ${css.slice(tokenizer.start, tokenizer.end)}`);
  }

  return read;
}

// Each node as its kind and head, with its children, to compare a tree's shape.
function shape(nodes: readonly Node[]): unknown[] {
  return nodes.map((node) =>
    isBlock(node) ? [node.kind, node.prelude, shape(node.children)] : [node.kind, node.text],
  );
}

describe("the tokenizer", () => {
  it("reads strings, comments, and an unquoted url() whole, braces and all", () => {
    expect(tokens(`a{content:"};{"/*}*/;b:url(a}b.png)}`)).toEqual([
      "ident a",
      "openCurly {",
      "ident content",
      "colon :",
      'string "};{"',
      "comment /*}*/",
      "semicolon ;",
      "ident b",
      "colon :",
      "url url(a}b.png)",
      "closeCurly }",
    ]);
  });

  it("reads numbers, dimensions, hashes, at-keywords, and escapes as CSS Syntax does", () => {
    expect(tokens(`@media(width>=1.5e2px){#\\31 a{--x:-.5%}}`)).toEqual([
      "atKeyword @media",
      "openParen (",
      "ident width",
      "delim >",
      "delim =",
      "dimension 1.5e2px",
      "closeParen )",
      "openCurly {",
      "hash #\\31 a",
      "openCurly {",
      "ident --x",
      "colon :",
      "percentage -.5%",
      "closeCurly }",
      "closeCurly }",
    ]);
  });

  it("reads url( by its unescaped name, as CSS Syntax does", () => {
    expect(tokens(`u\\72l(a}b) U\\52L(c) ur\\l(d) url2(e)`)).toEqual([
      "url u\\72l(a}b)",
      "whitespace  ",
      "url U\\52L(c)",
      "whitespace  ",
      "url ur\\l(d)",
      "whitespace  ",
      "function url2(",
      "ident e",
      "closeParen )",
    ]);
  });

  it("ends a string at a line break, as a bad string", () => {
    expect(tokens(`"a\nb"`)).toEqual(['badString "a', "whitespace \n", "ident b", 'string "']);
  });
});

describe("parse", () => {
  it.each([
    ["rules", ".a{color:red}.b,.c{color:blue}"],
    ["comments between rules, with the whitespace before them", "/*! banner */\n\n.a{}\n/* note */\n.b{}"],
    ["statements", '@charset "utf-8";@import url("a.css") layer(base);@layer a, b;'],
    ["strings and url()s holding braces", `.a{content:"};{";background:url(a}b.png)}`],
    ["a custom property whose value holds braces", '.c{--json:{"a":1};--empty: ;color:red}'],
    ["nested rules and at-rules", ".d{&:hover{color:blue}.e &{color:green}@media (width>1px){&{color:red}}}"],
    ["at-rules kept whole", "@font-face{font-family:A}@keyframes k{from{opacity:0}to{opacity:1}}"],
    ["escaped classes", ".\\32 xl\\:p-4,.w-1\\/2{padding:1rem}"],
    ["whitespace everywhere", "  \n.a ,\n .b  {\n  color : red ;\n  }\n\n"],
    ["a stray brace at the top level", "}.a{}"],
    ["text that is no CSS", "not css at all"],
    ["an empty stylesheet", ""],
  ])("reads %s and writes them back byte for byte", (_name, css) => {
    const nodes = parse(css);

    expect(serialize(nodes)).toBe(css);
    expect(print(nodes, css).css).toBe(css);
  });

  it("reads each block into nodes, nested rules included, declarations only inside a body", () => {
    expect(
      shape(parse("/*c*/@import 'a';@media x{.a{color:red;&:hover{}@media y{color:blue}}}@font-face{src:x}")),
    ).toEqual([
      ["comment", "/*c*/"],
      ["statement", "@import 'a';"],
      [
        "group",
        "@media x",
        [
          [
            "rule",
            ".a",
            [
              ["declaration", "color:red;"],
              ["rule", "&:hover", []],
              ["group", "@media y", [["declaration", "color:blue"]]],
            ],
          ],
        ],
      ],
      ["at-rule", "@font-face", [["declaration", "src:x"]]],
    ]);
  });

  it("keeps where each node, its brace, and its closing brace stand", () => {
    const css = " .a{ b:c }";
    const [rule] = parse(css) as [Block];

    expect([rule.start, rule.open, rule.close, rule.isClosed]).toEqual([0, 3, 9, true]);
    expect(rule.children.map((child) => child.start)).toEqual([4]);
  });

  it("closes a block never closed, and says where it opened", () => {
    const css = ".a{\n.b{color:red";
    const nodes = parse(css);

    expect(serialize(nodes)).toBe(`${css}}}`);
    expect(unclosedBlockLines(nodes, css)).toEqual([1, 2]);
  });

  it("fails on a stylesheet nested more than 1,000 levels deep, naming the line", () => {
    expect(() => parse(".a{\n".repeat(MAX_DEPTH))).not.toThrow();
    expect(() => parse(".a{\n".repeat(MAX_DEPTH + 1))).toThrow(
      new NestingError(MAX_DEPTH + 1, "nests more than 1000 levels deep"),
    );
    expect(() => parse(`${":is(\n".repeat(MAX_DEPTH + 1)}.a${")".repeat(MAX_DEPTH + 1)}{}`)).toThrow(
      "line 1001: nests more than 1000 levels deep",
    );
    expect(() => parse(`${":is(".repeat(MAX_DEPTH)}.a${")".repeat(MAX_DEPTH)}{}`)).not.toThrow();
    expect(() => parse(`--x:${"{".repeat(MAX_DEPTH + 1)};`)).not.toThrow();
  });
});

describe("print", () => {
  it("maps every offset of what it writes back to the text it read", () => {
    const css = "/* a */\n.a{color:red}\n.b{color:blue}";
    const nodes = parse(css);
    const { mapping } = print(
      nodes.filter((node) => !(isBlock(node) && node.prelude.includes(".a"))),
      css,
    );

    expect(mapping.original(0)).toEqual({ line: 0, column: 0, offset: 0 });
    expect(mapping.original(8)).toEqual({ line: 2, column: 0, offset: 22 });
  });

  it("maps text a pass wrote to where it was written for", () => {
    const css = ".a{x:y}";
    const [rule] = parse(css) as [Block];
    const written = parseAt(".b{z:w}", 3);
    const { css: printed, mapping } = print([{ ...rule, children: written }], css);

    expect(printed).toBe(".a{.b{z:w}}");
    expect([3, 5, 8, 10].map((offset) => mapping.source(offset))).toEqual([3, 3, 3, 6]);
  });

  it("maps a head a pass rewrote by its pieces", () => {
    const css = " .a,.b{}";
    const [rule] = parse(css) as [Block];
    const { mapping } = print([{ ...rule, prelude: ".b", pieces: [{ at: 0, source: 1, isFixed: true }] }], css);

    expect([0, 1, 2].map((offset) => mapping.source(offset))).toEqual([1, 1, 6]);
  });
});

describe("format", () => {
  it("writes one declaration to a line, nested rules indented", () => {
    expect(format(parse("/*c*/@media x{.a,.b{color:red;--e: ;/*n*/&:hover{b : c}}}@font-face{src:x}"))).toBe(
      [
        "/*c*/",
        "@media x {",
        "  .a,",
        "  .b {",
        "    color: red;",
        "    --e: ;",
        "    /*n*/",
        "    &:hover {",
        "      b: c;",
        "    }",
        "  }",
        "}",
        "@font-face {",
        "  src: x;",
        "}",
        "",
      ].join("\n"),
    );
  });
});

describe("parseSelectors", () => {
  it("reads nested selector arguments in linear time for diagnostics", async () => {
    const grown = await growth((scale) => {
      const levels = 90 * scale;
      const selector = ":is(".repeat(levels) + "&" + ") .a".repeat(levels);

      expect(parseSelectors(selector).complexes[0]!.hasNesting).toBe(true);
    });

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("reads a list into complex selectors, compounds, and simple selectors", () => {
    const list = parseSelectors('svg|a.b#c[data-x="y"]:not(.d) > .e, &:hover');
    const [first, second] = list.complexes;

    expect(first!.compounds.map((compound) => compound.combinator)).toEqual([">", ""]);
    expect(first!.compounds[0]!.simples.map((simple) => [simple.kind, "raw" in simple ? simple.raw : ""])).toEqual([
      ["namespace", "svg"],
      ["type", "a"],
      ["class", ".b"],
      ["id", "#c"],
      ["attribute", '[data-x="y"]'],
      ["pseudo", ""],
    ]);
    expect(first!.hasNesting).toBe(false);
    expect(second!.text).toBe(" &:hover");
    expect(second!.hasNesting).toBe(true);
  });

  it("reads an escape whole, the whitespace after a hex one included", () => {
    const [complex] = parseSelectors(".\\32 xl\\:p-4").complexes;

    expect(complex!.compounds).toHaveLength(1);
    expect(complex!.compounds[0]!.simples).toMatchObject([{ kind: "class", name: "2xl:p-4" }]);
  });

  it.each([
    [".a:hov\\65r", "hov\\65r"],
    [".a:hövr", "hövr"],
    [".a:\\6eot(.b)", "\\6eot"],
  ])("reads the pseudo-class name of %s whole, as written", (selector, name) => {
    const [complex] = parseSelectors(selector).complexes;

    expect(complex!.compounds[0]!.simples).toMatchObject([{ kind: "class" }, { kind: "pseudo", name }]);
  });

  it("reads a pseudo-class's argument as a list, and a nested selector's leading combinator", () => {
    const [complex] = parseSelectors("> :is(.a, & .b)").complexes;
    const pseudo = complex!.compounds[0]!.simples[0]!;

    expect(complex!.leading).toBe(">");
    expect(complex!.hasNesting).toBe(true);
    expect(pseudo.kind === "pseudo" && pseudo.selectors!.complexes.map((each) => each.text)).toEqual([".a", " & .b"]);
  });
});

/* Random stylesheets, of what the tokenizer and the tree read specially:
   strings, comments, and url()s holding braces, escapes, custom properties
   holding blocks, nested rules, and at-rules with and without blocks. */
const SELECTORS = [
  ".a",
  "#b",
  "div",
  "&",
  "> .c",
  ":is(.a, .b)",
  '[data-x="}"]',
  ".a\\{",
  "::before",
  "svg|a",
  "*",
  ".a,.b",
];
const VALUES = [
  "red",
  '"};{"',
  "'{'",
  "url(a}b.png)",
  'url("x")',
  "/* } */",
  "1px",
  "var(--x)",
  "calc(1px + 2%)",
  "\\}",
  "!important",
];
const GAPS = ["", " ", "\n", "\t", "/*x*/"];
const HEADS = [
  "@media (width > 1px)",
  "@supports (a:b)",
  "@layer a",
  "@font-face",
  "@keyframes k",
  "@container c (width > 1px)",
  "@scope (.a)",
];
const STATEMENTS = ["@import url(a.css);", "@layer a, b;", '@charset "utf-8";', "@namespace svg url(x);"];

function randomCss(random: ReturnType<typeof seeded>, depth: number): string {
  let css = "";

  for (let count = random.below(4); count >= 0; count--) {
    const gap = random.pick(GAPS);
    const kind = random.below(depth > 6 ? 3 : 6);

    if (kind === 0) {
      css += `${gap}${random.pick(["color", "--v", "margin", "-webkit-x"])}:${gap}${random.pick(VALUES)};`;
    } else if (kind === 1) {
      css += `${gap}${random.pick(STATEMENTS)}`;
    } else if (kind === 2) {
      css += `${gap}--block:{${random.pick(VALUES)};${random.pick(VALUES)}}`;
    } else if (kind < 5) {
      css += `${gap}${random.pick(SELECTORS)}${random.pick(GAPS)}{${randomCss(random, depth + 1)}}`;
    } else {
      css += `${gap}${random.pick(HEADS)}${random.pick(GAPS)}{${randomCss(random, depth + 1)}}`;
    }
  }

  return css;
}

describe("random stylesheets", () => {
  it("are written back byte for byte, as read and with their source map", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const css = randomCss(seeded(seed), 0);
      const nodes = parse(css);

      expect(serialize(nodes), `seed ${seed}: ${JSON.stringify(css)}`).toBe(css);
      const { css: printed, mapping } = print(nodes, css);
      // Written back unchanged, every offset maps to itself.
      const unmapped = Array.from({ length: css.length }, (_, offset) => offset).filter(
        (offset) => mapping.source(offset) !== offset,
      );

      expect(printed, `seed ${seed}: ${JSON.stringify(css)}`).toBe(css);
      expect(unmapped, `seed ${seed}: ${JSON.stringify(css)}`).toEqual([]);
    }
  });

  it("are read by the tokenizer into tokens that cover them end to end, cut anywhere", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const random = seeded(seed);
      const whole = randomCss(random, 0);
      const css = whole.slice(0, random.below(whole.length + 1));
      const tokenizer = new Tokenizer(css);
      // Where the tokens read so far end, or -1 once one does not start there.
      let end = 0;

      while (tokenizer.next() !== Token.eof) {
        end = tokenizer.start === end ? tokenizer.end : -1;
      }

      expect(end, `seed ${seed}: ${JSON.stringify(css)}`).toBe(css.length);
    }
  });
});

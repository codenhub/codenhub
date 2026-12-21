import { describe, expect, it } from "vitest";

import { compactCss } from "./compact.ts";

describe("compactCss", () => {
  it.each([
    ["whitespace around braces, semicolons, and commas", ".a ,\n.b {\n  color: red ;\n}\n", ".a,.b{color: red}"],
    ["the last semicolon in a block", ".a { color: red; }", ".a{color: red}"],
    ["a comment", ".a { /* note */ color: red }", ".a{color: red}"],
    ["a comment between two names that whitespace already separates", "div /* x */ span {}", "div span{}"],
    ["a comment that whitespace follows", "div/* x */ span {}", "div span{}"],
    ["a comment beside a brace or a semicolon", ".a{/* x */color: red;/* y */}", ".a{color: red}"],
    ["leading and trailing whitespace", "\n  .a{}\n\n", ".a{}"],
  ])("drops %s", (_, css, compacted) => {
    expect(compactCss(css)).toBe(compacted);
  });

  it.each([
    ["a descendant combinator", ".a   .b {}", ".a .b{}"],
    ["the space before a pseudo-class", ".a :hover {}", ".a :hover{}"],
    ["spaces inside calc()", ".a { width: calc(1px  +  2px) }", ".a{width: calc(1px + 2px)}"],
    [
      "the space before ( in a media query",
      "@media screen and (min-width: 1px) {}",
      "@media screen and (min-width: 1px){}",
    ],
    ["a string as written", '.a::before { content: "a  ;  }  /* b */" }', '.a::before{content: "a  ;  }  /* b */"}'],
    ["an escaped quote in a string", ".a::before { content: 'it\\'s ;' }", ".a::before{content: 'it\\'s ;'}"],
    ["a /*! comment", "/*! license */\n.a {}", "/*! license */ .a{}"],
    ["a comment that is all that separates two names", "div/**/span {}", "div/**/span{}"],
    ["a comment between a number and a dot", ".a { b: 1/**/.5px }", ".a{b: 1/**/.5px}"],
    ["a comment between a number and %", ".a { b: 1/**/% }", ".a{b: 1/**/%}"],
    [
      "a comment between a name and (",
      "@media screen and/**/(min-width: 1px) {}",
      "@media screen and/**/(min-width: 1px){}",
    ],
    ["a comment between / and *", ".a { b: 1 //**/* 2 }", ".a{b: 1 //**/* 2}"],
    ["a comment after an escaped semicolon", ".a\\;/**/b {}", ".a\\;/**/b{}"],
    ["the space after an escaped semicolon", ".a\\; .b {}", ".a\\; .b{}"],
    ["an escaped semicolon that ends a block", ".a { b: \\; }", ".a{b: \\;}"],
    ["an escaped space", ".a\\ b {}", ".a\\ b{}"],
    ["a hex escape's ending space, and a combinator after it", ".\\31  a {}", ".\\31  a{}"],
    ["a hex escape ended by CRLF, as one space", ".\\31\r\n0 {}", ".\\31 0{}"],
    ["Tailwind-style escapes", ".md\\:grid , .w-1\\/2 { }", ".md\\:grid,.w-1\\/2{}"],
  ])("keeps %s", (_, css, compacted) => {
    expect(compactCss(css)).toBe(compacted);
  });

  it("keeps an unclosed string to the end of its line", () => {
    expect(compactCss('.a { content: "open\n  color: red }')).toBe('.a{content: "open color: red}');
  });

  it("drops an unclosed comment to the end", () => {
    expect(compactCss(".a {} /* open")).toBe(".a{}");
  });
});

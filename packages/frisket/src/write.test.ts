import { describe, expect, it } from "vitest";

import { parse, serialize } from "./tree.ts";
import { insertByKey, writeCandidate, writeRule } from "./write.ts";

describe("writeRule", () => {
  it("writes a plain rule", () => {
    expect(writeRule(".mt-4", "margin-top:1rem")).toBe(".mt-4{margin-top:1rem}");
  });

  it("fills a variant's template with the selector and the body", () => {
    expect(writeRule(String.raw`.md\:flex`, "display:flex", "@media (width>=48rem){$s{$b}}")).toBe(
      String.raw`@media (width>=48rem){.md\:flex{display:flex}}`,
    );
  });

  it("reads a `$` in the selector or body as text", () => {
    expect(writeRule(".a", "content:'$&'", "$s:hover{$b}")).toBe(".a:hover{content:'$&'}");
  });
});

describe("insertByKey", () => {
  const children = parse(".a{color:red}.b{color:blue}.c{color:green}");
  const insert = (keys: (number | null)[], written: { key: number; css: string }[]) =>
    serialize(insertByKey(children, keys, written));

  it("writes each rule before the first child whose key is larger, in the order of their keys", () => {
    expect(
      insert(
        [10, 20, 30],
        [
          { key: 25, css: ".y{}" },
          { key: 5, css: ".x{}" },
        ],
      ),
    ).toBe(".x{}.a{color:red}.b{color:blue}.y{}.c{color:green}");
  });

  it("writes a rule that sorts after every child at the end", () => {
    expect(insert([10, 20, 30], [{ key: 40, css: ".z{}" }])).toBe(".a{color:red}.b{color:blue}.c{color:green}.z{}");
  });

  it("never stops a rule at a child without a key", () => {
    expect(insert([10, null, 30], [{ key: 15, css: ".y{}" }])).toBe(".a{color:red}.b{color:blue}.y{}.c{color:green}");
  });

  it("leaves the children as they were", () => {
    const before = serialize(children);

    insert([10, 20, 30], [{ key: 15, css: ".y{}" }]);
    expect(serialize(children)).toBe(before);
  });

  it("fails when the keys do not match the children", () => {
    expect(() => insert([10], [])).toThrow(RangeError);
  });
});

describe("writeCandidate", () => {
  it("returns a plain class's rules as they are", () => {
    expect(writeCandidate("ic-lg", ".ic-lg {\n  --ic-size: 1.25rem;\n}")).toBe(".ic-lg {\n  --ic-size: 1.25rem;\n}");
  });

  it("writes the rule under the variant, naming the candidate", () => {
    expect(writeCandidate("md:ic-lg", ".ic-lg{--ic-size:1.25rem}")).toBe(
      String.raw`@media (min-width:48rem){.md\:ic-lg{--ic-size:1.25rem}}`,
    );
  });

  it("gives each selector of a list the variant's pseudo-class, not only the last", () => {
    expect(writeCandidate("hover:x", "i.x:not(.y,.z),.a.x{color:red}")).toBe(
      String.raw`@media (hover:hover){i.hover\:x:not(.y,.z):hover,.a.hover\:x:hover{color:red}}`,
    );
  });

  it("writes every rule of the class, and keeps one inside an at-rule inside it", () => {
    expect(
      writeCandidate(
        "focus:spin",
        ".spin{animation:spin 1s}@media (prefers-reduced-motion:reduce){.spin{animation:none!important}}",
      ),
    ).toBe(
      String.raw`.focus\:spin:focus{animation:spin 1s}@media (prefers-reduced-motion:reduce){.focus\:spin:focus{animation:none!important}}`,
    );
  });

  it("writes both halves of a variant that writes the rule twice", () => {
    const css = writeCandidate("dark:x", ".x{color:red}");

    expect(css.match(/color:red/g)).toHaveLength(2);
    expect(css).toContain(String.raw`.dark\:x:where(`);
    expect(css).toContain(String.raw`@media (prefers-color-scheme:dark){.dark\:x:not(`);
  });

  it("renames the class only where it is the whole class", () => {
    expect(writeCandidate("sm:ic-lg", ".ic-lg,.ic-lg-x .ic-lg{color:red}")).toBe(
      String.raw`@media (min-width:40rem){.sm\:ic-lg,.ic-lg-x .sm\:ic-lg{color:red}}`,
    );
  });

  it("does not read an escaped dot inside a longer name as the class", () => {
    expect(() => writeCandidate("md:x", String.raw`.a\.x{color:red}`)).toThrow(RangeError);
  });

  it("reads a dot after an escaped backslash as the start of the class", () => {
    expect(writeCandidate("md:x", String.raw`.a\\.x{color:red}`)).toBe(
      String.raw`@media (min-width:48rem){.a\\.md\:x{color:red}}`,
    );
  });

  it("leaves the class's name alone inside a quoted attribute value", () => {
    expect(writeCandidate("md:x", '.x[data-label=".x"]{color:red}')).toBe(
      String.raw`@media (min-width:48rem){.md\:x[data-label=".x"]{color:red}}`,
    );
  });

  it("writes the variant's pseudo-class before a pseudo-element, where it can match", () => {
    expect(writeCandidate("focus:x", ".x::first-line,.x:not(.y)::before{color:red}")).toBe(
      String.raw`.focus\:x:focus::first-line,.focus\:x:not(.y):focus::before{color:red}`,
    );
  });

  it("finds a class whose name needs escaping", () => {
    expect(writeCandidate("active:ic-heart/1.5", String.raw`.ic-heart\/1\.5{--ic-mask:none}`)).toBe(
      String.raw`.active\:ic-heart\/1\.5:active{--ic-mask:none}`,
    );
  });

  it("reads a `$` in a selector or a body as text", () => {
    expect(writeCandidate("focus:x", ".x{content:'$s $b'}")).toBe(String.raw`.focus\:x:focus{content:'$s $b'}`);
  });

  it("fails on a selector that does not name the class", () => {
    expect(() => writeCandidate("md:x", "i[class^=x-]{color:red}")).toThrow(RangeError);
  });

  it("fails on an at-rule it cannot write under a variant", () => {
    expect(() => writeCandidate("md:x", "@keyframes x{to{opacity:0}}")).toThrow(RangeError);
  });

  it("puts a variant's text before the selector around each selector of a list", () => {
    expect(writeCandidate("group-hover:x", "i.x,.a.x{color:red}")).toBe(
      String.raw`@media (hover:hover){:is(:where(.group):hover i.group-hover\:x),:is(:where(.group):hover .a.group-hover\:x){color:red}}`,
    );
  });

  it("keeps a pseudo-element outside a variant that wraps the selector", () => {
    expect(writeCandidate("group-hover:x", ".x::before{color:red}")).toBe(
      String.raw`@media (hover:hover){:is(:where(.group):hover .group-hover\:x)::before{color:red}}`,
    );
  });

  it("writes motion-reduce under the root's motion level and the OS preference", () => {
    const css = writeCandidate("motion-reduce:x", ".x{color:red}");

    expect(css).toContain(String.raw`.motion-reduce\:x:where(:root:is([data-motion=reduce],[data-motion=none])`);
    expect(css).toContain(String.raw`@media (prefers-reduced-motion:reduce){.motion-reduce\:x:not(`);
  });

  it("fails on a variant that is not in the list", () => {
    expect(() => writeCandidate("peer-hover:x", ".x{color:red}")).toThrow(RangeError);
  });
});

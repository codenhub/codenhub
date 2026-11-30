import { describe, expect, it } from "vitest";

import { parse, serialize } from "./tree.ts";
import { insertByKey, writeRule } from "./write.ts";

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

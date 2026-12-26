import { describe, expect, it, vi } from "vitest";

import { rememberParsed } from "./remember-parsed.ts";

describe("rememberParsed", () => {
  it("parses a text once, and another text on its own", () => {
    const texts = rememberParsed<string>();
    const parse = vi.fn((text: string) => text.toUpperCase());

    expect(["a", "a", "b"].map((text) => texts.get(text, () => parse(text)))).toEqual(["A", "A", "B"]);
    expect(parse.mock.calls).toEqual([["a"], ["b"]]);
  });

  it("gives a result it was told without parsing", () => {
    const texts = rememberParsed<string>();
    texts.set("a", "known");

    expect(texts.get("a", () => "parsed")).toBe("known");
  });

  it("forgets the oldest text rather than grow without end", () => {
    const texts = rememberParsed<string>();
    texts.set("first", "known");
    texts.set("second", "known");
    for (let index = 0; index < 4095; index += 1) {
      texts.set(`text ${index}`, "known");
    }

    expect(texts.get("first", () => "parsed again")).toBe("parsed again");
    expect(texts.get("text 4094", () => "parsed again")).toBe("known");
  });
});

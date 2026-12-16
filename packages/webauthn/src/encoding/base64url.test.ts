import { describe, expect, it } from "vitest";

import { decodeBase64Url, encodeBase64Url } from "./base64url";

const bytesOf = (...values: number[]): Uint8Array => new Uint8Array(values);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const NO_LIMIT = 1024;

describe("encodeBase64Url", () => {
  it("encodes without padding, using - and _", () => {
    expect(encodeBase64Url(bytesOf(0xfb, 0xff))).toBe("-_8");
  });

  it("encodes every final group length (RFC 4648 §10, unpadded)", () => {
    expect(["", "f", "fo", "foo", "foob", "fooba", "foobar"].map((text) => encodeBase64Url(utf8(text)))).toEqual([
      "",
      "Zg",
      "Zm8",
      "Zm9v",
      "Zm9vYg",
      "Zm9vYmE",
      "Zm9vYmFy",
    ]);
  });

  it("round-trips every byte value", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);

    expect(decodeBase64Url(encodeBase64Url(bytes), 256)).toEqual(bytes);
  });
});

describe("decodeBase64Url", () => {
  it("decodes canonical text", () => {
    expect(decodeBase64Url("Zm9vYmE", NO_LIMIT)).toEqual(utf8("fooba"));
  });

  it("decodes - and _ as 62 and 63", () => {
    expect(decodeBase64Url("-_8", NO_LIMIT)).toEqual(bytesOf(0xfb, 0xff));
  });

  it("decodes the empty string to no bytes", () => {
    expect(decodeBase64Url("", NO_LIMIT)).toEqual(new Uint8Array(0));
  });

  it.each([
    ["padding after one byte", "Zg=="],
    ["padding after two bytes", "Zm8="],
    ["the standard alphabet's + and /", "+/8"],
    ["a space", "Zm9v Yg"],
    ["a line feed", "Zm9v\nYg"],
    ["a tab", "Zm9v\tYg"],
    ["a non-ASCII letter", "Zm9vé"],
    ["a full stop", "a.b"],
    ["a length one more than a multiple of four", "Zm9vY"],
    ["a single character", "Z"],
    ["non-zero spare bits after one byte", "Zh"],
    ["the highest spare bits after one byte", "Zv"],
    ["non-zero spare bits after two bytes", "Zm9"],
  ])("refuses %s as malformed", (_, text) => {
    expect(decodeBase64Url(text, NO_LIMIT)).toBe("malformed");
  });

  it.each([[undefined], [null], [42], [["QQ"]], [{ toString: () => "QQ" }]])("refuses %o as malformed", (text) => {
    expect(decodeBase64Url(text, NO_LIMIT)).toBe("malformed");
  });

  it("accepts text that decodes to exactly the limit", () => {
    expect(decodeBase64Url("AAAAAA", 4)).toEqual(new Uint8Array(4));
  });

  it("refuses text that would decode to one byte over the limit", () => {
    expect(decodeBase64Url("AAAAAAA", 4)).toBe("too_large");
  });

  it("refuses oversized text by its length, before reading its characters", () => {
    // Every character is invalid, so a decoder that scanned first would say malformed.
    expect(decodeBase64Url("=".repeat(1_000_000), 16)).toBe("too_large");
  });

  it("accepts the empty string under a limit of zero", () => {
    expect(decodeBase64Url("", 0)).toEqual(new Uint8Array(0));
  });
});

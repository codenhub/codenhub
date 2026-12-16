import { describe, expect, it } from "vitest";

import { type CborValue, decodeCbor, decodeCborItem, MAX_CBOR_DEPTH } from "./cbor";

/** Bytes from hex, ignoring spaces, which only group the items for reading. */
const hex = (text: string): Uint8Array =>
  Uint8Array.from(text.replaceAll(" ", "").match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

const decoded = (text: string): CborValue => {
  const result = decodeCbor(hex(text));
  if (!result.ok) {
    throw new Error(`expected ${text} to decode, got ${result.reason}`);
  }
  return result.value;
};

/** `count` nested one-element arrays around 0, so `count` containers deep. */
const nestedArrays = (count: number): string => "81".repeat(count) + "00";

describe("decodeCbor: RFC 8949 Appendix A examples", () => {
  it.each<[string, CborValue]>([
    ["00", 0],
    ["01", 1],
    ["0a", 10],
    ["17", 23],
    ["1818", 24],
    ["1819", 25],
    ["1864", 100],
    ["1903e8", 1000],
    ["1a000f4240", 1_000_000],
    ["1b000000e8d4a51000", 1_000_000_000_000],
    ["20", -1],
    ["29", -10],
    ["3863", -100],
    ["3903e7", -1000],
    ["f4", false],
    ["f5", true],
    ["40", new Uint8Array(0)],
    ["4401020304", new Uint8Array([1, 2, 3, 4])],
    ["60", ""],
    ["6161", "a"],
    ["6449455446", "IETF"],
    ["62225c", '"\\'],
    ["62c3bc", "ü"],
    ["63e6b0b4", "水"],
    ["64f0908591", "\u{10151}"],
    ["80", []],
    ["83010203", [1, 2, 3]],
    ["8301820203820405", [1, [2, 3], [4, 5]]],
    ["a0", new Map()],
    [
      "a201020304",
      new Map([
        [1, 2],
        [3, 4],
      ]),
    ],
    [
      "a26161016162820203",
      new Map<string, CborValue>([
        ["a", 1],
        ["b", [2, 3]],
      ]),
    ],
    ["826161a161626163", ["a", new Map([["b", "c"]])]],
  ])("decodes %s", (text, expected) => {
    expect(decoded(text)).toEqual(expected);
  });
});

describe("decodeCbor: integers at the edge of exact numbers", () => {
  it("accepts 2^53 - 1, the largest integer a number holds exactly", () => {
    expect(decoded("1b001fffffffffffff")).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts -(2^53 - 1)", () => {
    expect(decoded("3b001ffffffffffffe")).toBe(Number.MIN_SAFE_INTEGER);
  });

  it.each([
    ["2^53", "1b0020000000000000"],
    ["2^64 - 1", "1bffffffffffffffff"],
    ["-(2^53)", "3b001fffffffffffff"],
    ["-(2^64)", "3bffffffffffffffff"],
  ])("refuses %s as unsupported", (_, text) => {
    expect(decodeCbor(hex(text))).toEqual({ ok: false, reason: "unsupported" });
  });
});

describe("decodeCbor: lengths written longer than needed", () => {
  // CTAP2 asks authenticators for the shortest form, but a longer one reads the same value and the
  // package never re-encodes what it reads, so refusing it would only fail some authenticator.
  it.each<[string, string, CborValue]>([
    ["an integer", "1800", 0],
    ["a byte string length", "590001ff", new Uint8Array([0xff])],
    ["an array length", "9a0000000100", [0]],
  ])("accepts %s in a longer form", (_, text, expected) => {
    expect(decoded(text)).toEqual(expected);
  });
});

describe("decodeCbor: map keys", () => {
  it("accepts keys in any order", () => {
    expect(decoded("a203040102")).toEqual(
      new Map([
        [3, 4],
        [1, 2],
      ]),
    );
  });

  it("keeps the integer 1 and the text '1' apart", () => {
    expect(decoded("a201026131 03")).toEqual(
      new Map<number | string, CborValue>([
        [1, 2],
        ["1", 3],
      ]),
    );
  });

  it.each([
    ["a repeated integer key", "a201020103"],
    ["a repeated negative integer key", "a220012002"],
    ["a repeated text key", "a2616101616102"],
    ["a repeated key in a nested map", "a101a201020103"],
  ])("refuses %s as a duplicate key", (_, text) => {
    expect(decodeCbor(hex(text))).toEqual({ ok: false, reason: "duplicate_key" });
  });

  it.each([
    ["a byte string", "a14101 02"],
    ["an array", "a18001"],
    ["a map", "a1a001"],
    ["a boolean", "a1f501"],
  ])("refuses %s as a key, which WebAuthn never uses", (_, text) => {
    expect(decodeCbor(hex(text))).toEqual({ ok: false, reason: "unsupported" });
  });
});

describe("decodeCbor: types WebAuthn does not use", () => {
  it.each([
    ["null", "f6"],
    ["undefined", "f7"],
    ["a one-byte simple value", "f820"],
    ["a simple value under 20", "f0"],
    ["a half-precision float", "f93c00"],
    ["a single-precision float", "fa47c35000"],
    ["a double-precision float", "fb3ff199999999999a"],
    ["a tag", "c074323031332d30332d32315432303a30343a30305a"],
    ["a tagged byte string", "d74401020304"],
  ])("refuses %s as unsupported", (_, text) => {
    expect(decodeCbor(hex(text))).toEqual({ ok: false, reason: "unsupported" });
  });
});

describe("decodeCbor: malformed input", () => {
  it.each([
    ["no bytes", ""],
    ["an indefinite-length byte string", "5f42010243030405ff"],
    ["an indefinite-length text string", "7f657374726561646d696e67ff"],
    ["an indefinite-length array", "9f018202039f0405ffff"],
    ["an indefinite-length map", "bf61610161629f0203ffff"],
    ["a lone break", "ff"],
    ["reserved additional information 28", "1c"],
    ["reserved additional information 29", "3d"],
    ["reserved additional information 30", "5e"],
    ["an integer cut short", "1903"],
    ["a 64-bit integer cut short", "1b000000e8d4a510"],
    ["a byte string cut short", "44010203"],
    ["a text string cut short", "64494554"],
    ["an array missing an item", "830102"],
    ["a map missing a value", "a20102 03"],
    ["text that is not UTF-8", "62c328"],
    ["an overlong UTF-8 encoding", "62c0af"],
    ["a UTF-8 surrogate", "63eda080"],
    ["a byte after the item", "0000"],
    ["a map followed by a stray byte", "a0ff"],
  ])("refuses %s", (_, text) => {
    expect(decodeCbor(hex(text))).toEqual({ ok: false, reason: "malformed" });
  });

  it("keeps a byte order mark at the start of text instead of dropping it", () => {
    expect(decoded("63efbbbf")).toBe("﻿");
  });
});

describe("decodeCbor: bounded cost", () => {
  it.each([
    ["a byte string claiming 2^64 - 1 bytes", "5bffffffffffffffff00"],
    ["a text string claiming 4 GiB", "7affffffff00"],
    ["an array claiming 2^32 - 1 items", "9affffffff00"],
    ["a map claiming 2^32 - 1 pairs", "baffffffff0000"],
    ["an array claiming more items than bytes remain", "8500000000"],
    ["a map claiming more pairs than bytes remain", "a300010203"],
  ])("refuses %s as malformed, without allocating for it", (_, text) => {
    expect(decodeCbor(hex(text))).toEqual({ ok: false, reason: "malformed" });
  });

  it(`accepts ${MAX_CBOR_DEPTH} nested containers`, () => {
    expect(decodeCbor(hex(nestedArrays(MAX_CBOR_DEPTH))).ok).toBe(true);
  });

  it(`refuses ${MAX_CBOR_DEPTH + 1} nested containers as too deep`, () => {
    expect(decodeCbor(hex(nestedArrays(MAX_CBOR_DEPTH + 1)))).toEqual({ ok: false, reason: "too_deep" });
  });

  it("counts maps toward the depth like arrays", () => {
    const maps = "a100".repeat(MAX_CBOR_DEPTH + 1) + "00";

    expect(decodeCbor(hex(maps))).toEqual({ ok: false, reason: "too_deep" });
  });

  it("refuses nesting a million levels deep without overflowing the stack", () => {
    expect(decodeCbor(new Uint8Array(1_000_000).fill(0x81))).toEqual({ ok: false, reason: "too_deep" });
  });
});

describe("decodeCbor: views", () => {
  it("reads a view's own bytes, not the rest of its buffer", () => {
    const buffer = hex("ff8201020000");

    expect(decodeCbor(buffer.subarray(1, 4))).toEqual({ ok: true, value: [1, 2] });
  });
});

describe("decodeCborItem", () => {
  it("reads one item and says where it ends, leaving what follows", () => {
    // A COSE-like map followed by an extensions map, as authenticator data lays them out.
    const bytes = hex("a201020326 a1616bf5");

    expect(decodeCborItem(bytes, 0)).toEqual({
      ok: true,
      value: new Map([
        [1, 2],
        [3, -7],
      ]),
      end: 5,
    });
    expect(decodeCborItem(bytes, 5)).toEqual({ ok: true, value: new Map([["k", true]]), end: 9 });
  });

  it.each([
    ["at the end of the bytes", 2],
    ["past the end of the bytes", 5],
  ])("refuses a start %s as malformed", (_, start) => {
    expect(decodeCborItem(hex("0000"), start)).toEqual({ ok: false, reason: "malformed" });
  });
});

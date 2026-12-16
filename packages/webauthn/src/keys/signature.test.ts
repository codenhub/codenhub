import { describe, expect, it } from "vitest";

import { derSignature } from "../test-support/authenticator";
import { rawEcdsaSignature } from "./signature";

const filled = (length: number, byte: number) => new Uint8Array(length).fill(byte);
const integer = (...bytes: number[]) => [0x02, bytes.length, ...bytes];
const sequence = (...parts: number[][]) => {
  const body = parts.flat();
  return Uint8Array.from([0x30, body.length, ...body]);
};

describe("rawEcdsaSignature", () => {
  it("converts two 32-byte integers", () => {
    const raw = Uint8Array.from([...filled(32, 0x11), ...filled(32, 0x22)]);

    expect(rawEcdsaSignature(derSignature(raw))).toEqual(raw);
  });

  it("removes the sign byte of an integer whose top bit is set", () => {
    const raw = Uint8Array.from([...filled(32, 0xff), ...filled(32, 0x80)]);
    const der = derSignature(raw);

    expect(der).toHaveLength(2 + 2 * (2 + 33));
    expect(rawEcdsaSignature(der)).toEqual(raw);
  });

  it("pads short integers to 32 bytes", () => {
    expect(rawEcdsaSignature(sequence(integer(0x01), integer(0x7f)))).toEqual(
      Uint8Array.from([...filled(31, 0), 0x01, ...filled(31, 0), 0x7f]),
    );
  });

  it.each([
    ["no bytes", new Uint8Array()],
    ["the raw form", filled(64, 0x11)],
    ["another type than a sequence", Uint8Array.from([0x31, 6, ...integer(1), ...integer(1)])],
    ["a sequence length beyond the bytes", Uint8Array.from([0x30, 7, ...integer(1), ...integer(1)])],
    ["a byte after the sequence", Uint8Array.from([...sequence(integer(1), integer(1)), 0])],
    ["a long-form sequence length", Uint8Array.from([0x30, 0x81, 6, ...integer(1), ...integer(1)])],
    ["one integer", sequence(integer(1))],
    ["three integers", sequence(integer(1), integer(1), integer(1))],
    ["another type than an integer", sequence([0x04, 1, 1], integer(1))],
    ["an empty integer", sequence([0x02, 0], integer(1))],
    ["an integer length beyond the sequence", Uint8Array.from([0x30, 5, ...integer(1), 0x02, 2, 1])],
    ["a negative integer", sequence(integer(0x80), integer(1))],
    ["a needless leading zero", sequence(integer(0, 0x7f), integer(1))],
    ["a zero r", sequence(integer(0), integer(1))],
    ["a zero s", sequence(integer(1), integer(0))],
    ["an integer over 32 bytes", sequence(integer(...filled(33, 0x11)), integer(1))],
    ["an integer of 33 bytes after its sign byte", sequence(integer(0, ...filled(33, 0x80)), integer(1))],
  ])("refuses %s", (_, der) => {
    expect(rawEcdsaSignature(der)).toBeUndefined();
  });
});

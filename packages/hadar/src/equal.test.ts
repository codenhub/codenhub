import { describe, expect, it } from "vitest";

import { isEqual } from "./equal";

describe("isEqual", () => {
  it("compares plain objects and arrays by value", () => {
    expect(isEqual({ a: [1, { b: "c" }] }, { a: [1, { b: "c" }] })).toBe(true);
    expect(isEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  });

  it("compares values of other classes by what their toJSON() returns, and others only by identity", () => {
    expect(isEqual(new Date(0), new Date(0))).toBe(true);
    expect(isEqual(new Date(0), new Date(1))).toBe(false);
    expect(isEqual(new Date(0), new Date(0).toJSON())).toBe(false);
    expect(isEqual(new URLSearchParams("a=1"), new URLSearchParams("a=1"))).toBe(false);
  });

  // Each kind `structuredClone` copies into history state that has no `toJSON()`: a copy equals its original, and a
  // copy of a value that differs in content does not.
  it.each([
    ["an ArrayBuffer", () => new Uint8Array([1, 2]).buffer, () => new Uint8Array([1, 3]).buffer],
    ["a typed array", () => new Uint8Array([1, 2]), () => new Uint8Array([1, 3])],
    ["a typed array of another length", () => new Float64Array([0.5]), () => new Float64Array([0.5, 0])],
    ["a typed array over part of a buffer", () => new Uint8Array([9, 1, 2]).subarray(1), () => new Uint8Array([1, 3])],
    ["a DataView", () => new DataView(new Uint8Array([1, 2]).buffer), () => new DataView(new Uint8Array([2]).buffer)],
    ["a RegExp", () => /a+/giu, () => /a+/gu],
    ["an Error", () => new TypeError("no"), () => new TypeError("yes")],
    ["a boxed string", () => Object("a") as object, () => Object("b") as object],
    ["a boxed number", () => Object(1) as object, () => Object(2) as object],
    ["a boxed boolean", () => Object(true) as object, () => Object(false) as object],
    ["a boxed bigint", () => Object(1n) as object, () => Object(2n) as object],
  ])("compares %s by its content", (_, value, other) => {
    expect(isEqual({ draft: value() }, structuredClone({ draft: value() }))).toBe(true);
    expect(isEqual({ draft: value() }, structuredClone({ draft: other() }))).toBe(false);
  });

  it("tells a typed array from another kind over the same bytes", () => {
    expect(isEqual(new Uint8Array([1, 2]), new Uint16Array(new Uint8Array([1, 2]).buffer))).toBe(false);
    expect(isEqual(new Error("no"), new TypeError("no"))).toBe(false);
  });

  it("compares a Map by its entries, matching each object key to a distinct equal key", () => {
    const key = { id: 1 };
    expect(isEqual(new Map(), new Map())).toBe(true);
    expect(isEqual(new Map([["a", { b: [1] }]]), new Map([["a", { b: [1] }]]))).toBe(true);
    expect(isEqual(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false);
    expect(isEqual(new Map([["a", 1]]), new Map([["b", 1]]))).toBe(false);
    expect(isEqual(new Map([["a", undefined]]), new Map([["b", undefined]]))).toBe(false);
    expect(isEqual(new Map([[NaN, 1]]), new Map([[NaN, 1]]))).toBe(true);
    expect(isEqual(new Map([[key, 1]]), new Map([[key, 1]]))).toBe(true);
    expect(isEqual(new Map([[key, 1]]), new Map([[{ id: 1 }, 1]]))).toBe(true);
    expect(isEqual(new Map([[key, 1]]), new Map([[{ id: 1 }, 2]]))).toBe(false);
    expect(isEqual(new Map([[key, 1]]), new Map([[{ id: 2 }, 1]]))).toBe(false);
    // Each key pairs with one key of the other Map, as a Set member pairs with one member.
    expect(
      isEqual(
        new Map<unknown, number>([
          [{ id: 1 }, 1],
          [{ id: 1 }, 2],
        ]),
        new Map<unknown, number>([
          [{ id: 1 }, 2],
          [{ id: 1 }, 1],
        ]),
      ),
    ).toBe(true);
    expect(
      isEqual(
        new Map<unknown, number>([
          [{ id: 1 }, 1],
          [{ id: 2 }, 1],
        ]),
        new Map<unknown, number>([
          [{ id: 1 }, 1],
          [{ id: 1 }, 1],
        ]),
      ),
    ).toBe(false);
    // A key the other Map holds itself matches it, not an equal copy.
    expect(
      isEqual(
        new Map<unknown, number>([
          [key, 1],
          [{ id: 1 }, 2],
        ]),
        new Map<unknown, number>([
          [key, 1],
          [{ id: 1 }, 2],
        ]),
      ),
    ).toBe(true);
    expect(isEqual(new Map([[key, 1]]), new Map([[structuredClone(key), 1]]))).toBe(true);
    expect(
      isEqual(
        new Map([["a", 1]]),
        new Map([
          ["a", 1],
          ["b", 2],
        ]),
      ),
    ).toBe(false);
    expect(isEqual(new Map(), {})).toBe(false);
  });

  it("compares a Set by its members, in any order, matching each object member once", () => {
    expect(isEqual(new Set([1, "a", NaN]), new Set(["a", NaN, 1]))).toBe(true);
    expect(isEqual(new Set([1]), new Set([2]))).toBe(false);
    expect(isEqual(new Set([{ a: 1 }, { b: 2 }]), new Set([{ b: 2 }, { a: 1 }]))).toBe(true);
    expect(isEqual(new Set([{ a: 1 }, { a: 2 }]), new Set([{ a: 1 }, { a: 1 }]))).toBe(false);
    expect(isEqual(new Set([1]), new Set([1, 2]))).toBe(false);
    expect(isEqual(new Set(), new Map())).toBe(false);
  });

  it("ends on cycles, comparing values that refer to themselves by structure", () => {
    type Node = { name: string; self?: Node; list?: unknown[] };
    const cyclic = (name: string) => {
      const node: Node = { name };
      node.self = node;
      node.list = [node, new Map([["back", node]]), new Set([node])];
      return node;
    };
    expect(isEqual(cyclic("a"), structuredClone(cyclic("a")))).toBe(true);
    expect(isEqual(cyclic("a"), cyclic("b"))).toBe(false);
    const left: unknown[] = [];
    left.push(left);
    const right: unknown[] = [];
    right.push([right]);
    expect(isEqual(left, right)).toBe(true);
  });

  it("tells an array hole from a value", () => {
    const hole: unknown[] = [];
    hole.length = 1;
    expect(isEqual(hole, ["x"])).toBe(false);
    expect(isEqual(hole, [undefined])).toBe(false);
    expect(isEqual(hole, Object.assign([], { length: 1 }))).toBe(true);
  });
});

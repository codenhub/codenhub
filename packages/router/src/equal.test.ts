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
    expect(isEqual(new Map(), new Map())).toBe(false);
  });

  it("tells an array hole from a value", () => {
    const hole: unknown[] = [];
    hole.length = 1;
    expect(isEqual(hole, ["x"])).toBe(false);
    expect(isEqual(hole, [undefined])).toBe(false);
    expect(isEqual(hole, Object.assign([], { length: 1 }))).toBe(true);
  });
});

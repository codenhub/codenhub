import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { encodeJson } from "./json";
import { MAX_VALUE_DEPTH } from "./limits";

/** An array nested `levels` deep: one level is `[]`, two are `[[]]`. */
function nestedArrays(levels: number): unknown {
  let value: unknown = [];
  for (let level = 1; level < levels; level++) {
    value = [value];
  }
  return value;
}

describe("encodeJson", () => {
  describe("accepted values", () => {
    it.each([
      ["a string", "text"],
      ["an empty string", ""],
      ["a number", 1.5],
      ["zero", 0],
      ["true", true],
      ["false", false],
      ["null", null],
      ["an empty array", []],
      ["an empty object", {}],
    ])("encodes %s as JSON.stringify does", (_, value) => {
      expect(encodeJson(value, "set")).toBe(JSON.stringify(value));
    });

    it("encodes nested objects and arrays", () => {
      const value = { user: { name: "Ada", roles: ["admin", { scope: "all" }] }, count: 2, tags: [] };

      expect(JSON.parse(encodeJson(value, "set"))).toEqual(value);
    });

    it("encodes an array whose item is not enumerable, as JSON.stringify does", () => {
      const value = Object.defineProperty([1, 2], "0", { enumerable: false });
      expect(encodeJson(value, "set")).toBe("[1,2]");
    });

    it("encodes an object with a null prototype", () => {
      const value = Object.assign(Object.create(null) as Record<string, unknown>, { a: 1 });

      expect(encodeJson(value, "set")).toBe('{"a":1}');
    });

    it("encodes a plain object and an array made in another realm, such as an iframe", () => {
      const value = runInNewContext(
        '({ a: 1, nested: { list: [1, { b: "x" }] }, bare: Object.create(null) })',
      ) as unknown;

      expect(encodeJson(value, "set")).toBe('{"a":1,"nested":{"list":[1,{"b":"x"}]},"bare":{}}');
    });

    it("leaves out an object member whose value is undefined", () => {
      expect(encodeJson({ a: 1, b: undefined }, "set")).toBe('{"a":1}');
    });

    it("stores a member named toJSON that is not a function as data", () => {
      expect(encodeJson({ toJSON: "metadata" }, "set")).toBe('{"toJSON":"metadata"}');
    });

    it(`accepts a value nested exactly ${MAX_VALUE_DEPTH} levels deep`, () => {
      expect(() => encodeJson(nestedArrays(MAX_VALUE_DEPTH), "set")).not.toThrow();
    });

    it("accepts the same object twice in one value when it is not circular", () => {
      const shared = { a: 1 };

      expect(encodeJson([shared, shared], "set")).toBe('[{"a":1},{"a":1}]');
    });
  });

  describe("refused values", () => {
    it.each([
      ["NaN", Number.NaN, "set: value must be a finite number."],
      ["Infinity", Number.POSITIVE_INFINITY, "set: value must be a finite number."],
      ["-Infinity", Number.NEGATIVE_INFINITY, "set: value must be a finite number."],
      ["a bigint", 1n, "set: value must be JSON, not a bigint."],
      ["a function", () => 1, "set: value must be JSON, not a function."],
      ["a symbol", Symbol("s"), "set: value must be JSON, not a symbol."],
      ["undefined", undefined, "set: value must be JSON, not undefined."],
      ["a Date", new Date(0), "set: value must be a plain object, an array or a primitive."],
      ["a Map", new Map(), "set: value must be a plain object, an array or a primitive."],
      ["a boxed string", Object("text"), "set: value must be a plain object, an array or a primitive."],
      ["a class instance", new (class Point {})(), "set: value must be a plain object, an array or a primitive."],
      [
        "a class instance from another realm",
        runInNewContext("new (class Point {})()") as unknown,
        "set: value must be a plain object, an array or a primitive.",
      ],
      [
        "a Date from another realm",
        runInNewContext("new Date(0)") as unknown,
        "set: value must be a plain object, an array or a primitive.",
      ],
      [
        "an object inheriting from a null-prototype object",
        Object.create(Object.create(null) as object) as unknown,
        "set: value must be a plain object, an array or a primitive.",
      ],
      ["an object with its own toJSON", { toJSON: () => 1 }, "set: value must not have a toJSON method."],
      [
        "an array with its own toJSON",
        Object.assign([1, 2], { toJSON: () => undefined }),
        "set: value must not have a toJSON method.",
      ],
    ])("refuses %s at the top level", (_, value, message) => {
      expect(() => encodeJson(value, "set")).toThrow(new TypeError(message));
    });

    it("refuses undefined in an array", () => {
      expect(() => encodeJson([1, undefined], "set")).toThrow(
        new TypeError("set: value[1] must not be undefined or a hole."),
      );
    });

    it("refuses a hole in an array", () => {
      // oxlint-disable-next-line no-sparse-arrays -- the hole is what is tested
      expect(() => encodeJson([1, , 3], "set")).toThrow(
        new TypeError("set: value[1] must not be undefined or a hole."),
      );
    });

    it.each([
      ["a regular expression match, which carries index, input and groups", "abc".match(/b/u), "value"],
      ["an array given a member", { list: Object.assign([1, 2], { total: 3 }) }, "value.list"],
      ["an empty array given a member", Object.assign([], { note: "x" }), "value"],
      [
        "an array given a member alongside a non-enumerable item, which keeps the key count equal to the length",
        Object.defineProperty(Object.assign([1], { note: "x" }), "0", { enumerable: false }),
        "value",
      ],
      [
        "an array given a member named like an index past the largest one",
        Object.assign([], { "4294967295": 1 }),
        "value",
      ],
    ])("refuses %s, which JSON would drop", (_, value, path) => {
      expect(() => encodeJson(value, "set")).toThrow(
        new TypeError(`set: ${path} must be an array with no members besides its items.`),
      );
    });

    it("names the path of a refused value inside objects and arrays", () => {
      expect(() => encodeJson({ items: [{ at: new Date(0) }] }, "update")).toThrow(
        new TypeError("update: value.items[0].at must be a plain object, an array or a primitive."),
      );
    });

    it("names the function that was called in its message", () => {
      expect(() => encodeJson(Number.NaN, "update")).toThrow(new TypeError("update: value must be a finite number."));
    });

    it("refuses a circular object with a message that mentions it may be circular", () => {
      const value: Record<string, unknown> = {};
      value.self = value;

      expect(() => encodeJson(value, "set")).toThrow(/is nested more than 128 levels deep, or is circular\.$/);
    });

    it(`refuses a value nested ${MAX_VALUE_DEPTH + 1} levels deep`, () => {
      const path = `value${"[0]".repeat(MAX_VALUE_DEPTH)}`;

      expect(() => encodeJson(nestedArrays(MAX_VALUE_DEPTH + 1), "set")).toThrow(
        new TypeError(`set: ${path} is nested more than ${MAX_VALUE_DEPTH} levels deep, or is circular.`),
      );
    });
  });

  describe("paths in messages", () => {
    it("writes a member whose name is not an identifier as [member], never the name", () => {
      const marker = "MARKER-secret@example";
      let message = "";
      try {
        encodeJson({ [marker]: Number.NaN }, "set");
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toBe("set: value[member] must be a finite number.");
    });

    it("never writes the refused value in the message", () => {
      const marker = "MARKER-secret@example";
      let message = "";
      try {
        encodeJson({ note: marker, at: new Date(marker) }, "set");
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toBe("set: value.at must be a plain object, an array or a primitive.");
    });

    it("writes an identifier longer than 64 characters as [member]", () => {
      expect(() => encodeJson({ ["a".repeat(65)]: Number.NaN }, "set")).toThrow(
        new TypeError("set: value[member] must be a finite number."),
      );
    });

    it("writes identifiers with $ and _ as they are", () => {
      expect(() => encodeJson({ $ref: { _id: Number.NaN } }, "set")).toThrow(
        new TypeError("set: value.$ref._id must be a finite number."),
      );
    });
  });
});

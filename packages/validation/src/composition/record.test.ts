import { describe, expect, it } from "vitest";

import { validator } from "../builders/validator";
import { pass } from "../core/result";
import type { Validator } from "../core/types";
import { number } from "../primitives/number";
import { oneOf } from "../primitives/one-of";
import { string } from "../primitives/string";
import { accepts, codesOf, isFree, isPending, issuesOf, valueOf } from "../test-utils";
import { record } from "./record";

describe("record", () => {
  const scores = record(string({ min: 1 }), number({ int: true }));

  it("should throw for a key validator that produces anything but text, a mistake in the schema", () => {
    const numbered = record(validator(() => pass(1)) as unknown as Validator<string>, number());
    const symbolic = record(validator(() => pass(Symbol("a"))) as unknown as Validator<string>, number());
    expect(() => numbered({ a: 1 })).toThrow(
      new TypeError("A record's key validator must produce text, received number"),
    );
    expect(() => symbolic({ a: 1 })).toThrow(TypeError);
  });

  it("should validate every key and value and return a new object", () => {
    const input = { ada: 3, alan: 5 };
    const output = valueOf(scores(input));
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
  });

  it("should treat min and max as inclusive and length as exact, counting keys", () => {
    expect(accepts(record(string(), number(), { min: 2 }), { a: 1 }, { a: 1, b: 2 })).toEqual([false, true]);
    expect(accepts(record(string(), number(), { max: 1 }), { a: 1 }, { a: 1, b: 2 })).toEqual([true, false]);
    expect(accepts(record(string(), number(), { length: 1 }), {}, { a: 1 })).toEqual([false, true]);
    expect(issuesOf(record(string(), number(), { max: 1 })({ a: 1, b: 2 }))).toEqual([
      { code: "too_big", path: [], params: { maximum: 1, type: "record" } },
    ]);
  });

  it("should report a wrong size at once, without validating any entry", () => {
    let calls = 0;
    const counted = record(
      string(),
      validator((input) => {
        calls += 1;
        return number()(input);
      }),
      { max: 1 },
    );
    expect(codesOf(counted({ a: "x", b: "y" }))).toEqual(["too_big"]);
    expect(calls).toBe(0);
  });

  it("should reject size options no key count can satisfy when the validator is created", () => {
    for (const options of [{ min: -1 }, { max: 1.5 }, { min: 2, max: 1 }, { length: 3, max: 2 }]) {
      expect(() => record(string(), number(), options)).toThrow(RangeError);
    }
  });

  it("should accept an empty object", () => {
    expect(scores({}).ok).toBe(true);
  });

  it("should reject non-objects, arrays and class instances", () => {
    expect(accepts(scores, null, [], "x", new Map(), new (class Widget {})())).toEqual(Array(5).fill(false));
    expect(issuesOf(scores([]))[0]?.params).toEqual({ expected: "object", received: "array" });
  });

  it("should report a bad value at its key", () => {
    expect(issuesOf(scores({ ada: 3, alan: "x" })).map((issue) => [issue.path, issue.code])).toEqual([
      [["alan"], "invalid_type"],
    ]);
  });

  it("should report a bad key as invalid_key at that key, holding the key's issues, and still check its value", () => {
    const shortKeys = record(string({ max: 2 }), number());
    expect(issuesOf(shortKeys({ abc: "x" }))).toEqual([
      {
        code: "invalid_key",
        path: ["abc"],
        params: { issues: [{ code: "too_big", path: [], params: { maximum: 2, type: "string" } }] },
      },
      { code: "invalid_type", path: ["abc"], params: { expected: "number", received: "string" } },
    ]);
  });

  it("should let keys be restricted to a fixed set, and make the type partial", () => {
    const perDay = record(oneOf(["mon", "tue"]), number());
    expect(valueOf(perDay({ mon: 1 }))).toEqual({ mon: 1 });
    expect(perDay({ wed: 1 }).ok).toBe(false);
    const output: Partial<Record<"mon" | "tue", number>> = valueOf(perDay({ mon: 1 }));
    expect(output.tue).toBeUndefined();
  });

  it("should refuse a __proto__ key, which a copy by assignment would read as a prototype", () => {
    const parsed = JSON.parse('{"__proto__": 1, "a": 2}') as unknown;
    expect(issuesOf(scores(parsed))).toEqual([
      {
        code: "invalid_key",
        path: ["__proto__"],
        params: { issues: [{ code: "invalid_value", path: [], params: { reserved: true } }] },
      },
    ]);
  });

  it("should report a __proto__ key beside the issue of its value", () => {
    const parsed = JSON.parse('{"__proto__": "1", "a": 2}') as unknown;
    expect(codesOf(scores(parsed))).toEqual(["invalid_type", "invalid_key"]);
  });

  it("should refuse a key its validator turns into __proto__, at the key the input has", () => {
    const lowered = record(string({ case: "lower" }), number());
    expect(issuesOf(lowered({ __PROTO__: 1 })).map((issue) => [issue.code, issue.path])).toEqual([
      ["invalid_key", ["__PROTO__"]],
    ]);
  });

  it("should not call a second key that becomes __proto__ a repeat of one it refused", () => {
    const lowered = record(string({ case: "lower" }), number());
    const parsed = JSON.parse('{"__proto__": 1, "__PROTO__": 2}') as unknown;
    expect(issuesOf(lowered(parsed)).map((issue) => [issue.code, issue.path, issue.params])).toEqual([
      ["invalid_key", ["__proto__"], { issues: [{ code: "invalid_value", path: [], params: { reserved: true } }] }],
      ["invalid_key", ["__PROTO__"], { issues: [{ code: "invalid_value", path: [], params: { reserved: true } }] }],
    ]);
  });

  it("should not call a second key that becomes __proto__ a repeat of one it refused, when a value waits", async () => {
    const lowered = record(string({ case: "lower" }), isFree);
    const parsed = JSON.parse('{"__proto__": "a", "__PROTO__": "b"}') as unknown;
    expect(codesOf(await lowered(parsed))).toEqual(["invalid_key", "invalid_key"]);
  });

  it("should reject an object with a custom prototype, so inherited values are never read", () => {
    const inherited = Object.create({ a: 1 }) as Record<string, unknown>;
    expect(codesOf(scores(inherited))).toEqual(["invalid_type"]);
  });

  it("should never put the input in an issue", () => {
    expect(JSON.stringify(issuesOf(scores({ ada: "hunter2" })))).not.toContain("hunter2");
  });

  it("should be asynchronous when the key or value validator is", async () => {
    const taken = record(isFree, number());
    const result = taken({ ok: 1, taken: 2 });
    expect(isPending(result)).toBe(true);
    expect(codesOf(await result)).toEqual(["invalid_key"]);
    expect(isPending(scores({ a: 1 }))).toBe(false);
  });

  it("should read the input before a key's validator can change it, or while one waits", async () => {
    const input: Record<string, unknown> = { a: 1, b: 2 };
    const changing: Validator<string> = validator((key) => {
      input["b"] = "changed";
      return pass(key as string);
    });
    expect(valueOf(record(changing, number())(input))).toEqual({ a: 1, b: 2 });
    const later: Record<string, unknown> = { ok: 1 };
    const pending = record(isFree, number())(later);
    later["ok"] = "changed";
    expect(valueOf(await pending)).toEqual({ ok: 1 });
  });

  it("should report a key that the key validator makes equal to an earlier one, instead of dropping a value", () => {
    const lowered = record(string({ case: "lower" }), number());
    const result = lowered({ A: 1, a: 2 });
    expect(issuesOf(result)).toEqual([
      {
        code: "invalid_key",
        path: ["a"],
        params: { issues: [{ code: "invalid_value", path: [], params: { unique: true } }] },
      },
    ]);
    expect(valueOf(lowered({ A: 1, b: 2 }))).toEqual({ a: 1, b: 2 });
  });
});

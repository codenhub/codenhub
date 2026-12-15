import { describe, expect, expectTypeOf, it } from "vitest";

import { check } from "../builders/check";
import { validator } from "../builders/validator";
import { coerceBigint } from "../coercion/coerce-bigint";
import { coerceNumber } from "../coercion/coerce-number";
import { describe as describeValidator } from "../core/describe";
import { fail, pass } from "../core/result";
import type { Validator } from "../core/types";
import { datetime } from "../formats/datetime";
import { email } from "../formats/email";
import { searchParams } from "../formats/search-params";
import { standard } from "../interop/standard";
import { bigint } from "../primitives/bigint";
import { date } from "../primitives/date";
import { literal } from "../primitives/literal";
import { number } from "../primitives/number";
import { string } from "../primitives/string";
import { unknown } from "../primitives/unknown";
import { codesOf, isPending, issuesOf, valueOf } from "../test-utils";
import { array } from "./array";
import { codec } from "./codec";
import { encode } from "./encode";
import { fallback } from "./fallback";
import { intersection } from "./intersection";
import { json } from "./json";
import { lazy } from "./lazy";
import { looseObject } from "./loose-object";
import { map } from "./map";
import { meta } from "./meta";
import { nullable } from "./nullable";
import { nullish } from "./nullish";
import { object } from "./object";
import { objectLike } from "./object-like";
import { objectWithRest } from "./object-with-rest";
import { optional } from "./optional";
import { pick } from "./pick";
import { pipe } from "./pipe";
import { readonly } from "./readonly";
import { record } from "./record";
import { set } from "./set";
import { strictObject } from "./strict-object";
import { tagged } from "./tagged";
import { transform } from "./transform";
import { tuple } from "./tuple";
import { union } from "./union";

const isoDate = codec(datetime(), date(), {
  decode: (text) => new Date(text),
  encode: (value) => value.toISOString(),
});
const decimal = codec(string(), bigint(), {
  decode: (text) => BigInt(text),
  encode: (value) => value.toString(),
});
const moment = new Date("2026-10-07T12:00:00.000Z");

describe("codec", () => {
  it("should validate with the input, decode, and validate what it decoded with the output", () => {
    expect(valueOf(isoDate("2026-10-07T12:00:00.000Z"))).toEqual(moment);
    expect(codesOf(isoDate("yesterday"))).toEqual(["invalid_format"]);
    const positive = codec(string(), number({ min: 1 }), { decode: Number, encode: String });
    expect(issuesOf(positive("0"))).toEqual([
      { code: "too_small", path: [], params: { minimum: 1, type: "number", inclusive: true } },
    ]);
  });

  it("should report what fails inside an object at its full path", () => {
    expect(issuesOf(object({ when: isoDate })({ when: 1 }))[0]?.path).toEqual(["when"]);
    expect(issuesOf(array(decimal)(["1", 2]))[0]?.path).toEqual([1]);
  });

  it("should describe its input, its output and both functions", () => {
    expect(describeValidator(isoDate)).toMatchObject({ kind: "codec" });
    const record = describeValidator(isoDate) as Record<string, unknown>;
    expect(Object.keys(record).toSorted()).toEqual(["decode", "encode", "input", "kind", "output"]);
  });

  it("should refuse a decode or an encode that returns a promise, when it is called", () => {
    const waiting = codec(string(), unknown(), { decode: async (text) => text, encode: (value) => String(value) });
    expect(() => waiting("a")).toThrow(
      new TypeError("codec() needs a synchronous decode. Put a rule that waits in a check."),
    );
    const writing = codec(unknown(), string(), { decode: (value) => String(value), encode: async (text) => text });
    expect(() => encode(writing, "a")).toThrow(
      new TypeError("codec() needs a synchronous encode. Put a rule that waits in a check."),
    );
  });

  it("should refuse what is not a function", () => {
    expect(() => codec(string(), date(), { decode: undefined, encode: String } as never)).toThrow(TypeError);
    expect(() => codec(string(), date(), undefined as never)).toThrow(TypeError);
    expect(() => codec(undefined as never, date(), { decode: String, encode: String } as never)).toThrow(TypeError);
  });
});

describe("encode", () => {
  it("should write a value back through a codec, and check it is one the validator could produce", () => {
    expect(valueOf(encode(isoDate, moment))).toBe("2026-10-07T12:00:00.000Z");
    expect(codesOf(encode(isoDate, new Date(Number.NaN)))).toEqual(["invalid_type"]);
  });

  it("should write back the keys an object gives its validator of unknown keys through that validator", () => {
    const schedule = objectWithRest({ name: string() }, isoDate);
    expect(valueOf(encode(schedule, { name: "launch", start: moment }))).toEqual({
      name: "launch",
      start: "2026-10-07T12:00:00.000Z",
    });
    expect(issuesOf(encode(schedule, { name: "launch", start: 1 } as never)).map((issue) => issue.path)).toEqual([
      ["start"],
    ]);
  });

  it("should write back a codec inside the output of another, before the outer encode runs", () => {
    const outer = codec(string(), object({ at: isoDate }), {
      decode: (text) => JSON.parse(text) as { at: string },
      encode: (value) => JSON.stringify(value),
    });
    expect(valueOf(encode(outer, { at: moment }))).toBe('{"at":"2026-10-07T12:00:00.000Z"}');
    expect(issuesOf(encode(outer, { at: new Date(Number.NaN) })).map((issue) => issue.path)).toEqual([["at"]]);
  });

  it("should write back a codec whose output is written by hand, checking the value with it", () => {
    const byHand = validator((input) =>
      typeof input === "number" ? pass(input) : fail({ code: "invalid_type", params: { expected: "number" } }),
    );
    const counted = codec(string(), byHand, { decode: Number, encode: String });
    expect(valueOf(encode(counted, 5))).toBe("5");
    expect(codesOf(encode(counted, "5" as never))).toEqual(["invalid_type"]);
  });

  it("should give encode the value given, not what an output written by hand produces from it", () => {
    // Run forward, this output would double the value, which then decodes to twice what was given.
    const doubling = validator((input) =>
      typeof input === "number" ? pass(input * 2) : fail({ code: "invalid_type", params: { expected: "number" } }),
    );
    const counted = codec(string(), doubling, { decode: Number, encode: String });
    expect(valueOf(encode(counted, 21))).toBe("21");
  });

  it("should throw naming a transform that is the output of a codec, rather than run it forward", () => {
    const doubled = codec(
      string(),
      transform(number(), (value) => value * 2),
      { decode: Number, encode: String },
    );
    expect(valueOf(doubled("21"))).toBe(42);
    expect(() => encode(doubled, 42)).toThrow(
      new TypeError("encode cannot write back a transform at the root. Use a codec there"),
    );
  });

  it("should throw naming a transform inside the output of a codec, at its place", () => {
    const labelled = codec(string(), object({ at: isoDate, label: transform(string(), (text) => text.trim()) }), {
      decode: (text) => JSON.parse(text) as { at: string; label: string },
      encode: (value) => JSON.stringify(value),
    });
    expect(() => encode(labelled, { at: moment, label: "hi" })).toThrow(
      new TypeError("encode cannot write back a transform at label. Use a codec there"),
    );
  });

  it("should give encode the value as its output writes it back, not as the output decodes it", () => {
    // `decimal` writes 5n back as "5" before `encode` runs, so `encode` receives the text.
    const doubled = codec(number(), decimal, {
      decode: (value) => String(value),
      encode: (value) => {
        expectTypeOf(value).toEqualTypeOf<string>();
        return Number(value);
      },
    });
    expect(valueOf(encode(doubled, 5n))).toBe(5);
  });

  it("should write back every composer around a codec", () => {
    const event = object({
      at: isoDate,
      amounts: array(decimal),
      pair: tuple([decimal], { rest: isoDate }),
      ids: set(decimal),
      totals: record(string(), decimal),
      byDay: map(isoDate, decimal),
      note: optional(string()),
      parent: nullable(decimal),
      either: union([decimal, string()]),
      frozen: readonly(array(decimal)),
      safe: fallback(decimal, 0n),
      wrapped: meta(decimal, { title: "Amount" }),
    });
    expect(
      valueOf(
        encode(event, {
          at: moment,
          amounts: [1n, 2n],
          pair: [3n, moment],
          ids: new Set([4n]),
          totals: { a: 5n },
          byDay: new Map([[moment, 6n]]),
          parent: null,
          either: 7n,
          frozen: [8n],
          safe: 9n,
          wrapped: 10n,
        }),
      ),
    ).toEqual({
      at: "2026-10-07T12:00:00.000Z",
      amounts: ["1", "2"],
      pair: ["3", "2026-10-07T12:00:00.000Z"],
      ids: new Set(["4"]),
      totals: { a: "5" },
      byDay: new Map([["2026-10-07T12:00:00.000Z", "6"]]),
      parent: null,
      either: "7",
      frozen: ["8"],
      safe: "9",
      wrapped: "10",
    });
  });

  it("should write back the composers met only through a wrapper, a reshaper or another object factory", () => {
    const strict = strictObject({ at: isoDate });
    const full = object({ at: isoDate, amount: decimal });
    const picked = pick(full, ["at"]);
    const event = object({
      both: intersection(object({ at: isoDate }), object({ amount: decimal })),
      like: objectLike({ at: isoDate }),
      maybe: nullish(decimal),
      strict,
      loose: looseObject({ at: isoDate }),
      picked,
      standard: standard(array(decimal)),
      described: meta(tuple([decimal]), { title: "Pair" }),
    });
    const written = encode(event, {
      both: { at: moment, amount: 1n },
      like: { at: moment },
      maybe: undefined,
      strict: { at: moment },
      // A loose object keeps a key its shape does not list, which its type does not name.
      loose: { at: moment, extra: true } as { at: Date },
      picked: { at: moment },
      standard: [2n],
      described: [3n],
    });
    expect(valueOf(written)).toEqual({
      both: { at: "2026-10-07T12:00:00.000Z", amount: "1" },
      like: { at: "2026-10-07T12:00:00.000Z" },
      maybe: undefined,
      strict: { at: "2026-10-07T12:00:00.000Z" },
      loose: { at: "2026-10-07T12:00:00.000Z", extra: true },
      picked: { at: "2026-10-07T12:00:00.000Z" },
      standard: ["2"],
      described: ["3"],
    });
    expect(codesOf(encode(strict, { at: moment, extra: 1 } as never))).toEqual(["unrecognized_key"]);
  });

  it("should give back what validating gives for a part that produces what it accepts", () => {
    expect(
      valueOf(encode(object({ email: email(), count: coerceNumber() }), { email: "Ada@EXAMPLE.com", count: 2 })),
    ).toEqual({
      email: "Ada@example.com",
      count: 2,
    });
    expect(codesOf(encode(number({ min: 1 }), 0))).toEqual(["too_small"]);
  });

  it("should write the steps of a pipe back in reverse", () => {
    const stamp = pipe(string({ max: 40 }), isoDate);
    expect(valueOf(encode(stamp, moment))).toBe("2026-10-07T12:00:00.000Z");
  });

  it("should write the text json and searchParams read", () => {
    expect(valueOf(encode(json(object({ at: isoDate })), { at: moment }))).toBe('{"at":"2026-10-07T12:00:00.000Z"}');
    expect(valueOf(encode(json(), { a: 1 }))).toBe('{"a":1}');
    const query = searchParams(object({ page: coerceNumber(), tag: optional(string()) }));
    expect(valueOf(encode(query, { page: 2 }))).toBe("page=2");
    const tags = searchParams(object({ tag: array(string()) }), { repeated: true });
    expect(valueOf(encode(tags, { tag: ["a b", "c"] }))).toBe("tag=a+b&tag=c");
  });

  it("should read the text it wrote back, and fail for text json or searchParams would refuse", () => {
    expect(codesOf(encode(json(), undefined))).toEqual(["invalid_type"]);
    // JSON holds less than JavaScript: what JSON.stringify writes is what is written.
    expect(valueOf(encode(json(), Number.NaN))).toBe("null");
    const once = searchParams(object({ tag: union([string(), array(string())]) }));
    expect(codesOf(encode(once, { tag: ["a", "b"] }))).toEqual(["invalid_key"]);
  });

  it("should write a default the inner part refuses back as undefined, and fail for such a fallback", () => {
    expect(valueOf(encode(optional(string({ min: 3 }), "x"), "x"))).toBeUndefined();
    expect(valueOf(encode(optional(string(), ""), ""))).toBe("");
    const named = object({ name: optional(string({ min: 3 }), "x") });
    expect(valueOf(named(valueOf(encode(named, { name: "x" }))))).toEqual({ name: "x" });
    expect(
      codesOf(
        encode(
          optional(string({ min: 3 }), () => "x"),
          "x",
        ),
      ),
    ).toEqual(["too_small"]);
    expect(codesOf(encode(fallback(number({ min: 1 }), 0), 0))).toEqual(["too_small"]);
  });

  it("should word the issues of a composer's checks with its message, as validating does", () => {
    const refused = object(
      { a: string() },
      { message: "Not this" },
      check(() => false),
    );
    expect(issuesOf(encode(refused, { a: "x" }))).toEqual(issuesOf(refused({ a: "x" })));
    expect(issuesOf(encode(refused, { a: "x" }))[0]?.message).toBe("Not this");
  });

  it("should write back a tagged union and a recursive schema", () => {
    const shape = tagged("type", { dated: object({ at: isoDate }), plain: object({}) });
    expect(valueOf(encode(shape, { type: "dated", at: moment }))).toEqual({
      type: "dated",
      at: "2026-10-07T12:00:00.000Z",
    });
    type Tree = { at: Date; children: Tree[] };
    const tree: Validator<Tree> = lazy(() => object({ at: isoDate, children: array(tree) }));
    expect(valueOf(encode(tree, { at: moment, children: [{ at: moment, children: [] }] }))).toEqual({
      at: "2026-10-07T12:00:00.000Z",
      children: [{ at: "2026-10-07T12:00:00.000Z", children: [] }],
    });
  });

  it("should run the checks of a part on the value once its structure passes", () => {
    const range = object(
      { from: isoDate, to: isoDate },
      check((value) => value.from <= value.to, "From must come first"),
    );
    expect(issuesOf(encode(range, { from: moment, to: new Date(0) }))[0]?.message).toBe("From must come first");
    expect(codesOf(encode(range, { from: moment, to: "now" } as never))).toEqual(["invalid_type"]);
  });

  it("should report what fails at its path, and refuse what the validator could not produce", () => {
    expect(issuesOf(encode(object({ at: isoDate }), { at: "now" } as never))[0]?.path).toEqual(["at"]);
    expect(codesOf(encode(literal("a"), "b" as never))).toEqual(["invalid_value"]);
  });

  it("should wait for an asynchronous part, and stay synchronous otherwise", async () => {
    expect(isPending(encode(object({ at: isoDate }), { at: moment }))).toBe(false);
    const free = string(check(async (handle: string) => handle !== "taken", { code: "taken" }));
    const result = encode(object({ handle: free }), { handle: "taken" });
    expect(isPending(result)).toBe(true);
    expect(codesOf(await result)).toEqual(["taken"]);
  });

  it("should throw for a part that cannot be written back, naming its place", () => {
    const byHand = validator((input) => pass(String(input)));
    expect(() => encode(object({ size: transform(string(), (text) => text.length) }), { size: 1 })).toThrow(
      new TypeError("encode cannot write back a transform at size. Use a codec there"),
    );
    expect(() => encode(array(byHand), ["a"])).toThrow(
      new TypeError("encode cannot write back a validator written by hand at []. Use a codec there"),
    );
    expect(() => encode(undefined as never, 1)).toThrow(TypeError);
  });

  it("should throw for a bigint that json cannot write, naming its place", () => {
    expect(() => encode(json(object({ id: coerceBigint() })), { id: 12n })).toThrow(
      new TypeError("encode cannot write back a bigint as JSON at id. Use a codec there"),
    );
    const body = object({ body: json(object({ ids: array(coerceBigint()) })) });
    expect(() => encode(body, { body: { ids: [1n, 2n] } })).toThrow(
      new TypeError("encode cannot write back a bigint as JSON at body.ids[0]. Use a codec there"),
    );
    expect(() => encode(json(coerceBigint()), 1n)).toThrow(
      new TypeError("encode cannot write back a bigint as JSON at the root. Use a codec there"),
    );
  });
});

import { describe, expect, it } from "vitest";

import { annotatePure } from "./annotate-pure.ts";

describe("annotatePure", () => {
  it("wraps unannotated pure built-in top-level initializers so unused exports tree-shake", () => {
    const source = [
      'export const TOKENS = Object.freeze({ primary: "blue", secondary: "green" });',
      'const WORDS = new Set("alpha beta gamma".split(" "));',
      'const GETTER = Object.getOwnPropertyDescriptor(RegExp.prototype, "source")?.get;',
      "export const used = () => 42;",
    ].join("\n");

    const result = annotatePure(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["TOKENS", "WORDS", "GETTER"]);
    expect(result!.records).toBe(3);
    expect(result!.code).toContain("/* @__PURE__ */ (() => (Object.freeze(");
    expect(result!.code).toContain('/* @__PURE__ */ (() => (new Set("alpha beta gamma".split(" "))))()');
    expect(result!.code).toContain("/* @__PURE__ */ (() => (Object.getOwnPropertyDescriptor(");
    expect(result!.code).toContain("export const used = () => 42;");
  });

  it("annotates pure array transforms over earlier pure module constants", () => {
    const source = [
      'export const ALGS = Object.freeze(["HS256", "ES256"]);',
      'export const ASYM = Object.freeze(ALGS.filter((alg) => alg !== "HS256"));',
    ].join("\n");

    const result = annotatePure(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["ALGS", "ASYM"]);
  });

  it("annotates calls to local pure helper functions", () => {
    const source = [
      "function makeRule(name, prefix) {",
      "  return Object.freeze({ name, prefix: prefix + name });",
      "}",
      'export const RULE_A = makeRule("a", "p:");',
      'export const RULE_B = makeRule("b", "p:");',
    ].join("\n");

    const result = annotatePure(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["RULE_A", "RULE_B"]);
  });

  it("skips initializers that already carry a pure annotation or contain no call", () => {
    const source = [
      "export const ALREADY = /* @__PURE__ */ Object.freeze({ a: 1 });",
      'export const HASH_PURE = /* #__PURE__ */ new Set(["a"]);',
      "export const LITERAL = { a: 1, b: [2, 3] };",
      "export const FN = (x) => x + 1;",
    ].join("\n");

    expect(annotatePure(source)).toBeUndefined();
  });

  it("refuses imported calls, unknown globals, mutable bindings, and shadowed globals", () => {
    const source = [
      'import { buildRegistry } from "./reg.js";',
      "export const REG = buildRegistry({ a: 1 });",
      "let counter = 0;",
      "function bump(x) { counter += 1; return Object.freeze({ x }); }",
      "export const IMPURE = bump(1);",
      "const Object = { freeze: (x) => x };",
      "export const SHADOWED = Object.freeze({ a: 1 });",
    ].join("\n");

    expect(annotatePure(source)).toBeUndefined();
  });

  it("refuses streaming TextDecoder and unknown new expressions", () => {
    const source = [
      "class Widget { constructor() { globalThis.x = 1; } }",
      "export const W = new Widget();",
      'export const STREAM = new TextDecoder("utf-8", { stream: true });',
    ].join("\n");

    expect(annotatePure(source)).toBeUndefined();
  });

  it("refuses invalid RegExp, URL, and TextDecoder encodings that throw at load", () => {
    const source = [
      'export const BAD_RE = new RegExp("[");',
      'export const BAD_URL = new URL("not-a-url");',
      'export const BAD_DEC = new TextDecoder("not-a-real-encoding-xyz");',
    ].join("\n");

    expect(annotatePure(source)).toBeUndefined();
  });

  it("refuses in-place Object.freeze/seal/preventExtensions on existing bindings and impure param defaults", () => {
    const source = [
      'import { register } from "./registry.js";',
      "export const CONFIG = { debug: false };",
      "const _FROZEN = Object.freeze(CONFIG);",
      "const _SEALED = Object.seal(CONFIG);",
      "function lock(x) { return Object.freeze(x); }",
      "const _LOCKED = lock(CONFIG);",
      "function makeRule(name, _ = register(name)) { return Object.freeze({ name }); }",
      'export const RULE = makeRule("a");',
      "function makeItem(opts) { const { id = register(opts) } = opts; return Object.freeze({ id }); }",
      "export const ITEM = makeItem({});",
    ].join("\n");

    expect(annotatePure(source)).toBeUndefined();
  });

  it("annotates Symbol, Math, TypedArrays, minified booleans, and constant-string/String.raw RegExp", () => {
    const source = [
      'const PART = "[a-z]+";',
      'export const SYM = Symbol("tag");',
      'export const FOR_SYM = Symbol.for("shared.tag");',
      "export const LIMIT = Math.floor(512 / 3);",
      "export const BYTES = new Uint8Array([1, 2, 3]);",
      "export const DEC = new TextDecoder('utf-8', { fatal: !0, ignoreBOM: !1 });",
      'export const RE_TPL = new RegExp(`^${PART}$`, "u");',
      'export const RE_RAW = new RegExp(String.raw`\\{${PART}\\}`, "gu");',
      "export const RAND = Math.random();",
      "export const HUGE = new Uint8Array(999999999);",
    ].join("\n");

    const result = annotatePure(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["SYM", "FOR_SYM", "LIMIT", "BYTES", "DEC", "RE_TPL", "RE_RAW"]);
  });

  it("uses imported pure bindings and functions when provided", () => {
    const source = [
      'import { ALGS, makeMap } from "./shared.js";',
      'export const FILTERED = Object.freeze(ALGS.filter((x) => x !== "none"));',
      "export const TABLE = makeMap({ a: 1 });",
    ].join("\n");

    expect(annotatePure(source)).toBeUndefined();
    const result = annotatePure(source, undefined, {
      bindings: new Set(["ALGS"]),
      functions: new Set(["makeMap"]),
    });
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["FILTERED", "TABLE"]);
  });
});

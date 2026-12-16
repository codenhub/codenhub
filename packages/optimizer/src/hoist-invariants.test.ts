import { describe, expect, it } from "vitest";

import { hoistInvariants } from "./hoist-invariants.ts";

describe("hoistInvariants", () => {
  it("hoists and deduplicates non-streaming TextDecoder.decode calls out of functions", () => {
    const source = [
      'import { helper } from "./helper.js";',
      "export function decodeA(bytes) {",
      '  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);',
      "}",
      "export function decodeB(bytes) {",
      '  return helper(new TextDecoder("utf-8", { fatal: true }).decode(bytes));',
      "}",
    ].join("\n");

    const result = hoistInvariants(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["TextDecoder"]);
    expect(result!.records).toBe(2);
    // Single deduplicated hoisted binding inserted after imports.
    expect(result!.code.match(/__hoisted0/gu)?.length).toBe(3);
    expect(result!.code.indexOf('import { helper } from "./helper.js";')).toBeLessThan(
      result!.code.indexOf("const __hoisted0 = /* @__PURE__ */"),
    );
  });

  it("hoists TextEncoder, stateless RegExp, and read-only base URL arguments", () => {
    const source = [
      "export function run(input) {",
      "  const bytes = new TextEncoder().encode(input);",
      '  const ok = new RegExp("^[a-z]+$", "i").test(input);',
      '  const resolved = new URL(input, new URL("https://example.test"));',
      "  return { bytes, ok, resolved };",
      "}",
    ].join("\n");

    const result = hoistInvariants(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["TextEncoder", "RegExp", "URL"]);
    expect(result!.records).toBe(3);
  });

  it("refuses streaming TextDecoder, stateful g/y RegExp, standalone URL, and top-level allocations", () => {
    const source = [
      'const TOP = new TextDecoder("utf-8").decode(new Uint8Array());',
      "export function unsafe(input, bytes) {",
      '  const stream = new TextDecoder("utf-8").decode(bytes, { stream: true });',
      '  const escaped = new TextDecoder("utf-8");',
      '  const globalRe = new RegExp("a", "g");',
      '  const stickyRe = new RegExp("a", "y");',
      '  const mutableUrl = new URL("https://example.test");',
      '  const badRe = new RegExp("[");',
      "  return { TOP, stream, escaped, globalRe, stickyRe, mutableUrl, badRe };",
      "}",
    ].join("\n");

    expect(hoistInvariants(source)).toBeUndefined();
  });

  it("refuses hoisting when the constructor name is shadowed in an outer or local scope", () => {
    const source = [
      "export function withShadow(TextDecoder, bytes) {",
      '  return new TextDecoder("utf-8").decode(bytes);',
      "}",
      "export function withVarShadow(bytes) {",
      '  const out = new TextDecoder("utf-8").decode(bytes);',
      "  if (false) { var TextDecoder = null; }",
      "  return out;",
      "}",
      "const TextEncoder = class { encode(x) { return x; } };",
      "export function withTopShadow(input) {",
      "  return new TextEncoder().encode(input);",
      "}",
    ].join("\n");

    expect(hoistInvariants(source)).toBeUndefined();
  });

  it("resolves top-level const string literals when hoisting base URLs and TextDecoder encodings", () => {
    const source = [
      'const ORIGIN = "https://example.test";',
      'const UTF8 = "utf-8";',
      "export function parse(path, bytes) {",
      "  const u = new URL(path, new URL(ORIGIN));",
      "  const s = new TextDecoder(UTF8, { fatal: true }).decode(bytes);",
      "  return [u.href, s];",
      "}",
    ].join("\n");

    const result = hoistInvariants(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["URL", "TextDecoder"]);
    expect(result!.code).toContain('new URL("https://example.test")');
    expect(result!.code).toContain('new TextDecoder("utf-8", { fatal: true })');
  });

  it("refuses escaping RegExp/TextEncoder instances and spread decode arguments", () => {
    const source = [
      'export function createMatcher() { return new RegExp("^[a-z]+$", "i"); }',
      "export function createEncoder() { return new TextEncoder(); }",
      'export function decodeSpread(...args) { return new TextDecoder("utf-8").decode(...args); }',
    ].join("\n");

    expect(hoistInvariants(source)).toBeUndefined();
  });

  it("handles trailing import declarations without corrupting hoisted code", () => {
    const source = [
      'export function decode(bytes) { return new TextDecoder("utf-8").decode(bytes); }',
      'import { helper } from "./helper.js";',
      "export const use = () => helper();",
    ].join("\n");

    const result = hoistInvariants(source);
    expect(result).toBeDefined();
    expect(result!.code).toContain("return __hoisted0.decode(bytes);");
    expect(result!.code.match(/export function decode/gu)).toHaveLength(1);
  });

  it("hoists RegExp passed to String methods, read-only literal Set/Map, and Intl formatters", () => {
    const source = [
      "export function check(text, code, key, a, b) {",
      '  const cleaned = text.replace(new RegExp("^[0-9]+", "i"), "");',
      '  const retryable = new Set(["EACCES", "EBUSY", "EPERM"]).has(code);',
      '  const mapped = new Map([["a", 1], ["b", 2]]).get(key);',
      '  const cmp = new Intl.Collator("en", { numeric: true }).compare(a, b);',
      "  return { cleaned, retryable, mapped, cmp };",
      "}",
    ].join("\n");

    const result = hoistInvariants(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["RegExp", "Set", "Map", "Intl.Collator"]);
    expect(result!.records).toBe(4);
    expect(result!.code).toContain('const __hoisted0 = /* @__PURE__ */ new RegExp("^[0-9]+", "i");');
    expect(result!.code).toContain('const __hoisted1 = /* @__PURE__ */ new Set(["EACCES","EBUSY","EPERM"]);');
    expect(result!.code).toContain('const __hoisted2 = /* @__PURE__ */ new Map([["a",1],["b",2]]);');
    expect(result!.code).toContain('const __hoisted3 = /* @__PURE__ */ new Intl.Collator("en", {"numeric":true});');
  });

  it("hoists non-escaping local const bindings of read-only Set, RegExp, and TextDecoder, while refusing mutated or escaped ones", () => {
    const source = [
      "export function run(code, text, bytes) {",
      '  const retryable = new Set(["EACCES", "EBUSY"]);',
      '  const re = new RegExp("^[a-z]+$");',
      '  const dec = new TextDecoder("utf-8", { fatal: !0 });',
      '  const mutated = new Set(["a"]);',
      '  mutated.add("b");',
      '  const escaped = new Set(["x"]);',
      "  return { ok: retryable.has(code) && re.test(text), text: dec.decode(bytes), mutated, escaped };",
      "}",
    ].join("\n");

    const result = hoistInvariants(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["Set", "RegExp", "TextDecoder"]);
    expect(result!.records).toBe(3);
    expect(result!.code).toContain("const mutated = new Set");
    expect(result!.code).toContain("const escaped = new Set");
  });
});

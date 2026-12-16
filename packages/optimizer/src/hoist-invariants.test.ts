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
});

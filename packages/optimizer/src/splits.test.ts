import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyze, search } from "./analysis.ts";
import { planVariants } from "./splits.ts";

const directories: string[] = [];

async function makeTempPackage(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "optimizer-splits-"));
  directories.push(root);
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "fixture", type: "module", sideEffects: false }));
  await Promise.all(Object.entries(files).map(([name, content]) => writeFile(join(root, name), content)));
  return root;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("declaration-graph splitting", () => {
  it("isolates a pure exported function from an impure sibling initializer in a bundled file", async () => {
    const root = await makeTempPackage({
      "index.js": [
        "function defineCase(name, body) { return { name, body }; }",
        'const CASES = [defineCase("a", "long payload for conformance suite ".repeat(10))];',
        "export function storeConformanceCases() { return CASES; }",
        "export function createMemoryStore() { return new Map(); }",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const before = current.consumers.find((c) => c.size.names[0] === "createMemoryStore")!;
    expect(before.code).toContain("long payload");

    const candidates = await search(entry, current);
    const split = candidates.find((c) => c.kind === "split");
    expect(split).toBeDefined();
    expect(split!.declarations).toContain("createMemoryStore");
    const after = split!.consumers.find((c) => c.size.names[0] === "createMemoryStore")!;
    expect(after.code).not.toContain("long payload");
    expect(after.size.minified).toBeLessThan(before.size.minified);
  });

  it("isolates an exported helper sharing a WeakSet while keeping a prototype-mutated class pinned", async () => {
    const root = await makeTempPackage({
      "types-only.js": "export {};\n",
      "index.js": [
        'import "./types-only.js";',
        "const INSTANCES = new WeakSet();",
        "export function isAppError(value) { return typeof value === 'object' && value !== null && INSTANCES.has(value); }",
        "class AppErrorImpl extends Error {",
        "  constructor(msg) { super(msg); this.payload = 'extra error implementation bytes '.repeat(8); INSTANCES.add(this); }",
        "}",
        "Object.defineProperty(AppErrorImpl.prototype, 'name', { value: 'AppError' });",
        "Object.freeze(AppErrorImpl.prototype);",
        "export function createAppError(msg) { return new AppErrorImpl(msg); }",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const before = current.consumers.find((c) => c.size.names[0] === "isAppError")!;
    expect(before.code).toContain("extra error implementation bytes");

    const candidates = await search(entry, current);
    const split = candidates.find((c) => c.kind === "split");
    expect(split).toBeDefined();
    expect(split!.declarations).toContain("isAppError");
    const after = split!.consumers.find((c) => c.size.names[0] === "isAppError")!;
    expect(after.code).not.toContain("extra error implementation bytes");
    expect(after.size.minified).toBeLessThan(before.size.minified);
  });

  it("skips planning splits when only pure let/var declarations and classes exist", async () => {
    const root = await makeTempPackage({
      "index.js": [
        "let current;",
        "let depth = 0;",
        "var Box = class { constructor(v) { this.v = v; } };",
        "export function wrap(v) { depth += 1; current = new Box(v); return current; }",
        "export function ping() { return 1; }",
      ].join("\n"),
    });
    expect(await planVariants(join(root, "index.js"), root)).toEqual([]);
  });

  it("prunes strictly dominated same-file variants", async () => {
    const root = await makeTempPackage({
      "index.js": [
        `const USED_FROZEN = Object.freeze({ note: ${JSON.stringify("unused ".repeat(6))} });`,
        "function defineCase(name, body) { return { name, body }; }",
        'const CASES = [defineCase("a", "long payload for conformance suite ".repeat(10)), USED_FROZEN];',
        "export function storeConformanceCases() { return CASES; }",
        "export function createMemoryStore() { return new Map(); }",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const candidates = await search(entry, current);
    expect(candidates.some((c) => c.kind === "split")).toBe(true);
    expect(candidates.some((c) => c.kind === "split+pure")).toBe(false);
  });

  it("keeps mutually recursive exported functions together when splitting", async () => {
    const root = await makeTempPackage({
      "index.js": [
        "globalThis.__sideEffect = 'heavy unused side effect '.repeat(10);",
        "export function isEven(n) { return n === 0 ? true : isOdd(n - 1); }",
        "export function isOdd(n) { return n === 0 ? false : isEven(n - 1); }",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const candidates = await search(entry, current);
    const split = candidates.find((c) => c.kind === "split");
    expect(split).toBeDefined();
    const even = split!.consumers.find((c) => c.size.names[0] === "isEven")!;
    expect(even.code).not.toContain("heavy unused side effect");
  });

  it("refuses to split an export that depends on a mutable let binding", async () => {
    const root = await makeTempPackage({
      "index.js": [
        "let count = 0;",
        "count += 1;",
        "export function readCount() { return count; }",
        "export function bump() { count += 1; return count; }",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const candidates = await search(entry, current);
    expect(candidates.filter((c) => c.kind === "split")).toEqual([]);
  });

  it("discovers pure annotations that drop unused frozen tables", async () => {
    const root = await makeTempPackage({
      "index.js": [
        `export const TABLE = Object.freeze({ a: ${JSON.stringify("alpha ".repeat(12))}, b: ${JSON.stringify("beta ".repeat(12))} });`,
        "export const ping = () => 1;",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const before = current.consumers.find((c) => c.size.names[0] === "ping")!;
    expect(before.code).toContain("alpha");

    const candidates = await search(entry, current);
    const pure = candidates.find((c) => c.kind === "pure");
    expect(pure).toBeDefined();
    expect(pure!.declarations).toEqual(["TABLE"]);
    const after = pure!.consumers.find((c) => c.size.names[0] === "ping")!;
    expect(after.code).not.toContain("alpha");
    expect(after.size.minified).toBeLessThan(before.size.minified);
  });

  it("discovers hoist candidates for stateless allocations inside functions even without byte savings", async () => {
    const root = await makeTempPackage({
      "index.js": [
        "export function decodeUtf8(bytes) {",
        '  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);',
        "}",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const candidates = await search(entry, current);
    const hoist = candidates.find((c) => c.kind === "hoist");
    expect(hoist).toBeDefined();
    expect(hoist!.declarations).toEqual(["TextDecoder"]);
    const after = hoist!.consumers.find((c) => c.size.names[0] === "decodeUtf8")!;
    // Hoisted TextDecoder should be constructed at module scope, outside the function body.
    expect(after.code).toMatch(/new TextDecoder\([^)]+\).*function/su);
  });

  it("preserves default-export dependencies, destructured defaults, and top-level loop/call mutations", async () => {
    const root = await makeTempPackage({
      "defaults.js": "export const DEFAULT_TIMEOUT = 5000;\n",
      "index.js": [
        'import { DEFAULT_TIMEOUT } from "./defaults.js";',
        `globalThis.__sideEffect = ${JSON.stringify("heavy ".repeat(30))};`,
        "export default function helper() { return 42; }",
        "export function run() { return helper(); }",
        "export function connect({ timeout = DEFAULT_TIMEOUT } = {}) { return timeout; }",
        "const HANDLERS = new Map();",
        'for (const [k, v] of [["a", 1], ["b", 2]]) { HANDLERS.set(k, v); }',
        "export function getHandler(k) { return HANDLERS.get(k); }",
      ].join("\n"),
    });
    const entry = { root, file: join(root, "index.js"), sideEffectFree: true };
    const current = await analyze(entry);
    const candidates = await search(entry, current);
    const split = candidates.find((c) => c.kind === "split");
    expect(split).toBeDefined();
    // `connect` splits out cleanly and keeps its `DEFAULT_TIMEOUT` dependency.
    const connect = split!.consumers.find((c) => c.size.names[0] === "connect")!;
    expect(connect.code).toContain("5e3");
    // `getHandler` stays coupled to the `for` loop that populates `HANDLERS`.
    const getHandler = split!.consumers.find((c) => c.size.names[0] === "getHandler")!;
    expect(getHandler.code).toContain("new Map");
    expect(getHandler.code).toContain(".set(");
    // `run` keeps its reference to default-exported `helper`.
    const run = split!.consumers.find((c) => c.size.names[0] === "run")!;
    expect(run.code).toContain("42");
  });
});

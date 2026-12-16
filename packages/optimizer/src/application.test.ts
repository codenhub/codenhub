import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { rolldown } from "rolldown";
import { expect, it } from "vitest";

import { analyzeApplication, bundleApplication, summarize } from "./application.ts";
import { planSpecialization, specializeCalls } from "./specialize.ts";

it("counts static closures once across nested imports, cycles, shared chunks and external peers", () => {
  const chunk = (fileName: string, imports: string[], dynamicImports: string[] = []) => ({
    fileName,
    code: "é",
    imports,
    dynamicImports,
    isEntry: fileName === "main",
  });
  const sizes = summarize([
    chunk("main", ["initial", "peer"], ["one", "two"]),
    chunk("initial", ["main"]),
    chunk("one", ["initial", "common"], ["nested"]),
    chunk("two", ["common"], ["one"]),
    chunk("common", []),
    chunk("nested", []),
  ]);
  expect(sizes.initial.minified).toBe(4);
  expect(sizes.deferred.minified).toBe(8);
  expect(sizes.total.minified).toBe(12);
  expect(sizes.shared.minified).toBe(6);
  expect(sizes.chunks.filter((c) => c.shared).map((c) => c.name)).toEqual(["common", "initial", "main"]);
  expect(sizes.total.gzip).toBe(sizes.initial.gzip + sizes.deferred.gzip);
  expect(sizes.total.brotli).toBe(sizes.initial.brotli + sizes.deferred.brotli);
});

it("resolves subpaths to each snapshot and measures lazy code without executing it", async () => {
  const root = await mkdtemp(join(tmpdir(), "app-test-"));
  try {
    const project = async (name: string) => {
      const file = join(root, name + ".js");
      await writeFile(file, "export const label=" + JSON.stringify(name) + ";");
      return { name: "sample", entries: { "./data": { root, file } } };
    };
    const app = { id: "example", file: join(root, "main.mjs") };
    await writeFile(app.file, 'throw Error("never execute"); export const lazy=()=>import("./other.mjs");');
    await writeFile(join(root, "other.mjs"), 'export {label} from "sample/data";');
    const before = await project("old");
    const after = await project("longer");
    const report = await analyzeApplication(app, before, after);
    expect(report.working.chunks).toHaveLength(2);
    expect(report.delta.deferred.minified).toBe(3);
    expect(report.delta.initial.minified).toBe(0);
    expect(JSON.stringify(report)).not.toContain(root);
    expect(await analyzeApplication(app, before, after)).toEqual(report);
    await writeFile(app.file, 'export {label} from "sample/missing";');
    await expect(analyzeApplication(app, before, after)).rejects.toThrow("unknown package entry");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("specializes imported calls only, leaving options, escapes and shadowing alone", () => {
  const source = `import {string as text, number} from "@codenhub/validation";
    const __emptyString = 1;
    export const mixed=[text(),number({min:1}),text,()=>text(),(text)=>text(),{value:number()}];`;
  const candidate = specializeCalls(source)!;
  expect(candidate.calls).toEqual(["string", "number"]);
  expect(candidate.code).toContain("__emptyString_()");
  expect(candidate.code).toContain("number({min:1}),text,()=>text(),(text)=>text()");
  expect(specializeCalls('import {string} from "other"; export const a=string();')).toBeUndefined();
  expect(specializeCalls('import {string} from "@codenhub/validation"; return string();')).toBeUndefined();
});

it("keeps real Validation results, metadata and fresh identities across specialized builds", async () => {
  const root = await mkdtemp(join(tmpdir(), "specialize-test-"));
  try {
    const file = join(root, "validation.js");
    const input = fileURLToPath(new URL("../../validation/src/index.ts", import.meta.url));
    const build = await rolldown({ input });
    try {
      await build.write({ file, format: "esm" });
    } finally {
      await build.close();
    }
    const project = { name: "@codenhub/validation", entries: { ".": { root, file } } };
    const plan = (await planSpecialization(file))!;
    const example = new URL("../../validation/optimize/signup.mjs", import.meta.url);
    const main = join(root, "consumer.mjs");
    await writeFile(main, await readFile(example, "utf8"));
    const app = { file: main, id: "signup" };
    const analysis = await analyzeApplication(app, project, project);
    const leaves = analysis.candidates.find((candidate) => candidate.kind === "specialize")!;
    expect(leaves.calls).toEqual(["number", "string"]);
    await writeFile(
      main,
      (await readFile(example, "utf8")) +
        `
      export const text=string(), second=string(), count=number();`,
    );
    const [original] = await bundleApplication(main, project);
    const [candidate] = await bundleApplication(main, project, [plan.plugin]);
    expect(plan.calls.sort()).toEqual(["number", "number", "string", "string", "string"]);
    expect(candidate.code.length).toBeLessThan(original.code.length);
    const load = (code: string) =>
      import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(code).toString("base64"));
    const before = await load(original.code);
    const after = await load(candidate.code);
    expect(after.text).not.toBe(after.second);
    for (const name of ["text", "count"]) {
      const description = after[name]["~description"];
      expect(description).toStrictEqual(before[name]["~description"]);
      expect([description, description.options, description.checks].every(Object.isFrozen)).toBe(true);
      expect(Object.keys(after[name]["~words"])).toEqual(Object.keys(before[name]["~words"]));
    }
    expect(after.text["~description"].options).not.toBe(after.second["~description"].options);
    const valid = { name: "example", email: "example@example.com" };
    for (const value of [undefined, null, false, "", -0, 1, NaN, Infinity, -Infinity, {}, []]) {
      for (const name of ["text", "count", "signup"]) {
        const input = name === "signup" ? { ...valid, age: value } : value;
        expect(after[name](input)).toStrictEqual(before[name](input));
        expect(after[name]["~standard"].validate(input)).toStrictEqual(before[name]["~standard"].validate(input));
      }
    }
    for (const input of [valid, { ...valid, extra: true }, { name: 1, email: false, age: "x" }]) {
      expect(after.signup(input)).toStrictEqual(before.signup(input));
    }
    await writeFile(
      main,
      `import * as api from "@codenhub/validation";
      import {string} from "@codenhub/validation";
      export const keys=Object.keys(api), plain=string(), bounded=string({min:2});`,
    );
    const [mixed] = await bundleApplication(main, project, [plan.plugin]);
    const result = await load(mixed.code);
    expect(result.keys).not.toContain("__emptyString");
    expect(result.bounded("a").ok).toBe(false);
    expect(result.plain("a").ok).toBe(true);
    await writeFile(file, (await readFile(file, "utf8")).replace("const number =", "const number  ="));
    expect(await planSpecialization(file, "@codenhub/validation")).toBeDefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("specializes zero-argument optional-options factories in any package from the AST", async () => {
  const root = await mkdtemp(join(tmpdir(), "generic-specialize-"));
  try {
    const lib = join(root, "lib.js");
    await writeFile(
      lib,
      [
        "function heavyCheck(opts) {",
        '  if (opts.mode !== "fast" && opts.mode !== "safe") throw new Error("heavy validation payload ".repeat(12));',
        "}",
        "function createWidget(options) {",
        "  if (options !== undefined) {",
        "    heavyCheck(options);",
        "  }",
        '  return { kind: "widget", mode: options === undefined ? "fast" : options.mode };',
        "}",
        "export { createWidget };",
      ].join("\n"),
    );
    const appFile = join(root, "app.mjs");
    await writeFile(appFile, 'import { createWidget } from "demo-lib";\nexport const w = createWidget();\n');
    const project = { name: "demo-lib", entries: { ".": { root, file: lib, sideEffectFree: true } } };
    const analysis = await analyzeApplication({ id: "demo", file: appFile }, project, project);
    const spec = analysis.candidates.find((c) => c.kind === "specialize");
    expect(spec).toBeDefined();
    expect(spec!.calls).toEqual(["createWidget"]);
    expect(spec!.delta.initial.minified).toBeLessThan(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("refuses unsound specialization for side-effecting locals, prototype lookups, and uninlinable captures", async () => {
  const root = await mkdtemp(join(tmpdir(), "unsound-specialize-"));
  try {
    const lib = join(root, "lib.js");
    await writeFile(
      lib,
      [
        "function initGlobal() { globalThis.__ran = true; }",
        "function withSideEffect(opts) {",
        "  const _ = initGlobal();",
        "  return { opts: opts ?? {} };",
        "}",
        "function withProtoLookup(opts) {",
        "  const cfg = opts ?? {};",
        "  if (cfg.constructor === Object) initGlobal();",
        "  return { cfg };",
        "}",
        "function withCapturedObj(opts) {",
        "  if (opts !== undefined) initGlobal();",
        "  const box = { a: 1 };",
        "  return { box };",
        "}",
        "export { withSideEffect, withProtoLookup, withCapturedObj };",
      ].join("\n"),
    );
    expect(await planSpecialization(lib, "demo-lib", true)).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

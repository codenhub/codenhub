import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { analyze, search } from "./analysis.ts";
import { optimize } from "./report.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "esm-test-"));
  roots.push(root);
  const file = join(root, "index.js");
  await writeFile(join(root, "package.json"), JSON.stringify({ type: "module", sideEffects: false }));
  await writeFile(join(root, "factory.js"), "export const freeze = value => Object.freeze(value);");
  await writeFile(
    file,
    `import { freeze } from "./factory.js";
    const shared={text:"hello"};
    export const small=freeze({shared});
    export const large=freeze({shared, other:"${"x".repeat(500)}"});
    const registry=new Map();
    registry.set("small",small);
    registry.set("large",large);
    export {registry};`,
  );
  return { root, file, sideEffectFree: true, combinations: [["small", "large"]] };
}

it("measures one shared instance, preserves exports, and leaves both standalone projects intact", async () => {
  const before = await fixture();
  const after = await fixture();
  const source = await readFile(after.file, "utf8");
  const result = await optimize({ entries: { ".": before } }, { entries: { ".": after } });
  const entry = result.entries[0];
  expect(result.baselineHash).toBe(result.workingHash);
  expect(entry.outcome).toBe("no improvement");
  expect(entry.working).toEqual(entry.baseline);
  const candidate = entry.candidates[0];
  expect(candidate.path).toEqual(["index.js"]);
  expect(candidate.changes.find((change) => change.names.join() === "small")?.delta).toBeLessThan(-400);
  expect(candidate.outcome).toBe("inconclusive");
  expect(JSON.stringify(result)).not.toContain("x".repeat(500));
  expect(await readFile(after.file, "utf8")).toBe(source);
  for (const sizes of [entry.baseline, entry.working, candidate.sizes]) {
    const single = sizes.find((size) => size.names.join() === "small")!;
    const both = sizes.find((size) => size.names.length === 2)!;
    expect(both.marginal).toBe(both.minified - single.minified);
  }
  expect(await search({ ...after, sideEffectFree: false }, await analyze(after))).toEqual([]);
});

it("exposes missing exports instead of measuring them as savings", async () => {
  const before = await fixture();
  const after = await fixture();
  await writeFile(after.file, "export const small=1;");
  const result = await optimize({ entries: { ".": before } }, { entries: { ".": after } });
  expect(result.entries[0].outcome).toBe("reject");
  expect(result.entries[0].missing).toContainEqual(["small", "large"]);
});

it("compares factoring alone and after splitting, with lazy app costs kept separate", async () => {
  const entry = await fixture();
  const records = Array.from({ length: 12 }, (_, i) => ({
    message: "message" + i,
    messageKey: "error.test." + i,
    source: "test",
  }));
  await writeFile(
    entry.file,
    `import {freeze} from "./factory.js";
    export const small=freeze({label:"ok"});
    export const large=freeze({data:${JSON.stringify(records)}});
    const registry=new Map();
    registry.set("small",small);
    registry.set("large",large);
    export {registry};`,
  );
  const file = join(entry.root, "app.mjs");
  await writeFile(file, 'export {small} from "sample"; export const lazy=()=>import("./lazy.mjs");');
  await writeFile(join(entry.root, "lazy.mjs"), 'export {registry} from "sample";');
  const project = { name: "sample", entries: { ".": entry }, applications: [{ id: "sample", file }] };
  const result = await optimize(project, project);
  expect(result.entries[0].candidates.map((c) => c.kind).sort()).toEqual(["factor", "split", "split+factor"]);
  const app = result.applications[0];
  const combined = app.candidates.find((c) => c.kind === "split+factor")!;
  expect(combined.delta.initial.minified).toBeLessThan(0);
  expect(combined.delta.deferred.minified).toBeGreaterThan(0);
  expect(combined.delta.total.minified).toBeLessThan(0);
  expect(combined.records).toBe(12);
});

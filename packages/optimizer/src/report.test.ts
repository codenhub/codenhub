import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

import { afterEach, expect, it, vi } from "vitest";

import { analyze, complementaryPairs, encoding, hash, measureCode, search, type Candidate } from "./analysis.ts";
import * as runner from "./benchmark.ts";
import * as browser from "./browser.ts";
import { optimize, type Project } from "./report.ts";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it("keeps peers out of size comparisons and includes them in both timing runners", async () => {
  const entry = await fixture();
  const peer = join(entry.root, "node_modules", "example-peer");
  await mkdir(peer, { recursive: true });
  await writeFile(join(peer, "package.json"), JSON.stringify({ type: "module", exports: "./index.js" }));
  await writeFile(join(peer, "index.js"), 'export const value="peer-value";');
  await writeFile(entry.file, 'export {value} from "example-peer";');
  const file = join(entry.root, "workload.mjs");
  await writeFile(
    file,
    `export const fixtures=[{prepare({value}) {
    return {run:()=>value, inspect:x=>x, check:x=>{if(x!=="peer-value")throw Error()}};
  }}];`,
  );
  const project = { entries: { ".": { ...entry, combinations: [], peers: ["example-peer"] } } };
  const workloads = {
    file,
    fixtures: [
      {
        id: "peer",
        entry: ".",
        names: ["value"],
        budget: {},
        prepare() {
          throw Error();
        },
      },
    ],
  };
  const sizes = await optimize(project, project);
  const node = await optimize(project, project, workloads);
  expect(node.entries[0].working).toEqual(sizes.entries[0].working);
  expect(node.entries[0].timingPeers).toEqual(["example-peer"]);
  expect(node.entries[0].timings[0].outcome).toBe("no improvement");
  const measure = vi.spyOn(browser, "measureBrowsers").mockResolvedValue([]);
  await optimize(project, project, { ...workloads, browser: true });
  const [item] = measure.mock.calls[0][1];
  expect(item.before).toBe(item.after);
  expect(item.before).toContain("peer-value");
  expect(item.before).not.toContain("example-peer");
  await rm(peer, { recursive: true });
  const unavailable = await optimize(project, project, workloads);
  expect(unavailable.entries[0].timings[0]).toMatchObject({
    outcome: "inconclusive",
    reason: "Could not bundle installed peers for timing.",
  });
}, 15000);

it("reuses a leading pair across encodings and considers a different transfer winner", async () => {
  const current = (await analyze(await fixture())).consumers.slice(0, 1);
  const original = current[0];
  function change(file: string, minified: number, compressed: number): Candidate {
    const size = {
      ...original.size,
      minified: original.size.minified - minified,
      gzip: original.size.gzip - compressed,
      brotli: original.size.brotli - compressed,
    };
    return {
      file,
      consumers: [{ ...original, size }],
      changes: [],
      records: 0,
      path: [file],
      declarations: [],
      kind: "split",
    };
  }
  const singles = [change("a", 30, 1), change("a", 25, 2), change("b", 20, 8), change("c", 10, 12)];
  expect(complementaryPairs(singles, current).map((pair) => pair.map((item) => item.file))).toEqual([
    ["a", "b"],
    ["b", "c"],
  ]);
});

it.each(["node", "browser"])("rebundles two modules and reuses an unchanged %s workload", async (runtime) => {
  const entry = await fixture();
  const other = join(entry.root, "other.js");
  await writeFile(other, (await readFile(entry.file, "utf8")).replaceAll("small", "second"));
  await writeFile(
    join(entry.root, "main.js"),
    `
    export {small} from "./index.js";
    export {second} from "./other.js";
    export const fixed = 1;
  `,
  );
  const file = join(entry.root, "workload.mjs");
  await writeFile(
    file,
    `export const fixtures=[{
    prepare({fixed}) {return {run:()=>fixed, inspect:value=>value, check:value=>{if(value!==1)throw Error()}}}
  }];`,
  );
  const project = {
    entries: {
      ".": {
        ...entry,
        file: join(entry.root, "main.js"),
        combinations: [["small", "second"]],
      },
    },
  };
  const benchmark = vi.spyOn(runner, "benchmark");
  const suites = vi.spyOn(browser, "measureBrowsers").mockImplementation((_file, cases, deltas) =>
    browser.measureEngine("webkit", "source", cases, deltas, async () => ({
      version: "test",
      results: cases.map(() => ({
        fingerprint: "same",
        sample: { startup: 2, firstUse: 1, perCall: 0.01 },
      })),
    })),
  );
  const result = await optimize(project, project, {
    file,
    browser: runtime === "browser",
    fixtures: [
      {
        entry: ".",
        names: ["fixed"],
        budget: {},
        id: "fixed",
        prepare() {
          throw Error();
        },
      },
    ],
  });
  const { candidates } = result.entries[0];
  const pair = candidates.find((item) => item.kind === "pair")!;
  expect(pair.parts?.map((part) => part.file).sort()).toEqual(["index.js", "other.js"]);
  const both = pair.changes.findIndex((change) => change.names.length === 2);
  for (const single of candidates.filter((item) => item.kind === "split")) {
    expect(pair.sizes[both].minified).toBeLessThan(single.sizes[both].minified);
  }
  expect(runtime === "browser" ? suites : benchmark).toHaveBeenCalledTimes(1);
  expect(pair.timings[0]).toMatchObject({ deltas: pair.changes.map((change) => change.delta) });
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

it("names the imports a change grows in the reason, whatever else leaves it inconclusive", async () => {
  const before = await fixture();
  const after = await fixture();
  await writeFile(
    before.file,
    `export const small="${"s".repeat(600)}";\nexport const large="${"l".repeat(300)}";\nexport const extra="${"e".repeat(100)}";`,
  );
  await writeFile(
    after.file,
    `export const small="s";\nexport const large="${"l".repeat(500)}";\nexport const extra="${"e".repeat(200)}";`,
  );
  const [entry] = (await optimize({ entries: { ".": before } }, { entries: { ".": after } })).entries;
  expect(entry.outcome).toBe("inconclusive");
  expect(entry.reason).toBe("Check the source change, types and contract suites before adopting. Grows extra, large.");
});

it("names the import whose compressed size a change grows while its minified size falls", async () => {
  const before = await fixture();
  const after = await fixture();
  const random = (length: number, seed: string) =>
    Array.from({ length: Math.ceil(length / 64) }, (_, i) => hash(seed + i))
      .join("")
      .slice(0, length);
  await writeFile(
    before.file,
    `export const small="${"s".repeat(400)}";\nexport const large="${"l".repeat(900)}";\nexport const extra="same";`,
  );
  await writeFile(
    after.file,
    `export const small="${random(100, "s")}";\nexport const large="${random(300, "l")}";\nexport const extra="same";`,
  );
  const [entry] = (await optimize({ entries: { ".": before } }, { entries: { ".": after } })).entries;
  const size = (sizes: typeof entry.working) => sizes.find(({ names }) => names.join() === "large")!.gzip;
  expect(entry.reason).toContain("Check the source change, types and contract suites before adopting. Grows gzip of ");
  // Every changed import grows: the whole entry, both exports, and both together.
  expect(entry.reason).toMatch(/Grows gzip of 4 imports, most (?:the whole entry|small \+ large) \(\+\d+ B\)\.$/u);
  const single = { ...before, combinations: [] };
  await writeFile(before.file, `export const large="${"l".repeat(900)}";`);
  await writeFile(after.file, `export const large="${random(300, "l")}"; export const other=1;`);
  const [one] = (await optimize({ entries: { ".": single } }, { entries: { ".": { ...after, combinations: [] } } }))
    .entries;
  expect(size(one.working)).toBeGreaterThan(size(one.baseline));
  expect(one.reason).toContain("Grows gzip of ");
});

it("lists the functions whose unused call an app would still ship, largest first", async () => {
  const entry = await fixture();
  await writeFile(
    entry.file,
    `const seen=[]; const make=(kind)=>{seen.push(kind);return {kind}};
    export const small=()=>make("small");
    export const large=()=>make("${"l".repeat(300)}");
    export const marked=/* @__NO_SIDE_EFFECTS__ */()=>make("marked");`,
  );
  const project = { entries: { ".": { ...entry, combinations: [] } } };
  const [result] = (await optimize(project, project)).entries;
  const size = (name: string) => result.working.find(({ names }) => names.join() === name)!;
  expect(result.unusedCalls).toEqual(
    ["large", "small"].map((name) => ({ name, minified: size(name).minified, gzip: size(name).gzip })),
  );
});

it("proposes #private for members the source declares private, which built code no longer shows", async () => {
  const entry = await fixture();
  const members = "  currentLongLabel = 1;\n  incrementCachedCounter() { return this.currentLongLabel++; }";
  await writeFile(
    entry.file,
    `class Runner {\n${members}\n  run() { return this.incrementCachedCounter(); }\n}\nexport { Runner };`,
  );
  const project: Project = { entries: { ".": { ...entry, combinations: [] } } };
  expect((await optimize(project, project)).entries[0].candidates).toEqual([]);
  const sources = join(entry.root, "src");
  await mkdir(sources);
  await writeFile(
    join(sources, "runner.ts"),
    "export class Runner { private currentLongLabel = 1; private incrementCachedCounter() {} run() {} }",
  );
  project.entries["."] = { ...project.entries["."], sources };
  const [candidate] = (await optimize(project, project)).entries[0].candidates;
  expect(candidate).toMatchObject({ kind: "mangle-private", declarations: ["Runner"], records: 2 });
  expect(candidate.changes.every(({ delta }) => delta! < 0)).toBe(true);
});

it("measures what declaring no side effects would save, naming the modules imports would stop running", async () => {
  const root = await mkdtemp(join(tmpdir(), "esm-test-"));
  roots.push(root);
  const file = join(root, "index.js");
  await writeFile(join(root, "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(join(root, "pure.js"), "export const pure = () => 1;");
  await writeFile(
    join(root, "register.js"),
    `globalThis.registered = new Map([["${"x".repeat(200)}", 1]]);\nexport const register = () => 2;`,
  );
  // A module that only imports a dependency for its effects is the one to read, not the dependency.
  await mkdir(join(root, "node_modules", "polyfill"), { recursive: true });
  await writeFile(join(root, "node_modules", "polyfill", "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(join(root, "node_modules", "polyfill", "index.js"), `globalThis.polyfilled = "${"y".repeat(200)}";`);
  await writeFile(join(root, "setup.js"), 'import "polyfill";\nexport const setup = () => 3;');
  await writeFile(
    file,
    'export { pure } from "./pure.js";\nexport { register } from "./register.js";\nexport { setup } from "./setup.js";',
  );
  const entry = { root, file, combinations: [["pure", "register"]] };
  const [candidate] = await search(entry, await analyze(entry));
  expect(candidate).toMatchObject({
    kind: "side-effect-free",
    declarations: ["register.js", "setup.js"],
    path: ["package.json"],
  });
  const delta = (names: string) => candidate.changes.find((change) => change.names.join() === names)?.delta;
  expect(delta("pure")).toBeLessThan(-200);
  // Importing `register` keeps its own effect and loses only the polyfill.
  expect(delta("register")).toBeLessThan(-200);
  expect(delta("register")).toBeGreaterThan(delta("pure") ?? 0);
  await writeFile(join(root, "register.js"), "export const register = () => 2;");
  await writeFile(join(root, "setup.js"), "export const setup = () => 3;");
  expect(await search(entry, await analyze(entry))).toEqual([]);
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

it("skips no-op splits on single-export modules and keeps factored sibling exports tree-shakable", async () => {
  const entry = await fixture();
  const records = Array.from({ length: 6 }, (_, i) => ({
    message: "We couldn't complete step " + i,
    messageKey: "error.sample.step" + i,
    source: "sample",
  }));
  // Single-export data module: splitting leaves nothing behind, so only `factor` should be reported.
  await writeFile(join(entry.root, "single.js"), `export const only = ${JSON.stringify(records)};`);
  // Sibling export module: factoring `errors` must not pull `errors` into consumers of `helper`.
  await writeFile(
    join(entry.root, "mixed.js"),
    `export function helper(x) { return x + 1; }\nexport const errors = ${JSON.stringify(records)};`,
  );
  await writeFile(entry.file, 'export { only } from "./single.js";\nexport { helper, errors } from "./mixed.js";');
  const analysis = await analyze({ ...entry, combinations: [] });
  const candidates = await search({ ...entry, combinations: [] }, analysis);
  const singleCandidates = candidates.filter((c) => c.file === "single.js");
  expect(singleCandidates.map((c) => c.kind)).toEqual(["factor"]);
  const mixedCandidates = candidates.filter((c) => c.file === "mixed.js");
  expect(mixedCandidates.map((c) => c.kind)).toEqual(["factor"]);
  const helperDelta = mixedCandidates[0].changes.find((c) => c.names.join() === "helper")?.delta;
  expect(helperDelta).toBe(0);
});

it("caps search and Brotli quality above the large-bundle threshold while keeping smaller bundles full", async () => {
  const limit = encoding.largeBundleBytes;
  // Varied prefix so quality 4 and 11 differ, padded cheaply to hit the exact 1 MiB boundary.
  let prefix = "";
  for (let i = 0; prefix.length < 8192; i++) {
    prefix += `k${i}:v${(i * 2654435761) >>> 0};`;
  }
  const atLimit = prefix + "a".repeat(limit - prefix.length);
  const aboveLimit = atLimit + "b";
  const q11 = brotliCompressSync(Buffer.from(aboveLimit), {
    params: { [constants.BROTLI_PARAM_QUALITY]: encoding.brotliQuality },
  }).length;
  const qLarge = brotliCompressSync(Buffer.from(aboveLimit), {
    params: { [constants.BROTLI_PARAM_QUALITY]: encoding.largeBrotliQuality },
  }).length;
  expect(qLarge).not.toBe(q11);
  expect(measureCode(atLimit).brotli).toBe(
    brotliCompressSync(Buffer.from(atLimit), { params: { [constants.BROTLI_PARAM_QUALITY]: encoding.brotliQuality } })
      .length,
  );
  expect(measureCode(aboveLimit).brotli).toBe(qLarge);

  const entry = await fixture();
  const payload = "x".repeat(limit + 64);
  await writeFile(
    entry.file,
    `import { freeze } from "./factory.js";
    export const small = freeze({ text: "ok" });
    export const huge = freeze({ data: "${payload}" });
    const registry = new Map();
    registry.set("small", small);
    registry.set("huge", huge);
    export { registry };`,
  );
  const project = { entries: { ".": { ...entry, combinations: [] } } };
  const result = await optimize(project, project);
  expect(result.entries[0].candidates).toEqual([]);
  expect(result.entries[0].searchSkipped).toContain(String(limit));
});

it("strips pure annotation comments in optimize and propagates pure exports across local modules", async () => {
  const entry = await fixture();
  await writeFile(
    join(entry.root, "shared.js"),
    'export const LIST = Object.freeze(["alpha", "beta", "gamma"]);\nexport const keep = () => 1;',
  );
  await writeFile(
    entry.file,
    [
      'import { LIST } from "./shared.js";',
      'export const FILTERED = Object.freeze(LIST.filter((x) => x !== "beta"));',
      "export const small = () => 1;",
    ].join("\n"),
  );
  const project = { entries: { ".": { ...entry, combinations: [] } } };
  const result = await optimize(project, project);
  const pureEntry = result.entries[0].candidates.find((c) => c.kind === "pure" && c.file === "index.js");
  expect(pureEntry).toBeDefined();
  // Kept consumers must not grow by +16 B from retained `/* @__PURE__ */ ` comments.
  expect(pureEntry!.changes.every((c) => (c.delta ?? 0) <= 0)).toBe(true);
  expect(pureEntry!.changes.find((c) => c.names.join() === "small")?.delta).toBeLessThan(0);
});

it("runs side-effect-independent passes on entries without sideEffects: false", async () => {
  const entry = await fixture();
  await writeFile(
    entry.file,
    [
      "class InternalBox {",
      "  constructor(label) { this.currentLongLabel = label; this.cachedCounter = 0; }",
      "  incrementCachedCounter() { this.cachedCounter += 1; return this.currentLongLabel + this.cachedCounter; }",
      "  read() { return this.incrementCachedCounter(); }",
      "}",
      "export function makeBox(label) {",
      "  const box = new InternalBox(label);",
      "  return { read: () => box.read() };",
      "}",
    ].join("\n"),
  );
  const nonSideEffectFree = { ...entry, sideEffectFree: false, combinations: [] };
  const analysis = await analyze(nonSideEffectFree, undefined, { stripAnnotations: true });
  const candidates = await search(nonSideEffectFree, analysis);
  expect(candidates.some((c) => c.kind === "mangle-private")).toBe(true);
});

it("composes two winning single-file transforms on the same module", async () => {
  const entry = await fixture();
  await writeFile(
    entry.file,
    [
      'export const BIG_SET = new Set("alpha beta gamma delta epsilon zeta eta theta".split(" "));',
      "class InternalRunner {",
      "  constructor(label) { this.currentLongLabel = label; this.cachedCounter = 0; }",
      "  incrementCachedCounter() { this.cachedCounter += 1; return this.currentLongLabel + this.cachedCounter; }",
      "  run() { return this.incrementCachedCounter(); }",
      "}",
      "export function runLabel(label) {",
      "  const runner = new InternalRunner(label);",
      "  return runner.run();",
      "}",
    ].join("\n"),
  );
  const project = { entries: { ".": { ...entry, combinations: [] } } };
  const result = await optimize(project, project);
  const pair = result.entries[0].candidates.find(
    (c) => c.kind === "pair" && c.parts?.every((p) => p.file === "index.js"),
  );
  expect(pair).toBeDefined();
  const singleBest = Math.min(
    ...result.entries[0].candidates
      .filter((c) => c.kind !== "pair")
      .map((c) => c.changes.find((ch) => ch.names.join() === "runLabel")?.delta ?? 0),
  );
  const pairDelta = pair!.changes.find((ch) => ch.names.join() === "runLabel")?.delta ?? 0;
  expect(pairDelta).toBeLessThan(singleBest);
});

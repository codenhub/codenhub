import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getHeapStatistics } from "node:v8";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hash } from "./analysis.ts";
import { benchmark, type CalibrationEntry, type Fixture } from "./benchmark.ts";
import * as policies from "./policy.ts";

const { policy } = policies;

// Two pairs run the same code as thirty. The trial processes read the real policy.
vi.mock("./policy.ts", async (importOriginal) => {
  const original = await importOriginal<typeof policies>();
  return { ...original, policy: { ...original.policy, pairs: 2 } };
});

it("runs identical fixtures once and suppresses failed check output", async () => {
  const root = await mkdtemp(join(tmpdir(), "esm-trial-"));
  try {
    const file = join(root, "workload.mjs");
    const fixture: Fixture = {
      entry: ".",
      names: ["value"],
      id: "constant",
      budget: {},
      prepare: () => {
        throw new Error("Only children prepare fixtures.");
      },
    };
    await writeFile(
      file,
      `export const fixtures=[{
      prepare({value}) {return {
        run:()=>value,
        inspect:result=>result,
        check:result=>{if(result!==1) throw new Error("private fixture details");}
      };}
    }];`,
    );
    const run = (value: number) => {
      const code = `export const value=${value};`;
      return benchmark(fixture, file, 0, code, code, [0], 5000);
    };
    const identical = await run(1);
    expect(identical).toMatchObject({ outcome: "no improvement", calibration: [], comparison: [] });
    expect(identical.diagnostics?.before.cachedImport).toBeGreaterThan(0);
    expect(identical.diagnostics?.before.startup).toBeGreaterThan(0);
    expect(identical.diagnostics?.before.throughFirstUse).toBeGreaterThan(0);
    expect(identical.diagnostics?.memory.before?.peakRssBytes).toBeGreaterThan(0);
    expect(identical.diagnostics?.memory.before?.retainedHeapBytes).toEqual(expect.any(Number));
    // Older Node.js releases lack the counter and report allocation as unavailable.
    const counter = typeof getHeapStatistics().total_allocated_bytes === "number";
    expect(typeof identical.diagnostics?.memory.before?.allocatedBytesPerCall).toBe(counter ? "number" : "object");
    expect(identical.diagnostics?.reproducibility.runtime).toMatchObject({ name: "node", version: process.version });
    const failed = await run(2);
    expect(failed.outcome).toBe("inconclusive");
    expect(JSON.stringify(failed)).not.toContain("private fixture details");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

it("reuses cached calibration pairs for the same baseline bundle without re-running calibration", async () => {
  const root = await mkdtemp(join(tmpdir(), "esm-cal-"));
  try {
    const file = join(root, "workload.mjs");
    const fixture: Fixture = {
      entry: ".",
      names: ["value"],
      id: "cached-cal",
      budget: {},
      prepare: () => {
        throw new Error("Only children prepare fixtures.");
      },
    };
    await writeFile(
      file,
      `export const fixtures=[{
      prepare({value}) {return {
        run:()=>value,
        inspect:result=>result,
        check:result=>{if(result!==1) throw new Error("mismatch");}
      };}
    }];`,
    );
    const before = "export const value=1;";
    const after = "export const value=2;";
    const sample = { startup: 1, firstUse: 0.5, perCall: 0.001, throughFirstUse: 1.5 };
    const cachedPairs = Array.from({ length: policy.pairs }, () => ({ baseline: sample, candidate: sample }));
    const calibrationCache = new Map<string, CalibrationEntry>([
      [`0:${hash(before)}`, { batches: 1, calibration: cachedPairs, reference: hash("1") }],
    ]);
    // Because `after` fails the check on pair 0, this finishes in one child process and preserves the cached calibration.
    const result = await benchmark(fixture, file, 0, before, after, [-1], 5000, calibrationCache);
    expect(result.outcome).toBe("reject");
    expect(result.calibration).toEqual(cachedPairs);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

describe("a changed bundle", () => {
  const before = "export const work = () => 1;";
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "esm-pair-"));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  async function compare(after: string, check: string, calibrationCache?: Map<string, CalibrationEntry>) {
    const file = join(root, "workload.mjs");
    await writeFile(
      file,
      `const builds = (globalThis.builds ??= new Set());
      export const fixtures = [{
        prepare({ work }) {
          const position = builds.add(work).size;
          return { run: () => work(), inspect: (result) => result, check: (result) => { if (${check}) throw new Error(); } };
        },
      }];`,
    );
    const prepare = () => {
      throw new Error("Only children prepare fixtures.");
    };
    const fixture: Fixture = { entry: ".", names: ["work"], id: "pair", budget: {}, prepare };
    return benchmark(fixture, file, 0, before, after, [-1], 5000, calibrationCache);
  }

  it("takes both times per call from one process and gives each start-up its own side", async () => {
    const sample = { startup: 1, firstUse: 1, perCall: 1 };
    const calibration = Array.from({ length: policy.pairs }, () => ({ baseline: sample, candidate: sample }));
    const cache = new Map([[`0:${hash(before)}`, { batches: 1, calibration, reference: hash("1") }]]);
    const slowStart = `const end = performance.now() + 60; while (performance.now() < end); ${before}`;
    // This check fails wherever the two builds do not share a process.
    const { comparison, diagnostics } = await compare(slowStart, "builds.size !== 2", cache);
    expect(comparison).toHaveLength(policy.pairs);
    for (const { baseline, candidate } of comparison) {
      expect(baseline.startup).toBeLessThan(60);
      expect(candidate.startup).toBeGreaterThanOrEqual(60);
      expect(Math.min(baseline.perCall, candidate.perCall)).toBeGreaterThan(0);
    }
    expect(diagnostics?.calls).toBeGreaterThan(0);
  }, 15000);

  it("calibrates the original against itself first and keeps those pairs for the next candidate", async () => {
    const cache = new Map<string, CalibrationEntry>();
    const { calibration, comparison } = await compare(`${before}//`, "result !== 1", cache);
    expect([calibration.length, comparison.length]).toEqual([policy.pairs, policy.pairs]);
    expect(cache.get(`0:${hash(before)}`)?.calibration).toEqual(calibration);
  }, 15000);

  it("rejects a candidate that breaks only after its first call", async () => {
    const { outcome } = await compare("let n = 0; export const work = () => (n++ < 50 ? 1 : 2);", "result !== 1");
    expect(outcome).toBe("reject");
  }, 15000);

  it("does not blame the candidate when the original cannot run twice in one process", async () => {
    const { outcome, reason } = await compare(`${before}//`, "position > 1");
    expect([outcome, reason]).toEqual([
      "inconclusive",
      "Fixture did not run or validate with both builds in one process.",
    ]);
  }, 15000);
});

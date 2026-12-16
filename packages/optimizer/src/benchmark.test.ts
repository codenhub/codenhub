import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getHeapStatistics } from "node:v8";

import { expect, it } from "vitest";

import { hash } from "./analysis.ts";
import { benchmark, type CalibrationEntry, type Fixture } from "./benchmark.ts";
import { policy } from "./policy.ts";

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
    // Because `after` fails the check on pair 0, this finishes in 2 child spawns and preserves the cached calibration.
    const result = await benchmark(fixture, file, 0, before, after, [-1], 5000, calibrationCache);
    expect(result.outcome).toBe("reject");
    expect(result.calibration).toEqual(cachedPairs);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15000);

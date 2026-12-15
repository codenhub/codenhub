import { getHeapStatistics } from "node:v8";

import { expect, it } from "vitest";

import { measureTrial } from "./measure-trial.ts";
import { batchesFor, policy } from "./policy.ts";

const url = (source: string) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");

it("keeps the pilot's workload bounded even below timer resolution", () => {
  expect(batchesFor(0)).toBe(policy.maxBatches);
  expect(batchesFor(1)).toBe(1);
  expect(batchesFor(policy.targetMs / (policy.batch * 4))).toBe(4);
  expect(batchesFor(1e-12)).toBe(policy.maxBatches);
});

it("times through the first result, reuses the module and checks every batch", async () => {
  const options = {
    moduleUrl: url("export const value=1;"),
    fixtureUrl: url(`export const fixtures=[{prepare({value}){
   let i=0;
   return {run:()=>++i,inspect:result=>result,check:result=>{if(result>value+4)throw Error("wrong")}}
  }}]`),
    index: 0,
    warmup: 0,
    batch: 2,
    cachedImports: 10,
  };
  const trial = await measureTrial({ ...options, batches: 2 });
  expect(trial?.sample.throughFirstUse).toBeGreaterThanOrEqual(trial!.sample.startup);
  expect(trial?.sample.cachedImport).toBeGreaterThan(0);
  expect(trial?.sample.perCall).toBeGreaterThan(0);
  const withoutCached = await measureTrial({ ...options, batches: 1, cachedImports: 0 });
  expect(withoutCached?.sample.cachedImport).toBeUndefined();
  expect(await measureTrial({ ...options, batches: 3 })).toBeNull();
});

it("counts allocation per warmed call without the counter, store or check", async () => {
  let heap = 0;
  const fixture = `export const fixtures=[{prepare(){
    return {run(){globalThis.heap+=24;return 1},inspect:result=>result,check(){globalThis.heap+=1000}}
  }}]`;
  const options = {
    moduleUrl: url("export const value=1;"),
    fixtureUrl: url(fixture),
    index: 0,
    warmup: 0,
    batch: 5,
    batches: 1,
    cachedImports: 1,
    allocationRounds: 3,
  };
  Object.defineProperty(globalThis, "heap", {
    get: () => heap,
    set: (value: number) => {
      heap = value;
    },
    configurable: true,
  });
  try {
    // Every read of the counter allocates too.
    const trial = await measureTrial({ ...options, allocated: () => (heap += 50) });
    expect(trial?.allocatedBytesPerCall).toBe(24);
    expect((await measureTrial(options))?.allocatedBytesPerCall).toBeNull();
  } finally {
    Reflect.deleteProperty(globalThis, "heap");
  }
});

// Older Node.js releases lack the counter and report allocation as unavailable.
it.skipIf(typeof getHeapStatistics().total_allocated_bytes !== "number")("measures V8 allocation in Node", async () => {
  const allocated = () => getHeapStatistics().total_allocated_bytes;
  const measure = async (run: string) =>
    (
      await measureTrial({
        moduleUrl: url("export const value=1;"),
        fixtureUrl: url(`export const fixtures=[{prepare(){return {run:${run},inspect:()=>0,check(){}}}}]`),
        index: 0,
        warmup: policy.warmup,
        batch: policy.batch,
        batches: 1,
        cachedImports: 1,
        allocated,
        allocationRounds: policy.allocationRounds,
      })
    )?.allocatedBytesPerCall;
  // Concurrent compilation can add a few bytes even to the constant loop.
  // Check that the counter distinguishes a retained allocation from its control.
  const constant = await measure("()=>1");
  const allocatedObject = await measure("()=>({a:1,b:2})");
  expect(constant).toEqual(expect.any(Number));
  expect(allocatedObject).toBeGreaterThan(constant! + 8);
});

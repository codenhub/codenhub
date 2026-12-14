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
  expect(await measureTrial({ ...options, batches: 3 })).toBeNull();
});

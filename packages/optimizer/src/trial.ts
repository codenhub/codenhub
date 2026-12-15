import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";

import { measureTrial } from "./measure-trial.ts";
import { policy } from "./policy.ts";

const [file, fixturePath, index, batches] = process.argv.slice(2);
const fixtureUrl = pathToFileURL(fixturePath).href;
// Only a separate probe enables explicit collection. Keep it and the allocation count out of the timing pairs.
const probe = typeof global.gc === "function";
// Node.js versions without the counter report allocation as unavailable.
const allocated =
  probe && typeof getHeapStatistics().total_allocated_bytes === "number"
    ? () => getHeapStatistics().total_allocated_bytes
    : undefined;

async function run() {
  const trial = await measureTrial({
    moduleUrl: pathToFileURL(file).href,
    fixtureUrl,
    index: Number(index),
    warmup: policy.warmup,
    batch: policy.batch,
    batches: Number(batches),
    cachedImports: probe ? policy.cachedImports : 0,
    allocated,
    allocationRounds: policy.allocationRounds,
  });
  if (!trial) {
    process.exit(2);
  }
  const fingerprint = createHash("sha256").update(trial.inspected).digest("hex");
  return { sample: trial.sample, fingerprint, allocatedBytesPerCall: trial.allocatedBytesPerCall };
}

function retainedHeap() {
  global.gc?.();
  return process.memoryUsage().heapUsed;
}

await import(fixtureUrl);
const startHeap = probe ? retainedHeap() : undefined;
const { allocatedBytesPerCall, ...result } = await run();
const memory =
  startHeap === undefined
    ? null
    : {
        retainedHeapBytes: retainedHeap() - startHeap,
        peakRssBytes: process.resourceUsage().maxRSS * 1024 || null,
        allocatedBytesPerCall,
      };
process.stdout.write(JSON.stringify({ ...result, memory }));

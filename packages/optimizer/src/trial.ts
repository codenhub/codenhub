import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

import { measureTrial } from "./measure-trial.ts";
import { policy } from "./policy.ts";

const [file, fixturePath, index, batches] = process.argv.slice(2);
const fixtureUrl = pathToFileURL(fixturePath).href;
async function run() {
  const trial = await measureTrial({
    moduleUrl: pathToFileURL(file).href,
    fixtureUrl,
    index: Number(index),
    warmup: policy.warmup,
    batch: policy.batch,
    batches: Number(batches),
    cachedImports: policy.cachedImports,
  });
  if (!trial) {
    process.exit(2);
  }
  const fingerprint = createHash("sha256").update(trial.inspected).digest("hex");
  return { sample: trial.sample, fingerprint };
}

function retainedHeap() {
  global.gc?.();
  return process.memoryUsage().heapUsed;
}

// Only a separate probe enables explicit collection. Keep it out of the timing pairs.
await import(fixtureUrl);
const startHeap = global.gc ? retainedHeap() : undefined;
const result = await run();
const memory =
  startHeap === undefined
    ? null
    : {
        retainedHeapBytes: retainedHeap() - startHeap,
        peakRssBytes: process.resourceUsage().maxRSS * 1024 || null,
      };
process.stdout.write(JSON.stringify({ ...result, memory }));

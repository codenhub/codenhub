import { median, policy, type Pair, type Sample } from "./policy.ts";

export interface Memory {
  peakRssBytes: number | null;
  retainedHeapBytes: number | null;
}

function summarize(samples: Sample[]) {
  function resolved(key: keyof Sample) {
    const times = samples.map((sample) => sample[key] ?? 0);
    return times.length && times.every((value) => Number.isFinite(value) && value > 0) ? median(times) : null;
  }
  return {
    startup: resolved("startup"),
    throughFirstUse: resolved("throughFirstUse"),
    cachedImport: resolved("cachedImport"),
  };
}

export function diagnostics(
  batches: number,
  baseline: Sample[],
  comparison: Pair[],
  memory: { before: Memory | null; after: Memory | null },
) {
  const paired = comparison.length === policy.pairs;
  return {
    batches,
    calls: batches * policy.batch,
    cachedImports: policy.cachedImports,
    before: summarize(paired ? comparison.map((pair) => pair.baseline) : baseline),
    after: paired ? summarize(comparison.map((pair) => pair.candidate)) : null,
    memory,
  };
}

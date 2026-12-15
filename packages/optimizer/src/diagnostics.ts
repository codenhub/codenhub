import { median, policy, type Pair, type Sample } from "./policy.ts";

export interface Memory {
  peakRssBytes: number | null;
  retainedHeapBytes: number | null;
  /** Warmed steady-state heap bytes allocated per call. Only Node.js reports it. */
  allocatedBytesPerCall?: number | null;
}

/** Where a run took place. Pass it when the caller knows the runtime. */
export interface Runtime {
  name: string;
  version: string;
  engine: string | null;
  platform: string;
  arch: string;
  cpu: string | null;
  cores: number;
}

function summarize(samples: Sample[], fallbackCachedImport?: number | null) {
  function resolved(key: keyof Sample) {
    const times = samples.map((sample) => sample[key] ?? 0);
    return times.length && times.every((value) => Number.isFinite(value) && value > 0) ? median(times) : null;
  }
  const cachedImport =
    resolved("cachedImport") ??
    (typeof fallbackCachedImport === "number" && Number.isFinite(fallbackCachedImport) && fallbackCachedImport > 0
      ? fallbackCachedImport
      : null);
  return {
    startup: resolved("startup"),
    throughFirstUse: resolved("throughFirstUse"),
    cachedImport,
  };
}

// Report a missing or malformed measurement as unavailable, never as a number.
function measured(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalize(memory: Memory | null): Required<Memory> | null {
  return memory
    ? {
        peakRssBytes: measured(memory.peakRssBytes),
        retainedHeapBytes: measured(memory.retainedHeapBytes),
        allocatedBytesPerCall: measured(memory.allocatedBytesPerCall),
      }
    : null;
}

export function diagnostics(
  batches: number,
  baseline: Sample[],
  comparison: Pair[],
  memory: { before: Memory | null; after: Memory | null },
  runtime: Runtime | null = null,
  cachedImport?: { before: number | null; after: number | null },
) {
  const paired = comparison.length === policy.pairs;
  return {
    batches,
    calls: batches * policy.batch,
    cachedImports: policy.cachedImports,
    before: summarize(paired ? comparison.map((pair) => pair.baseline) : baseline, cachedImport?.before),
    after: paired
      ? summarize(
          comparison.map((pair) => pair.candidate),
          cachedImport?.after,
        )
      : null,
    memory: { before: normalize(memory.before), after: normalize(memory.after) },
    // Everything a rerun has to hold fixed to reproduce these numbers and the decision.
    reproducibility: {
      runtime,
      pairs: policy.pairs,
      observed: paired ? comparison.length : baseline.length,
      warmup: policy.warmup,
      batch: policy.batch,
      seed: policy.seed,
      resamples: policy.resamples,
      allocationRounds: policy.allocationRounds,
    },
  };
}

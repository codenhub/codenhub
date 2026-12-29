export interface Sample {
  startup: number;
  firstUse: number;
  perCall: number;
  throughFirstUse?: number;
  cachedImport?: number;
}

export interface Pair {
  baseline: Sample;
  candidate: Sample;
}

export interface Budget {
  frequency?: "frequent" | "occasional";
  calls?: number;
  /** Maximum increases in milliseconds. Omission prevents a latency claim. */
  startup?: number;
  firstUse?: number;
}

export const policy = {
  pairs: 30,
  seed: 1034,
  resamples: 2000,
  warmup: 5000,
  batch: 10000,
  targetMs: 20,
  maxBatches: 100,
  cachedImports: 2048,
  allocationRounds: 7,
  /** How ./paired-trial.ts alternates two builds in one process. */
  slice: { rounds: 60, ms: 1, minCalls: 5, maxCalls: 20_000, warmupCalls: 20_000, warmupMs: 100, warmupSliceMs: 4 },
  frequent: 0.02,
  occasional: 0.05,
  margin: 2,
  units: "ms",
} as const;

export function batchesFor(perCall: number): number {
  if (!Number.isFinite(perCall) || perCall <= 0) {
    return policy.maxBatches;
  }
  return Math.max(1, Math.min(policy.maxBatches, Math.ceil(policy.targetMs / (policy.batch * perCall))));
}

export function median(values: number[]) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return (values[middle] + values[values.length - 1 - middle]) / 2;
}

// Resample whole pairs. The same seed gives each statistic exactly the same draws.
function estimate(values: number[]) {
  let state: number = policy.seed;
  const samples = Array.from({ length: policy.resamples }, () => {
    const draw = values.map(() => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return values[Math.floor((state / 2 ** 32) * values.length)];
    });
    return median(draw);
  }).sort((a, b) => a - b);
  return {
    median: median(values),
    lower: samples[Math.floor(samples.length * 0.025)],
    upper: samples[Math.ceil(samples.length * 0.975) - 1],
  };
}

function elapsed(sample: Sample) {
  return sample.throughFirstUse ?? sample.startup + sample.firstUse;
}

function summarize(pairs: Pair[]) {
  // Older replays only recorded the operation. Keep a zero timer unresolved
  // even if preparing the operation took measurable time.
  function value(sample: Sample, key: "startup" | "firstUse" | "perCall") {
    return key === "firstUse" && sample.firstUse > 0 ? elapsed(sample) - sample.startup : sample[key];
  }
  function phase(key: "startup" | "firstUse" | "perCall") {
    // Browser timers can round one short phase to zero while resolving the other two.
    if (
      !pairs.every(({ baseline, candidate }) =>
        [value(baseline, key), value(candidate, key)].every((time) => Number.isFinite(time) && time > 0),
      )
    ) {
      return null;
    }
    return {
      baseline: median(pairs.map((pair) => value(pair.baseline, key))),
      candidate: median(pairs.map((pair) => value(pair.candidate, key))),
      delta: estimate(pairs.map((pair) => value(pair.candidate, key) - value(pair.baseline, key))),
      relative: estimate(pairs.map((pair) => value(pair.candidate, key) / value(pair.baseline, key) - 1)),
    };
  }
  const startup = phase("startup");
  const firstUse = phase("firstUse");
  return {
    startup,
    firstUse,
    perCall: phase("perCall"),
    saved:
      startup && firstUse
        ? estimate(pairs.map(({ baseline, candidate }) => elapsed(baseline) - elapsed(candidate)))
        : null,
  };
}

export interface Evidence {
  calibration: Pair[];
  comparison: Pair[];
  budget: Budget;
  contract: "passed" | "failed" | "unverified";
  deltas: number[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A non-finite timing still counts as an unresolved timer. A value of the wrong type cannot be replayed.
export function isSample(value: unknown): value is Sample {
  return (
    isRecord(value) &&
    ["startup", "firstUse", "perCall"].every((key) => typeof value[key] === "number") &&
    ["throughFirstUse", "cachedImport"].every((key) => value[key] === undefined || typeof value[key] === "number")
  );
}

function isPairs(value: unknown) {
  return (
    Array.isArray(value) && value.every((pair) => isRecord(pair) && isSample(pair.baseline) && isSample(pair.candidate))
  );
}

/** Accept only limits a fixture declared. A malformed limit is never replaced by a default. */
function isBudget(value: unknown) {
  if (!isRecord(value)) {
    return false;
  }
  const { frequency, calls, startup, firstUse } = value;
  const limit = (time: unknown) =>
    time === undefined || (typeof time === "number" && Number.isFinite(time) && time >= 0);
  return (
    (frequency === undefined || frequency === "frequent" || frequency === "occasional") &&
    (calls === undefined || (Number.isSafeInteger(calls) && (calls as number) > 0)) &&
    limit(startup) &&
    limit(firstUse)
  );
}

/** Replay an advisory comparison. Absent checks, budgets or calibration cannot produce a win. */
export function decide({ calibration, comparison, budget, contract, deltas }: Evidence) {
  if (contract === "failed") {
    return { outcome: "reject", reason: "Contract violation." };
  }
  // Replays read saved JSON. Refuse evidence that does not have the recorded shape.
  if (
    (contract !== "passed" && contract !== "unverified") ||
    !isPairs(calibration) ||
    !isPairs(comparison) ||
    !Array.isArray(deltas) ||
    !deltas.every((delta) => Number.isFinite(delta))
  ) {
    return { outcome: "inconclusive", reason: "Invalid evidence." };
  }
  if (!isBudget(budget)) {
    return { outcome: "inconclusive", reason: "Invalid budget." };
  }
  if (comparison.length !== policy.pairs || calibration.length !== policy.pairs) {
    return { outcome: "inconclusive", reason: "Missing timing pairs." };
  }
  const control = summarize(calibration);
  const result = summarize(comparison);
  const limit = budget.frequency === "occasional" && budget.calls !== undefined ? policy.occasional : policy.frequent;
  const phases = [
    { key: "perCall", control: control.perCall?.relative, change: result.perCall?.relative, limit },
    { key: "startup", control: control.startup?.delta, change: result.startup?.delta, limit: budget.startup },
    { key: "firstUse", control: control.firstUse?.delta, change: result.firstUse?.delta, limit: budget.firstUse },
  ];
  const calibrated = phases.every(
    ({ control, limit }) => control && limit !== undefined && control.upper <= limit && control.lower >= -limit,
  );
  const cost = calibrated && result.perCall ? result.perCall.delta.upper : null;
  const saving = control.saved && result.saved ? result.saved.lower : null;
  const breakEven = cost !== null && cost > 0 && saving !== null ? Math.max(0, saving) / cost : null;
  const coversMargin =
    cost !== null &&
    saving !== null &&
    budget.calls !== undefined &&
    saving > 0 &&
    saving >= policy.margin * budget.calls * cost;
  const verdict = (outcome: string, reason: string) => ({
    outcome,
    reason,
    control,
    result,
    breakEven,
    coversMargin,
    limit,
  });
  let missing: string | undefined;
  let slower = false;
  for (const phase of phases) {
    if (!phase.change || !phase.control) {
      missing ??= `Unresolved timer for ${phase.key}.`;
      continue;
    }
    if (phase.limit === undefined) {
      missing ??= `Missing ${phase.key} budget.`;
      continue;
    }
    if (phase.control.upper > phase.limit || phase.control.lower < -phase.limit) {
      missing ??= `Identical builds too noisy for ${phase.key}.`;
      continue;
    }
    if (phase.change.lower > phase.limit) {
      return verdict("reject", `${phase.key} exceeds budget.`);
    }
    if (phase.change.upper > phase.limit) {
      missing ??= `${phase.key} interval crosses budget.`;
    }
    if (phase.change.lower > 0) {
      slower = true;
    }
  }
  if (missing || contract !== "passed") {
    return verdict("inconclusive", missing ?? "Contract checks incomplete.");
  }
  const smaller = deltas.some((delta) => delta < 0);
  const fasterPerCall = Boolean(result.perCall && result.perCall.relative.upper < 0);
  if (!smaller && !fasterPerCall) {
    return verdict("no improvement", "No smaller consumer bundle.");
  }
  if (smaller && result.perCall && result.perCall.relative.lower > 0 && !coversMargin) {
    return verdict("review", "Recurring cost lacks a demonstrated 2x saving. Withhold recommendation.");
  }
  if (slower || deltas.some((delta) => delta > 0)) {
    return verdict(
      "review",
      smaller
        ? "A required workload slowed or another bundle grew."
        : "Faster with a larger bundle or another slower phase.",
    );
  }
  return verdict(
    "recommend",
    smaller
      ? "Smaller with verified contracts and calibrated timings."
      : "Faster with verified contracts and calibrated timings.",
  );
}

import { describe, expect, it } from "vitest";

import { decide, policy, type Evidence, type Pair } from "./policy.ts";

function samples(extra: number, startup = 1): Pair[] {
  return Array.from({ length: policy.pairs }, () => ({
    baseline: { startup: 2, firstUse: 1, perCall: 0.01 },
    candidate: { startup, firstUse: 1, perCall: 0.01 * (1 + extra) },
  }));
}

const evidence: Evidence = {
  comparison: samples(0),
  calibration: samples(0, 2),
  contract: "passed",
  budget: { startup: 0.1, firstUse: 0.1, calls: 1000 },
  deltas: [-100],
};

describe("replaying a comparison", () => {
  it("counts deferred setup through the first result even when the operation itself is fast", () => {
    const replay = structuredClone(evidence);
    for (const pair of replay.comparison) {
      pair.baseline.throughFirstUse = 3;
      pair.candidate.throughFirstUse = 8;
    }
    expect(decide(replay)).toMatchObject({
      outcome: "reject",
      reason: "firstUse exceeds budget.",
      result: { saved: { median: -5 } },
      coversMargin: false,
    });
  });
  it.each(["startup", "firstUse", "perCall"] as const)("withholds trade-offs on noisy %s controls", (key) => {
    const calibration = samples(0, 2);
    for (const pair of calibration) {
      pair.candidate[key] *= 1.5;
    }
    expect(decide({ ...evidence, calibration, comparison: samples(0.01) })).toMatchObject({
      outcome: "inconclusive",
      breakEven: null,
      coversMargin: false,
    });
  });
  it.each(["calibration", "comparison"] as const)(
    "keeps a confirmed slowdown when first use is unresolved in %s",
    (side) => {
      const replay = structuredClone(evidence);
      replay[side][0].baseline.firstUse = 0;
      expect(decide(replay)).toMatchObject({
        outcome: "inconclusive",
        reason: "Unresolved timer for firstUse.",
        breakEven: null,
        coversMargin: false,
      });
      for (const pair of replay.comparison) {
        pair.candidate.perCall = pair.baseline.perCall * 2;
      }
      expect(decide(replay)).toMatchObject({
        outcome: "reject",
        reason: "perCall exceeds budget.",
        breakEven: null,
        [side === "comparison" ? "result" : "control"]: { firstUse: null },
      });
    },
  );
  it("still rejects excessive startup when steady state is below resolution", () => {
    const comparison = samples(0, 4);
    comparison[0].candidate.perCall = 0;
    expect(decide({ ...evidence, comparison })).toMatchObject({
      outcome: "reject",
      reason: "startup exceeds budget.",
      breakEven: null,
    });
  });
  it("requires an actual saving and flags growth elsewhere", () => {
    expect(decide(evidence).outcome).toBe("recommend");
    expect(decide({ ...evidence, deltas: [0] }).outcome).toBe("no improvement");
    expect(decide({ ...evidence, deltas: [-1, 1] }).outcome).toBe("review");
    expect(decide({ ...evidence, contract: "unverified" }).outcome).toBe("inconclusive");
  });
  it("recommends a calibrated perCall speedup with no growth and reviews one that grows a bundle", () => {
    const faster = samples(-0.15, 2);
    expect(decide({ ...evidence, comparison: faster, deltas: [0] })).toMatchObject({
      outcome: "recommend",
      reason: "Faster with verified contracts and calibrated timings.",
    });
    expect(decide({ ...evidence, comparison: faster, deltas: [16] })).toMatchObject({
      outcome: "review",
      reason: "Faster with a larger bundle or another slower phase.",
    });
  });
  it.each([
    ["a non-numeric timing", { comparison: [{ ...evidence.comparison[0], candidate: { startup: "1" } }] }],
    ["a missing side", { calibration: [{ baseline: evidence.calibration[0].baseline }] }],
    ["a non-finite size delta", { deltas: [Number.NaN] }],
    ["an unknown contract", { contract: "skipped" }],
  ])("refuses to replay %s", (_, change) => {
    expect(decide({ ...evidence, ...change } as unknown as Evidence)).toEqual({
      outcome: "inconclusive",
      reason: "Invalid evidence.",
    });
  });
  it.each([
    ["a negative startup limit", { startup: -1 }],
    ["an infinite first-use limit", { firstUse: Number.POSITIVE_INFINITY }],
    ["a fractional call count", { calls: 1.5 }],
    ["zero calls", { calls: 0 }],
    ["an unknown frequency", { frequency: "rare" }],
  ])("never replaces %s with a default", (_, change) => {
    expect(decide({ ...evidence, budget: { ...evidence.budget, ...change } } as Evidence)).toEqual({
      outcome: "inconclusive",
      reason: "Invalid budget.",
    });
  });
  it("accepts a zero budget as no increase allowed", () => {
    expect(decide({ ...evidence, comparison: samples(0, 4), budget: { ...evidence.budget, startup: 0 } }).outcome).toBe(
      "reject",
    );
  });
  it("rejects a broken guarantee even without timings", () => {
    expect(decide({ ...evidence, contract: "failed", comparison: [] }).outcome).toBe("reject");
  });
  it("requires calibration and rejects confirmed overruns only on calibrated phases", () => {
    const slower = { ...evidence, comparison: samples(0.04) };
    expect(decide(slower).outcome).toBe("reject");
    expect(decide({ ...slower, calibration: samples(0.03, 2) }).outcome).toBe("inconclusive");
    expect(decide({ ...slower, budget: { ...evidence.budget, frequency: "occasional" } }).outcome).toBe("review");
    expect(decide({ ...slower, budget: { frequency: "occasional" } }).outcome).toBe("reject");
  });
  it("requires a conservative margin and keeps slower trade-offs for review", () => {
    const within = { ...evidence, comparison: samples(0.01) };
    expect(decide(within)).toMatchObject({ outcome: "review", coversMargin: true });
    expect(decide({ ...within, budget: { ...within.budget, calls: 1000000 } })).toMatchObject({
      outcome: "review",
      coversMargin: false,
    });
  });
  it("replays an uncertain interval from saved pairs and refuses a zero baseline", () => {
    const noisy = { ...evidence, comparison: [...samples(0).slice(15), ...samples(0.06).slice(15)] };
    expect(decide(noisy)).toEqual(decide(JSON.parse(JSON.stringify(noisy))));
    expect(decide(noisy).outcome).toBe("inconclusive");
    noisy.comparison[0].baseline.perCall = 0;
    expect(decide(noisy).outcome).toBe("inconclusive");
  });
});

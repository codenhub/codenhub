import { expect, it } from "vitest";

import { diagnostics, type Memory } from "./diagnostics.ts";
import { policy } from "./policy.ts";

it("reports a missing or malformed memory field as unavailable", () => {
  const browser: Memory = { peakRssBytes: null, retainedHeapBytes: 12 };
  const malformed = { peakRssBytes: Number.NaN, retainedHeapBytes: "1", allocatedBytesPerCall: 8 } as unknown as Memory;
  const report = diagnostics(1, [{ startup: 1, firstUse: 1, perCall: 1 }], [], { before: browser, after: malformed });
  expect(report.memory).toEqual({
    before: { peakRssBytes: null, retainedHeapBytes: 12, allocatedBytesPerCall: null },
    after: { peakRssBytes: null, retainedHeapBytes: null, allocatedBytesPerCall: 8 },
  });
  expect(report.reproducibility).toMatchObject({ runtime: null, observed: 1, seed: policy.seed, pairs: policy.pairs });
});

it("uses probe cachedImport timings when timing samples omit cached imports", () => {
  const sample = { startup: 1, firstUse: 1, perCall: 1, throughFirstUse: 2 };
  const pairs = Array.from({ length: policy.pairs }, () => ({ baseline: sample, candidate: sample }));
  const report = diagnostics(1, [], pairs, { before: null, after: null }, null, { before: 0.004, after: 0.005 });
  expect(report.before.cachedImport).toBe(0.004);
  expect(report.after?.cachedImport).toBe(0.005);
});

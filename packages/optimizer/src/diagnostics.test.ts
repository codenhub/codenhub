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

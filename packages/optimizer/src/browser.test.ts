import { expect, it } from "vitest";

import { measureEngine, observe, type BrowserCase } from "./browser.ts";
import { policy } from "./policy.ts";

const item: BrowserCase = {
  fixture: {
    entry: ".",
    names: ["check"],
    id: "valid",
    budget: {},
    prepare: () => {
      throw new Error("Only browsers prepare fixtures.");
    },
  },
  index: 0,
  before: "original",
  after: "alternative",
};

const observed = { sample: { startup: 2, firstUse: 1, perCall: 0.01 }, fingerprint: "same" };

it("reports identical bundles as baseline measurements, including unresolved browser timers", async () => {
  const [result] = await measureEngine("webkit", "source", [{ ...item, after: item.before }], [0], async () => ({
    version: "test",
    results: [{ ...observed, sample: { ...observed.sample, firstUse: 0 } }],
  }));
  expect(result).toMatchObject({
    engine: "webkit",
    observed: { startup: 2, firstUse: null, perCall: 0.01 },
    outcome: "no improvement",
    comparison: [],
  });
  expect(result.baseline).toHaveLength(policy.pairs);
  expect(JSON.stringify(result)).not.toContain("fingerprint");
});

it("calibrates before alternating whole suites and keeps each workload's failures separate", async () => {
  const order: string[] = [];
  const [fast, broken, missing] = await measureEngine("chromium", "source", [item, item, item], [-10], async (side) => {
    order.push(side);
    const changed = side === "after";
    return {
      version: "test",
      results: [
        changed ? { ...observed, sample: { ...observed.sample, startup: 1 } } : observed,
        changed ? { ...observed, fingerprint: "different" } : observed,
        "unavailable",
      ],
    };
  });
  expect(order.slice(0, policy.pairs * 2).every((side) => side === "before")).toBe(true);
  expect(order.slice(policy.pairs * 2 + 1, policy.pairs * 2 + 5)).toEqual(["before", "after", "after", "before"]);
  expect(order.slice(-2)).toEqual(["before", "after"]);
  expect(fast.calibration).toHaveLength(policy.pairs);
  expect(fast.comparison).toHaveLength(policy.pairs);
  expect(fast.diagnostics?.batches).toBe(1);
  expect(fast.diagnostics?.before.cachedImport).toBeNull();
  expect(fast).toMatchObject({ outcome: "inconclusive", measured: { before: { startup: 2 }, after: { startup: 1 } } });
  expect(broken.outcome).toBe("reject");
  expect(missing.outcome).toBe("inconclusive");
});

it("selects repeat counts from one original pilot and keeps them fixed for both sides", async () => {
  const counts: number[] = [];
  const [result] = await measureEngine("firefox", "source", [item], [-10], async (side, batches) => {
    counts.push(batches?.[0] ?? 1);
    const sample = { ...observed.sample, perCall: side === "after" ? 0.1 : 0, cachedImport: 0, throughFirstUse: 3 };
    return { version: "test", results: [{ ...observed, sample }] };
  });
  expect(counts).toHaveLength(1 + policy.pairs * 4);
  expect(counts[0]).toBe(1);
  expect(new Set(counts.slice(1))).toEqual(new Set([policy.maxBatches]));
  expect(result.diagnostics?.before.throughFirstUse).toBe(3);
  expect(result.diagnostics?.after?.cachedImport).toBeNull();
});

it("keeps a finished observation when the engine fails to close its page", async () => {
  const sample = { startup: 1, firstUse: 1, perCall: 0.01 };
  const page = {
    route: async () => {},
    evaluate: async (_fn: unknown, arg: unknown) =>
      typeof arg === "object" && arg !== null && "index" in arg
        ? { sample, inspected: "[]" }
        : { moduleUrl: "blob:m", fixtureUrl: "blob:f" },
    close: async () => {
      // Firefox with Playwright 1.63.0 on Windows, while removing the page's context.
      throw new Error("page.close: Protocol error (Browser.removeBrowserContext)");
    },
  };
  const browser = { newPage: async () => page } as unknown as Parameters<typeof observe>[0];
  await expect(observe(browser, "source", 0, "code", 1, false)).resolves.toMatchObject({ sample });
});

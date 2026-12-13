import { describe, expect, it } from "vitest";

import { measure, readCases } from "./measure.ts";
import { runFrisket } from "./tools.ts";

describe.each(readCases())("breakage: $name", (item) => {
  it("keeps every rule an element of its pages matches", async () => {
    const result = await measure(item, await runFrisket(item));

    expect(result.needed).toBeGreaterThan(0);
    expect(result.lost).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";

import { settleAll } from "./settle";

describe("settleAll", () => {
  it("resolves when every call resolves", async () => {
    await expect(settleAll([Promise.resolve(1), Promise.resolve()])).resolves.toBeUndefined();
  });

  it("rejects with the first failure in call order, after the calls after it have settled", async () => {
    const first = new Error("first");
    let finished = false;
    const slow = new Promise<void>((resolve) => {
      setTimeout(() => {
        finished = true;
        resolve();
      }, 10);
    });

    await expect(settleAll([Promise.reject(first), slow, Promise.reject(new Error("second"))])).rejects.toBe(first);
    expect(finished).toBe(true);
  });
});

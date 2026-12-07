import { inspect } from "node:util";

import { describe, expect, it } from "vitest";

import { createStore, memoryDriver, type StandardSchemaV1, type StoreDriver } from "../../src/index";

// Placed in every key and value a caller or a stored record controls; no error may repeat it.
const MARKER = "LEAKMARKERq7Zx";

/** Everything an error shows a log: its message, its name, and Node's rendering of it with its cause. */
async function shown(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const own = error as Error;
    return [own.name, own.message, inspect(error, { depth: 5 })].join("\n");
  }
  throw new Error("fulfilled");
}

/** A driver holding one stored text under every key. */
function holding(text: string): StoreDriver {
  const driver = memoryDriver();
  return { ...driver, get: () => text };
}

describe("stored data never reaches an error", () => {
  it("leaves out text that is not JSON", async () => {
    const values = createStore({ driver: holding(`{"broken": "${MARKER}`) });
    expect(await shown(values.get(`user-${MARKER}`))).not.toContain(MARKER);
  });

  it("leaves out a value the schema rejects, and the schema's issues", async () => {
    const schema: StandardSchemaV1<unknown, number> = {
      "~standard": {
        version: 1,
        vendor: "leaks",
        validate: (value) => ({ issues: [{ message: `got ${JSON.stringify(value)}`, path: [MARKER] }] }),
      },
    };
    const values = createStore({ driver: holding(JSON.stringify({ [MARKER]: MARKER })), schema });
    expect(await shown(values.get(`user-${MARKER}`))).not.toContain(MARKER);
  });
});

describe("caller input never reaches a TypeError", () => {
  const values = createStore({ driver: memoryDriver() });

  it.each([
    ["a value JSON cannot hold", () => values.set("key", { [`${MARKER} member`]: new Date(0), MARKER: () => MARKER })],
    ["a value JSON cannot hold, under an identifier", () => values.set("key", { nested: [MARKER, 1n] })],
    ["a key that is too long", () => values.set(MARKER.repeat(100), MARKER)],
    ["a key with a lone surrogate", () => values.get(`${MARKER}\ud800`)],
    ["an unknown option", async () => createStore({ driver: memoryDriver(), [`${MARKER} name`]: 1 } as never)],
  ])("%s", async (_, call) => {
    expect(await shown(call())).not.toContain(MARKER);
  });
});

describe("a backend failure keeps the backend's own error as the cause", () => {
  it("shows the cause, which is the backend's to word", async () => {
    const failing: StoreDriver = { ...memoryDriver(), set: () => Promise.reject(new Error("disk on fire")) };
    const text = await shown(createStore({ driver: failing }).set(`user-${MARKER}`, MARKER));
    expect(text).toContain("disk on fire");
    expect(text).not.toContain(MARKER);
  });
});

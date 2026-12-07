import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import * as store from "../../src/index";
import { fileSystemDriver } from "../../src/node";
import { runScenario, scenarios, type DriverUnderTest } from "../scenarios";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const DRIVERS: Readonly<Record<string, () => Promise<DriverUnderTest>>> = {
  memory: async () => {
    const backend = store.memoryDriver();
    // A copy is a new driver object over the same map, as reopening a persistent backend gives.
    return { open: () => ({ ...backend }), longestKey: 512 };
  },
  fileSystem: async () => {
    const directory = await mkdtemp(join(tmpdir(), "store-scenario-"));
    directories.push(directory);
    // A file name holds 255 bytes: the `p:` prefix encodes as `p%3a` and the extension is `.json`.
    return { open: () => fileSystemDriver({ directory }), longestKey: 248 };
  },
};

describe.each(Object.keys(DRIVERS))("the %s driver on Node.js", (driverName) => {
  it.each(Object.keys(scenarios))("%s", async (name) => {
    const driver = await (DRIVERS[driverName] as () => Promise<DriverUnderTest>)();
    expect(await runScenario(store, driver, name)).toBe("ok");
  });
});

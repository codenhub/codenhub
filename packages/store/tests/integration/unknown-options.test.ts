import { describe, expect, it } from "vitest";

import {
  cloudflareKvDriver,
  createStore,
  durableObjectDriver,
  indexedDbDriver,
  memoryDriver,
  webStorageDriver,
} from "../../src/index";
import { fileSystemDriver } from "../../src/node";

const CALLS: readonly [string, string, () => unknown][] = [
  ["createStore", "prefx", () => createStore({ driver: memoryDriver(), prefx: "a:" } as never)],
  ["webStorageDriver", "storge", () => webStorageDriver({ storge: undefined } as never)],
  ["indexedDbDriver", "databse", () => indexedDbDriver({ databse: "a" } as never)],
  ["cloudflareKvDriver", "namespce", () => cloudflareKvDriver({ namespace: {}, namespce: {} } as never)],
  ["durableObjectDriver", "storge", () => durableObjectDriver({ storage: {}, storge: {} } as never)],
  ["fileSystemDriver", "dir", () => fileSystemDriver({ directory: "a", dir: "b" } as never)],
];

describe("an unknown option", () => {
  it.each(CALLS)("%s should throw a TypeError naming %s", (functionName, member, call) => {
    expect(call).toThrow(new TypeError(`${functionName}: options.${member} is not an option.`));
  });

  it("still lets a documented option be undefined", () => {
    expect(() => createStore({ driver: memoryDriver(), prefix: undefined })).not.toThrow();
    expect(() => webStorageDriver({ storage: undefined })).not.toThrow();
    expect(() => indexedDbDriver({ database: undefined })).not.toThrow();
  });
});

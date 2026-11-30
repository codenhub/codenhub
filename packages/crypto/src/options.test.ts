import { describe, expect, it } from "vitest";

import { DEFAULT_COST, DEFAULT_LIMITS, OWASP_CONFIGURATIONS, readOptions } from "./options";
import type { PasswordHasherOptions } from "./types";

const OWASP_MESSAGE =
  "memory and passes must meet one of OWASP's configurations: 47104 KiB with 1, 19456 KiB with 2, 12288 KiB with 3, 9216 KiB with 4, 7168 KiB with 5";

describe("readOptions", () => {
  it("defaults to OWASP's first configuration and the documented limits", () => {
    expect(DEFAULT_COST).toEqual({ memory: 19_456, passes: 2, parallelism: 1 });
    expect(DEFAULT_LIMITS).toEqual({ maxMemory: 65_536, maxPasses: 10, maxParallelism: 16, maxPasswordBytes: 1024 });
    expect(readOptions(undefined)).toEqual({ cost: DEFAULT_COST, limits: DEFAULT_LIMITS });
  });

  it.each(OWASP_CONFIGURATIONS)("accepts OWASP's configuration of %i KiB and %i passes", (memory, passes) => {
    expect(readOptions({ memory, passes }).cost).toEqual({ memory, passes, parallelism: 1 });
  });

  it.each([
    [7168, 1],
    [19_455, 2],
    [12_288, 2],
    [47_103, 1],
    [7167, 10],
  ])("refuses %i KiB with %i passes, which meets no OWASP configuration", (memory, passes) => {
    expect(() => readOptions({ memory, passes })).toThrow(new TypeError(OWASP_MESSAGE));
  });

  it("accepts more memory with fewer passes when a configuration allows it", () => {
    expect(readOptions({ memory: 65_536, passes: 1 }).cost.memory).toBe(65_536);
  });

  it.each([
    [{ memory: 19_456.5 }, "memory must be an integer from 1 to 4294967295"],
    [{ passes: 0 }, "passes must be an integer from 1 to 4294967295"],
    [{ passes: Number.NaN }, "passes must be an integer from 1 to 4294967295"],
    [{ parallelism: "2" }, "parallelism must be an integer from 1 to 16777215"],
    [{ memory: Infinity }, "memory must be an integer from 1 to 4294967295"],
    [{ limits: { maxMemory: -1 } }, "limits.maxMemory must be an integer from 1 to 4294967295"],
    [{ limits: [] }, "options.limits must be an object"],
    [
      { memoryKib: 65_536 },
      'options has an unknown option "memoryKib"; expected one of memory, passes, parallelism, limits',
    ],
    [
      { limits: { maxHashBytes: 64 } },
      'options.limits has an unknown option "maxHashBytes"; expected one of maxMemory, maxPasses, maxParallelism, maxPasswordBytes',
    ],
    [{ memory: 131_072 }, "memory is above limits.maxMemory, so the hasher could not check its own hashes"],
    [{ passes: 11 }, "passes is above limits.maxPasses, so the hasher could not check its own hashes"],
    [
      { parallelism: 17, memory: 65_536 },
      "parallelism is above limits.maxParallelism, so the hasher could not check its own hashes",
    ],
    [
      { memory: 47_104, passes: 1, parallelism: 6000, limits: { maxParallelism: 10_000, maxMemory: 100_000 } },
      "memory must be at least 8 KiB per lane",
    ],
  ] as [unknown, string][])("throws a TypeError for %j", (options, message) => {
    expect(() => readOptions(options as PasswordHasherOptions)).toThrow(new TypeError(message));
  });

  it("accepts a cost above the default limits when the limits are raised with it", () => {
    expect(readOptions({ memory: 131_072, limits: { maxMemory: 131_072 } }).limits.maxMemory).toBe(131_072);
  });

  it("refuses options that are not an object", () => {
    expect(() => readOptions(5 as PasswordHasherOptions)).toThrow(new TypeError("options must be an object"));
  });
});

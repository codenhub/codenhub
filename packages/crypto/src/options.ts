import { MAX_LANES, MAX_UINT32, type Cost, type HashBounds } from "./phc";
import type { PasswordHasherOptions } from "./types";

/**
 * OWASP's recommended Argon2id configurations, equal in strength, as memory in KiB and passes
 * (OWASP Password Storage Cheat Sheet). A new hash must meet at least one in both.
 */
export const OWASP_CONFIGURATIONS: readonly (readonly [memory: number, passes: number])[] = [
  [47_104, 1],
  [19_456, 2],
  [12_288, 3],
  [9216, 4],
  [7168, 5],
];

/** The cost of new hashes when no option says otherwise: OWASP's first configuration with one lane. */
export const DEFAULT_COST: Cost = { memory: 19_456, passes: 2, parallelism: 1 };

/** The bounds when no limit is given. */
export const DEFAULT_LIMITS: Settings["limits"] = {
  maxMemory: 65_536,
  maxPasses: 10,
  maxParallelism: 16,
  maxPasswordBytes: 1024,
};

/** Options after validation, with every default filled in. */
export interface Settings {
  readonly cost: Cost;
  readonly limits: HashBounds & { readonly maxPasswordBytes: number };
}

const OPTION_KEYS = new Set(["memory", "passes", "parallelism", "limits"]);
const LIMIT_KEYS = new Set(["maxMemory", "maxPasses", "maxParallelism", "maxPasswordBytes"]);

function readRecord(value: unknown, name: string, keys: Set<string>): Record<string, unknown> {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) {
      throw new TypeError(`${name} has an unknown option "${key}"; expected one of ${[...keys].join(", ")}`);
    }
  }
  return value as Record<string, unknown>;
}

function readInteger(value: unknown, name: string, fallback: number, maximum: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > maximum) {
    throw new TypeError(`${name} must be an integer from 1 to ${maximum}`);
  }
  return value;
}

const meetsOwasp = (cost: Cost): boolean =>
  OWASP_CONFIGURATIONS.some(([memory, passes]) => cost.memory >= memory && cost.passes >= passes);

/**
 * Validates hasher options. A mistake here is the caller's code, not untrusted input, so it throws.
 *
 * @throws {TypeError} On an unknown option, a value that is not a positive integer, a cost below every
 *   OWASP configuration, or a cost the limits would refuse to check.
 */
export function readOptions(options: PasswordHasherOptions | undefined): Settings {
  const given = readRecord(options, "options", OPTION_KEYS);
  const givenLimits = readRecord(given.limits, "options.limits", LIMIT_KEYS);
  const limits = {
    maxMemory: readInteger(givenLimits.maxMemory, "limits.maxMemory", DEFAULT_LIMITS.maxMemory, MAX_UINT32),
    maxPasses: readInteger(givenLimits.maxPasses, "limits.maxPasses", DEFAULT_LIMITS.maxPasses, MAX_UINT32),
    maxParallelism: readInteger(
      givenLimits.maxParallelism,
      "limits.maxParallelism",
      DEFAULT_LIMITS.maxParallelism,
      MAX_LANES,
    ),
    maxPasswordBytes: readInteger(
      givenLimits.maxPasswordBytes,
      "limits.maxPasswordBytes",
      DEFAULT_LIMITS.maxPasswordBytes,
      MAX_UINT32,
    ),
  };
  const cost = {
    memory: readInteger(given.memory, "memory", DEFAULT_COST.memory, MAX_UINT32),
    passes: readInteger(given.passes, "passes", DEFAULT_COST.passes, MAX_UINT32),
    parallelism: readInteger(given.parallelism, "parallelism", DEFAULT_COST.parallelism, MAX_LANES),
  };
  if (!meetsOwasp(cost)) {
    const listed = OWASP_CONFIGURATIONS.map(([memory, passes]) => `${memory} KiB with ${passes}`).join(", ");
    throw new TypeError(`memory and passes must meet one of OWASP's configurations: ${listed}`);
  }
  if (cost.memory < 8 * cost.parallelism) {
    throw new TypeError("memory must be at least 8 KiB per lane");
  }
  for (const [setting, limit] of [
    ["memory", "maxMemory"],
    ["passes", "maxPasses"],
    ["parallelism", "maxParallelism"],
  ] as const) {
    if (cost[setting] > limits[limit]) {
      throw new TypeError(`${setting} is above limits.${limit}, so the hasher could not check its own hashes`);
    }
  }
  return { cost: Object.freeze(cost), limits: Object.freeze(limits) };
}

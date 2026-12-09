import { settleAll } from "./drivers/settle";
import { StoreError, type StoreErrorCode } from "./errors";
import { checkTtl, expiresAfter, expiryOf, splitExpiry, withExpiry, type Stored } from "./expiry";
import { encodeJson } from "./json";
import { checkPrefix, fullKey, isAddressable } from "./keys";
import { readOptions } from "./options";
import { onKey, onKeys, onPrefix } from "./queue";
import type { StandardSchemaV1 } from "./standard-schema";
import type {
  MaybePromise,
  Store,
  StoreDriver,
  StoreEntriesResult,
  StoreGetManyResult,
  StoreInvalidReason,
  StoreInvalidValue,
  StoreOptions,
  StoreReadOptions,
  StoreSchemaOptions,
  StoreUpdater,
  StoreWriteOptions,
} from "./types";

/** A stored value as a bulk read finds it: its value, or why it can't be read. */
type Decoded = { readonly value: unknown } | { readonly invalid: StoreInvalidReason };

const OPTIONS = ["driver", "prefix", "schema", "ttl"];
const WRITE_OPTIONS = ["ttl"];
const READ_OPTIONS = ["skipInvalid"];
const DRIVER_METHODS = ["get", "set", "delete", "keys", "clear"] as const;
/** Hooks a driver may add to answer faster than the required methods can. */
const OPTIONAL_DRIVER_METHODS = ["getMany", "entries", "expiries"] as const;

/**
 * Creates a store: typed, validated access to the keys under one prefix of a driver.
 *
 * @remarks
 * Creating a store does no I/O. Values are stored as JSON text, so every driver reads back exactly
 * what was stored, and `set` refuses anything JSON would change. With a `schema`, every value read is
 * validated and the schema's output is returned, while `set` and `update` take the schema's input.
 *
 * @example
 * ```ts
 * import { createStore, indexedDbDriver } from "@codenhub/store";
 *
 * interface Draft {
 *   title: string;
 *   body: string;
 * }
 *
 * const drafts = createStore<Draft>({ driver: indexedDbDriver(), prefix: "draft:" });
 *
 * await drafts.set("42", { title: "Hello", body: "" });
 * const draft = await drafts.get("42");
 * ```
 *
 * @param options - The driver, an optional prefix, an optional schema, and an optional lifetime for values.
 * @returns The store.
 * @throws TypeError when an option is unknown, the driver lacks a method, the prefix is not a well-formed
 *   string shorter than 512 UTF-8 bytes, the schema is not a Standard Schema, or `ttl` is not a positive
 *   finite number.
 */
export function createStore<TSchema extends StandardSchemaV1>(
  options: StoreSchemaOptions<TSchema>,
): Store<StandardSchemaV1.InferOutput<TSchema>, StandardSchemaV1.InferInput<TSchema>>;
/**
 * Creates a store whose values are typed but not validated: a value read is trusted to be a `TValue`.
 *
 * @typeParam TValue - What every key holds.
 * @param options - The driver, an optional prefix, and an optional lifetime for values.
 * @returns The store.
 * @throws TypeError when an option is unknown, the driver lacks a method, the prefix is not a well-formed
 *   string shorter than 512 UTF-8 bytes, or `ttl` is not a positive finite number.
 */
export function createStore<TValue = unknown>(options: StoreOptions & { readonly schema?: undefined }): Store<TValue>;
export function createStore(options: StoreOptions & { readonly schema?: StandardSchemaV1 }): Store<unknown> {
  const read = readOptions(options, OPTIONS, "createStore");
  const driver = read.driver as StoreDriver;
  if (typeof driver !== "object" || driver === null) {
    throw new TypeError("createStore: options.driver must be a store driver.");
  }
  for (const method of DRIVER_METHODS) {
    if (typeof driver[method] !== "function") {
      throw new TypeError(`createStore: options.driver.${method} must be a function.`);
    }
  }
  for (const method of OPTIONAL_DRIVER_METHODS) {
    if (driver[method] !== undefined && typeof driver[method] !== "function") {
      throw new TypeError(`createStore: options.driver.${method} must be a function when present.`);
    }
  }
  // Only a missing prefix means none: a `null` from JavaScript is refused rather than widening the store to the whole backend.
  const prefix = read.prefix === undefined ? "" : read.prefix;
  checkPrefix(prefix, "createStore");
  const schema = read.schema as StandardSchemaV1 | undefined;
  const standard = schema === undefined ? undefined : readSchema(schema);
  const ttlOption = read.ttl;
  checkTtl(ttlOption, "createStore: options.ttl");
  const defaultTtl: number | undefined = ttlOption;

  /** The `ttl` a write's options give, or the store's. */
  const writeTtl = (options: StoreWriteOptions | undefined, method: string): number | undefined => {
    if (options === undefined) {
      return defaultTtl;
    }
    const { ttl } = readOptions(options, WRITE_OPTIONS, method);
    checkTtl(ttl, `${method}: options.ttl`);
    return ttl ?? defaultTtl;
  };

  /** Parses stored JSON and runs the schema, giving the value or why it can't be read. */
  async function parse(stored: Stored): Promise<Decoded> {
    let value: unknown;
    try {
      value = JSON.parse(stored.json);
    } catch {
      // The parser's message quotes the stored text, so it is never kept.
      return { invalid: "not_json" };
    }
    if (standard === undefined) {
      return { value };
    }
    let result: StandardSchemaV1.Result<unknown>;
    try {
      // Called on its object: a library may read `this` inside `validate`.
      result = await standard.validate(value);
    } catch {
      // A validator that throws instead of reporting issues may quote the value too.
      return { invalid: "schema" };
    }
    // Issue messages may quote the value, so they are never kept either.
    return result.issues === undefined ? { value: result.value } : { invalid: "schema" };
  }

  async function decode(stored: Stored | undefined): Promise<unknown> {
    return stored === undefined ? undefined : valueOf(await parse(stored));
  }

  const getText = (key: string): Promise<string | undefined> => drive(() => driver.get(key), "store.read_failed");

  /** Reads the text of several full keys: in one call when the driver has `getMany`, else one `get` each. */
  const getTexts = (keys: readonly string[]): Promise<readonly (string | undefined)[]> =>
    drive(async () => {
      if (driver.getMany === undefined) {
        return Promise.all(keys.map(async (key) => driver.get(key)));
      }
      const texts = await driver.getMany(keys);
      if (texts.length !== keys.length) {
        throw new TypeError("The driver's getMany returned a different number of values than keys.");
      }
      return texts;
    }, "store.read_failed");

  /** Reads `key`'s value and its expiry, or `undefined` when there is none or it has expired. */
  const getStored = async (key: string): Promise<Stored | undefined> => readStored(await getText(key));

  /** Decodes stored text for a bulk read, giving `undefined` when it is missing or has expired. */
  const decodeText = async (text: string | undefined): Promise<Decoded | undefined> => {
    if (text === undefined) {
      return undefined;
    }
    const stored = splitExpiry(text);
    if (stored === undefined) {
      return { invalid: "not_json" };
    }
    return isExpired(stored.expiresAt) ? undefined : parse(stored);
  };

  /** Whether a full key the driver listed is a key of this store. */
  const owns = (key: string): boolean =>
    // A driver may list a key outside the prefix, the bare prefix, or one other code wrote that no
    // store can name; none is a key of this store.
    key.length > prefix.length && key.startsWith(prefix) && isAddressable(key);

  const write = (key: string, json: string, expiresAt: number | undefined): Promise<void> =>
    drive(
      // Without an expiry, the driver is called as before expiry existed.
      () => (expiresAt === undefined ? driver.set(key, json) : driver.set(key, withExpiry(json, expiresAt), expiresAt)),
      "store.write_failed",
    );

  /** The full keys under the prefix whose values have expired; call it inside `onPrefix`. */
  const expiredKeys = async (listed: readonly string[]): Promise<string[]> => {
    if (driver.expiries !== undefined) {
      const expiries = await drive(
        async () => (await driver.expiries?.(prefix)) ?? new Map<string, number>(),
        "store.read_failed",
      );
      return listed.filter((key) => isExpired(expiries.get(key)));
    }
    // Without the driver's record of expiries, every value is read for its header.
    const texts = await Promise.all(listed.map(getText));
    return listed.filter((_, index) => {
      const text = texts[index];
      return text !== undefined && isExpired(expiryOf(text));
    });
  };

  /** The keys the driver lists under the prefix that this store can name. */
  const listOwn = async (): Promise<string[]> => {
    const found = await drive(() => driver.keys(prefix), "store.read_failed");
    return found.filter(owns);
  };

  const getMany = async (
    keys: readonly string[],
    options?: StoreReadOptions,
  ): Promise<unknown[] | StoreGetManyResult<unknown>> => {
    if (!Array.isArray(keys)) {
      throw new TypeError("getMany: keys must be an array.");
    }
    // Copied densely, so a hole is checked as a key and a change the caller makes while it waits is not seen.
    const asked: unknown[] = Array.from(keys);
    const targets = asked.map((key) => fullKey(prefix, key, "getMany"));
    const skip = skipInvalid(options, "getMany");
    if (targets.length === 0) {
      return skip ? { values: [], invalid: [] } : [];
    }
    // Only the reads hold the keys: a schema that reads one of them again would otherwise wait for itself.
    const texts = await onKeys(driver, targets, async () => getTexts(targets));
    const decoded = await Promise.all(texts.map(decodeText));
    if (!skip) {
      return decoded.map(valueOf);
    }
    const invalid: StoreInvalidValue[] = [];
    const reported = new Set<string>();
    const values = decoded.map((found, index) => {
      if (found === undefined || "value" in found) {
        return found?.value;
      }
      const key = targets[index].slice(prefix.length);
      if (!reported.has(key)) {
        reported.add(key);
        invalid.push({ key, reason: found.invalid });
      }
      return undefined;
    });
    return { values, invalid };
  };

  const entries = async (options?: StoreReadOptions): Promise<[string, unknown][] | StoreEntriesResult<unknown>> => {
    const skip = skipInvalid(options, "entries");
    const found = await onPrefix(driver, prefix, async (): Promise<(readonly [string, string])[]> => {
      if (driver.entries !== undefined) {
        const listed = await drive(async () => (await driver.entries?.(prefix)) ?? [], "store.read_failed");
        return listed.filter(([key]) => owns(key));
      }
      const keys = await listOwn();
      const texts = await getTexts(keys);
      // A key removed by other code between the listing and the read is left out.
      return keys.flatMap((key, index) => {
        const text = texts[index];
        return text === undefined ? [] : [[key, text] as const];
      });
    });
    // By UTF-16 code unit, as `keys()` sorts; the prefix is the same on every key, so full keys sort alike.
    const sorted = [...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const decoded = await Promise.all(
      sorted.map(async ([key, text]) => [key.slice(prefix.length), await decodeText(text)] as const),
    );
    const read: [string, unknown][] = [];
    const invalid: StoreInvalidValue[] = [];
    for (const [key, value] of decoded) {
      if (value === undefined) {
        continue;
      }
      if ("value" in value) {
        read.push([key, value.value]);
      } else if (skip) {
        invalid.push({ key, reason: value.invalid });
      } else {
        throw new StoreError("store.invalid_value");
      }
    }
    return skip ? { entries: read, invalid } : read;
  };

  const store: Store<unknown> = {
    getMany: getMany as Store<unknown>["getMany"],
    entries: entries as Store<unknown>["entries"],
    async get(key) {
      const target = fullKey(prefix, key, "get");
      return onKey(driver, target, async () => decode(await getStored(target)));
    },
    async set(key, value, options) {
      const target = fullKey(prefix, key, "set");
      // Encoded before waiting, so a value changed after the call is stored as it was at the call.
      const text = encodeJson(value, "set");
      const ttl = writeTtl(options, "set");
      const expiresAt = ttl === undefined ? undefined : expiresAfter(ttl);
      return onKey(driver, target, () => write(target, text, expiresAt));
    },
    async has(key) {
      const target = fullKey(prefix, key, "has");
      return onKey(driver, target, async () => {
        const text = await getText(target);
        // A header this version does not read still means a value is there.
        return text !== undefined && !isExpired(expiryOf(text));
      });
    },
    async delete(key) {
      const target = fullKey(prefix, key, "delete");
      return onKey(driver, target, () => drive(() => driver.delete(target), "store.write_failed"));
    },
    async update(key, updater: StoreUpdater<unknown>, options) {
      const target = fullKey(prefix, key, "update");
      if (typeof updater !== "function") {
        throw new TypeError("update: updater must be a function.");
      }
      const ttl = writeTtl(options, "update");
      // Only a `ttl` the call names replaces the current expiry; the store's applies to a new value.
      const replaces = options?.ttl !== undefined;
      return onKey(driver, target, async () => {
        const current = await getStored(target);
        const next = await updater(await decode(current));
        if (next === undefined) {
          await drive(() => driver.delete(target), "store.write_failed");
        } else {
          const text = encodeJson(next, "update");
          let expiresAt: number | undefined;
          if (current !== undefined && !replaces) {
            ({ expiresAt } = current);
          } else if (ttl !== undefined) {
            expiresAt = expiresAfter(ttl);
          }
          await write(target, text, expiresAt);
        }
        return next;
      });
    },
    async keys() {
      const keys = await onPrefix(driver, prefix, async () => {
        const listed = await listOwn();
        const expired = new Set(await expiredKeys(listed));
        return listed.filter((key) => !expired.has(key)).map((key) => key.slice(prefix.length));
      });
      // The default order is by UTF-16 code unit, the same on every runtime.
      return keys.sort();
    },
    async clear() {
      await onPrefix(driver, prefix, () => drive(() => driver.clear(prefix), "store.write_failed"));
    },
    async removeExpired() {
      await onPrefix(driver, prefix, async () => {
        const expired = await expiredKeys(await listOwn());
        await drive(() => settleAll(expired.map(async (key) => driver.delete(key))), "store.write_failed");
      });
    },
  };
  return Object.freeze(store);
}

/**
 * Splits stored text into its JSON and expiry, giving `undefined` when there is none or it has expired.
 *
 * @throws {@link StoreError} `store.invalid_value` when the text starts with a header this version does not read.
 */
function readStored(text: string | undefined): Stored | undefined {
  if (text === undefined) {
    return undefined;
  }
  const stored = splitExpiry(text);
  if (stored === undefined) {
    throw new StoreError("store.invalid_value");
  }
  return isExpired(stored.expiresAt) ? undefined : stored;
}

/** The value a bulk read decoded, or `undefined` when there was none, rejecting on an invalid one. */
function valueOf(decoded: Decoded | undefined): unknown {
  if (decoded !== undefined && "invalid" in decoded) {
    throw new StoreError("store.invalid_value");
  }
  return decoded?.value;
}

/**
 * Reads the `skipInvalid` option of a bulk read.
 *
 * @throws TypeError when an option is unknown or `skipInvalid` is not a boolean.
 */
function skipInvalid(options: StoreReadOptions | undefined, method: string): boolean {
  if (options === undefined) {
    return false;
  }
  const { skipInvalid: skip } = readOptions(options, READ_OPTIONS, method);
  if (skip !== undefined && typeof skip !== "boolean") {
    throw new TypeError(`${method}: options.skipInvalid must be a boolean.`);
  }
  return skip === true;
}

/** Whether a value with this expiry has expired by now. */
function isExpired(expiresAt: number | undefined): boolean {
  return expiresAt !== undefined && expiresAt <= Date.now();
}

/**
 * Calls a driver method and turns whatever it throws into a {@link StoreError} with `code`, or with
 * `store.quota_exceeded` when a write failed because the backend is full.
 */
async function drive<T>(call: () => MaybePromise<T>, code: StoreErrorCode): Promise<T> {
  try {
    return await call();
  } catch (cause) {
    throw new StoreError(code === "store.write_failed" && isQuotaError(cause) ? "store.quota_exceeded" : code, cause);
  }
}

/** Matches a full backend in every browser engine and on Node.js, by name since a `DOMException` may come from another realm. */
function isQuotaError(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) {
    return false;
  }
  const { name, code } = cause as { name?: unknown; code?: unknown };
  return (
    name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || code === "ENOSPC" || code === "EDQUOT"
  );
}

function readSchema(schema: StandardSchemaV1): StandardSchemaV1.Props {
  const standard = (schema as Partial<StandardSchemaV1> | null)?.["~standard"];
  if (typeof standard !== "object" || standard === null || typeof standard.validate !== "function") {
    throw new TypeError("createStore: options.schema must be a Standard Schema.");
  }
  return standard;
}

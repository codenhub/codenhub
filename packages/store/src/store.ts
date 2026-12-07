import { StoreError, type StoreErrorCode } from "./errors";
import { encodeJson } from "./json";
import { checkPrefix, fullKey, isAddressable } from "./keys";
import { readOptions } from "./options";
import { onKey, onPrefix } from "./queue";
import type { StandardSchemaV1 } from "./standard-schema";
import type { MaybePromise, Store, StoreDriver, StoreOptions, StoreSchemaOptions, StoreUpdater } from "./types";

const OPTIONS = ["driver", "prefix", "schema"];
const DRIVER_METHODS = ["get", "set", "delete", "keys", "clear"] as const;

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
 * @param options - The driver, an optional prefix, and an optional schema.
 * @returns The store.
 * @throws TypeError when an option is unknown, the driver lacks a method, the prefix is not a well-formed
 *   string shorter than 512 UTF-8 bytes, or the schema is not a Standard Schema.
 */
export function createStore<TSchema extends StandardSchemaV1>(
  options: StoreSchemaOptions<TSchema>,
): Store<StandardSchemaV1.InferOutput<TSchema>, StandardSchemaV1.InferInput<TSchema>>;
/**
 * Creates a store whose values are typed but not validated: a value read is trusted to be a `TValue`.
 *
 * @typeParam TValue - What every key holds.
 * @param options - The driver and an optional prefix.
 * @returns The store.
 * @throws TypeError when an option is unknown, the driver lacks a method, or the prefix is not a
 *   well-formed string shorter than 512 UTF-8 bytes.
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
  // Only a missing prefix means none: a `null` from JavaScript is refused rather than widening the store to the whole backend.
  const prefix = read.prefix === undefined ? "" : read.prefix;
  checkPrefix(prefix, "createStore");
  const schema = read.schema as StandardSchemaV1 | undefined;
  const standard = schema === undefined ? undefined : readSchema(schema);

  async function decode(text: string | undefined): Promise<unknown> {
    if (text === undefined) {
      return undefined;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      // The parser's message quotes the stored text, so it is not kept as the cause.
      throw new StoreError("store.invalid_value");
    }
    if (standard === undefined) {
      return value;
    }
    let result: StandardSchemaV1.Result<unknown>;
    try {
      // Called on its object: a library may read `this` inside `validate`.
      result = await standard.validate(value);
    } catch {
      // A validator that throws instead of reporting issues may quote the value too.
      throw new StoreError("store.invalid_value");
    }
    if (result.issues !== undefined) {
      // Issue messages may quote the value, so they are not kept either.
      throw new StoreError("store.invalid_value");
    }
    return result.value;
  }

  const getText = (key: string): Promise<string | undefined> => drive(() => driver.get(key), "store.read_failed");

  const store: Store<unknown> = {
    async get(key) {
      const target = fullKey(prefix, key, "get");
      return onKey(driver, target, async () => decode(await getText(target)));
    },
    async set(key, value) {
      const target = fullKey(prefix, key, "set");
      // Encoded before waiting, so a value changed after the call is stored as it was at the call.
      const text = encodeJson(value, "set");
      return onKey(driver, target, () => drive(() => driver.set(target, text), "store.write_failed"));
    },
    async has(key) {
      const target = fullKey(prefix, key, "has");
      return onKey(driver, target, async () => (await getText(target)) !== undefined);
    },
    async delete(key) {
      const target = fullKey(prefix, key, "delete");
      return onKey(driver, target, () => drive(() => driver.delete(target), "store.write_failed"));
    },
    async update(key, updater: StoreUpdater<unknown>) {
      const target = fullKey(prefix, key, "update");
      if (typeof updater !== "function") {
        throw new TypeError("update: updater must be a function.");
      }
      return onKey(driver, target, async () => {
        const next = await updater(await decode(await getText(target)));
        if (next === undefined) {
          await drive(() => driver.delete(target), "store.write_failed");
        } else {
          const text = encodeJson(next, "update");
          await drive(() => driver.set(target, text), "store.write_failed");
        }
        return next;
      });
    },
    async keys() {
      const found = await onPrefix(driver, prefix, () => drive(() => driver.keys(prefix), "store.read_failed"));
      const keys: string[] = [];
      for (const key of found) {
        // A driver may list a key outside the prefix, the bare prefix, or one other code wrote that no
        // store can name; none is a key of this store.
        if (key.length > prefix.length && key.startsWith(prefix) && isAddressable(key)) {
          keys.push(key.slice(prefix.length));
        }
      }
      // The default order is by UTF-16 code unit, the same on every runtime.
      return keys.sort();
    },
    async clear() {
      await onPrefix(driver, prefix, () => drive(() => driver.clear(prefix), "store.write_failed"));
    },
  };
  return Object.freeze(store);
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

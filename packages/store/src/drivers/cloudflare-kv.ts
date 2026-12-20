import { readOptions } from "../options";
import type { StoreDriver } from "../types";
import { settleAll } from "./settle";

/**
 * The part of a Workers KV binding the driver uses. A binding such as `env.CACHE` fits as it is; the
 * type is written out so the package needs no Cloudflare types.
 */
export interface CloudflareKvNamespace {
  /** Reads a value as text, or `null` when the key is missing. */
  get(key: string, type: "text"): Promise<string | null>;
  /** Reads up to 100 values as text in one request, with `null` for each missing key. */
  get(keys: string[], type: "text"): Promise<Map<string, string | null>>;
  /**
   * Writes a value. The driver passes `metadata`, and `expiration` in seconds since the epoch, for a
   * value that expires, and no options for one that does not.
   */
  put(key: string, value: string, options?: { expiration?: number; metadata: CloudflareKvMetadata }): Promise<unknown>;
  /** Removes a key. */
  delete(key: string): Promise<unknown>;
  /** Lists keys, one page at a time. */
  list(options: { prefix: string; cursor?: string }): Promise<CloudflareKvListPage>;
}

/** The metadata the driver keeps with a value that expires: its expiry in milliseconds since the epoch. */
export interface CloudflareKvMetadata {
  readonly expiresAt: number;
}

/** One key of a Workers KV listing, with the metadata it was written with, if any. */
export interface CloudflareKvListKey {
  readonly name: string;
  readonly metadata?: unknown;
}

/** One page of a Workers KV listing. */
export type CloudflareKvListPage =
  | { readonly keys: readonly CloudflareKvListKey[]; readonly list_complete: true }
  | { readonly keys: readonly CloudflareKvListKey[]; readonly list_complete: false; readonly cursor: string };

/** What {@link cloudflareKvDriver} takes. */
export interface CloudflareKvDriverOptions {
  /** The KV binding, such as `env.CACHE`. */
  readonly namespace: CloudflareKvNamespace;
}

const OPTIONS = ["namespace"];
/** The soonest expiry KV accepts, in seconds from now. */
const MIN_EXPIRATION_SECONDS = 60;
/** Most keys one bulk `get` takes. */
const GET_BATCH = 100;
/** The latest expiry KV accepts, in seconds since the epoch: a 32-bit integer, early in 2038. */
const MAX_EXPIRATION_SECONDS = 2_147_483_647;

/**
 * Creates a driver over a Cloudflare Workers KV namespace.
 *
 * @remarks
 * KV is eventually consistent: a write can take 60 seconds or more to be seen in other locations, and
 * a key takes about one write per second. Calls on one key through one driver object still run in
 * order, but `update` cannot stop a write from another Worker or location in between; keep values
 * that several writers change in a Durable Object instead. `keys()` and `clear()` make one list
 * request per 1,000 keys, and `clear()` then one delete request per key, all at once, rejecting only after every one has finished, so clearing a large store
 * can reach the Worker's limit on operations per request.
 *
 * A value that expires is written with KV's own expiration, so KV deletes it itself, at the earliest
 * 60 seconds after the write, as KV requires; until then the store reads it as absent. A value that
 * expires after early 2038, past the latest expiration KV takes, is left for `removeExpired()`. Its expiry is also
 * kept as the key's metadata, which the listing returns, so `keys()` and `removeExpired()` read no values.
 *
 * `getMany()` and `entries()` read 100 keys per request, all at once, and KV counts each such request as
 * one operation toward the Worker's limit, so they read far more keys per invocation than `get` can.
 *
 * @example
 * ```ts
 * import { cloudflareKvDriver, createStore } from "@codenhub/store";
 *
 * export default {
 *   async fetch(request: Request, env: { CACHE: KVNamespace }) {
 *     const pages = createStore<string>({ driver: cloudflareKvDriver({ namespace: env.CACHE }) });
 *     return new Response((await pages.get("home")) ?? "Not found");
 *   },
 * };
 * ```
 *
 * @param options - The KV binding.
 * @returns The driver.
 * @throws TypeError when an option is unknown or the binding is missing.
 */
export function cloudflareKvDriver(options: CloudflareKvDriverOptions): StoreDriver {
  const namespace = readOptions(options, OPTIONS, "cloudflareKvDriver").namespace as CloudflareKvNamespace;
  if (typeof namespace !== "object" || namespace === null) {
    throw new TypeError("cloudflareKvDriver: options.namespace must be a KV binding.");
  }
  const list = async (prefix: string): Promise<CloudflareKvListKey[]> => {
    const keys: CloudflareKvListKey[] = [];
    let cursor: string | undefined;
    do {
      // Each page names the cursor of the next one, so the pages are read one after another.
      // eslint-disable-next-line no-await-in-loop
      const page = await namespace.list(cursor === undefined ? { prefix } : { prefix, cursor });
      keys.push(...page.keys);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor !== undefined);
    return keys;
  };
  const getMany = async (keys: readonly string[]): Promise<(string | undefined)[]> => {
    const batches: Promise<Map<string, string | null>>[] = [];
    for (let start = 0; start < keys.length; start += GET_BATCH) {
      batches.push(namespace.get(keys.slice(start, start + GET_BATCH), "text"));
    }
    const found = new Map<string, string | null>();
    for (const batch of await Promise.all(batches)) {
      for (const [key, value] of batch) {
        found.set(key, value);
      }
    }
    return keys.map((key) => found.get(key) ?? undefined);
  };
  return {
    get: async (key) => (await namespace.get(key, "text")) ?? undefined,
    getMany,
    entries: async (prefix) => {
      const keys = (await list(prefix)).map((key) => key.name);
      const values = await getMany(keys);
      // A key deleted between the listing and the read is left out.
      return keys.flatMap((key, index) => {
        const value = values[index];
        return value === undefined ? [] : [[key, value] as const];
      });
    },
    set: async (key, value, expiresAt) => {
      if (expiresAt === undefined) {
        // Writing with no options also drops the expiration and metadata of the value it replaces.
        await namespace.put(key, value);
        return;
      }
      // KV checks the expiration against its own clock, in whole seconds, when the write arrives, and a
      // Worker's clock stands still from its last I/O on, so the current second alone was a second short
      // whenever a second began on the way (#1084). The next second allows at least one for that.
      const soonest = Math.floor(Date.now() / 1000) + 1 + MIN_EXPIRATION_SECONDS;
      const expiration = Math.max(Math.ceil(expiresAt / 1000), soonest);
      const metadata = { expiresAt };
      await namespace.put(key, value, expiration > MAX_EXPIRATION_SECONDS ? { metadata } : { expiration, metadata });
    },
    delete: async (key) => {
      await namespace.delete(key);
    },
    keys: async (prefix) => (await list(prefix)).map((key) => key.name),
    clear: async (prefix) => {
      await settleAll((await list(prefix)).map(async (key) => namespace.delete(key.name)));
    },
    expiries: async (prefix) => {
      const expiries = new Map<string, number>();
      for (const { name, metadata } of await list(prefix)) {
        const expiresAt = (metadata as Partial<CloudflareKvMetadata> | null | undefined)?.expiresAt;
        if (typeof expiresAt === "number") {
          expiries.set(name, expiresAt);
        }
      }
      return expiries;
    },
  };
}

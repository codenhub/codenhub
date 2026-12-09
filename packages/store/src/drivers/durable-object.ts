import { expiryOf } from "../expiry";
import { readOptions } from "../options";
import type { StoreDriver } from "../types";
import { settleAll } from "./settle";

/**
 * The part of a Durable Object's `ctx.storage` the driver uses. The storage fits as it is; the type is
 * written out so the package needs no Cloudflare types.
 */
export interface DurableObjectStorageLike {
  /** Reads a value, or `undefined` when the key is missing. */
  get(key: string): Promise<unknown>;
  /** Writes a value. */
  put(key: string, value: string): Promise<unknown>;
  /** Removes up to 128 keys. */
  delete(keys: string[]): Promise<unknown>;
  /** Lists stored entries whose keys start with `prefix`. */
  list(options: { prefix: string }): Promise<Map<string, unknown>>;
}

/** What {@link durableObjectDriver} takes. */
export interface DurableObjectDriverOptions {
  /** The Durable Object's storage, `ctx.storage`. */
  readonly storage: DurableObjectStorageLike;
}

const OPTIONS = ["storage"];
/** Most keys one `delete` call takes. */
const DELETE_BATCH = 128;

/**
 * Creates a driver over a Cloudflare Durable Object's storage.
 *
 * @remarks
 * Use it inside the Durable Object, with `ctx.storage`. A Durable Object runs one request at a time
 * around each storage call, so its storage is strongly consistent, which makes it the place for values
 * that several requests change. `keys()` and `clear()` read every entry of the store, values included,
 * into memory, so keep a store well within the object's memory. `clear()` deletes 128 keys per call and
 * waits for every call; when one fails, it rejects once all have finished, with the keys of the calls
 * that succeeded deleted, in no particular order. `removeExpired()` reads the store's values the same
 * way, to find their expiries, and `entries()` reads them in that one listing.
 *
 * @example
 * ```ts
 * import { DurableObject } from "cloudflare:workers";
 * import { createStore, durableObjectDriver } from "@codenhub/store";
 *
 * export class Counter extends DurableObject {
 *   counts = createStore<number>({ driver: durableObjectDriver({ storage: this.ctx.storage }) });
 *
 *   async increment(name: string): Promise<number | undefined> {
 *     return this.counts.update(name, (count = 0) => count + 1);
 *   }
 * }
 * ```
 *
 * @param options - The Durable Object's storage.
 * @returns The driver.
 * @throws TypeError when an option is unknown or the storage is missing.
 */
export function durableObjectDriver(options: DurableObjectDriverOptions): StoreDriver {
  const storage = readOptions(options, OPTIONS, "durableObjectDriver").storage as DurableObjectStorageLike;
  if (typeof storage !== "object" || storage === null) {
    throw new TypeError("durableObjectDriver: options.storage must be a Durable Object's storage.");
  }
  const list = async (prefix: string): Promise<string[]> => [...(await storage.list({ prefix })).keys()];
  return {
    get: async (key) => {
      const value = await storage.get(key);
      if (value === undefined || typeof value === "string") {
        return value;
      }
      // The driver writes text; anything else was put there by other code in the object.
      throw new TypeError("durableObjectDriver: the storage holds a value that is not text.");
    },
    set: async (key, value) => {
      await storage.put(key, value);
    },
    delete: async (key) => {
      await storage.delete([key]);
    },
    keys: list,
    entries: async (prefix) => {
      const found: [string, string][] = [];
      for (const [key, value] of await storage.list({ prefix })) {
        if (typeof value !== "string") {
          // The driver writes text; anything else was put there by other code in the object.
          throw new TypeError("durableObjectDriver: the storage holds a value that is not text.");
        }
        found.push([key, value]);
      }
      return found;
    },
    expiries: async (prefix) => {
      const expiries = new Map<string, number>();
      for (const [key, value] of await storage.list({ prefix })) {
        const expiresAt = typeof value === "string" ? expiryOf(value) : undefined;
        if (expiresAt !== undefined) {
          expiries.set(key, expiresAt);
        }
      }
      return expiries;
    },
    clear: async (prefix) => {
      const deleteBatch = async (batch: string[]): Promise<unknown> => storage.delete(batch);
      const keys = await list(prefix);
      const batches: Promise<unknown>[] = [];
      for (let start = 0; start < keys.length; start += DELETE_BATCH) {
        // In an async function, so a storage call that throws at once still lets the started ones finish.
        batches.push(deleteBatch(keys.slice(start, start + DELETE_BATCH)));
      }
      await settleAll(batches);
    },
  };
}

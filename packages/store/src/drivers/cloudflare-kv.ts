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
  /** Writes a value. */
  put(key: string, value: string): Promise<unknown>;
  /** Removes a key. */
  delete(key: string): Promise<unknown>;
  /** Lists keys, one page at a time. */
  list(options: { prefix: string; cursor?: string }): Promise<CloudflareKvListPage>;
}

/** One page of a Workers KV listing. */
export type CloudflareKvListPage =
  | { readonly keys: readonly { readonly name: string }[]; readonly list_complete: true }
  | { readonly keys: readonly { readonly name: string }[]; readonly list_complete: false; readonly cursor: string };

/** What {@link cloudflareKvDriver} takes. */
export interface CloudflareKvDriverOptions {
  /** The KV binding, such as `env.CACHE`. */
  readonly namespace: CloudflareKvNamespace;
}

const OPTIONS = ["namespace"];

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
  const list = async (prefix: string): Promise<string[]> => {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      // Each page names the cursor of the next one, so the pages are read one after another.
      // eslint-disable-next-line no-await-in-loop
      const page = await namespace.list(cursor === undefined ? { prefix } : { prefix, cursor });
      for (const key of page.keys) {
        keys.push(key.name);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor !== undefined);
    return keys;
  };
  return {
    get: async (key) => (await namespace.get(key, "text")) ?? undefined,
    set: async (key, value) => {
      await namespace.put(key, value);
    },
    delete: async (key) => {
      await namespace.delete(key);
    },
    keys: list,
    clear: async (prefix) => {
      await settleAll((await list(prefix)).map(async (key) => namespace.delete(key)));
    },
  };
}

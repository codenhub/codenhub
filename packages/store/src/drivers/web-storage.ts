import { readOptions } from "../options";
import type { StoreDriver } from "../types";

/** What {@link webStorageDriver} takes. */
export interface WebStorageDriverOptions {
  /**
   * The storage area, such as `sessionStorage`. It is read on every call, so a page where storage is
   * blocked fails each call instead of failing to create the driver.
   *
   * Typed as the members the driver uses rather than as the DOM's `Storage`, which any storage area fits,
   * so a project without the DOM library, such as a Cloudflare Worker, can check these declarations.
   *
   * @defaultValue `globalThis.localStorage`
   */
  readonly storage?: {
    readonly length: number;
    key(index: number): string | null;
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    clear(): void;
  };
}

type StorageArea = NonNullable<WebStorageDriverOptions["storage"]>;

const OPTIONS = ["storage"];

/**
 * Creates a driver over the Web Storage API: `localStorage` by default, or `sessionStorage`.
 *
 * @remarks
 * Web Storage is synchronous and small, about 5 MiB per origin, and shared with every other script on
 * the origin; give the store a `prefix` so its `keys()` and `clear()` leave other scripts' keys alone.
 * A full storage area rejects writes with `store.quota_exceeded`. Where storage is unavailable, such as
 * on a server or in a page that blocks it, every call rejects with `store.read_failed` or
 * `store.write_failed`.
 *
 * @example
 * ```ts
 * import { createStore, webStorageDriver } from "@codenhub/store";
 *
 * const settings = createStore<{ theme: "light" | "dark" }>({
 *   driver: webStorageDriver(),
 *   prefix: "app:",
 * });
 * ```
 *
 * @param options - The storage area.
 * @returns The driver.
 * @throws TypeError when an option is unknown.
 */
export function webStorageDriver(options: WebStorageDriverOptions = {}): StoreDriver {
  const given = readOptions(options, OPTIONS, "webStorageDriver").storage as StorageArea | undefined;
  const area = (): StorageArea => {
    const storage = given ?? globalThis.localStorage;
    if (storage === undefined) {
      throw new TypeError("webStorageDriver: this runtime has no localStorage.");
    }
    return storage;
  };
  const list = (storage: StorageArea, prefix: string): string[] => {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(prefix)) {
        keys.push(key);
      }
    }
    return keys;
  };
  return {
    get: (key) => area().getItem(key) ?? undefined,
    set: (key, value) => {
      area().setItem(key, value);
    },
    delete: (key) => {
      area().removeItem(key);
    },
    keys: (prefix) => list(area(), prefix),
    clear: (prefix) => {
      const storage = area();
      if (prefix === "") {
        storage.clear();
        return;
      }
      // Listed before removing, since removing shifts the indexes `key()` reads.
      for (const key of list(storage, prefix)) {
        storage.removeItem(key);
      }
    },
  };
}

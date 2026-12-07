import type { StoreDriver } from "../types";

/**
 * Creates a driver that keeps values in memory, for tests, server-side rendering, and data that may be
 * lost when the process ends.
 *
 * @remarks
 * Each call makes a new, empty map. Stores sharing one memory driver share its values.
 *
 * @example
 * ```ts
 * import { createStore, memoryDriver } from "@codenhub/store";
 *
 * const sessions = createStore<{ userId: string }>({ driver: memoryDriver() });
 * ```
 *
 * @returns The driver.
 */
export function memoryDriver(): StoreDriver {
  const entries = new Map<string, string>();
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value);
    },
    delete: (key) => {
      entries.delete(key);
    },
    keys: (prefix) => {
      const keys: string[] = [];
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) {
          keys.push(key);
        }
      }
      return keys;
    },
    clear: (prefix) => {
      if (prefix === "") {
        entries.clear();
        return;
      }
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
        }
      }
    },
  };
}

import { readOptions } from "../options";
import type { StoreDriver } from "../types";

/** What {@link indexedDbDriver} takes. */
export interface IndexedDbDriverOptions {
  /**
   * The database's name. The driver creates it, owns it, and keeps two object stores in it, so give it
   * a name no other code on the origin opens.
   *
   * @defaultValue `"codenhub-store"`
   */
  readonly database?: string;
}

const OPTIONS = ["database"];
const DEFAULT_DATABASE = "codenhub-store";
/** Each full key's stored text. */
const ENTRIES = "entries";
/** Each full key's expiry, for the keys that have one, written in the transaction that writes the text. */
const EXPIRIES = "expiries";
const OBJECT_STORES = [ENTRIES, EXPIRIES];

/**
 * Creates a driver over IndexedDB, the browser's large, asynchronous storage.
 *
 * @remarks
 * The database opens on the first call and stays open. When another tab upgrades or deletes it, the
 * driver closes its connection and opens a new one on the next call. While other code keeps the database
 * open and stops the driver from adding its object stores, every call rejects. Each call is one transaction, and
 * `clear()` removes a whole prefix in one transaction, so it removes all of the keys or none of them.
 * A full origin rejects writes with `store.quota_exceeded`. Where IndexedDB is unavailable, such as on a
 * server, every call rejects with `store.read_failed` or `store.write_failed`.
 *
 * @example
 * ```ts
 * import { createStore, indexedDbDriver } from "@codenhub/store";
 *
 * const drafts = createStore<{ title: string }>({ driver: indexedDbDriver({ database: "editor" }) });
 * ```
 *
 * @param options - The database's name.
 * @returns The driver.
 * @throws TypeError when an option is unknown or the database's name is not a non-empty string.
 */
export function indexedDbDriver(options: IndexedDbDriverOptions = {}): StoreDriver {
  const name = readOptions(options, OPTIONS, "indexedDbDriver").database ?? DEFAULT_DATABASE;
  if (typeof name !== "string" || name === "") {
    throw new TypeError("indexedDbDriver: options.database must be a non-empty string.");
  }
  let opening: Promise<IDBDatabase> | undefined;
  // Set while an open that adds the object store waits for another connection to the database to close.
  // The browser runs opens of one database one after another, so an open started meanwhile would wait
  // as well; every call rejects at once instead, until that open ends.
  let blocked: Error | undefined;

  // A failed open is not kept, so the next call tries again.
  const forgetFailure = async (attempt: Promise<IDBDatabase>): Promise<void> => {
    try {
      await attempt;
    } catch {
      if (opening === attempt) {
        opening = undefined;
      }
    }
  };

  // Another tab upgrading or deleting the database waits for this connection; closing it lets that tab
  // go on, and the next call here opens a fresh one.
  const keep = (database: IDBDatabase, held: Promise<IDBDatabase>): void => {
    const forget = (): void => {
      database.close();
      if (opening === held) {
        opening = undefined;
      }
    };
    database.onversionchange = forget;
    database.onclose = forget;
  };

  const open = (): Promise<IDBDatabase> => {
    if (opening !== undefined) {
      return opening;
    }
    if (blocked !== undefined) {
      return Promise.reject(blocked);
    }
    // Opened at whatever version it has, so a database another context upgraded still opens; only one
    // that lacks an object store, such as one 0.1.0 created without `expiries`, is opened a version
    // higher, to add it.
    const connect = (version?: number): Promise<IDBDatabase> =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request =
          version === undefined ? globalThis.indexedDB.open(name) : globalThis.indexedDB.open(name, version);
        let waited = false;
        request.onupgradeneeded = () => {
          const database = request.result;
          for (const objectStore of OBJECT_STORES) {
            if (!database.objectStoreNames.contains(objectStore)) {
              database.createObjectStore(objectStore);
            }
          }
        };
        request.onblocked = () => {
          // Other code holds a connection open and ignores the request to close it, so this open waits
          // for as long as that code runs: the calls waiting on it fail rather than never settling.
          waited = true;
          blocked = new Error("IndexedDB is waiting for another connection to the database to close.");
          reject(blocked);
        };
        request.onsuccess = () => {
          const database = request.result;
          if (!OBJECT_STORES.every((objectStore) => database.objectStoreNames.contains(objectStore))) {
            database.close();
            resolve(connect(database.version + 1));
            return;
          }
          if (waited) {
            // The calls that waited were rejected; the connection this open finally made serves the next ones.
            blocked = undefined;
            const held = Promise.resolve(database);
            opening = held;
            keep(database, held);
            return;
          }
          keep(database, current);
          resolve(database);
        };
        request.onerror = () => {
          if (waited) {
            blocked = undefined;
          }
          reject(request.error ?? new Error("IndexedDB failed to open the database."));
        };
      });
    const current = connect();
    opening = current;
    void forgetFailure(current);
    return current;
  };

  /**
   * Runs `work` in one transaction over both object stores. `work` makes its requests and returns how to
   * read the result from them, which runs once the transaction completes.
   */
  const transact = async <T>(
    mode: IDBTransactionMode,
    work: (entries: IDBObjectStore, expiries: IDBObjectStore) => () => T,
  ): Promise<T> => {
    const database = await open();
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(OBJECT_STORES, mode);
      const result = work(transaction.objectStore(ENTRIES), transaction.objectStore(EXPIRIES));
      // Settles on the transaction, not the request, so a write resolves only once it is committed.
      transaction.oncomplete = () => {
        resolve(result());
      };
      transaction.onerror = (event) => {
        // A failed request's error event reaches the transaction before `transaction.error` is set, so
        // the request's own error, such as a QuotaExceededError, is read from the event's target.
        const failed = event.target instanceof IDBRequest ? event.target.error : null;
        reject(failed ?? transaction.error ?? new Error("The IndexedDB transaction failed."));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error("The IndexedDB transaction was aborted."));
      };
    });
  };

  /** Runs `work` in one transaction over both object stores, resolving with the result of the request it returns. */
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (entries: IDBObjectStore, expiries: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> =>
    transact(mode, (entries, expiries) => {
      const request = work(entries, expiries);
      return () => request.result;
    });

  /** Reads every key under `prefix` in `objectStore` with its value, in one transaction. */
  const readRange = async (objectStore: string, prefix: string): Promise<[IDBValidKey, unknown][]> =>
    transact("readonly", (entries, expiries) => {
      const objects = objectStore === ENTRIES ? entries : expiries;
      const range = prefixRange(prefix);
      // Both requests run in this one transaction, over the same range, so they list in the same order.
      const keys = objects.getAllKeys(range);
      const values = objects.getAll(range);
      return () => keys.result.map((key, index): [IDBValidKey, unknown] => [key, values.result[index]]);
    });

  return {
    get: async (key) => text(await run("readonly", (entries) => entries.get(key))),
    getMany: async (keys) => {
      const values = await transact("readonly", (entries) => {
        const requests = keys.map((key) => entries.get(key));
        return () => requests.map((request): unknown => request.result);
      });
      return values.map(text);
    },
    entries: async (prefix) => {
      const found: [string, string][] = [];
      for (const [key, value] of await readRange(ENTRIES, prefix)) {
        if (typeof key === "string") {
          found.push([key, text(value) as string]);
        }
      }
      return found;
    },
    set: async (key, value, expiresAt) => {
      await run("readwrite", (entries, expiries) => {
        if (expiresAt === undefined) {
          expiries.delete(key);
        } else {
          expiries.put(expiresAt, key);
        }
        return entries.put(value, key);
      });
    },
    delete: async (key) => {
      await run("readwrite", (entries, expiries) => {
        expiries.delete(key);
        return entries.delete(key);
      });
    },
    keys: async (prefix) => {
      const keys = await run("readonly", (entries) => entries.getAllKeys(prefixRange(prefix)));
      return keys.filter((key): key is string => typeof key === "string");
    },
    clear: async (prefix) => {
      const range = prefixRange(prefix);
      await run("readwrite", (entries, expiries) => {
        if (range === undefined) {
          expiries.clear();
          return entries.clear();
        }
        expiries.delete(range);
        return entries.delete(range);
      });
    },
    expiries: async (prefix) => {
      const found = new Map<string, number>();
      for (const [key, expiresAt] of await readRange(EXPIRIES, prefix)) {
        if (typeof key === "string" && typeof expiresAt === "number") {
          found.set(key, expiresAt);
        }
      }
      return found;
    },
  };
}

/**
 * Checks a value read from the database: only this driver writes it, and it writes text, so anything
 * else was put there by other code.
 */
function text(value: unknown): string | undefined {
  if (value === undefined || typeof value === "string") {
    return value;
  }
  throw new TypeError("indexedDbDriver: the database holds a value that is not text.");
}

/**
 * The range of every string key that starts with `prefix`: from the prefix itself up to, but not
 * including, the prefix with its last code unit raised by one. `undefined` covers every key.
 */
function prefixRange(prefix: string): IDBKeyRange | undefined {
  let end = prefix;
  while (end !== "") {
    const last = end.charCodeAt(end.length - 1);
    if (last < 0xffff) {
      return IDBKeyRange.bound(prefix, end.slice(0, -1) + String.fromCharCode(last + 1), false, true);
    }
    end = end.slice(0, -1);
  }
  return prefix === "" ? undefined : IDBKeyRange.lowerBound(prefix);
}

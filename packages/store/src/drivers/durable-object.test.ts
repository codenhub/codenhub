import { describe, expect, it, vi } from "vitest";

import { createStore } from "../store";
import { durableObjectDriver, type DurableObjectStorageLike } from "./durable-object";

/** An in-memory Durable Object storage that, like the real one, refuses more than 128 keys per delete. */
function fakeStorage() {
  const entries = new Map<string, unknown>();
  const storage = {
    entries,
    get: vi.fn(async (key: string) => entries.get(key)),
    put: vi.fn(async (key: string, value: string) => {
      entries.set(key, value);
    }),
    delete: vi.fn(async (keys: string[]) => {
      if (keys.length > 128) {
        throw new RangeError("Maximum number of keys is 128.");
      }
      let count = 0;
      for (const key of keys) {
        count += entries.delete(key) ? 1 : 0;
      }
      return count;
    }),
    list: vi.fn(async ({ prefix }: { prefix: string }) => {
      const found = new Map<string, unknown>();
      for (const [key, value] of [...entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (key.startsWith(prefix)) {
          found.set(key, value);
        }
      }
      return found;
    }),
  } satisfies DurableObjectStorageLike & { entries: Map<string, unknown> };
  return storage;
}

describe("durableObjectDriver", () => {
  it("returns undefined for a key that holds nothing", async () => {
    const driver = durableObjectDriver({ storage: fakeStorage() });

    await expect(driver.get("missing")).resolves.toBeUndefined();
  });

  it("reads back the text set under a key", async () => {
    const storage = fakeStorage();
    const driver = durableObjectDriver({ storage });

    await driver.set("k", "value");

    await expect(driver.get("k")).resolves.toBe("value");
  });

  it("throws a TypeError when the storage holds a value that is not text", async () => {
    const storage = fakeStorage();
    storage.entries.set("k", { count: 1 });

    await expect(durableObjectDriver({ storage }).get("k")).rejects.toThrow(
      new TypeError("durableObjectDriver: the storage holds a value that is not text."),
    );
  });

  it("makes a store reject with store.read_failed when the storage holds a value that is not text", async () => {
    const storage = fakeStorage();
    storage.entries.set("k", 1);
    const store = createStore({ driver: durableObjectDriver({ storage }) });

    await expect(store.get("k")).rejects.toMatchObject({ code: "store.read_failed", cause: expect.any(TypeError) });
  });

  it("removes a key on delete", async () => {
    const storage = fakeStorage();
    storage.entries.set("k", "value");

    await durableObjectDriver({ storage }).delete("k");

    expect(storage.entries.has("k")).toBe(false);
  });

  it("lists the keys under a prefix", async () => {
    const storage = fakeStorage();
    for (const key of ["app:a", "other:b", "app:c"]) {
      storage.entries.set(key, "1");
    }

    await expect(durableObjectDriver({ storage }).keys("app:")).resolves.toEqual(["app:a", "app:c"]);
  });

  it("removes every key under the prefix, and only those, on clear", async () => {
    const storage = fakeStorage();
    for (const key of ["app:a", "other:b", "app:c"]) {
      storage.entries.set(key, "1");
    }

    await durableObjectDriver({ storage }).clear("app:");

    expect([...storage.entries.keys()]).toEqual(["other:b"]);
  });

  it("deletes 300 keys on clear in batches of at most 128", async () => {
    const storage = fakeStorage();
    for (let index = 0; index < 300; index++) {
      storage.entries.set(`k${String(index).padStart(3, "0")}`, "1");
    }

    await durableObjectDriver({ storage }).clear("");

    expect(storage.entries.size).toBe(0);
    expect(storage.delete.mock.calls.map(([keys]) => keys.length)).toEqual([128, 128, 44]);
  });

  it("rejects on clear only after the started batches finish, when a later delete throws at once", async () => {
    const storage = fakeStorage();
    for (let index = 0; index < 200; index++) {
      storage.entries.set(`k${String(index).padStart(3, "0")}`, "1");
    }
    const failure = new Error("delete failed");
    storage.delete
      .mockImplementationOnce(async (keys: string[]) => {
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
        for (const key of keys) {
          storage.entries.delete(key);
        }
        return keys.length;
      })
      .mockImplementationOnce(() => {
        throw failure;
      });

    await expect(durableObjectDriver({ storage }).clear("")).rejects.toBe(failure);
    expect(storage.entries.size).toBe(72);
  });

  it("makes no delete call on clear when nothing is stored", async () => {
    const storage = fakeStorage();

    await durableObjectDriver({ storage }).clear("");

    expect(storage.delete).not.toHaveBeenCalled();
  });

  it("lists the expiries under a prefix from the stored values' headers", async () => {
    const storage = fakeStorage();
    storage.entries.set("p:a", "!e:5;1");
    storage.entries.set("p:b", "1");
    storage.entries.set("p:c", "!x:5;1");
    storage.entries.set("p:d", 7);
    storage.entries.set("q:e", "!e:9;1");

    expect(await durableObjectDriver({ storage }).expiries?.("p:")).toEqual(new Map([["p:a", 5]]));
    expect(storage.get).not.toHaveBeenCalled();
  });

  it("throws a TypeError when the storage is missing", () => {
    expect(() => durableObjectDriver({} as never)).toThrow(
      new TypeError("durableObjectDriver: options.storage must be a Durable Object's storage."),
    );
  });

  it("throws a TypeError naming an unknown option", () => {
    expect(() => durableObjectDriver({ storage: fakeStorage(), ctx: 1 } as never)).toThrow(
      new TypeError("durableObjectDriver: options.ctx is not an option."),
    );
  });
});

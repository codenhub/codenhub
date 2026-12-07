import { afterEach, describe, expect, it, vi } from "vitest";

import { createStore } from "../store";
import { webStorageDriver } from "./web-storage";

/** An in-memory Storage, with each method a spy. */
function fakeStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key: vi.fn((index: number) => [...entries.keys()][index] ?? null),
    getItem: vi.fn((key: string) => entries.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      entries.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      entries.delete(key);
    }),
    clear: vi.fn(() => {
      entries.clear();
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("webStorageDriver", () => {
  it("returns undefined for a key that holds nothing", () => {
    const driver = webStorageDriver({ storage: fakeStorage() });

    expect(driver.get("missing")).toBeUndefined();
  });

  it("reads back the text set under a key", () => {
    const storage = fakeStorage();
    const driver = webStorageDriver({ storage });

    driver.set("k", "value");

    expect(driver.get("k")).toBe("value");
    expect(storage.getItem("k")).toBe("value");
  });

  it("removes a key on delete", () => {
    const storage = fakeStorage();
    storage.setItem("k", "value");
    const driver = webStorageDriver({ storage });

    driver.delete("k");

    expect(storage.getItem("k")).toBeNull();
  });

  it("lists every key when the prefix is empty", () => {
    const storage = fakeStorage();
    storage.setItem("a", "1");
    storage.setItem("b:1", "2");

    expect(webStorageDriver({ storage }).keys("")).toEqual(["a", "b:1"]);
  });

  it("lists only the keys that start with the prefix", () => {
    const storage = fakeStorage();
    storage.setItem("app:a", "1");
    storage.setItem("other:b", "2");
    storage.setItem("app:c", "3");

    expect(webStorageDriver({ storage }).keys("app:")).toEqual(["app:a", "app:c"]);
  });

  it("clears the whole storage area when the prefix is empty", () => {
    const storage = fakeStorage();
    storage.setItem("a", "1");

    webStorageDriver({ storage }).clear("");

    expect(storage.clear).toHaveBeenCalledOnce();
    expect(storage.length).toBe(0);
  });

  it("removes every key under the prefix, and only those, on clear", () => {
    const storage = fakeStorage();
    for (const key of ["app:a", "other:b", "app:c", "app:d", "other:e"]) {
      storage.setItem(key, "1");
    }

    webStorageDriver({ storage }).clear("app:");

    expect(storage.clear).not.toHaveBeenCalled();
    expect(webStorageDriver({ storage }).keys("")).toEqual(["other:b", "other:e"]);
  });

  it("uses globalThis.localStorage when no storage is given", () => {
    const storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);

    webStorageDriver().set("k", "value");

    expect(storage.getItem("k")).toBe("value");
  });

  it("reads globalThis.localStorage on each call rather than when it is created", () => {
    vi.stubGlobal("localStorage", undefined);
    const driver = webStorageDriver();
    const storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);

    driver.set("k", "value");

    expect(storage.getItem("k")).toBe("value");
  });

  it("is created without error where the runtime has no localStorage", () => {
    vi.stubGlobal("localStorage", undefined);

    expect(() => webStorageDriver()).not.toThrow();
  });

  it.each([
    ["get", (driver: ReturnType<typeof webStorageDriver>) => driver.get("k")],
    ["set", (driver: ReturnType<typeof webStorageDriver>) => driver.set("k", "v")],
    ["delete", (driver: ReturnType<typeof webStorageDriver>) => driver.delete("k")],
    ["keys", (driver: ReturnType<typeof webStorageDriver>) => driver.keys("")],
    ["clear", (driver: ReturnType<typeof webStorageDriver>) => driver.clear("")],
  ] as const)("throws a TypeError from %s where the runtime has no localStorage", (_, call) => {
    vi.stubGlobal("localStorage", undefined);
    const driver = webStorageDriver();

    expect(() => call(driver)).toThrow(new TypeError("webStorageDriver: this runtime has no localStorage."));
  });

  it("makes a store reject with store.read_failed where the runtime has no localStorage", async () => {
    vi.stubGlobal("localStorage", undefined);
    const store = createStore({ driver: webStorageDriver() });

    await expect(store.get("k")).rejects.toMatchObject({ code: "store.read_failed", cause: expect.any(TypeError) });
  });

  it("makes a store reject with store.quota_exceeded when the storage area is full", async () => {
    const storage = fakeStorage();
    vi.mocked(storage.setItem).mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    const store = createStore({ driver: webStorageDriver({ storage }) });

    await expect(store.set("k", 1)).rejects.toMatchObject({ code: "store.quota_exceeded" });
  });

  it("throws a TypeError naming an unknown option", () => {
    expect(() => webStorageDriver({ area: fakeStorage() } as never)).toThrow(
      new TypeError("webStorageDriver: options.area is not an option."),
    );
  });
});

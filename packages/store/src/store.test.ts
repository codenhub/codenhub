import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { memoryDriver } from "./drivers/memory";
import { StoreError } from "./errors";
import type { StandardSchemaV1 } from "./standard-schema";
import { createStore } from "./store";
import type { StoreDriver } from "./types";

/** A driver whose every method is a spy over a memory driver, so a test can replace one method. */
function spyDriver(): StoreDriver & { [K in keyof StoreDriver]: ReturnType<typeof vi.fn> } {
  const inner = memoryDriver();
  return {
    get: vi.fn((key: string) => inner.get(key)),
    set: vi.fn((key: string, value: string) => inner.set(key, value)),
    delete: vi.fn((key: string) => inner.delete(key)),
    keys: vi.fn((prefix: string) => inner.keys(prefix)),
    clear: vi.fn((prefix: string) => inner.clear(prefix)),
  };
}

/** A driver whose methods answer with promises, each a turn of the event loop late. */
function asyncDriver(): StoreDriver {
  const inner = memoryDriver();
  const later = async <T>(value: () => T): Promise<Awaited<T>> => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    return await value();
  };
  return {
    get: (key) => later(() => inner.get(key)),
    set: (key, value) => later(() => inner.set(key, value)),
    delete: (key) => later(() => inner.delete(key)),
    keys: (prefix) => later(() => inner.keys(prefix)),
    clear: (prefix) => later(() => inner.clear(prefix)),
  };
}

/** A spy driver whose `method` waits, once called, until the test calls `release`. */
function gatedDriver(method: "keys" | "clear"): {
  driver: ReturnType<typeof spyDriver>;
  release: () => void;
} {
  const driver = spyDriver();
  const inner = driver[method].getMockImplementation() as (prefix: string) => unknown;
  let release = (): void => {};
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  driver[method].mockImplementation(async (prefix: string) => {
    await opened;
    return inner(prefix);
  });
  return { driver, release: () => release() };
}

/** A Standard Schema that accepts numbers and doubles them, answering synchronously or with a promise. */
function doublingSchema(mode: "sync" | "async"): StandardSchemaV1<number> {
  const validate = (value: unknown): StandardSchemaV1.Result<number> =>
    typeof value === "number"
      ? { value: value * 2 }
      : { issues: [{ message: `expected a number, got ${String(value)}` }] };
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: mode === "sync" ? validate : async (value) => validate(value),
    },
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the promise to reject.");
}

describe("createStore", () => {
  describe("with a memory driver", () => {
    it("returns undefined for a key that holds nothing", async () => {
      const store = createStore({ driver: memoryDriver() });

      await expect(store.get("missing")).resolves.toBeUndefined();
    });

    it("reads back the value set under a key", async () => {
      const store = createStore<{ title: string; tags: string[] }>({ driver: memoryDriver() });

      await store.set("draft", { title: "Hello", tags: ["a", "b"] });

      await expect(store.get("draft")).resolves.toEqual({ title: "Hello", tags: ["a", "b"] });
    });

    it("replaces the value under a key on a second set", async () => {
      const store = createStore<number>({ driver: memoryDriver() });

      await store.set("count", 1);
      await store.set("count", 2);

      await expect(store.get("count")).resolves.toBe(2);
    });

    it("stores the value as JSON text in the driver", async () => {
      const driver = memoryDriver();
      const store = createStore({ driver });

      await store.set("draft", { title: "Hello" });

      expect(driver.get("draft")).toBe('{"title":"Hello"}');
    });

    it("reports whether a key holds a value", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      await store.set("present", 0);

      await expect(store.has("present")).resolves.toBe(true);
      await expect(store.has("absent")).resolves.toBe(false);
    });

    it("removes a key on delete", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      await store.set("count", 1);

      await store.delete("count");

      await expect(store.has("count")).resolves.toBe(false);
    });

    it("succeeds when deleting a key that holds nothing", async () => {
      const store = createStore({ driver: memoryDriver() });

      await expect(store.delete("missing")).resolves.toBeUndefined();
    });

    it("stores what update returns and resolves with it", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      await store.set("count", 1);

      await expect(store.update("count", (count) => (count ?? 0) + 1)).resolves.toBe(2);
      await expect(store.get("count")).resolves.toBe(2);
    });

    it("passes undefined to the updater when the key holds nothing", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      const updater = vi.fn((count: number | undefined) => (count ?? 10) + 1);

      await store.update("count", updater);

      expect(updater).toHaveBeenCalledWith(undefined);
      await expect(store.get("count")).resolves.toBe(11);
    });

    it("waits for an updater that returns a promise", async () => {
      const store = createStore<number>({ driver: memoryDriver() });

      await store.update("count", async () => 5);

      await expect(store.get("count")).resolves.toBe(5);
    });

    it("removes the key when the updater returns undefined", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      await store.set("count", 1);

      await expect(store.update("count", () => undefined)).resolves.toBeUndefined();
      await expect(store.has("count")).resolves.toBe(false);
    });

    it("lists the keys it holds", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      await store.set("b", 2);
      await store.set("a", 1);

      await expect(store.keys()).resolves.toEqual(["a", "b"]);
    });

    it("lists no keys when it holds nothing", async () => {
      const store = createStore({ driver: memoryDriver() });

      await expect(store.keys()).resolves.toEqual([]);
    });

    it("sorts keys by UTF-16 code unit", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      // By code unit, "Z" (0x5a) < "a" (0x61) < "é" (0xe9) < "😀" (0xd83d) < "ﬀ" (0xfb00).
      await Promise.all(["ﬀ", "😀", "é", "a", "Z", "aa"].map((key) => store.set(key, 1)));

      await expect(store.keys()).resolves.toEqual(["Z", "a", "aa", "é", "😀", "ﬀ"]);
    });

    it("removes every key on clear", async () => {
      const store = createStore<number>({ driver: memoryDriver() });
      await store.set("a", 1);
      await store.set("b", 2);

      await store.clear();

      await expect(store.keys()).resolves.toEqual([]);
    });

    it("returns a frozen store", () => {
      const store = createStore({ driver: memoryDriver() });

      expect(Object.isFrozen(store)).toBe(true);
    });
  });

  describe("prefix", () => {
    it("gives the driver each key with the prefix in front", async () => {
      const driver = memoryDriver();
      const store = createStore<number>({ driver, prefix: "user:" });

      await store.set("42", 1);

      expect(driver.keys("")).toEqual(["user:42"]);
    });

    it("keeps two stores on one driver from seeing each other's values", async () => {
      const driver = memoryDriver();
      const users = createStore<string>({ driver, prefix: "user:" });
      const posts = createStore<string>({ driver, prefix: "post:" });

      await users.set("1", "Ada");

      await expect(posts.get("1")).resolves.toBeUndefined();
      await expect(users.get("1")).resolves.toBe("Ada");
    });

    it("lists only the keys under its own prefix, without the prefix", async () => {
      const driver = memoryDriver();
      const users = createStore<string>({ driver, prefix: "user:" });
      const posts = createStore<string>({ driver, prefix: "post:" });
      await users.set("1", "Ada");
      await posts.set("9", "Hello");

      await expect(users.keys()).resolves.toEqual(["1"]);
    });

    it("does not list the bare prefix as a key", async () => {
      const driver = memoryDriver();
      driver.set("user:", "1");
      driver.set("user:1", "2");
      const users = createStore<number>({ driver, prefix: "user:" });

      await expect(users.keys()).resolves.toEqual(["1"]);
    });

    it("ignores keys a driver lists outside the prefix", async () => {
      const driver = { ...memoryDriver(), keys: () => ["other:1", "user:2"] };
      const users = createStore({ driver, prefix: "user:" });

      await expect(users.keys()).resolves.toEqual(["2"]);
    });

    it("leaves out listed keys no store can name", async () => {
      const driver = { ...memoryDriver(), keys: () => [".", "..", "a.", "\uD800", "k".repeat(513), "ok"] };

      await expect(createStore({ driver }).keys()).resolves.toEqual(["a.", "ok"]);
    });

    it("clears only the keys under its own prefix", async () => {
      const driver = memoryDriver();
      const users = createStore<string>({ driver, prefix: "user:" });
      const posts = createStore<string>({ driver, prefix: "post:" });
      await users.set("1", "Ada");
      await posts.set("9", "Hello");

      await users.clear();

      await expect(users.keys()).resolves.toEqual([]);
      await expect(posts.get("9")).resolves.toBe("Hello");
    });
  });

  describe("call order", () => {
    it("stores a value as it was when set was called", async () => {
      const store = createStore<{ count: number }>({ driver: asyncDriver() });
      const value = { count: 1 };

      const pending = store.set("counter", value);
      value.count = 2;
      await pending;

      await expect(store.get("counter")).resolves.toEqual({ count: 1 });
    });

    it("applies 20 concurrent updates of one key without losing any", async () => {
      const store = createStore<number>({ driver: asyncDriver() });

      await Promise.all(Array.from({ length: 20 }, () => store.update("count", (count) => (count ?? 0) + 1)));

      await expect(store.get("count")).resolves.toBe(20);
    });

    it("applies concurrent updates through two stores sharing one driver and prefix without losing any", async () => {
      const driver = asyncDriver();
      const first = createStore<number>({ driver, prefix: "app:" });
      const second = createStore<number>({ driver, prefix: "app:" });

      await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          (index % 2 === 0 ? first : second).update("count", (count) => (count ?? 0) + 1),
        ),
      );

      await expect(first.get("count")).resolves.toBe(20);
    });

    it("applies concurrent updates through stores whose prefixes join to the same key without losing any", async () => {
      const driver = asyncDriver();
      const short = createStore<number>({ driver, prefix: "a" });
      const long = createStore<number>({ driver, prefix: "ab" });

      await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          index % 2 === 0
            ? short.update("bc", (count) => (count ?? 0) + 1)
            : long.update("c", (count) => (count ?? 0) + 1),
        ),
      );

      await expect(short.get("bc")).resolves.toBe(20);
    });

    it("runs calls on one key in call order", async () => {
      const store = createStore<number>({ driver: asyncDriver() });

      const results = await Promise.all([
        store.set("k", 1),
        store.get("k"),
        store.set("k", 2),
        store.has("k"),
        store.delete("k"),
        store.get("k"),
      ]);

      expect(results).toEqual([undefined, 1, undefined, true, undefined, undefined]);
    });

    it("does not block later calls on a key after a call on it fails", async () => {
      const driver = spyDriver();
      driver.set.mockRejectedValueOnce(new Error("disk full"));
      const store = createStore<number>({ driver });

      const failed = store.set("k", 1);
      const later = store.set("k", 2);

      await expect(failed).rejects.toBeInstanceOf(StoreError);
      await later;
      await expect(store.get("k")).resolves.toBe(2);
    });

    it("lists keys only after pending writes have finished", async () => {
      const store = createStore<number>({ driver: asyncDriver() });

      void store.set("a", 1);
      void store.set("b", 2);

      await expect(store.keys()).resolves.toEqual(["a", "b"]);
    });

    it("clears only after pending writes have finished", async () => {
      const store = createStore<number>({ driver: asyncDriver() });

      void store.set("a", 1);
      await store.clear();

      await expect(store.keys()).resolves.toEqual([]);
    });

    it("holds a write made after clear until the clear has finished", async () => {
      const gate = gatedDriver("clear");
      const store = createStore<number>({ driver: gate.driver });

      const cleared = store.clear();
      const written = store.set("a", 1);
      await Promise.resolve();
      expect(gate.driver.set).not.toHaveBeenCalled();

      gate.release();
      await Promise.all([cleared, written]);
      await expect(store.get("a")).resolves.toBe(1);
    });

    it("holds a write made after keys until the listing has finished", async () => {
      const gate = gatedDriver("keys");
      const store = createStore<number>({ driver: gate.driver });

      const listed = store.keys();
      const written = store.set("a", 1);
      await Promise.resolve();
      expect(gate.driver.set).not.toHaveBeenCalled();

      gate.release();
      await expect(listed).resolves.toEqual([]);
      await written;
    });

    it("holds a write under a cleared prefix until a clear through another store has finished", async () => {
      const gate = gatedDriver("clear");
      const all = createStore<number>({ driver: gate.driver });
      const users = createStore<number>({ driver: gate.driver, prefix: "user:" });

      const cleared = all.clear();
      const written = users.set("a", 1);
      await Promise.resolve();
      expect(gate.driver.set).not.toHaveBeenCalled();

      gate.release();
      await Promise.all([cleared, written]);
      await expect(users.get("a")).resolves.toBe(1);
    });

    it("does not hold a write outside the cleared prefix", async () => {
      const gate = gatedDriver("clear");
      const drafts = createStore<number>({ driver: gate.driver, prefix: "draft:" });
      const settings = createStore<number>({ driver: gate.driver, prefix: "settings:" });

      const cleared = drafts.clear();
      await settings.set("theme", 1);
      expect(gate.driver.set).toHaveBeenCalledOnce();

      gate.release();
      await cleared;
    });
  });

  describe("drivers", () => {
    it("works with a driver whose methods answer synchronously", async () => {
      const store = createStore<number>({ driver: memoryDriver() });

      await store.set("k", 1);
      await store.update("k", (count) => (count ?? 0) + 1);

      await expect(store.get("k")).resolves.toBe(2);
      await expect(store.has("k")).resolves.toBe(true);
      await expect(store.keys()).resolves.toEqual(["k"]);
      await store.delete("k");
      await store.clear();
      await expect(store.keys()).resolves.toEqual([]);
    });

    it("works with a driver whose methods answer with promises", async () => {
      const store = createStore<number>({ driver: asyncDriver() });

      await store.set("k", 1);
      await store.update("k", (count) => (count ?? 0) + 1);

      await expect(store.get("k")).resolves.toBe(2);
      await expect(store.has("k")).resolves.toBe(true);
      await expect(store.keys()).resolves.toEqual(["k"]);
      await store.delete("k");
      await store.clear();
      await expect(store.keys()).resolves.toEqual([]);
    });
  });

  describe("failures", () => {
    const cause = new Error("backend broke");

    it.each([
      ["get", "get", (store: ReturnType<typeof createStore>) => store.get("k")],
      ["has", "get", (store: ReturnType<typeof createStore>) => store.has("k")],
      ["keys", "keys", (store: ReturnType<typeof createStore>) => store.keys()],
    ] as const)("rejects %s with store.read_failed and the driver's error as cause", async (_, method, call) => {
      const driver = spyDriver();
      driver[method].mockImplementation(() => {
        throw cause;
      });
      const error = await rejection(call(createStore({ driver })));

      expect(error).toBeInstanceOf(StoreError);
      expect(error).toMatchObject({ code: "store.read_failed", cause });
    });

    it.each([
      ["set", "set", (store: ReturnType<typeof createStore>) => store.set("k", 1)],
      ["delete", "delete", (store: ReturnType<typeof createStore>) => store.delete("k")],
      ["clear", "clear", (store: ReturnType<typeof createStore>) => store.clear()],
      ["update", "set", (store: ReturnType<typeof createStore>) => store.update("k", () => 1)],
      [
        "update removing a key",
        "delete",
        (store: ReturnType<typeof createStore>) => store.update("k", () => undefined),
      ],
    ] as const)("rejects %s with store.write_failed and the driver's error as cause", async (_, method, call) => {
      const driver = spyDriver();
      driver[method].mockRejectedValue(cause);
      const error = await rejection(call(createStore({ driver })));

      expect(error).toBeInstanceOf(StoreError);
      expect(error).toMatchObject({ code: "store.write_failed", cause });
    });

    it("rejects with store.quota_exceeded when the driver throws a QuotaExceededError", async () => {
      const driver = spyDriver();
      const quota = new DOMException("The quota has been exceeded.", "QuotaExceededError");
      driver.set.mockRejectedValue(quota);

      const error = await rejection(createStore({ driver }).set("k", 1));

      expect(error).toMatchObject({ code: "store.quota_exceeded", cause: quota });
    });

    it("rejects with store.quota_exceeded when the driver throws an ENOSPC error", async () => {
      const driver = spyDriver();
      const full = Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      driver.set.mockRejectedValue(full);

      const error = await rejection(createStore({ driver }).set("k", 1));

      expect(error).toMatchObject({ code: "store.quota_exceeded", cause: full });
    });

    it("rejects a read with store.read_failed even when the driver throws a quota error", async () => {
      const driver = spyDriver();
      const quota = new DOMException("The quota has been exceeded.", "QuotaExceededError");
      driver.get.mockRejectedValue(quota);

      const error = await rejection(createStore({ driver }).get("k"));

      expect(error).toMatchObject({ code: "store.read_failed", cause: quota });
    });

    it("rejects with store.invalid_value and no cause when the stored text is not JSON", async () => {
      const driver = memoryDriver();
      driver.set("k", "{not json");

      const error = await rejection(createStore({ driver }).get("k"));

      expect(error).toBeInstanceOf(StoreError);
      expect(error).toMatchObject({ code: "store.invalid_value" });
      expect((error as StoreError).cause).toBeUndefined();
    });

    it("rejects update with store.read_failed, without calling the updater or writing, when the read fails", async () => {
      const driver = spyDriver();
      driver.get.mockRejectedValue(cause);
      const updater = vi.fn(() => 1);

      const error = await rejection(createStore<number>({ driver }).update("k", updater));

      expect(error).toMatchObject({ code: "store.read_failed", cause });
      expect(updater).not.toHaveBeenCalled();
      expect(driver.set).not.toHaveBeenCalled();
      expect(driver.delete).not.toHaveBeenCalled();
    });

    it("rejects update with the updater's own error and writes nothing when the updater throws", async () => {
      const driver = spyDriver();
      const store = createStore<number>({ driver });
      await store.set("k", 1);
      driver.set.mockClear();
      const thrown = new Error("updater broke");

      const error = await rejection(
        store.update("k", () => {
          throw thrown;
        }),
      );

      expect(error).toBe(thrown);
      expect(driver.set).not.toHaveBeenCalled();
      expect(driver.delete).not.toHaveBeenCalled();
      await expect(store.get("k")).resolves.toBe(1);
    });

    it("rejects update with a TypeError and writes nothing when the updater returns a value JSON cannot hold", async () => {
      const driver = spyDriver();
      const store = createStore<unknown>({ driver });

      await expect(store.update("k", () => new Date())).rejects.toThrow(TypeError);
      expect(driver.set).not.toHaveBeenCalled();
    });

    it("rejects set with a TypeError and writes nothing when the value is not JSON", async () => {
      const driver = spyDriver();
      const store = createStore<unknown>({ driver });

      await expect(store.set("k", Number.NaN)).rejects.toThrow("set: value must be a finite number.");
      expect(driver.set).not.toHaveBeenCalled();
    });
  });

  describe("schema", () => {
    it.each(["sync", "async"] as const)("returns the output of a schema whose validate is %s", async (mode) => {
      const driver = memoryDriver();
      driver.set("k", "21");
      const store = createStore({ driver, schema: doublingSchema(mode) });

      await expect(store.get("k")).resolves.toBe(42);
    });

    it.each(["sync", "async"] as const)(
      "rejects with store.invalid_value and no cause when a %s schema reports issues",
      async (mode) => {
        const driver = memoryDriver();
        driver.set("k", '"secret-text"');
        const store = createStore({ driver, schema: doublingSchema(mode) });

        const error = await rejection(store.get("k"));

        expect(error).toMatchObject({ code: "store.invalid_value" });
        expect((error as StoreError).cause).toBeUndefined();
        expect((error as StoreError).message).not.toContain("secret-text");
      },
    );

    it("writes the schema's input and reads its output", async () => {
      interface Input {
        title: string;
        edits?: number;
      }
      interface Output {
        title: string;
        edits: number;
      }
      const withDefaults: StandardSchemaV1<Input, Output> = {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: (value) => {
            const input = value as Input;
            return { value: { title: input.title, edits: input.edits ?? 0 } };
          },
        },
      };
      const drafts = createStore({ driver: memoryDriver(), schema: withDefaults });

      expectTypeOf(drafts.set).parameter(1).toEqualTypeOf<Input>();
      expectTypeOf(drafts.get).returns.resolves.toEqualTypeOf<Output | undefined>();
      expectTypeOf(drafts.update).parameter(1).parameter(0).toEqualTypeOf<Output | undefined>();
      expectTypeOf(drafts.update).returns.resolves.toEqualTypeOf<Input | undefined>();

      await drafts.set("1", { title: "Hello" });
      await expect(drafts.get("1")).resolves.toEqual({ title: "Hello", edits: 0 });
    });

    it.each(["throws", "rejects"] as const)(
      "rejects with store.invalid_value and no cause when validate %s",
      async (mode) => {
        const driver = memoryDriver();
        driver.set("k", '"secret-text"');
        const failure = new Error("secret-text is not allowed");
        const fail = (): never => {
          throw failure;
        };
        const schema: StandardSchemaV1<unknown> = {
          "~standard": { version: 1, vendor: "test", validate: mode === "throws" ? fail : async () => fail() },
        };

        const error = await rejection(createStore({ driver, schema }).get("k"));

        expect(error).toBeInstanceOf(StoreError);
        expect(error).toMatchObject({ code: "store.invalid_value" });
        expect((error as StoreError).cause).toBeUndefined();
      },
    );

    it("calls validate with this bound to the schema's ~standard object", async () => {
      const driver = memoryDriver();
      driver.set("k", "1");
      const standard = {
        version: 1 as const,
        vendor: "test",
        validate(this: unknown, value: unknown): StandardSchemaV1.Result<unknown> {
          return this === standard ? { value } : { issues: [{ message: "unbound" }] };
        },
      };
      const store = createStore({ driver, schema: { "~standard": standard } });

      await expect(store.get("k")).resolves.toBe(1);
    });

    it("passes the schema's output to the updater", async () => {
      const driver = memoryDriver();
      driver.set("k", "5");
      const store = createStore({ driver, schema: doublingSchema("sync") });
      const updater = vi.fn((value: number | undefined) => value);

      await store.update("k", updater);

      expect(updater).toHaveBeenCalledWith(10);
    });

    it("rejects update with store.invalid_value without calling the updater when the stored value fails the schema", async () => {
      const driver = spyDriver();
      await driver.set("k", '"text"');
      driver.set.mockClear();
      const store = createStore({ driver, schema: doublingSchema("sync") });
      const updater = vi.fn(() => 1);

      await expect(store.update("k", updater)).rejects.toMatchObject({ code: "store.invalid_value" });
      expect(updater).not.toHaveBeenCalled();
      expect(driver.set).not.toHaveBeenCalled();
    });

    it("does not validate the stored value in has", async () => {
      const driver = memoryDriver();
      driver.set("k", '"not a number"');
      const schema = doublingSchema("sync");
      const validate = vi.spyOn(schema["~standard"], "validate");
      const store = createStore({ driver, schema });

      await expect(store.has("k")).resolves.toBe(true);
      expect(validate).not.toHaveBeenCalled();
    });

    it("does not validate a missing value", async () => {
      const schema = doublingSchema("sync");
      const validate = vi.spyOn(schema["~standard"], "validate");
      const store = createStore({ driver: memoryDriver(), schema });

      await expect(store.get("k")).resolves.toBeUndefined();
      expect(validate).not.toHaveBeenCalled();
    });
  });

  describe("programmer errors", () => {
    const store = createStore<number>({ driver: memoryDriver() });

    it("rejects an empty key with a TypeError", async () => {
      await expect(store.get("")).rejects.toThrow(new TypeError("get: key must not be empty."));
    });

    it.each([
      ["a number", 1],
      ["undefined", undefined],
      ["null", null],
      ["an object", {}],
    ])("rejects a key that is %s with a TypeError", async (_, key) => {
      await expect(store.get(key as unknown as string)).rejects.toThrow(new TypeError("get: key must be a string."));
    });

    it("rejects a key with a lone surrogate with a TypeError", async () => {
      await expect(store.set("a\uD800", 1)).rejects.toThrow(
        new TypeError("set: key must be well-formed Unicode, without lone surrogates."),
      );
    });

    it.each([".", ".."])('rejects the key "%s" with a TypeError', async (key) => {
      await expect(store.set(key, 1)).rejects.toThrow(
        new TypeError('set: key must not be "." or ".." with the store\'s prefix.'),
      );
    });

    it('rejects a key that joins with the prefix "." into ".."', async () => {
      const dotted = createStore<number>({ driver: memoryDriver(), prefix: "." });

      await expect(dotted.get(".")).rejects.toThrow(TypeError);
    });

    it.each([
      ["", "x."],
      ["", "..."],
      ["", ".a"],
      ["app:", "."],
      ["app:", ".."],
    ])('accepts prefix "%s" with key "%s", which joined are neither "." nor ".."', async (prefix, key) => {
      const prefixed = createStore<number>({ driver: memoryDriver(), prefix });

      await prefixed.set(key, 1);

      await expect(prefixed.get(key)).resolves.toBe(1);
    });

    it("names the method that was called in a key error", async () => {
      await expect(store.has("")).rejects.toThrow("has: key must not be empty.");
      await expect(store.delete("")).rejects.toThrow("delete: key must not be empty.");
      await expect(store.update("", () => 1)).rejects.toThrow("update: key must not be empty.");
    });

    it("accepts an ASCII key of exactly 512 UTF-8 bytes", async () => {
      await store.set("a".repeat(512), 1);

      await expect(store.get("a".repeat(512))).resolves.toBe(1);
    });

    it("rejects an ASCII key longer than 512 UTF-8 bytes", async () => {
      await expect(store.set("a".repeat(513), 1)).rejects.toThrow(
        new TypeError("set: key is longer than 512 UTF-8 bytes with the store's prefix."),
      );
    });

    it("accepts a multi-byte key of exactly 512 UTF-8 bytes", async () => {
      // "€" takes three bytes and "é" two: 170 * 3 + 2 = 512.
      const key = "€".repeat(170) + "é";

      await expect(store.set(key, 1)).resolves.toBeUndefined();
    });

    it("rejects a multi-byte key longer than 512 UTF-8 bytes though it has fewer than 512 code units", async () => {
      // 171 * 3 = 513 bytes in 171 code units.
      await expect(store.set("€".repeat(171), 1)).rejects.toThrow(TypeError);
    });

    it("rejects a key of 4-byte characters longer than 512 UTF-8 bytes", async () => {
      // Each emoji is two code units and four bytes: 129 * 4 = 516 bytes in 258 code units.
      await expect(store.set("😀".repeat(129), 1)).rejects.toThrow(TypeError);
    });

    it("counts the prefix toward the 512-byte limit", async () => {
      const prefixed = createStore<number>({ driver: memoryDriver(), prefix: "user:" });

      await expect(prefixed.set("a".repeat(507), 1)).resolves.toBeUndefined();
      await expect(prefixed.set("a".repeat(508), 1)).rejects.toThrow(TypeError);
    });

    it("rejects a non-function updater with a TypeError", async () => {
      await expect(store.update("k", 1 as never)).rejects.toThrow(new TypeError("update: updater must be a function."));
    });

    it.each([
      ["null", null],
      ["a string", "driver"],
      ["undefined", undefined],
    ])("throws a TypeError when options is %s", (_, options) => {
      expect(() => createStore(options as never)).toThrow(new TypeError("createStore: options must be an object."));
    });

    it("throws a TypeError naming an unknown option", () => {
      expect(() => createStore({ driver: memoryDriver(), prefx: "a:" } as never)).toThrow(
        new TypeError("createStore: options.prefx is not an option."),
      );
    });

    it("does not quote an unknown option whose name is not an identifier", () => {
      expect(() => createStore({ driver: memoryDriver(), "secret value": 1 } as never)).toThrow(
        new TypeError("createStore: options.[member] is not an option."),
      );
    });

    it("throws a TypeError when the driver is missing", () => {
      expect(() => createStore({} as never)).toThrow(
        new TypeError("createStore: options.driver must be a store driver."),
      );
    });

    it.each(["get", "set", "delete", "keys", "clear"] as const)(
      "throws a TypeError when the driver has no %s method",
      (method) => {
        const driver: Partial<StoreDriver> = { ...memoryDriver() };
        delete driver[method];

        expect(() => createStore({ driver: driver as StoreDriver })).toThrow(
          new TypeError(`createStore: options.driver.${method} must be a function.`),
        );
      },
    );

    it("throws a TypeError when the prefix is not a string", () => {
      expect(() => createStore({ driver: memoryDriver(), prefix: 1 as never })).toThrow(
        new TypeError("createStore: options.prefix must be a string."),
      );
    });

    it("throws a TypeError when the prefix is null, rather than covering the whole backend", () => {
      expect(() => createStore({ driver: memoryDriver(), prefix: null as never })).toThrow(
        new TypeError("createStore: options.prefix must be a string."),
      );
    });

    it.each([
      ["512 ASCII bytes", "a".repeat(512)],
      ["512 bytes of 2-byte characters", "é".repeat(256)],
      ["more than 512 bytes", "a".repeat(600)],
    ])("throws a TypeError when the prefix leaves no room for a key: %s", (_, prefix) => {
      expect(() => createStore({ driver: memoryDriver(), prefix })).toThrow(
        new TypeError("createStore: options.prefix must be shorter than 512 UTF-8 bytes, leaving room for a key."),
      );
    });

    it.each([
      ["511 ASCII bytes", "a".repeat(511)],
      ["510 bytes of 2-byte characters", "é".repeat(255)],
    ])("accepts a prefix of %s, which leaves room for a one-byte key", async (_, prefix) => {
      const prefixed = createStore<number>({ driver: memoryDriver(), prefix });

      await prefixed.set("a", 1);

      await expect(prefixed.get("a")).resolves.toBe(1);
    });

    it("throws a TypeError when the prefix has a lone surrogate", () => {
      expect(() => createStore({ driver: memoryDriver(), prefix: "\uDC00:" })).toThrow(
        new TypeError("createStore: options.prefix must be well-formed Unicode, without lone surrogates."),
      );
    });

    it.each([
      ["null", null],
      ["an object without ~standard", {}],
      ["an object whose ~standard has no validate", { "~standard": { version: 1, vendor: "x" } }],
      ["a function", () => true],
    ])("throws a TypeError when the schema is %s", (_, schema) => {
      expect(() => createStore({ driver: memoryDriver(), schema: schema as never })).toThrow(
        new TypeError("createStore: options.schema must be a Standard Schema."),
      );
    });

    it("does no I/O when it creates a store", () => {
      const driver = spyDriver();

      createStore({ driver, prefix: "a:" });

      for (const method of Object.values(driver)) {
        expect(method).not.toHaveBeenCalled();
      }
    });
  });
});

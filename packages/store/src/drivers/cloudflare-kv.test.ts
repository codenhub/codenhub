import { describe, expect, it, vi } from "vitest";

import { cloudflareKvDriver, type CloudflareKvListPage, type CloudflareKvNamespace } from "./cloudflare-kv";

/** An in-memory KV namespace that lists `pageSize` keys per page, sorted as KV sorts them. */
function fakeNamespace(pageSize = 1000) {
  const entries = new Map<string, string>();
  const namespace = {
    entries,
    get: vi.fn(async (key: string, _type: "text") => entries.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      entries.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      entries.delete(key);
    }),
    list: vi.fn(async ({ prefix, cursor }: { prefix: string; cursor?: string }): Promise<CloudflareKvListPage> => {
      const matching = [...entries.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = cursor === undefined ? 0 : Number(cursor);
      const keys = matching.slice(start, start + pageSize).map((name) => ({ name }));
      const next = start + pageSize;
      return next < matching.length
        ? { keys, list_complete: false, cursor: String(next) }
        : { keys, list_complete: true };
    }),
  } satisfies CloudflareKvNamespace & { entries: Map<string, string> };
  return namespace;
}

describe("cloudflareKvDriver", () => {
  it("returns undefined when KV answers null for a missing key", async () => {
    const driver = cloudflareKvDriver({ namespace: fakeNamespace() });

    await expect(driver.get("missing")).resolves.toBeUndefined();
  });

  it("reads a value as text", async () => {
    const namespace = fakeNamespace();
    namespace.entries.set("k", "value");

    await expect(cloudflareKvDriver({ namespace }).get("k")).resolves.toBe("value");
    expect(namespace.get).toHaveBeenCalledWith("k", "text");
  });

  it("writes a value with put", async () => {
    const namespace = fakeNamespace();

    await cloudflareKvDriver({ namespace }).set("k", "value");

    expect(namespace.entries.get("k")).toBe("value");
  });

  it("removes a key on delete", async () => {
    const namespace = fakeNamespace();
    namespace.entries.set("k", "value");

    await cloudflareKvDriver({ namespace }).delete("k");

    expect(namespace.entries.has("k")).toBe(false);
  });

  it("lists the keys under a prefix", async () => {
    const namespace = fakeNamespace();
    for (const key of ["app:a", "other:b", "app:c"]) {
      namespace.entries.set(key, "1");
    }

    await expect(cloudflareKvDriver({ namespace }).keys("app:")).resolves.toEqual(["app:a", "app:c"]);
  });

  it("lists keys across every page of the listing", async () => {
    const namespace = fakeNamespace(2);
    for (const key of ["a", "b", "c", "d", "e"]) {
      namespace.entries.set(key, "1");
    }

    await expect(cloudflareKvDriver({ namespace }).keys("")).resolves.toEqual(["a", "b", "c", "d", "e"]);
    expect(namespace.list.mock.calls.map(([options]) => options)).toEqual([
      { prefix: "" },
      { prefix: "", cursor: "2" },
      { prefix: "", cursor: "4" },
    ]);
  });

  it("deletes every listed key under the prefix on clear, across pages", async () => {
    const namespace = fakeNamespace(2);
    for (const key of ["app:a", "app:b", "app:c", "other:d"]) {
      namespace.entries.set(key, "1");
    }

    await cloudflareKvDriver({ namespace }).clear("app:");

    expect([...namespace.entries.keys()]).toEqual(["other:d"]);
    expect(namespace.delete).toHaveBeenCalledTimes(3);
  });

  it("rejects on clear only after every other delete has finished", async () => {
    const namespace = fakeNamespace();
    namespace.entries.set("a", "1");
    namespace.entries.set("b", "1");
    const failure = new Error("delete failed");
    namespace.delete.mockImplementation(async (key: string) => {
      if (key === "a") {
        throw failure;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      namespace.entries.delete(key);
    });

    await expect(cloudflareKvDriver({ namespace }).clear("")).rejects.toBe(failure);
    expect([...namespace.entries.keys()]).toEqual(["a"]);
  });

  it("throws a TypeError when the namespace is missing", () => {
    expect(() => cloudflareKvDriver({} as never)).toThrow(
      new TypeError("cloudflareKvDriver: options.namespace must be a KV binding."),
    );
  });

  it("throws a TypeError naming an unknown option", () => {
    expect(() => cloudflareKvDriver({ namespace: fakeNamespace(), binding: 1 } as never)).toThrow(
      new TypeError("cloudflareKvDriver: options.binding is not an option."),
    );
  });
});

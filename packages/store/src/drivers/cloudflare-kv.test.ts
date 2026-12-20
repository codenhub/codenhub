import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cloudflareKvDriver,
  type CloudflareKvListPage,
  type CloudflareKvMetadata,
  type CloudflareKvNamespace,
} from "./cloudflare-kv";

/** An in-memory KV namespace that lists `pageSize` keys per page, sorted as KV sorts them. */
function fakeNamespace(pageSize = 1000) {
  const entries = new Map<string, string>();
  const metadata = new Map<string, unknown>();
  const namespace = {
    entries,
    metadata,
    get: vi.fn(async (key: string | string[], _type: "text") => {
      if (typeof key === "string") {
        return entries.get(key) ?? null;
      }
      if (key.length > 100) {
        throw new Error("KV takes at most 100 keys per get.");
      }
      return new Map(key.map((name) => [name, entries.get(name) ?? null]));
    }) as unknown as CloudflareKvNamespace["get"] & ReturnType<typeof vi.fn>,
    put: vi.fn(
      async (key: string, value: string, options?: { expiration?: number; metadata: CloudflareKvMetadata }) => {
        entries.set(key, value);
        // As KV does, a write without metadata drops the metadata the key had.
        metadata.set(key, options?.metadata);
      },
    ),
    delete: vi.fn(async (key: string) => {
      entries.delete(key);
      metadata.delete(key);
    }),
    list: vi.fn(async ({ prefix, cursor }: { prefix: string; cursor?: string }): Promise<CloudflareKvListPage> => {
      const matching = [...entries.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = cursor === undefined ? 0 : Number(cursor);
      const keys = matching
        .slice(start, start + pageSize)
        .map((name) => (metadata.get(name) === undefined ? { name } : { name, metadata: metadata.get(name) }));
      const next = start + pageSize;
      return next < matching.length
        ? { keys, list_complete: false, cursor: String(next) }
        : { keys, list_complete: true };
    }),
  } satisfies CloudflareKvNamespace & { entries: Map<string, string>; metadata: Map<string, unknown> };
  return namespace;
}

describe("cloudflareKvDriver", () => {
  it("reads many keys 100 per request, in the order asked, with undefined for missing ones", async () => {
    const namespace = fakeNamespace();
    const keys = Array.from({ length: 250 }, (_, index) => `k${String(index)}`);
    for (const key of keys.slice(1)) {
      namespace.entries.set(key, key);
    }
    const driver = cloudflareKvDriver({ namespace });

    await expect(driver.getMany?.(keys)).resolves.toEqual([undefined, ...keys.slice(1)]);
    expect(namespace.get.mock.calls.map(([batch]) => (batch as string[]).length)).toEqual([100, 100, 50]);
  });

  it("reads every entry under a prefix from the listing and bulk reads", async () => {
    const namespace = fakeNamespace(2);
    for (const key of ["p:a", "p:b", "p:c", "q:a"]) {
      namespace.entries.set(key, key);
    }
    const driver = cloudflareKvDriver({ namespace });

    await expect(driver.entries?.("p:")).resolves.toEqual([
      ["p:a", "p:a"],
      ["p:b", "p:b"],
      ["p:c", "p:c"],
    ]);
  });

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

  describe("expiry", () => {
    const NOW = 1_800_000_000_000;

    afterEach(() => {
      vi.useRealTimers();
    });

    it("writes a value without expiry with no options, so KV drops any earlier expiration", async () => {
      const namespace = fakeNamespace();

      await cloudflareKvDriver({ namespace }).set("k", "1");

      expect(namespace.put.mock.calls).toEqual([["k", "1"]]);
    });

    it("passes the expiry as KV's expiration in seconds, rounded up, with the exact expiry as metadata", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      const namespace = fakeNamespace();
      const expiresAt = NOW + 3_600_000 + 1;

      await cloudflareKvDriver({ namespace }).set("k", "text", expiresAt);

      expect(namespace.put).toHaveBeenCalledWith("k", "text", {
        expiration: NOW / 1000 + 3601,
        metadata: { expiresAt },
      });
    });

    it("asks KV to keep a value that expires sooner than 60 seconds for at least 60 seconds", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW + 400);
      const namespace = fakeNamespace();

      await cloudflareKvDriver({ namespace }).set("k", "text", NOW + 1000);

      expect(namespace.put).toHaveBeenCalledWith("k", "text", {
        expiration: NOW / 1000 + 61,
        metadata: { expiresAt: NOW + 1000 },
      });
    });

    it("keeps a short expiry 60 seconds ahead of KV's clock when a second begins before the write arrives", async () => {
      // KV rejects an expiration under 60 seconds past its own clock, in whole seconds (#1084).
      vi.useFakeTimers({ toFake: ["Date"] });
      // A clock on a whole second leaves the least room; rounding it up would add none.
      vi.setSystemTime(NOW);
      const namespace = fakeNamespace();
      const put = namespace.put.getMockImplementation();
      namespace.put.mockImplementation(async (key, value, options) => {
        vi.setSystemTime(NOW + 1002);
        if ((options?.expiration ?? Infinity) < Math.floor(Date.now() / 1000) + 60) {
          throw new Error("KV PUT failed: 400 Expiration times must be at least 60 seconds in the future.");
        }
        return put?.(key, value, options);
      });

      await cloudflareKvDriver({ namespace }).set("k", "text", NOW + 1100);

      expect(namespace.entries.get("k")).toBe("text");
    });

    it("leaves out KV's expiration past the latest one KV takes, keeping the metadata", async () => {
      const namespace = fakeNamespace();
      const expiresAt = 2_147_483_648_000;

      await cloudflareKvDriver({ namespace }).set("k", "text", expiresAt);

      expect(namespace.put).toHaveBeenCalledWith("k", "text", { metadata: { expiresAt } });
    });

    it("lists the expiries under a prefix from the metadata, across pages, without reading values", async () => {
      const namespace = fakeNamespace(2);
      const driver = cloudflareKvDriver({ namespace });
      await driver.set("p:a", "1", NOW + 1);
      await driver.set("p:b", "1");
      await driver.set("p:c", "1", NOW + 3);
      await driver.set("q:d", "1", NOW + 4);
      namespace.metadata.set("p:e", { other: true });
      namespace.entries.set("p:e", "1");

      expect(await driver.expiries?.("p:")).toEqual(
        new Map([
          ["p:a", NOW + 1],
          ["p:c", NOW + 3],
        ]),
      );
      expect(namespace.get).not.toHaveBeenCalled();
    });
  });

  it("throws a TypeError naming an unknown option", () => {
    expect(() => cloudflareKvDriver({ namespace: fakeNamespace(), binding: 1 } as never)).toThrow(
      new TypeError("cloudflareKvDriver: options.binding is not an option."),
    );
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { RouterError } from "./errors";
import {
  decodeOutcome,
  drainQueue,
  jsonSerializer,
  QUEUE_NAME,
  settledThenable,
  type EncodedReads,
  type HydrationEntry,
  type LoadEntry,
  type StateEntry,
} from "./hydration";
import { encodeOutcome, loadEntry, scriptBody, scriptTag, stateEntry } from "./hydration-scripts";
import type { ReadSet, RenderSnapshot, Serializer, SlotOutcome, SlotReads, SlotView } from "./internal";
import { NotFound } from "./route";
import type { EncodedReadSet } from "./tracking";
import type { RouterState } from "./types";

// `tracking.ts` is another package's work; the codec only needs its read-set encoding.
vi.mock("./tracking", () => ({
  encodeReads: (reads: ReadSet) => ({
    params: reads.params === "all" ? "all" : [...reads.params],
    search: reads.search === "all" ? "all" : [...reads.search],
    location: reads.location,
  }),
}));

const NOTHING: ReadSet = {
  params: new Set(),
  search: new Set(),
  location: false,
};
const everything: ReadSet = { params: "all", search: "all", location: true };

const globals = globalThis as unknown as Record<string, unknown>;

interface FakeSlot extends SlotView {
  resolve(outcome: SlotOutcome, reads?: SlotReads): void;
}

const fakeSlot = (
  level: number,
  options: {
    promise?: boolean;
    outcome?: SlotOutcome | null;
    reads?: SlotReads;
  } = {},
): FakeSlot => {
  let outcome = options.outcome ?? null;
  let reads: SlotReads = options.reads ?? {
    reads: everything,
    readsParent: true,
  };
  let settle!: (value: SlotOutcome) => void;
  const settled = new Promise<SlotOutcome>((resolve) => {
    settle = resolve;
  });
  if (outcome !== null) {
    settle(outcome);
  }
  return {
    id: level + 100,
    level,
    page: "/p",
    parent: null,
    status: () => (outcome === null ? "pending" : options.promise ? (outcome.ok ? "fulfilled" : "rejected") : "value"),
    isPromise: () => options.promise === true,
    outcome: () => outcome,
    settledAt: () => (outcome === null ? null : 1),
    reads: () => reads,
    settled: () => settled,
    resolve(next, nextReads) {
      outcome = next;
      if (nextReads !== undefined) {
        reads = nextReads;
      }
      settle(next);
    },
  };
};

const snapshot = (overrides: Partial<RenderSnapshot> = {}): RenderSnapshot => ({
  stream: "s1",
  state: {} as RouterState,
  href: "http://localhost/users/1?tab=a",
  levels: [0, 1],
  skip: [],
  guards: { records: [] },
  slots: [null, null],
  action: null,
  signal: new AbortController().signal,
  // The state entry reads none of the writers.
  scripts: { streams: () => false, state: () => "", load: async () => "" },
  ...overrides,
});

const evaluate = (body: string): unknown[] => {
  delete globals[QUEUE_NAME];
  new Function(body)();
  const queue = globals[QUEUE_NAME] as unknown[];
  delete globals[QUEUE_NAME];
  return queue;
};

const rejectionsDuring = async (run: () => Promise<void>): Promise<unknown[]> => {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => seen.push(reason);
  process.on("unhandledRejection", listener);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    process.off("unhandledRejection", listener);
  }
  return seen;
};

beforeEach(() => {
  delete globals[QUEUE_NAME];
});

afterEach(() => {
  delete globals[QUEUE_NAME];
  vi.restoreAllMocks();
});

describe("escaping", () => {
  const hostile = "</script><script>alert(1)</script><!-- a -->     ' \" \\ ";
  const entry: LoadEntry = {
    t: "load",
    stream: "s",
    route: 3,
    result: { ok: true, value: JSON.stringify({ text: hostile }) },
    reads: { params: [], search: [], location: false },
    readsParent: false,
  };

  it("emits no character that ends a script, opens a comment, or ends a line in a string", () => {
    const body = scriptBody(entry);
    expect(body).not.toContain("<");
    expect(body).not.toContain(" ");
    expect(body).not.toContain(" ");
    expect(body).toContain("\\u003c");
    expect(body).toContain("\\u2028");
    expect(body).toContain("\\u2029");
  });

  it("evaluates to the pushed entry, whatever the text holds", () => {
    const [pushed] = evaluate(scriptBody(entry));
    expect(typeof pushed).toBe("string");
    expect(JSON.parse(pushed as string)).toEqual(entry);
    const { result } = JSON.parse(pushed as string) as LoadEntry;
    const value = JSON.parse("value" in result ? result.value : "{}") as {
      text: string;
    };
    expect(value.text).toBe(hostile);
  });

  it("survives an HTML parser as one script whose text is the body", () => {
    const tag = scriptTag(entry);
    const container = document.createElement("div");
    container.innerHTML = `<p>before</p>${tag}<p>after</p>`;
    const scripts = container.querySelectorAll("script");
    expect(scripts).toHaveLength(1);
    expect(container.querySelectorAll("p")).toHaveLength(2);
    expect(scripts[0]?.textContent).toBe(scriptBody(entry));
    const parsed = new DOMParser().parseFromString(`<!doctype html><body>${tag}</body>`, "text/html");
    expect(parsed.querySelectorAll("script")).toHaveLength(1);
    expect(parsed.body.textContent).toBe(scriptBody(entry));
  });

  it("escapes a custom serializer's output the same way", () => {
    const custom: Serializer = {
      stringify: (value) => `<<${String(value)}>>`,
      parse: (text) => text,
    };
    const outcome = encodeOutcome({ ok: true, value: "</script> " }, custom);
    const body = scriptBody({ ...entry, result: outcome });
    expect(body).not.toContain("<");
    expect(body).not.toContain(" ");
    const [pushed] = evaluate(body);
    const roundTripped = JSON.parse(pushed as string) as LoadEntry;
    expect(decodeOutcome(roundTripped.result, custom)).toEqual({
      ok: true,
      value: "<<</script> >>",
    });
  });

  it("escapes the state entry the same way", () => {
    const state: StateEntry = {
      t: "state",
      stream: "s",
      v: 1,
      href: "http://localhost/</script>?q= ",
      routes: [0],
      skip: [],
      guards: [],
      slots: [],
    };
    const body = scriptBody(state);
    expect(body).not.toContain("<");
    expect(JSON.parse(evaluate(body)[0] as string)).toEqual(state);
  });
});

describe("scriptTag", () => {
  const entry: HydrationEntry = {
    t: "load",
    stream: "s",
    route: 0,
    result: { skip: true },
    reads: { params: "all", search: "all", location: true },
    readsParent: false,
  };

  it("has no nonce attribute without a nonce", () => {
    expect(scriptTag(entry)).toBe(`<script>${scriptBody(entry)}</script>`);
    expect(scriptTag(entry, "")).toBe(`<script>${scriptBody(entry)}</script>`);
  });

  it("carries the nonce as an attribute", () => {
    const container = document.createElement("div");
    container.innerHTML = scriptTag(entry, "abc123");
    expect(container.querySelector("script")?.getAttribute("nonce")).toBe("abc123");
  });

  it("escapes a nonce that would leave the attribute", () => {
    const nonce = `x" onload="alert(1)' ><img src=x>&amp;`;
    const tag = scriptTag(entry, nonce);
    const container = document.createElement("div");
    container.innerHTML = tag;
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelectorAll("script")).toHaveLength(1);
    const script = container.querySelector("script");
    expect(script?.getAttribute("nonce")).toBe(nonce);
    expect(script?.hasAttribute("onload")).toBe(false);
  });
});

describe("outcomes", () => {
  it("encodes a value with the JSON serializer by default", () => {
    expect(encodeOutcome({ ok: true, value: { a: [1, "x"] } }, jsonSerializer)).toEqual({
      ok: true,
      value: '{"a":[1,"x"]}',
    });
    expect(decodeOutcome({ ok: true, value: '{"a":[1,"x"]}' }, jsonSerializer)).toEqual({
      ok: true,
      value: { a: [1, "x"] },
    });
  });

  it("round-trips a load that returned undefined, which JSON cannot write", () => {
    const outcome = encodeOutcome({ ok: true, value: undefined }, jsonSerializer);
    expect("skip" in outcome).toBe(false);
    const decoded = decodeOutcome(outcome, jsonSerializer);
    expect(decoded).toEqual({ ok: true, value: undefined });
  });

  it("uses a custom serializer for both directions", () => {
    const calls: string[] = [];
    const custom: Serializer = {
      stringify: (value) => {
        calls.push("stringify");
        return `D:${(value as Date).toISOString()}`;
      },
      parse: (text) => {
        calls.push("parse");
        return new Date(text.slice(2));
      },
    };
    const date = new Date("2026-01-02T03:04:05.000Z");
    const outcome = encodeOutcome({ ok: true, value: date }, custom);
    expect(outcome).toEqual({ ok: true, value: "D:2026-01-02T03:04:05.000Z" });
    const decoded = decodeOutcome(outcome, custom);
    expect(decoded).toEqual({ ok: true, value: date });
    expect((decoded as { value: unknown }).value).toBeInstanceOf(Date);
    expect(calls).toEqual(["stringify", "parse"]);
  });

  it("gives a skip for a value no serializer can write", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(encodeOutcome({ ok: true, value: circular }, jsonSerializer)).toEqual({ skip: true });
    expect(encodeOutcome({ ok: true, value: 1n }, jsonSerializer)).toEqual({
      skip: true,
    });
  });

  it("gives a skip when a serializer throws or returns something that is not text", () => {
    const throws: Serializer = {
      stringify: () => {
        throw new Error("secret detail");
      },
      parse: () => 0,
    };
    const notText = {
      stringify: () => 42,
      parse: () => 0,
    } as unknown as Serializer;
    expect(encodeOutcome({ ok: true, value: 1 }, throws)).toEqual({
      skip: true,
    });
    expect(encodeOutcome({ ok: true, value: 1 }, notText)).toEqual({
      skip: true,
    });
  });

  it("gives a skip for a promise nested in the value, which JSON would turn into {}", () => {
    const promise = Promise.resolve(1);
    expect(encodeOutcome({ ok: true, value: { deep: { promise } } }, jsonSerializer)).toEqual({ skip: true });
    expect(encodeOutcome({ ok: true, value: [promise] }, jsonSerializer)).toEqual({ skip: true });
    expect(
      // oxlint-disable-next-line unicorn/no-thenable -- a value that looks like a promise is what the test sends
      encodeOutcome({ ok: true, value: { then: () => 1 } }, jsonSerializer),
    ).toEqual({ skip: true });
  });

  it("leaves nested promises to a custom serializer", () => {
    const custom: Serializer = { stringify: () => "custom", parse: () => 0 };
    expect(encodeOutcome({ ok: true, value: { promise: Promise.resolve(1) } }, custom)).toEqual({
      ok: true,
      value: "custom",
    });
  });

  it("decodes a skip to null, and so a value its serializer cannot read", () => {
    expect(decodeOutcome({ skip: true }, jsonSerializer)).toBeNull();
    expect(decodeOutcome({ ok: true, value: "{not json" }, jsonSerializer)).toBeNull();
  });
});

describe("error records", () => {
  const secret = "token=hunter2 at /srv/app/db.ts";

  it("keeps a NotFound as a recognizable record", () => {
    expect(encodeOutcome({ ok: false, error: new NotFound() }, jsonSerializer)).toEqual({
      ok: false,
      error: { name: "NotFound", message: "Not found", notFound: true },
    });
  });

  it("keeps a RouterError's code and message", () => {
    const error = new RouterError("router.invalid_search", "The search of route /users is not valid.");
    expect(encodeOutcome({ ok: false, error }, jsonSerializer)).toEqual({
      ok: false,
      error: {
        name: "RouterError",
        message: error.message,
        code: "router.invalid_search",
      },
    });
  });

  it("redacts every other error to a generic message", () => {
    const error = Object.assign(new Error(secret, { cause: new Error("inner secret") }), {
      sql: "select * from users where password = 'x'",
      status: 500,
    });
    error.stack = `Error: ${secret}\n    at /srv/app/db.ts:1:1`;
    const outcome = encodeOutcome({ ok: false, error }, jsonSerializer);
    if (!("error" in outcome)) {
      throw new Error("expected an error record");
    }
    const record = outcome.error;
    expect(Object.keys(record).sort()).toEqual(["message", "name"]);
    expect(record.name).toBe("Error");
    const text = JSON.stringify(outcome);
    for (const leak of ["hunter2", "/srv/app", "inner secret", "select *", "stack", "cause", "sql"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("redacts what is not even an Error, and a lookalike of a known kind", () => {
    const lookalike = Object.assign(new Error(secret), {
      name: "NotFound",
      code: "router.invalid_search",
    });
    for (const error of [secret, { message: secret }, null, undefined, lookalike]) {
      const outcome = encodeOutcome({ ok: false, error }, jsonSerializer);
      expect(JSON.stringify(outcome)).not.toContain("hunter2");
      expect(JSON.stringify(outcome)).not.toContain("notFound");
    }
  });

  it("puts no detail in the HTML or the logs", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    const error = new Error(secret);
    const entry: LoadEntry = {
      t: "load",
      stream: "s",
      route: 0,
      result: encodeOutcome({ ok: false, error }, jsonSerializer),
      reads: { params: [], search: [], location: false },
      readsParent: false,
    };
    const html = scriptTag(entry, "n");
    expect(html).not.toContain("hunter2");
    expect(html).not.toContain("/srv/app");
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it("revives NotFound, RouterError, and an ordinary Error", () => {
    const notFound = decodeOutcome(
      encodeOutcome({ ok: false, error: new NotFound() }, jsonSerializer),
      jsonSerializer,
    ) as { ok: false; error: unknown };
    expect(notFound.ok).toBe(false);
    expect(notFound.error).toBeInstanceOf(NotFound);

    const original = new RouterError("router.method_not_allowed", "No action handles this submission.");
    const router = decodeOutcome(encodeOutcome({ ok: false, error: original }, jsonSerializer), jsonSerializer) as {
      ok: false;
      error: RouterError;
    };
    expect(router.error).toBeInstanceOf(RouterError);
    expect(router.error.code).toBe("router.method_not_allowed");
    expect(router.error.message).toBe(original.message);

    const plain = decodeOutcome(
      encodeOutcome({ ok: false, error: new TypeError(secret) }, jsonSerializer),
      jsonSerializer,
    ) as { ok: false; error: Error };
    expect(plain.error).toBeInstanceOf(Error);
    expect(plain.error).not.toBeInstanceOf(NotFound);
    expect(plain.error).not.toBeInstanceOf(RouterError);
    expect(plain.error.message).not.toContain("hunter2");
  });

  it("does not trust a record from the page to name its own class", () => {
    const forged = decodeOutcome(
      {
        ok: false,
        error: { name: "RouterError", message: "x", code: "not.a.router.code" },
      },
      jsonSerializer,
    ) as { ok: false; error: unknown };
    expect(forged.error).toBeInstanceOf(Error);
    expect(forged.error).not.toBeInstanceOf(RouterError);
    for (const code of ["toString", "__proto__", "constructor", "hasOwnProperty"]) {
      const inherited = decodeOutcome(
        { ok: false, error: { name: "RouterError", message: "x", code } },
        jsonSerializer,
      );
      expect(inherited && !inherited.ok && inherited.error).not.toBeInstanceOf(RouterError);
    }
    const malformed = decodeOutcome({ ok: false, error: null } as never, jsonSerializer) as {
      ok: false;
      error: unknown;
    };
    expect(malformed.error).toBeInstanceOf(Error);
  });
});

describe("settledThenable", () => {
  it("is fulfilled with `status` and `value` that React's `use` reads without suspending", async () => {
    const thenable = settledThenable({
      ok: true,
      value: { a: 1 },
    }) as Promise<unknown> & {
      status: string;
      value: unknown;
    };
    expect(thenable.status).toBe("fulfilled");
    expect(thenable.value).toEqual({ a: 1 });
    await expect(thenable).resolves.toEqual({ a: 1 });
  });

  it("is rejected with `status` and `reason`, and no unhandled rejection when nobody reads it", async () => {
    const error = new RouterError("router.invalid_search", "bad");
    const rejections = await rejectionsDuring(async () => {
      const thenable = settledThenable({
        ok: false,
        error,
      }) as Promise<unknown> & { status: string; reason: unknown };
      expect(thenable.status).toBe("rejected");
      expect(thenable.reason).toBe(error);
    });
    expect(rejections).toEqual([]);
  });

  it("still rejects for a consumer that does read it", async () => {
    const error = new Error("x");
    await expect(settledThenable({ ok: false, error })).rejects.toBe(error);
  });
});

describe("stateEntry", () => {
  it("lists the branch, skip set, guard reads, slots, and action", () => {
    const value = fakeSlot(0, {
      outcome: { ok: true, value: { id: 1 } },
      reads: {
        reads: { params: new Set(["id"]), search: new Set(), location: false },
        readsParent: false,
      },
    });
    const pending = fakeSlot(1, { promise: true });
    const entry = stateEntry(
      snapshot({
        levels: [0, 1, 2],
        skip: [7],
        guards: {
          records: [
            {
              level: 0,
              inputs: { params: {}, search: () => ({}), location: {} as never },
              reads: {
                params: new Set(["b", "a"]),
                search: "all",
                location: true,
              },
            },
          ],
        },
        slots: [value, pending, null],
        action: { level: 1, outcome: { ok: true, value: "saved" } },
      }),
      jsonSerializer,
    );
    expect(entry).toEqual({
      t: "state",
      stream: "s1",
      v: 1,
      href: "http://localhost/users/1?tab=a",
      routes: [0, 1, 2],
      skip: [7],
      guards: [
        {
          route: 0,
          reads: { params: ["b", "a"], search: "all", location: true },
        },
      ],
      slots: [
        {
          route: 0,
          kind: "value",
          result: { ok: true, value: '{"id":1}' },
          reads: { params: ["id"], search: [], location: false },
          readsParent: false,
        },
        { route: 1, kind: "promise" },
      ],
      action: { route: 1, result: { ok: true, value: '"saved"' } },
    });
  });

  it("leaves `action` out without a submission", () => {
    expect("action" in stateEntry(snapshot(), jsonSerializer)).toBe(false);
  });

  it("streams a promise slot even when it settled before the state was written", () => {
    const settled = fakeSlot(1, {
      promise: true,
      outcome: { ok: true, value: 5 },
    });
    const entry = stateEntry(snapshot({ slots: [null, settled] }), jsonSerializer);
    expect(entry.slots).toEqual([{ route: 1, kind: "promise" }]);
  });

  it("records a load that threw synchronously as an error value, redacted", () => {
    const slot = fakeSlot(0, {
      outcome: { ok: false, error: new Error("secret") },
    });
    const entry = stateEntry(snapshot({ slots: [slot, null] }), jsonSerializer);
    const first = entry.slots[0];
    expect(first).toMatchObject({
      route: 0,
      kind: "value",
      result: { ok: false, error: { name: "Error" } },
    });
    expect(JSON.stringify(entry)).not.toContain("secret");
  });

  it("gives a skip for a value that cannot be serialized, with its reads", () => {
    const slot = fakeSlot(0, {
      outcome: { ok: true, value: () => 1 },
      reads: { reads: NOTHING, readsParent: false },
    });
    const custom: Serializer = {
      stringify: () => {
        throw new Error("no");
      },
      parse: () => 0,
    };
    const entry = stateEntry(snapshot({ slots: [slot, null] }), custom);
    expect(entry.slots[0]).toMatchObject({
      kind: "value",
      result: { skip: true },
    });
  });

  it("gives a skip for an action result that cannot be serialized", () => {
    const entry = stateEntry(snapshot({ action: { level: 0, outcome: { ok: true, value: 1n } } }), jsonSerializer);
    expect(entry.action).toEqual({ route: 0, result: { skip: true } });
  });
});

describe("loadEntry", () => {
  it("resolves once the slot settled, with its final reads including `parent`", async () => {
    const slot = fakeSlot(4, { promise: true });
    const pending = loadEntry("s1", slot, jsonSerializer);
    let done = false;
    // oxlint-disable-next-line promise/prefer-await-to-then -- awaiting would wait for the promise the test checks is pending
    void pending.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    slot.resolve(
      { ok: true, value: [1, 2] },
      {
        reads: {
          params: new Set(["id"]),
          search: new Set(["q"]),
          location: false,
        },
        readsParent: true,
      },
    );
    expect(await pending).toEqual({
      t: "load",
      stream: "s1",
      route: 4,
      result: { ok: true, value: "[1,2]" },
      reads: { params: ["id"], search: ["q"], location: false },
      readsParent: true,
    });
  });

  it("records a rejection as an error record", async () => {
    const slot = fakeSlot(4, {
      promise: true,
      outcome: { ok: false, error: new NotFound() },
    });
    const entry = await loadEntry("s1", slot, jsonSerializer);
    expect(entry.result).toEqual({
      ok: false,
      error: { name: "NotFound", message: "Not found", notFound: true },
    });
  });

  it("gives a skip when only the late value cannot be serialized, and still resolves", async () => {
    const slot = fakeSlot(4, { promise: true });
    const pending = loadEntry("s1", slot, jsonSerializer);
    slot.resolve({ ok: true, value: { nested: Promise.resolve(1) } });
    const entry = await pending;
    expect(entry.result).toEqual({ skip: true });
  });
});

describe("drainQueue", () => {
  const push = (entry: HydrationEntry): void => {
    new Function(scriptBody(entry))();
  };
  const load = (stream: string, route: number): LoadEntry => ({
    t: "load",
    stream,
    route,
    result: { ok: true, value: String(route) },
    reads: { params: [], search: [], location: false },
    readsParent: false,
  });
  const state = (stream: string): StateEntry => ({
    t: "state",
    stream,
    v: 1,
    href: "http://localhost/",
    routes: [0],
    skip: [],
    guards: [],
    slots: [],
  });

  it("is null without a document, such as on a server or in a worker", () => {
    vi.stubGlobal("document", undefined);
    try {
      expect(drainQueue()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hands over the state entry once", () => {
    push(state("a"));
    const queue = drainQueue();
    expect(queue?.take()).toEqual(state("a"));
    expect(queue?.take()).toBeNull();
  });

  it("is empty when no script ran", () => {
    expect(drainQueue()?.take()).toBeNull();
  });

  it("returns the same queue on every call, so the entries are adopted once", () => {
    push(state("a"));
    const first = drainQueue();
    expect(drainQueue()).toBe(first);
    expect(first?.take()).not.toBeNull();
    expect(drainQueue()?.take()).toBeNull();
  });

  it("delivers load entries that ran before the client attached, then those that run after", () => {
    push(load("a", 1));
    push(load("b", 9));
    push(load("a", 2));
    const queue = drainQueue();
    const seen: number[] = [];
    queue?.listen("a", (entry) => seen.push(entry.route));
    expect(seen).toEqual([1, 2]);
    push(load("a", 3));
    push(load("b", 4));
    expect(seen).toEqual([1, 2, 3]);
  });

  it("takes over `push` of the page's array, so later scripts reach the listener", () => {
    const queue = drainQueue();
    const array = globals[QUEUE_NAME] as unknown[];
    expect(Array.isArray(array)).toBe(true);
    const seen: number[] = [];
    queue?.listen("a", (entry) => seen.push(entry.route));
    expect(Object.hasOwn(array, "push")).toBe(true);
    push(load("a", 5));
    expect(seen).toEqual([5]);
  });

  it("buffers a stream nobody listens to yet, for a listener that attaches later", () => {
    const queue = drainQueue();
    push(load("a", 1));
    const seen: number[] = [];
    queue?.listen("a", (entry) => seen.push(entry.route));
    expect(seen).toEqual([1]);
  });

  it("does not deliver an entry twice to a listener that attaches again", () => {
    push(load("a", 1));
    const queue = drainQueue();
    const first: number[] = [];
    queue?.listen("a", (entry) => first.push(entry.route))();
    const second: number[] = [];
    queue?.listen("a", (entry) => second.push(entry.route));
    expect(first).toEqual([1]);
    expect(second).toEqual([]);
  });

  it("stops delivering after the listener is removed", () => {
    const queue = drainQueue();
    const seen: number[] = [];
    const stop = queue?.listen("a", (entry) => seen.push(entry.route));
    push(load("a", 1));
    stop?.();
    push(load("a", 2));
    expect(seen).toEqual([1]);
  });

  it("discards late records after the stream's final listener detaches", () => {
    const queue = drainQueue();
    queue?.listen("a", () => {})();
    push(load("a", 1));
    const seen: number[] = [];
    queue?.listen("a", (entry) => seen.push(entry.route));
    expect(seen).toEqual([]);
  });

  it("keeps state entries of other streams for a later take", () => {
    push(state("a"));
    push(state("b"));
    const queue = drainQueue();
    expect(queue?.take()?.stream).toBe("a");
    expect(queue?.take()?.stream).toBe("b");
    expect(queue?.take()).toBeNull();
  });

  it("takes a state entry that arrives after attaching", () => {
    const queue = drainQueue();
    expect(queue?.take()).toBeNull();
    push(state("late"));
    expect(queue?.take()?.stream).toBe("late");
  });

  it("ignores what is not a pushed entry, and a listener that throws does not stop the others", () => {
    const queue = drainQueue();
    const array = globals[QUEUE_NAME] as { push(...items: unknown[]): number };
    const seen: number[] = [];
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (error: unknown) => reported.push(error));
    try {
      queue?.listen("a", () => {
        throw new Error("listener");
      });
      queue?.listen("a", (entry) => seen.push(entry.route));
      array.push("{not json", 42, null, "[]", JSON.stringify({ t: "other" }), JSON.stringify({ t: "load" }));
      expect(() => push(load("a", 1))).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(seen).toEqual([1]);
    expect(reported).toHaveLength(1);
    expect(queue?.take()).toBeNull();
  });
});

it("types the payload's reads with the flags for taking params and search", () => {
  expectTypeOf<EncodedReads>().toEqualTypeOf<EncodedReadSet>();
});

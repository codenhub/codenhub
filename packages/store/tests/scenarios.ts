import type * as store from "../src/index";

/*
 * The driver contract, as checks every driver runs against the built package: each browser engine
 * through Playwright, workerd through Miniflare, and Node.js through Vitest. The module and the driver
 * are given to each check rather than imported, so this file imports nothing at run time: the browser
 * page, the worker and the Node.js suite each load it beside the package from their own place.
 */

/** The package as the scenarios use it. */
export type StoreModule = typeof store;

/** What a runner knows about the driver under test. */
export interface DriverUnderTest {
  /**
   * Opens the backend again: a new driver object over the same, already emptied storage. Two calls
   * give two objects that see each other's writes.
   */
  readonly open: () => store.StoreDriver;
  /** The longest key, in UTF-8 bytes with the prefix, that the driver holds. */
  readonly longestKey: number;
}

type Scenario = (module: StoreModule, driver: DriverUnderTest) => Promise<void>;

function check(condition: boolean, what: string, actual?: unknown): void {
  if (!condition) {
    throw new Error(`${what}: ${JSON.stringify(actual)}`);
  }
}

function same(actual: unknown, expected: unknown, what: string): void {
  check(JSON.stringify(actual) === JSON.stringify(expected), what, actual);
}

/** Resolves to the error `promise` rejects with, or fails the scenario when it fulfils. */
async function rejection(promise: Promise<unknown>, what: string): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error(`${what}: fulfilled`);
}

async function expectStoreError(module: StoreModule, promise: Promise<unknown>, code: string): Promise<void> {
  const error = await rejection(promise, code);
  check(error instanceof module.StoreError && error.code === code, `rejects with ${code}`, String(error));
}

/** Resolves after `ms` milliseconds of real time, for values that expire. */
async function pause(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * A lifetime short enough to wait out. A scenario that needs a value alive must not count on it
 * outlasting more than a write and a read: on a busy machine, a few IndexedDB transactions in one
 * browser took longer.
 */
const SHORT_TTL = 300;

/** A lifetime no scenario outlasts. */
const HOUR = 60 * 60 * 1000;

/** The expiry in the header of stored text, which fails the scenario when there is none. */
function expiryOf(text: string | undefined): number {
  const header = /^!e:(\d+);/.exec(text ?? "");
  check(header !== null, "stored text has an expiry header", text);
  return Number(header![1]);
}

const VALUES: readonly unknown[] = [
  null,
  true,
  false,
  0,
  -1.5,
  Number.MAX_SAFE_INTEGER,
  "",
  'text with "quotes", \\ backslashes, \n newlines and   separators',
  "ü 漢字 😀",
  [],
  [1, "two", null, [3]],
  {},
  { nested: { list: [{ deep: true }] }, "key with spaces": 1, __proto__x: 2 },
];

const SPECIAL_KEYS: readonly string[] = [
  "plain",
  "Plain",
  "PLAIN",
  ".a",
  "a.",
  "...",
  "a/b",
  "a\\b",
  "a:b",
  "a*b?c",
  "a b ",
  "%41",
  "^a",
  "con",
  "CON",
  "com1",
  "ü",
  "漢字",
  "😀",
];

export const scenarios: Readonly<Record<string, Scenario>> = {
  "stores JSON values and reads them back unchanged": async (module, driver) => {
    const values = module.createStore({ driver: driver.open() });
    await Promise.all(VALUES.map((value, index) => values.set(`value-${index}`, value)));
    const read = await Promise.all(VALUES.map((_, index) => values.get(`value-${index}`)));
    for (const [index, value] of VALUES.entries()) {
      same(read[index], value, `value ${index}`);
    }
  },

  "reads undefined for a key never stored": async (module, driver) => {
    const values = module.createStore({ driver: driver.open() });
    check((await values.get("missing")) === undefined, "get");
    check(!(await values.has("missing")), "has");
  },

  "deletes a key, and deleting it again succeeds": async (module, driver) => {
    const values = module.createStore<number>({ driver: driver.open() });
    await values.set("count", 1);
    check(await values.has("count"), "has before delete");
    await values.delete("count");
    check(!(await values.has("count")), "has after delete");
    await values.delete("count");
  },

  "replaces a value that is set again": async (module, driver) => {
    const values = module.createStore<string>({ driver: driver.open() });
    await values.set("name", "first");
    await values.set("name", "second");
    same(await values.get("name"), "second", "get");
  },

  "reads through a new driver object what an earlier one wrote": async (module, driver) => {
    await module.createStore({ driver: driver.open() }).set("kept", { saved: true });
    same(await module.createStore({ driver: driver.open() }).get("kept"), { saved: true }, "get");
  },

  "lists only the store's own keys, sorted and without the prefix": async (module, driver) => {
    const shared = driver.open();
    const users = module.createStore({ driver: shared, prefix: "user:" });
    const other = module.createStore({ driver: shared, prefix: "users:" });
    await Promise.all(["b", "a", "C", "ü"].map((key) => users.set(key, key)));
    await other.set("x", 1);
    same(await users.keys(), ["C", "a", "b", "ü"], "keys");
    same(await other.keys(), ["x"], "the other prefix");
  },

  "clears the store's keys and leaves other prefixes alone": async (module, driver) => {
    const shared = driver.open();
    const drafts = module.createStore({ driver: shared, prefix: "draft:" });
    const kept = module.createStore({ driver: shared, prefix: "kept:" });
    await drafts.set("1", 1);
    await drafts.set("2", 2);
    await kept.set("1", "stays");
    await drafts.clear();
    same(await drafts.keys(), [], "cleared keys");
    same(await kept.get("1"), "stays", "other prefix");
  },

  "clears every key when the store has no prefix": async (module, driver) => {
    const all = module.createStore({ driver: driver.open() });
    await all.set("one", 1);
    await all.set("prefixed:two", 2);
    await all.clear();
    same(await all.keys(), [], "keys");
  },

  "keeps keys apart that differ only in case or in characters a backend treats specially": async (module, driver) => {
    const values = module.createStore<string>({ driver: driver.open() });
    await Promise.all(SPECIAL_KEYS.map((key) => values.set(key, key)));
    const read = await Promise.all(SPECIAL_KEYS.map((key) => values.get(key)));
    for (const [index, key] of SPECIAL_KEYS.entries()) {
      same(read[index], key, `key ${JSON.stringify(key)}`);
    }
    same(await values.keys(), [...SPECIAL_KEYS].sort(), "keys");
  },

  "holds the longest key the driver allows": async (module, driver) => {
    const values = module.createStore<number>({ driver: driver.open(), prefix: "p:" });
    const key = "k".repeat(driver.longestKey - 2);
    await values.set(key, 1);
    same(await values.get(key), 1, "get");
    same(await values.keys(), [key], "keys");
  },

  "stores a 100 KiB value": async (module, driver) => {
    const values = module.createStore<string>({ driver: driver.open() });
    const large = "x".repeat(100 * 1024);
    await values.set("large", large);
    check((await values.get("large")) === large, "get");
  },

  "runs concurrent updates on one key in call order": async (module, driver) => {
    const shared = driver.open();
    const first = module.createStore<number>({ driver: shared });
    const second = module.createStore<number>({ driver: shared });
    const increments: Promise<unknown>[] = [];
    for (let index = 0; index < 20; index++) {
      const counter = index % 2 === 0 ? first : second;
      increments.push(counter.update("count", (count = 0) => count + 1));
    }
    await Promise.all(increments);
    same(await first.get("count"), 20, "count");
  },

  "removes the key when an update returns undefined": async (module, driver) => {
    const values = module.createStore<number>({ driver: driver.open() });
    await values.set("count", 1);
    check((await values.update("count", () => undefined)) === undefined, "update result");
    check(!(await values.has("count")), "has");
  },

  "rejects stored text that is not JSON with store.invalid_value": async (module, driver) => {
    const raw = driver.open();
    await raw.set("broken", "{not json");
    const values = module.createStore({ driver: raw });
    await expectStoreError(module, values.get("broken"), "store.invalid_value");
    check(await values.has("broken"), "has still sees it");
    await values.set("broken", "fixed");
    same(await values.get("broken"), "fixed", "a set replaces it");
  },

  "validates what it reads with a schema and returns the schema's output": async (module, driver) => {
    const positive: store.StandardSchemaV1<unknown, { count: number }> = {
      "~standard": {
        version: 1,
        vendor: "scenario",
        validate: (value) =>
          typeof value === "object" && value !== null && typeof (value as { count?: unknown }).count === "number"
            ? { value: { count: (value as { count: number }).count * 2 } }
            : { issues: [{ message: "count must be a number" }] },
      },
    };
    const raw = module.createStore({ driver: driver.open() });
    await raw.set("good", { count: 2 });
    await raw.set("bad", { count: "two" });
    const counts = module.createStore({ driver: driver.open(), schema: positive });
    same(await counts.get("good"), { count: 4 }, "output");
    await expectStoreError(module, counts.get("bad"), "store.invalid_value");
  },

  "refuses a value JSON would change, with a TypeError, and stores nothing": async (module, driver) => {
    const values = module.createStore({ driver: driver.open() });
    const error = await rejection(values.set("date", new Date(0)), "set a Date");
    check(error instanceof TypeError, "a TypeError", String(error));
    check(!(await values.has("date")), "nothing stored");
  },

  "rejects the keys no backend holds with a TypeError": async (module, driver) => {
    const values = module.createStore({ driver: driver.open() });
    const refused = ["", ".", ".."];
    const errors = await Promise.all(refused.map((key) => rejection(values.set(key, 1), `set ${JSON.stringify(key)}`)));
    for (const [index, error] of errors.entries()) {
      check(error instanceof TypeError, `a TypeError for ${JSON.stringify(refused[index])}`, String(error));
    }
    const dotted = module.createStore<number>({ driver: driver.open(), prefix: "dots" });
    await dotted.set(".", 1);
    await dotted.set("..", 2);
    same(await dotted.keys(), [".", ".."], "dots after a prefix");
  },

  "reads an expired value as absent, and removeExpired deletes only expired values": async (module, driver) => {
    const shared = driver.open();
    const values = module.createStore<number>({ driver: shared, prefix: "ttl:" });
    const other = module.createStore<number>({ driver: shared, prefix: "other:" });
    await values.set("long", 2, { ttl: HOUR });
    await values.set("forever", 3);
    // Written last, right before the reads that need them alive.
    await other.set("short", 4, { ttl: SHORT_TTL });
    await values.set("short", 1, { ttl: SHORT_TTL });
    same(await values.get("short"), 1, "get before it expires");
    same(await values.keys(), ["forever", "long", "short"], "keys before it expires");
    await pause(SHORT_TTL + 50);
    check((await values.get("short")) === undefined, "get after it expires");
    check(!(await values.has("short")), "has after it expires");
    same(await values.keys(), ["forever", "long"], "keys after it expires");
    same(await values.get("long"), 2, "a value that has not expired");
    await values.removeExpired();
    same([...(await shared.keys("ttl:"))].sort(), ["ttl:forever", "ttl:long"], "stored keys");
    check((await shared.get("other:short")) !== undefined, "another prefix's expired value stays");
    same(await values.get("forever"), 3, "a value without expiry");
  },

  "writing a value without a ttl drops the expiry of the one it replaces": async (module, driver) => {
    const values = module.createStore<number>({ driver: driver.open() });
    await values.set("k", 1, { ttl: SHORT_TTL });
    await values.set("k", 2);
    await pause(SHORT_TTL + 50);
    same(await values.get("k"), 2, "get");
    same(await values.keys(), ["k"], "keys");
    await values.removeExpired();
    same(await values.get("k"), 2, "get after removeExpired");
  },

  "keeps the current expiry through an update without a ttl, and replaces it with one": async (module, driver) => {
    // Compared through the stored headers, with lifetimes no run outlasts, so a slow backend cannot let a
    // value expire between its write and its update.
    const shared = driver.open();
    const values = module.createStore<number>({ driver: shared });
    await values.set("fixed", 1, { ttl: HOUR });
    await values.set("sliding", 1, { ttl: HOUR });
    const fixed = expiryOf(await shared.get("fixed"));
    const sliding = expiryOf(await shared.get("sliding"));
    same(await values.update("fixed", (count = 0) => count + 1), 2, "update without ttl");
    same(await values.update("sliding", (count = 0) => count + 1, { ttl: 2 * HOUR }), 2, "update with ttl");
    same(expiryOf(await shared.get("fixed")), fixed, "an update without ttl keeps the expiry");
    check(expiryOf(await shared.get("sliding")) > sliding, "an update with ttl replaces the expiry");
    // One write, then the wait: the value has expired however long the write took.
    await values.set("expired", 1, { ttl: SHORT_TTL });
    await pause(SHORT_TTL + 50);
    same(
      await values.update("expired", (count = 0) => count + 1),
      1,
      "an expired value reaches the updater as undefined",
    );
    same(await values.keys(), ["expired", "fixed", "sliding"], "keys");
  },

  "stores a value whose ttl is the largest number": async (module, driver) => {
    const values = module.createStore<number>({ driver: driver.open() });
    await values.set("k", 1, { ttl: Number.MAX_VALUE });
    same(await values.get("k"), 1, "get");
    same(await values.keys(), ["k"], "keys");
  },

  "rejects stored text with a header it does not read with store.invalid_value": async (module, driver) => {
    const raw = driver.open();
    await raw.set("future", "!z:1;{}");
    const values = module.createStore({ driver: raw });
    await expectStoreError(module, values.get("future"), "store.invalid_value");
    check(await values.has("future"), "has still sees it");
    same(await values.keys(), ["future"], "keys still lists it");
  },

  "reads many keys at once, in the order asked, with undefined for each missing one": async (module, driver) => {
    const values = module.createStore<unknown>({ driver: driver.open(), prefix: "app:" });
    const outside = module.createStore<unknown>({ driver: driver.open() });
    await outside.set("loose", "not in the prefix");
    const keys = SPECIAL_KEYS.slice(0, 8);
    await Promise.all(keys.map((key, index) => values.set(key, VALUES[index])));
    same(await values.getMany([]), [], "no keys");
    same(await values.getMany(keys), VALUES.slice(0, 8), "every key");
    same(
      await values.getMany([keys[2], "missing", keys[0], keys[2]]),
      [VALUES[2], undefined, VALUES[0], VALUES[2]],
      "missing and repeated keys",
    );
    // 120 keys cross the 100 keys Workers KV reads per request.
    const many = Array.from({ length: 120 }, (_, index) => `n${String(index)}`);
    await Promise.all(many.map((key) => values.set(key, key)));
    same(await values.getMany(many), many, "120 keys");
  },

  "reads every entry under the prefix, sorted by key, without expired ones": async (module, driver) => {
    const values = module.createStore<number>({ driver: driver.open(), prefix: "app:" });
    const outside = module.createStore<number>({ driver: driver.open() });
    await outside.set("loose", 0);
    same(await values.entries(), [], "empty");
    await values.set("b", 2);
    await values.set("a", 1);
    await values.set("c", 3);
    await values.set("short", 4, { ttl: SHORT_TTL });
    same(
      await values.entries(),
      [
        ["a", 1],
        ["b", 2],
        ["c", 3],
        ["short", 4],
      ],
      "entries",
    );
    await pause(SHORT_TTL + 50);
    same(
      await values.entries(),
      [
        ["a", 1],
        ["b", 2],
        ["c", 3],
      ],
      "entries after the expiry",
    );
    same(await values.getMany(["short", "a"]), [undefined, 1], "getMany after the expiry");
  },

  "rejects a bulk read when one stored value is not JSON, or skips it when asked": async (module, driver) => {
    const raw = driver.open();
    await raw.set("good", "1");
    await raw.set("bad", "{not json");
    const values = module.createStore({ driver: raw });
    await expectStoreError(module, values.getMany(["good", "bad"]), "store.invalid_value");
    await expectStoreError(module, values.entries(), "store.invalid_value");
    same(await values.getMany(["good"]), [1], "the good one alone");
    same(
      await values.getMany(["good", "bad"], { skipInvalid: true }),
      { values: [1, undefined], invalid: [{ key: "bad", reason: "not_json" }] },
      "getMany skipping",
    );
    same(
      await values.entries({ skipInvalid: true }),
      { entries: [["good", 1]], invalid: [{ key: "bad", reason: "not_json" }] },
      "entries skipping",
    );
  },
};

/** Runs one scenario and gives its outcome as text: `ok`, or the name and message of the error and of each cause. */
export async function runScenario(module: StoreModule, driver: DriverUnderTest, name: string): Promise<string> {
  const scenario = Object.hasOwn(scenarios, name) ? scenarios[name] : undefined;
  if (scenario === undefined) {
    return `no scenario named ${name}`;
  }
  try {
    await scenario(module, driver);
    return "ok";
  } catch (error) {
    // The causes go in too: a StoreError's message alone does not say what the driver's backend answered.
    let text = describeError(error);
    let cause = error instanceof Error ? error.cause : undefined;
    while (cause !== undefined) {
      text += ` (caused by ${describeError(cause)})`;
      cause = cause instanceof Error ? cause.cause : undefined;
    }
    return text;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : `threw ${String(error)}`;
}

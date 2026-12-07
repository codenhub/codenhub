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
};

/** Runs one scenario and gives its outcome as text: `ok`, or the error's name and message. */
export async function runScenario(module: StoreModule, driver: DriverUnderTest, name: string): Promise<string> {
  const scenario = Object.hasOwn(scenarios, name) ? scenarios[name] : undefined;
  if (scenario === undefined) {
    return `no scenario named ${name}`;
  }
  try {
    await scenario(module, driver);
    return "ok";
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : `threw ${String(error)}`;
  }
}

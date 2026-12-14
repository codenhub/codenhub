// Records what a hook reads of its context, for guards and loads alike, and compares a hook's inputs between two
// navigations by what it read.
import { isEqual } from "./equal";
import type { ReadsInfo } from "./inspect";
import type { HookInputs, ReadSet } from "./internal";
import { groupQuery } from "./search";
import type { HookContext } from "./types";

/** A context whose reads are recorded. */
export interface Tracked<C extends HookContext> {
  /** The context to pass to the hook. */
  readonly context: C;
  /** What the hook read so far. */
  reads(): ReadSet;
  /** Whether it read `parent`, for a `load` context. */
  readsParent(): boolean;
}

/** Which input of a hook changed, and the keys of it, for an inspection event. */
export interface InputChange {
  readonly reason: "params" | "search" | "query" | "location";
  readonly keys: readonly string[];
}

// An object whose reads add their keys to `keys`; listing its keys, as spreading it does, reads them all.
const watch = (target: object, keys: Set<string>, readAll: () => void): object => {
  const record = (key: PropertyKey): void => {
    if (typeof key === "string") {
      keys.add(key);
    }
  };
  return new Proxy(target, {
    get(object, key, receiver) {
      record(key);
      return Reflect.get(object, key, receiver) as unknown;
    },
    // A key read with `in` depends on whether it is there, which its value alone does not show.
    has(object, key) {
      record(key);
      return Reflect.has(object, key);
    },
    getOwnPropertyDescriptor(object, key) {
      record(key);
      return Reflect.getOwnPropertyDescriptor(object, key);
    },
    ownKeys(object) {
      readAll();
      return Reflect.ownKeys(object);
    },
  });
};

/** Wraps a context, a `load` one with `parent` included, so reading its `params`, `search`, `location`, and `parent` is recorded. */
export function track<C extends HookContext>(context: C): Tracked<C> {
  const params = new Set<string>();
  const search = new Set<string>();
  let readsAllParams = false;
  let readsAllSearch = false;
  let readsLocation = false;
  let readsParent = false;
  let paramsProxy: object | undefined;
  let searchProxy: object | undefined;
  // Each getter reads the original, so a lazy value such as `search` is computed, and throws, where it is read.
  const getters: PropertyDescriptorMap = {
    params: {
      get() {
        paramsProxy ??= watch(context.params, params, () => {
          readsAllParams = true;
        });
        return paramsProxy;
      },
    },
    search: {
      get() {
        try {
          searchProxy ??= watch(context.search, search, () => {
            readsAllSearch = true;
          });
        } catch (error) {
          // A parser that throws depends on the whole query, so correcting it invalidates the failure.
          readsAllSearch = true;
          throw error;
        }
        return searchProxy;
      },
    },
    location: {
      get() {
        readsLocation = true;
        return context.location;
      },
    },
  };
  if ("parent" in context) {
    getters.parent = {
      get() {
        readsParent = true;
        return (context as { readonly parent: unknown }).parent;
      },
    };
  }
  for (const descriptor of Object.values(getters)) {
    descriptor.configurable = true;
    descriptor.enumerable = true;
  }
  // One definition, so a property the original made non-configurable is replaced before it is defined.
  const tracked = Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(context), ...getters }) as C;
  return {
    context: tracked,
    reads: () => ({
      params: readsAllParams ? "all" : params,
      search: readsAllSearch ? "all" : search,
      location: readsLocation,
    }),
    readsParent: () => readsParent,
  };
}

/** The keys of `reads` whose presence or value differs between two inputs; every key of either when all were read. */
export const changedKeys = (
  reads: ReadonlySet<string> | "all",
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): string[] => {
  const keys = reads === "all" ? new Set([...Object.keys(before), ...Object.keys(after)]) : reads;
  return [...keys].filter(
    (key) => Object.hasOwn(before, key) !== Object.hasOwn(after, key) || !isEqual(before[key], after[key]),
  );
};

// The keys whose values differ between two queries, each query read once.
const changedQueryKeys = (before: URLSearchParams, after: URLSearchParams): string[] => {
  const old = groupQuery(before);
  const next = groupQuery(after);
  return [...new Set([...old.keys(), ...next.keys()])].filter(
    (key) => !isEqual(old.get(key) ?? [], next.get(key) ?? []),
  );
};

const readSearch = (inputs: HookInputs): Readonly<Record<string, unknown>> | null => {
  try {
    return inputs.search() as Readonly<Record<string, unknown>>;
  } catch {
    return null;
  }
};

/**
 * The first input a hook read that differs between two navigations, comparing key presence as well as values, or
 * `null` when everything it read is unchanged. Search values that cannot be read count as changed. A hook that
 * read `location` depends on the pathname, the query, and the entry's state, but not on the fragment.
 */
export function changeOf(reads: ReadSet, before: HookInputs, after: HookInputs): InputChange | null {
  if (reads.params === "all" || reads.params.size > 0) {
    const keys = changedKeys(reads.params, before.params, after.params);
    if (keys.length > 0) {
      return { reason: "params", keys };
    }
  }
  if (reads.search === "all" || reads.search.size > 0) {
    const old = readSearch(before);
    const next = readSearch(after);
    if (old === null || next === null) {
      return { reason: "search", keys: [] };
    }
    const keys = changedKeys(reads.search, old, next);
    if (keys.length > 0) {
      return { reason: "search", keys };
    }
  }
  if (reads.location) {
    const old = before.location;
    const next = after.location;
    if (old.pathname !== next.pathname || !isEqual(old.state, next.state)) {
      return { reason: "location", keys: [] };
    }
    if (old.url.search !== next.url.search) {
      let keys: readonly string[] | undefined;
      // Listed only when an inspection event reads them, since a query can hold thousands of keys.
      return {
        reason: "query",
        get keys() {
          keys ??= changedQueryKeys(old.searchParams, next.searchParams);
          return keys;
        },
      };
    }
  }
  return null;
}

const listOf = (keys: ReadonlySet<string> | "all"): readonly string[] | "all" => (keys === "all" ? keys : [...keys]);

/** A read set as plain data, for inspection and hydration. */
export function encodeReads(reads: ReadSet): ReadsInfo {
  return { params: listOf(reads.params), search: listOf(reads.search), location: reads.location };
}

const setOf = (keys: readonly string[] | "all"): ReadonlySet<string> | "all" => (keys === "all" ? keys : new Set(keys));

/** A read set from its plain data. */
export function decodeReads(info: ReadsInfo): ReadSet {
  return { params: setOf(info.params), search: setOf(info.search), location: info.location };
}

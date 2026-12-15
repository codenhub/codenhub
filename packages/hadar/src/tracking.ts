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

// A copy of `target` whose own properties are getters that add their key to `keys` when read. Plain getters, not a
// `Proxy`, so `structuredClone`, `postMessage`, and IndexedDB accept it: cloning reads every key. `in`, `Object.keys`,
// and descriptors read no getter, so whoever takes the object also depends on which keys it holds.
const watch = (target: object, keys: Set<string>): object => {
  const copy = Object.create(Object.getPrototypeOf(target) as object | null) as object;
  for (const key of Reflect.ownKeys(target)) {
    Object.defineProperty(copy, key, {
      configurable: true,
      enumerable: Object.prototype.propertyIsEnumerable.call(target, key),
      get() {
        if (typeof key === "string") {
          keys.add(key);
        }
        return Reflect.get(target, key) as unknown;
      },
    });
  }
  return copy;
};

/** Wraps a context, a `load` one with `parent` included, so reading its `params`, `search`, `location`, and `parent` is recorded. */
export function track<C extends HookContext>(context: C): Tracked<C> {
  const params = new Set<string>();
  const search = new Set<string>();
  let readsAllSearch = false;
  let readsLocation = false;
  let readsParent = false;
  let takesParams = false;
  let takesSearch = false;
  let paramsCopy: object | undefined;
  let searchCopy: object | undefined;
  // Each getter reads the original, so a lazy value such as `search` is computed, and throws, where it is read.
  const getters: PropertyDescriptorMap = {
    params: {
      get() {
        takesParams = true;
        paramsCopy ??= watch(context.params, params);
        return paramsCopy;
      },
    },
    search: {
      get() {
        try {
          searchCopy ??= watch(context.search, search);
          takesSearch = true;
        } catch (error) {
          // A parser that throws depends on the whole query, so correcting it invalidates the failure.
          readsAllSearch = true;
          throw error;
        }
        return searchCopy;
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
      params,
      search: readsAllSearch ? "all" : search,
      location: readsLocation,
      ...(takesParams ? { paramKeys: true } : {}),
      ...(takesSearch ? { searchKeys: true } : {}),
    }),
    readsParent: () => readsParent,
  };
}

/**
 * The keys of `reads` whose presence or value differs between two inputs, then, with `keysRead`, the keys only one
 * of them holds; every key of either when all were read.
 */
export const changedKeys = (
  reads: ReadonlySet<string> | "all",
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  keysRead = false,
): string[] => {
  const keys = new Set(
    reads === "all" || keysRead
      ? [...(reads === "all" ? [] : reads), ...Object.keys(before), ...Object.keys(after)]
      : reads,
  );
  return [...keys].filter(
    (key) =>
      Object.hasOwn(before, key) !== Object.hasOwn(after, key) ||
      ((reads === "all" || reads.has(key)) && !isEqual(before[key], after[key])),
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
  if (reads.params === "all" || reads.params.size > 0 || reads.paramKeys === true) {
    const keys = changedKeys(reads.params, before.params, after.params, reads.paramKeys);
    if (keys.length > 0) {
      return { reason: "params", keys };
    }
  }
  if (reads.search === "all" || reads.search.size > 0 || reads.searchKeys === true) {
    const old = readSearch(before);
    const next = readSearch(after);
    if (old === null || next === null) {
      return { reason: "search", keys: [] };
    }
    const keys = changedKeys(reads.search, old, next, reads.searchKeys);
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

/** A read set as plain data, with which inputs' key sets it read, as hydration carries it. */
export interface EncodedReadSet extends ReadsInfo {
  readonly paramKeys?: true;
  readonly searchKeys?: true;
}

/** A read set as plain data, for hydration; an inspection event lists only the `ReadsInfo` fields. */
export function encodeReads(reads: ReadSet): EncodedReadSet {
  return {
    params: listOf(reads.params),
    search: listOf(reads.search),
    location: reads.location,
    ...(reads.paramKeys === true ? { paramKeys: true } : {}),
    ...(reads.searchKeys === true ? { searchKeys: true } : {}),
  };
}

const setOf = (keys: readonly string[] | "all"): ReadonlySet<string> | "all" => (keys === "all" ? keys : new Set(keys));

/** A read set from its plain data. */
export function decodeReads(info: EncodedReadSet): ReadSet {
  return {
    params: setOf(info.params),
    search: setOf(info.search),
    location: info.location,
    ...(info.paramKeys === true ? { paramKeys: true } : {}),
    ...(info.searchKeys === true ? { searchKeys: true } : {}),
  };
}

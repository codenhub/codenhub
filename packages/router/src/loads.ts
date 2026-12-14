import { isEqual } from "./equal";
import type { BranchMatch, RouteTable } from "./match";
import { parseSearch } from "./search";
import type { HookContext, LoadContext, RouteHooks, RouteMatch, RouterLocation } from "./types";

/** The result of a route's `load` hook for one page, kept while the page is on screen or in the history. */
interface Slot {
  /** The route's own params and its search values, which decide whether the next page reuses the result. */
  readonly params: object;
  readonly search: unknown;
  /** The query string the hook ran for, which decides alone once the hook read the location. */
  readonly query: string;
  readonly controller: AbortController;
  /** Runs the hook the first time, then returns its result or throws its error. */
  readonly read: () => unknown;
  /** Whether the hook finished without failing, so its result can show again, such as after Back. */
  readonly isDone: () => boolean;
  /** The search keys the hook read, or `true` when it read them all, such as by spreading `search`. */
  readonly reads: () => ReadonlySet<string> | true;
  /** Whether the hook read the location, whose query holds values no search function parses. */
  readonly readsQuery: () => boolean;
}

// Whether a result still holds for the search values of the next page: a finished hook depends only on the keys
// it read, so a filter a child does not read leaves the child's result alone. A hook still running may read more.
const holdsFor = (slot: Slot, search: unknown, query: string): boolean => {
  if (slot.readsQuery() && slot.query !== query) {
    return false;
  }
  const reads = slot.reads();
  if (reads === true || !slot.isDone() || typeof slot.search !== "object" || typeof search !== "object") {
    return isEqual(slot.search, search);
  }
  const before = slot.search as Readonly<Record<string, unknown>>;
  const after = search as Readonly<Record<string, unknown>>;
  // A value read with `in` depends on whether the key is there, which `undefined` on both sides does not show.
  return [...reads].every(
    (key) => Object.hasOwn(before, key) === Object.hasOwn(after, key) && isEqual(before[key], after[key]),
  );
};

// The context a hook gets, whose `search` records the keys the hook reads.
const tracking = (
  context: HookContext,
  reads: Set<string>,
  readAll: () => void,
  readQuery: () => void,
): HookContext => {
  const tracked = Object.defineProperties({}, Object.getOwnPropertyDescriptors(context)) as HookContext;
  let proxy: object | undefined;
  // A hook that reads the location may read the query from it, values no search function parses included.
  Object.defineProperty(tracked, "location", {
    configurable: true,
    enumerable: true,
    get() {
      readQuery();
      return context.location;
    },
  });
  return Object.defineProperty(tracked, "search", {
    configurable: true,
    enumerable: true,
    get() {
      proxy ??= new Proxy(context.search, {
        get(target, key, receiver) {
          if (typeof key === "string") {
            reads.add(key);
          }
          return Reflect.get(target, key, receiver) as unknown;
        },
        has(target, key) {
          if (typeof key === "string") {
            reads.add(key);
          }
          return Reflect.has(target, key);
        },
        getOwnPropertyDescriptor(target, key) {
          if (typeof key === "string") {
            reads.add(key);
          }
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
        ownKeys(target) {
          readAll();
          return Reflect.ownKeys(target);
        },
      });
      return proxy;
    },
  });
};

type ContextOf = (location: RouterLocation, found: BranchMatch, index: number, signal: AbortSignal) => HookContext;

/** How the state moves from one page to the next, as the load results it keeps depend on it. */
export interface Turn {
  /** The chain shown before. */
  readonly previous: readonly RouteMatch[];
  /** The chain shown next. */
  readonly next: readonly RouteMatch[];
  /** The history entry shown before, whose finished results stay with it when it is left. */
  readonly from: string | undefined;
  /** Whether the next state shows another history entry. */
  readonly isOtherEntry: boolean;
  /** Whether the page is loaded again, so nothing it showed is kept. */
  readonly isRefresh: boolean;
  /** The keys of the entries still in the history, or `undefined` without the Navigation API. */
  readonly live: (() => ReadonlySet<string>) | undefined;
  /** What the entry shown next had kept, which is dropped where the next chain does not show it. */
  readonly restored: ReadonlyMap<string, Slot> | undefined;
}

/** The results of `load` hooks: for the page on screen, the pages in the history, and the pages links preloaded. */
export interface LoadCache {
  /**
   * The result of a level: the one shown before when its own params and search values are unchanged and the page
   * is not loaded again, then the one its history entry kept, then one a link started, or else a new one, which
   * runs when first read.
   */
  slotFor(
    location: RouterLocation,
    found: BranchMatch,
    index: number,
    shown: RouteMatch | undefined,
    isRefresh: boolean,
    restored: ReadonlyMap<string, Slot> | undefined,
  ): Slot | undefined;
  /** Attaches a result to a match, which its `data` reads. */
  bind(match: RouteMatch, slot: Slot): void;
  /** What a match's `load` returned, run on first read; throws its error. */
  read(match: RouteMatch): unknown;
  /** Takes the results a history entry kept, to show its page again. */
  restore(key: string | undefined): ReadonlyMap<string, Slot> | undefined;
  /** Keeps the finished results of the page left with its entry, and aborts every result no page holds anymore. */
  turn(turn: Turn): void;
  /** Starts the results of a page a link points at, kept for a navigation to it. */
  preload(matches: readonly RouteMatch[], page: string): void;
  /** Starts the results of the page on screen, aborting what links preloaded for other pages. */
  start(matches: readonly RouteMatch[]): void;
  /**
   * Drops every kept result, of the pages in the history and of the pages links preloaded, aborting those the
   * page on screen does not show.
   */
  invalidate(onScreen: readonly RouteMatch[]): void;
}

// How many pages left in the history keep their results for Back and Forward.
const STASHED_PAGES = 10;

// The `load` result of each match whose route has the hook.
const slotOf = new WeakMap<RouteMatch, Slot>();

/** Creates the store of `load` results of a route table. */
export function createLoadCache(table: RouteTable, contextOf: ContextOf): LoadCache {
  // Results of `load` hooks a link started for a page, by pattern and page, which a navigation to that page takes.
  const preloaded = new Map<string, Slot>();
  // The finished results of pages left in the history, by the key of their entry, so Back and Forward show them
  // again without loading; dropped once their entry leaves the history.
  const stashed = new Map<string, Map<string, Slot>>();
  // Results on screen when `invalidate()` ran, which show until the page loads again but are never reused, even
  // when a blocker cancelled that reload.
  const stale = new WeakSet<Slot>();

  // The params of a route's own pattern, which its `load` result depends on, unlike its children's.
  const ownParams = (pattern: string, params: Readonly<Record<string, unknown>>): object => {
    const own = Object.create(null) as Record<string, unknown>;
    for (const segment of table.segmentsOf.get(pattern) ?? []) {
      const name = segment.kind === "splat" ? "*" : segment.kind === "param" ? segment.name : null;
      if (name !== null && Object.hasOwn(params, name)) {
        own[name] = params[name] ?? "";
      }
    }
    return own;
  };

  const isHeld = (slot: Slot, shown: ReadonlySet<Slot | undefined>): boolean =>
    shown.has(slot) || [...stashed.values()].some((held) => [...held.values()].includes(slot));

  const abortUnheld = (slots: Iterable<Slot>, shown: ReadonlySet<Slot | undefined>): void => {
    for (const slot of slots) {
      if (!isHeld(slot, shown)) {
        slot.controller.abort();
      }
    }
  };

  const readAll = (matches: readonly RouteMatch[]): void => {
    for (const match of matches) {
      try {
        slotOf.get(match)?.read();
      } catch {
        // Thrown again where the data is read.
      }
    }
  };

  return {
    slotFor(location, found, index, shown, isRefresh, restored) {
      const level = found.levels[index];
      const load = level === undefined ? undefined : (level.route.options as RouteHooks).load;
      if (level === undefined || load === undefined) {
        return undefined;
      }
      const params = ownParams(level.pattern, found.params);
      let search: unknown;
      try {
        search = parseSearch(found.levels.slice(0, index + 1), location.searchParams);
      } catch {
        // Values that cannot be read never equal others, so the hook runs again.
        search = Symbol("unreadable");
      }
      const old = shown === undefined ? undefined : slotOf.get(shown);
      if (
        !isRefresh &&
        old !== undefined &&
        !stale.has(old) &&
        isEqual(old.params, params) &&
        holdsFor(old, search, location.url.search)
      ) {
        return old;
      }
      const kept = restored?.get(level.pattern);
      if (kept !== undefined && isEqual(kept.params, params) && holdsFor(kept, search, location.url.search)) {
        return kept;
      }
      const url = location.url;
      const started = isRefresh
        ? undefined
        : preloaded.get(`${level.pattern} ${url.origin}${url.pathname}${url.search}`);
      if (started !== undefined) {
        return started;
      }
      const controller = new AbortController();
      let result: { readonly value: unknown } | { readonly error: unknown } | undefined;
      let isDone = false;
      const reads = new Set<string>();
      let readsAll = false;
      let readsQuery = false;
      return {
        params,
        search,
        controller,
        isDone: () => isDone,
        query: location.url.search,
        reads: () => readsAll || reads,
        readsQuery: () => readsQuery,
        read() {
          if (result === undefined) {
            try {
              const context = contextOf(location, found, index, controller.signal);
              // `parent` is not passed yet: until the cache reads ancestors, a `load` reads it as `undefined`.
              const value = load(
                tracking(
                  context,
                  reads,
                  () => {
                    readsAll = true;
                  },
                  () => {
                    readsQuery = true;
                  },
                ) as LoadContext,
              );
              result = { value };
              // A promise is done once it fulfills; one that rejects stays not done, so it is not kept.
              void (async () => {
                try {
                  await value;
                  isDone = true;
                } catch {
                  // Thrown where the data is read.
                }
              })();
            } catch (error) {
              result = { error };
            }
          }
          if ("error" in result) {
            throw result.error;
          }
          return result.value;
        },
      };
    },

    bind(match, slot) {
      slotOf.set(match, slot);
    },

    read(match) {
      return slotOf.get(match)?.read();
    },

    restore(key) {
      if (key === undefined) {
        return undefined;
      }
      const restored = stashed.get(key);
      stashed.delete(key);
      return restored;
    },

    turn({ previous, next, from, isOtherEntry, isRefresh, live, restored }) {
      const shown = new Set(next.map((match) => slotOf.get(match)));
      // A page left keeps its finished results with its entry, for Back and Forward.
      const left = new Map<string, Slot>();
      const dropped: Slot[] = [...(restored?.values() ?? [])];
      for (const match of previous) {
        const slot = slotOf.get(match);
        if (slot !== undefined) {
          if (from !== undefined && isOtherEntry && !isRefresh && slot.isDone() && !stale.has(slot)) {
            left.set(match.pattern, slot);
          } else {
            dropped.push(slot);
          }
        }
      }
      if (from !== undefined && left.size > 0) {
        stashed.delete(from);
        stashed.set(from, left);
        // The pages left longest ago go first, so a long session holds the data of a few pages, not all it saw.
        for (const [key, slots] of stashed) {
          if (stashed.size <= STASHED_PAGES) {
            break;
          }
          stashed.delete(key);
          dropped.push(...slots.values());
        }
      }
      if (live !== undefined && stashed.size > 0) {
        const keys = live();
        for (const [key, slots] of stashed) {
          if (!keys.has(key)) {
            stashed.delete(key);
            dropped.push(...slots.values());
          }
        }
      }
      // A result no page on screen or in the history holds aborts, so what a page left was still loading, or what
      // a page loaded again replaces, stops.
      abortUnheld(dropped, shown);
    },

    preload(matches, page) {
      for (const match of matches) {
        const slot = slotOf.get(match);
        if (slot !== undefined) {
          preloaded.set(`${match.pattern} ${page}`, slot);
        }
      }
      readAll(matches);
    },

    start(matches) {
      // What links preloaded for pages the user did not go to stops, unless a page holds it.
      const dropped = [...preloaded.values()];
      preloaded.clear();
      readAll(matches);
      abortUnheld(dropped, new Set(matches.map((match) => slotOf.get(match))));
    },

    invalidate(onScreen) {
      const dropped = [...preloaded.values(), ...[...stashed.values()].flatMap((slots) => [...slots.values()])];
      preloaded.clear();
      stashed.clear();
      const shown = new Set(onScreen.map((match) => slotOf.get(match)));
      for (const slot of shown) {
        if (slot !== undefined) {
          stale.add(slot);
        }
      }
      abortUnheld(dropped, shown);
    },
  };
}

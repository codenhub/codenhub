// The results of `load` hooks. Every result lives in a slot, which a navigation, a preload, `router.load`, or
// hydration creates, and which the page on screen, the page behind a modal, the pages in the history, and the
// pages links preloaded hold. Parent data, `staleTime`, `invalidate()`, actions, hydration, and inspection all
// decide on slots, keyed by compiled level id, so a layout and its index, which share a pattern, never collide.
import { now, type Inspector, type InspectEventInit, type LoadReason } from "./inspect";
import {
  isThenable,
  type BranchMatch,
  type ChainRequest,
  type HookInputs,
  type Level,
  type LoadCache,
  type LoadMode,
  type RouteTable,
  type SlotOutcome,
  type SlotReads,
  type SlotView,
} from "./internal";
import { paramNames } from "./pattern";
import { parseSearch } from "./search";
import { changedKeys, changeOf, track, type Tracked } from "./tracking";
import type { HookContext, LoadContext, RouteHooks, RouteMatch, RouterLocation } from "./types";

/** Builds the context a hook of the level at `index` of `found` receives, without `parent`. */
export type ContextOf = (
  location: RouterLocation,
  found: BranchMatch,
  index: number,
  signal: AbortSignal,
) => HookContext;

// How many pages left in the history keep their results for Back and Forward.
const STASHED_PAGES = 10;

const EMPTY_SET: ReadonlySet<string> = new Set();

const EVERYTHING: SlotReads = {
  reads: { params: "all", search: "all", location: true },
  readsParent: true,
};

type Where = "screen" | "history" | "preload" | "background";
type AbortReason = "left" | "superseded" | "invalidate" | "stale" | "evicted" | "stopped";
type EvictReason = "limit" | "invalidate" | "action" | "stale" | "entry-gone";
/** Why a kept slot does not hold for a level, which becomes the reason its new slot runs. */
// How long, in milliseconds from when it settled, a result a link preloaded and nobody saw is reused. Unlike a
// page's own results, which `staleTime` keeps by default for what Back shows, nobody has seen it, so its age is
// invisible; TanStack Router's preloads last as long.
const PRELOAD_STALE_TIME = 30_000;

interface Change {
  readonly reason: LoadReason;
  readonly keys?: readonly string[];
}
/** A promise a server's `load` returned that has not settled yet, with React's `use()` fields. */
type Thenable = Promise<unknown> & {
  status: string;
  value?: unknown;
  reason?: unknown;
};

interface Deferred {
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

interface SeedInit {
  readonly outcome: SlotOutcome | null;
  readonly reads: SlotReads | null;
}

/** One `load` result, for one level of one page. */
interface Slot extends SlotView {
  /** The slot whose result `parent` gives. */
  parent: Slot | null;
  /** The match a filter of `invalidate()` gets for it while it is kept off screen. */
  match: RouteMatch | null;
  /** Marked by `invalidate()`: it shows until its page loads again, but is never reused. */
  invalid: boolean;
  readonly levelOf: Level;
  /** The level's own params, those of its full path pattern, which it always depends on. */
  readonly own: Readonly<Record<string, unknown>>;
  readonly inputs: HookInputs;
  /**
   * What it read, deciding whether it holds for new inputs. One still loading may read more: every search value,
   * and `parent`, count as read, on top of what it read so far.
   */
  dependsOn(): SlotReads;
  /** Runs `load` once. A chain skips aborted slots, but an explicit read still runs them. */
  start(): void;
  readonly signal: AbortSignal;
  /** What `load` returned, run on first read. Throws what it threw. */
  read(): unknown;
  abort(reason: AbortReason, navigation: number): void;
  /** Settles a streaming slot with its late record or runs it locally if the server skipped it. */
  settle(outcome: SlotOutcome | null, reads: SlotReads): boolean;
  /** Replaces a dependent that already settled when its parent has to run locally. */
  recreate(): Slot;
  ids(): { readonly slot: number; readonly level: number; readonly pattern: string; readonly page: string };
}

const pageOf = (location: RouterLocation): string => `${location.pathname}${location.url.search}`;

let nextId = 1;

/**
 * Creates the store of `load` results of a route table.
 *
 * @param contextOf - The context a hook receives, which the cache adds `parent` to.
 * @param inspector - Where slot transitions are reported.
 */
export function createLoadCache(table: RouteTable, contextOf: ContextOf, inspector: Inspector): LoadCache {
  const slotOf = new WeakMap<RouteMatch, Slot>();
  // The chains on screen and behind it, as the last turn left them.
  let screen: readonly RouteMatch[] = [];
  let background: readonly RouteMatch[] = [];
  let screenKey: string | null = null;
  // The finished results of pages left in the history, by entry key, then level id, oldest entry first.
  const stash = new Map<string, Map<number, Slot>>();
  // Results links started, by level id and page.
  const preloads = new Map<string, Slot>();
  // The param names of each level's full path, which its result always depends on.
  const ownNames = new Map<number, readonly string[]>();

  const emit = (event: InspectEventInit): void => {
    if (inspector.has()) {
      inspector.emit(event);
    }
  };

  const hasLoad = (level: Level): boolean => (level.route.options as RouteHooks).load !== undefined;

  const ownOf = (level: Level, params: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
    let names = ownNames.get(level.id);
    if (!names) {
      names = paramNames(table.segmentsOf.get(level.path) ?? []);
      ownNames.set(level.id, names);
    }
    const own = Object.create(null) as Record<string, unknown>;
    for (const name of names) {
      if (Object.hasOwn(params, name)) {
        own[name] = params[name];
      }
    }
    return own;
  };

  const inputsOf = (location: RouterLocation, found: BranchMatch, index: number): HookInputs => {
    let search: object | undefined;
    return {
      params: found.params,
      location,
      search: () => (search ??= parseSearch(found.levels.slice(0, index + 1), location.searchParams)),
    };
  };

  const slotsOf = (matches: readonly RouteMatch[]): Slot[] =>
    matches.flatMap((match) => {
      const slot = slotOf.get(match);
      return slot === undefined ? [] : [slot];
    });

  const createSlot = (
    request: ChainRequest,
    index: number,
    parent: Slot | null,
    own: Readonly<Record<string, unknown>>,
    inputs: HookInputs,
    change: Change,
    seed?: SeedInit,
  ): Slot => {
    // Keep the navigation id that created the slot for its later events.
    const { location, found, navigation } = request;
    const levelOf = found.levels[index] as Level;
    const id = nextId++;
    const level = levelOf.id;
    const page = pageOf(location);
    const controller = new AbortController();
    const { signal } = controller;
    let run: SlotOutcome | null = null;
    let state: "pending" | "fulfilled" | "rejected" | "value" = "pending";
    let result: SlotOutcome | null = null;
    let at: number | null = null;
    let tracked: Tracked<LoadContext> | null = null;
    // What a server's `load` read, for a seeded slot until it runs in the browser.
    let seededReads: SlotReads | null = null;
    // Settles a seeded promise that is still streaming.
    let deferred: Deferred | null = null;
    const waiters: ((outcome: SlotOutcome) => void)[] = [];

    const ids = () => ({ slot: id, level, pattern: levelOf.pattern, page });
    const isPromise = () => !!run?.ok && isThenable(run.value);

    const resolveDeferred = (pending: Deferred, outcome: SlotOutcome): void => {
      if (outcome.ok) {
        pending.resolve(outcome.value);
      } else {
        pending.reject(outcome.error);
      }
    };

    const finish = (outcome: SlotOutcome): void => {
      if (result) {
        return;
      }
      result = outcome;
      at = now();
      const promise = isPromise();
      state = outcome.ok ? (promise ? "fulfilled" : "value") : "rejected";
      const fields = (run as { value?: Partial<Thenable> } | null)?.value;
      if (promise && fields?.status === "pending") {
        Object.assign(
          fields,
          outcome.ok ? { status: "fulfilled", value: outcome.value } : { status: "rejected", reason: outcome.error },
        );
      }
      for (const waiter of waiters.splice(0)) {
        waiter(outcome);
      }
      emit({
        type: "load-settle",
        navigation,
        ...ids(),
        ok: outcome.ok,
        ...(outcome.ok ? {} : { error: outcome.error }),
      });
    };

    // Records how a promise settles; its rejection is handled here, and thrown again where the data is read.
    const follow = (promise: PromiseLike<unknown>): void => {
      void (async () => {
        let outcome: SlotOutcome;
        try {
          outcome = { ok: true, value: await promise };
        } catch (error) {
          outcome = { ok: false, error };
        }
        finish(outcome);
      })();
    };

    const invoke = (why: Change): SlotOutcome => {
      const load = (levelOf.route.options as RouteHooks).load as (context: LoadContext) => unknown;
      const base = contextOf(location, found, index, signal);
      const parentSlot = slot.parent;
      const context = Object.defineProperties({}, Object.getOwnPropertyDescriptors(base)) as LoadContext;
      Object.defineProperty(context, "parent", {
        configurable: true,
        enumerable: true,
        get: () => parentSlot?.read(),
      });
      tracked = track(context);
      if (inspector.has()) {
        emit({
          type: "load-start",
          navigation,
          ...ids(),
          reason: why.reason,
          ...(why.keys && { keys: why.keys }),
        });
      }
      try {
        return { ok: true, value: load(tracked.context) };
      } catch (error) {
        return { ok: false, error };
      }
    };

    const start = (): void => {
      if (!run) {
        run = invoke(change);
        if (run.ok && isThenable(run.value)) {
          follow(run.value);
        } else {
          finish(run);
        }
      }
    };

    const settledReads = (): SlotReads | null =>
      seededReads ??
      (state !== "pending" && tracked ? { reads: tracked.reads(), readsParent: tracked.readsParent() } : null);

    // Adopt the server result, or a promise still streaming when the outcome is null.
    if (seed) {
      if (seed.outcome) {
        run = seed.outcome;
        seededReads = seed.reads ?? EVERYTHING;
        finish(seed.outcome);
      } else {
        // Buffered records already tell us whether this promise depended on a skipped parent.
        seededReads = seed.reads;
        const thenable = Object.assign(
          new Promise<unknown>((resolve, reject) => {
            deferred = { resolve, reject };
          }),
          { status: "pending" },
        ) as Thenable;
        run = { ok: true, value: thenable };
        follow(thenable);
      }
      emit({ type: "load-reuse", navigation, ...ids(), from: "hydration" });
    }

    const slot: Slot = {
      id,
      level,
      page,
      parent,
      match: null,
      invalid: false,
      levelOf,
      own,
      inputs,
      status: () => state,
      isPromise,
      outcome: () => result,
      settledAt: () => at,
      reads: () => settledReads() ?? EVERYTHING,
      settled: () => (result ? Promise.resolve(result) : new Promise((resolve) => waiters.push(resolve))),
      dependsOn() {
        const done = settledReads();
        if (done) {
          return done;
        }
        if (run && !tracked) {
          // A seeded promise still streaming: the server's reads are unknown.
          return EVERYTHING;
        }
        const reads = tracked?.reads();
        return {
          reads: {
            params: reads?.params ?? EMPTY_SET,
            search: "all",
            location: reads?.location ?? false,
            ...(reads?.paramKeys === true ? { paramKeys: true } : {}),
          },
          readsParent: true,
        };
      },
      start,
      signal,
      read() {
        start();
        const ran = run as SlotOutcome;
        if (!ran.ok) {
          throw ran.error;
        }
        return ran.value;
      },
      abort(reason, nav) {
        if (signal.aborted) {
          return;
        }
        controller.abort();
        if (run) {
          emit({ type: "load-abort", navigation: nav, ...ids(), reason });
        }
      },
      settle(outcome, reads) {
        const pending = deferred;
        if (!pending || result || signal.aborted) {
          return false;
        }
        deferred = null;
        if (!outcome) {
          seededReads = null;
          resolveDeferred(pending, invoke({ reason: "first" }));
        } else {
          seededReads = reads;
          finish(outcome);
          resolveDeferred(pending, outcome);
        }
        return true;
      },
      recreate() {
        const next = createSlot(
          { location, found, matches: [], mode: "refresh", navigation },
          index,
          slot.parent,
          own,
          inputs,
          { reason: "first" },
        );
        next.match = slot.match;
        for (const match of [...screen, ...background]) {
          if (slotOf.get(match) === slot) {
            slotOf.set(match, next);
          }
        }
        slot.abort("superseded", navigation);
        next.start();
        return next;
      },
      ids,
    };
    return slot;
  };

  // Whether a child that read `parent` sees the same thing: the same slot, or another that settled with the same
  // result. A parent slot that has not run or is still loading counts as changed.
  const isSameParent = (child: Slot, after: Slot | null): boolean => {
    const before = child.parent;
    if (before === after) {
      return true;
    }
    if (child.status() === "pending" || !before || !after) {
      return false;
    }
    const old = before.outcome();
    const next = after.outcome();
    return !!old?.ok && !!next?.ok && Object.is(old.value, next.value);
  };

  // Why a kept slot does not hold for new inputs, or `null` when it does.
  const verdict = (
    slot: Slot,
    from: Where,
    own: Readonly<Record<string, unknown>>,
    inputs: HookInputs,
    parent: Slot | null,
    mode: LoadMode,
  ): Change | null => {
    if (slot.invalid) {
      return { reason: "invalidate" };
    }
    if (from !== "screen" && from !== "background" && slot.status() === "rejected") {
      return { reason: "first" };
    }
    const keys = changedKeys("all", slot.own, own);
    if (keys.length > 0) {
      return { reason: "params", keys };
    }
    const { reads, readsParent } = slot.dependsOn();
    const change = changeOf(reads, slot.inputs, inputs);
    if (change) {
      // A getter, so the keys are listed only when an inspection event reads them.
      return {
        reason: change.reason === "location" ? "query" : change.reason,
        get keys() {
          return change.keys;
        },
      };
    }
    if (readsParent && !isSameParent(slot, parent)) {
      return { reason: "parent" };
    }
    // `invalidate` mode reruns only what was marked and what depends on it, however old the rest.
    if (mode === "navigate") {
      const staleTime = (slot.levelOf.route.options as RouteHooks).staleTime ?? Infinity;
      const limit = from === "preload" ? Math.min(staleTime, PRELOAD_STALE_TIME) : staleTime;
      const settled = slot.settledAt();
      if (settled !== null && now() - settled >= limit) {
        return { reason: "stale" };
      }
    }
    return null;
  };

  const evict = (key: string | null, slot: Slot, reason: EvictReason, navigation: number): void => {
    emit({
      type: "cache-evict",
      navigation,
      key,
      slot: slot.id,
      level: slot.level,
      pattern: slot.levelOf.pattern,
      reason,
    });
  };

  const held = (extra: readonly RouteMatch[] = []): Set<Slot> => {
    const slots = new Set([...slotsOf(screen), ...slotsOf(background), ...slotsOf(extra), ...preloads.values()]);
    for (const kept of stash.values()) {
      for (const slot of kept.values()) {
        slots.add(slot);
      }
    }
    return slots;
  };

  const abortUnheld = (
    dropped: Iterable<readonly [Slot, AbortReason]>,
    navigation: number,
    extra?: readonly RouteMatch[],
  ): void => {
    const keep = held(extra);
    for (const [slot, reason] of dropped) {
      if (!keep.has(slot)) {
        slot.abort(reason, navigation);
      }
    }
  };

  // Starts a chain's slots, parents first, so a child's `parent` is its parent's result.
  const startAll = (slots: readonly (Slot | null | undefined)[]): void => {
    for (const slot of slots) {
      if (slot && !slot.signal.aborted) {
        slot.start();
      }
    }
  };

  const mapLevels = (
    request: ChainRequest,
    pick: (
      level: Level,
      index: number,
      own: Readonly<Record<string, unknown>>,
      inputs: HookInputs,
      parent: Slot | null,
    ) => Slot,
  ): (Slot | null)[] => {
    const { location, found, matches } = request;
    let parent: Slot | null = null;
    return found.levels.map((level, index) => {
      if (!hasLoad(level)) {
        return null;
      }
      const slot = pick(level, index, ownOf(level, found.params), inputsOf(location, found, index), parent);
      const match = matches[index];
      if (match) {
        slot.match ??= match;
        slotOf.set(match, slot);
      }
      parent = slot;
      return slot;
    });
  };

  const bindChain = (
    request: ChainRequest,
    candidatesOf: (level: Level, page: string) => readonly (readonly [Slot | undefined, Where])[],
    mode: LoadMode,
    onNew: (slot: Slot, page: string) => void,
    reason: LoadReason,
  ): (Slot | null)[] => {
    const page = pageOf(request.location);
    return mapLevels(request, (level, index, own, inputs, parent) => {
      let first: Change | null = mode === "refresh" || mode === "action" ? { reason: mode } : null;
      if (!first) {
        for (const [candidate, from] of candidatesOf(level, page)) {
          if (!candidate) {
            continue;
          }
          const change = verdict(candidate, from, own, inputs, parent, mode);
          if (!change) {
            if (reason !== "preload") {
              emit({ type: "load-reuse", navigation: request.navigation, ...candidate.ids(), from });
            }
            return candidate;
          }
          first ??= change;
        }
      }
      const slot = createSlot(request, index, parent, own, inputs, first ?? { reason });
      onNew(slot, page);
      return slot;
    });
  };

  const onLevel = (slots: readonly Slot[], level: Level): Slot | undefined =>
    slots.find((slot) => slot.level === level.id);

  // Runs again slots that read a seeded slot whose server result could not be sent.
  const redoChildren = (old: Slot, next: Slot): void => {
    for (const child of new Set(slotsOf([...screen, ...background]))) {
      if (child.parent === old && child !== next && child.dependsOn().readsParent) {
        child.parent = next;
        const replaced = child.settle(null, EVERYTHING) ? child : child.recreate();
        redoChildren(child, replaced);
      }
    }
  };

  return {
    bind(request, kept) {
      const shown = slotsOf(screen);
      const behind = slotsOf(background);
      const entry = kept === null ? undefined : stash.get(kept);
      return bindChain(
        request,
        (level, page) => [
          [onLevel(shown, level), "screen"],
          [onLevel(behind, level), "background"],
          [entry?.get(level.id), "history"],
          [preloads.get(`${level.id} ${page}`), "preload"],
        ],
        request.mode,
        () => undefined,
        "first",
      );
    },

    start(matches) {
      startAll(slotsOf(matches));
    },

    read(match) {
      const slot = slotOf.get(match);
      if (!slot) {
        return undefined;
      }
      const ancestors: Slot[] = [];
      for (let parent = slot.parent; parent; parent = parent.parent) {
        ancestors.unshift(parent);
      }
      startAll(ancestors);
      return slot.read();
    },

    slotOf(match) {
      return slotOf.get(match) ?? null;
    },

    turn(turn) {
      const { navigation, from, to, mode, next: nextMatches, background: nextBackground, live } = turn;
      const behind = new Set(slotsOf(nextBackground));
      const nextLevels = new Set(slotsOf(nextMatches).map((slot) => slot.level));
      const dropped = new Map<Slot, AbortReason>();
      const drop = (slot: Slot, reason: AbortReason): void => {
        if (!dropped.has(slot)) {
          dropped.set(slot, reason);
        }
      };
      const evictEntry = (key: string, kept: Map<number, Slot>, reason: EvictReason): void => {
        stash.delete(key);
        for (const slot of kept.values()) {
          evict(key, slot, reason, navigation);
          drop(slot, "evicted");
        }
      };
      const isStashing = from !== null && from !== to && (mode === "navigate" || mode === "invalidate");
      const left = new Map<number, Slot>();
      for (const slot of new Set([...slotsOf(turn.previous), ...slotsOf(screen)])) {
        // A page behind a modal is still shown: it stays held, and is not kept with an entry.
        if (behind.has(slot)) {
          continue;
        }
        if (isStashing && slot.outcome()?.ok && !slot.invalid) {
          left.set(slot.level, slot);
        } else {
          drop(slot, nextLevels.has(slot.level) ? "superseded" : "left");
        }
      }
      for (const slot of slotsOf(background)) {
        drop(slot, "left");
      }
      // The entry shown next takes back what it kept; what the next chain does not show is dropped.
      if (to !== null && to !== from) {
        const kept = stash.get(to);
        stash.delete(to);
        for (const slot of kept?.values() ?? []) {
          drop(slot, "evicted");
        }
      }
      if (mode === "action") {
        // A submission changed data: nothing kept from before it may show again.
        for (const [key, kept] of stash) {
          for (const slot of kept.values()) {
            evict(key, slot, "action", navigation);
            drop(slot, "evicted");
          }
        }
        stash.clear();
        for (const slot of preloads.values()) {
          evict(null, slot, "action", navigation);
          drop(slot, "evicted");
        }
      } else if (mode !== "invalidate") {
        // What links preloaded for pages the user did not go to stops.
        for (const slot of preloads.values()) {
          drop(slot, "superseded");
        }
      }
      // A filtered reload already removed its selected preloads in invalidate().
      if (mode !== "invalidate") {
        preloads.clear();
      }
      if (isStashing && left.size > 0 && from !== null) {
        stash.delete(from);
        stash.set(from, left);
        emit({
          type: "cache-stash",
          navigation,
          key: from,
          patterns: [...left.values()].map((slot) => slot.levelOf.pattern),
        });
        // The pages left longest ago go first, so a long session holds the data of a few pages, not all it saw.
        for (const [key, kept] of stash) {
          if (stash.size <= STASHED_PAGES) {
            break;
          }
          evictEntry(key, kept, "limit");
        }
      }
      if (live && stash.size > 0) {
        const keys = live();
        for (const [key, kept] of stash) {
          if (!keys.has(key)) {
            evictEntry(key, kept, "entry-gone");
          }
        }
      }
      screen = nextMatches;
      background = nextBackground;
      screenKey = to;
      // A result no page on screen, behind it, or in the history holds aborts, so what a page left while it was
      // still loading, or what a page loaded again replaces, stops.
      abortUnheld(dropped, navigation);
    },

    preload(request, heldMatches) {
      const shown = slotsOf(heldMatches);
      const slots = bindChain(
        request,
        (level, page) => [
          [onLevel(shown, level), "screen"],
          [preloads.get(`${level.id} ${page}`), "preload"],
        ],
        "navigate",
        (slot, page) => {
          const key = `${slot.level} ${page}`;
          const old = preloads.get(key);
          preloads.set(key, slot);
          if (old) {
            abortUnheld([[old, "stale"]], request.navigation);
          }
          emit({
            type: "cache-preload",
            navigation: request.navigation,
            ...slot.ids(),
          });
        },
        "preload",
      );
      startAll(slots);
    },

    invalidate(filter, heldMatches) {
      const selected = new Map<Slot, boolean>();
      const isSelected = (slot: Slot, match: RouteMatch | null): boolean => {
        let is = selected.get(slot);
        if (is === undefined) {
          is = !filter || (!!match && filter(match));
          selected.set(slot, is);
        }
        return is;
      };
      for (const match of heldMatches) {
        const slot = slotOf.get(match);
        if (slot && isSelected(slot, match)) {
          slot.invalid = true;
        }
      }
      const dropped = new Map<Slot, AbortReason>();
      const dropSelected = <K>(map: Map<K, Slot>, cacheKey: string | null): void => {
        for (const [key, slot] of map) {
          if (isSelected(slot, slot.match)) {
            slot.invalid = true;
            map.delete(key);
            evict(cacheKey, slot, "invalidate", 0);
            dropped.set(slot, "invalidate");
          }
        }
      };
      for (const [key, kept] of stash) {
        dropSelected(kept, key);
        if (kept.size === 0) {
          stash.delete(key);
        }
      }
      dropSelected(preloads, null);
      abortUnheld(dropped, 0, heldMatches);
      return heldMatches.some((match) => slotOf.get(match)?.invalid === true);
    },

    seed(request, seeds) {
      const byLevel = new Map(seeds.map((seed) => [seed.level, seed]));
      const seeded = new Set<Slot>();
      const slots = mapLevels(request, (level, index, own, inputs, parent) => {
        const seed = byLevel.get(level.id);
        // A result the server computed from a parent the browser loads again never pairs with that new parent.
        const readsParent = !seed?.reads || seed.reads.readsParent;
        const useSeed = !!seed && (!parent || seeded.has(parent) || !readsParent);
        const slot = createSlot(request, index, parent, own, inputs, { reason: "first" }, useSeed ? seed : undefined);
        if (useSeed) {
          seeded.add(slot);
        }
        return slot;
      });
      screen = request.matches;
      background = [];
      screenKey = request.location.key || null;
      return slots;
    },

    settle(view, outcome, reads) {
      const slot = view as Slot;
      if (slotsOf([...screen, ...background]).includes(slot) && slot.settle(outcome, reads) && !outcome) {
        redoChildren(slot, slot);
      }
    },

    slots() {
      const listed: { slot: SlotView; where: Where; key: string | null }[] = [];
      const seen = new Set<string>();
      const add = (slot: Slot, where: Where, key: string | null): void => {
        const id = `${slot.id} ${where} ${key ?? ""}`;
        if (!seen.has(id)) {
          seen.add(id);
          listed.push({ slot, where, key });
        }
      };
      for (const slot of slotsOf(screen)) {
        add(slot, "screen", screenKey);
      }
      for (const slot of slotsOf(background)) {
        add(slot, "background", null);
      }
      for (const [key, kept] of stash) {
        for (const slot of kept.values()) {
          add(slot, "history", key);
        }
      }
      for (const slot of preloads.values()) {
        add(slot, "preload", null);
      }
      return listed;
    },

    clear() {
      const all = held();
      stash.clear();
      preloads.clear();
      screen = [];
      background = [];
      screenKey = null;
      for (const slot of all) {
        slot.abort("stopped", 0);
      }
    },
  };
}

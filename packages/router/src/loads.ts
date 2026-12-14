// The results of `load` hooks. Every result lives in a slot, which a navigation, a preload, `router.load`, or
// hydration creates, and which the page on screen, the page behind a modal, the pages in the history, and the
// pages links preloaded hold. Parent data, `staleTime`, `invalidate()`, actions, hydration, and inspection all
// decide on slots, keyed by compiled level id, so a layout and its index, which share a pattern, never collide.
import { isEqual } from "./equal";
import type { Inspector, InspectEventInit, LoadReason } from "./inspect";
import type {
  BranchMatch,
  ChainRequest,
  HookInputs,
  Level,
  LoadCache,
  LoadMode,
  ReadSet,
  RouteTable,
  SlotOutcome,
  SlotReads,
  SlotView,
} from "./internal";
import { parsePattern } from "./pattern";
import { parseSearch } from "./search";
import { changeOf, track, type Tracked } from "./tracking";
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

const now = (): number => (typeof performance === "undefined" ? Date.now() : performance.now());

const EVERYTHING: SlotReads = {
  reads: { params: "all", search: "all", location: true },
  readsParent: true,
};

type Where = "screen" | "history" | "preload" | "background";
type AbortReason = "left" | "superseded" | "invalidate" | "stale" | "evicted" | "stopped";
type EvictReason = "limit" | "invalidate" | "action" | "stale" | "entry-gone";
/** Why a kept slot does not hold for a level, which becomes the reason its new slot runs. */
interface Change {
  readonly reason: LoadReason;
  readonly keys?: readonly string[];
}
/** What `load` returned, or what it threw. */
type Run = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown };
/** A promise a server's `load` returned that has not settled yet, with React's `use()` fields. */
type Thenable = Promise<unknown> & {
  status: string;
  value?: unknown;
  reason?: unknown;
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

const pageOf = (location: RouterLocation): string => `${location.pathname}${location.url.search}`;

let nextId = 1;

interface Env {
  readonly contextOf: ContextOf;
  readonly inspector: Inspector;
}

interface SlotInit {
  readonly env: Env;
  readonly levelOf: Level;
  readonly index: number;
  readonly location: RouterLocation;
  readonly found: BranchMatch;
  readonly parent: Slot | null;
  readonly own: Readonly<Record<string, unknown>>;
  readonly inputs: HookInputs;
  readonly change: Change;
  readonly navigation: number;
}

/** One `load` result, for one level of one page. */
class Slot implements SlotView {
  readonly id = nextId++;
  readonly level: number;
  readonly page: string;
  /** The match a filter of `invalidate()` gets for it while it is kept off screen. */
  match: RouteMatch | null = null;
  /** Marked by `invalidate()`: it shows until its page loads again, but is never reused. */
  invalid = false;
  /** The navigation it was created for, which its later events keep. */
  readonly navigation: number;
  readonly controller = new AbortController();
  run: Run | null = null;
  private state: "pending" | "fulfilled" | "rejected" | "value" = "pending";
  private result: SlotOutcome | null = null;
  private at: number | null = null;
  private tracked: Tracked<LoadContext> | null = null;
  /** What a server's `load` read, for a seeded slot until it runs in the browser. */
  private seededReads: SlotReads | null = null;
  /** Settles a seeded promise that is still streaming. */
  private deferred: {
    resolve(value: unknown): void;
    reject(error: unknown): void;
  } | null = null;
  private waiters: ((outcome: SlotOutcome) => void)[] = [];

  readonly levelOf: Level;
  readonly index: number;
  readonly location: RouterLocation;
  readonly found: BranchMatch;
  /** The slot whose result `parent` gives. */
  parent: Slot | null;
  /** The level's own params: those of its full path pattern, which it always depends on. */
  readonly own: Readonly<Record<string, unknown>>;
  readonly inputs: HookInputs;
  private readonly env: Env;
  private readonly change: Change;

  constructor(init: SlotInit) {
    this.env = init.env;
    this.levelOf = init.levelOf;
    this.index = init.index;
    this.location = init.location;
    this.found = init.found;
    this.parent = init.parent;
    this.own = init.own;
    this.inputs = init.inputs;
    this.change = init.change;
    this.navigation = init.navigation;
    this.level = init.levelOf.id;
    this.page = pageOf(init.location);
  }

  status(): "pending" | "fulfilled" | "rejected" | "value" {
    return this.state;
  }

  isPromise(): boolean {
    return this.run !== null && this.run.ok && isThenable(this.run.value);
  }

  outcome(): SlotOutcome | null {
    return this.result;
  }

  settledAt(): number | null {
    return this.at;
  }

  reads(): SlotReads {
    if (this.seededReads !== null) {
      return this.seededReads;
    }
    if (this.state === "pending" || this.tracked === null) {
      return EVERYTHING;
    }
    return {
      reads: this.tracked.reads(),
      readsParent: this.tracked.readsParent(),
    };
  }

  settled(): Promise<SlotOutcome> {
    const { result } = this;
    return result === null ? new Promise((resolve) => this.waiters.push(resolve)) : Promise.resolve(result);
  }

  /** Whether it settled without failing, so it may show again. */
  isDone(): boolean {
    return this.state === "fulfilled" || this.state === "value";
  }

  /** Whether it may be taken as a kept result: done or still loading, never failed. */
  isUsable(): boolean {
    return this.state !== "rejected";
  }

  /**
   * What it read, deciding whether it holds for new inputs. One still loading may read more: every search value,
   * and `parent`, count as read, on top of what it read so far.
   */
  dependsOn(): { readonly reads: ReadSet; readonly readsParent: boolean } {
    if (this.seededReads !== null) {
      return this.seededReads;
    }
    if (this.state !== "pending" && this.tracked !== null) {
      return {
        reads: this.tracked.reads(),
        readsParent: this.tracked.readsParent(),
      };
    }
    if (this.run !== null && this.tracked === null) {
      // A seeded promise still streaming: the server's reads are unknown.
      return EVERYTHING;
    }
    const reads = this.tracked?.reads();
    return {
      reads: {
        params: reads?.params ?? new Set(),
        search: "all",
        location: reads?.location ?? false,
      },
      readsParent: true,
    };
  }

  /** Whether it is older than its route's `staleTime`. */
  isStale(): boolean {
    const staleTime = (this.levelOf.route.options as RouteHooks).staleTime ?? Infinity;
    return this.at !== null && now() - this.at >= staleTime;
  }

  /** Runs `load` once. */
  start(): void {
    if (this.run === null) {
      this.run = this.invoke(this.change);
      if (this.run.ok && isThenable(this.run.value)) {
        this.follow(this.run.value);
      } else {
        this.finish(this.run.ok ? { ok: true, value: this.run.value } : { ok: false, error: this.run.error });
      }
    }
  }

  /** What `load` returned, run on first read; throws what it threw. */
  read(): unknown {
    this.start();
    const run = this.run as Run;
    if (!run.ok) {
      throw run.error;
    }
    return run.value;
  }

  abort(reason: AbortReason, navigation: number): void {
    if (this.controller.signal.aborted) {
      return;
    }
    this.controller.abort();
    if (this.run !== null) {
      this.emit({ type: "load-abort", navigation, ...this.ids(), reason });
    }
  }

  /** Adopts what a server's `load` gave: a plain result, or a promise still streaming when `outcome` is `null`. */
  seed(outcome: SlotOutcome | null, reads: SlotReads | null, navigation: number): void {
    if (outcome !== null) {
      this.run = outcome.ok ? { ok: true, value: outcome.value } : { ok: false, error: outcome.error };
      this.seededReads = reads ?? EVERYTHING;
      this.finish(outcome);
    } else {
      // Buffered records already tell us whether this promise depended on a skipped parent.
      this.seededReads = reads;
      const promise = new Promise<unknown>((resolve, reject) => {
        this.deferred = { resolve, reject };
      });
      const thenable = Object.assign(promise, {
        status: "pending",
      }) as Thenable;
      this.run = { ok: true, value: thenable };
      this.follow(thenable);
    }
    this.emit({
      type: "load-reuse",
      navigation,
      ...this.ids(),
      from: "hydration",
    });
  }

  /** Whether it is a seeded promise still waiting for its late record. */
  isStreaming(): boolean {
    return this.deferred !== null && this.result === null && !this.controller.signal.aborted;
  }

  /** Settles a seeded promise with its late record. */
  settle(outcome: SlotOutcome, reads: SlotReads): void {
    const deferred = this.deferred;
    if (deferred === null) {
      return;
    }
    this.deferred = null;
    this.seededReads = reads;
    this.finish(outcome);
    if (outcome.ok) {
      deferred.resolve(outcome.value);
    } else {
      deferred.reject(outcome.error);
    }
  }

  /** Runs `load` in the browser for a seeded promise the server could not send, settling that promise with it. */
  restart(): void {
    const deferred = this.deferred;
    if (deferred === null) {
      return;
    }
    this.deferred = null;
    this.seededReads = null;
    const run = this.invoke({ reason: "first" });
    if (run.ok) {
      deferred.resolve(run.value);
    } else {
      deferred.reject(run.error);
    }
  }

  private invoke(change: Change): Run {
    const load = (this.levelOf.route.options as RouteHooks).load as (context: LoadContext) => unknown;
    const base = this.env.contextOf(this.location, this.found, this.index, this.controller.signal);
    const parent = this.parent;
    const context = Object.defineProperties({}, Object.getOwnPropertyDescriptors(base)) as LoadContext;
    Object.defineProperty(context, "parent", {
      configurable: true,
      enumerable: true,
      get: () => parent?.read(),
    });
    this.tracked = track(context);
    this.emit({
      type: "load-start",
      navigation: this.navigation,
      ...this.ids(),
      reason: change.reason,
      ...(change.keys === undefined ? {} : { keys: change.keys }),
    });
    try {
      return { ok: true, value: load(this.tracked.context) };
    } catch (error) {
      return { ok: false, error };
    }
  }

  // Records how a promise settles; its rejection is handled here, and thrown again where the data is read.
  private follow(promise: PromiseLike<unknown>): void {
    void (async () => {
      let outcome: SlotOutcome;
      try {
        outcome = { ok: true, value: await promise };
      } catch (error) {
        outcome = { ok: false, error };
      }
      this.finish(outcome);
    })();
  }

  private finish(outcome: SlotOutcome): void {
    if (this.result !== null) {
      return;
    }
    this.result = outcome;
    this.at = now();
    const promise = this.run !== null && this.run.ok && isThenable(this.run.value);
    this.state = outcome.ok ? (promise ? "fulfilled" : "value") : "rejected";
    const fields = (this.run as { value?: Partial<Thenable> } | null)?.value;
    if (promise && fields?.status === "pending") {
      Object.assign(
        fields,
        outcome.ok ? { status: "fulfilled", value: outcome.value } : { status: "rejected", reason: outcome.error },
      );
    }
    for (const waiter of this.waiters.splice(0)) {
      waiter(outcome);
    }
    this.emit({
      type: "load-settle",
      navigation: this.navigation,
      ...this.ids(),
      ok: outcome.ok,
      ...(outcome.ok ? {} : { error: outcome.error }),
    });
  }

  ids(): {
    readonly slot: number;
    readonly level: number;
    readonly pattern: string;
    readonly page: string;
  } {
    return {
      slot: this.id,
      level: this.level,
      pattern: this.levelOf.pattern,
      page: this.page,
    };
  }

  emit(event: InspectEventInit): void {
    if (this.env.inspector.has()) {
      this.env.inspector.emit(event);
    }
  }
}

// Whether a child that read `parent` sees the same thing: the same slot, or another that settled with the same
// result. A parent slot that has not run or is still loading counts as changed.
const isSameParent = (child: Slot, after: Slot | null): boolean => {
  const before = child.parent;
  if (before === after) {
    return true;
  }
  if (child.status() === "pending" || before === null || after === null) {
    return false;
  }
  const old = before.outcome();
  const next = after.outcome();
  return old !== null && next !== null && old.ok && next.ok && Object.is(old.value, next.value);
};

const changeReason = (reason: "params" | "search" | "query" | "location"): LoadReason =>
  reason === "location" ? "query" : reason;

/**
 * Creates the store of `load` results of a route table.
 *
 * @param contextOf - The context a hook receives, which the cache adds `parent` to.
 * @param inspector - Where slot transitions are reported.
 */
export function createLoadCache(table: RouteTable, contextOf: ContextOf, inspector: Inspector): LoadCache {
  const env: Env = { contextOf, inspector };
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
    if (names === undefined) {
      names = (table.segmentsOf.get(level.path) ?? parsePattern(level.path)).flatMap((segment) =>
        segment.kind === "param" ? [segment.name] : segment.kind === "splat" ? ["*"] : [],
      );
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
    if (from !== "screen" && from !== "background" && !slot.isUsable()) {
      return { reason: "first" };
    }
    const keys = Object.keys({ ...slot.own, ...own }).filter(
      (key) => Object.hasOwn(slot.own, key) !== Object.hasOwn(own, key) || !isEqual(slot.own[key], own[key]),
    );
    if (keys.length > 0) {
      return { reason: "params", keys };
    }
    const { reads, readsParent } = slot.dependsOn();
    const change = changeOf(reads, slot.inputs, inputs);
    if (change !== null) {
      return { reason: changeReason(change.reason), keys: change.keys };
    }
    if (readsParent && !isSameParent(slot, parent)) {
      return { reason: "parent" };
    }
    // `invalidate` mode reruns only what was marked and what depends on it, however old the rest.
    if (mode === "navigate" && slot.isStale()) {
      return { reason: "stale" };
    }
    return null;
  };

  const create = (
    request: ChainRequest,
    index: number,
    parent: Slot | null,
    own: Readonly<Record<string, unknown>>,
    inputs: HookInputs,
    change: Change,
  ): Slot => {
    const { location, found, navigation } = request;
    const levelOf = found.levels[index] as Level;
    return new Slot({
      env,
      levelOf,
      index,
      location,
      found,
      parent,
      own,
      inputs,
      change,
      navigation,
    });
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

  const held = (): Set<Slot> => {
    const slots = new Set([...slotsOf(screen), ...slotsOf(background), ...preloads.values()]);
    for (const kept of stash.values()) {
      for (const slot of kept.values()) {
        slots.add(slot);
      }
    }
    return slots;
  };

  const abortUnheld = (dropped: ReadonlyMap<Slot, AbortReason>, navigation: number): void => {
    const keep = held();
    for (const [slot, reason] of dropped) {
      if (!keep.has(slot)) {
        slot.abort(reason, navigation);
      }
    }
  };

  // Starts a chain's slots, parents first, so a child's `parent` is its parent's result.
  const startAll = (slots: readonly (Slot | null | undefined)[]): void => {
    for (const slot of slots) {
      if (slot && !slot.controller.signal.aborted) {
        slot.start();
      }
    }
  };

  const bindChain = (
    request: ChainRequest,
    candidatesOf: (level: Level, page: string) => readonly (readonly [Slot | undefined, Where])[],
    mode: LoadMode,
    onNew: (slot: Slot, page: string) => void,
    reason: LoadReason,
  ): (Slot | null)[] => {
    const { location, found, matches, navigation } = request;
    const page = pageOf(location);
    let parent: Slot | null = null;
    return found.levels.map((level, index) => {
      const match = matches[index];
      if (!hasLoad(level)) {
        return null;
      }
      const own = ownOf(level, found.params);
      const inputs = inputsOf(location, found, index);
      let slot: Slot | null = null;
      let first: Change | null = mode === "refresh" || mode === "action" ? { reason: mode } : null;
      if (first === null) {
        for (const [candidate, from] of candidatesOf(level, page)) {
          if (candidate === undefined) {
            continue;
          }
          const change = verdict(candidate, from, own, inputs, parent, mode);
          if (change === null) {
            slot = candidate;
            if (reason !== "preload") {
              emit({ type: "load-reuse", navigation, ...slot.ids(), from });
            }
            break;
          }
          first ??= change;
        }
      }
      if (slot === null) {
        slot = create(request, index, parent, own, inputs, first ?? { reason });
        onNew(slot, page);
      }
      if (match !== undefined) {
        slot.match ??= match;
        slotOf.set(match, slot);
      }
      parent = slot;
      return slot;
    });
  };

  const onLevel = (slots: readonly Slot[], level: Level): Slot | undefined =>
    slots.find((slot) => slot.level === level.id);

  // Runs again a seeded slot whose server result could not be sent, then the slots that read its result.
  const redo = (slot: Slot): void => {
    let next = slot;
    if (slot.isStreaming()) {
      slot.restart();
    } else {
      const request: ChainRequest = {
        location: slot.location,
        found: slot.found,
        matches: [],
        mode: "refresh",
        navigation: slot.navigation,
      };
      next = create(request, slot.index, slot.parent, slot.own, slot.inputs, {
        reason: "first",
      });
      next.match = slot.match;
      for (const match of [...screen, ...background]) {
        if (slotOf.get(match) === slot) {
          slotOf.set(match, next);
        }
      }
      slot.abort("superseded", slot.navigation);
      next.start();
    }
    for (const child of new Set(slotsOf([...screen, ...background]))) {
      if (child.parent === slot && child !== next && child.dependsOn().readsParent) {
        child.parent = next;
        redo(child);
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
      if (slot === undefined) {
        return undefined;
      }
      const ancestors: Slot[] = [];
      for (let parent = slot.parent; parent !== null; parent = parent.parent) {
        ancestors.unshift(parent);
      }
      startAll(ancestors);
      return slot.read();
    },

    slotOf(match) {
      return slotOf.get(match) ?? null;
    },

    turn(turn) {
      const { navigation } = turn;
      const next = new Set(slotsOf(turn.next));
      const behind = new Set(slotsOf(turn.background));
      const nextLevels = new Set([...next].map((slot) => slot.level));
      const dropped = new Map<Slot, AbortReason>();
      const drop = (slot: Slot, reason: AbortReason): void => {
        if (!dropped.has(slot)) {
          dropped.set(slot, reason);
        }
      };
      const isStashing =
        turn.from !== null && turn.from !== turn.to && (turn.mode === "navigate" || turn.mode === "invalidate");
      const left = new Map<number, Slot>();
      for (const slot of new Set([...slotsOf(turn.previous), ...slotsOf(screen)])) {
        // A page behind a modal is still shown: it stays held, and is not kept with an entry.
        if (behind.has(slot)) {
          continue;
        }
        if (isStashing && slot.isDone() && !slot.invalid) {
          left.set(slot.level, slot);
        } else {
          drop(slot, nextLevels.has(slot.level) ? "superseded" : "left");
        }
      }
      for (const slot of slotsOf(background)) {
        drop(slot, "left");
      }
      // The entry shown next takes back what it kept; what the next chain does not show is dropped.
      if (turn.to !== null && turn.to !== turn.from) {
        const kept = stash.get(turn.to);
        stash.delete(turn.to);
        for (const slot of kept?.values() ?? []) {
          drop(slot, "evicted");
        }
      }
      if (turn.mode === "action") {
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
      } else if (turn.mode !== "invalidate") {
        // What links preloaded for pages the user did not go to stops.
        for (const slot of preloads.values()) {
          drop(slot, "superseded");
        }
      }
      // A filtered reload already removed its selected preloads in invalidate().
      if (turn.mode !== "invalidate") {
        preloads.clear();
      }
      if (isStashing && left.size > 0 && turn.from !== null) {
        stash.delete(turn.from);
        stash.set(turn.from, left);
        emit({
          type: "cache-stash",
          navigation,
          key: turn.from,
          patterns: [...left.values()].map((slot) => slot.levelOf.pattern),
        });
        // The pages left longest ago go first, so a long session holds the data of a few pages, not all it saw.
        for (const [key, kept] of stash) {
          if (stash.size <= STASHED_PAGES) {
            break;
          }
          stash.delete(key);
          for (const slot of kept.values()) {
            evict(key, slot, "limit", navigation);
            drop(slot, "evicted");
          }
        }
      }
      if (turn.live !== null && stash.size > 0) {
        const live = turn.live();
        for (const [key, kept] of stash) {
          if (!live.has(key)) {
            stash.delete(key);
            for (const slot of kept.values()) {
              evict(key, slot, "entry-gone", navigation);
              drop(slot, "evicted");
            }
          }
        }
      }
      screen = turn.next;
      background = turn.background;
      screenKey = turn.to;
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
          if (old !== undefined) {
            abortUnheld(new Map([[old, "stale"]]), request.navigation);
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
          is = filter === null || (match !== null && filter(match));
          selected.set(slot, is);
        }
        return is;
      };
      for (const match of heldMatches) {
        const slot = slotOf.get(match);
        if (slot !== undefined && isSelected(slot, match)) {
          slot.invalid = true;
        }
      }
      const dropped = new Map<Slot, AbortReason>();
      for (const [key, kept] of stash) {
        for (const [level, slot] of kept) {
          if (isSelected(slot, slot.match)) {
            slot.invalid = true;
            kept.delete(level);
            evict(key, slot, "invalidate", 0);
            dropped.set(slot, "invalidate");
          }
        }
        if (kept.size === 0) {
          stash.delete(key);
        }
      }
      for (const [key, slot] of preloads) {
        if (isSelected(slot, slot.match)) {
          slot.invalid = true;
          preloads.delete(key);
          evict(null, slot, "invalidate", 0);
          dropped.set(slot, "invalidate");
        }
      }
      const keep = new Set([...held(), ...slotsOf(heldMatches)]);
      for (const [slot, reason] of dropped) {
        if (!keep.has(slot)) {
          slot.abort(reason, 0);
        }
      }
    },

    seed(request, seeds) {
      const byLevel = new Map(seeds.map((seed) => [seed.level, seed]));
      const { location, found, matches, navigation } = request;
      const seeded = new Set<Slot>();
      let parent: Slot | null = null;
      const slots = found.levels.map((level, index) => {
        if (!hasLoad(level)) {
          return null;
        }
        const own = ownOf(level, found.params);
        const inputs = inputsOf(location, found, index);
        const seed = byLevel.get(level.id);
        const slot = create(request, index, parent, own, inputs, {
          reason: "first",
        });
        // A result the server computed from a parent the browser loads again never pairs with that new parent.
        const readsParent = seed?.reads === null || seed?.reads === undefined || seed.reads.readsParent;
        if (seed !== undefined && (parent === null || seeded.has(parent) || !readsParent)) {
          slot.seed(seed.outcome, seed.reads, navigation);
          seeded.add(slot);
        }
        const match = matches[index];
        if (match !== undefined) {
          slot.match = match;
          slotOf.set(match, slot);
        }
        parent = slot;
        return slot;
      });
      screen = matches;
      background = [];
      screenKey = location.key === "" ? null : location.key;
      return slots;
    },

    settle(view, outcome, reads) {
      const slot = view as Slot;
      if (!slot.isStreaming() || !slotsOf([...screen, ...background]).includes(slot)) {
        return;
      }
      if (outcome === null) {
        redo(slot);
      } else {
        slot.settle(outcome, reads);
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

// Interfaces shared across the router's modules, fixed by the contract so each module's owner can change its
// implementation without changing another module. Nothing here is exported by the package.
import { RouterError } from "./errors";
import type { GuardReason, InspectEvent, Inspector } from "./inspect";
import type { Segment } from "./pattern";
import type { Redirect } from "./route";
import type {
  AnyRoute,
  AnyRouter,
  NavigationKind,
  RouteMatch,
  RouterLocation,
  RouterState,
  TargetOptions,
} from "./types";

// --- Route table (`match.ts`) ---

/**
 * One occurrence of a route or group in the compiled tree. A route object mounted twice, such as under two prefixes,
 * has two levels, told apart by `id`.
 */
export interface Level {
  readonly route: AnyRoute;
  /** The full path pattern, such as `"/users/:id"`; a group's is its parent's, or `"/"` at the top. */
  readonly path: string;
  /** The key hooks and `invalidate` select the level by: the full path pattern, or `"(name)"` for a group. */
  readonly pattern: string;
  /** The level's index in a depth-first walk of the tree, stable for the same tree, which every cache keys by. */
  readonly id: number;
}

/** A URL matched to a branch of the tree. */
export interface BranchMatch {
  /** The branch, from the root route to the leaf. */
  readonly levels: readonly Level[];
  /** Percent-decoded params, as each route's `params` parsed them. */
  readonly params: Readonly<Record<string, unknown>>;
}

/** Everything a router needs from its route tree, compiled once. */
export interface RouteTable {
  /**
   * Matches a pathname, relative to `basePath`.
   *
   * @param skip - Level ids whose branches are not considered, such as the levels whose guards threw `notFound()`.
   * @returns The best branch, or `null` when none matches.
   */
  match(pathname: string, skip?: ReadonlySet<number>): BranchMatch | null;
  /** Every level, indexed by id. */
  readonly levels: readonly Level[];
  /** Exclusive upper bound of each level's subtree in `levels`, indexed by level id. */
  readonly ends: readonly number[];
  /** The levels a pattern selects, such as a layout and its `"/"` index, which share one; empty when none. */
  levelsOf(pattern: string): readonly Level[];
  /** Parsed segments of every full path pattern, layouts included. */
  readonly segmentsOf: ReadonlyMap<string, readonly Segment[]>;
}

// --- Read tracking (`tracking.ts`) ---

/** What a hook read of its context, which decides whether a change of its inputs asks it again. */
export interface ReadSet {
  /** The param keys read, or `"all"` when they were enumerated. */
  readonly params: ReadonlySet<string> | "all";
  /** The search keys read, with `in` and descriptors included, or `"all"` when they were enumerated. */
  readonly search: ReadonlySet<string> | "all";
  /** Whether `location` was read, which stands for the whole URL and the entry's state. */
  readonly location: boolean;
  /** Whether `params` was taken at all, which makes the set of its keys an input, since `in` leaves no trace. */
  readonly paramKeys?: boolean;
  /** Whether `search` was taken at all, which makes the set of its keys an input. */
  readonly searchKeys?: boolean;
}

/** The inputs a hook of one level saw, kept to compare with the next navigation's. */
export interface HookInputs {
  /** The params of the whole match. */
  readonly params: Readonly<Record<string, unknown>>;
  /** The search values of the level and its parents, parsed on first read. */
  readonly search: () => object;
  readonly location: RouterLocation;
}

/** What a `load` read, as hydration records it. */
export interface SlotReads {
  readonly reads: ReadSet;
  /** Whether it read `parent`. */
  readonly readsParent: boolean;
}

// --- Guards (`guards.ts`) ---

/** What a guard that passed read and saw, for deciding whether the next navigation asks it again. */
export interface GuardRecord {
  /** The compiled level id. */
  readonly level: number;
  readonly inputs: HookInputs;
  readonly reads: ReadSet;
}

/** The records of the guarded levels of a page, one per level, parents first. */
export interface GuardBook {
  readonly records: readonly GuardRecord[];
}

/** How the guards of a branch answered. */
export type GuardOutcome =
  | { readonly type: "pass"; readonly book: GuardBook }
  | { readonly type: "redirect"; readonly redirect: Redirect }
  /**
   * A guard threw `notFound()`: the router matches again with `levelId` skipped, passing `passed` back, the records of
   * the levels above it that passed in this navigation, so an unchanged one is not asked again.
   */
  | { readonly type: "notFound"; readonly levelId: number; readonly passed: GuardBook }
  /** A guard threw anything else: the page shows with `error` on its level and those below, which do not load. */
  | { readonly type: "error"; readonly levelId: number; readonly error: unknown; readonly passed: GuardBook };

/** What `runGuards` needs to ask the guards of a branch. */
export interface RunGuardsInput {
  readonly levels: readonly Level[];
  /** The inputs of the level at `index`. */
  readonly inputsOf: (index: number) => HookInputs;
  /** The book of the page on screen, or `null` when there is none, such as before the first navigation. */
  readonly book: GuardBook | null;
  /** Records that passed earlier in this navigation, before a `notFound()` fall-through, or `null`. */
  readonly passed: GuardBook | null;
  /** The reason every guard runs, such as `"traverse"`, or `null` to ask only those whose inputs changed. */
  readonly force: GuardReason | null;
  /** Levels whose guard runs again whatever its inputs, as a filtered `invalidate()` selects them. */
  readonly forced?: ReadonlySet<number> | undefined;
  /** The value of `createRouter({ context })`. */
  readonly context: unknown;
  readonly signal: AbortSignal;
  /** The id of the navigation, for inspection events. */
  readonly navigation: number;
  readonly inspector: Inspector;
}

// --- Load cache (`loads.ts`) ---

/**
 * How a navigation treats kept `load` results: `navigate` reuses what still holds, `refresh` (the page on screen
 * again, `reload()`) and `action` (after a submission) reuse nothing, and `invalidate` reruns only what
 * `invalidate()` marked and what depends on it.
 */
export type LoadMode = "navigate" | "refresh" | "invalidate" | "action";

/** How a `load` settled: its value, or the error it threw or its promise rejected with. */
export type SlotOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: unknown };

/** A `load` result as the router, hydration, and inspection see it. */
export interface SlotView {
  /** Unique for the router's lifetime, so two loads of one page are told apart. */
  readonly id: number;
  /** The compiled level id. */
  readonly level: number;
  /** The pathname and query of the page it was loaded for. */
  readonly page: string;
  /** The slot of the nearest ancestor with a `load`, which `parent` read, or `null`. */
  readonly parent: SlotView | null;
  /** Pending until a promise settles; `value` for a result `load` returned as is. */
  status(): "pending" | "fulfilled" | "rejected" | "value";
  /** Whether `load` returned a promise, which is the only kind of result that streams. */
  isPromise(): boolean;
  /** How it settled, or `null` while pending or before it ran. */
  outcome(): SlotOutcome | null;
  /** When it settled, in `performance.now()` time, or `null`. */
  settledAt(): number | null;
  /** What it read so far: a pending one reads everything. */
  reads(): SlotReads;
  /** Settles with the outcome once the result has settled, never rejecting. */
  settled(): Promise<SlotOutcome>;
}

/** A branch whose `load` results a navigation, a preload, or `router.load` binds. */
export interface ChainRequest {
  readonly location: RouterLocation;
  readonly found: BranchMatch;
  /** The matches whose `data` getters read the slots, one per level of `found`. */
  readonly matches: readonly RouteMatch[];
  readonly mode: LoadMode;
  /** The id of the navigation, for inspection events, or 0. */
  readonly navigation: number;
}

/** How the state moves from one page to the next, as the kept results depend on it. */
export interface Turn {
  /** The foreground chain shown before. */
  readonly previous: readonly RouteMatch[];
  /** The foreground chain shown next. */
  readonly next: readonly RouteMatch[];
  /** The chain kept behind the next one, such as under a modal, whose slots stay held. */
  readonly background: readonly RouteMatch[];
  /** The key of the history entry shown before, whose finished results stay with it when it is left. */
  readonly from: string | null;
  /** The key of the history entry shown next. */
  readonly to: string | null;
  readonly mode: LoadMode;
  /** The keys of the entries still in the history, or `null` when unknown. */
  readonly live: (() => ReadonlySet<string>) | null;
  readonly navigation: number;
}

/** A `load` result a server rendered, as hydration hands it to the cache. */
export interface SeededSlot {
  readonly level: number;
  /**
   * The plain value or synchronous throw of a `load` that did not return a promise; `null` for a `load` that returned a
   * promise, which the cache seeds as a pending promise. A promise whose record already arrived is seeded with `null`
   * and settled with `settle` straight after, so its `data` stays a promise.
   */
  readonly outcome: SlotOutcome | null;
  /** What it read on the server, or `null` for a pending one, which depends on everything. */
  readonly reads: SlotReads | null;
}

/** The results of `load` hooks: for the pages on screen, the pages in the history, and the pages links preloaded. */
export interface LoadCache {
  /**
   * Binds the slots of a chain about to show, parents first in one synchronous pass: per level, the slot shown, the
   * slot kept with the destination's entry, then its preload, each when it still holds for the new inputs, its
   * parent, its age, and the mode; or else a new slot, which runs when started or first read.
   *
   * @param kept - The key of the destination's history entry, whose kept slots it may take, or `null`.
   * @returns The slot of each level, or `null` for a level without `load`.
   */
  bind(request: ChainRequest, kept: string | null): readonly (SlotView | null)[];
  /** Starts every bound slot of `matches` that has not run, parents first. */
  start(matches: readonly RouteMatch[]): void;
  /** What a match's `load` returned, run on first read, parents first; throws its error. */
  read(match: RouteMatch): unknown;
  /** The slot bound to a match, or `null`. */
  slotOf(match: RouteMatch): SlotView | null;
  /** Moves ownership after a commit: stashes the left page's finished slots, and aborts what no page holds. */
  turn(turn: Turn): void;
  /** Starts the slots of a page a link points at, kept for a navigation to it. */
  preload(request: ChainRequest, held: readonly RouteMatch[]): void;
  /**
   * Drops the kept slots the filter selects and marks the selected slots on screen and behind it stale, so the next
   * `invalidate` mode navigation reruns them and what depends on them. `null` selects every slot.
   *
   * @returns Whether a slot on screen or behind it is marked stale, by this call or an earlier one.
   */
  invalidate(filter: ((match: RouteMatch) => boolean) | null, held: readonly RouteMatch[]): boolean;
  /** Binds slots a server rendered to the matches of the first state. */
  seed(request: ChainRequest, seeds: readonly SeededSlot[]): readonly (SlotView | null)[];
  /**
   * Settles a seeded slot that was pending when its late record arrives; ignored for a superseded slot. `null` is a
   * late `skip` record: the slot's `load` runs again in the browser, and so do the slots that depend on it.
   */
  settle(slot: SlotView, outcome: SlotOutcome | null, reads: SlotReads): void;
  /** Every slot the cache holds, for an inspection snapshot. */
  slots(): readonly {
    readonly slot: SlotView;
    readonly where: "screen" | "history" | "preload" | "background";
    readonly key: string | null;
  }[];
  /** Aborts and drops everything, such as when the router stops. */
  clear(): void;
}

// --- URLs (`navigation-base.ts`, `history-navigation.ts`, `link.ts`) ---

/**
 * Converts between the app URLs the router works with and the hrefs the document holds, which differ in hash mode,
 * where `#/users` in the document is `/users` to the router.
 */
export interface UrlCodec {
  /** The document href of an app URL. */
  toHref(appUrl: URL): string;
  /** The app URL of a document href, resolved against the document's base, or `null` when it is not one of the app's. */
  fromHref(href: string): URL | null;
}

/** The key under which a navigation object carries its {@link UrlCodec}. */
export const URLS: unique symbol = Symbol.for("hadar.urls");

// The document's links resolve against its base URL, which a `<base>` element can move away from the page's own.
// A URL that is not the document's, such as a server render's, has no `<base>` the browser could apply.
const linkBase = (base: string): string => {
  const document = (globalThis as { readonly document?: Document }).document;
  return document?.URL === base ? document.baseURI : base;
};

/**
 * The codec of a navigation: its own, or one that keeps URLs as they are, resolved against `base`, or against the
 * document's base URL when `base` is the document's own URL.
 */
export const codecOf = (navigation: object | null, base: string): UrlCodec => {
  const own = (navigation as { readonly [URLS]?: UrlCodec } | null)?.[URLS];
  return (
    own ?? {
      toHref: (url) => url.href,
      fromHref: (href) => {
        try {
          return new URL(href, linkBase(base));
        } catch {
          return null;
        }
      },
    }
  );
};

// --- Router internals ---

/** A navigation or server render, aborted when a newer one replaces it. */
export interface Run {
  readonly id: number;
  readonly signal: AbortSignal;
  readonly url: URL;
  abort(): void;
}

/** The branch the guards let through, with what they read and the levels their `notFound()` skipped. */
export interface Selection {
  readonly found: BranchMatch;
  readonly book: GuardBook;
  readonly skip: readonly number[];
  /** The level whose guard threw an error, which it and the levels below show instead of loading. */
  readonly failed?: GuardFailure;
}

/** A guard's error, and the compiled id of its level. */
export interface GuardFailure {
  readonly level: number;
  readonly error: unknown;
}

/** How `load` results are turned into text and back for a page a server rendered. */
export interface Serializer {
  stringify(value: unknown): string;
  parse(text: string): unknown;
}

/** What a render by `router.load` holds, for the hydration script and the streamed load scripts. */
export interface RenderSnapshot {
  /** The render's id, which its load scripts carry: random, so a page tells nothing about other renders. */
  readonly stream: string;
  readonly state: RouterState<AnyRouter>;
  /** The matched URL's path and query, without the origin, which behind a proxy is the server's own address. */
  readonly path: string;
  /** The compiled level ids of the branch shown. */
  readonly levels: readonly number[];
  /** The level ids the guards' `notFound()` skipped. */
  readonly skip: readonly number[];
  readonly guards: GuardBook;
  /** The slot of each level of the branch, or `null` for a level without `load`. */
  readonly slots: readonly (SlotView | null)[];
  /** The submission's action result, or `null`. */
  readonly action: { readonly level: number; readonly outcome: SlotOutcome } | null;
  /** Aborts when the request's client disconnects or a newer `router.load` replaces the render. */
  readonly signal: AbortSignal;
  /** Writes the render's scripts; attached by `router.load`, so a browser bundle never carries the writers. */
  readonly scripts: ScriptWriter;
}

/** What writes the hydration scripts of a render, for `RouterProvider` on the server. */
export interface ScriptWriter {
  /** Whether a slot needs a script of its own, even when its promise has already settled. */
  streams(slot: SlotView): boolean;
  /** The body of the render's state script. */
  state(render: RenderSnapshot, serializer: Serializer): string;
  /** The body of a slot's script, once its promise settled; never rejects. */
  load(render: RenderSnapshot, slot: SlotView, serializer: Serializer): Promise<string>;
}

/** What the router's other modules and entries need from a router that its public interface does not offer. */
export interface RouterInternals {
  readonly table: RouteTable;
  readonly serialize: Serializer;
  readonly inspector: Inspector;
  /** The codec of the router's navigation, or of the server's request URL. */
  codec(): UrlCodec;
  /** The render of the last `router.load`, or `null`. */
  render(): RenderSnapshot | null;
  /** A fresh inspection snapshot, as `inspect()` sends first. */
  snapshot(): Extract<InspectEvent, { type: "snapshot" }>;
  /**
   * `router.href(to, target)` with function `params` and `search` given the params and search of `state`, such as the
   * state a framework is rendering, which can be behind `router.getState()` during a transition.
   */
  hrefAt(state: RouterState<AnyRouter>, to: string, target?: TargetOptions<AnyRouter, string>): string;
  /** How the navigation in `pending` moves through the history, known before it commits; `undefined` without one. */
  pendingKind(): NavigationKind | undefined;
  /** The error a match's own guard threw, which the levels below it also show, or `null`. */
  guardError(match: RouteMatch): { readonly error: unknown } | null;
}

/**
 * Whether two URLs share an origin. Every opaque origin, such as that of a `file:`, `tauri://localhost`,
 * `mailto:`, or `javascript:` URL, serializes as `"null"`, so two opaque ones are compared by scheme and host
 * instead. An opaque origin never matches one that is not.
 */
export const isSameOrigin = (a: URL, b: URL): boolean =>
  a.origin === "null" && b.origin === "null" ? a.protocol === b.protocol && a.host === b.host : a.origin === b.origin;

/** Whether `value` is a promise or thenable. */
export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

const internalsOf = new WeakMap<object, RouterInternals>();

/** Attaches internals to a router, once, as `createRouter` does. */
export const setInternals = (router: AnyRouter, internals: RouterInternals): void => {
  internalsOf.set(router, internals);
};

/**
 * The internals of a router.
 *
 * @throws {RouterError} `router.invalid_target` when `router` was not created by `createRouter`.
 */
export const getInternals = (router: AnyRouter): RouterInternals => {
  const internals = internalsOf.get(router);
  if (internals === undefined) {
    throw new RouterError("router.invalid_target", "The router was not created by createRouter.");
  }
  return internals;
};

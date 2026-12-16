import { createBlocking } from "./blocking";
import { isEqual } from "./equal";
import { invalidRoute, invalidTargetError, noNavigation, RouterError } from "./errors";
import { runGuards } from "./guards";
import {
  decodeOutcome,
  drainQueue,
  jsonSerializer,
  type EncodedSlotReads,
  type HydrationQueue,
  type LoadEntry,
  type StateEntry,
} from "./hydration";
import { createInspector, now, report, type GuardReason, type Inspector } from "./inspect";
import {
  codecOf,
  isSameOrigin,
  setInternals,
  URLS,
  type BranchMatch,
  type ChainRequest,
  type GuardBook,
  type HookInputs,
  type Level,
  type LoadCache,
  type LoadMode,
  type RenderSnapshot,
  type RouterInternals,
  type Run,
  type SeededSlot,
  type Selection,
  type GuardFailure,
  type SlotOutcome,
  type SlotReads,
  type SlotView,
} from "./internal";
import { createLoadCache } from "./loads";
import { routeTableOf } from "./match";
import { buildPathname, paramNames, parsePattern } from "./pattern";
import { Redirect, type TargetInput } from "./route";
import { appendSearch, omitDefaults, parseSearch, readSearch } from "./search";
import type { ServerHost } from "./server-load";
import { changeOf, decodeReads, encodeReads } from "./tracking";
import type {
  AnyRoute,
  AnyRouter,
  CreateRouterOptions,
  HookContext,
  NavigationKind,
  RouteHooks,
  RouteMatch,
  Router,
  RouterListener,
  RouterLocation,
  RouterNavigation,
  RouterState,
  RouteView,
} from "./types";

export { group, Redirect, redirect, route } from "./route";

interface Page extends Selection, RouteView<AnyRouter> {
  // Kept only with the live background, never in the entry's serialized state.
  readonly opener?: Element | null;
}

interface Command {
  readonly mode: LoadMode;
  // The levels a filtered `invalidate()` selected, whose guards alone are asked again.
  readonly guards?: ReadonlySet<number>;
  readonly formData?: FormData | null;
  readonly redirects?: number;
  intercepted?: boolean;
  // The first navigation is aborted by its redirect. Forward failures down the chain to its caller.
  redirected?: Promise<boolean>;
}

interface EntryState {
  readonly "~router": { readonly background: { readonly href: string; readonly key: string } };
  readonly state: unknown;
}

type Action = RenderSnapshot["action"];
const emptyState = (): RouterState<AnyRouter> => ({
  location: null,
  matches: [],
  pending: null,
  background: null,
  blocked: null,
});
const emptyBranch: BranchMatch = { levels: [], params: {} };
const selection = (found: BranchMatch): Selection => ({ found, book: { records: [] }, skip: [] });
const hasGuard = (levels: readonly Level[]): boolean => levels.some((level) => hooksOf(level).guard !== undefined);
const actionIndex = (found: BranchMatch): number =>
  found.levels.findLastIndex((level) => hooksOf(level).action !== undefined);
const throwIfAborted = (signal: AbortSignal): void => signal.throwIfAborted();
const hasDocument = (): boolean => typeof document !== "undefined";
const envelope = (state: unknown): EntryState | null => {
  const value = state as EntryState | null;
  const background = value?.["~router"]?.background;
  return typeof background?.href === "string" && typeof background.key === "string" ? value : null;
};

// Schemes a browser runs or renders in the navigating page's origin, which `external: true` does not let through.
// `blob:` is left out: a blob URL belongs to the origin that created it, so another site's loads in its own.
const SCRIPT_SCHEMES: ReadonlySet<string> = new Set(["javascript:", "data:", "vbscript:"]);

// A pathname as matching reads it: without a trailing slash, so `/users/` and `/users` are the same page.
const appPath = (pathname: string): string => (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname);

// The base URL `match()` parses an app-local path against; any origin works, since only the path is read.
const LOCAL_ORIGIN = "http://localhost";

// The URL parser reads "//", "/\", and "/" with tabs or newlines before the next "/" as the start of a host. Against
// two bases with different hosts, such a path names its own host both times, while an app-local path keeps each one.
const HOST_PROBES = ["http://a.invalid", "http://b.invalid"];

const isAppLocal = (path: string): boolean => {
  try {
    return HOST_PROBES.every((base) => new URL(path, base).origin === base);
  } catch {
    // A path that reads as a host the URL parser rejects, such as "//[", names no page of the app either.
    return false;
  }
};

const hooksOf = (level: Level): RouteHooks => level.route.options as RouteHooks;

// A URL without its fragment: a fragment change stays on the same page.
const pageOf = (url: URL): string => url.origin + url.pathname + url.search;

const makeLocation = (url: URL, pathname: string, state: unknown, key: string): RouterLocation => ({
  url,
  pathname,
  searchParams: url.searchParams,
  hash: url.hash,
  state: state as RouterLocation["state"],
  key,
});

const searchOf = (found: BranchMatch, index: number, location: RouterLocation): object =>
  parseSearch(found.levels.slice(0, index + 1), location.searchParams);

const decodeSlotReads = (entry: EncodedSlotReads): SlotReads => ({
  reads: decodeReads(entry.reads),
  readsParent: entry.readsParent,
});

const normalizeBasePath = (basePath: string): string => {
  if (basePath === "" || basePath === "/") {
    return "";
  }
  // One trailing slash after a segment is allowed, as bundlers spell a base, such as Vite's
  // `import.meta.env.BASE_URL`; `//` and `/app//` keep theirs and fail as empty segments.
  const trimmed = basePath.replace(/([^/])\/$/, "$1");
  if (parsePattern(trimmed).some((segment) => segment.kind !== "static")) {
    throw invalidRoute(`basePath "${basePath}" may only hold static segments.`);
  }
  // Compared with `URL.pathname`, so spelled as the URL parser spells it, such as `/café` as `/caf%C3%A9`.
  // A static segment cannot hold `%`, so nothing gets encoded twice.
  return new URL(trimmed, "https://base.invalid").pathname;
};

// A target outside the route table, as an untyped router accepts, is parsed like a pattern.
const parseTarget = (to: string): ReturnType<typeof parsePattern> => {
  try {
    return parsePattern(to);
  } catch (error) {
    if (error instanceof RouterError) {
      throw invalidTargetError(error.message);
    }
    throw error;
  }
};

// The search values of each match, as computed or as the match it replaced last had them, readable without
// computing them, so the next state can share equal values even when a state in between never read them.
const knownSearch = new WeakMap<RouteMatch, object>();
// The match of each level whose own guard threw, with its error.
const guardErrors = new WeakMap<RouteMatch, { readonly error: unknown }>();

// The levels a selection lets load: those above a guard that threw.
const allowedOf = ({ found, failed }: Selection): BranchMatch =>
  failed
    ? {
        ...found,
        levels: found.levels.slice(
          0,
          found.levels.findIndex((level) => level.id === failed.level),
        ),
      }
    : found;

// How a navigation moved through the history, from the index of the entry it left to the one it reached.
const kindOf = (type: NavigationType, from: number, to: number): NavigationKind | undefined =>
  type === "traverse"
    ? from < 0 || to < 0
      ? undefined
      : to < from
        ? "back"
        : "forward"
    : type === "reload"
      ? undefined
      : type;

const isAbortError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";

/** Reports an error from a hook or notification that has no caller to await it. */
const observe = async (task: Promise<unknown>): Promise<void> => {
  try {
    await task;
  } catch (error) {
    report(error);
  }
};

const settle = async (result: NavigationResult): Promise<boolean> => {
  try {
    // Awaiting both handles `committed`, which rejects along with `finished` and with the same error.
    await Promise.all([result.committed, result.finished]);
    return true;
  } catch (error) {
    if (isAbortError(error)) {
      return false;
    }
    throw error;
  }
};

/**
 * Creates a router for a route tree. Creating it has no side effects; call `start()` to handle navigations,
 * which `RouterProvider` does for a React app.
 *
 * @param options - The route tree, `basePath`, and the Navigation API object.
 * @returns The router.
 * @throws {RouterError} `router.invalid_route` when a pattern is not valid, two routes have the same shape,
 *   such as `/notes/:id` and `/notes/:slug`, a `"/"` child has a search function, or `basePath` is not a
 *   static path.
 */
export function createRouter<const Routes extends readonly AnyRoute[]>(
  options: CreateRouterOptions<Routes>,
): Router<Routes> {
  const basePath = normalizeBasePath(options.basePath ?? "");
  const table = routeTableOf(options.routes);
  const hasGuards = hasGuard(table.levels);

  const serialize = options.serialize ?? jsonSerializer;
  const listeners = new Set<RouterListener<AnyRouter>>();
  const events = createInspector();
  let state = emptyState();
  let shown: Page | null = null;
  let background: Page | null = null;
  let shownId: string | null = null;
  let render: RenderSnapshot | null = null;
  let server: Run | null = null;
  let entering: Run | null = null;
  // The handlers of the navigations under way, which `reload()` and `invalidate()` wait for rather than abort.
  const handling = new Set<Promise<unknown>>();
  const untrack = async (task: Promise<unknown>): Promise<void> => {
    await Promise.allSettled([task]);
    handling.delete(task);
  };
  const track = <T>(task: Promise<T>): Promise<T> => {
    handling.add(task);
    void untrack(task);
    return task;
  };
  let nextId = 0;
  let starts = 0;
  let generation = 0;
  let attached: RouterNavigation | null = null;
  let shim: RouterNavigation | null = null;
  let pendingShim: Promise<RouterNavigation> | null = null;
  let interceptedUrl: string | null = null;
  // Whether the last `navigate` event was left to the browser, and the callers still awaiting one that was.
  let leftToBrowser = false;
  const leaving = new Set<() => void>();
  let hydrated = false;
  let triedHydration = false;
  let detachQueue: (() => void) | undefined;
  const streaming = new Map<number, SlotView>();
  const stopStream = (): void => {
    detachQueue?.();
    detachQueue = undefined;
    streaming.clear();
  };
  const commands = new WeakMap<object, Command>();
  const newRun = (url: URL): Run => {
    const controller = new AbortController();
    return { url, signal: controller.signal, id: ++nextId, abort: () => controller.abort() };
  };

  const navigationOf = (): RouterNavigation | null =>
    options.navigation ?? shim ?? (hasDocument() ? (globalThis.navigation ?? null) : null);
  const activeNavigation = (): RouterNavigation | null => (server ? null : navigationOf());
  const entryOf = (navigation: RouterNavigation | null = navigationOf()) => navigation?.currentEntry;
  const resolveNavigation = (): RouterNavigation | Promise<RouterNavigation> | null => {
    const navigation = navigationOf();
    if (navigation || !hasDocument() || typeof history === "undefined") {
      return navigation;
    }
    pendingShim ??= (async () => {
      const { createHistoryNavigation } = await import("./history-navigation");
      shim = createHistoryNavigation();
      return shim;
    })();
    return pendingShim;
  };

  const currentUrl = (): URL | null => {
    if (server) {
      return server.url;
    }
    const href = entryOf()?.url ?? (hasDocument() ? globalThis.location?.href : null);
    return href ? new URL(href) : null;
  };
  const baseUrl = (): URL => currentUrl() ?? new URL(LOCAL_ORIGIN);
  const codec = () => codecOf(activeNavigation(), currentUrl()?.href ?? LOCAL_ORIGIN);

  const toLocation = (url: URL, entryState?: unknown, key = ""): RouterLocation | null => {
    let pathname = url.pathname;
    // A URL without a hierarchical path, such as `mailto:someone@example.com`, names no page of the app.
    if (!pathname.startsWith("/")) {
      return null;
    }
    if (basePath !== "") {
      if (pathname === basePath) {
        pathname = "/";
      } else if (pathname.startsWith(`${basePath}/`)) {
        pathname = pathname.slice(basePath.length);
      } else {
        return null;
      }
    }
    const wrapper = envelope(entryState);
    return makeLocation(url, pathname, wrapper ? wrapper.state : entryState, key);
  };

  const inputsOf = (location: RouterLocation, found: BranchMatch, index: number): HookInputs => ({
    params: found.params,
    location,
    search: () => searchOf(found, index, location),
  });

  const contextOf = (
    location: RouterLocation,
    found: BranchMatch,
    index: number,
    signal: AbortSignal,
  ): HookContext => ({
    location,
    params: found.params,
    signal,
    context: options.context,
    get search() {
      return searchOf(found, index, location);
    },
  });

  // Only schedule inspection work when a subscriber is present. Several slots can settle in the same turn.
  let queued = false;
  const changed = (): void => {
    if (!queued && events.has()) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (events.has()) {
          events.emit(snapshot());
        }
      });
    }
  };
  const inspector: Inspector = {
    ...events,
    emit(event) {
      events.emit(event);
      if (event.type.startsWith("load-") || event.type.startsWith("cache-")) {
        changed();
      }
    },
  };
  const cache = (): LoadCache => createLoadCache(table, contextOf, inspector);
  let loads = cache();
  const snapshot: RouterInternals["snapshot"] = () => {
    const time = now();
    return {
      type: "snapshot",
      time,
      navigation: entering?.id ?? server?.id ?? 0,
      state,
      slots: loads.slots().map(({ slot, where, key }) => {
        const settled = slot.settledAt();
        return {
          slot: slot.id,
          level: slot.level,
          pattern: table.levels[slot.level]?.pattern ?? "",
          page: slot.page,
          where,
          status: slot.status(),
          age: settled === null ? null : Math.max(0, time - settled),
          key,
        };
      }),
      guards: [shown, background].flatMap(
        (page) =>
          page?.book.records.map(({ level, reads }) => {
            const { params, search, location } = encodeReads(reads);
            return { level, pattern: table.levels[level]?.pattern ?? "", reads: { params, search, location } };
          }) ?? [],
      ),
    };
  };

  // A framework may still be rendering an earlier selection, including a guard's fall-through branch.
  const branches = new WeakMap<readonly RouteMatch[], BranchMatch>();
  const toMatches = (
    found: BranchMatch,
    owner: LoadCache,
    location: RouterLocation,
    previous: readonly RouteMatch[] = [],
    action: Action = null,
    failed?: GuardFailure,
  ): readonly RouteMatch[] => {
    const failedAt = failed ? found.levels.findIndex((level) => level.id === failed.level) : -1;
    const { searchParams } = location;
    const before = previous[0]?.params;
    const params = before && isEqual(before, found.params) ? before : found.params;
    // Capture only parsed values. Retaining previous matches in the lazy getter would keep every past page alive.
    const priorSearch = previous.map((match, index) =>
      match.pattern === found.levels[index]?.pattern ? knownSearch.get(match) : undefined,
    );
    const searches: object[] = [];
    // Each level's search merges its parents', computed on first read so an error reaches the reader.
    const searchAt = (index: number): object => {
      for (let level = searches.length; level <= index; level += 1) {
        const current = found.levels[level];
        const search = { ...searches[level - 1], ...(current === undefined ? {} : readSearch(current, searchParams)) };
        const old = priorSearch[level];
        searches.push(old && isEqual(old, search) ? old : search);
      }
      return searches[index] ?? {};
    };
    const matches = found.levels.map((level, index) => {
      const match = {
        route: level.route,
        pattern: level.pattern,
        params,
        get search() {
          const search = searchAt(index);
          knownSearch.set(match, search);
          return search;
        },
        get data() {
          if (failed && failedAt <= index) {
            throw failed.error;
          }
          return owner.read(match);
        },
        get action() {
          if (!action || level.id !== action.level) {
            return undefined;
          }
          if (!action.outcome.ok) {
            throw action.outcome.error;
          }
          return action.outcome.value;
        },
      } as RouteMatch;
      if (failed && index === failedAt) {
        guardErrors.set(match, { error: failed.error });
      }
      const known = priorSearch[index];
      if (known) {
        knownSearch.set(match, known);
      }
      return match;
    });
    branches.set(matches, found);
    return matches;
  };

  const requestFor = (page: Page, mode: LoadMode, navigation: number): ChainRequest => ({
    location: page.location,
    matches: page.matches,
    found: allowedOf(page),
    mode,
    navigation,
  });

  const pageFor = (location: RouterLocation, selected: Selection, previous?: Page | null, action?: Action): Page => ({
    location,
    ...selected,
    matches: toMatches(selected.found, loads, location, previous?.matches, action, selected.failed),
  });

  const held = (): readonly RouteMatch[] => (background ? [...state.matches, ...background.matches] : state.matches);

  // How the current state was reached. A listener that navigates makes a newer state before the later listeners
  // are called, so each reads the state and its kind as they are when it is called, never a mismatched pair.
  let stateKind: NavigationKind | undefined;
  // How the navigation in `state.pending` moves through the history.
  let pendingKind: NavigationKind | undefined;

  // Calls every listener now; a throw becomes a rejection, so one failing listener does not skip the rest.
  const notify = (kind?: NavigationKind): Promise<unknown> => {
    stateKind = kind;
    // A listener an earlier one removed is skipped, as the DOM does.
    return Promise.all([...listeners].map(async (listener) => listeners.has(listener) && listener(state, stateKind)));
  };

  const publish = (patch?: Partial<RouterState<AnyRouter>>): void => {
    state = { ...state, ...patch };
    void observe(notify());
  };
  const blocking = createBlocking({
    blocked: () => state.blocked,
    setBlocked: (blocked) => publish({ blocked }),
  });

  const runPreloads = (location: RouterLocation, found: BranchMatch, signal = new AbortController().signal): void => {
    for (const [index, level] of found.levels.entries()) {
      if (signal.aborted) {
        return;
      }
      const { preload } = hooksOf(level);
      if (preload !== undefined) {
        // Nothing waits for a preload, so its failure is reported as an uncaught error would be. An async
        // wrapper turns a preload that throws into a rejection, so the next level still preloads.
        void observe((async () => preload(contextOf(location, found, index, signal)))());
      }
    }
  };

  // How many levels of a branch a preload may load: those above the first guard that has not already allowed the
  // page on screen with the inputs it read unchanged. A preload calls no guard, so it loads nothing a guard has
  // not let through.
  const unguardedDepth = (location: RouterLocation, found: BranchMatch): number => {
    const records = shown?.book.records ?? [];
    const index = found.levels.findIndex((level, at) => {
      if (hooksOf(level).guard === undefined) {
        return false;
      }
      const record = records.find((candidate) => candidate.level === level.id);
      return !record || changeOf(record.reads, record.inputs, inputsOf(location, found, at)) !== null;
    });
    return index === -1 ? found.levels.length : index;
  };

  // `refuse` is asked about each branch a guard's `notFound()` falls through to, before any of its guards run; what
  // it returns other than `undefined` ends the selection.
  const select = async <Refusal = never>(
    location: RouterLocation,
    initial: BranchMatch,
    book: GuardBook | null,
    force: GuardReason | null,
    run: Run,
    forced?: ReadonlySet<number>,
    refuse?: (found: BranchMatch) => Refusal | undefined,
  ): Promise<Selection | Redirect | Refusal> => {
    let found = initial;
    let passed: GuardBook | null = null;
    const skip = new Set<number>();
    const { signal } = run;
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- Each fall-through excludes the level that just declined.
      const outcome = await runGuards({
        levels: found.levels,
        inputsOf: (index) => inputsOf(location, found, index),
        book,
        force,
        forced,
        passed,
        context: options.context,
        signal,
        navigation: run.id,
        inspector,
      });
      throwIfAborted(signal);
      switch (outcome.type) {
        case "pass":
          return { found, book: outcome.book, skip: [...skip] };
        case "error":
          return {
            found,
            book: outcome.passed,
            skip: [...skip],
            failed: { level: outcome.levelId, error: outcome.error },
          };
        case "redirect":
          return outcome.redirect;
        case "notFound": {
          passed = outcome.passed;
          skip.add(outcome.levelId);
          found = table.match(location.pathname, skip) ?? emptyBranch;
          const refusal = refuse?.(found);
          if (refusal !== undefined) {
            return refusal;
          }
        }
      }
    }
  };

  // An action's run ended before its turn: what is kept from before it is dropped, and the page on screen, which a
  // navigation or a reload may have loaded while it ran, loads again. A navigation still entering binds after this.
  const dropAfterAction = (): void => {
    loads.invalidate(null, held());
    const navigation = attached;
    // An entry the router left to the browser, or never showed, is not reloaded into a page.
    if (navigation && shown && !entering && entryOf(navigation)?.key === shown.location.key) {
      void (async () => {
        try {
          await send((info) => navigation.reload({ info }), { mode: "invalidate" });
        } catch {
          // A failure of this reload is the page's own, already published by its run.
        }
      })();
    }
  };

  const act = async (
    run: Run,
    location: RouterLocation,
    found: BranchMatch,
    formData: FormData,
    request?: Request,
  ): Promise<Action | Redirect> => {
    const index = actionIndex(found);
    const level = found.levels[index];
    const action = level && hooksOf(level).action;
    if (level === undefined || action === undefined) {
      return null;
    }
    const { signal } = run;
    if (inspector.has()) {
      inspector.emit({ type: "action-start", navigation: run.id, pattern: level.pattern, level: level.id });
    }
    throwIfAborted(signal);
    // In the browser a newer navigation must not cancel a save the server may already have; the run still ends.
    const actionSignal = request === undefined ? new AbortController().signal : signal;
    let outcome: SlotOutcome | Redirect;
    try {
      const context = Object.assign(contextOf(location, found, index, actionSignal), { formData, request });
      outcome = { ok: true, value: await action(context) };
    } catch (error) {
      outcome = error instanceof Redirect ? error : { ok: false, error };
    }
    if (signal.aborted && request === undefined) {
      // The action may have changed data, and the turn that would drop what was kept from before it never comes.
      dropAfterAction();
    }
    throwIfAborted(signal);
    if (inspector.has()) {
      inspector.emit({
        type: "action-end",
        navigation: run.id,
        pattern: level.pattern,
        level: level.id,
        outcome: outcome instanceof Redirect ? "redirect" : outcome.ok ? "value" : "error",
      });
    }
    return outcome instanceof Redirect ? outcome : { level: level.id, outcome };
  };

  const currentParams = (pattern: string, snapshot: RouterState<AnyRouter>): Record<string, unknown> => {
    const params: Record<string, unknown> = {};
    const found = branches.get(snapshot.matches);
    const target = table.levelsOf(pattern).at(-1);
    if (!found || !target) {
      return params;
    }
    // Only a shared ancestor can supply the current params. Siblings can have the same param names.
    const shared = found.levels.findLast((level) => level.id <= target.id && target.id < (table.ends[level.id] ?? 0));
    if (shared) {
      for (const key of paramNames(table.segmentsOf.get(shared.path) ?? [])) {
        if (Object.hasOwn(found.params, key)) {
          params[key] = found.params[key];
        }
      }
    }
    return params;
  };

  // In hash mode, a URL of the document whose fragment is a path, such as a link's `href` of
  // `/index.html#/notes?tab=a`, holds the app URL `/notes?tab=a`; the navigation's codec reads it.
  const appUrlOf = (url: URL): URL => {
    const navigation = activeNavigation();
    return url.hash.startsWith("#/") && navigation && URLS in navigation ? (codec().fromHref(url.href) ?? url) : url;
  };

  // The href of a URL the app holds, such as where to return after signing in, which the app does not build from a
  // pattern. Another origin is refused, so a crafted `returnTo` cannot send the user to another site.
  const sameOrigin = (url: URL): string => {
    const to = appUrlOf(url);
    if (!isSameOrigin(to, baseUrl())) {
      throw invalidTargetError(`Cannot navigate to another origin: ${to.origin === "null" ? to.protocol : to.origin}.`);
    }
    return to.href;
  };

  const currentQuery = (snapshot: RouterState<AnyRouter>): URLSearchParams => {
    // The current request can have a query even before guards finish or outside the app's base path.
    const request = snapshot === state ? server?.url : undefined;
    return snapshot.location?.searchParams ?? request?.searchParams ?? new URLSearchParams();
  };

  const appHref = (to: string, target: TargetInput = {}, snapshot?: RouterState<AnyRouter>): string => {
    const segments = table.segmentsOf.get(to) ?? parseTarget(to);
    const params =
      typeof target.params === "function" ? target.params(currentParams(to, snapshot ?? readState())) : target.params;
    const pathname = buildPathname(to, segments, params ?? {});
    // The route the URL opens, which decides its defaults: an optional param left out, such as in
    // `/list/:id?`, can open another route, such as `/list`. Without search values, no route is needed.
    const levels = target.search === undefined ? [] : (table.match(pathname)?.levels ?? []);
    const values =
      typeof target.search === "function"
        ? target.search(parseSearch(levels, currentQuery(snapshot ?? readState())))
        : target.search;
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(values ?? {})) {
      appendSearch(search, key, value, to);
    }
    const kept = omitDefaults(search, levels);
    const query = kept.size > 0 ? `?${kept}` : "";
    const hash =
      target.hash === undefined || target.hash === "" || target.hash === "#" ? "" : `#${target.hash.replace(/^#/, "")}`;
    return `${basePath}${basePath !== "" && pathname === "/" ? "" : pathname}${query}${hash}`;
  };

  const href = (to: string, target?: TargetInput, snapshot?: RouterState<AnyRouter>): string => {
    const path = appHref(to, target, snapshot);
    const navigation = activeNavigation();
    if (navigation && URLS in navigation) {
      const app = new URL(path, currentUrl() ?? LOCAL_ORIGIN);
      const encoded = codec().toHref(app);
      return encoded === app.href ? path : encoded;
    }
    return path;
  };

  // A path starting with `//` would name a host; `/.` keeps it a path, which resolves to the same one.
  const localHref = (url: URL): string =>
    `${url.pathname.startsWith("//") ? "/." : ""}${url.pathname}${url.search}${url.hash}`;

  // An external URL is followed whatever its origin, since the app stated that it trusts it, but never one whose
  // scheme runs script or builds a document in the page's origin; another scheme, such as a native app's, is kept.
  const external = (url: URL): string => {
    if (SCRIPT_SCHEMES.has(url.protocol)) {
      throw invalidTargetError(`Cannot redirect to a ${url.protocol} URL.`);
    }
    return url.href;
  };

  const targetOf = (redirect: Redirect): string =>
    redirect.to instanceof URL
      ? redirect.external
        ? external(redirect.to)
        : sameOrigin(redirect.to)
      : appHref(redirect.to, redirect.options);

  // The keys of the history's entries, read in full only after a push that may have removed some, since reading
  // them copies the whole history: an entry leaves only when a push drops the entries ahead of it, or the oldest
  // ones once the history is full. Every other key the history gains is the current entry's when it is added.
  let liveKeys: Set<string> | null = null;
  // The index a push left, to tell whether the history dropped its oldest entries.
  let pushedFrom: number | null = null;

  const liveKeysOf = (navigation: RouterNavigation): ReadonlySet<string> => {
    liveKeys ??= new Set(navigation.entries().map((entry) => entry.key));
    const current = entryOf(navigation)?.key;
    if (current) {
      liveKeys.add(current);
    }
    return liveKeys;
  };

  const store = (
    page: Page | null,
    behind: Page | null,
    location: RouterLocation | null,
    mode: LoadMode,
    run?: Run,
  ): void => {
    const navigation = attached;
    const next = page?.matches ?? [];
    const behindMatches = behind?.matches ?? [];
    loads.turn({
      previous: state.matches,
      next,
      background: behindMatches,
      from: state.location?.key || null,
      to: location?.key || null,
      mode,
      navigation: run?.id ?? 0,
      live: navigation ? () => liveKeysOf(navigation) : null,
    });
    // Aborting a dropped load can synchronously start a newer navigation.
    run?.signal.throwIfAborted();
    shown = page;
    background = behind;
    if (streaming.size) {
      const live = new Set([...next, ...behindMatches].map(loads.slotOf));
      for (const [level, slot] of streaming) {
        if (!live.has(slot)) {
          streaming.delete(level);
        }
      }
      if (!streaming.size) {
        stopStream();
      }
    }
    shownId = entryOf(activeNavigation())?.id ?? null;
    // The blockers were not asked about a navigation that stays on the page, so what they hold stays held.
    const stays = !!location && !!state.location && pageOf(location.url) === pageOf(state.location.url);
    state = {
      location,
      matches: next,
      pending: null,
      blocked: stays ? state.blocked : null,
      background: behind ? { location: behind.location, matches: behind.matches } : null,
    };
    changed();
  };

  const restoreBackground = async (
    run: Run,
    value: EntryState,
    mode: LoadMode,
    force: GuardReason | null,
    focused: Element | null = null,
    forced?: ReadonlySet<number>,
  ): Promise<Page | null> => {
    const { href, key } = value["~router"].background;
    const previous = [shown, background].find((page) => page?.location.key === key && page.location.url.href === href);
    try {
      const url = new URL(href);
      if (!isSameOrigin(url, run.url)) {
        return null;
      }
      const location =
        previous?.location ??
        toLocation(
          url,
          attached
            ?.entries()
            .find((entry) => entry.key === key)
            ?.getState(),
          key,
        );
      const found = location && table.match(location.pathname);
      if (!location || !found) {
        return null;
      }
      const isForced = !!forced && found.levels.some((level) => forced.has(level.id));
      const selected =
        previous && force === null && !isForced
          ? previous
          : hasGuard(found.levels)
            ? await select(location, found, previous?.book ?? null, previous ? force : (force ?? "first"), run, forced)
            : selection(found);
      throwIfAborted(run.signal);
      if (
        selected instanceof Redirect ||
        selected.failed !== undefined ||
        selected.found.levels.length === 0 ||
        (selected.skip.length > 0 && selected !== previous)
      ) {
        return null;
      }
      const page = pageFor(location, selected, previous);
      loads.bind(requestFor(page, mode, run.id), key);
      return { ...page, opener: previous === shown ? focused : (previous?.opener ?? null) };
    } catch {
      // A background that is no longer allowed cannot redirect or fail the foreground.
      return null;
    }
  };

  const cancel = (run: Run, reason: "superseded" | "stopped" | "error", error?: unknown): void => {
    if (entering !== run) {
      return;
    }
    entering = null;
    run.abort();
    if (inspector.has()) {
      inspector.emit({ type: "navigation-cancel", navigation: run.id, url: run.url.href, reason, error });
    }
    if (state.pending !== null && entering === null) {
      publish({ pending: null });
    }
  };

  const send = async (
    dispatch: (info: object) => NavigationResult,
    command: Command = { mode: "navigate" },
    info: object = {},
  ): Promise<boolean> => {
    commands.set(info, command);
    try {
      const success = await settle(dispatch(info));
      if (command.redirected) {
        await command.redirected;
      }
      return success;
    } finally {
      commands.delete(info);
    }
  };

  // `isAsked` sends the redirect through the blockers, which a redirect otherwise skips: the user chose to leave.
  const follow = (
    run: Run,
    redirect: Redirect,
    next: { readonly command: Command | undefined; readonly mode: LoadMode; readonly isAsked?: boolean },
  ): void => {
    const { command, mode } = next;
    const navigation = attached;
    if (!navigation) {
      return;
    }
    const redirects = (command?.redirects ?? 0) + 1;
    if (redirects > 20) {
      throw new RouterError("router.redirect_loop", "More than 20 redirects in one navigation.");
    }
    const target = targetOf(redirect);
    if (inspector.has()) {
      inspector.emit({ type: "navigation-redirect", from: run.url.href, to: target, navigation: run.id });
    }
    throwIfAborted(run.signal);
    // Hand pending directly to the redirect's handler, even when the platform aborts the old event first.
    entering = null;
    const pass = next.isAsked === true ? {} : blocking.pass();
    const redirecting: Command = { redirects, mode };
    const redirected = (async () => {
      let success = false;
      try {
        success = await send((info) => navigation.navigate(target, { history: "replace", info }), redirecting, pass);
        return success;
      } finally {
        blocking.release(pass, success);
      }
    })();
    if (command && redirecting.intercepted) {
      command.redirected = redirected;
    } else {
      // A document load never settles here. Release the original caller and stop showing pending.
      void observe(redirected);
    }
    if (!redirecting.intercepted && !entering && state.pending) {
      publish({ pending: null });
    }
  };

  const enter = async (
    location: RouterLocation,
    found: BranchMatch,
    type: NavigationType | "start",
    kind?: NavigationKind,
    event?: NavigateEvent,
    command?: Command,
  ): Promise<void> => {
    const { url } = location;
    const initial = type === "start";
    const focused = event && hasDocument() ? document.activeElement : null;
    const opener = type === "traverse" && background?.location.key === location.key ? background.opener : null;
    const body = event?.formData ?? command?.formData ?? null;
    const same = !!state.location && pageOf(state.location.url) === pageOf(url);
    let mode = command?.mode ?? "navigate";
    if (mode === "navigate" && !initial && type !== "traverse" && same) {
      mode = "refresh";
    }
    // A filtered `invalidate()` asks only the guards of the levels it selected.
    const forced = mode === "invalidate" ? command?.guards : undefined;
    const force: GuardReason | null = body
      ? "submit"
      : initial || type === "traverse"
        ? type
        : mode === "invalidate"
          ? forced
            ? null
            : mode
          : type === "reload"
            ? type
            : mode !== "navigate"
              ? "refresh"
              : null;

    const run = newRun(url);
    const { signal } = run;
    const previous = entering;
    entering = run;
    if (previous) {
      previous.abort();
      if (inspector.has()) {
        inspector.emit({
          type: "navigation-cancel",
          navigation: previous.id,
          url: previous.url.href,
          reason: "superseded",
        });
      }
    }
    const aborted = (): void => cancel(run, "superseded");
    event?.signal.addEventListener("abort", aborted, { once: true });
    // Set once an action has run, until the turn drops the results kept from before it.
    let owesDrop = false;
    try {
      if (inspector.has()) {
        inspector.emit({
          type: "navigation-start",
          url: url.href,
          navigationType: initial ? "load" : type,
          formData: body !== null,
          navigation: run.id,
        });
      }
      if (signal.aborted || event?.signal.aborted) {
        aborted();
        return;
      }
      const guarded = hasGuard(found.levels);
      if (!initial || guarded) {
        pendingKind = kind;
        publish({ pending: { location, formData: body }, blocked: same ? state.blocked : null });
        throwIfAborted(signal);
      }
      const selected = guarded
        ? await select(location, found, shown?.book ?? null, force, run, forced)
        : selection(found);
      throwIfAborted(signal);
      if (selected instanceof Redirect) {
        // A navigation to the page on screen skipped the blockers, but its guard's redirect leaves that page.
        const isAsked = same && !initial && command?.redirects === undefined;
        follow(run, selected, { command, mode: mode === "action" ? mode : "navigate", isAsked });
        return;
      }
      let action: Action = null;
      // A guard that failed let nothing through, so no action of the page runs.
      if (body && !selected.failed) {
        const result = await act(run, location, selected.found, body);
        if (!result) {
          throwIfAborted(signal);
          throw new RouterError("router.method_not_allowed", "No action handles this submission.");
        }
        mode = "action";
        owesDrop = true;
        throwIfAborted(signal);
        if (result instanceof Redirect) {
          // A redirect leaves before the action turn can discard the results from before the mutation.
          loads.invalidate(null, held());
          owesDrop = false;
          throwIfAborted(signal);
          follow(run, result, { command, mode });
          return;
        }
        action = result;
      }
      const wrapper = envelope(entryOf(attached)?.getState());
      const behind = wrapper ? await restoreBackground(run, wrapper, mode, force, focused, forced) : null;
      throwIfAborted(signal);
      runPreloads(location, allowedOf(selected), signal);
      throwIfAborted(signal);
      const page = pageFor(location, selected, shown, action);
      loads.bind(requestFor(page, mode, run.id), type === "traverse" ? location.key : null);
      owesDrop = false;
      throwIfAborted(signal);
      hydrated = false;
      store(page, behind, location, mode, run);
      loads.start(page.matches);
      if (behind) {
        loads.start(behind.matches);
      }
      throwIfAborted(signal);
      entering = null;
      if (inspector.has()) {
        inspector.emit({ type: "navigation-commit", url: url.href, navigation: run.id, kind });
      }
      await notify(kind);
      // Both the browser and the History fallback honor focus moved by the handler. If focus() has no effect
      // (for example, a disabled button), their normal focus reset still runs.
      if (opener?.isConnected && shown === page && !event?.signal.aborted) {
        (opener as HTMLElement).focus?.({ preventScroll: true });
      }
    } catch (error) {
      if (owesDrop) {
        // The action ran, but this run ended before its turn dropped what was kept from before it.
        dropAfterAction();
      }
      if (!signal.aborted) {
        cancel(run, "error", error);
        throw error;
      }
    } finally {
      event?.signal.removeEventListener("abort", aborted);
    }
  };

  const isNewEntry = (type: NavigationType): boolean => type === "push" || type === "replace";

  // A URL only a `notFound: true` route matches, such as `/oauth/authorize` under a `/*` catch-all, may be one the
  // server answers, so a navigation to it is left to the browser, as one no route matches is. The first page, a
  // traversal, and a reload still render it, and so does a URL a guard sends there with `notFound()`. In hash mode,
  // the document is the only page the server has, so the app renders it.
  const isServerUrl = (found: BranchMatch): boolean => {
    const leaf = found.levels.at(-1);
    return !!leaf && !!hooksOf(leaf).notFound && !isHashMode();
  };

  const isHashMode = (): boolean => {
    const navigation = activeNavigation();
    return !!navigation && URLS in navigation && codec().toHref(new URL(LOCAL_ORIGIN)).startsWith("#");
  };

  const onNavigate = (event: NavigateEvent): void => {
    const navigation = attached;
    if (!navigation || event.downloadRequest !== null) {
      return;
    }
    for (const stop of leaving) {
      stop();
    }
    leaving.clear();
    leftToBrowser = false;
    if (event.navigationType === "push") {
      pushedFrom = entryOf(navigation)?.index ?? null;
      if (navigation.canGoForward) {
        liveKeys = null;
      }
    }
    const { navigationType: type, destination, info } = event;
    const command = commands.get(info);
    commands.delete(info);
    const body = event.formData ?? command?.formData ?? null;
    // A replay still owes its POST. A redirect must keep its counter and any action revalidation.
    if (event.hashChange && !body && !command?.redirects) {
      return;
    }
    const url = new URL(destination.url);
    const current = currentUrl();
    const location = toLocation(url, destination.getState(), destination.key);
    const matched =
      location && event.canIntercept && !!current && isSameOrigin(url, current) && (type !== "reload" || !!command)
        ? table.match(location.pathname)
        : null;
    const found = matched && !(isNewEntry(type) && isServerUrl(matched)) ? matched : null;
    const intercepted = !!found && (!body || actionIndex(found) !== -1);
    const replay = (pass: object): Promise<boolean> => {
      const go = (nextInfo: object) =>
        type === "traverse"
          ? navigation.traverseTo(destination.key, { info: nextInfo })
          : type === "reload"
            ? navigation.reload({ info: nextInfo })
            : navigation.navigate(url.href, { history: type, state: destination.getState(), info: nextInfo });
      return type === "reload" && !command
        ? settle(go(pass))
        : send(
            go,
            {
              mode: command?.mode ?? "navigate",
              formData: body,
              ...(command?.guards ? { guards: command.guards } : {}),
            },
            pass,
          );
    };
    // The current entry already holds a navigation still loading, while the page before it is on screen.
    const screen = state.location?.url ?? current;
    const isOnScreen = !!screen && pageOf(url) === pageOf(screen);
    if (blocking.check(event, { url, isIntercepted: intercepted, isOnScreen, replay })) {
      if (inspector.has()) {
        inspector.emit({ type: "navigation-cancel", reason: "blocked", url: url.href, navigation: ++nextId });
      }
      return;
    }
    if (!intercepted || !location || !found) {
      leftToBrowser = true;
      return;
    }
    if (command) {
      command.intercepted = true;
    }
    interceptedUrl = url.href;
    const kind = kindOf(type, entryOf(navigation)?.index ?? 0, destination.index);
    const reset =
      type === "traverse" ||
      !current ||
      url.hash !== current.hash ||
      appPath(url.pathname) !== appPath(current.pathname)
        ? "after-transition"
        : "manual";
    const handle = async (): Promise<void> => {
      if (attached === navigation && !event.signal.aborted) {
        const key = entryOf(navigation)?.key ?? location.key;
        await enter(key === location.key ? location : { ...location, key }, found, type, kind, event, command);
      }
    };
    event.intercept({
      scroll: reset,
      focusReset: reset,
      // The handler's own promise, which the browser settles the navigation on, not `enter`'s, which settles first.
      handler: () => track(handle()),
    });
  };

  const onEntryChange = (event: NavigationCurrentEntryChangeEvent): void => {
    const entry = entryOf(attached);
    if (event.navigationType === "push" && (pushedFrom === null || entry?.index !== pushedFrom + 1)) {
      liveKeys = null;
    }
    pushedFrom = null;
    if (entry?.key) {
      liveKeys?.add(entry.key);
    }
    if (!entry?.url) {
      return;
    }
    if (entry.url === interceptedUrl) {
      interceptedUrl = null;
      return;
    }
    const location = toLocation(new URL(entry.url), entry.getState(), entry.key);
    const kind =
      event.navigationType === null ? undefined : kindOf(event.navigationType, event.from.index, entry.index);
    // A fragment-only move preserves the exact branch the guards selected, even a catch-all.
    if (shown && location && pageOf(location.url) === pageOf(shown.location.url)) {
      shownId = entry.id;
      shown = { ...shown, location };
      state = { ...state, location };
      void observe(notify(kind));
    } else if (location) {
      void observe(track(enter(location, table.match(location.pathname) ?? emptyBranch, "start", kind)));
    }
  };

  const receive = (entry: LoadEntry): void => {
    const slot = streaming.get(entry.route);
    if (!slot) {
      return;
    }
    streaming.delete(entry.route);
    const outcome = decodeOutcome(entry.result, serialize);
    loads.settle(slot, outcome, decodeSlotReads(entry));
    // A late skip can replace a dependent that already settled. Wake readers of its getter.
    if (!outcome && held().some((match) => loads.slotOf(match) === slot)) {
      publish();
    }
    if (!streaming.size) {
      stopStream();
    }
  };

  const seed = (queue: HydrationQueue, entry: StateEntry, location: RouterLocation): boolean => {
    let serverUrl: URL;
    try {
      serverUrl = new URL(entry.href);
    } catch {
      return false;
    }
    // Not the origin: behind a proxy the server sees its own address, such as `http://app:3000`.
    const { url } = location;
    if (entry.v !== 1 || serverUrl.pathname + serverUrl.search !== url.pathname + url.search) {
      return false;
    }
    const found = table.match(location.pathname, new Set(entry.skip)) ?? emptyBranch;
    if (
      !isEqual(
        found.levels.map((level) => level.id),
        entry.routes,
      )
    ) {
      return false;
    }
    const records = entry.guards.flatMap(({ route, reads }) => {
      const index = found.levels.findIndex((level) => level.id === route);
      return index < 0 ? [] : [{ level: route, inputs: inputsOf(location, found, index), reads: decodeReads(reads) }];
    });
    const result = entry.action && decodeOutcome(entry.action.result, serialize);
    const action = result && entry.action ? { level: entry.action.route, outcome: result } : null;
    const page = pageFor(location, { found, book: { records }, skip: entry.skip }, null, action);
    // Read dependencies from records that arrived with the shell before deciding which children to restart.
    let buffered: Map<number, LoadEntry> | null = new Map();
    detachQueue = queue.listen(entry.stream, (record) => {
      if (!buffered) {
        receive(record);
      } else if (!buffered.has(record.route)) {
        buffered.set(record.route, record);
      }
    });
    const seeds: SeededSlot[] = [];
    for (const slot of entry.slots) {
      if (slot.kind === "promise") {
        const record = buffered.get(slot.route);
        seeds.push({ level: slot.route, outcome: null, reads: record ? decodeSlotReads(record) : null });
      } else {
        const outcome = decodeOutcome(slot.result, serialize);
        if (outcome) {
          seeds.push({ level: slot.route, outcome, reads: decodeSlotReads(slot) });
        }
      }
    }
    const slots = loads.seed(requestFor(page, "navigate", 0), seeds);
    store(page, null, location, "navigate");
    hydrated = true;
    for (const slot of slots) {
      if (slot?.isPromise() && !slot.outcome()) {
        streaming.set(slot.level, slot);
      }
    }
    const early = buffered;
    buffered = null;
    for (const record of early.values()) {
      receive(record);
    }
    if (!streaming.size) {
      stopStream();
    }
    loads.start(page.matches);
    return true;
  };

  // Before start, guarded matches stay hidden. A server render is already authorized; adopt it
  // on the first browser read, before any framework asks a match for its data.
  const readEntry = (starting: boolean): void => {
    const entry = entryOf();
    const url = currentUrl();
    if (!url) {
      return;
    }
    const notifyIfStarting = (): void => {
      if (starting) {
        void observe(notify());
      }
    };
    const raw = entry?.getState();
    const location = toLocation(url, raw, entry?.key ?? "");
    if (!location) {
      if (state.location) {
        store(null, null, null, "navigate");
        notifyIfStarting();
      }
      return;
    }
    if (!triedHydration && hasDocument()) {
      triedHydration = true;
      const queue = drainQueue();
      const payload = queue?.take();
      if (queue && payload) {
        if (seed(queue, payload, location)) {
          notifyIfStarting();
          return;
        }
        queue.discard(payload.stream);
      }
    }
    const sameUrl = state.location?.url.href === url.href;
    const sameEntry = sameUrl && state.location?.key === location.key && shownId === (entry?.id ?? null);
    if (hydrated && sameUrl && shown && state.location?.key === "" && entry) {
      shown = { ...shown, location };
      store(shown, background, location, "navigate");
      notifyIfStarting();
      return;
    }
    if (sameEntry && (!starting || hydrated)) {
      return;
    }
    hydrated = false;
    const found = table.match(location.pathname) ?? emptyBranch;
    const guarded = hasGuard(found.levels);
    if (starting) {
      if (sameEntry && shown && !guarded && !envelope(raw)) {
        runPreloads(location, found);
        loads.start(shown.matches);
        return;
      }
      if (!state.location && guarded) {
        state = { ...state, location };
      }
      void observe(track(enter(location, found, "start")));
      return;
    }
    const page = guarded ? null : pageFor(location, selection(found), shown);
    if (page) {
      loads.bind(requestFor(page, "navigate", 0), location.key || null);
    }
    store(page, null, location, "navigate");
  };
  const readState = (): RouterState<AnyRouter> => {
    if (!starts && !server) {
      readEntry(false);
    }
    return state;
  };

  // The server saw the URL but could not see the background stored in the browser's history entry.
  const restoreUnderHydration = async (page: Page, wrapper: EntryState): Promise<void> => {
    const run = newRun(page.location.url);
    entering = run;
    const behind = await restoreBackground(run, wrapper, "navigate", "start");
    if (entering !== run) {
      return;
    }
    entering = null;
    if (behind && shown === page) {
      store(page, behind, page.location, "navigate", run);
      loads.start(behind.matches);
      await notify();
    }
  };

  const attach = (navigation: RouterNavigation, token: number): void => {
    if (generation !== token || !starts || attached) {
      return;
    }
    attached = navigation;
    // The history may have changed while no listener watched it.
    liveKeys = null;
    navigation.addEventListener("navigate", onNavigate);
    navigation.addEventListener("currententrychange", onEntryChange);
    blocking.sync(true);
    readEntry(true);
    if (hydrated && shown && !background && !entering && attached === navigation) {
      const wrapper = envelope(entryOf(navigation)?.getState());
      if (wrapper) {
        void observe(restoreUnderHydration(shown, wrapper));
      }
    }
  };

  const operate = async (operation: (navigation: RouterNavigation) => Promise<boolean>): Promise<boolean> => {
    const resolved = resolveNavigation();
    if (!resolved) {
      throw noNavigation("This router has no navigation.");
    }
    const navigation = resolved instanceof Promise ? await resolved : resolved;
    if (starts) {
      attach(navigation, generation);
    }
    return operation(navigation);
  };
  // A navigation left to the browser settles only if the document stays, after a download or a 204 response, and
  // then only when a newer navigation aborts it. Firefox 155 never settles it, so settle it then here.
  const untilLeft = async (start: () => Promise<boolean>): Promise<boolean> => {
    leftToBrowser = false;
    const task = start();
    if (!leftToBrowser) {
      return task;
    }
    let stop = (): void => {};
    const superseded = new Promise<boolean>((resolve) => {
      stop = () => resolve(false);
    });
    leaving.add(stop);
    try {
      return await Promise.race([task, superseded]);
    } finally {
      leaving.delete(stop);
    }
  };
  const reload = (navigation: RouterNavigation, mode: LoadMode) =>
    send((info) => navigation.reload({ info }), { mode });
  const untilSettled = async (): Promise<void> => {
    while (handling.size > 0) {
      // oxlint-disable-next-line no-await-in-loop -- A navigation that started meanwhile, such as a redirect, too.
      await Promise.allSettled(handling);
    }
  };
  // A reload would abort the navigation under way, and with it the form a submission is sending, so it waits. With
  // nothing under way it starts at once, so a navigation right after it supersedes it.
  const afterEntering = async (navigation: RouterNavigation, reloading: () => Promise<boolean>): Promise<boolean> => {
    if (entering) {
      await untilSettled();
      // Stopped meanwhile, nothing would intercept the reload, so the browser would load the document again.
      if (attached !== navigation) {
        return false;
      }
    }
    return reloading();
  };

  const serverHost: ServerHost = {
    inspector,
    running: () => starts !== 0,
    newRun,
    begin(run) {
      server?.abort();
      stopStream();
      hydrated = false;
      loads.clear();
      loads = cache();
      server = run;
      shown = null;
      background = null;
      render = null;
      state = emptyState();
      return loads;
    },
    location: (url) => toLocation(url),
    match: (location) => (location && table.match(location.pathname)) ?? emptyBranch,
    async select(location, run, admits) {
      const found = location && table.match(location.pathname);
      if (!location || !found || !hasGuard(found.levels)) {
        return selection(found ?? emptyBranch);
      }
      const refuse = admits && ((next: BranchMatch) => (admits(next) ? undefined : null));
      const selected = await select(location, found, null, "first", run, undefined, refuse);
      // `router.load` rejects with a guard's error rather than rendering it.
      if (selected !== null && !(selected instanceof Redirect) && selected.failed) {
        throw selected.failed.error;
      }
      return selected;
    },
    act,
    show(location, selected, action, owner, run) {
      const page = location ? pageFor(location, selected, null, action) : null;
      const slots = page ? owner.bind(requestFor(page, "navigate", run.id), null) : [];
      throwIfAborted(run.signal);
      store(page, null, location, "navigate", run);
      owner.start(state.matches);
      throwIfAborted(run.signal);
      return slots;
    },
    state: () => state,
    rendered(snapshot) {
      render = snapshot;
    },
    target: targetOf,
    local: localHref,
  };

  const router: Router<Routes> = {
    routes: options.routes,
    basePath,

    start() {
      const resolved = resolveNavigation();
      if (!resolved) {
        return () => {};
      }
      if (++starts === 1) {
        if (server) {
          server.abort();
          server = null;
          render = null;
          shown = null;
          state = emptyState();
        }
        const token = ++generation;
        if (resolved instanceof Promise) {
          void (async () => {
            try {
              attach(await resolved, token);
            } catch (error) {
              if (token === generation) {
                report(error);
              }
            }
          })();
        } else {
          attach(resolved, token);
        }
      }
      let stopped = false;
      return () => {
        if (stopped) {
          return;
        }
        stopped = true;
        if (--starts === 0) {
          const token = ++generation;
          attached?.removeEventListener("navigate", onNavigate);
          attached?.removeEventListener("currententrychange", onEntryChange);
          attached = null;
          interceptedUrl = null;
          blocking.sync(false);
          if (entering) {
            cancel(entering, "stopped");
          }
          const clear = (): void => {
            if (token !== generation || server) {
              return;
            }
            hydrated = false;
            stopStream();
            loads.clear();
            shown = null;
            background = null;
            shownId = null;
          };
          // Strict Mode restarts effects synchronously. Keep the one-shot adoption across that restart.
          if (hydrated) {
            queueMicrotask(clear);
          } else {
            clear();
          }
        }
      };
    },

    getState: readState,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    navigate(to: string | URL, target?: TargetInput) {
      return operate((navigation) => {
        const url = to instanceof URL ? sameOrigin(to) : appHref(to, target);
        const keep = target?.background === true ? (background?.location ?? readState().location) : target?.background;
        const value = keep
          ? { "~router": { background: { href: keep.url.href, key: keep.key } }, state: target?.state }
          : target?.state;
        const navOptions = { history: target?.replace === true ? "replace" : "auto", state: value } as const;
        // A plain GET only needs redirect-chain bookkeeping if a guard could redirect it.
        return untilLeft(() =>
          !hasGuards
            ? settle(navigation.navigate(url, navOptions))
            : send((info) => navigation.navigate(url, { ...navOptions, info })),
        );
      });
    },

    reload() {
      return operate((navigation) => afterEntering(navigation, () => reload(navigation, "refresh")));
    },

    invalidate(filter?: string | ((match: RouteMatch) => boolean)) {
      return operate(async (navigation) => {
        if (filter === undefined) {
          loads.invalidate(null, held());
          return afterEntering(navigation, () => reload(navigation, "invalidate"));
        }
        const isSelected = typeof filter === "string" ? (match: RouteMatch) => match.pattern === filter : filter;
        // The filter is asked once per match on screen, for both its guard and its result.
        const onScreen = new Map<RouteMatch, boolean>();
        const guards = new Set<number>();
        for (const page of [shown, background]) {
          for (const [index, match] of (page?.matches ?? []).entries()) {
            const level = page?.found.levels[index];
            const is = isSelected(match);
            onScreen.set(match, is);
            if (is && level && hooksOf(level).guard !== undefined) {
              guards.add(level.id);
            }
          }
        }
        const isStale = loads.invalidate((match) => onScreen.get(match) ?? isSelected(match), held());
        // Nothing on screen changes: the forgotten results were only kept for later, and a navigation under way
        // binds its results after this, so it does not take a forgotten one.
        if (!isStale && guards.size === 0) {
          return true;
        }
        return afterEntering(navigation, () =>
          send((info) => navigation.reload({ info }), { mode: "invalidate", guards }),
        );
      });
    },

    href: href as Router<Routes>["href"],

    preload(to: string | URL, target?: TargetInput) {
      const base = baseUrl();
      const url = to instanceof URL ? appUrlOf(to) : new URL(appHref(to, target), base);
      const location = isSameOrigin(url, base) ? toLocation(url) : null;
      const found = location && table.match(location.pathname);
      // A link to a URL the router leaves to the browser leads to no page of the app.
      if (location && found && !isServerUrl(found)) {
        runPreloads(location, found);
        const allowed = { ...found, levels: found.levels.slice(0, unguardedDepth(location, found)) };
        loads.preload(requestFor(pageFor(location, selection(allowed), shown), "navigate", 0), held());
      }
    },

    match(path) {
      // A path that names a host names no page of the app, even the app's own host, which the router may not know.
      if (!path.startsWith("/") || !isAppLocal(path)) {
        return [];
      }
      const url = new URL(path, server?.url ?? LOCAL_ORIGIN);
      const found = table.match(url.pathname);
      if (!found) {
        return [];
      }
      const location = makeLocation(url, url.pathname, undefined, "");
      const isolated = createLoadCache(table, contextOf, createInspector());
      const matches = toMatches(found, isolated, location);
      isolated.bind({ location, found, matches, mode: "navigate", navigation: 0 }, null);
      return matches;
    },

    block: blocking.block,

    async load(path: string | URL, options?: { request?: Request }) {
      const { serverLoad } = await import("./server-load");
      return serverLoad(serverHost, path, options?.request);
    },

    inspect(listener: Parameters<Inspector["add"]>[0]) {
      const remove = inspector.add(listener);
      try {
        listener(snapshot());
      } catch (error) {
        report(error);
      }
      return remove;
    },
  } as Router<Routes>;

  setInternals(router, {
    table,
    serialize,
    inspector,
    codec,
    render: () => render,
    snapshot,
    hrefAt: (state, to, target) => href(to, target as TargetInput | undefined, state),
    pendingKind: () => (state.pending ? pendingKind : undefined),
    guardError: (match) => guardErrors.get(match) ?? null,
  });
  return router;
}

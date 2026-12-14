import { createBlocking } from "./blocking";
import { isEqual } from "./equal";
import { RouterError } from "./errors";
import { runGuards } from "./guards";
import {
  decodeOutcome,
  drainQueue,
  jsonSerializer,
  type HydrationQueue,
  type LoadEntry,
  type StateEntry,
} from "./hydration";
import { createInspector, report, type GuardReason, type Inspector } from "./inspect";
import {
  codecOf,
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
  type SeededSlot,
  type SlotOutcome,
  type SlotView,
} from "./internal";
import { createLoadCache } from "./loads";
import { compileRoutes } from "./match";
import { buildPathname, parsePattern } from "./pattern";
import { isNotFound, Redirect, type TargetInput } from "./route";
import { appendSearch, omitDefaults, parseSearch, readSearch } from "./search";
import { decodeReads, encodeReads } from "./tracking";
import type {
  AnyRoute,
  CreateRouterOptions,
  HookContext,
  LoadResult,
  NavigationKind,
  RegisteredContext,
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

interface Selection {
  readonly found: BranchMatch;
  readonly book: GuardBook;
  readonly skip: readonly number[];
}

interface Page extends Selection, RouteView {}

interface Run {
  readonly id: number;
  readonly controller: AbortController;
  readonly url: URL;
}

interface Command {
  readonly mode: LoadMode;
  readonly formData: FormData | null;
  readonly redirects: number;
  intercepted?: boolean;
  // The first navigation is aborted by its redirect. Forward failures down the chain to its caller.
  redirected?: Promise<boolean>;
}

interface EntryState {
  readonly "~router": { readonly background: { readonly href: string; readonly key: string } };
  readonly state: unknown;
}

type Action = RenderSnapshot["action"];
const emptyState = (): RouterState => ({ location: null, matches: [], pending: null, background: null, blocked: null });
const emptyBranch: BranchMatch = { levels: [], params: {} };
const selection = (found: BranchMatch): Selection => ({ found, book: { records: [] }, skip: [] });
const guarded = (found: BranchMatch): boolean => found.levels.some((level) => hooksOf(level).guard !== undefined);
const actionIndex = (found: BranchMatch): number =>
  found.levels.findLastIndex((level) => hooksOf(level).action !== undefined);
const envelope = (state: unknown): EntryState | null => {
  const value = state as EntryState | null;
  const background = value?.["~router"]?.background;
  return typeof background?.href === "string" && typeof background.key === "string" ? value : null;
};

const statusOf = (status: LoadResult["status"], results: readonly (SlotOutcome | null)[]): LoadResult["status"] => {
  for (const outcome of results) {
    if (outcome !== null && !outcome.ok) {
      if (!isNotFound(outcome.error)) {
        return 500;
      }
      if (status !== 500) {
        status = 404;
      }
    }
  }
  return status;
};

// A pathname as matching reads it: without a trailing slash, so `/users/` and `/users` are the same page.
const appPath = (pathname: string): string => (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname);

// The base URL `match()` parses an app-local path against; any origin works, since only the path is read.
const LOCAL_ORIGIN = "http://localhost";

const hooksOf = (level: Level): RouteHooks => level.route.options as RouteHooks;

// A URL without its fragment: a fragment change stays on the same page.
const pageOf = (url: URL): string => url.origin + url.pathname + url.search;

const normalizeBasePath = (basePath: string): string => {
  if (basePath === "" || basePath === "/") {
    return "";
  }
  // One trailing slash after a segment is allowed, as bundlers spell a base, such as Vite's
  // `import.meta.env.BASE_URL`; `//` and `/app//` keep theirs and fail as empty segments.
  const trimmed = /[^/]\/$/.test(basePath) ? basePath.slice(0, -1) : basePath;
  const segments = parsePattern(trimmed);
  if (segments.some((segment) => segment.kind !== "static")) {
    throw new RouterError("router.invalid_route", `basePath "${basePath}" may only hold static segments.`);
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
      throw new RouterError("router.invalid_target", error.message);
    }
    throw error;
  }
};

// The search values of each match, as computed or as the match it replaced last had them, readable without
// computing them, so the next state can share equal values even when a state in between never read them.
const knownSearch = new WeakMap<RouteMatch, object>();

// How a navigation moved through the history, from the index of the entry it left to the one it reached.
const kindOf = (type: NavigationType, from: number, to: number): NavigationKind | undefined =>
  type === "traverse"
    ? from < 0 || to < 0
      ? undefined
      : to < from
        ? "back"
        : "forward"
    : type === "replace"
      ? "replace"
      : type === "push"
        ? "push"
        : undefined;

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

let nextStream = 0;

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
  // A context `Register` declares is required, unless `undefined` is one of its values.
  options: CreateRouterOptions<Routes> &
    (undefined extends RegisteredContext ? unknown : { readonly context: RegisteredContext }),
): Router<Routes> {
  const basePath = normalizeBasePath(options.basePath ?? "");
  const table = compileRoutes(options.routes);
  const hasGuards = table.levels.some((level) => hooksOf(level).guard !== undefined);

  const serialize = options.serialize ?? jsonSerializer;
  const listeners = new Set<RouterListener>();
  const events = createInspector();
  let state = emptyState();
  let shown: Page | null = null;
  let background: Page | null = null;
  let shownId: string | null = null;
  let render: RenderSnapshot | null = null;
  let server: Run | null = null;
  let entering: Run | null = null;
  let nextId = 0;
  let starts = 0;
  let generation = 0;
  let attached: RouterNavigation | null = null;
  let shim: RouterNavigation | null = null;
  let pendingShim: Promise<RouterNavigation> | null = null;
  let interceptedUrl: string | null = null;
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

  const navigationOf = (): RouterNavigation | null =>
    options.navigation ?? shim ?? (typeof document === "undefined" ? null : (globalThis.navigation ?? null));
  const resolveNavigation = (): RouterNavigation | Promise<RouterNavigation> | null => {
    const navigation = navigationOf();
    if (navigation !== null || typeof document === "undefined" || typeof history === "undefined") {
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
    if (server !== null) {
      return server.url;
    }
    const href =
      navigationOf()?.currentEntry?.url ?? (typeof document === "undefined" ? null : globalThis.location?.href);
    return href ? new URL(href) : null;
  };
  const codec = () => codecOf(server === null ? navigationOf() : null, currentUrl()?.href ?? LOCAL_ORIGIN);

  const toLocation = (url: URL, state?: unknown, key = ""): RouterLocation | null => {
    let pathname = url.pathname;
    if (basePath !== "") {
      if (pathname === basePath) {
        pathname = "/";
      } else if (pathname.startsWith(`${basePath}/`)) {
        pathname = pathname.slice(basePath.length);
      } else {
        return null;
      }
    }
    return {
      url,
      pathname,
      searchParams: url.searchParams,
      hash: url.hash,
      state: (envelope(state) === null ? state : (state as EntryState).state) as RouterLocation["state"],
      key,
    };
  };

  const inputsOf = (location: RouterLocation, found: BranchMatch, index: number): HookInputs => ({
    params: found.params,
    location,
    search: () => parseSearch(found.levels.slice(0, index + 1), location.searchParams),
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
      return parseSearch(found.levels.slice(0, index + 1), location.searchParams);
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
    const time = typeof performance === "undefined" ? Date.now() : performance.now();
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
          page?.book.records.map(({ level, reads }) => ({
            level,
            pattern: table.levels[level]?.pattern ?? "",
            reads: encodeReads(reads),
          })) ?? [],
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
  ): readonly RouteMatch[] => {
    const { searchParams } = location;
    const before = previous[0]?.params;
    const params = before !== undefined && isEqual(before, found.params) ? before : found.params;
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
        searches.push(old !== undefined && isEqual(old, search) ? old : search);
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
          return owner.read(match);
        },
        get action() {
          if (action === null || level.id !== action.level) {
            return undefined;
          }
          if (!action.outcome.ok) {
            throw action.outcome.error;
          }
          return action.outcome.value;
        },
      } as RouteMatch;
      const known = priorSearch[index];
      if (known !== undefined) {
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
    found: page.found,
    mode,
    navigation,
  });

  const pageFor = (location: RouterLocation, selected: Selection, previous?: Page | null, action?: Action): Page => ({
    location,
    ...selected,
    matches: toMatches(selected.found, loads, location, previous?.matches, action),
  });

  const held = (): readonly RouteMatch[] =>
    background === null ? state.matches : [...state.matches, ...background.matches];

  // How the current state was reached. A listener that navigates makes a newer state before the later listeners
  // are called, so each reads the state and its kind as they are when it is called, never a mismatched pair.
  let stateKind: NavigationKind | undefined;

  // Calls every listener now; a throw becomes a rejection, so one failing listener does not skip the rest.
  const notify = (kind?: NavigationKind): Promise<unknown> => {
    stateKind = kind;
    return Promise.all([...listeners].map(async (listener) => listener(state, stateKind)));
  };

  const publish = (next: RouterState): void => {
    state = next;
    void observe(notify());
  };
  const blocking = createBlocking({
    blocked: () => state.blocked,
    setBlocked: (blocked) => publish({ ...state, blocked }),
  });

  const runPreloads = (location: RouterLocation, found: BranchMatch, signal: AbortSignal): void => {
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

  const select = async (
    location: RouterLocation,
    initial: BranchMatch,
    book: GuardBook | null,
    force: GuardReason | null,
    run: Run,
  ): Promise<Selection | Redirect> => {
    let found = initial;
    let passed: GuardBook | null = null;
    const skip = new Set<number>();
    const { signal } = run.controller;
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- Each fall-through excludes the level that just declined.
      const outcome = await runGuards({
        levels: found.levels,
        inputsOf: (index) => inputsOf(location, found, index),
        book,
        force,
        passed,
        context: options.context,
        signal,
        navigation: run.id,
        inspector,
      });
      signal.throwIfAborted();
      switch (outcome.type) {
        case "pass":
          return { found, book: outcome.book, skip: [...skip] };
        case "error":
          throw outcome.error;
        case "redirect":
          return outcome.redirect;
        case "notFound":
          passed = outcome.passed;
          skip.add(outcome.levelId);
          found = table.match(location.pathname, skip) ?? emptyBranch;
      }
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
    const { signal } = run.controller;
    if (inspector.has()) {
      inspector.emit({ type: "action-start", navigation: run.id, pattern: level.pattern, level: level.id });
    }
    signal.throwIfAborted();
    let outcome: SlotOutcome | Redirect;
    try {
      const context = Object.assign(contextOf(location, found, index, signal), { formData, request });
      outcome = { ok: true, value: await action(context) };
    } catch (error) {
      outcome = error instanceof Redirect ? error : { ok: false, error };
    }
    signal.throwIfAborted();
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

  // A compiled occurrence owns a contiguous range of level ids. Compute its end lazily only for
  // function params, which need to distinguish siblings with the same param names.
  let ends: number[] | undefined;
  const currentParams = (pattern: string, snapshot: RouterState): Record<string, unknown> => {
    const params: Record<string, unknown> = {};
    const found = branches.get(snapshot.matches);
    const target = table.levelsOf(pattern).at(-1);
    if (!found || !target) {
      return params;
    }
    if (ends === undefined) {
      const ranges: number[] = [];
      const visit = (routes: readonly AnyRoute[]): void => {
        for (const route of routes) {
          const id = ranges.push(0) - 1;
          if (route.options.children) {
            visit(route.options.children);
          }
          ranges[id] = ranges.length;
        }
      };
      visit(options.routes);
      ends = ranges;
    }
    const shared = found.levels.findLast((level) => level.id <= target.id && target.id < (ends?.[level.id] ?? 0));
    if (shared !== undefined) {
      for (const segment of table.segmentsOf.get(shared.path) ?? []) {
        const key = segment.kind === "param" ? segment.name : segment.kind === "splat" ? "*" : null;
        if (key !== null && Object.hasOwn(found.params, key)) {
          params[key] = found.params[key];
        }
      }
    }
    return params;
  };

  // The href of a URL the app holds, such as where to return after signing in, which the app does not build from a
  // pattern. Another origin is refused, so a crafted `returnTo` cannot send the user to another site.
  const sameOrigin = (to: URL): string => {
    const origin = new URL(currentUrl() ?? LOCAL_ORIGIN).origin;
    if (to.origin !== origin) {
      throw new RouterError("router.invalid_target", `Cannot navigate to another origin: ${to.origin}.`);
    }
    return to.href;
  };

  const currentQuery = (snapshot: RouterState): URLSearchParams => {
    // The current request can have a query even before guards finish or outside the app's base path.
    const request = snapshot === state ? server?.url : undefined;
    return snapshot.location?.searchParams ?? request?.searchParams ?? new URLSearchParams();
  };

  const appHref = (to: string, target: TargetInput = {}, snapshot?: RouterState): string => {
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

  const href = (to: string, target?: TargetInput, snapshot?: RouterState): string => {
    const path = appHref(to, target, snapshot);
    const navigation = server === null ? navigationOf() : null;
    if (navigation && URLS in navigation) {
      const app = new URL(path, currentUrl() ?? LOCAL_ORIGIN);
      const encoded = codec().toHref(app);
      return encoded === app.href ? path : encoded;
    }
    return path;
  };

  const targetOf = (redirect: Redirect): string =>
    redirect.to instanceof URL ? sameOrigin(redirect.to) : appHref(redirect.to, redirect.options);

  const store = (
    page: Page | null,
    behind: Page | null,
    location: RouterLocation | null,
    mode: LoadMode,
    run?: Run,
  ): void => {
    const navigation = attached;
    const next = page?.matches ?? [];
    loads.turn({
      previous: state.matches,
      next,
      background: behind?.matches ?? [],
      from: state.location?.key || null,
      to: location?.key || null,
      mode,
      navigation: run?.id ?? 0,
      live: navigation === null ? null : () => new Set(navigation.entries().map((entry) => entry.key)),
    });
    // Aborting a dropped load can synchronously start a newer navigation.
    run?.controller.signal.throwIfAborted();
    shown = page;
    background = behind;
    if (streaming.size) {
      const live = new Set([...next, ...(behind?.matches ?? [])].map(loads.slotOf));
      for (const [level, slot] of streaming) {
        if (!live.has(slot)) {
          streaming.delete(level);
        }
      }
      if (!streaming.size) {
        stopStream();
      }
    }
    shownId = server === null ? (navigationOf()?.currentEntry?.id ?? null) : null;
    state = {
      location,
      matches: next,
      pending: null,
      blocked: null,
      background: behind === null ? null : { location: behind.location, matches: behind.matches },
    };
    changed();
  };

  const restoreBackground = async (
    run: Run,
    value: EntryState,
    mode: LoadMode,
    force: GuardReason | null,
  ): Promise<Page | null> => {
    const { href, key } = value["~router"].background;
    const previous = [shown, background].find((page) => page?.location.key === key && page.location.url.href === href);
    try {
      const url = new URL(href);
      if (url.origin !== run.url.origin) {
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
      if (location === null) {
        return null;
      }
      const found = table.match(location.pathname);
      if (!found) {
        return null;
      }
      const selected =
        previous && force === null
          ? previous
          : guarded(found)
            ? await select(location, found, previous?.book ?? null, force ?? "first", run)
            : selection(found);
      run.controller.signal.throwIfAborted();
      if (
        selected instanceof Redirect ||
        selected.found.levels.length === 0 ||
        (selected.skip.length > 0 && selected !== previous)
      ) {
        return null;
      }
      const page = pageFor(location, selected, previous);
      loads.bind(requestFor(page, mode, run.id), key);
      return page;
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
    run.controller.abort();
    if (inspector.has()) {
      inspector.emit({ type: "navigation-cancel", navigation: run.id, url: run.url.href, reason, error });
    }
    if (state.pending !== null && entering === null) {
      publish({ ...state, pending: null });
    }
  };

  const send = async (info: object, command: Command, dispatch: () => NavigationResult): Promise<boolean> => {
    commands.set(info, command);
    try {
      const success = await settle(dispatch());
      if (command.redirected) {
        await command.redirected;
      }
      return success;
    } finally {
      commands.delete(info);
    }
  };

  const follow = (run: Run, redirect: Redirect, command: Command | undefined, mode: LoadMode): void => {
    const navigation = attached;
    if (navigation === null) {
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
    run.controller.signal.throwIfAborted();
    // Hand pending directly to the redirect's handler, even when the platform aborts the old event first.
    entering = null;
    const info = blocking.pass();
    const next: Command = { redirects, mode, formData: null };
    const redirected = (async () => {
      let success = false;
      try {
        success = await send(info, next, () => navigation.navigate(target, { history: "replace", info }));
        return success;
      } finally {
        blocking.release(info, success);
      }
    })();
    if (command && next.intercepted) {
      command.redirected = redirected;
    } else {
      // A document load never settles here. Release the original caller and stop showing pending.
      void observe(redirected);
    }
    if (!next.intercepted && entering === null && state.pending !== null) {
      publish({ ...state, pending: null });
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
    const body = event?.formData ?? command?.formData ?? null;
    const same = state.location !== null && pageOf(state.location.url) === pageOf(url);
    let mode = command?.mode ?? "navigate";
    if (mode === "navigate" && !initial && type !== "traverse" && same) {
      mode = "refresh";
    }
    const force =
      body !== null
        ? "submit"
        : initial
          ? "start"
          : type === "traverse"
            ? "traverse"
            : mode === "invalidate"
              ? "invalidate"
              : type === "reload"
                ? "reload"
                : mode === "refresh" || mode === "action"
                  ? "refresh"
                  : null;

    const run: Run = { url, controller: new AbortController(), id: ++nextId };
    const { signal } = run.controller;
    const previous = entering;
    entering = run;
    if (previous) {
      previous.controller.abort();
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
      const hasGuard = guarded(found);
      if (!initial || hasGuard) {
        publish({ ...state, pending: { location, formData: body }, blocked: null });
        signal.throwIfAborted();
      }
      const selected = hasGuard ? await select(location, found, shown?.book ?? null, force, run) : selection(found);
      signal.throwIfAborted();
      if (selected instanceof Redirect) {
        follow(run, selected, command, mode === "action" ? mode : "navigate");
        return;
      }
      let action: Action = null;
      if (body !== null) {
        const result = await act(run, location, selected.found, body);
        signal.throwIfAborted();
        if (result === null) {
          throw new RouterError("router.method_not_allowed", "No action handles this submission.");
        }
        mode = "action";
        if (result instanceof Redirect) {
          // A redirect leaves before the action turn can discard the results from before the mutation.
          loads.invalidate(null, held());
          signal.throwIfAborted();
          follow(run, result, command, mode);
          return;
        }
        action = result;
      }
      const wrapper = envelope(attached?.currentEntry?.getState());
      const behind = wrapper === null ? null : await restoreBackground(run, wrapper, mode, force);
      signal.throwIfAborted();
      runPreloads(location, selected.found, signal);
      signal.throwIfAborted();
      const page = pageFor(location, selected, shown, action);
      loads.bind(requestFor(page, mode, run.id), type === "traverse" ? location.key : null);
      signal.throwIfAborted();
      hydrated = false;
      store(page, behind, location, mode, run);
      loads.start(page.matches);
      if (behind !== null) {
        loads.start(behind.matches);
      }
      signal.throwIfAborted();
      entering = null;
      if (inspector.has()) {
        inspector.emit({ type: "navigation-commit", url: url.href, navigation: run.id, kind });
      }
      await notify(kind);
    } catch (error) {
      if (!signal.aborted) {
        cancel(run, "error", error);
        throw error;
      }
    } finally {
      event?.signal.removeEventListener("abort", aborted);
    }
  };

  const onNavigate = (event: NavigateEvent): void => {
    const navigation = attached;
    if (navigation === null || event.downloadRequest !== null) {
      return;
    }
    const { navigationType: type, destination, info } = event;
    const command = commands.get(info);
    commands.delete(info);
    const body = event.formData ?? command?.formData ?? null;
    // A replay still owes its POST. A redirect must keep its counter and any action revalidation.
    if (event.hashChange && body === null && !command?.redirects) {
      return;
    }
    const url = new URL(destination.url);
    const current = currentUrl();
    const location = toLocation(url, destination.getState(), destination.key);
    const found =
      location !== null &&
      event.canIntercept &&
      url.origin === current?.origin &&
      (type !== "reload" || command !== undefined)
        ? table.match(location.pathname)
        : null;
    const intercepted = found !== null && (body === null || actionIndex(found) !== -1);
    const replay = (pass: object): Promise<boolean> => {
      if (type === "reload" && command === undefined) {
        return settle(navigation.reload({ info: pass }));
      }
      const again = { mode: command?.mode ?? "navigate", formData: body, redirects: 0 };
      return send(pass, again, () =>
        type === "traverse"
          ? navigation.traverseTo(destination.key, { info: pass })
          : type === "reload"
            ? navigation.reload({ info: pass })
            : navigation.navigate(url.href, { history: type, state: destination.getState(), info: pass }),
      );
    };
    if (blocking.check(event, url, intercepted, replay)) {
      if (inspector.has()) {
        inspector.emit({ type: "navigation-cancel", reason: "blocked", url: url.href, navigation: ++nextId });
      }
      return;
    }
    if (!intercepted || location === null || found === null) {
      return;
    }
    if (command) {
      command.intercepted = true;
    }
    interceptedUrl = url.href;
    const kind = kindOf(type, navigation.currentEntry?.index ?? 0, destination.index);
    const reset =
      type === "traverse" ||
      current === null ||
      url.hash !== current.hash ||
      appPath(url.pathname) !== appPath(current.pathname)
        ? "after-transition"
        : "manual";
    event.intercept({
      scroll: reset,
      focusReset: reset,
      handler: async () => {
        if (attached === navigation && !event.signal.aborted) {
          const key = navigation.currentEntry?.key ?? location.key;
          await enter(key === location.key ? location : { ...location, key }, found, type, kind, event, command);
        }
      },
    });
  };

  const onEntryChange = (event: NavigationCurrentEntryChangeEvent): void => {
    const entry = attached?.currentEntry;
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
    if (shown !== null && location !== null && pageOf(location.url) === pageOf(shown.location.url)) {
      shownId = entry.id;
      shown = { ...shown, location };
      state = { ...state, location, blocked: null };
      void observe(notify(kind));
    } else if (location !== null) {
      void observe(enter(location, table.match(location.pathname) ?? emptyBranch, "start", kind));
    }
  };

  const receive = (entry: LoadEntry): void => {
    const slot = streaming.get(entry.route);
    if (!slot) {
      return;
    }
    streaming.delete(entry.route);
    const outcome = decodeOutcome(entry.result, serialize);
    loads.settle(slot, outcome, { reads: decodeReads(entry.reads), readsParent: entry.readsParent });
    // A late skip can replace a dependent that already settled. Wake readers of its getter.
    if (outcome === null && held().some((match) => loads.slotOf(match) === slot)) {
      publish({ ...state });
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
    if (entry.v !== 1 || pageOf(serverUrl) !== pageOf(location.url)) {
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
      if (buffered === null) {
        receive(record);
      } else if (!buffered.has(record.route)) {
        buffered.set(record.route, record);
      }
    });
    const seeds: SeededSlot[] = [];
    for (const slot of entry.slots) {
      if (slot.kind === "promise") {
        const record = buffered.get(slot.route);
        seeds.push({
          level: slot.route,
          outcome: null,
          reads: record ? { reads: decodeReads(record.reads), readsParent: record.readsParent } : null,
        });
      } else {
        const outcome = decodeOutcome(slot.result, serialize);
        if (outcome !== null) {
          seeds.push({
            level: slot.route,
            outcome,
            reads: { reads: decodeReads(slot.reads), readsParent: slot.readsParent },
          });
        }
      }
    }
    const slots = loads.seed(requestFor(page, "navigate", 0), seeds);
    store(page, null, location, "navigate");
    hydrated = true;
    for (const slot of slots) {
      if (slot?.isPromise() && slot.outcome() === null) {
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
    const entry = navigationOf()?.currentEntry;
    const url = currentUrl();
    if (!url) {
      return;
    }
    const raw = entry?.getState();
    const location = toLocation(url, raw, entry?.key ?? "");
    if (location === null) {
      if (state.location !== null) {
        store(null, null, null, "navigate");
        if (starting) {
          void observe(notify());
        }
      }
      return;
    }
    if (!triedHydration && typeof document !== "undefined") {
      triedHydration = true;
      const queue = drainQueue();
      const payload = queue?.take();
      if (queue && payload) {
        if (seed(queue, payload, location)) {
          if (starting) {
            void observe(notify());
          }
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
      if (starting) {
        void observe(notify());
      }
      return;
    }
    if (sameEntry && (!starting || hydrated)) {
      return;
    }
    hydrated = false;
    const found = table.match(location.pathname) ?? emptyBranch;
    if (starting) {
      if (sameEntry && shown !== null && !guarded(found) && !envelope(raw)) {
        runPreloads(location, found, new AbortController().signal);
        loads.start(shown.matches);
        return;
      }
      if (!state.location && guarded(found)) {
        state = { ...state, location };
      }
      void observe(enter(location, found, "start"));
      return;
    }
    const page = guarded(found) ? null : pageFor(location, selection(found), shown);
    if (page) {
      loads.bind(requestFor(page, "navigate", 0), location.key || null);
    }
    store(page, null, location, "navigate");
  };
  const readState = (): RouterState => {
    if (!starts && server === null) {
      readEntry(false);
    }
    return state;
  };

  // The server saw the URL but could not see the background stored in the browser's history entry.
  const restoreUnderHydration = async (page: Page, wrapper: EntryState): Promise<void> => {
    const run = { id: ++nextId, controller: new AbortController(), url: page.location.url };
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
    navigation.addEventListener("navigate", onNavigate);
    navigation.addEventListener("currententrychange", onEntryChange);
    blocking.sync(true);
    readEntry(true);
    if (hydrated && shown && !background && !entering && attached === navigation) {
      const wrapper = envelope(navigation.currentEntry?.getState());
      if (wrapper) {
        void observe(restoreUnderHydration(shown, wrapper));
      }
    }
  };

  const operate = async (operation: (navigation: RouterNavigation) => Promise<boolean>): Promise<boolean> => {
    const resolved = resolveNavigation();
    if (resolved === null) {
      throw new RouterError("router.no_navigation", "This router has no navigation.");
    }
    const navigation = resolved instanceof Promise ? await resolved : resolved;
    if (starts) {
      attach(navigation, generation);
    }
    return operation(navigation);
  };
  const reload = (navigation: RouterNavigation, mode: LoadMode) => {
    const info = {};
    return send(info, { mode, formData: null, redirects: 0 }, () => navigation.reload({ info }));
  };

  const serverLoad = async (path: URL | string, request?: Request): Promise<LoadResult> => {
    if (starts) {
      throw new RouterError("router.running", "Cannot load a server render while handling navigations.");
    }
    const url = new URL(path, request?.url ?? LOCAL_ORIGIN);
    const controller = new AbortController();
    const run = { url, controller, id: ++nextId };
    const { signal } = controller;
    server?.controller.abort();
    stopStream();
    hydrated = false;
    loads.clear();
    loads = cache();
    const owner = loads;
    server = run;
    shown = null;
    background = null;
    render = null;
    state = emptyState();
    const abort = () => controller.abort();
    const disconnect = () => {
      owner.clear();
      request?.signal.removeEventListener("abort", abort);
    };
    signal.addEventListener("abort", disconnect, { once: true });
    request?.signal.addEventListener("abort", abort, { once: true });
    if (request?.signal.aborted) {
      abort();
    }
    signal.throwIfAborted();
    const location = toLocation(url);
    const submission = request !== undefined && request.method !== "GET" && request.method !== "HEAD";
    if (inspector.has()) {
      inspector.emit({
        type: "navigation-start",
        url: url.href,
        navigationType: "load",
        formData: submission,
        navigation: run.id,
      });
    }
    const redirected = (redirect: Redirect): LoadResult => {
      const target = targetOf(redirect);
      const status = submission ? 303 : 302;
      if (inspector.has()) {
        inspector.emit({ type: "navigation-redirect", navigation: run.id, from: url.href, to: target });
      }
      return { state, status, settled: Promise.resolve(status), redirect: target };
    };
    try {
      const found = location && table.match(location.pathname);
      const selected =
        location && found && guarded(found)
          ? await select(location, found, null, "first", run)
          : selection(found ?? emptyBranch);
      signal.throwIfAborted();
      if (selected instanceof Redirect) {
        return redirected(selected);
      }
      const leaf = selected.found.levels.at(-1);
      let status: LoadResult["status"] = !leaf || hooksOf(leaf).notFound ? 404 : 200;
      let action: Action = null;
      if (submission && location) {
        if (actionIndex(selected.found) === -1) {
          status = 405;
        } else {
          let form: FormData | null;
          try {
            form = await request.formData();
          } catch {
            form = null;
          }
          signal.throwIfAborted();
          if (!form) {
            status = 415;
          } else {
            const result = await act(run, location, selected.found, form, request);
            signal.throwIfAborted();
            if (result instanceof Redirect) {
              return redirected(result);
            }
            action = result;
            status = statusOf(status, [action?.outcome ?? null]);
          }
        }
      }
      const page = location ? pageFor(location, selected, null, action) : null;
      const slots = page ? owner.bind(requestFor(page, "navigate", run.id), null) : [];
      signal.throwIfAborted();
      store(page, null, location, "navigate", run);
      owner.start(state.matches);
      signal.throwIfAborted();
      const results = slots.filter((slot) => slot !== null);
      status = statusOf(
        status,
        results.map((slot) => (slot.isPromise() ? null : slot.outcome())),
      );
      const settled = (async () => statusOf(status, await Promise.all(results.map((slot) => slot.settled()))))();
      render = {
        stream: String(++nextStream),
        href: url.href,
        state,
        slots,
        guards: selected.book,
        action,
        levels: selected.found.levels.map((level) => level.id),
        skip: selected.skip,
      };
      if (inspector.has()) {
        inspector.emit({ type: "navigation-commit", url: url.href, kind: undefined, navigation: run.id });
      }
      return { state, status, settled, redirect: null };
    } catch (error) {
      if (inspector.has()) {
        inspector.emit({
          type: "navigation-cancel",
          navigation: run.id,
          url: url.href,
          reason: signal.aborted ? "superseded" : "error",
          error,
        });
      }
      throw error;
    }
  };

  const router: Router<Routes> = {
    routes: options.routes,
    basePath,

    start() {
      const resolved = resolveNavigation();
      if (resolved === null) {
        return () => {};
      }
      if (++starts === 1) {
        if (server) {
          server.controller.abort();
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
            if (token !== generation || server !== null) {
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
        const history = target?.replace === true ? "replace" : "auto";
        // A plain GET only needs redirect-chain bookkeeping if a guard could redirect it.
        if (!hasGuards) {
          return settle(navigation.navigate(url, { history, state: value }));
        }
        const info = {};
        return send(info, { formData: null, mode: "navigate", redirects: 0 }, () =>
          navigation.navigate(url, { history, state: value, info }),
        );
      });
    },

    reload() {
      return operate((navigation) => reload(navigation, "refresh"));
    },

    invalidate(filter?: string | ((match: RouteMatch) => boolean)) {
      return operate((navigation) => {
        loads.invalidate(typeof filter === "string" ? (match) => match.pattern === filter : (filter ?? null), held());
        return reload(navigation, "invalidate");
      });
    },

    href: href as Router<Routes>["href"],

    preload(to: string | URL, target?: TargetInput) {
      const base = currentUrl() ?? new URL(LOCAL_ORIGIN);
      const url = to instanceof URL ? to : new URL(appHref(to, target), base);
      const location = url.origin === base.origin ? toLocation(url) : null;
      const found = location && table.match(location.pathname);
      if (location && found) {
        runPreloads(location, found, new AbortController().signal);
        loads.preload(requestFor(pageFor(location, selection(found), shown), "navigate", 0), held());
      }
    },

    match(path) {
      if (!path.startsWith("/") || path.startsWith("//")) {
        return [];
      }
      const url = new URL(path, server?.url ?? LOCAL_ORIGIN);
      const found = table.match(url.pathname);
      if (!found) {
        return [];
      }
      const location = {
        url,
        pathname: url.pathname,
        searchParams: url.searchParams,
        hash: url.hash,
        state: undefined,
        key: "",
      };
      const isolated = createLoadCache(table, contextOf, createInspector());
      const matches = toMatches(found, isolated, location);
      isolated.bind({ location, found, matches, mode: "navigate", navigation: 0 }, null);
      return matches;
    },

    block: blocking.block,

    load(path: string | URL, options?: { request?: Request }) {
      return serverLoad(path, options?.request);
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
  });
  return router;
}

import { isEqual } from "./equal";
import { RouterError } from "./errors";
import { compileRoutes, type BranchMatch, type Level } from "./match";
import { buildPathname, parsePattern } from "./pattern";
import type {
  AnyRoute,
  BlockedNavigation,
  Blocker,
  CreateRouterOptions,
  NavigationKind,
  RedirectTarget,
  RegisteredRouter,
  Route,
  RouteContext,
  RouteHooks,
  RouteMatch,
  RouteOptions,
  Router,
  RouterListener,
  RouterLocation,
  RouterState,
  SearchValue,
  StandardResult,
  TargetArgs,
  TargetOptions,
  RouteTarget,
} from "./types";

// A pathname as matching reads it: without a trailing slash, so `/users/` and `/users` are the same page.
const appPath = (pathname: string): string => (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname);

// The base URL `match()` parses an app-local path against; any origin works, since only the path is read.
const LOCAL_ORIGIN = "http://router.invalid";

/** Where a route's `redirect` hook sends the user, as {@link redirect} describes it. */
export class Redirect extends Error {
  override readonly name = "Redirect";
  /** The pattern of the target route. */
  readonly to: string;
  /** The target's params, search values, and fragment. */
  readonly options: TargetInput | undefined;

  constructor(to: string, options?: TargetInput) {
    super(`Redirect to ${to}`);
    this.to = to;
    this.options = options;
  }
}

/**
 * Describes a redirect for a route's `redirect` hook to throw, typed like a link through `Register`. Throwing it,
 * rather than returning it, keeps the hook's return type free of the router, so the routes need no annotation.
 *
 * @example
 * ```ts
 * route("/account", {
 *   redirect: async ({ location }) => {
 *     if (!(await isSignedIn())) {
 *       throw redirect("/login", { search: { next: location.url.pathname } });
 *     }
 *   },
 * });
 * ```
 * @param to - The pattern of the target route.
 * @param args - Its params, search values, and fragment, as for `href()`.
 * @returns The redirect, which the router builds into a URL under its `basePath`.
 */
export function redirect<P extends RouteTarget<RegisteredRouter>>(
  to: P,
  ...args: TargetArgs<TargetOptions<RegisteredRouter, P>, P>
): Redirect {
  return new Redirect(to, args[0] as TargetInput | undefined);
}

/**
 * Defines a route. Patterns are made of static segments, `:name` params, optional `:name?` params, and a
 * trailing `*` that matches the rest of the path. A child's pattern is relative to its parent's.
 *
 * @param pattern - The route's pattern, starting with `/`.
 * @param options - Child routes, the search function, the `params` parser, the `load`, `preload`, and `redirect`
 *   hooks, and adapter fields such as React's `component`.
 * @returns The route definition. Patterns are checked by {@link createRouter}.
 */
export function route<
  const P extends string,
  const Children extends readonly AnyRoute[] = [],
  Search extends object = Record<never, never>,
  Data = undefined,
  Params extends object = Record<never, never>,
>(
  pattern: P,
  options: RouteOptions<Children, Search> & RouteHooks<NoInfer<P>, NoInfer<Search>, Data, Params> = {},
): Route<P, NoInfer<Children>, NoInfer<Search>, NoInfer<Data>, NoInfer<Params>> {
  return { pattern, options };
}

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

const appendSearch = (params: URLSearchParams, key: string, value: SearchValue, pattern: string): void => {
  if (value === undefined || value === null) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      appendSearch(params, key, item, pattern);
    }
    return;
  }
  if (typeof value === "object") {
    // Such as a `Date`, written as its ISO string, or a Temporal value.
    const { toJSON } = value as { toJSON?: unknown };
    const written: unknown = typeof toJSON === "function" ? toJSON.call(value) : value;
    if (written === null) {
      return;
    }
    if (typeof written !== "string") {
      throw new RouterError(
        "router.invalid_target",
        `Cannot build a URL for "${pattern}": the search value "${key}" is an object without a toJSON() that returns a string.`,
      );
    }
    params.append(key, written);
    return;
  }
  params.append(key, String(value));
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

const invalidSearch = (pattern: string, reason: string): RouterError =>
  new RouterError("router.invalid_search", `The search values of "${pattern}" cannot be read: ${reason}.`);

// The search values a level reads from a query, through its search function or its schema. A schema gets the
// query as an object, a repeated key as an array; each key it rejects is left out and the rest validated again,
// so the schema's default applies, as a search function falls back to one.
const readSearch = (level: Level, query: URLSearchParams): object => {
  const search = level.route.options.search;
  if (search === undefined) {
    return {};
  }
  if (typeof search === "function") {
    return search(new URLSearchParams(query));
  }
  let input: Record<string, unknown> = Object.fromEntries(
    [...new Set(query.keys())].map((key) => {
      const values = query.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    }),
  );
  for (;;) {
    const result = search["~standard"].validate(input);
    if (typeof (result as { then?: unknown }).then === "function") {
      throw invalidSearch(level.pattern, "its schema validates asynchronously");
    }
    const { issues, value } = result as StandardResult<object>;
    if (issues === undefined) {
      return value;
    }
    const rejected = new Set(
      issues.map((issue) => {
        const key = issue.path?.[0];
        return typeof key === "object" ? key.key : key;
      }),
    );
    const kept = Object.entries(input).filter(([key]) => !rejected.has(key));
    if (kept.length === Object.keys(input).length) {
      throw invalidSearch(level.pattern, "its schema rejects them, even with every rejected key left out");
    }
    input = Object.fromEntries(kept);
  }
};

// The search values each level of a route chain reads from a query, each merged over its parents'.
const parseLevels = (levels: readonly Level[], query: URLSearchParams): Readonly<Record<string, unknown>>[] => {
  let search = {};
  return levels.map((level) => {
    if (level.route.options.search !== undefined) {
      search = { ...search, ...readSearch(level, query) };
    }
    return search;
  });
};

// The search values a route chain reads from a query.
const parseSearch = (levels: readonly Level[], query: URLSearchParams): Readonly<Record<string, unknown>> =>
  parseLevels(levels, query).at(-1) ?? {};

// Leaves out each key the route's search functions read the same without, such as a default value, so a
// page has one URL whether or not a link names its defaults.
// Every level is compared, so a value a parent reads differently from a child that overrides it stays.
const omitDefaults = (query: URLSearchParams, levels: readonly Level[]): URLSearchParams => {
  if (!levels.some((level) => level.route.options.search !== undefined)) {
    return query;
  }
  try {
    const parsed = parseLevels(levels, query);
    const kept = new URLSearchParams(query);
    for (const key of new Set(query.keys())) {
      const without = new URLSearchParams(kept);
      without.delete(key);
      if (Object.hasOwn(parsed.at(-1) ?? {}, key) && isEqual(parseLevels(levels, without), parsed)) {
        kept.delete(key);
      }
    }
    return kept;
  } catch {
    // A search function that throws keeps every value; the page reading them shows the error.
    return query;
  }
};

// The search values of each match, as computed or as the match it replaced last had them, readable without
// computing them, so the next state can share equal values even when a state in between never read them.
const knownSearch = new WeakMap<RouteMatch, object>();

/** The result of a route's `load` hook for one page, kept while the page is on screen. */
interface Slot {
  /** The route's own params and its search values, which decide whether the next page reuses the result. */
  readonly params: object;
  readonly search: unknown;
  readonly controller: AbortController;
  /** Runs the hook the first time, then returns its result or throws its error. */
  readonly read: () => unknown;
  /** Whether the hook finished without failing, so its result can show again, such as after Back. */
  readonly isDone: () => boolean;
}

// The `load` result of each match whose route has the hook.
const slotOf = new WeakMap<RouteMatch, Slot>();

// How a navigation moved through the history, from the index of the entry it left to the one it reached.
const kindOf = (type: NavigationType, from: number, to: number): NavigationKind | undefined =>
  type === "traverse"
    ? to < from
      ? "back"
      : "forward"
    : type === "replace"
      ? "replace"
      : type === "push"
        ? "push"
        : undefined;

const isAbortError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";

type SearchValues = Readonly<Record<string, SearchValue>>;

interface TargetInput {
  readonly params?: Readonly<Record<string, unknown>>;
  readonly search?: SearchValues | ((current: Readonly<Record<string, unknown>>) => SearchValues);
  readonly hash?: string;
  readonly replace?: boolean;
  readonly state?: unknown;
}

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
  const table = compileRoutes(options.routes);
  const getNavigation = (): Navigation | undefined =>
    options.navigation ?? (globalThis as { navigation?: Navigation }).navigation;

  const listeners = new Set<RouterListener>();
  const blockers = new Set<Blocker>();
  let state: RouterState = { location: null, matches: [], blocked: null };
  let starts = 0;
  // Set by `proceed()` to the `info` its replay carries: only that navigation skips every blocker.
  let bypass: object | null = null;
  // Set when a navigation past the blockers leaves the document, so its `beforeunload` does not ask again.
  // Browsers differ on whether `beforeunload` fires before or after `navigate`, so both checks read the flags.
  let isUnloadAllowed = false;
  // Set when `beforeunload` asked the user to confirm leaving, which a `navigate` event right after it
  // means they did.
  let isLeaveConfirmed = false;
  // The URL of the navigation being intercepted, whose handler sets the state, so the entry change it
  // causes does not set it a second time without waiting for listeners.
  let interceptedUrl: string | null = null;
  // The page, a URL without its fragment, whose `redirect` hooks let it through, so its routes may show.
  let allowed: string | null = null;
  // Whether the state hides the routes of its URL until their `redirect` hooks answer.
  let isHidden = false;
  // The entry whose hooks are running, aborted when another starts.
  let entering: AbortController | null = null;
  // The `info` of each reload `reload()` started, and of its replay past the blockers: the router handles those
  // in the document, while the browser's own reload, such as the user pressing F5, loads the page again.
  const softReloads = new WeakSet<object>();

  const toLocation = (url: URL): RouterLocation | null => {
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
    return { url, pathname, searchParams: url.searchParams, hash: url.hash };
  };

  // Results of `load` hooks a link started for a page, by pattern and page, which a navigation to that page takes.
  const preloaded = new Map<string, Slot>();

  // The finished `load` results of pages left in the history, by the key of their entry, so Back and Forward
  // show them again without loading; dropped once their entry leaves the history.
  const stashed = new Map<string, Map<string, Slot>>();
  // The key of the history entry whose page the state shows.
  let shownKey: string | undefined;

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

  // The `load` result of a level: the one shown before when its own params and search values are unchanged and
  // the page is not being navigated to again, then one a link started for the page, or else a new one, which
  // runs when first read.
  const slotFor = (
    location: RouterLocation,
    found: BranchMatch,
    index: number,
    shown: RouteMatch | undefined,
    isRefresh: boolean,
    restored: ReadonlyMap<string, Slot> | undefined,
  ): Slot | undefined => {
    const level = found.levels[index];
    const load = level === undefined ? undefined : hooksOf(level).load;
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
    if (!isRefresh && old !== undefined && isEqual(old.params, params) && isEqual(old.search, search)) {
      return old;
    }
    const kept = restored?.get(level.pattern);
    if (kept !== undefined && isEqual(kept.params, params) && isEqual(kept.search, search)) {
      return kept;
    }
    const key = `${level.pattern} ${pageOf(location.url)}`;
    const started = isRefresh ? undefined : preloaded.get(key);
    if (started !== undefined) {
      return started;
    }
    const controller = new AbortController();
    let result: { readonly value: unknown } | { readonly error: unknown } | undefined;
    let isDone = false;
    const slot: Slot = {
      params,
      search,
      controller,
      isDone: () => isDone,
      read() {
        if (result === undefined) {
          try {
            const value = load(contextOf(location, found, index, controller.signal));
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
    return slot;
  };

  // `previous` is the chain shown before: values equal to its own are returned as its objects, so code
  // that depends on them, such as a React effect, runs again only when they change.
  const toMatches = (
    found: BranchMatch | null,
    location: RouterLocation,
    previous: readonly RouteMatch[] = [],
    isRefresh = false,
    restored?: ReadonlyMap<string, Slot>,
  ): readonly RouteMatch[] => {
    if (found === null) {
      return [];
    }
    const { searchParams } = location;
    const before = previous[0]?.params;
    const params = before !== undefined && isEqual(before, found.params) ? before : found.params;
    const searches: object[] = [];
    // Each level's search merges its parents', computed on first read so an error reaches the reader.
    const searchAt = (index: number): object => {
      for (let level = searches.length; level <= index; level += 1) {
        const current = found.levels[level];
        const search = { ...searches[level - 1], ...(current === undefined ? {} : readSearch(current, searchParams)) };
        const shown = previous[level];
        const old =
          shown !== undefined && shown.pattern === found.levels[level]?.pattern ? knownSearch.get(shown) : undefined;
        searches.push(old !== undefined && isEqual(old, search) ? old : search);
      }
      return searches[index] ?? {};
    };
    return found.levels.map((level, index) => {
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
          return slotOf.get(match)?.read();
        },
      } as RouteMatch;
      const shown = previous[index];
      const known = shown?.pattern === level.pattern ? knownSearch.get(shown) : undefined;
      if (known !== undefined) {
        knownSearch.set(match, known);
      }
      const slot = slotFor(
        location,
        found,
        index,
        shown?.pattern === level.pattern ? shown : undefined,
        isRefresh,
        restored,
      );
      if (slot !== undefined) {
        slotOf.set(match, slot);
      }
      return match;
    });
  };

  // How the current state was reached. A listener that navigates makes a newer state before the later listeners
  // are called, so each reads the state and its kind as they are when it is called, never a mismatched pair.
  let stateKind: NavigationKind | undefined;

  // Calls every listener now; a throw becomes a rejection, so one failing listener does not skip the rest.
  const notify = (kind?: NavigationKind): Promise<unknown> => {
    stateKind = kind;
    return Promise.all([...listeners].map(async (listener) => listener(state, stateKind)));
  };

  // For a notification nothing awaits, report a failure as an uncaught error would be.
  const report = async (pending: Promise<unknown>): Promise<void> => {
    try {
      await pending;
    } catch (error) {
      globalThis.reportError(error);
    }
  };

  // Returns whether the state changed. `isRefresh` builds the state again for a navigation to the page on
  // screen, so its routes load again.
  const updateLocation = (url: URL, isRefresh = false): boolean => {
    const isSame = state.location?.url.href === url.href;
    if (isSame && !isHidden && !isRefresh) {
      return false;
    }
    const location = toLocation(url);
    const found = location === null ? null : table.match(location.pathname);
    // A route with a `redirect` hook shows only once the hook let its page through, so nothing it guards
    // renders first, not even before `start()`.
    const hide = found !== null && pageOf(url) !== allowed && found.levels.some((level) => hooksOf(level).redirect);
    if (isSame && hide) {
      return false;
    }
    isHidden = hide;
    const navigation = getNavigation();
    const key = navigation?.currentEntry?.key ?? undefined;
    const isOtherEntry = key !== shownKey;
    const restored = key === undefined || !isOtherEntry ? undefined : stashed.get(key);
    if (key !== undefined && isOtherEntry) {
      stashed.delete(key);
    }
    const matches =
      location === null || hide
        ? []
        : toMatches(found, location, state.matches, isRefresh, isRefresh ? undefined : restored);
    const shown = new Set(matches.map((match) => slotOf.get(match)));
    // A slot no page on screen or in the history holds aborts, so what a page left was still loading, or what a
    // page loaded again replaces, stops.
    const release = (slots: Iterable<Slot>): void => {
      for (const slot of slots) {
        if (!shown.has(slot) && ![...stashed.values()].some((held) => [...held.values()].includes(slot))) {
          slot.controller.abort();
        }
      }
    };
    // A page left keeps its finished results with its entry, for Back and Forward.
    const left = new Map<string, Slot>();
    const dropped: Slot[] = [...(restored?.values() ?? [])];
    for (const match of state.matches) {
      const slot = slotOf.get(match);
      if (slot !== undefined) {
        if (shownKey !== undefined && isOtherEntry && !isRefresh && slot.isDone()) {
          left.set(match.pattern, slot);
        } else {
          dropped.push(slot);
        }
      }
    }
    if (shownKey !== undefined && left.size > 0) {
      stashed.set(shownKey, left);
    }
    if (navigation !== undefined && stashed.size > 0) {
      const live = new Set(navigation.entries().map((entry) => entry.key));
      for (const [stashedKey, slots] of stashed) {
        if (!live.has(stashedKey)) {
          stashed.delete(stashedKey);
          dropped.push(...slots.values());
        }
      }
    }
    release(dropped);
    shownKey = key;
    state = { location, matches, blocked: null };
    return true;
  };

  const contextOf = (
    location: RouterLocation,
    found: BranchMatch,
    index: number,
    signal: AbortSignal,
  ): RouteContext => ({
    location,
    params: found.params,
    signal,
    get search() {
      return parseSearch(found.levels.slice(0, index + 1), location.searchParams);
    },
  });

  const runPreloads = (location: RouterLocation, found: BranchMatch, signal: AbortSignal): void => {
    for (const [index, level] of found.levels.entries()) {
      const { preload } = hooksOf(level);
      if (preload !== undefined) {
        // Nothing waits for a preload, so its failure is reported as an uncaught error would be. An async
        // wrapper turns a preload that throws into a rejection, so the next level still preloads.
        void report((async () => preload(contextOf(location, found, index, signal)))());
      }
    }
  };

  // Replaces the current entry with a redirect's target, past every blocker: the user already left the
  // page the blockers guard.
  const redirectTo = (target: string): void => {
    const navigation = getNavigation();
    if (navigation === undefined) {
      globalThis.location.replace(target);
      return;
    }
    const info = {};
    bypass = info;
    void report(
      (async () => {
        try {
          await settle(navigation.navigate(target, { history: "replace", info }));
        } finally {
          // A target that failed before its `navigate` event must not let a later navigation past the blockers.
          if (bypass === info) {
            bypass = null;
          }
        }
      })(),
    );
  };

  // Shows a URL once its routes' `redirect` hooks let it through, parents first, and starts their preloads
  // when `isNew`, as for a navigation rather than a fragment change.
  const enter = async (
    url: URL,
    kind: NavigationKind | undefined,
    isNew: boolean,
    navigationSignal?: AbortSignal,
    isRefresh = false,
  ): Promise<unknown> => {
    // A newer entry, or the router stopping, ends this one, so a late hook answer neither shows a page the
    // user left nor redirects them away from the one they went to.
    const controller = new AbortController();
    entering?.abort();
    entering = controller;
    navigationSignal?.addEventListener("abort", () => controller.abort(), { once: true });
    const { signal } = controller;
    const location = toLocation(url);
    const found = location === null ? null : table.match(location.pathname);
    if (location !== null && found !== null) {
      if (pageOf(url) !== allowed) {
        for (const [index, level] of found.levels.entries()) {
          const { redirect } = hooksOf(level);
          // Awaited only when there is a hook, so a route without one shows in the same task.
          let target: RedirectTarget = null;
          if (redirect !== undefined) {
            try {
              // The async wrapper turns a hook that throws synchronously into a rejection, so a thrown redirect
              // starts after a microtask, as a returned one does; see the package's AGENTS.md for WebKit.
              // oxlint-disable-next-line no-await-in-loop -- parents first, so a child's hook runs only once its parent let the page through
              target = await (async () => redirect(contextOf(location, found, index, signal)))();
            } catch (error) {
              if (!(error instanceof Redirect)) {
                throw error;
              }
              target = router.href(error.to as never, error.options as never);
            }
          }
          if (signal.aborted) {
            return;
          }
          if (target !== null && target !== undefined) {
            redirectTo(String(target));
            return;
          }
        }
        allowed = pageOf(url);
      }
      if (isNew) {
        runPreloads(location, found, signal);
        // A preload may start another navigation, which takes over from this one.
        if (signal.aborted) {
          return;
        }
      }
    }
    const isChanged = updateLocation(
      url,
      isRefresh && found !== null && found.levels.some((level) => hooksOf(level).load),
    );
    if (isNew) {
      startLoads();
    }
    return isChanged ? notify(kind) : undefined;
  };

  // Starts the `load` hooks of the page on screen, before it renders, so no request waits for a component. A
  // hook's error is thrown where its data is read.
  const startLoads = (): void => {
    preloaded.clear();
    for (const match of state.matches) {
      try {
        void match.data;
      } catch {
        // Thrown again where the data is read.
      }
    }
  };

  const neverAborted = (): AbortSignal => new AbortController().signal;

  const setBlocked = (blocked: BlockedNavigation | null): void => {
    state = { ...state, blocked };
    void report(notify());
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

  // `url` is the object the blockers received, so a blocker can tell the navigation it held by identity.
  const hold = (event: NavigateEvent, url: URL, navigation: Navigation): void => {
    const { navigationType } = event;
    const destination = event.destination;
    const isSoftReload = isSoftReloadEvent(event);
    const blocked: BlockedNavigation = {
      url,
      proceed() {
        if (state.blocked !== blocked) {
          return;
        }
        setBlocked(null);
        const info = {};
        bypass = info;
        if (isSoftReload) {
          softReloads.add(info);
        }
        void (async () => {
          let isDone = false;
          try {
            isDone = await settle(
              navigationType === "traverse"
                ? navigation.traverseTo(destination.key, { info })
                : navigationType === "reload"
                  ? navigation.reload({ info })
                  : navigation.navigate(url.href, { history: navigationType, state: destination.getState(), info }),
            );
          } catch (error) {
            // Nothing awaits `proceed()`, so report the failure as an uncaught error would be.
            globalThis.reportError(error);
          } finally {
            // A replay that failed before its `navigate` event, such as a traversal to an entry that is gone,
            // must not let a later navigation past the blockers.
            if (bypass === info) {
              bypass = null;
            }
            // A replay leaving the page that something else cancelled did not leave it.
            if (!isDone) {
              isUnloadAllowed = false;
            }
          }
        })();
      },
      cancel() {
        if (state.blocked === blocked) {
          setBlocked(null);
        }
      },
    };
    setBlocked(blocked);
  };

  const isSoftReloadEvent = (event: NavigateEvent): boolean =>
    event.navigationType === "reload" &&
    typeof event.info === "object" &&
    event.info !== null &&
    softReloads.has(event.info);

  // Whether the router handles a navigation in this document; the browser loads a new one for any other.
  const isInterceptable = (event: NavigateEvent, url: URL): boolean => {
    if (
      !event.canIntercept ||
      event.formData !== null ||
      (event.navigationType === "reload" && !isSoftReloadEvent(event))
    ) {
      return false;
    }
    const location = toLocation(url);
    // A URL no route matches is left to the browser, so pages the app does not own still load.
    return location !== null && table.match(location.pathname) !== null;
  };

  const onNavigate = (event: NavigateEvent): void => {
    const navigation = getNavigation();
    if (navigation === undefined || event.hashChange || event.downloadRequest !== null) {
      return;
    }
    const url = new URL(event.destination.url);
    const isIntercepted = isInterceptable(event, url);
    // WebKit fires `beforeunload` before `navigate` for a navigation that leaves the document, so the
    // user has answered the browser's prompt for this one already. See the package's AGENTS.md.
    const isConfirmed = isLeaveConfirmed && !isIntercepted;
    isLeaveConfirmed = false;
    isUnloadAllowed = false;
    if (bypass !== null && event.info === bypass) {
      bypass = null;
      isUnloadAllowed = !isIntercepted;
    } else if (
      !isConfirmed &&
      // A replay cannot resend a form's body, so a submission is left to the browser's own prompt.
      event.formData === null &&
      event.cancelable &&
      // Every blocker is asked, so each one learns whether it is among those holding the navigation.
      [...blockers].map((blocker) => blocker(url)).includes(true)
    ) {
      event.preventDefault();
      hold(event, url, navigation);
      return;
    }
    if (!isIntercepted) {
      return;
    }
    interceptedUrl = url.href;
    const kind = kindOf(event.navigationType, navigation.currentEntry?.index ?? 0, event.destination.index);
    // A push or replace that stays on the page, such as a filter writing the query, keeps scroll and focus,
    // so an input being typed in stays focused. A new fragment scrolls to it, and a traversal restores scroll.
    const current = currentUrl();
    const reset =
      event.navigationType === "traverse" ||
      current === null ||
      url.hash !== current.hash ||
      appPath(url.pathname) !== appPath(current.pathname)
        ? "after-transition"
        : "manual";
    event.intercept({
      scroll: reset,
      focusReset: reset,
      handler: async () => {
        // A navigation to the page on screen, such as a link to it, loads its routes again.
        const isRefresh = state.location !== null && pageOf(state.location.url) === pageOf(url);
        // A new navigation asks the `redirect` hooks again, even for the page shown.
        allowed = null;
        await enter(url, kind, true, event.signal, isRefresh);
      },
    });
  };

  const onEntryChange = (event: NavigationCurrentEntryChangeEvent): void => {
    const entry = getNavigation()?.currentEntry;
    const url = entry?.url;
    if (url === undefined || url === null) {
      return;
    }
    if (url === interceptedUrl) {
      interceptedUrl = null;
      return;
    }
    // Such as a fragment navigation, which the router leaves to the browser.
    const kind =
      event.navigationType === null ? undefined : kindOf(event.navigationType, event.from.index, entry?.index ?? 0);
    void report(enter(new URL(url), kind, false));
  };

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (bypass !== null || isUnloadAllowed) {
      return;
    }
    if ([...blockers].some((blocker) => blocker(null))) {
      event.preventDefault();
      isLeaveConfirmed = true;
    }
  };

  const syncUnloadListener = (): void => {
    if (starts > 0 && blockers.size > 0) {
      globalThis.addEventListener?.("beforeunload", onBeforeUnload);
    } else {
      globalThis.removeEventListener?.("beforeunload", onBeforeUnload);
    }
  };

  // Without the Navigation API, the page's own URL: every navigation then loads a new document.
  const currentUrl = (): URL | null => {
    const navigation = getNavigation();
    const url = navigation === undefined ? globalThis.location?.href : navigation.currentEntry?.url;
    return url === undefined || url === null ? null : new URL(url);
  };

  // Without the Navigation API, a fragment link is the one navigation that keeps the document.
  const onHashChange = (): void => {
    const url = currentUrl();
    if (url !== null) {
      void report(enter(url, undefined, false));
    }
  };

  const href = (to: string, target: TargetInput = {}): string => {
    const segments = table.segmentsOf.get(to) ?? parseTarget(to);
    const pathname = buildPathname(to, segments, target.params ?? {});
    // The route the URL opens, which decides its defaults: an optional param left out, such as in
    // `/list/:id?`, can open another route, such as `/list`. Without search values, no route is needed.
    const levels = target.search === undefined ? [] : (table.match(pathname)?.levels ?? []);
    const values =
      typeof target.search === "function"
        ? target.search(parseSearch(levels, readState().location?.searchParams ?? new URLSearchParams()))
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

  const readState = (): RouterState => {
    // Before `start()`, follow the current entry without notifying, so a first render can read it.
    const url = starts === 0 ? currentUrl() : null;
    if (url !== null) {
      updateLocation(url);
    }
    return state;
  };

  const router: Router<Routes> = {
    routes: options.routes,
    basePath,

    start() {
      const navigation = getNavigation();
      starts += 1;
      if (starts === 1) {
        if (navigation === undefined) {
          globalThis.addEventListener?.("hashchange", onHashChange);
        } else {
          navigation.addEventListener("navigate", onNavigate);
          navigation.addEventListener("currententrychange", onEntryChange);
        }
        syncUnloadListener();
        allowed = null;
        const url = currentUrl();
        if (url !== null) {
          void report(enter(url, undefined, true));
        }
      }
      let isStopped = false;
      return () => {
        if (isStopped) {
          return;
        }
        isStopped = true;
        starts -= 1;
        if (starts === 0) {
          if (navigation === undefined) {
            globalThis.removeEventListener?.("hashchange", onHashChange);
          } else {
            navigation.removeEventListener("navigate", onNavigate);
            navigation.removeEventListener("currententrychange", onEntryChange);
          }
          syncUnloadListener();
          entering?.abort();
          entering = null;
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

    async navigate(to: string, target?: TargetInput) {
      const url = href(to, target);
      const navigation = getNavigation();
      if (navigation === undefined) {
        // The page unloads, so nothing is left to tell whether the navigation finished.
        if (target?.replace === true) {
          globalThis.location.replace(url);
        } else {
          globalThis.location.assign(url);
        }
        return new Promise<boolean>(() => {});
      }
      // "auto", as for a link, so a navigation to the page on screen replaces its entry instead of adding another.
      return settle(
        navigation.navigate(url, { history: target?.replace === true ? "replace" : "auto", state: target?.state }),
      );
    },

    async reload() {
      const navigation = getNavigation();
      if (navigation === undefined) {
        globalThis.location.reload();
        return new Promise<boolean>(() => {});
      }
      const info = {};
      softReloads.add(info);
      return settle(navigation.reload({ info }));
    },

    href: href as Router<Routes>["href"],

    preload(to: string, target?: TargetInput) {
      const url = new URL(href(to, target), currentUrl() ?? LOCAL_ORIGIN);
      const location = toLocation(url);
      const found = location === null ? null : table.match(location.pathname);
      if (location !== null && found !== null) {
        runPreloads(location, found, neverAborted());
        // Started now and kept for a navigation to this page; a level the page shares with the one on screen keeps
        // its result.
        for (const match of toMatches(found, location, state.matches)) {
          const slot = slotOf.get(match);
          if (slot !== undefined) {
            preloaded.set(`${match.pattern} ${pageOf(url)}`, slot);
            try {
              slot.read();
            } catch {
              // Thrown again where the data is read.
            }
          }
        }
      }
    },

    match(path) {
      if (!path.startsWith("/") || path.startsWith("//")) {
        return [];
      }
      const url = new URL(path, LOCAL_ORIGIN);
      const location = { url, pathname: url.pathname, searchParams: url.searchParams, hash: url.hash };
      return toMatches(table.match(url.pathname), location);
    },

    block(blocker) {
      // A wrapper, so the same function registered twice is removed once per call.
      const entry: Blocker = (destination) => blocker(destination);
      blockers.add(entry);
      syncUnloadListener();
      return () => {
        blockers.delete(entry);
        syncUnloadListener();
        if (blockers.size === 0 && state.blocked !== null) {
          setBlocked(null);
        }
      };
    },
  } as Router<Routes>;

  return router;
}

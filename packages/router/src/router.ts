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
  Route,
  RouteMatch,
  RouteOptions,
  Router,
  RouterListener,
  RouterLocation,
  RouterState,
  SearchValue,
} from "./types";

// A pathname as matching reads it: without a trailing slash, so `/users/` and `/users` are the same page.
const appPath = (pathname: string): string => (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname);

// The base URL `match()` parses an app-local path against; any origin works, since only the path is read.
const LOCAL_ORIGIN = "http://router.invalid";

/**
 * Defines a route. Patterns are made of static segments, `:name` params, optional `:name?` params, and a
 * trailing `*` that matches the rest of the path. A child's pattern is relative to its parent's.
 *
 * @param pattern - The route's pattern, starting with `/`.
 * @param options - Child routes, the search function, and adapter fields such as React's `component`.
 * @returns The route definition. Patterns are checked by {@link createRouter}.
 */
export function route<
  const P extends string,
  const Children extends readonly AnyRoute[] = [],
  Search extends object = Record<never, never>,
>(pattern: P, options: RouteOptions<Children, Search> = {}): Route<P, NoInfer<Children>, NoInfer<Search>> {
  return { pattern, options };
}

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
    throw new RouterError(
      "router.invalid_target",
      `Cannot build a URL for "${pattern}": the search value "${key}" is an object.`,
    );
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

// The search values a route chain reads from a query, each level's merged over its parents'.
const parseSearch = (levels: readonly Level[], query: URLSearchParams): Readonly<Record<string, unknown>> => {
  let search = {};
  for (const level of levels) {
    const parse = level.route.options.search;
    if (parse !== undefined) {
      search = { ...search, ...parse(new URLSearchParams(query)) };
    }
  }
  return search;
};

// Leaves out each key the route's search functions read the same without, such as a default value, so a
// page has one URL whether or not a link names its defaults.
const omitDefaults = (query: URLSearchParams, levels: readonly Level[]): void => {
  if (!levels.some((level) => level.route.options.search !== undefined)) {
    return;
  }
  try {
    const parsed = parseSearch(levels, query);
    for (const key of new Set(query.keys())) {
      const without = new URLSearchParams(query);
      without.delete(key);
      if (Object.hasOwn(parsed, key) && isEqual(parseSearch(levels, without), parsed)) {
        query.delete(key);
      }
    }
  } catch {
    // A search function that throws keeps every value; the page reading them shows the error.
  }
};

// The search values of each match, as computed or as the match it replaced last had them, readable without
// computing them, so the next state can share equal values even when a state in between never read them.
const knownSearch = new WeakMap<RouteMatch, object>();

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

  // `previous` is the chain shown before: values equal to its own are returned as its objects, so code
  // that depends on them, such as a React effect, runs again only when they change.
  const toMatches = (
    found: BranchMatch | null,
    searchParams: URLSearchParams,
    previous: readonly RouteMatch[] = [],
  ): readonly RouteMatch[] => {
    if (found === null) {
      return [];
    }
    const before = previous[0]?.params;
    const params = before !== undefined && isEqual(before, found.params) ? before : found.params;
    const searches: object[] = [];
    // Each level's search merges its parents', computed on first read so an error reaches the reader.
    const searchAt = (index: number): object => {
      for (let level = searches.length; level <= index; level += 1) {
        const parse = found.levels[level]?.route.options.search;
        const search = { ...searches[level - 1], ...parse?.(new URLSearchParams(searchParams)) };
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
      } as RouteMatch;
      const shown = previous[index];
      const known = shown?.pattern === level.pattern ? knownSearch.get(shown) : undefined;
      if (known !== undefined) {
        knownSearch.set(match, known);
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

  // Returns whether the state changed.
  const updateLocation = (url: URL): boolean => {
    if (state.location?.url.href === url.href) {
      return false;
    }
    const location = toLocation(url);
    const matches =
      location === null ? [] : toMatches(table.match(location.pathname), location.searchParams, state.matches);
    state = { location, matches, blocked: null };
    return true;
  };

  const setLocation = (url: URL, kind?: NavigationKind): Promise<unknown> =>
    updateLocation(url) ? notify(kind) : Promise.resolve();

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
    const blocked: BlockedNavigation = {
      url,
      proceed() {
        if (state.blocked !== blocked) {
          return;
        }
        setBlocked(null);
        const info = {};
        bypass = info;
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

  // Whether the router handles a navigation in this document; the browser loads a new one for any other.
  const isInterceptable = (event: NavigateEvent, url: URL): boolean => {
    if (!event.canIntercept || event.formData !== null || event.navigationType === "reload") {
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
        await setLocation(url, kind);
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
    void report(setLocation(new URL(url), kind));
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
      void report(setLocation(url));
    }
  };

  const href = (to: string, target: TargetInput = {}): string => {
    const segments = table.segmentsOf.get(to) ?? parseTarget(to);
    const pathname = buildPathname(to, segments, target.params ?? {});
    const levels = table.levelsOf.get(to) ?? [];
    const values =
      typeof target.search === "function"
        ? target.search(parseSearch(levels, readState().location?.searchParams ?? new URLSearchParams()))
        : target.search;
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(values ?? {})) {
      appendSearch(search, key, value, to);
    }
    omitDefaults(search, levels);
    const query = search.size > 0 ? `?${search}` : "";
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
        const url = currentUrl();
        if (url !== null) {
          void report(setLocation(url));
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
      return settle(
        navigation.navigate(url, { history: target?.replace === true ? "replace" : "push", state: target?.state }),
      );
    },

    href: href as Router<Routes>["href"],

    match(path) {
      if (!path.startsWith("/") || path.startsWith("//")) {
        return [];
      }
      const url = new URL(path, LOCAL_ORIGIN);
      return toMatches(table.match(url.pathname), url.searchParams);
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

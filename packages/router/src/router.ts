import { createBlocking } from "./blocking";
import { isEqual } from "./equal";
import { RouterError } from "./errors";
import { createInspector } from "./inspect";
import { setInternals } from "./internal";
import { createLoadCache } from "./loads";
import { compileRoutes, type BranchMatch, type Level } from "./match";
import { buildPathname, parsePattern } from "./pattern";
import { Redirect, type TargetInput } from "./route";
import { appendSearch, omitDefaults, parseSearch, readSearch } from "./search";
import type {
  AnyRoute,
  BlockedNavigation,
  CreateRouterOptions,
  NavigationKind,
  HookContext,
  RegisteredContext,
  RouteHooks,
  RouteMatch,
  Router,
  RouterListener,
  RouterLocation,
  RouterNavigation,
  RouterState,
} from "./types";

export { group, Redirect, redirect, route } from "./route";

const notImplemented = (): never => {
  throw new Error("not implemented");
};

// A pathname as matching reads it: without a trailing slash, so `/users/` and `/users` are the same page.
const appPath = (pathname: string): string => (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname);

// The base URL `match()` parses an app-local path against; any origin works, since only the path is read.
const LOCAL_ORIGIN = "http://router.invalid";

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
  // A context `Register` declares is required, unless `undefined` is one of its values.
  options: CreateRouterOptions<Routes> &
    (undefined extends RegisteredContext ? unknown : { readonly context: RegisteredContext }),
): Router<Routes> {
  const basePath = normalizeBasePath(options.basePath ?? "");
  const table = compileRoutes(options.routes);
  const getNavigation = (): RouterNavigation | undefined =>
    options.navigation ?? (globalThis as { navigation?: RouterNavigation }).navigation;

  const listeners = new Set<RouterListener>();
  let state: RouterState = { location: null, matches: [], pending: null, background: null, blocked: null };
  let starts = 0;
  // The URL of the navigation being intercepted, whose handler sets the state, so the entry change it
  // causes does not set it a second time without waiting for listeners.
  let interceptedUrl: string | null = null;
  // The page, a URL without its fragment, whose guards let it through, so its routes may show.
  let allowed: string | null = null;
  // Whether the state hides the routes of its URL until their guards answer.
  let isHidden = false;
  // The entry whose hooks are running, aborted when another starts.
  let entering: AbortController | null = null;
  // The `info` of each reload `reload()` started, and of its replay past the blockers: the router handles those
  // in the document, while the browser's own reload, such as the user pressing F5, loads the page again.
  const softReloads = new WeakSet<object>();
  // The key of the history entry whose page the state shows, and its id, which a replace changes.
  let shownKey: string | undefined;
  let shownId: string | undefined;

  // The state of the current history entry, which the location of the page on screen carries.
  const entryState = (): unknown => getNavigation()?.currentEntry?.getState();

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
      state: state as RouterLocation["state"],
      key,
    };
  };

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

  const loads = createLoadCache(table, contextOf);

  // `previous` is the chain shown before: values equal to its own are returned as its objects, so code
  // that depends on them, such as a React effect, runs again only when they change.
  const toMatches = (
    found: BranchMatch | null,
    location: RouterLocation,
    previous: readonly RouteMatch[] = [],
    isRefresh = false,
    restored?: Parameters<typeof loads.slotFor>[5],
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
          return loads.read(match);
        },
        action: undefined,
      } as RouteMatch;
      const shown = previous[index];
      const isSame = shown?.pattern === level.pattern;
      const known = isSame ? knownSearch.get(shown) : undefined;
      if (known !== undefined) {
        knownSearch.set(match, known);
      }
      const slot = loads.slotFor(location, found, index, isSame ? shown : undefined, isRefresh, restored);
      if (slot !== undefined) {
        loads.bind(match, slot);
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

  const setBlocked = (blocked: BlockedNavigation | null): void => {
    state = { ...state, blocked };
    void report(notify());
  };

  const blocking = createBlocking({ blocked: () => state.blocked, setBlocked });

  // Returns whether the state changed. `isRefresh` builds the state again for a navigation to the page on
  // screen, so its routes load again.
  const updateLocation = (url: URL, isRefresh = false): boolean => {
    const navigation = getNavigation();
    const key = navigation?.currentEntry?.key ?? undefined;
    const id = navigation?.currentEntry?.id ?? undefined;
    // Another entry of the same URL, such as one a navigation with new state replaced, shows its own state.
    const isSame = state.location?.url.href === url.href && key === shownKey && id === shownId;
    if (isSame && !isHidden && !isRefresh) {
      return false;
    }
    const location = toLocation(url, entryState(), key ?? "");
    const found = location === null ? null : table.match(location.pathname);
    // A route with a `guard` shows only once the guard let its page through, so nothing it guards
    // renders first, not even before `start()`.
    const hide = found !== null && pageOf(url) !== allowed && found.levels.some((level) => hooksOf(level).guard);
    if (isSame && hide) {
      return false;
    }
    isHidden = hide;
    const isOtherEntry = key !== shownKey;
    const restored = isOtherEntry ? loads.restore(key) : undefined;
    const matches =
      location === null || hide
        ? []
        : toMatches(found, location, state.matches, isRefresh, isRefresh ? undefined : restored);
    loads.turn({
      previous: state.matches,
      next: matches,
      from: shownKey,
      isOtherEntry,
      isRefresh,
      restored,
      live: navigation === undefined ? undefined : () => new Set(navigation.entries().map((entry) => entry.key)),
    });
    shownKey = key;
    shownId = id;
    state = { location, matches, pending: null, background: null, blocked: null };
    return true;
  };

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
    const info = blocking.pass();
    void report(
      (async () => {
        try {
          await settle(navigation.navigate(target, { history: "replace", info }));
        } finally {
          blocking.release(info, true);
        }
      })(),
    );
  };

  // Shows a URL once its routes' guards let it through, parents first, and starts their preloads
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
    const location = toLocation(url, entryState(), getNavigation()?.currentEntry?.key ?? "");
    const found = location === null ? null : table.match(location.pathname);
    if (location !== null && found !== null) {
      if (pageOf(url) !== allowed) {
        for (const [index, level] of found.levels.entries()) {
          const { guard } = hooksOf(level);
          // Awaited only when there is a guard, so a route without one shows in the same task.
          let thrown: Redirect | null = null;
          if (guard !== undefined) {
            try {
              // The async wrapper turns a guard that throws synchronously into a rejection, so its redirect starts
              // after a microtask; see the package's AGENTS.md for WebKit.
              // oxlint-disable-next-line no-await-in-loop -- parents first, so a child's guard runs only once its parent let the page through
              await (async () => guard(contextOf(location, found, index, signal)))();
            } catch (error) {
              if (!(error instanceof Redirect)) {
                throw error;
              }
              thrown = error;
            }
          }
          // Checked before the target is built, so a redirect from a navigation the user already left fails nothing.
          if (signal.aborted) {
            return;
          }
          if (thrown !== null) {
            redirectTo(thrown.to instanceof URL ? sameOrigin(thrown.to) : href(thrown.to, thrown.options));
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
      // Starts the `load` hooks of the page on screen, before it renders, so no request waits for a component.
      loads.start(state.matches);
    }
    return isChanged ? notify(kind) : undefined;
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

  // Sends a held navigation again, with an `info` that passes the blockers.
  const replayOf = (
    event: NavigateEvent,
    url: URL,
    navigation: RouterNavigation,
  ): ((info: object) => Promise<boolean>) => {
    const { navigationType, destination } = event;
    const isSoftReload = isSoftReloadEvent(event);
    return async (info) => {
      if (isSoftReload) {
        softReloads.add(info);
      }
      return settle(
        navigationType === "traverse"
          ? navigation.traverseTo(destination.key, { info })
          : navigationType === "reload"
            ? navigation.reload({ info })
            : navigation.navigate(url.href, { history: navigationType, state: destination.getState(), info }),
      );
    };
  };

  // Without the Navigation API, the page's own URL: every navigation then loads a new document.
  const currentUrl = (): URL | null => {
    const navigation = getNavigation();
    const url = navigation === undefined ? globalThis.location?.href : navigation.currentEntry?.url;
    return url === undefined || url === null ? null : new URL(url);
  };

  const onNavigate = (event: NavigateEvent): void => {
    const navigation = getNavigation();
    if (navigation === undefined || event.hashChange || event.downloadRequest !== null) {
      return;
    }
    const url = new URL(event.destination.url);
    const isIntercepted = isInterceptable(event, url);
    if (blocking.check(event, url, isIntercepted, replayOf(event, url, navigation)) || !isIntercepted) {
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
        // A new navigation asks the guards again, even for the page shown.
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

  // Without the Navigation API, a fragment link is the one navigation that keeps the document.
  const onHashChange = (): void => {
    const url = currentUrl();
    if (url !== null) {
      void report(enter(url, undefined, false));
    }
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

  const href = (to: string, target: TargetInput = {}): string => {
    const segments = table.segmentsOf.get(to) ?? parseTarget(to);
    const params = typeof target.params === "function" ? notImplemented() : target.params;
    const pathname = buildPathname(to, segments, params ?? {});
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
        blocking.sync(true);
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
          blocking.sync(false);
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

    async navigate(to: string | URL, target?: TargetInput) {
      const url = to instanceof URL ? sameOrigin(to) : href(to, target);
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

    async invalidate(filter?: unknown) {
      if (filter !== undefined) {
        notImplemented();
      }
      loads.invalidate(state.matches);
      return router.reload();
    },

    href: href as Router<Routes>["href"],

    preload(to: string | URL, target?: TargetInput) {
      if (to instanceof URL) {
        notImplemented();
        return;
      }
      const url = new URL(href(to, target), currentUrl() ?? LOCAL_ORIGIN);
      const location = toLocation(url);
      const found = location === null ? null : table.match(location.pathname);
      if (location !== null && found !== null) {
        runPreloads(location, found, new AbortController().signal);
        // Started now and kept for a navigation to this page; a level the page shares with the one on screen keeps
        // its result.
        loads.preload(toMatches(found, location, state.matches), pageOf(url));
      }
    },

    match(path) {
      if (!path.startsWith("/") || path.startsWith("//")) {
        return [];
      }
      const url = new URL(path, LOCAL_ORIGIN);
      const location = {
        url,
        pathname: url.pathname,
        searchParams: url.searchParams,
        hash: url.hash,
        state: undefined,
        key: "",
      };
      return toMatches(table.match(url.pathname), location);
    },

    block: blocking.block,

    load: notImplemented,

    inspect: notImplemented,
  } as Router<Routes>;

  setInternals(router, {
    table,
    serialize: options.serialize ?? JSON,
    inspector: createInspector(),
    codec: notImplemented,
    render: () => null,
    snapshot: notImplemented,
  });

  return router;
}

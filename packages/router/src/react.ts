/**
 * React bindings: render the active route chain, link to routes, and read the active route.
 *
 * @packageDocumentation
 */

import {
  Component,
  createContext,
  createElement,
  lazy,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ComponentType,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
// Read through the namespace, so React 19.0 to 19.2, which lack `addTransitionType`, still load the module.
import * as React from "react";

import { isEqual } from "./equal";
import { RouterError } from "./errors";
import type {
  AnyRouter,
  BlockedNavigation,
  Blocker,
  NavigationKind,
  RegisteredRouter,
  RouteMatch,
  RoutePattern,
  RouterLocation,
  RouterState,
  RouteTarget,
  RouteData,
  RouteParams,
  RouteSearch,
  SearchUpdate,
  TargetOptions,
} from "./types";

declare module "./types" {
  // oxlint-disable-next-line typescript/no-unused-vars -- A merged declaration repeats the type params of the one it extends.
  interface RouteOptions<Children extends readonly AnyRoute[], Search extends object> {
    /** The component rendered for this route. A layout renders its active child with `<Outlet />`. */
    readonly component?: ComponentType;
    /**
     * Rendered in place of the route, and the routes below it without their own, when one of them throws while
     * rendering, such as a `load` that failed. It shows until the next navigation.
     */
    readonly errorComponent?: ComponentType<RouteErrorProps>;
  }
}

/** The props of a route's `errorComponent`. */
export interface RouteErrorProps {
  /** What was thrown. */
  readonly error: unknown;
  /** Loads the page again, as `router.reload()` does, and renders it in place of the error. */
  readonly retry: () => Promise<void>;
}

// Two contexts, so a component that only needs the router, such as one calling `useNavigate()`, does not
// render again on every navigation.
const RouterContext = createContext<AnyRouter | null>(null);
const StateContext = createContext<RouterState | null>(null);
// The location being rendered, `null` when none is; `undefined` outside a provider. Its own context, so only
// the components that show progress render again when a navigation starts.
const PendingContext = createContext<RouterLocation | null | undefined>(undefined);
// The index of the match the nearest route component renders; `-1` above the root route.
const LevelContext = createContext(-1);

const missingProvider = (caller: string): RouterError =>
  new RouterError("router.missing_provider", `${caller} must be rendered inside <RouterProvider>.`);

const useRouterContext = (caller: string): AnyRouter => {
  const router = useContext(RouterContext);
  if (router === null) {
    throw missingProvider(caller);
  }
  return router;
};

const useStateContext = (caller: string): RouterState => {
  const state = useContext(StateContext);
  if (state === null) {
    throw missingProvider(caller);
  }
  return state;
};

const renderLevel = (router: AnyRouter, state: RouterState, index: number): ReactNode => {
  const match = state.matches[index];
  if (match === undefined) {
    return null;
  }
  const { component = Outlet, errorComponent } = match.route.options;
  const element = elementOf(component);
  return createElement(
    LevelContext.Provider,
    { value: index },
    errorComponent === undefined
      ? element
      : createElement(RouteErrorBoundary, { router, location: state.location, fallback: errorComponent }, element),
  );
};

interface BoundaryProps {
  readonly router: AnyRouter;
  readonly location: RouterLocation | null;
  readonly fallback: ComponentType<RouteErrorProps>;
  readonly children?: ReactNode;
}

interface BoundaryState {
  readonly location: RouterLocation | null;
  readonly failure: { readonly error: unknown } | null;
}

// Forgets its error on every new location, so leaving a failed page shows the next one.
class RouteErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { location: this.props.location, failure: null };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { failure: { error } };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    return props.location === state.location ? null : { location: props.location, failure: null };
  }

  retry = async (): Promise<void> => {
    const { location, router } = this.props;
    // The router loads the page again, and its new location clears the error. A page without `load` keeps its
    // location, so the error is cleared here once the reload is done; a blocker or a newer navigation that
    // cancelled it leaves the error until the next one.
    if ((await router.reload()) && this.props.location === location) {
      this.setState({ failure: null });
    }
  };

  override render(): ReactNode {
    const { failure } = this.state;
    return failure === null
      ? this.props.children
      : createElement(this.props.fallback, { error: failure.error, retry: this.retry });
  }
}

// One element per component, so a navigation renders a route component again only when it reads the
// router state through a hook, not because the level above it rendered.
const elements = new WeakMap<ComponentType, ReactElement>();
const elementOf = (component: ComponentType): ReactElement => {
  let element = elements.get(component);
  if (element === undefined) {
    element = createElement(component);
    elements.set(component, element);
  }
  return element;
};

const addTransitionType = (React as { addTransitionType?: (type: string) => void }).addTransitionType;

// Names the navigation's transition, so a `<ViewTransition>` can animate a step back differently from a
// step forward. Called inside `startTransition`, as React requires.
const tagTransition = (kind: NavigationKind | undefined): void => {
  if (kind !== undefined) {
    addTransitionType?.(`navigation-${kind}`);
  }
};

interface PendingRender {
  readonly state: RouterState;
  readonly resolve: () => void;
}

interface FollowedState {
  readonly state: RouterState;
  readonly pendingLocation: RouterLocation | null;
}

// What a level shows: its data, or the error its `load` threw.
const shownData = (match: RouteMatch): unknown => {
  try {
    return match.data;
  } catch (error) {
    return error;
  }
};

// Whether a state shows the same routes with the same data as the one before, on the same pathname.
const isSamePage = (before: RouterState, after: RouterState): boolean =>
  before.location !== null &&
  before.location.pathname === after.location?.pathname &&
  before.matches.length === after.matches.length &&
  after.matches.every((match, index) => {
    const shown = before.matches[index];
    return shown?.route === match.route && shownData(shown) === shownData(match);
  });

/**
 * Follows a router's state. A location change renders in a transition, so a lazy route keeps the current
 * page on screen while it loads, and the navigation finishes once the new route has committed. A change that
 * keeps the page and its data, such as of a search value nothing loads from, renders at once instead.
 */
const useFollowedState = (router: AnyRouter): FollowedState => {
  // Paired with its router, so a new router never renders with the last one's state before its effect runs.
  const [current, setCurrent] = useState(() => ({ router, state: router.getState() }));
  const state = current.router === router ? current.state : router.getState();
  // Set at once when a navigation starts, and cleared by the transition that renders it, so it clears in the
  // same commit as the new route shows, and a newer navigation's location outlives an older one's commit.
  const [pendingAt, setPendingAt] = useState<{ router: AnyRouter; location: RouterLocation | null } | null>(null);
  const pendingLocation = pendingAt?.router === router ? pendingAt.location : null;
  const pending = useRef<PendingRender[]>([]);
  const seen = useRef(state);
  // The state on screen, which a lazy route still loading in a transition has not replaced yet.
  const committed = useRef(state);

  useEffect(() => {
    const unsubscribe = router.subscribe((next, kind) => {
      const isNewLocation = next.location !== seen.current.location;
      seen.current = next;
      if (!isNewLocation) {
        setCurrent({ router, state: next });
        return;
      }
      return new Promise<void>((resolve) => {
        pending.current.push({ state: next, resolve });
        if (isSamePage(committed.current, next)) {
          // Only search values or the hash changed and nothing loads, so nothing suspends: rendered at once, as an
          // input bound to the URL needs to keep what the user types and where the caret is.
          setCurrent({ router, state: next });
          return;
        }
        setPendingAt({ router, location: next.location });
        startTransition(() => {
          tagTransition(kind);
          setCurrent({ router, state: next });
          setPendingAt(null);
        });
      });
    });
    const stop = router.start();
    seen.current = router.getState();
    setCurrent({ router, state: seen.current });
    return () => {
      unsubscribe();
      stop();
      for (const render of pending.current.splice(0)) {
        render.resolve();
      }
    };
  }, [router]);

  useLayoutEffect(() => {
    committed.current = state;
    // React may skip a superseded transition, so a commit also finishes every navigation before it.
    const index = pending.current.findIndex((render) => render.state === state);
    for (const render of pending.current.splice(0, index + 1)) {
      render.resolve();
    }
  }, [state]);

  return { state, pendingLocation };
};

/** Props of {@link RouterProvider}. */
export interface RouterProviderProps {
  /** The router, from `createRouter`. */
  readonly router: AnyRouter;
  /**
   * Rendered in place of every route when one throws while rendering and no route above it has its own
   * `errorComponent`, until the next navigation.
   */
  readonly errorComponent?: ComponentType<RouteErrorProps> | undefined;
}

/**
 * Starts the router and renders its active route chain, from the root route's component down, each layout
 * rendering the next level with `<Outlet />`. Renders nothing when no route matches.
 */
export function RouterProvider({ router, errorComponent }: RouterProviderProps): ReactNode {
  const { state, pendingLocation } = useFollowedState(router);
  const routes = renderLevel(router, state, 0);
  return createElement(
    RouterContext.Provider,
    { value: router },
    createElement(
      PendingContext.Provider,
      { value: pendingLocation },
      createElement(
        StateContext.Provider,
        { value: state },
        errorComponent === undefined
          ? routes
          : createElement(RouteErrorBoundary, { router, location: state.location, fallback: errorComponent }, routes),
      ),
    ),
  );
}

/**
 * Renders the active child of the route whose component renders it, or nothing when the route is the leaf.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function Outlet(): ReactNode {
  const router = useRouterContext("<Outlet>");
  const state = useStateContext("<Outlet>");
  return renderLevel(router, state, useContext(LevelContext) + 1);
}

/** What {@link lazyRoute} returns, to spread into a route's options. */
export interface LazyRoute {
  /** The component, rendered once its module has loaded. */
  readonly component: ComponentType;
  /** Starts loading the module, such as when a link to the route is pointed at. */
  readonly preload: () => Promise<unknown>;
}

// When the app last reloaded for a missing module, so a module that is missing after the reload too is
// reported instead of reloading again.
const RELOADED_KEY = "codenhub-router:reloaded";
const RELOAD_WINDOW = 10_000;

// A module a deploy removed fails to import until the page loads again with the new build's HTML. Reloads at
// most once per window, and never without session storage to remember it, so a module that is broken rather
// than stale cannot reload the page in a loop.
const reloadForMissingModule = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY));
    if (Date.now() - last < RELOAD_WINDOW) {
      return false;
    }
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return false;
  }
  location.reload();
  return true;
};

/**
 * Splits a route's component into its own module, loaded when a navigation enters the route or a link to it
 * is pointed at, whichever comes first. When the module fails to load, as it does once a deploy has removed it,
 * the page reloads to fetch the new build, once; a module that fails again is thrown to the error boundary.
 *
 * @example
 * ```ts
 * route("/settings", { ...lazyRoute(() => import("./settings")) });
 * ```
 */
export function lazyRoute(importer: () => Promise<{ default: ComponentType }>): LazyRoute {
  let loading: Promise<{ default: ComponentType }> | undefined;
  const importOnce = async (): Promise<{ default: ComponentType }> => {
    try {
      return await importer();
    } catch (error) {
      // Forgotten, so a later attempt imports again.
      loading = undefined;
      throw error;
    }
  };
  // Shared by preload and the component.
  const load = (): Promise<{ default: ComponentType }> => (loading ??= importOnce());
  return {
    component: lazy(async () => {
      try {
        return await load();
      } catch (error) {
        if (reloadForMissingModule()) {
          // The page is going away; keep showing the current one until it does.
          return new Promise<never>(() => {});
        }
        throw error;
      }
    }),
    preload: load,
  };
}

/** What {@link useRoute} returns. Every value is URL-derived input. */
export interface ActiveRoute<P extends string> {
  /**
   * Percent-decoded params, as the routes' `params` parsed them; `*` holds the rest of the path still
   * percent-encoded.
   */
  readonly params: RouteParams<RegisteredRouter, P>;
  /** The search values of the route and its parents. */
  readonly search: RouteSearch<RegisteredRouter, P>;
  /**
   * What the route's `load` hook returned for this page, such as a promise to read with `use()`, or `undefined`
   * for a route without one. Throws the hook's error.
   */
  readonly data: RouteData<RegisteredRouter, P>;
  /**
   * Navigates to the current page with new search values: an object merged over the current ones, or a
   * function from the current ones to the next, such as `(search) => ({ ...search, page: search.page + 1 })`.
   * The page's params and fragment are kept. Called from a layout, it keeps the page below it too.
   *
   * @returns What `navigate` returns.
   */
  setSearch(update: SearchUpdate<RegisteredRouter, P>, options?: SearchOptions): Promise<boolean>;
}

/** Options of {@link ActiveRoute.setSearch}. */
export interface SearchOptions {
  /** Replaces the current history entry instead of adding one, such as for a filter typed letter by letter. */
  readonly replace?: boolean | undefined;
  /** State stored with the history entry. */
  readonly state?: unknown;
}

type Updater = (current: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;

const useActiveRoute = <P extends string>(pattern: P, caller: string): ActiveRoute<P> | null => {
  const router = useRouterContext(caller);
  const state = useStateContext(caller);
  const match = state.matches.findLast((candidate) => candidate.pattern === pattern);
  // A layout and its index route share a pattern, so the data is the deepest one's that has a `load` hook.
  const loaded =
    state.matches.findLast(
      (candidate) =>
        candidate.pattern === pattern && (candidate.route.options as { load?: unknown }).load !== undefined,
    ) ?? match;
  const leaf = state.matches.at(-1);
  const { location } = state;
  // `setSearch` reads the route as it is when called, so it keeps its identity across navigations, and an effect
  // that depends on it does not run again on every change it makes.
  // Updated before any layout effect runs, as a child's layout effect may call it before this one's would.
  const latest = useRef({ match, leaf, location });
  useInsertionEffect(() => {
    latest.current = { match, leaf, location };
  });
  const setSearch = useCallback<ActiveRoute<P>["setSearch"]>(
    (update, options) => {
      const { match, leaf, location } = latest.current;
      if (match === undefined || leaf === undefined || location === null) {
        return Promise.resolve(false);
      }
      const next = update as Updater | Readonly<Record<string, unknown>>;
      // The page shown is the leaf's, so its pattern and params are kept, whichever level asks.
      return (router.navigate as (to: string, target: object) => Promise<boolean>)(leaf.pattern, {
        ...options,
        params: leaf.params,
        hash: location.hash,
        search: (current: Readonly<Record<string, unknown>>) => {
          if (typeof next !== "function") {
            return { ...current, ...next };
          }
          // The function is typed by this route, so it gets this route's values, which a child may
          // override with another type; the values only routes below it read are kept as they are.
          const own = match.search;
          const result = next(own);
          // Keys keep their order in the URL; a key of this route the function leaves out is dropped.
          const kept = Object.entries(current).filter(
            ([key]) => !Object.hasOwn(own, key) || Object.hasOwn(result, key),
          );
          return Object.assign(Object.fromEntries(kept), result);
        },
      });
    },
    [router],
  );
  return useMemo(() => {
    if (match === undefined || leaf === undefined || location === null) {
      return null;
    }
    return {
      params: match.params as RouteParams<RegisteredRouter, P>,
      search: match.search as RouteSearch<RegisteredRouter, P>,
      // Read only when the component reads it, so a hook's error reaches the component that needs its data.
      get data() {
        return loaded?.data as RouteData<RegisteredRouter, P>;
      },
      setSearch,
    };
  }, [setSearch, match, loaded, leaf, location]);
};

/**
 * Reads a route of the active chain: the component's own route, or one of its parents.
 *
 * @param pattern - The route's full pattern, such as `"/users/:id"`.
 * @returns The route's params, search values, and data, and `setSearch`. The URL itself is
 *   `useRouterState().location`.
 * @throws {RouterError} `router.inactive_route` when the route is not active, which means the hook is
 *   called outside the components that route renders; use {@link useMatch} where that is expected.
 * @throws Whatever the route's search function throws.
 */
export function useRoute<P extends RoutePattern>(pattern: P): ActiveRoute<P> {
  const active = useActiveRoute(pattern, "useRoute()");
  if (active === null) {
    throw new RouterError("router.inactive_route", `useRoute("${pattern}") was called while that route is not active.`);
  }
  return active;
}

/**
 * Reads a route if it is active, such as to highlight a menu entry.
 *
 * @param pattern - The route's full pattern.
 * @returns What {@link useRoute} returns, or `null` when the route is not active.
 * @throws Whatever the route's search function throws.
 */
export function useMatch<P extends RoutePattern>(pattern: P): ActiveRoute<P> | null {
  return useActiveRoute(pattern, "useMatch()");
}

/**
 * Reads the router state: the current location and the active route chain, such as for breadcrumbs or a
 * document title built from route options. It follows the routes on screen, so it changes together with them.
 *
 * @returns The state: `location`, `matches` from the root route to the leaf, and the held navigation as `blocked`.
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function useRouterState(): RouterState {
  return useStateContext("useRouterState()");
}

/**
 * Reads where a navigation is going while its route renders, such as while a lazy route loads, so a page can
 * show its own progress. Most navigations render at once, so delay any indicator, such as with a CSS
 * `transition-delay`, to keep it from flashing.
 *
 * @returns The location being navigated to, or `null` when the route on screen is the current one.
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function usePendingLocation(): RouterLocation | null {
  const location = useContext(PendingContext);
  if (location === undefined) {
    throw missingProvider("usePendingLocation()");
  }
  return location;
}

/**
 * Returns the router `RouterProvider` was given, such as to call `invalidate()` after a save, or `href()` for a
 * value built outside a link. In a test, it is the router the test provided, not one a module created.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function useRouter(): RegisteredRouter {
  return useRouterContext("useRouter()") as RegisteredRouter;
}

/**
 * Returns the router's `navigate`.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function useNavigate(): RegisteredRouter["navigate"] {
  return useRouterContext("useNavigate()").navigate as RegisteredRouter["navigate"];
}

/**
 * Holds navigations away from the page while `when` is `true`, or while it returns `true` for a
 * destination, and returns the held navigation so the app can ask the user. Leaving the page shows the
 * browser's own prompt. Back and forward are held only when the browser allows it.
 *
 * @param when - Whether to hold navigations, or a function deciding per destination, `null` meaning the page is being left.
 * @returns The held navigation, with `proceed()` and `cancel()`, or `null`.
 */
export function useBlocker(when: boolean | Blocker): BlockedNavigation | null {
  const router = useRouterContext("useBlocker()");
  const state = useStateContext("useBlocker()");
  const latest = useRef(when);
  // The destination this blocker last held, which the router passes to `blocked` as the same object.
  const [held, setHeld] = useState<URL | null>(null);
  useLayoutEffect(() => {
    latest.current = when;
  });
  const isEnabled = when !== false;
  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    const unblock = router.block((destination) => {
      const current = latest.current;
      const isHeld = typeof current === "function" ? current(destination) : current;
      if (destination !== null) {
        setHeld(isHeld ? destination : null);
      }
      return isHeld;
    });
    return () => {
      unblock();
      setHeld(null);
    };
  }, [router, isEnabled]);
  // Another blocker's navigation is not this one's to decide on.
  return state.blocked !== null && state.blocked.url === held ? state.blocked : null;
}

type AnchorProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">;

/** Props of {@link Link}: a route, its params and search values, and the attributes of an `<a>`. */
export type LinkProps<P extends string> = AnchorProps &
  TargetOptions<RegisteredRouter, P> & {
    /** The route's full pattern, such as `"/users/:id"`. */
    readonly to: P;
    /** Replaces the current history entry instead of adding one. */
    readonly replace?: boolean | undefined;
    /** State stored with the history entry. */
    readonly state?: unknown;
  };

// The segments of a pathname as matching reads them: each decoded on its own, so an encoded slash stays
// inside its segment, and without a trailing slash.
const pageSegments = (pathname: string): string[] =>
  (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).split("/").map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });

// Whether the page at `inner` is `outer` or lies below it, segment by segment. The app's root contains
// every page, so a link to it would always be active; it is active only on the root itself.
const isWithin = (outer: string, inner: string, root: string): boolean => {
  const outerSegments = pageSegments(outer);
  const innerSegments = pageSegments(inner);
  if (isEqual(outerSegments, pageSegments(root))) {
    return isEqual(outerSegments, innerSegments);
  }
  return (
    outerSegments.length <= innerSegments.length &&
    outerSegments.every((segment, index) => segment === innerSegments[index])
  );
};

// Whether a link's search values are the current ones. Each is compared as the route's search functions
// read it, so a link to a default value, such as `tab: "profile"`, is current when the query leaves it out,
// and one to `tab: "posts"` is not; a key no search function reads is compared as the query has it.
const sameSearch = (
  router: AnyRouter,
  target: URL,
  matches: readonly RouteMatch[],
  current: URLSearchParams,
): boolean => {
  try {
    const path = target.pathname.slice(router.basePath.length) || "/";
    const parsed = router.match(`${path}${target.search}`).at(-1)?.search ?? {};
    const shown = matches.at(-1)?.search ?? {};
    // The href leaves out default values, so every value the route reads is compared, not only the query's.
    const keys = new Set([...Object.keys(parsed), ...target.searchParams.keys()]);
    return [...keys].every((key) =>
      Object.hasOwn(parsed, key)
        ? isEqual(parsed[key], shown[key])
        : isEqual(target.searchParams.getAll(key), current.getAll(key)),
    );
  } catch {
    // A search function that throws marks no link as current; the page reading it shows the error.
    return false;
  }
};

interface HrefInput {
  readonly router: AnyRouter;
  readonly to: string;
  readonly params: unknown;
  readonly search: unknown;
  readonly hash: string | undefined;
  readonly href: string;
}

// A link renders again on every navigation, and building its href runs the route's search functions once per
// search key to leave defaults out, so it is built again only when what it is built from changes. Search given
// as a function reads the current values, so it is built on every render.
const useHref = (
  router: AnyRouter,
  to: string,
  params: LinkProps<string>["params"],
  search: LinkProps<string>["search"],
  hash: string | undefined,
): string => {
  const last = useRef<HrefInput | null>(null);
  const cached = last.current;
  if (
    cached !== null &&
    typeof search !== "function" &&
    cached.router === router &&
    cached.to === to &&
    cached.hash === hash &&
    isEqual(cached.params, params) &&
    isEqual(cached.search, search)
  ) {
    return cached.href;
  }
  const href = router.href(to, { params, search, hash });
  last.current = { router, to, params, search, hash, href };
  return href;
};

// How long, in milliseconds, a mouse stays on a link before it preloads, as an intent to follow it.
const HOVER_DELAY = 50;

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey &&
  // A download never reaches the router, so the browser keeps it whatever `replace` says.
  !event.currentTarget.hasAttribute("download") &&
  (event.currentTarget.target === "" || event.currentTarget.target === "_self");

/**
 * An `<a>` to a route. The router intercepts the click as it does for any link, so a link opened in a new
 * tab or copied works as a plain one. Sets `aria-current="page"` while its pathname is the current one, and
 * `data-active` while the current page is that pathname or lies below it, such as to highlight a menu section.
 * Resting the mouse on it for 50 ms, touching it, or focusing it preloads the routes it leads to, once per href.
 *
 * @throws {RouterError} `router.invalid_target` when the href cannot be built, and `router.missing_provider`
 *   outside `RouterProvider`.
 */
export function Link<P extends RouteTarget>(props: LinkProps<P>): ReactNode {
  const { to, params, search, hash, replace, state, onClick, onFocus, onPointerEnter, onPointerLeave, ...anchor } =
    props as LinkProps<string>;
  const router = useRouterContext("<Link>");
  const { location, matches } = useStateContext("<Link>");
  const href = useHref(router, to, params, search, hash);
  const hasSearch = search !== undefined;
  // Matching the target again is the costly part, so it runs once per href and page shown, not on every render.
  const { isActive, isCurrent } = useMemo(() => {
    if (location === null) {
      return { isActive: false, isCurrent: false };
    }
    const target = new URL(href, location.url);
    const isWithinTarget =
      isWithin(target.pathname, location.url.pathname, router.basePath || "/") &&
      (!hasSearch || sameSearch(router, target, matches, location.searchParams));
    return {
      isActive: isWithinTarget,
      isCurrent: isWithinTarget && pageSegments(target.pathname).length === pageSegments(location.url.pathname).length,
    };
  }, [router, href, location, matches, hasSearch]);
  // Without `replace` or `state`, the browser's own navigation is the router's, so nothing is handled here.
  const isHandled = replace === true || state !== undefined;
  // Once per href, so moving the pointer over a link again does not run its routes' preloads again.
  const preloaded = useRef<string | null>(null);
  const preload = (): void => {
    if (preloaded.current !== href) {
      preloaded.current = href;
      router.preload(to, { params, search, hash });
    }
  };
  // A mouse passing over a link on its way elsewhere does not preload it: only one that stays on it.
  const hovering = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopHovering = (): void => {
    clearTimeout(hovering.current);
    hovering.current = undefined;
  };
  useEffect(() => stopHovering, []);
  return createElement("a", {
    "aria-current": isCurrent ? "page" : undefined,
    "data-active": isActive ? "" : undefined,
    ...anchor,
    href,
    // The user is about to follow the link: pointing at it, touching it, or reaching it with the keyboard.
    onPointerEnter(event: PointerEvent<HTMLAnchorElement>) {
      onPointerEnter?.(event);
      stopHovering();
      if (event.pointerType === "mouse") {
        hovering.current = setTimeout(preload, HOVER_DELAY);
      } else {
        preload();
      }
    },
    onPointerLeave(event: PointerEvent<HTMLAnchorElement>) {
      onPointerLeave?.(event);
      stopHovering();
    },
    onFocus(event: FocusEvent<HTMLAnchorElement>) {
      onFocus?.(event);
      preload();
    },
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      onClick?.(event);
      if (!isHandled || !isPlainClick(event)) {
        return;
      }
      event.preventDefault();
      void router.navigate(to, { params, search, hash, replace, state });
    },
  });
}

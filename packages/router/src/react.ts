/**
 * React bindings: render the active route chain, link to routes, and read the active route.
 *
 * @packageDocumentation
 */

import {
  Children,
  createContext,
  createElement,
  Fragment,
  isValidElement,
  startTransition,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ComponentType,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
// Read through the namespace, so React 19.0 to 19.2, which lack `addTransitionType`, still load the module.
import * as React from "react";

import { isEqual } from "./equal";
import { RouterError } from "./errors";
import type { PathParams } from "./pattern";
import { createRouter, route } from "./router";
import type {
  AnyRoute,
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
  RouteSearch,
  TargetOptions,
} from "./types";

declare module "./types" {
  // oxlint-disable-next-line typescript/no-unused-vars -- A merged declaration repeats the type params of the one it extends.
  interface RouteOptions<Children extends readonly AnyRoute[], Search extends object> {
    /** The component rendered for this route. A layout renders its active child with `<Outlet />`. */
    readonly component?: ComponentType;
  }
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
  new RouterError("router.missing_provider", `${caller} must be rendered inside <RouterProvider> or <Routes>.`);

const useRouter = (caller: string): AnyRouter => {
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

const renderLevel = (matches: readonly RouteMatch[], index: number): ReactNode => {
  const match = matches[index];
  if (match === undefined) {
    return null;
  }
  return createElement(LevelContext.Provider, { value: index }, elementOf(match.route.options.component ?? Outlet));
};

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

/**
 * Follows a router's state. A location change renders in a transition, so a lazy route keeps the current
 * page on screen while it loads, and the navigation finishes once the new route has committed.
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
}

/**
 * Starts the router and renders its active route chain, from the root route's component down, each layout
 * rendering the next level with `<Outlet />`. Renders nothing when no route matches.
 *
 * @throws {RouterError} `router.unsupported_browser` when the browser has no Navigation API.
 */
export function RouterProvider({ router }: RouterProviderProps): ReactNode {
  const { state, pendingLocation } = useFollowedState(router);
  return createElement(
    RouterContext.Provider,
    { value: router },
    createElement(
      PendingContext.Provider,
      { value: pendingLocation },
      createElement(StateContext.Provider, { value: state }, renderLevel(state.matches, 0)),
    ),
  );
}

/**
 * Renders the active child of the route whose component renders it, or nothing when the route is the leaf.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider` or `Routes`.
 */
export function Outlet(): ReactNode {
  const state = useStateContext("<Outlet>");
  return renderLevel(state.matches, useContext(LevelContext) + 1);
}

/** What {@link useRoute} returns. Every value is URL-derived input. */
export interface ActiveRoute<P extends string> {
  /** Percent-decoded params; `*` holds the rest of the path still percent-encoded. */
  readonly params: PathParams<P>;
  /** The search values of the route and its parents. */
  readonly search: RouteSearch<RegisteredRouter, P>;
  /** The pathname with `basePath` removed. */
  readonly pathname: string;
  /** The fragment, including `#`, or `""`. */
  readonly hash: string;
}

const useActiveRoute = <P extends string>(pattern: P, caller: string): ActiveRoute<P> | null => {
  const state = useStateContext(caller);
  const match = state.matches.findLast((candidate) => candidate.pattern === pattern);
  const { location } = state;
  return useMemo(() => {
    if (match === undefined || location === null) {
      return null;
    }
    return {
      params: match.params as PathParams<P>,
      search: match.search as RouteSearch<RegisteredRouter, P>,
      pathname: location.pathname,
      hash: location.hash,
    };
  }, [match, location]);
};

/**
 * Reads a route of the active chain: the component's own route, or one of its parents.
 *
 * @param pattern - The route's full pattern, such as `"/users/:id"`.
 * @returns The route's params and search values, and the current pathname and hash.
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
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider` or `Routes`.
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
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider` or `Routes`.
 */
export function usePendingLocation(): RouterLocation | null {
  const location = useContext(PendingContext);
  if (location === undefined) {
    throw missingProvider("usePendingLocation()");
  }
  return location;
}

/**
 * Returns the router's `navigate`.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider` or `Routes`.
 */
export function useNavigate(): RegisteredRouter["navigate"] {
  return useRouter("useNavigate()").navigate as RegisteredRouter["navigate"];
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
  const router = useRouter("useBlocker()");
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

const samePage = (a: string, b: string): boolean => isEqual(pageSegments(a), pageSegments(b));

// Whether the search values a link names are the current ones. Each is compared as the route's search
// functions read it, so a link to a default value, such as `tab: "profile"`, is current when the query
// leaves it out; a key no search function reads is compared as the query has it.
const sameSearch = (
  router: AnyRouter,
  target: URL,
  matches: readonly RouteMatch[],
  current: URLSearchParams,
): boolean => {
  const keys = new Set(target.searchParams.keys());
  if (keys.size === 0) {
    return true;
  }
  try {
    const path = target.pathname.slice(router.basePath.length) || "/";
    const parsed = router.match(`${path}${target.search}`).at(-1)?.search ?? {};
    const shown = matches.at(-1)?.search ?? {};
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
 * tab or copied works as a plain one. Sets `aria-current="page"` while its pathname is the current one.
 *
 * @throws {RouterError} `router.invalid_target` when the href cannot be built, and `router.missing_provider`
 *   outside `RouterProvider` or `Routes`.
 */
export function Link<P extends RouteTarget>(props: LinkProps<P>): ReactNode {
  const { to, params, search, hash, replace, state, onClick, ...anchor } = props as LinkProps<string>;
  const router = useRouter("<Link>");
  const { location, matches } = useStateContext("<Link>");
  const href = router.href(to, { params, search, hash });
  const target = location === null ? null : new URL(href, location.url);
  const isCurrent =
    location !== null &&
    target !== null &&
    samePage(target.pathname, location.url.pathname) &&
    (search === undefined || sameSearch(router, target, matches, location.searchParams));
  // Without `replace` or `state`, the browser's own navigation is the router's, so nothing is handled here.
  const isHandled = replace === true || state !== undefined;
  return createElement("a", {
    "aria-current": isCurrent ? "page" : undefined,
    ...anchor,
    href,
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

/** Props of {@link Route}. */
export interface RouteProps {
  /** The pattern, relative to the parent `<Route>`. */
  readonly path: string;
  /** The component rendered for this route. */
  readonly component?: ComponentType;
  /** Child `<Route>` elements. */
  readonly children?: ReactNode;
}

/**
 * Declares a route inside {@link Routes}. It renders nothing itself; `Routes` reads it.
 *
 * @throws {RouterError} `router.invalid_route` when rendered anywhere but inside `Routes` or another `Route`.
 */
export function Route(_props: RouteProps): ReactNode {
  throw new RouterError("router.invalid_route", "<Route> must be a child of <Routes> or of another <Route>.");
}

const collectRoutes = (children: ReactNode): AnyRoute[] =>
  Children.toArray(children).flatMap((child): AnyRoute[] => {
    if (!isValidElement(child)) {
      throw new RouterError("router.invalid_route", "<Routes> and <Route> may only hold <Route> elements.");
    }
    const element = child as ReactElement<RouteProps & { children?: ReactNode }>;
    if (element.type === Fragment) {
      return collectRoutes(element.props.children);
    }
    if (element.type !== Route) {
      throw new RouterError("router.invalid_route", "<Routes> and <Route> may only hold <Route> elements.");
    }
    const { path, component, children: nested } = element.props;
    const childRoutes = collectRoutes(nested);
    return [
      route(path, {
        ...(component === undefined ? {} : { component }),
        ...(childRoutes.length === 0 ? {} : { children: childRoutes }),
      }),
    ];
  });

const isSameTree = (a: readonly AnyRoute[], b: readonly AnyRoute[]): boolean =>
  a.length === b.length &&
  a.every((left, index) => {
    const right = b[index];
    return (
      right !== undefined &&
      left.pattern === right.pattern &&
      left.options.component === right.options.component &&
      isSameTree(left.options.children ?? [], right.options.children ?? [])
    );
  });

/** Props of {@link Routes}. */
export interface RoutesProps {
  /**
   * The path the app lives under, such as `/app`.
   *
   * @defaultValue `""`, the whole origin
   */
  readonly basePath?: string;
  /** The `<Route>` elements. */
  readonly children?: ReactNode;
}

/**
 * Declares routes as JSX and renders them, as `RouterProvider` does for a router. These routes are not
 * typed: `Link` and the hooks accept any pattern. The router is created again when the routes change.
 *
 * @throws {RouterError} `router.invalid_route` when a route is not valid, as `createRouter` checks, or a
 *   child is not a `<Route>`.
 */
export function Routes({ basePath = "", children }: RoutesProps): ReactNode {
  const routes = collectRoutes(children);
  const current = useRef<{ routes: AnyRoute[]; basePath: string; router: AnyRouter } | null>(null);
  if (
    current.current === null ||
    current.current.basePath !== basePath ||
    !isSameTree(current.current.routes, routes)
  ) {
    current.current = { routes, basePath, router: createRouter({ routes, basePath }) };
  }
  return createElement(RouterProvider, { router: current.current.router });
}

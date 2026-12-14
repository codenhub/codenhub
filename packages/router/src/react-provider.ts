// RouterProvider, Routes, and Outlet: following the router's state in React and rendering its route chain.
import {
  Component,
  createElement,
  startTransition,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from "react";
// Read through the namespace, so React 19.0 to 19.2, which lack `addTransitionType`, still load the module.
import * as React from "react";

import {
  LevelContext,
  PendingContext,
  RouterContext,
  StateContext,
  useRouterContext,
  useStateContext,
} from "./react-context";
import type { OutletProps, RouteErrorProps, RouterProviderProps, RoutesProps } from "./react-types";
import type { AnyRouter, NavigationKind, RouteMatch, RouterLocation, RouterState } from "./types";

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
 * Renders a route chain: the current one, or a view such as `useRouterState().background` behind a modal. Hooks
 * inside it read its chain.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function Routes(props: RoutesProps): ReactNode {
  void props;
  throw new Error("not implemented");
}

/**
 * Renders the active child of the route whose component renders it, or nothing when the route is the leaf. With
 * `name`, renders the named slot the levels below provide instead.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function Outlet(props: OutletProps = {}): ReactNode {
  const router = useRouterContext("<Outlet>");
  const state = useStateContext("<Outlet>");
  const level = useContext(LevelContext);
  if (props.name !== undefined) {
    throw new Error("not implemented");
  }
  return renderLevel(router, state, level + 1);
}

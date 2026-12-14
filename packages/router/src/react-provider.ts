// RouterProvider, Routes, and Outlet: following the router's state in React and rendering its route chains, with the
// pending and error fallbacks, the route announcer, and the scripts that carry a server render to the browser.
import {
  Component,
  createElement,
  Fragment,
  startTransition,
  Suspense,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
// Read through the namespace, so React 19.0 to 19.2, which lack `addTransitionType`, still load the module.
import * as React from "react";

import { loadEntry, scriptBody, stateEntry } from "./hydration";
import { getInternals, type RenderSnapshot, type SlotView } from "./internal";
import {
  LevelContext,
  PathnameContext,
  PendingContext,
  PendingPathContext,
  RouterContext,
  StateContext,
  useRouterContext,
  useStateContext,
  useViewContext,
  ViewContext,
  type PendingPathStore,
} from "./react-context";
import type { OutletProps, RouteErrorProps, RouterProviderProps, RoutesProps } from "./react-types";
import type {
  AnyRouter,
  BlockedNavigation,
  NavigationKind,
  PendingNavigation,
  RouteMatch,
  RouterLocation,
  RouterState,
  RouteView,
} from "./types";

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

// Forgets its error on every new location, so leaving a failed page shows the next one. A navigation that is only
// pending keeps the location, so it keeps the error too.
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

// A level's element inside its pending fallback, then its error boundary, so the boundary also catches what
// the fallback throws.
const withFallbacks = (
  router: AnyRouter,
  location: RouterLocation,
  match: RouteMatch,
  element: ReactElement,
  isRoute: boolean,
): ReactNode => {
  const { errorComponent, pendingComponent } = match.route.options;
  let suspended = element;
  if (isRoute && pendingComponent !== undefined) {
    // Siblings at the same depth need distinct boundaries. A change of params on the same route keeps its page.
    const level = getInternals(router)
      .table.levelsOf(match.pattern)
      .find((level) => level.route === match.route);
    suspended = createElement(Suspense, { key: level?.id, fallback: elementOf(pendingComponent) }, element);
  }
  return errorComponent === undefined
    ? suspended
    : createElement(RouteErrorBoundary, { router, location, fallback: errorComponent }, suspended);
};

const renderLevel = (router: AnyRouter, view: RouteView | null, index: number): ReactNode => {
  const match = view?.matches[index];
  if (view === null || match === undefined) {
    return null;
  }
  const { component = Outlet } = match.route.options;
  return createElement(
    LevelContext.Provider,
    { value: index },
    withFallbacks(router, view.location, match, elementOf(component), true),
  );
};

// The named slot an `<Outlet name>` at `level` shows: the deepest level's, up to the outlet's own.
const renderSlot = (router: AnyRouter, view: RouteView | null, level: number, name: string): ReactNode => {
  if (view === null) {
    return null;
  }
  for (let index = view.matches.length - 1; index >= Math.max(level, 0); index -= 1) {
    const match = view.matches[index];
    const outlets = match?.route.options.outlets;
    const slot = outlets !== undefined && Object.hasOwn(outlets, name) ? outlets[name] : undefined;
    if (match !== undefined && slot !== undefined) {
      return createElement(
        LevelContext.Provider,
        { value: index },
        withFallbacks(router, view.location, match, elementOf(slot), false),
      );
    }
  }
  return null;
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

// A router state the provider rendered, paired with its router, so a new router never renders with the last
// one's state before its effect runs.
interface Followed {
  readonly router: AnyRouter;
  readonly state: RouterState;
}

// What the router shows while a navigation is under way, rendered at once over the page on screen.
interface Overlay {
  readonly router: AnyRouter;
  readonly pending: PendingNavigation | null;
  readonly blocked: BlockedNavigation | null;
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

// Whether only what shows progress changed: a navigation started, was blocked, or was released.
const isOverlayOnly = (before: RouterState, after: RouterState): boolean =>
  after.location === before.location &&
  after.matches === before.matches &&
  after.background === before.background &&
  (after.pending !== before.pending || after.blocked !== before.blocked);

/**
 * Follows a router's state. A new page renders in a transition, so a route still loading keeps the current page on
 * screen, and the navigation finishes once React has committed the new page. A change that keeps the page and its
 * data, such as of a search value nothing loads from, renders at once instead, as does a navigation starting or being
 * blocked, which shows over the page on screen and never renders a page that is still loading.
 */
const useFollowedState = (router: AnyRouter): RouterState => {
  const [shown, setShown] = useState<Followed>(() => ({ router, state: router.getState() }));
  const page = shown.router === router ? shown.state : router.getState();
  // Cleared by the transition that renders the next page, so pending clears in the same commit as the page shows,
  // and a newer navigation's pending outlives an older one's commit.
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const over = overlay?.router === router ? overlay : null;
  const state = useMemo(
    () =>
      over === null || (over.pending === page.pending && over.blocked === page.blocked)
        ? page
        : { ...page, pending: over.pending, blocked: over.blocked },
    [page, over],
  );
  const renders = useRef<PendingRender[]>([]);
  const seen = useRef(page);
  // The page on screen, which a route still loading in a transition has not replaced yet.
  const committed = useRef(page);

  useEffect(() => {
    const follow = (next: RouterState, kind: NavigationKind | undefined): Promise<void> | undefined => {
      const before = seen.current;
      seen.current = next;
      if (isOverlayOnly(before, next)) {
        setOverlay({ router, pending: next.pending, blocked: next.blocked });
        return undefined;
      }
      return new Promise<void>((resolve) => {
        renders.current.push({ state: next, resolve });
        if (isSamePage(committed.current, next)) {
          // Only search values or the hash changed and nothing loads, so nothing suspends: rendered at once, as an
          // input bound to the URL needs to keep what the user types and where the caret is.
          setShown({ router, state: next });
          setOverlay(null);
          return;
        }
        startTransition(() => {
          tagTransition(kind);
          setShown({ router, state: next });
          setOverlay(null);
        });
      });
    };
    const unsubscribe = router.subscribe(follow);
    const stop = router.start();
    // Starting can change the state without a notification, such as by adopting a server render.
    const started = router.getState();
    if (started !== seen.current) {
      void follow(started, undefined);
    }
    return () => {
      unsubscribe();
      stop();
      for (const render of renders.current.splice(0)) {
        render.resolve();
      }
    };
  }, [router]);

  useLayoutEffect(() => {
    committed.current = page;
    // React may skip a superseded transition, so a commit also finishes every navigation before it.
    const index = renders.current.findIndex((render) => render.state === page);
    for (const render of renders.current.splice(0, index + 1)) {
      render.resolve();
    }
    // Per render of a notification, not per state: a reload can commit the state already on screen.
  }, [shown, page]);

  return state;
};

// The segments of a pathname as links compare them: each decoded on its own, without a trailing slash.
const pathKey = (pathname: string): string =>
  JSON.stringify(
    (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).split("/").map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    }),
  );

interface PendingPaths extends PendingPathStore {
  /** Sets the pending pathname the provider rendered, waking the listeners of the old and the new one. */
  set(pathname: string | null): void;
}

const createPendingPaths = (): PendingPaths => {
  let current: string | null = null;
  const listeners = new Map<string, Set<() => void>>();
  return {
    isPending: (pathname) => current !== null && pathKey(pathname) === current,
    subscribe(pathname, listener) {
      const key = pathKey(pathname);
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(key) === set) {
          listeners.delete(key);
        }
      };
    },
    set(pathname) {
      const next = pathname === null ? null : pathKey(pathname);
      const previous = current;
      if (next === previous) {
        return;
      }
      current = next;
      for (const key of [previous, next]) {
        for (const listener of key === null ? [] : [...(listeners.get(key) ?? [])]) {
          listener();
        }
      }
    },
  };
};

// Hidden from sight but read by screen readers.
const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  width: "1px",
  height: "1px",
  padding: 0,
  margin: "-1px",
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

const pageText = (state: RouterState): string =>
  document.title.trim() || document.querySelector("h1")?.textContent?.trim() || (state.location?.pathname ?? "");

interface AnnouncerProps {
  readonly state: RouterState;
  readonly announce: ((state: RouterState) => string) | undefined;
}

// Announces a new page after it painted: a new pathname or leaf route, never a change of search values or the
// fragment, nor the first page, whose load the screen reader announces itself.
function Announcer({ state, announce }: AnnouncerProps): ReactNode {
  const [text, setText] = useState("");
  const latest = useRef({ state, announce });
  const shown = useRef<{ readonly pathname: string | undefined; readonly leaf: unknown } | null>(null);
  const pathname = state.location?.pathname;
  const leaf = state.matches.at(-1)?.route;

  useLayoutEffect(() => {
    latest.current = { state, announce };
  });

  useEffect(() => {
    const before = shown.current;
    shown.current = { pathname, leaf };
    // The first page, the first page again once its guards let it show, and StrictMode running the effect again.
    if (
      before === null ||
      pathname === undefined ||
      (before.pathname === pathname && (before.leaf === undefined || before.leaf === leaf))
    ) {
      return undefined;
    }
    // Cleared first, so the same text twice is still announced.
    setText("");
    const frame = requestAnimationFrame(() => {
      const current = latest.current;
      setText(current.announce === undefined ? pageText(current.state) : current.announce(current.state));
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, leaf]);

  return createElement("div", { "aria-live": "polite", "aria-atomic": "true", style: VISUALLY_HIDDEN }, text);
}

// A promise that never settles: what the hydrating browser waits on, so React keeps the server's scripts as they are.
const NEVER = new Promise<never>(() => {});
const subscribeNothing = (): (() => void) => () => {};
const onClient = (): boolean => false;
const onServer = (): boolean => true;

const stateScripts = new WeakMap<RenderSnapshot, string>();
const loadScripts = new WeakMap<SlotView, Promise<string>>();

const stateScriptOf = (router: AnyRouter, render: RenderSnapshot): string => {
  let script = stateScripts.get(render);
  if (script === undefined) {
    script = scriptBody(stateEntry(render, getInternals(router).serialize));
    stateScripts.set(render, script);
  }
  return script;
};

// Fulfilled once the slot settled, with its success or failure record, so a rejected `load` still gets its script.
const loadScriptOf = (router: AnyRouter, render: RenderSnapshot, slot: SlotView): Promise<string> => {
  let script = loadScripts.get(slot);
  if (script === undefined) {
    const { serialize } = getInternals(router);
    script = (async () => scriptBody(await loadEntry(render.stream, slot, serialize)))();
    loadScripts.set(slot, script);
  }
  return script;
};

interface ScriptProps {
  readonly router: AnyRouter;
  readonly nonce: string | undefined;
}

function LoadScript({
  router,
  render,
  slot,
  nonce,
}: ScriptProps & { render: RenderSnapshot; slot: SlotView }): ReactNode {
  const body = use(loadScriptOf(router, render, slot));
  return createElement("script", { nonce, dangerouslySetInnerHTML: { __html: body } });
}

// On the server, the state script, then one script per `load` that returned a promise, each in its own boundary so
// it streams as its promise settles, whatever the route tree does with it. A hydrating browser suspends here for
// good, so React keeps the server's nodes and never runs or queues an entry again; a browser render shows nothing.
function HydrationScripts({ router, nonce }: ScriptProps): ReactNode {
  const isServerRender = useSyncExternalStore(subscribeNothing, onClient, onServer);
  if (!isServerRender) {
    return null;
  }
  const render = getInternals(router).render();
  if (render === null) {
    // A server render without `router.load` has nothing to send; in a document, this is hydration.
    return typeof document === "undefined" ? null : use(NEVER);
  }
  return [
    createElement("script", {
      key: "state",
      nonce,
      dangerouslySetInnerHTML: { __html: stateScriptOf(router, render) },
    }),
    ...render.slots.flatMap((slot) =>
      slot === null || (!slot.isPromise() && slot.outcome() !== null)
        ? []
        : [
            createElement(
              Suspense,
              { key: slot.id, fallback: null },
              createElement(LoadScript, { router, render, slot, nonce }),
            ),
          ],
    ),
  ];
}

/**
 * Starts the router and renders its active route chain, from the root route's component down, each layout
 * rendering the next level with `<Outlet />`, or renders `children` instead. Renders nothing when no route matches.
 *
 * Navigations render in a transition, so a route's `pendingComponent` shows only while the route is new on screen;
 * a page already shown stays until the next one is ready. Announces each new page in a polite live region, and on a
 * server, writes the scripts that carry the render's state and its streamed `load` results to the browser.
 */
export function RouterProvider({
  router,
  errorComponent,
  pendingComponent,
  announce,
  nonce,
  children,
}: RouterProviderProps): ReactNode {
  const state = useFollowedState(router);
  const [paths] = useState(createPendingPaths);
  const pendingPathname = state.pending?.location.url.pathname ?? null;
  useLayoutEffect(() => paths.set(pendingPathname), [paths, pendingPathname]);
  // The same element on every render, so React never updates, and so never replaces, the server's scripts.
  const scripts = useMemo(
    () => createElement(Suspense, { fallback: null }, createElement(HydrationScripts, { router, nonce })),
    [router, nonce],
  );

  let tree: ReactNode;
  if (pendingComponent === undefined) {
    tree = children === undefined ? createElement(Routes) : children;
  } else {
    const fallback = elementOf(pendingComponent);
    // Nothing on screen yet while the first page's guards run.
    const isStarting = state.matches.length === 0 && state.pending !== null;
    tree = createElement(
      Suspense,
      { fallback },
      isStarting ? fallback : children === undefined ? createElement(Routes) : children,
    );
  }
  if (errorComponent !== undefined) {
    tree = createElement(RouteErrorBoundary, { router, location: state.location, fallback: errorComponent }, tree);
  }

  return createElement(
    Fragment,
    null,
    scripts,
    createElement(
      RouterContext.Provider,
      { value: router },
      createElement(
        StateContext.Provider,
        { value: state },
        createElement(
          PendingContext.Provider,
          { value: state.pending?.location ?? null },
          createElement(
            PathnameContext.Provider,
            { value: state.location?.url.pathname ?? null },
            createElement(
              PendingPathContext.Provider,
              { value: paths },
              tree,
              announce === false ? null : createElement(Announcer, { state, announce }),
            ),
          ),
        ),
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
  const router = useRouterContext("<Routes>");
  const state = useStateContext("<Routes>");
  const { view } = props;
  const chain =
    view === undefined ? (state.location === null ? null : { location: state.location, matches: state.matches }) : view;
  return createElement(ViewContext.Provider, { value: view ?? null }, renderLevel(router, chain, 0));
}

/**
 * Renders the active child of the route whose component renders it, or nothing when the route is the leaf. With
 * `name`, renders the named slot the levels below provide instead.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function Outlet(props: OutletProps = {}): ReactNode {
  const router = useRouterContext("<Outlet>");
  const view = useViewContext("<Outlet>");
  const level = useContext(LevelContext);
  return props.name === undefined ? renderLevel(router, view, level + 1) : renderSlot(router, view, level, props.name);
}

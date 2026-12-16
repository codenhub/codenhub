// RouterProvider, Routes, and Outlet: following the router's state in React and rendering its route chains, with the
// pending and error fallbacks, the route announcer, and the scripts that carry a server render to the browser.
import {
  Component,
  createContext,
  createElement,
  Fragment,
  startTransition,
  Suspense,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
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

import { isEqual } from "./equal";
import { browserError } from "./hydration";
import {
  getInternals,
  isThenable,
  type RenderSnapshot,
  type Serializer,
  type SlotOutcome,
  type SlotView,
} from "./internal";
import { componentOf } from "./react-component";
import {
  LevelContext,
  PageContext,
  PendingContext,
  RenderedStateContext,
  RouterContext,
  StateContext,
  usePageContext,
  useRouterContext,
  useViewContext,
  ViewContext,
  type RenderedState,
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
    return failure
      ? createElement(this.props.fallback, { error: failure.error, retry: this.retry })
      : this.props.children;
  }
}

const memo = <K extends WeakKey, V>(map: WeakMap<K, V>, key: K, create: () => V): V => {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
};

// One element per component, so a navigation renders a route component again only when it reads the
// router state through a hook, not because the level above it rendered.
const elements = new WeakMap<ComponentType, ReactElement>();
const elementOf = (component: ComponentType): ReactElement => memo(elements, component, () => createElement(component));

interface PendingClock {
  delay?: Promise<void>;
  minimum?: Promise<void>;
  // Set once the content has shown: a suspension after that is the page's own, not the navigation's.
  shown?: boolean;
}

interface Timing extends Pick<RouterProviderProps, "pendingMs" | "pendingMinMs"> {
  readonly transition?: PendingClock | undefined;
}

const TimingContext = /* @__PURE__ */ createContext<Timing>({});
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface PendingProps {
  readonly match?: RouteMatch;
  readonly component: ComponentType;
  readonly guarding?: boolean;
  readonly children?: ReactNode;
}

interface PlaceholderProps {
  readonly clock: PendingClock;
  readonly timing: Timing;
  readonly component: ComponentType;
  readonly renderContent: () => void;
}

function Placeholder({ clock, timing, component, renderContent }: PlaceholderProps): ReactNode {
  const server = useSyncExternalStore(subscribeNothing, onClient, onServer);
  const { pendingMs = 300, pendingMinMs = 400, transition } = timing;
  // React discards a suspended mount on retry. Keep the delay with the transition so retries and enclosing
  // fallbacks wait for the same timer, started by the closest route that suspended. Content that has shown keeps its
  // own, since the transition's was spent on the navigation that showed it.
  const start = transition && !clock.shown ? transition : clock;
  if (!server && (start.delay || pendingMs > 0)) {
    use((start.delay ??= wait(pendingMs)));
  }
  useLayoutEffect(() => {
    if (pendingMinMs > 0 && !clock.minimum) {
      clock.minimum = wait(pendingMinMs);
      // React retries only the component that suspended, such as one whose own state changed, so the content renders
      // again here to wait for the minimum.
      renderContent();
    }
  }, [clock, pendingMinMs, renderContent]);
  return elementOf(component);
}

// Retry the content only once the placeholder's minimum, measured from its commit, has passed.
function Content({ clock, children }: { readonly clock: PendingClock; readonly children?: ReactNode }): ReactNode {
  if (clock.minimum) {
    use(clock.minimum);
  }
  // Runs each time the content shows, including again after React hid it for a later suspension, so that suspension
  // waits its own delay and minimum instead of the spent ones.
  useLayoutEffect(() => {
    delete clock.delay;
    delete clock.minimum;
    clock.shown = true;
  }, [clock]);
  return children;
}

// During a transition let the delay of a route new on screen suspend the navigation itself, keeping the previous page.
// On the first page, and for a later suspension of content on screen, catch it here so only this slot is empty, even
// when a parent has its own pending component. Decided as the fallback shows: the content may have shown since the
// boundary last rendered.
function Fallback({ isRoute, ...props }: PlaceholderProps & { readonly isRoute: boolean }): ReactNode {
  const placeholder = createElement(Placeholder, props);
  return isRoute && props.timing.transition && !props.clock.shown
    ? placeholder
    : createElement(Suspense, { fallback: null }, placeholder);
}

const increment = (count: number): number => count + 1;

function PendingBoundary({ match, component, guarding, children }: PendingProps): ReactNode {
  const defaults = useContext(TimingContext);
  const { pendingMs = defaults.pendingMs, pendingMinMs = defaults.pendingMinMs } = match?.route.options ?? {};
  const [clock] = useState<PendingClock>({});
  const [, renderContent] = useReducer(increment, 0);
  const timing = { pendingMs, pendingMinMs, transition: defaults.transition };
  const fallback = createElement(Fallback, { clock, timing, component, renderContent, isRoute: match !== undefined });
  return createElement(Suspense, { fallback }, guarding ? fallback : createElement(Content, { clock }, children));
}

// How each `load` promise settled, never rejecting, for a server render to wait on.
const settlements = new WeakMap<PromiseLike<unknown>, Promise<SlotOutcome>>();
const settlementOf = (promise: PromiseLike<unknown>): Promise<SlotOutcome> =>
  memo(settlements, promise, async (): Promise<SlotOutcome> => {
    try {
      return { ok: true, value: await promise };
    } catch (error) {
      return { ok: false, error };
    }
  });

// The end of the levels a boundary after `after` answers for on the server: up to the next level with its own error
// or pending component, whose boundary streams on its own.
const gatedEnd = (matches: readonly RouteMatch[], after: number): number => {
  const next = matches.findIndex(
    (match, index) => index > after && (match.route.options.errorComponent || match.route.options.pendingComponent),
  );
  return next === -1 ? matches.length : next;
};

interface GateProps {
  readonly router: AnyRouter;
  readonly matches: readonly RouteMatch[];
  readonly from: number;
  readonly to: number;
  readonly fallback: ComponentType<RouteErrorProps>;
  readonly children?: ReactNode;
}

// The error reading a match's value throws, or `null`.
const failureOf = (read: () => unknown): { readonly error: unknown } | null => {
  try {
    read();
    return null;
  } catch (error) {
    return { error };
  }
};

// How a level's `load` failed, waiting on the server for a promise to settle, or `null`.
const loadFailureOf = (match: RouteMatch, isServerRender: boolean): { readonly error: unknown } | null => {
  if ((match.route.options as { load?: unknown }).load === undefined) {
    return null;
  }
  let data: unknown;
  const thrown = failureOf(() => (data = match.data));
  if (thrown) {
    return thrown;
  }
  const tagged = data as { readonly status?: unknown; readonly reason?: unknown } | undefined;
  if (isThenable(data) && tagged?.status === "rejected") {
    return { error: tagged.reason };
  }
  if (isThenable(data) && tagged?.status !== "fulfilled" && isServerRender) {
    // Outside any `try`: `use` throws to suspend.
    const outcome = use(settlementOf(data));
    return outcome.ok ? null : { error: outcome.error };
  }
  return null;
};

// React runs no error boundary on the server, so a search function, an action, or a `load` that failed would fail the
// whole render there. Before the levels a boundary answers for render, the server waits for their loads to settle and
// shows the boundary's error component for the first level whose search values, action, or load failed, and hydration
// renders the same from the seeded results. On a later navigation in the browser, a failure is left to the component
// that reads it and the boundary, so an unread failure shows nothing.
function LoadGate({ router, matches, from, to, fallback, children }: GateProps): ReactNode {
  const isServerRender = useSyncExternalStore(subscribeNothing, onClient, onServer);
  // The page hydrated keeps what the server showed once React renders it again for the browser.
  const [hydrated] = useState(() => (isServerRender ? matches : null));
  if (!isServerRender && matches !== hydrated) {
    return children;
  }
  for (const match of matches.slice(from, to)) {
    const failure =
      failureOf(() => match.search) ?? failureOf(() => match.action) ?? loadFailureOf(match, isServerRender);
    if (failure) {
      return createElement(fallback, {
        // The server shows what the browser will receive, never the error's own message.
        error: isServerRender ? browserError(failure.error) : failure.error,
        retry: async () => {
          await router.reload();
        },
      });
    }
  }
  return children;
}

// A level's element inside its pending fallback, then its error boundary, so the boundary also catches what
// the fallback throws. A slot answers only for its own level.
const withFallbacks = (
  router: AnyRouter,
  view: RouteView<AnyRouter>,
  index: number,
  element: ReactElement,
  isRoute: boolean,
): ReactNode => {
  const match = view.matches[index] as RouteMatch;
  const { location } = view;
  const { errorComponent, pendingComponent } = match.route.options;
  let suspended: ReactElement = errorComponent
    ? createElement(
        LoadGate,
        {
          router,
          matches: view.matches,
          from: index,
          to: isRoute ? gatedEnd(view.matches, index) : index + 1,
          fallback: errorComponent,
        },
        element,
      )
    : element;
  if (isRoute && pendingComponent) {
    // Siblings at the same depth need distinct boundaries. A change of params on the same route keeps its page.
    const level = getInternals(router)
      .table.levelsOf(match.pattern)
      .find((level) => level.route === match.route);
    suspended = createElement(PendingBoundary, { key: level?.id, match, component: pendingComponent }, suspended);
  }
  return errorComponent
    ? createElement(RouteErrorBoundary, { router, location, fallback: errorComponent }, suspended)
    : suspended;
};

// Throws while rendering, so an invalid route component reaches its route's error boundary, not the parent's.
function Rethrow({ error }: { readonly error: unknown }): never {
  throw error;
}

// The element of `value` checked as a component, or one that throws why it is not one.
const checkedElementOf = (value: unknown, what: string): ReactElement => {
  try {
    return elementOf(componentOf(value, what));
  } catch (error) {
    return createElement(Rethrow, { error });
  }
};

const renderMatch = (
  router: AnyRouter,
  view: RouteView<AnyRouter>,
  index: number,
  element: ReactElement,
  isRoute: boolean,
): ReactNode => createElement(LevelContext, { value: index }, withFallbacks(router, view, index, element, isRoute));

const renderLevel = (router: AnyRouter, view: RouteView<AnyRouter> | null, index: number): ReactNode => {
  const match = view?.matches[index];
  if (!view || !match) {
    return null;
  }
  const { component } = match.route.options;
  // A level whose own guard threw shows the error at its boundary, as a failed `load` does, even when its component
  // would read no data; the levels below it never render.
  const guardFailure = getInternals(router).guardError(match);
  let element: ReactElement;
  if (guardFailure) {
    element = createElement(Rethrow, { error: guardFailure.error });
  } else if (component === undefined) {
    element = elementOf(Outlet);
  } else {
    element = checkedElementOf(component, `The component of route "${match.pattern}"`);
  }
  return renderMatch(router, view, index, element, true);
};

// The named slot an `<Outlet name>` at `level` shows: the deepest level's, up to the outlet's own.
const renderSlot = (router: AnyRouter, view: RouteView<AnyRouter> | null, level: number, name: string): ReactNode => {
  if (!view) {
    return null;
  }
  for (let index = view.matches.length - 1; index >= Math.max(level, 0); index -= 1) {
    const match = view.matches[index];
    const outlets = match?.route.options.outlets;
    const slot = outlets && Object.hasOwn(outlets, name) ? outlets[name] : undefined;
    if (match && slot !== undefined) {
      const element = checkedElementOf(slot, `Outlet "${name}" of route "${match.pattern}"`);
      return renderMatch(router, view, index, element, false);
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
  readonly state: RouterState<AnyRouter>;
  readonly resolve: () => void;
}

// A router state the provider rendered, paired with its router, so a new router never renders with the last
// one's state before its effect runs.
interface Followed {
  readonly router: AnyRouter;
  readonly state: RouterState<AnyRouter>;
  readonly transition?: PendingClock | undefined;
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
const isSamePage = (before: RouterState<AnyRouter>, after: RouterState<AnyRouter>): boolean =>
  !!before.location &&
  before.location.pathname === after.location?.pathname &&
  before.matches.length === after.matches.length &&
  after.matches.every((match, index) => {
    const shown = before.matches[index];
    return shown?.route === match.route && shownData(shown) === shownData(match);
  });

// Whether only what shows progress changed: a navigation started, was blocked, or was released.
const isOverlayOnly = (before: RouterState<AnyRouter>, after: RouterState<AnyRouter>): boolean =>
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
const useFollowedState = (router: AnyRouter): Omit<Followed, "router"> & { readonly page: RouterState<AnyRouter> } => {
  const [shown, setShown] = useState<Followed>(() => ({ router, state: router.getState() }));
  const page = shown.router === router ? shown.state : router.getState();
  // Cleared by the transition that renders the next page, so pending clears in the same commit as the page shows,
  // and a newer navigation's pending outlives an older one's commit.
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const over = overlay?.router === router ? overlay : null;
  const state = useMemo(
    () =>
      !over || (over.pending === page.pending && over.blocked === page.blocked)
        ? page
        : { ...page, pending: over.pending, blocked: over.blocked },
    [page, over],
  );
  const renders = useRef<PendingRender[]>([]);
  const seen = useRef(page);
  // The page on screen, which a route still loading in a transition has not replaced yet.
  const committed = useRef(page);

  useEffect(() => {
    const follow = (next: RouterState<AnyRouter>, kind: NavigationKind | undefined): Promise<void> | undefined => {
      const before = seen.current;
      seen.current = next;
      if (isOverlayOnly(before, next)) {
        setOverlay({ router, pending: next.pending, blocked: next.blocked });
        return undefined;
      }
      return new Promise<void>((resolve) => {
        renders.current.push({ state: next, resolve });
        if (isSamePage(committed.current, next)) {
          // Only search values or the hash changed and nothing loads: rendered at once, as an input bound to the URL
          // needs to keep what the user types and where the caret is. A component that suspends on the new values
          // shows its pending fallback; `useDeferredValue` keeps its last content instead.
          setShown({ router, state: next });
          setOverlay(null);
          return;
        }
        startTransition(() => {
          tagTransition(kind);
          setShown({ router, state: next, transition: committed.current.matches.length ? {} : undefined });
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

  return { state, page, transition: shown.router === router ? shown.transition : undefined };
};

interface CommittedState extends RenderedState {
  /** Sets the state React committed, asking every link whether its marks changed. */
  set(state: RouterState<AnyRouter>): void;
}

const createCommittedState = (initial: RouterState<AnyRouter>): CommittedState => {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(state) {
      if (state === current) {
        return;
      }
      current = state;
      for (const listener of listeners) {
        listener();
      }
    },
  };
};

// Hidden from sight but read by screen readers.
const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

// The page's title when it differs from the last page's, since a title an app never changes names the site, not the
// page; otherwise its first `<h1>`, or the last one while a modal is open, since the modal renders after the page
// behind it; then its pathname.
const pageText = (state: RouterState<AnyRouter>, lastTitle: string): string => {
  const title = document.title.trim();
  const headings = document.querySelectorAll("h1");
  const heading = state.background ? headings[headings.length - 1] : headings[0];
  return (title !== lastTitle && title) || heading?.textContent?.trim() || (state.location?.pathname ?? "");
};

interface AnnouncerProps {
  readonly state: RouterState<AnyRouter>;
  readonly announce: ((state: RouterState<AnyRouter>) => string) | undefined;
}

// Announces a new page after it painted: a new pathname or leaf route, never a change of search values or the
// fragment, nor the first page, whose load the screen reader announces itself.
function Announcer({ state, announce }: AnnouncerProps): ReactNode {
  const [text, setText] = useState("");
  const latest = useRef({ state, announce });
  const shown = useRef<{ readonly pathname: string | undefined; readonly leaf: unknown } | null>(null);
  // The title of the page shown last, read once it painted.
  const lastTitle = useRef("");
  const pathname = state.location?.pathname;
  const leaf = state.matches.at(-1)?.route;

  useLayoutEffect(() => {
    latest.current = { state, announce };
  });

  useEffect(() => {
    const before = shown.current;
    shown.current = { pathname, leaf };
    if (before === null) {
      lastTitle.current = document.title.trim();
    }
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
      const title = lastTitle.current;
      lastTitle.current = document.title.trim();
      setText(current.announce === undefined ? pageText(current.state, title) : current.announce(current.state));
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, leaf]);

  return createElement("div", { "aria-live": "polite", "aria-atomic": "true", style: VISUALLY_HIDDEN }, text);
}

// A promise that never settles: what the hydrating browser waits on, so React keeps the server's scripts as they are.
const NEVER = /* @__PURE__ */ new Promise<never>(() => {});
const subscribeNothing = (): (() => void) => () => {};
const onClient = (): boolean => false;
const onServer = (): boolean => true;

const stateScripts = new WeakMap<RenderSnapshot, string>();
const loadScripts = new WeakMap<SlotView, Promise<string>>();

const scriptElement = (body: string, nonce: string | undefined, key?: string): ReactElement =>
  createElement("script", { ...(key && { key }), nonce, dangerouslySetInnerHTML: { __html: body } });

interface ScriptProps {
  readonly router: AnyRouter;
  readonly nonce: string | undefined;
}

function LoadScript({
  serialize,
  render,
  slot,
  nonce,
}: {
  readonly serialize: Serializer;
  readonly render: RenderSnapshot;
  readonly slot: SlotView;
  readonly nonce: string | undefined;
}): ReactNode {
  // Fulfilled once the slot settled, with its success or failure record, so a rejected `load` still gets its script.
  const body = use(memo(loadScripts, slot, () => render.scripts.load(render, slot, serialize)));
  return scriptElement(body, nonce);
}

// On the server, the state script, then one script per `load` that returned a promise, each in its own boundary so
// it streams as its promise settles, whatever the route tree does with it. A hydrating browser suspends here for
// good, so React keeps the server's nodes and never runs or queues an entry again; a browser render shows nothing.
// The script writers come with the render, which only `router.load` makes, so a browser bundle never carries them.
function HydrationScripts({ router, nonce }: ScriptProps): ReactNode {
  const isServerRender = useSyncExternalStore(subscribeNothing, onClient, onServer);
  if (!isServerRender) {
    return null;
  }
  const internals = getInternals(router);
  const render = internals.render();
  if (!render) {
    // A server render without `router.load` has nothing to send; in a document, this is hydration.
    return typeof document === "undefined" ? null : use(NEVER);
  }
  const { serialize } = internals;
  const { scripts } = render;
  return [
    scriptElement(
      memo(stateScripts, render, () => scripts.state(render, serialize)),
      nonce,
      "state",
    ),
    ...render.slots.flatMap((slot) =>
      !slot || !scripts.streams(slot)
        ? []
        : [
            createElement(
              Suspense,
              { key: slot.id, fallback: null },
              createElement(LoadScript, { serialize, render, slot, nonce }),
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
  pendingMs,
  pendingMinMs,
  announce,
  nonce,
  children,
}: RouterProviderProps): ReactNode {
  const { state, page, transition } = useFollowedState(router);
  const timing = useMemo(() => ({ pendingMs, pendingMinMs, transition }), [pendingMs, pendingMinMs, transition]);
  const [committed] = useState(() => createCommittedState(state));
  // Before paint: a link whose marks changed renders again in this commit.
  useLayoutEffect(() => committed.set(state), [committed, state]);
  // The same element on every render, so React never updates, and so never replaces, the server's scripts.
  const scripts = useMemo(
    () => createElement(Suspense, { fallback: null }, createElement(HydrationScripts, { router, nonce })),
    [router, nonce],
  );

  const routes = children === undefined ? createElement(Routes) : children;
  const content = errorComponent
    ? createElement(
        LoadGate,
        { router, matches: page.matches, from: 0, to: gatedEnd(page.matches, -1), fallback: errorComponent },
        routes,
      )
    : routes;
  let tree: ReactNode = content;
  if (pendingComponent) {
    tree = createElement(
      PendingBoundary,
      {
        component: pendingComponent,
        guarding: state.matches.length === 0 && !!state.pending,
      },
      content,
    );
  }
  if (errorComponent) {
    tree = createElement(RouteErrorBoundary, { router, location: state.location, fallback: errorComponent }, tree);
  }

  return createElement(
    Fragment,
    null,
    scripts,
    createElement(
      RouterContext,
      { value: router },
      createElement(
        StateContext,
        { value: state },
        createElement(
          PendingContext,
          { value: state.pending?.location ?? null },
          createElement(
            PageContext,
            { value: page },
            createElement(
              TimingContext,
              { value: timing },
              createElement(
                RenderedStateContext,
                { value: committed },
                tree,
                announce === false ? null : createElement(Announcer, { state, announce }),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/**
 * Renders a route chain: the current one, or a view such as `useRouterState().background` behind a modal.
 * `useRoute`, `useMatch`, `useSearchState`, and `<Outlet>` inside it read its chain; `useRouterState` and
 * `usePendingLocation` read the router's state.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function Routes(props: RoutesProps): ReactNode {
  const router = useRouterContext("<Routes>");
  const state = usePageContext("<Routes>");
  // The untyped view, so the chain is not a union of the registered routes' matches and untyped ones.
  const view: RouteView<AnyRouter> | null | undefined = props.view;
  const chain =
    view === undefined ? (state.location === null ? null : { location: state.location, matches: state.matches }) : view;
  const first = props.skipShared && chain && state.background ? sharedLength(router, chain, state.background) : 0;
  let tree = renderLevel(router, chain, first);
  // The skipped levels' boundaries are not rendered, so the closest one with an error component catches what the levels
  // below throw, as it would in the whole chain.
  const skipped = chain?.matches.slice(0, first) ?? [];
  const caughtBy = skipped.findLastIndex((match) => match.route.options.errorComponent);
  const errorComponent = skipped[caughtBy]?.route.options.errorComponent;
  if (chain && errorComponent) {
    const boundary = createElement(
      RouteErrorBoundary,
      { router, location: chain.location, fallback: errorComponent },
      tree,
    );
    tree = createElement(LevelContext, { value: caughtBy }, boundary);
  }
  return createElement(ViewContext, { value: view ?? null }, tree);
}

// How many levels from the root `chain` shares with `background`: the same route with the same values for the params
// its pattern names, which renders the same there.
const sharedLength = (router: AnyRouter, chain: RouteView<AnyRouter>, background: RouteView<AnyRouter>): number => {
  const { segmentsOf } = getInternals(router).table;
  const index = chain.matches.findIndex((match, index) => {
    const behind = background.matches[index];
    return (
      behind?.route !== match.route ||
      (segmentsOf.get(match.pattern) ?? []).some((segment) => {
        const key = segment.kind === "param" ? segment.name : segment.kind === "splat" ? "*" : null;
        return key !== null && !isEqual(match.params[key], behind.params[key]);
      })
    );
  });
  return index === -1 ? chain.matches.length : index;
};

/**
 * Renders the active child of the route whose component renders it, or nothing when the route is the leaf. With
 * `name`, renders the named slot the levels below provide instead.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function Outlet(props: OutletProps = {}): ReactNode {
  const caller = "<Outlet>";
  const router = useRouterContext(caller);
  const view = useViewContext(caller);
  const level = useContext(LevelContext);
  return props.name === undefined ? renderLevel(router, view, level + 1) : renderSlot(router, view, level, props.name);
}

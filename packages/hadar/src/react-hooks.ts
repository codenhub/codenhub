// The hooks that read the router and its state.
import {
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { RouterError } from "./errors";
import { report } from "./inspect";
import { getInternals } from "./internal";
import {
  LevelContext,
  type RenderedState,
  usePendingContext,
  useRenderedStateContext,
  useRouterContext,
  useStateContext,
  useViewContext,
} from "./react-context";
import type { ActiveRoute } from "./react-types";
import type {
  AnyRouter,
  BlockedNavigation,
  Blocker,
  RegisteredRouter,
  RouteAction,
  RouteData,
  RouteMatch,
  RouteParams,
  RoutePattern,
  RouterLocation,
  RouterState,
  RouteSearch,
  SearchValues,
} from "./types";

type Updater = (current: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;

const useActiveRoute = <P extends string>(pattern: P, caller: string): ActiveRoute<P> | null => {
  const router = useRouterContext(caller);
  const view = useViewContext(caller);
  const level = useContext(LevelContext);
  const find = (option?: "load" | "action", deepest = Infinity): RouteMatch | undefined =>
    view?.matches.findLast(
      (candidate, index) =>
        index <= deepest &&
        candidate.pattern === pattern &&
        (option === undefined ||
          (candidate.route.options as { load?: unknown; action?: unknown })[option] !== undefined),
    );
  const match = find();
  // A layout and its index route share a pattern. When both load, each reads its own: the data is the deepest
  // loading level at or above the caller's, or, for a caller outside them, the deepest loading level.
  const loaded = find("load", level) ?? find("load") ?? match;
  // The deepest action handles a submission independently of which level loads the page.
  const handler = find("action");
  const leaf = view?.matches.at(-1);
  const location = view?.location ?? null;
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
      if (!match || !leaf || !location) {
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
    if (!match || !leaf || !location) {
      return null;
    }
    return {
      params: match.params as RouteParams<RegisteredRouter, P>,
      search: match.search as RouteSearch<RegisteredRouter, P>,
      // Read only when the component reads it, so a hook's error reaches the component that needs its data.
      get data() {
        return loaded?.data as RouteData<RegisteredRouter, P>;
      },
      get action() {
        return handler?.action as RouteAction<RegisteredRouter, P>;
      },
      setSearch,
    };
  }, [setSearch, match, loaded, handler, leaf, location]);
};

/**
 * Reads a route of the active chain: the component's own route, or one of its parents.
 *
 * @param pattern - The route's full pattern, such as `"/users/:id"`, or a group name such as `"(auth)"`.
 * @returns The route's params, search values, data, action result, and `setSearch`. The URL itself is
 *   `useRouterState().location`.
 * @throws {RouterError} `router.inactive_route` when the route is not active, which means the hook is
 *   called outside the components that route renders; use {@link useMatch} where that is expected.
 * @throws Whatever the route's search function throws.
 */
export function useRoute<P extends RoutePattern>(pattern: P): ActiveRoute<P> {
  const router = useRouterContext("useRoute()");
  const active = useActiveRoute(pattern, "useRoute()");
  if (!active) {
    // A route declared inside a parent is read by its full pattern, so the parent's prefix is the likely slip.
    throw new RouterError(
      "router.inactive_route",
      getInternals(router).table.levelsOf(pattern).length === 0
        ? `useRoute("${pattern}") names no route; pass its full path, such as "/notes/:id".`
        : `useRoute("${pattern}") was called while that route is not active.`,
    );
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
 * Reads where a navigation is going while its guards run and its route renders, so a page can
 * show its own progress. Most navigations render at once, so delay any indicator, such as with a CSS
 * `transition-delay`, to keep it from flashing.
 *
 * @returns The location being navigated to, or `null` when the route on screen is the current one.
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function usePendingLocation(): RouterLocation | null {
  return usePendingContext("usePendingLocation()");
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
  const caller = "useBlocker()";
  const router = useRouterContext(caller);
  const state = useStateContext(caller);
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
      if (destination) {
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
  return state.blocked?.url === held ? state.blocked : null;
}

// Whether no navigation is under way: none waits on its guards, and React has committed the page the router stored.
const isSettled = (router: AnyRouter, rendered: RenderedState): boolean => {
  const state = router.getState();
  return state.pending === null && rendered.get().location === state.location;
};

const nextChange = (router: AnyRouter, rendered: RenderedState): Promise<void> =>
  new Promise((resolve) => {
    const stops: (() => void)[] = [];
    const done = (): void => {
      for (const stop of stops) {
        stop();
      }
      resolve();
    };
    stops.push(router.subscribe(done), rendered.subscribe(done));
  });

// Resolves once no navigation is under way. A navigation finishes in the microtasks after React commits its page, and a
// navigation started before then would cancel it, so the check runs again in a later task.
const untilSettled = async (router: AnyRouter, rendered: RenderedState): Promise<void> => {
  while (!isSettled(router, rendered)) {
    // oxlint-disable-next-line no-await-in-loop -- Each check needs the state the last change left.
    await nextChange(router, rendered);
    // oxlint-disable-next-line no-await-in-loop -- Each check needs the state the last change left.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

type SearchStateValue<P extends string, K extends keyof RouteSearch<RegisteredRouter, P>> = RouteSearch<
  RegisteredRouter,
  P
>[K];

/**
 * A search value of an active route as local state, such as for a search box: the setter updates the value at once
 * and writes the URL with a replace navigation after `debounce` milliseconds. A delayed write that comes due while a
 * navigation is under way waits until it is done, so it does not cancel it. While no write is pending, the value
 * follows the URL, such as after Back.
 *
 * @param pattern - The route's full pattern.
 * @param key - The search key.
 * @param options - `debounce`, in milliseconds. @defaultValue `0`
 * @returns The value and its setter, which takes a value or a function of the current one, and other search values of
 * the route to write in the same navigation, where `undefined` removes one; with `debounce`, the latest call's values
 * are written.
 * @throws {RouterError} `router.inactive_route` when the route is not active.
 */
export function useSearchState<P extends RoutePattern, K extends keyof RouteSearch<RegisteredRouter, P> & string>(
  pattern: P,
  key: K,
  options?: { readonly debounce?: number | undefined },
): [
  value: RouteSearch<RegisteredRouter, P>[K],
  setValue: (
    next: SearchStateValue<P, K> | ((current: RouteSearch<RegisteredRouter, P>[K]) => SearchStateValue<P, K>),
    extra?: SearchValues<RegisteredRouter, P>,
  ) => void,
] {
  type Value = SearchStateValue<P, K>;
  const router = useRouterContext("useSearchState()");
  const rendered = useRenderedStateContext("useSearchState()");
  const { search, setSearch } = useRoute(pattern);
  const parsed = search[key];
  const debounce = options?.debounce ?? 0;
  const field = useMemo(() => ({ pattern, key, setSearch }), [pattern, key, setSearch]);
  type Edit = {
    field: typeof field;
    value: Value;
    timer?: ReturnType<typeof setTimeout> | undefined;
    // Set once the write starts its navigation. Until then, it waits on its timer or on a navigation under way.
    sent?: boolean;
  };
  const [edit, setEdit] = useState<Edit | null>(null);
  // A second functional update in the same event must see the first, even before React renders it.
  const pending = useRef<Edit | null>(null);
  const latest = useRef(parsed);
  useInsertionEffect(() => {
    latest.current = parsed;
  }, [parsed]);
  // A passive effect, since React runs layout cleanups when a suspension hides the page, too, which would leave the
  // waiting write unable to retire its edit, so the value stopped following the URL.
  useEffect(
    () => () => {
      clearTimeout(pending.current?.timer);
      pending.current = null;
    },
    [field],
  );
  // Back or Forward lands on another entry, which the waiting write would replace with the value typed on the one
  // left; it is dropped instead, and the value follows the entry. It is dropped once Back starts, since a write
  // while its guards decide would cancel it, and a write waiting for a navigation that Back cancels is dropped too.
  useEffect(() => {
    const internals = getInternals(router);
    return router.subscribe((_state, committed) => {
      const kind = committed ?? internals.pendingKind();
      const waiting = pending.current;
      if ((kind === "back" || kind === "forward") && waiting && !waiting.sent) {
        clearTimeout(waiting.timer);
        pending.current = null;
        setEdit(null);
      }
    });
  }, [router]);

  const setValue = useCallback(
    (next: Value | ((current: Value) => Value), extra?: SearchValues<RegisteredRouter, P>) => {
      const previous = pending.current;
      const current = previous ? previous.value : latest.current;
      const value = typeof next === "function" ? (next as (current: Value) => Value)(current) : next;
      clearTimeout(previous?.timer);
      const write: Edit = { field, value };
      pending.current = write;
      setEdit(write);
      const commit = async (): Promise<void> => {
        try {
          // A write while a navigation is under way would cancel it. Once it is done, the write goes over the page it
          // showed, unless the edit was replaced or dropped, or its component unmounted, meanwhile.
          if (debounce > 0 && !isSettled(router, rendered)) {
            await untilSettled(router, rendered);
            if (pending.current !== write) {
              return;
            }
          }
          write.sent = true;
          // A computed property loses its key type. The setter takes the parsed type even for a custom parser.
          const update = { ...extra, [field.key]: value } as unknown as SearchValues<RegisteredRouter, P>;
          await field.setSearch(update, { replace: true });
        } catch (error) {
          report(error);
        } finally {
          // A navigation may finish after the user has typed again. Only its own edit can be retired.
          if (pending.current === write) {
            pending.current = null;
            setEdit(null);
          }
        }
      };
      if (debounce > 0) {
        write.timer = setTimeout(() => {
          write.timer = undefined;
          void commit();
        }, debounce);
      } else {
        void commit();
      }
    },
    [field, debounce, router, rendered],
  );
  return [edit?.field === field ? edit.value : parsed, setValue];
}

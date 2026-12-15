// The React contexts the provider sets, and the readers that fail with `router.missing_provider` outside it. Split
// so a component re-renders only for what it reads: the router never changes, the state changes per navigation, and
// links read only the pathnames, except one that sets `search`, a function `params`, or `matchSearch`, which reads
// the state.
import { createContext, useContext } from "react";

import { RouterError } from "./errors";
import type { AnyRouter, RouterLocation, RouterState, RouteView } from "./types";

/** The router `RouterProvider` was given. */
export const RouterContext = /* @__PURE__ */ createContext<AnyRouter | null>(null);

/** The router state the provider renders, which may trail the router's own during a transition. */
export const StateContext = /* @__PURE__ */ createContext<RouterState<AnyRouter> | null>(null);

/**
 * The location being navigated to while its route renders, `null` when none is; `undefined` outside a provider. Its
 * own context, so only the components that show progress render again when a navigation starts.
 */
export const PendingContext = /* @__PURE__ */ createContext<RouterLocation | null | undefined>(undefined);

/** The index of the match the nearest route component renders, in the chain of {@link ViewContext}; `-1` above the root. */
export const LevelContext = /* @__PURE__ */ createContext(-1);

/**
 * The chain `Routes` renders, so `Outlet`, `useRoute`, and `useMatch` inside a background view read its chain, never
 * the foreground's; `null` for the state's own chain.
 */
export const ViewContext = /* @__PURE__ */ createContext<RouteView<AnyRouter> | null>(null);

/**
 * The pathname, `basePath` included, of the page the provider renders, as the document's hrefs spell it, so a link
 * that compares only pathnames renders again only when it changes.
 */
export const PathnameContext = /* @__PURE__ */ createContext<string | null>(null);

/** Which pathnames a navigation is pending to, subscribed to per pathname, so only the links it concerns update. */
export interface PendingPathStore {
  /** Whether a navigation to `pathname` (as the document's hrefs spell it) is pending in the rendered snapshot. */
  isPending(pathname: string): boolean;
  /**
   * Calls `listener` when whether `pathname` is pending changes.
   *
   * @returns A function that stops it.
   */
  subscribe(pathname: string, listener: () => void): () => void;
}

/** The provider's {@link PendingPathStore}. */
export const PendingPathContext = /* @__PURE__ */ createContext<PendingPathStore | null>(null);

/** The error a binding used outside `RouterProvider` throws. */
export const missingProvider = (caller: string): RouterError =>
  new RouterError("router.missing_provider", `${caller} must be rendered inside <RouterProvider>.`);

/**
 * The provider's router.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const useRouterContext = (caller: string): AnyRouter => {
  const router = useContext(RouterContext);
  if (router === null) {
    throw missingProvider(caller);
  }
  return router;
};

/**
 * The state the provider renders.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const useStateContext = (caller: string): RouterState<AnyRouter> => {
  const state = useContext(StateContext);
  if (state === null) {
    throw missingProvider(caller);
  }
  return state;
};

/**
 * The chain being rendered: the nearest `Routes` view, or the state's own; `null` when the state has no location.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const useViewContext = (caller: string): RouteView<AnyRouter> | null => {
  const state = useStateContext(caller);
  const view = useContext(ViewContext);
  if (view !== null) {
    return view;
  }
  return state.location === null ? null : { location: state.location, matches: state.matches };
};

/**
 * The location being navigated to, or `null`.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const usePendingContext = (caller: string): RouterLocation | null => {
  const location = useContext(PendingContext);
  if (location === undefined) {
    throw missingProvider(caller);
  }
  return location;
};

/**
 * The rendered pathname, or `null` without a location.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const usePathnameContext = (caller: string): string | null => {
  useRouterContext(caller);
  return useContext(PathnameContext);
};

/**
 * The provider's pending pathname store.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const usePendingPathContext = (caller: string): PendingPathStore => {
  const store = useContext(PendingPathContext);
  if (store === null) {
    throw missingProvider(caller);
  }
  return store;
};

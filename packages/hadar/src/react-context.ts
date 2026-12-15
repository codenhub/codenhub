// The React contexts the provider sets, and the readers that fail with `router.missing_provider` outside it. Split
// so a component re-renders only for what it reads: the router never changes, the page changes per navigation, the
// state also when one starts or is blocked, and links subscribe to the state and render again only for their marks.
import { createContext, useContext } from "react";

import { RouterError } from "./errors";
import type { AnyRouter, RouterLocation, RouterState, RouteView } from "./types";

/** The router `RouterProvider` was given. */
export const RouterContext = /* @__PURE__ */ createContext<AnyRouter | null>(null);

/** The router state the provider renders, which may trail the router's own during a transition. */
export const StateContext = /* @__PURE__ */ createContext<RouterState<AnyRouter> | null>(null);

/**
 * The page the provider renders: its state without the navigation under way or blocked, so the route components
 * that read it render again when the page changes, not also when a navigation to the next one starts.
 */
export const PageContext = /* @__PURE__ */ createContext<RouterState<AnyRouter> | null>(null);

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
 * The state the provider committed, set once React has committed it, so each link compares its own marks with it and
 * renders again only when they change, before the page paints.
 */
export interface RenderedState {
  get(): RouterState<AnyRouter>;
  /**
   * Calls `listener` when the committed state changes.
   *
   * @returns A function that stops it.
   */
  subscribe(listener: () => void): () => void;
}

/** The provider's {@link RenderedState}. */
export const RenderedStateContext = /* @__PURE__ */ createContext<RenderedState | null>(null);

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
 * The page the provider renders.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const usePageContext = (caller: string): RouterState<AnyRouter> => {
  const page = useContext(PageContext);
  if (page === null) {
    throw missingProvider(caller);
  }
  return page;
};

/**
 * The chain being rendered: the nearest `Routes` view, or the page's own; `null` when the page has no location.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const useViewContext = (caller: string): RouteView<AnyRouter> | null => {
  const state = usePageContext(caller);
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
 * The provider's committed state, for links.
 *
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export const useRenderedStateContext = (caller: string): RenderedState => {
  const store = useContext(RenderedStateContext);
  if (store === null) {
    throw missingProvider(caller);
  }
  return store;
};

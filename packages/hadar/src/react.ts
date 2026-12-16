/**
 * React bindings: render the active route chain, link to routes, and read the active route.
 *
 * @packageDocumentation
 */

export {
  useBlocker,
  useMatch,
  useNavigate,
  usePendingLocation,
  useRoute,
  useRouter,
  useRouterState,
  useSearchState,
} from "./react-hooks";
export { lazyRoute } from "./react-lazy";
export { createLink, Link, useLinkProps } from "./react-link";
export { Outlet, RouterProvider, Routes } from "./react-provider";
export { useScrollRestoration } from "./react-scroll";
export type {
  ActiveRoute,
  LazyRoute,
  LinkAnchorProps,
  LinkOptions,
  LinkProps,
  RouteErrorProps,
  RouterProviderProps,
  RoutesProps,
  SearchOptions,
} from "./react-types";

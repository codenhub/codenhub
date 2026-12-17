/**
 * Typed routing on the Navigation API: declare routes, match URLs, navigate, hold navigations, and render on a
 * server.
 *
 * @packageDocumentation
 */

export { enhanceLinks } from "./enhance-links";
export { RouterError, routerErrors, type RouterErrorCode } from "./errors";
export type { InspectEvent } from "./inspect";
export { getLinkState, linkAttributes, preloadInViewport, preloadOnIntent, type LinkState } from "./link";
export { createMemoryNavigation, type MemoryNavigation, type MemoryNavigationOptions } from "./memory-navigation";
export type { PathParams } from "./pattern";
export { createRouter } from "./router";
export { group, isNotFound, isRedirect, notFound, redirect, route, type NotFound, type Redirect } from "./route";
export type {
  ActionContext,
  AnyRoute,
  AnyRouter,
  BlockedNavigation,
  Blocker,
  CreateRouterOptions,
  Group,
  GroupBuilder,
  GroupBuilderFor,
  GroupOptions,
  HookContext,
  LoadContext,
  LoadOptions,
  LoadResult,
  NavigateOptions,
  NavigationKind,
  ParamsInput,
  ParamsParser,
  ParentRoute,
  PendingNavigation,
  RegisteredContext,
  RegisteredRouter,
  RegisteredState,
  Register,
  Route,
  RouteAction,
  RouteBuilder,
  RouteBuilderFor,
  RouteChildren,
  RouteData,
  RouteHooks,
  RouteMatch,
  RouteOptions,
  RouteParams,
  RoutePattern,
  RouteSearch,
  RouteTarget,
  RouteView,
  Router,
  RouterListener,
  RouterLocation,
  RouterNavigation,
  RouterState,
  StandardSchema,
  SearchUpdate,
  SearchValue,
  SearchValues,
  TargetOptions,
} from "./types";

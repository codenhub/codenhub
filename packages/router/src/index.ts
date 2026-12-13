/**
 * Typed browser routing on the Navigation API: declare routes, match URLs, navigate, and hold navigations.
 *
 * @packageDocumentation
 */

export { RouterError, routerErrors, type RouterErrorCode } from "./errors";
export type { PathParams, PathParamsInput } from "./pattern";
export { createRouter, route } from "./router";
export type {
  AnyRoute,
  AnyRouter,
  BlockedNavigation,
  Blocker,
  CreateRouterOptions,
  NavigateOptions,
  NavigationKind,
  RedirectTarget,
  RegisteredRouter,
  Register,
  Route,
  RouteContext,
  RouteData,
  RouteHooks,
  RouteMatch,
  RouteOptions,
  RoutePattern,
  RouteSearch,
  RouteTarget,
  Router,
  RouterListener,
  RouterLocation,
  RouterState,
  SearchSchema,
  SearchUpdate,
  SearchValue,
  SearchValues,
  StandardResult,
  TargetArgs,
  TargetOptions,
} from "./types";

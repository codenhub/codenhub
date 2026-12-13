/**
 * Typed browser routing on the Navigation API: declare routes, match URLs, navigate, and hold navigations.
 *
 * @packageDocumentation
 */

export { RouterError, routerErrors, type RouterErrorCode } from "./errors";
export type { PathParams, PathParamsInput } from "./pattern";
export { createRouter } from "./router";
export { redirect, route, type Redirect } from "./route";
export type {
  AnyRoute,
  AnyRouter,
  BlockedNavigation,
  Blocker,
  CreateRouterOptions,
  NavigateOptions,
  NavigationKind,
  ParamsInput,
  ParamsParser,
  RedirectTarget,
  RegisteredRouter,
  Register,
  Route,
  RouteContext,
  RouteData,
  RouteHooks,
  RouteMatch,
  RouteOptions,
  RouteParams,
  RoutePattern,
  RouteSearch,
  RouteTarget,
  Router,
  RouterListener,
  RouterLocation,
  RouterState,
  StandardSchema,
  SearchUpdate,
  SearchValue,
  SearchValues,
  StandardResult,
  TargetArgs,
  TargetOptions,
} from "./types";

import type { ErrorFeedback } from "@codenhub/error";

/** Why a router call failed, as {@link RouterError.code} names it. */
export type RouterErrorCode =
  /** A route pattern, the route tree, or `basePath` is not valid. Thrown by `createRouter`. */
  | "router.invalid_route"
  /** A navigation or href target cannot be built, such as a pattern with a required param left empty. */
  | "router.invalid_target"
  /**
   * A route's search schema rejects the URL's query even with every key it rejected left out, such as when a
   * required value is missing, or validates asynchronously. Thrown where the search values are read.
   */
  | "router.invalid_search"
  /** `useRoute` was called for a route that is not part of the active match. */
  | "router.inactive_route"
  /** A React binding was used outside `RouterProvider`. */
  | "router.missing_provider"
  /**
   * The router has no navigation to follow, such as `navigate()` on a server, or a second
   * `createHistoryNavigation()` with other options in one document.
   */
  | "router.no_navigation"
  /** `router.load()` was called while `start()` is in effect. */
  | "router.running"
  /** A navigation's guards redirected more than 20 times in one chain, such as a guard redirecting to its own route. */
  | "router.redirect_loop"
  /** A form submission the router handled reached a page none of whose routes has an `action`. */
  | "router.method_not_allowed";

/**
 * A router call that failed, with a stable {@link RouterError.code} to branch on.
 *
 * @remarks
 * Messages name route patterns and param names, which come from the application's code, never param
 * or search values, which come from the URL.
 */
export class RouterError extends Error {
  /** Stable failure category. */
  readonly code: RouterErrorCode;

  /**
   * @param code - The failure category.
   * @param message - What failed, for the developer reading the error.
   */
  constructor(code: RouterErrorCode, message: string) {
    super(message);
    this.name = "RouterError";
    this.code = code;
  }
}

export const invalidRoute = (message: string): RouterError => new RouterError("router.invalid_route", message);
export const invalidTargetError = (message: string): RouterError => new RouterError("router.invalid_target", message);
export const noNavigation = (message: string): RouterError => new RouterError("router.no_navigation", message);

const DEVELOPER_MESSAGE =
  "Something went wrong on our side, and it isn't caused by anything you did. Contact support if it keeps happening.";

/**
 * End-user feedback for the {@link RouterErrorCode}s a person using the app can meet, for registering
 * in an `@codenhub/error` registry. Codes that only surface during development are left out.
 *
 * @example
 * With `getErrorRegistry` imported from `@codenhub/error`:
 * ```ts
 * getErrorRegistry().codes.addList(Object.entries(routerErrors));
 * ```
 */
// `satisfies` rather than a type annotation, so the published declarations do not import
// `@codenhub/error`, which is only a dev dependency.
export const routerErrors = {
  "router.invalid_search": {
    message: "We couldn't open this page. Its address has values that aren't valid. Check the link and try again.",
    source: "router",
  },
  "router.invalid_target": {
    message: DEVELOPER_MESSAGE,
    source: "router",
  },
  "router.redirect_loop": {
    message: DEVELOPER_MESSAGE,
    source: "router",
  },
  "router.method_not_allowed": {
    message: DEVELOPER_MESSAGE,
    source: "router",
  },
} as const satisfies Readonly<Partial<Record<RouterErrorCode, ErrorFeedback>>>;

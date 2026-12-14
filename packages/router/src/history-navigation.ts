// A Navigation-API-shaped object over `history.pushState` and `popstate`, with hash mode, for browsers without the
// Navigation API. `router.ts` imports it dynamically, so it stays out of the core's chunk.
import type { RouterNavigation } from "./types";

/** Options of {@link createHistoryNavigation}. */
export interface HistoryNavigationOptions {
  /**
   * Keeps the app's path in the URL fragment, as `#/users/42`, for `file://`, Electron, and hosts that serve one file.
   *
   * @defaultValue `false`
   */
  readonly hash?: boolean | undefined;
}

/**
 * A Navigation-API-shaped object over `history.pushState` and `popstate`, for browsers without the Navigation API.
 * The router loads it by itself when `navigation` is missing; create one only for hash mode or to choose it
 * explicitly. A document has at most one: a second call with the same options returns the first.
 *
 * @example
 * ```ts
 * const router = createRouter({ routes, navigation: createHistoryNavigation({ hash: true }) });
 * ```
 *
 * @throws {RouterError} `router.no_navigation` without `window.history`, or when one with other options already
 *   runs in this document.
 */
export function createHistoryNavigation(options?: HistoryNavigationOptions): RouterNavigation {
  void options;
  throw new Error("not implemented");
}

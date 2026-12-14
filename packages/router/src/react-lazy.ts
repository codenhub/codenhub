// lazyRoute: a route component in its own module, loaded on navigation or link intent.
import { lazy, type ComponentType } from "react";

import type { LazyRoute } from "./react-types";

// When the app last reloaded for a missing module, so a module that is missing after the reload too is
// reported instead of reloading again.
const RELOADED_KEY = "codenhub-router:reloaded";
const RELOAD_WINDOW = 10_000;

// A module a deploy removed fails to import until the page loads again with the new build's HTML. Reloads at
// most once per window, and never without session storage to remember it, so a module that is broken rather
// than stale cannot reload the page in a loop.
const reloadForMissingModule = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY));
    if (Date.now() - last < RELOAD_WINDOW) {
      return false;
    }
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    return false;
  }
  location.reload();
  return true;
};

/**
 * Splits a route's component into its own module, loaded when a navigation enters the route or a link to it
 * is pointed at, whichever comes first. When the module fails to load, as it does once a deploy has removed it,
 * the page reloads to fetch the new build, once; a module that fails again is thrown to the error boundary.
 *
 * @example
 * ```ts
 * route("/settings", { ...lazyRoute(() => import("./settings")) });
 * ```
 */
export function lazyRoute(importer: () => Promise<{ default: ComponentType }>): LazyRoute {
  let loading: Promise<{ default: ComponentType }> | undefined;
  const importOnce = async (): Promise<{ default: ComponentType }> => {
    try {
      return await importer();
    } catch (error) {
      // Forgotten, so a later attempt imports again.
      loading = undefined;
      throw error;
    }
  };
  // Shared by preload and the component.
  const load = (): Promise<{ default: ComponentType }> => (loading ??= importOnce());
  return {
    component: lazy(async () => {
      try {
        return await load();
      } catch (error) {
        if (reloadForMissingModule()) {
          // The page is going away; keep showing the current one until it does.
          return new Promise<never>(() => {});
        }
        throw error;
      }
    }),
    preload: load,
  };
}

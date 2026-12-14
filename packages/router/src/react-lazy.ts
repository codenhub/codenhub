// lazyRoute: a route component in its own module, loaded on navigation or link intent.
import { lazy } from "react";

import { componentOf } from "./react-component";
import type { LazyRoute } from "./react-types";

// When the app last reloaded for a missing module, so a module that is missing in the page the reload opened too
// is reported instead of reloading again.
const RELOADED_KEY = "codenhub-router:reloaded";
const RELOAD_WINDOW = 10_000;

// A module a deploy removed fails to import until the page loads again with the new build's HTML. Never reloads
// the page a reload opened, measured from its start so a slow load still counts, nor without session storage to
// remember it, so a module that is broken rather than stale cannot reload the page in a loop. Offline, a reload
// would only show the browser's offline page.
const reloadForMissingModule = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY));
    if (navigator.onLine === false || last > performance.timeOrigin - RELOAD_WINDOW) {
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
 * the page reloads to fetch the new build, once; a module that fails again in the reloaded page, or while the
 * browser is offline, is thrown to the error boundary.
 *
 * @example
 * ```ts
 * route("/settings", { ...lazyRoute(() => import("./settings")) });
 * ```
 */
export function lazyRoute(importer: () => Promise<{ default: unknown }>): LazyRoute {
  let loading: Promise<{ default: unknown }> | undefined;
  const importOnce = async (): Promise<{ default: unknown }> => {
    try {
      return await importer();
    } catch (error) {
      // Forgotten, so a later attempt imports again.
      loading = undefined;
      throw error;
    }
  };
  // Shared by preload and the component.
  const load = (): Promise<{ default: unknown }> => (loading ??= importOnce());
  return {
    component: lazy(async () => {
      let module: { default: unknown };
      try {
        module = await load();
      } catch (error) {
        if (reloadForMissingModule()) {
          // The page is going away; keep showing the current one until it does.
          return new Promise<never>(() => {});
        }
        throw error;
      }
      // Outside the import's handling: a module that loaded but exports no component is not cured by a reload.
      return { default: componentOf(module.default, "The default export of a lazyRoute module") };
    }),
    preload: load,
  };
}

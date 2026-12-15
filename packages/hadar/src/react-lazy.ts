// lazyRoute: a route component in its own module, loaded on navigation or link intent.
import { createElement, use, type ReactNode } from "react";

import { componentOf } from "./react-component";
import type { LazyRoute } from "./react-types";

// When the app last reloaded for a missing module, so a module that is missing in the page the reload opened too
// is reported instead of reloading again.
const RELOADED_KEY = "hadar:reloaded";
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
 * browser is offline, is thrown to the error boundary, and imported again by the error component's `retry()` or
 * the next navigation to the route.
 *
 * @example
 * ```ts
 * route("/settings", { ...lazyRoute(() => import("./settings")) });
 * ```
 */
export function lazyRoute(importer: () => Promise<{ default: unknown }>): LazyRoute {
  type Module = { default: unknown };
  interface Attempt {
    readonly imported: Promise<Module>;
    failed: boolean;
    // What the component waits for, made when it first renders, so a preload's failure never reloads the page.
    shown?: Promise<Module>;
  }
  let attempt: Attempt | undefined;
  const importNoting = async (onFailure: () => void): Promise<Module> => {
    try {
      return await importer();
    } catch (error) {
      onFailure();
      throw error;
    }
  };
  const start = (): Attempt => {
    const next: Attempt = {
      imported: importNoting(() => {
        next.failed = true;
      }),
      failed: false,
    };
    attempt = next;
    return next;
  };
  // Shared by the component. The router preloads every route of a page that a navigation enters, `retry()`
  // included, so a failed import is attempted again there, never by rendering: React renders a component again
  // after its promise rejects, and an import started on each render would never let the error show.
  const preload = (): Promise<Module> => (attempt !== undefined && !attempt.failed ? attempt : start()).imported;
  const settle = async (imported: Promise<Module>): Promise<Module> => {
    try {
      return await imported;
    } catch (error) {
      if (reloadForMissingModule()) {
        // The page is going away; keep showing the current one until it does.
        return new Promise<never>(() => {});
      }
      throw error;
    }
  };
  const show = (current: Attempt): Promise<Module> => (current.shown ??= settle(current.imported));
  // Not `React.lazy`, which keeps a failed import's error forever, so neither `retry()` nor a later visit could
  // import the module again.
  function LazyRouteComponent(props: object): ReactNode {
    const module = use(show(attempt ?? start()));
    // Outside the import's handling: a module that loaded but exports no component is not cured by a reload.
    return createElement(componentOf(module.default, "The default export of a lazyRoute module"), props);
  }
  return { component: LazyRouteComponent, preload };
}

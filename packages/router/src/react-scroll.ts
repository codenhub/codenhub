// useScrollRestoration: saving and restoring the scroll position of an element other than the window.
import type { RefCallback } from "react";

/**
 * Saves and restores the scroll position of a scrolling element other than the window, such as a sidebar or a
 * pane, per history entry: Back, Forward, and reloading the document restore it, a new page resets it, and a change
 * of only the query keeps it. The browser restores the window's own scroll.
 *
 * @example
 * ```tsx
 * <main ref={useScrollRestoration("main")}>...</main>
 * ```
 *
 * @param id - Names the element among those saved, the same on every page that renders it.
 * @returns A ref callback for the element.
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function useScrollRestoration(id: string): RefCallback<HTMLElement> {
  void id;
  throw new Error("not implemented");
}

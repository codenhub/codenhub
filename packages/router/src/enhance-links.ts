// Gives plain `<a href>` elements the router's link behavior without a framework.
import type { AnyRouter } from "./types";

/**
 * Gives plain `<a href>` elements under `root` the router's link behavior: the `aria-current`, `data-active`, and
 * `data-pending` attributes, and preloading per `data-preload="intent" | "viewport" | "false"`. Clicks are the
 * router's once it is started; this never starts it.
 *
 * @param root - Where the links are. @defaultValue `document`
 * @returns A function that removes the behavior.
 * @throws {RouterError} `router.no_navigation` without a `document`, such as on a server.
 */
export function enhanceLinks(router: AnyRouter, root?: ParentNode & Node): () => void {
  void router;
  void root;
  throw new Error("not implemented");
}

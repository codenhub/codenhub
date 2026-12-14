// Link behavior without a framework: how a link relates to the router's state, the attributes that show it, and
// preloading on intent or in the viewport.
import type { AnyRouter } from "./types";

/** How a link relates to the router's state. */
export interface LinkState {
  /** The link's page is the one on screen (pathname, and query when compared). */
  readonly current: boolean;
  /** The page on screen is the link's or lies below it. */
  readonly active: boolean;
  /** A navigation to the link's page is pending. */
  readonly pending: boolean;
}

/** The attributes that show a link's state; a key left out means its attribute is removed. */
export interface LinkAttributes {
  readonly "aria-current"?: "page";
  readonly "data-active"?: "";
  readonly "data-pending"?: "";
}

/**
 * How a link to `href` relates to the router's state, such as to style a link a framework renders.
 *
 * @param href - The link's href as the document holds it, resolved against the document's base.
 * @param options - `matchSearch` compares the query too. @defaultValue `true` when `href` has a query
 */
export function getLinkState(
  router: AnyRouter,
  href: string,
  options?: { readonly matchSearch?: boolean | undefined },
): LinkState {
  void router;
  void href;
  void options;
  throw new Error("not implemented");
}

/** The attributes that show a link's state: `aria-current="page"`, `data-active`, and `data-pending`. */
export function linkAttributes(state: LinkState): LinkAttributes {
  void state;
  throw new Error("not implemented");
}

/**
 * Calls `preload` when the pointer rests on `element` for 50 ms, or it is focused or touched.
 *
 * @returns A function that stops it.
 */
export function preloadOnIntent(element: Element, preload: () => void): () => void {
  void element;
  void preload;
  throw new Error("not implemented");
}

/**
 * Calls `preload` once when `element` first enters the viewport, sharing one `IntersectionObserver`.
 *
 * @returns A function that stops it.
 */
export function preloadInViewport(element: Element, preload: () => void): () => void {
  void element;
  void preload;
  throw new Error("not implemented");
}

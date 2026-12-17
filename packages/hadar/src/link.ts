// Link behavior without a framework: how a link relates to the router's state, the attributes that show it, and
// preloading on intent or in the viewport.
import { isEqual } from "./equal";
import { getInternals, isSameOrigin } from "./internal";
import { groupQuery, parseSearch } from "./search";
import type { AnyRouter, RouterLocation, RouterState } from "./types";

/** How a link relates to the router's state. */
export interface LinkState {
  /** The link's page is the one on screen (pathname, and query when compared). */
  readonly current: boolean;
  /** The page on screen is the link's or lies below it. */
  readonly active: boolean;
  /** A navigation to the link's page is pending. */
  readonly pending: boolean;
}

/**
 * How a link to `href` relates to the router's state, such as to style a link a framework renders.
 *
 * @param href - The link's href as the document holds it, resolved against the document's base. A fragment-only
 *   href, such as `#main` or `""`, moves within the page and has no state.
 * @param options - `matchSearch` compares the query too. @defaultValue `true` when `href` has a query
 */
export function getLinkState(
  router: AnyRouter,
  href: string,
  options?: { readonly matchSearch?: boolean | undefined },
): LinkState {
  return linkStateAt(router, router.getState(), href, options);
}

/** The attributes that show a link's state; a key left out means its attribute is removed. */
export interface LinkAttributes {
  readonly "aria-current"?: "page";
  readonly "data-active"?: "";
  readonly "data-pending"?: "";
}

// How long, in milliseconds, a mouse stays on a link before it preloads, as an intent to follow it.
export const HOVER_DELAY = 50;

// The hrefs each link preloaded on the page on screen, so pointing at a link again does not run its routes' preloads
// again, while one that stays on screen, such as in a nav bar, preloads again on the next page, since the router drops
// what links preloaded when the page changes.
export const preloadMemo = (router: AnyRouter) => {
  const preloaded = new WeakMap<object, { readonly page: RouterLocation | null; readonly hrefs: Set<string> }>();
  const hrefsOf = (link: object): Set<string> => {
    const page = router.getState().location;
    let seen = preloaded.get(link);
    if (seen?.page !== page) {
      seen = { page, hrefs: new Set() };
      preloaded.set(link, seen);
    }
    return seen.hrefs;
  };
  return {
    has: (link: object, href: string): boolean => hrefsOf(link).has(href),
    // Whether the link preloads `href` now; it then does not again on this page.
    claim: (link: object, href: string): boolean => {
      const hrefs = hrefsOf(link);
      return !hrefs.has(href) && Boolean(hrefs.add(href));
    },
  };
};

const NONE: LinkState = { current: false, active: false, pending: false };

const withoutHash = (url: URL): string => url.href.split("#", 1)[0] ?? "";

// Whether an href only moves within the page, as `""`, `#`, and `#main` do. In hash mode, `#/notes` is a page's
// href, which the codec reads as a path without a fragment, so only an href it reads as a fragment of `page` is.
const isFragmentOnly = (href: string, url: URL, page: URL): boolean =>
  href === "" || (href.startsWith("#") && (href === "#" || url.hash !== "") && withoutHash(url) === withoutHash(page));

/**
 * The app URL of a link's href, or `null` when the href is not the router's: unparsable, fragment-only, on
 * another origin than `page`, or outside `basePath`.
 */
export const appUrlOf = (router: AnyRouter, href: string, page: URL): URL | null => {
  const url = getInternals(router).codec().fromHref(href);
  if (!url || !isSameOrigin(url, page) || isFragmentOnly(href, url, page)) {
    return null;
  }
  const base = router.basePath;
  return !base || url.pathname === base || url.pathname.startsWith(`${base}/`) ? url : null;
};

// The segments of a pathname as matching reads them: each decoded on its own, so an encoded slash stays
// inside its segment, and without a trailing slash.
export const pageSegments = (pathname: string): string[] =>
  (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).split("/").map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });

// Whether the page at `inner` is `outer` or lies below it, segment by segment. The app's root contains
// every page, so a link to it would always be active; it is active only on the root itself.
const isWithin = (outer: readonly string[], inner: readonly string[], root: readonly string[]): boolean => {
  if (isEqual(outer, root)) {
    return isEqual(outer, inner);
  }
  return outer.length <= inner.length && outer.every((segment, index) => segment === inner[index]);
};

/** The active and current attributes for a link that subscribes only to the rendered pathname. */
export const pathLinkState = (
  pathname: string | null,
  target: string,
  root: string,
): Pick<LinkState, "active" | "current"> => {
  if (pathname === null || !target) {
    return { active: false, current: false };
  }
  const segments = pageSegments(target);
  const shown = pageSegments(pathname);
  const active = isWithin(segments, shown, pageSegments(root));
  return { active, current: active && segments.length === shown.length };
};

type Search = Readonly<Record<string, unknown>> | null;

// How many hrefs' search values each router keeps, the oldest dropped first.
const SEARCH_CACHE_SIZE = 500;
const linkSearches = new WeakMap<AnyRouter, Map<string, Search>>();

// The search values the deepest route of a link's URL reads, or `null` when a search function throws. Read from the
// route table alone, without the page `router.match` builds, and kept per href, since every render of every link
// to it asks again.
const linkSearchOf = (router: AnyRouter, url: URL): Search => {
  let cache = linkSearches.get(router);
  if (!cache) {
    cache = new Map();
    linkSearches.set(router, cache);
  }
  if (cache.has(url.href)) {
    return cache.get(url.href) ?? null;
  }
  let search: Search;
  try {
    const found = getInternals(router).table.match(url.pathname.slice(router.basePath.length) || "/");
    search = found ? parseSearch(found.levels, url.searchParams) : {};
  } catch {
    search = null;
  }
  if (cache.size >= SEARCH_CACHE_SIZE) {
    cache.delete(cache.keys().next().value as string);
  }
  cache.set(url.href, search);
  return search;
};

// The search values a page on screen reads, or `null` when a search function throws.
const shownSearchOf = (router: AnyRouter, url: URL, matches?: RouterState<AnyRouter>["matches"]): Search => {
  if (!matches) {
    return linkSearchOf(router, url);
  }
  try {
    return matches.at(-1)?.search ?? {};
  } catch {
    return null;
  }
};

// Whether a link's search values are the ones of `location`. Each is compared as the route's search functions
// read it, so a link to a default value, such as `tab: "profile"`, is current when the query leaves it out,
// and one to `tab: "posts"` is not; a key no search function reads is compared as the query has it. A search
// function that throws marks no link as current; the page reading it shows the error.
const sameSearch = (router: AnyRouter, target: URL, location: RouterLocation, shown: Search): boolean => {
  const parsed = linkSearchOf(router, target);
  if (!parsed || !shown) {
    return false;
  }
  // The href leaves out default values, so every value the route reads is compared, not only the query's.
  const linked = groupQuery(target.searchParams);
  let current: Map<string, string[]> | undefined;
  const keys = new Set([...Object.keys(parsed), ...linked.keys()]);
  return [...keys].every((key) => {
    if (Object.hasOwn(parsed, key)) {
      return isEqual(parsed[key], shown[key]);
    }
    current ??= groupQuery(location.searchParams);
    return isEqual(linked.get(key) ?? [], current.get(key) ?? []);
  });
};

/**
 * {@link getLinkState} against a given state, such as the one a framework is rendering, which can be behind
 * `router.getState()` during a transition.
 */
export const linkStateAt = (
  router: AnyRouter,
  { location, matches, pending }: RouterState<AnyRouter>,
  href: string,
  options?: { readonly matchSearch?: boolean | undefined },
): LinkState => {
  const reference = location ?? pending?.location;
  const target = reference ? appUrlOf(router, href, reference.url) : null;
  if (!target) {
    return NONE;
  }
  const matchSearch = options?.matchSearch ?? target.search !== "";
  const matchesSearch = (loc: RouterLocation, shown?: RouterState<AnyRouter>["matches"]): boolean =>
    !matchSearch || sameSearch(router, target, loc, shownSearchOf(router, loc.url, shown));
  let current = false;
  let active = false;
  if (location && isSameOrigin(location.url, target)) {
    const path = pathLinkState(location.url.pathname, target.pathname, router.basePath || "/");
    active = path.active && matchesSearch(location, matches);
    current = active && path.current;
  }
  const going = pending?.location;
  const isPending =
    !!going &&
    isSameOrigin(going.url, target) &&
    isEqual(pageSegments(target.pathname), pageSegments(going.url.pathname)) &&
    matchesSearch(going);
  return current || active || isPending ? { current, active, pending: isPending } : NONE;
};

/** The attributes that show a link's state: `aria-current="page"`, `data-active`, and `data-pending`. */
export function linkAttributes(state: LinkState): LinkAttributes {
  return {
    ...(state.current ? { "aria-current": "page" } : {}),
    ...(state.active ? { "data-active": "" } : {}),
    ...(state.pending ? { "data-pending": "" } : {}),
  };
}

/**
 * Calls `preload` when the pointer rests on `element` for 50 ms, or it is focused or touched. A pointer other than a
 * mouse, such as a pen, preloads as it enters. It may call `preload` more than once, such as on each focus.
 *
 * @returns A function that stops it.
 */
export function preloadOnIntent(element: Element, preload: () => void): () => void {
  let hovering: ReturnType<typeof setTimeout> | undefined;
  const stopHovering = (): void => {
    clearTimeout(hovering);
    hovering = undefined;
  };
  // A mouse passing over a link on its way elsewhere does not preload it: only one that stays on it.
  const onEnter = (event: Event): void => {
    stopHovering();
    if ((event as PointerEvent).pointerType === "mouse") {
      hovering = setTimeout(preload, HOVER_DELAY);
    } else {
      preload();
    }
  };
  const listeners: [string, (event: Event) => void][] = [
    ["pointerenter", onEnter],
    ["pointerleave", stopHovering],
    ["focus", preload],
    ["touchstart", preload],
  ];
  for (const [type, listener] of listeners) {
    element.addEventListener(type, listener, { passive: true });
  }
  return () => {
    stopHovering();
    for (const [type, listener] of listeners) {
      element.removeEventListener(type, listener);
    }
  };
}

// The one observer of a document's links, created on first use, and what each element it watches calls.
let observer: IntersectionObserver | null = null;
const inViewport = new Map<Element, () => void>();

const unwatch = (element: Element): void => {
  inViewport.delete(element);
  observer?.unobserve(element);
};

/**
 * Calls `preload` once when `element` first enters the viewport, sharing one `IntersectionObserver`.
 *
 * @returns A function that stops it.
 */
export function preloadInViewport(element: Element, preload: () => void): () => void {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const call = inViewport.get(entry.target);
        if (entry.isIntersecting && call) {
          unwatch(entry.target);
          call();
        }
      }
    },
    { rootMargin: "0px", threshold: 0 },
  );
  // Its own function, so stopping an earlier watch of the same element leaves a newer one, such as for a new href.
  const call = (): void => preload();
  inViewport.set(element, call);
  observer.observe(element);
  return () => {
    if (inViewport.get(element) === call) {
      unwatch(element);
    }
  };
}

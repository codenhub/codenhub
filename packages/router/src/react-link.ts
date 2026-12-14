// Link and useLinkProps: anchors to routes.
import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { isEqual } from "./equal";
import type { HasRequiredParams } from "./pattern";
import { useRouterContext, useStateContext } from "./react-context";
import type { LinkAnchorProps, LinkHandlers, LinkOptions, LinkProps } from "./react-types";
import type { AnyRouter, RouteMatch, RouteTarget } from "./types";

// The options after a pattern: required when the pattern has required params.
type HasOptions<P extends string, Options> =
  HasRequiredParams<P> extends true ? [options: Options] : [options?: Options];

// The segments of a pathname as matching reads them: each decoded on its own, so an encoded slash stays
// inside its segment, and without a trailing slash.
const pageSegments = (pathname: string): string[] =>
  (pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname).split("/").map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });

// Whether the page at `inner` is `outer` or lies below it, segment by segment. The app's root contains
// every page, so a link to it would always be active; it is active only on the root itself.
const isWithin = (outer: string, inner: string, root: string): boolean => {
  const outerSegments = pageSegments(outer);
  const innerSegments = pageSegments(inner);
  if (isEqual(outerSegments, pageSegments(root))) {
    return isEqual(outerSegments, innerSegments);
  }
  return (
    outerSegments.length <= innerSegments.length &&
    outerSegments.every((segment, index) => segment === innerSegments[index])
  );
};

// Whether a link's search values are the current ones. Each is compared as the route's search functions
// read it, so a link to a default value, such as `tab: "profile"`, is current when the query leaves it out,
// and one to `tab: "posts"` is not; a key no search function reads is compared as the query has it.
const sameSearch = (
  router: AnyRouter,
  target: URL,
  matches: readonly RouteMatch[],
  current: URLSearchParams,
): boolean => {
  try {
    const path = target.pathname.slice(router.basePath.length) || "/";
    const parsed = router.match(`${path}${target.search}`).at(-1)?.search ?? {};
    const shown = matches.at(-1)?.search ?? {};
    // The href leaves out default values, so every value the route reads is compared, not only the query's.
    const keys = new Set([...Object.keys(parsed), ...target.searchParams.keys()]);
    return [...keys].every((key) =>
      Object.hasOwn(parsed, key)
        ? isEqual(parsed[key], shown[key])
        : isEqual(target.searchParams.getAll(key), current.getAll(key)),
    );
  } catch {
    // A search function that throws marks no link as current; the page reading it shows the error.
    return false;
  }
};

interface HrefInput {
  readonly router: AnyRouter;
  readonly to: string;
  readonly params: unknown;
  readonly search: unknown;
  readonly hash: string | undefined;
  readonly href: string;
}

// A link renders again on every navigation, and building its href runs the route's search functions once per
// search key to leave defaults out, so it is built again only when what it is built from changes. Search given
// as a function reads the current values, so it is built on every render.
const useHref = (
  router: AnyRouter,
  to: string,
  params: LinkProps<string>["params"],
  search: LinkProps<string>["search"],
  hash: string | undefined,
): string => {
  const last = useRef<HrefInput | null>(null);
  const cached = last.current;
  if (
    cached !== null &&
    typeof search !== "function" &&
    cached.router === router &&
    cached.to === to &&
    cached.hash === hash &&
    isEqual(cached.params, params) &&
    isEqual(cached.search, search)
  ) {
    return cached.href;
  }
  const href = router.href(to, { params, search, hash });
  last.current = { router, to, params, search, hash, href };
  return href;
};

// How long, in milliseconds, a mouse stays on a link before it preloads, as an intent to follow it.
const HOVER_DELAY = 50;

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey &&
  // A download never reaches the router, so the browser keeps it whatever `replace` says.
  !event.currentTarget.hasAttribute("download") &&
  (event.currentTarget.target === "" || event.currentTarget.target === "_self");

/**
 * An `<a>` to a route. The router intercepts the click as it does for any link, so a link opened in a new
 * tab or copied works as a plain one. Sets `aria-current="page"` while its pathname is the current one, and
 * `data-active` while the current page is that pathname or lies below it, such as to highlight a menu section.
 * Resting the mouse on it for 50 ms, touching it, or focusing it preloads the routes it leads to, once per href.
 *
 * @throws {RouterError} `router.invalid_target` when the href cannot be built, and `router.missing_provider`
 *   outside `RouterProvider`.
 */
export function Link<P extends RouteTarget>(props: LinkProps<P>): ReactNode {
  const {
    to,
    params,
    search,
    hash,
    replace,
    state,
    onClick,
    onFocus,
    onPointerEnter,
    onPointerLeave,
    // Not built yet; kept off the anchor, where they would be unknown attributes.
    background,
    preload: preloadWhen,
    matchSearch,
    ...anchor
  } = props as LinkProps<string>;
  void background;
  void preloadWhen;
  void matchSearch;
  const router = useRouterContext("<Link>");
  const { location, matches } = useStateContext("<Link>");
  const href = useHref(router, to, params, search, hash);
  const hasSearch = search !== undefined;
  // Matching the target again is the costly part, so it runs once per href and page shown, not on every render.
  const { isActive, isCurrent } = useMemo(() => {
    if (location === null) {
      return { isActive: false, isCurrent: false };
    }
    const target = new URL(href, location.url);
    const isWithinTarget =
      isWithin(target.pathname, location.url.pathname, router.basePath || "/") &&
      (!hasSearch || sameSearch(router, target, matches, location.searchParams));
    return {
      isActive: isWithinTarget,
      isCurrent: isWithinTarget && pageSegments(target.pathname).length === pageSegments(location.url.pathname).length,
    };
  }, [router, href, location, matches, hasSearch]);
  // Without `replace` or `state`, the browser's own navigation is the router's, so nothing is handled here.
  const isHandled = replace === true || state !== undefined;
  // Once per href, so moving the pointer over a link again does not run its routes' preloads again.
  const preloaded = useRef<string | null>(null);
  const preload = (): void => {
    if (preloaded.current !== href) {
      preloaded.current = href;
      router.preload(to, { params, search, hash });
    }
  };
  // A mouse passing over a link on its way elsewhere does not preload it: only one that stays on it.
  const hovering = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopHovering = (): void => {
    clearTimeout(hovering.current);
    hovering.current = undefined;
  };
  useEffect(() => stopHovering, []);
  return createElement("a", {
    "aria-current": isCurrent ? "page" : undefined,
    "data-active": isActive ? "" : undefined,
    ...anchor,
    href,
    // The user is about to follow the link: pointing at it, touching it, or reaching it with the keyboard.
    onPointerEnter(event: PointerEvent<HTMLAnchorElement>) {
      onPointerEnter?.(event);
      stopHovering();
      if (event.pointerType === "mouse") {
        hovering.current = setTimeout(preload, HOVER_DELAY);
      } else {
        preload();
      }
    },
    onPointerLeave(event: PointerEvent<HTMLAnchorElement>) {
      onPointerLeave?.(event);
      stopHovering();
    },
    onFocus(event: FocusEvent<HTMLAnchorElement>) {
      onFocus?.(event);
      preload();
    },
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      onClick?.(event);
      if (!isHandled || !isPlainClick(event)) {
        return;
      }
      event.preventDefault();
      void router.navigate(to, { params, search, hash, replace, state });
    },
  });
}

/**
 * The props of an `<a>` to a route, for a custom link component: spread them on the anchor. Pass your own `onClick`
 * and `ref` in the options; `onClick` runs first, and calling `preventDefault()` in it stops the router.
 *
 * @example
 * ```tsx
 * function NavButton({ to, children }) {
 *   return <a className="button" {...useLinkProps(to)}>{children}</a>;
 * }
 * ```
 *
 * @throws {RouterError} `router.invalid_target` when the href cannot be built, and `router.missing_provider`
 *   outside `RouterProvider`.
 */
export function useLinkProps<P extends RouteTarget>(
  to: P,
  ...args: HasOptions<P, LinkOptions<P> & LinkHandlers>
): LinkAnchorProps {
  void to;
  void args;
  throw new Error("not implemented");
}

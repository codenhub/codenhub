// Link and useLinkProps: anchors to routes.
import {
  createElement,
  use,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";

import { isEqual } from "./equal";
import { getInternals } from "./internal";
import { linkAttributes, linkStateAt, pathLinkState, preloadInViewport, preloadOnIntent } from "./link";
import type { HasRequiredParams } from "./pattern";
import { PathnameContext, StateContext, usePendingPathContext, useRouterContext } from "./react-context";
import type { LinkAnchorProps, LinkHandlers, LinkOptions, LinkProps } from "./react-types";
import type { AnyRouter, RouterState, RouteTarget } from "./types";

// The options after a pattern: required when the pattern has required params.
type HasOptions<P extends string, Options> =
  HasRequiredParams<P> extends true ? [options: Options] : [options?: Options];

interface HrefInput {
  readonly router: AnyRouter;
  readonly to: string;
  readonly params: unknown;
  readonly search: unknown;
  readonly hash: string | undefined;
  readonly href: string;
}

// Building an href can run search functions once per key to omit defaults. Keep it for equal literal inputs.
// Functions, on the other hand, must see exactly the page that React is rendering.
const useHref = (
  router: AnyRouter,
  snapshot: RouterState | null,
  to: string,
  { params, search, hash }: LinkOptions<string>,
): string => {
  const last = useRef<HrefInput | null>(null);
  if (snapshot !== null && (typeof params === "function" || typeof search === "function")) {
    return getInternals(router).hrefAt(snapshot, to, { params, search, hash });
  }
  const cached = last.current;
  if (
    cached !== null &&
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

// React 19 callback refs may return a cleanup. Only callbacks without one receive null on detachment.
const attach = (ref: Ref<HTMLAnchorElement> | undefined, element: HTMLAnchorElement): (() => void) => {
  if (typeof ref === "function") {
    const cleanup = ref(element);
    return typeof cleanup === "function" ? cleanup : () => ref(null);
  }
  if (ref) {
    ref.current = element;
  }
  return () => {
    if (ref) {
      ref.current = null;
    }
  };
};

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
  const options = args[0] as (LinkOptions<string> & LinkHandlers) | undefined;
  const {
    params,
    search,
    hash,
    replace,
    state,
    background,
    preload = "intent",
    matchSearch,
    ref,
    onClick,
  } = options ?? {};
  const router = useRouterContext("useLinkProps()");
  const pathname = useContext(PathnameContext);
  const store = usePendingPathContext("useLinkProps()");
  // React's use() can read a context conditionally, even when a link changes modes between renders.
  const needsState = search !== undefined || typeof params === "function" || matchSearch === true;
  const snapshot = needsState ? use(StateContext) : null;
  const href = useHref(router, snapshot, to, { params, search, hash });
  const url = useMemo(() => getInternals(router).codec().fromHref(href), [router, href]);
  const target = url?.pathname ?? "";
  const subscribe = useCallback(
    (notify: () => void) => (needsState ? () => {} : store.subscribe(target, notify)),
    [store, target, needsState],
  );
  const isPending = (): boolean => !needsState && store.isPending(target);
  const pending = useSyncExternalStore(subscribe, isPending, isPending);
  const compareSearch = matchSearch ?? search !== undefined;
  const attributes = useMemo(
    () =>
      linkAttributes(
        snapshot === null
          ? { ...pathLinkState(pathname, target, router.basePath || "/"), pending }
          : linkStateAt(router, snapshot, href, { matchSearch: compareSearch }),
      ),
    [router, snapshot, href, compareSearch, pathname, target, pending],
  );

  // Detaching a ref (including Strict Mode's extra cycle) must not preload the same element and href twice.
  const preloaded = useMemo(() => new WeakMap<HTMLAnchorElement, Set<string>>(), [router]);
  const anchorRef = useCallback<LinkAnchorProps["ref"]>(
    (element) => {
      if (element === null) {
        return;
      }
      const detach = attach(ref, element);
      if (preload === false || url === null || preloaded.get(element)?.has(href)) {
        return detach;
      }
      const listen = preload === "viewport" ? preloadInViewport : preloadOnIntent;
      const stop = listen(element, () => {
        const seen = preloaded.get(element) ?? new Set<string>();
        if (!seen.has(href)) {
          seen.add(href);
          preloaded.set(element, seen);
          router.preload(url);
        }
      });
      return () => {
        stop();
        detach();
      };
    },
    [router, href, url, preload, preloaded, ref],
  );
  return {
    ...attributes,
    href,
    ref: anchorRef,
    onClick(event) {
      onClick?.(event);
      // A plain anchor already reaches the router through the browser's navigation.
      if ((replace !== true && state === undefined && background === undefined) || !isPlainClick(event)) {
        return;
      }
      event.preventDefault();
      const behavior = { replace, state, background };
      if (url !== null && (typeof params === "function" || typeof search === "function")) {
        void router.navigate(url, behavior);
      } else {
        void router.navigate<string>(to, { params, search, hash, ...behavior });
      }
    },
  };
}

/**
 * An `<a>` to a route. The router intercepts the click as it does for any link, so a link opened in a new
 * tab or copied works as a plain one. Sets `aria-current="page"` while its pathname is the current one, and
 * `data-active` while the current page is that pathname or lies below it, such as to highlight a menu section.
 * By default, resting the mouse on it for 50 ms, touching it, or focusing it preloads the routes it leads to, once per href.
 *
 * @throws {RouterError} `router.invalid_target` when the href cannot be built, and `router.missing_provider`
 *   outside `RouterProvider`.
 */
export function Link<P extends RouteTarget>(props: LinkProps<P>): ReactNode {
  const { to, params, search, hash, replace, state, background, preload, matchSearch, onClick, ref, ...anchor } = props;
  const options = { params, search, hash, replace, state, background, preload, matchSearch, onClick, ref };
  const link = useLinkProps(to, ...([options] as HasOptions<P, LinkOptions<P> & LinkHandlers>));
  return createElement("a", { ...anchor, ...link });
}

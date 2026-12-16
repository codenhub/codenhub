// Link and useLinkProps: anchors to routes.
import {
  createElement,
  use,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type ElementType,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";

import { isEqual } from "./equal";
import { getInternals } from "./internal";
import {
  linkAttributes,
  linkStateAt,
  pageSegments,
  pathLinkState,
  preloadInViewport,
  preloadOnIntent,
  type LinkState,
} from "./link";
import { PageContext, useRenderedStateContext, useRouterContext } from "./react-context";
import type {
  CreatedLinkProps,
  LinkAnchorProps,
  LinkComponentProps,
  LinkHandlers,
  LinkOptions,
  LinkProps,
} from "./react-types";
import type { AnyRouter, RouterState, RouteTarget, TargetArgs } from "./types";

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
  page: RouterState<AnyRouter> | null,
  to: string,
  { params, search, hash }: LinkOptions<string>,
): string => {
  const last = useRef<HrefInput | null>(null);
  if (page !== null) {
    return getInternals(router).hrefAt(page, to, { params, search, hash });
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

const marksOf = (router: AnyRouter, state: RouterState<AnyRouter>, href: string, matchSearch: boolean): string => {
  let marks: LinkState;
  if (matchSearch) {
    marks = linkStateAt(router, state, href, { matchSearch });
  } else {
    // Without a query to compare, the pathnames decide, which is all most links need.
    const target = getInternals(router).codec().fromHref(href)?.pathname ?? "";
    const going = state.pending?.location.url.pathname;
    marks = {
      ...pathLinkState(state.location?.url.pathname ?? null, target, router.basePath || "/"),
      pending: going !== undefined && !!target && isEqual(pageSegments(going), pageSegments(target)),
    };
  }
  // Three characters: current, active, pending.
  return `${+marks.current}${+marks.active}${+marks.pending}`;
};

const flagsOf = (shown: string): LinkState => ({
  current: shown[0] === "1",
  active: shown[1] === "1",
  pending: shown[2] === "1",
});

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
  ...args: TargetArgs<LinkOptions<P> & LinkHandlers, P>
): LinkAnchorProps {
  return useAnchorProps(to, args[0] as (LinkOptions<string> & LinkHandlers) | undefined);
}

// What `useLinkProps` returns, for a pattern its caller already checked.
const useAnchorProps = (to: string, options: (LinkOptions<string> & LinkHandlers) | undefined): LinkAnchorProps => {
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
  const committed = useRenderedStateContext("useLinkProps()");
  const isBuilt = typeof params === "function" || typeof search === "function";
  // An href built from the current values follows the page being rendered, which a link mounting with it needs
  // before the provider commits it. React's use() can read a context conditionally, even when a link changes modes.
  const page = isBuilt ? use(PageContext) : null;
  const href = useHref(router, page, to, { params, search, hash });
  const compareSearch = matchSearch ?? search !== undefined;
  // The link's marks against the committed state, as text, so a new state renders the link again only when they
  // change.
  const marks = useMemo(() => {
    let seen: { readonly state: RouterState<AnyRouter>; readonly marks: string } | null = null;
    return (): string => {
      const state = committed.get();
      if (seen?.state !== state) {
        seen = { state, marks: marksOf(router, state, href, compareSearch) };
      }
      return seen.marks;
    };
  }, [committed, router, href, compareSearch]);
  const shown = useSyncExternalStore(committed.subscribe, marks, marks);
  const url = useMemo(() => getInternals(router).codec().fromHref(href), [router, href]);
  const attributes = useMemo(() => linkAttributes(flagsOf(shown)), [shown]);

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
};

/**
 * An `<a>` to a route. The router intercepts the click as it does for any link, so a link opened in a new
 * tab or copied works as a plain one. Sets `aria-current="page"` while its pathname is the current one, and
 * `data-active` while the current page is that pathname or lies below it, such as to highlight a menu section.
 * By default, resting the mouse on it for 50 ms, touching it, or focusing it preloads the routes it leads to, once per href.
 *
 * @throws {RouterError} `router.invalid_target` when the href cannot be built, and `router.missing_provider`
 *   outside `RouterProvider`.
 */
export function Link<P extends string>(props: LinkProps<P>): ReactNode {
  return useLinkElement("a", props);
}

/**
 * Makes a link component from an app's own component that renders an `<a>`, such as a design system's button. The
 * component receives what `useLinkProps` returns, `href`, `ref`, `onClick`, and the `aria-current`, `data-active`,
 * and `data-pending` marks, along with the rest of its own props, and puts them on its anchor. The link takes `to`
 * and the options `Link` takes, typed per route as `Link`'s are, besides the component's own props, and throws as
 * `Link` does. Call it once, outside any component, since React remounts a component whose identity changes.
 *
 * @example
 * ```tsx
 * const ButtonLink = createLink(Button);
 *
 * <ButtonLink to="/notes/:id" params={{ id: 1 }} variant="primary">Open</ButtonLink>;
 * ```
 *
 * @param component - Renders the anchor. Its props must accept an anchor's `href`, `ref`, and `onClick`.
 * @returns A component typed like `Link`, with the component's own props in place of an `<a>`'s attributes.
 */
export function createLink<Props extends LinkComponentProps>(
  component: ComponentType<Props>,
): <P extends string>(props: CreatedLinkProps<Props, P>) => ReactNode {
  return (props) => useLinkElement(component, props);
}

// Renders `component` with the anchor props of the link `props` describe, and the rest of `props` as its own.
const useLinkElement = (component: ElementType, props: unknown): ReactNode => {
  const { to, params, search, hash, replace, state, background, preload, matchSearch, onClick, ref, ...own } =
    props as LinkOptions<string> & LinkHandlers & { readonly to: string };
  const options = { params, search, hash, replace, state, background, preload, matchSearch, onClick, ref };
  const link = useAnchorProps(to, options);
  return createElement(component, { ...own, ...link });
};

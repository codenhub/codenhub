// The public types of `hadar/react`, and the route options it adds.
import type { AnchorHTMLAttributes, ComponentType, MouseEventHandler, ReactNode, Ref, RefCallback } from "react";

import type {
  AnyRouter,
  RegisteredRouter,
  RegisteredState,
  RouteAction,
  RouteData,
  RouteParams,
  RouterLocation,
  RouterState,
  RouteSearch,
  RouteTarget,
  RouteView,
  SearchUpdate,
  TargetOptions,
} from "./types";

// Named with its extension: the build copies this name into the declarations as written, and an app compiled with
// `"module": "nodenext"` finds no module without one (`declarations.test.ts`).
declare module "./types.js" {
  // oxlint-disable-next-line typescript/no-unused-vars -- A merged declaration repeats the type params of the one it extends.
  interface RouteOptions<Children extends readonly AnyRoute[], Search extends object> {
    /**
     * The component rendered for this route, such as `component: NoteList`. A layout renders its active child with
     * `<Outlet />`.
     *
     * Typed `unknown` and checked when rendered, as `outlets` and `lazyRoute`'s module are: typed as a component,
     * one whose return type depends on the registered router, such as a list built from `useRoute(...).data`,
     * made the router's type depend on itself, and every hook failed to compile (TypeScript 6.0.3).
     */
    readonly component?: unknown;
    /**
     * Rendered in place of the route, and the routes below it without their own, when one of them throws while
     * rendering, such as a `load` that failed. It shows until the next navigation.
     */
    readonly errorComponent?: ComponentType<RouteErrorProps>;
    /**
     * Rendered in place of the route while it suspends, such as on a `load` result read with `use()`, when the route
     * is new on screen. Navigations render in a transition, so a route already on screen keeps showing instead.
     */
    readonly pendingComponent?: ComponentType;
    /**
     * Milliseconds to wait before showing this route's `pendingComponent`. Set to `0` to show it at once.
     *
     * @defaultValue `RouterProvider`'s `pendingMs` (300 ms)
     */
    readonly pendingMs?: number;
    /**
     * Minimum milliseconds to keep this route's `pendingComponent` on screen once shown. Set to `0` for no minimum.
     *
     * @defaultValue `RouterProvider`'s `pendingMinMs` (400 ms)
     */
    readonly pendingMinMs?: number;
    /**
     * Components this route provides to named `<Outlet name>` slots of its ancestors' layouts, such as a sidebar.
     */
    readonly outlets?: Readonly<Record<string, unknown>> | undefined;
  }
}

/** The props of a route's `errorComponent`. */
export interface RouteErrorProps {
  /** What was thrown; `isNotFound(error)` tells a `notFound()`. */
  readonly error: unknown;
  /** Loads the page again, as `router.reload()` does, and renders it in place of the error. */
  readonly retry: () => Promise<void>;
}

/** Props of `RouterProvider`. */
export interface RouterProviderProps {
  /** The router, from `createRouter`. */
  readonly router: AnyRouter;
  /**
   * Rendered in place of every route when one throws while rendering and no route above it has its own
   * `errorComponent`, until the next navigation.
   */
  readonly errorComponent?: ComponentType<RouteErrorProps> | undefined;
  /**
   * Rendered while nothing is on screen yet: on the first load, while its guards run, and while the route tree
   * suspends with no route `pendingComponent` closer.
   */
  readonly pendingComponent?: ComponentType | undefined;
  /**
   * Milliseconds to wait before showing a `pendingComponent`, for the provider and routes without their own
   * `pendingMs`. Set to `0` to show it at once.
   *
   * @defaultValue `300`
   */
  readonly pendingMs?: number | undefined;
  /**
   * Minimum milliseconds a `pendingComponent` stays on screen once shown, for the provider and routes without
   * their own `pendingMinMs`. Set to `0` for no minimum.
   *
   * @defaultValue `400`
   */
  readonly pendingMinMs?: number | undefined;
  /**
   * Announces each page change to screen readers in a polite live region. `false` turns it off; a function returns
   * the text.
   *
   * @defaultValue reads `document.title` when it differs from the previous page's, then the first `<h1>`'s text, or
   * the last one's while a modal is open, then the pathname
   */
  readonly announce?: false | ((state: RouterState) => string) | undefined;
  /** The nonce the page's Content Security Policy requires on the router's inline scripts, when rendered on a server. */
  readonly nonce?: string | undefined;
  /** Rendered instead of the route tree, such as to place `<Routes>` for a page and a modal over it. */
  readonly children?: ReactNode;
}

/** Props of `Routes`. */
export interface RoutesProps {
  /**
   * The view to render, such as `useRouterState().background` behind a modal. `null` renders nothing.
   *
   * @defaultValue the current location and matches
   */
  readonly view?: RouteView | null | undefined;
  /**
   * Renders only the levels the page behind a modal, `useRouterState().background`, does not render already: from
   * the first level whose route, or whose pattern's params, differ. Hooks inside still read the levels above, such
   * as a shared layout's data. Without a page behind, the whole chain renders, as for a modal's URL opened directly.
   * Lets a modal route stay inside the layout it shares with the page behind, which would otherwise render twice.
   *
   * @defaultValue false
   */
  readonly skipShared?: boolean | undefined;
}

/** Props of `Outlet`. */
export interface OutletProps {
  /**
   * Renders a named slot instead of the active child: the first `outlets[name]` component of the levels from the
   * leaf up to this one, or nothing when none provides it.
   */
  readonly name?: string | undefined;
}

/** What `lazyRoute` returns, to spread into a route's options. */
export interface LazyRoute {
  /** The component, rendered once its module has loaded. */
  readonly component: ComponentType;
  /** Starts loading the module, such as when a link to the route is pointed at. */
  readonly preload: () => Promise<unknown>;
}

/** What `useRoute` returns. Every value is URL-derived input. */
export interface ActiveRoute<P extends string> {
  /**
   * Percent-decoded params, as the routes' `params` parsed them; `*` holds the rest of the path still
   * percent-encoded.
   */
  readonly params: RouteParams<RegisteredRouter, P>;
  /** The search values of the route and its parents. */
  readonly search: RouteSearch<RegisteredRouter, P>;
  /**
   * What the route's `load` hook returned for this page, such as a promise to read with `use()`, or `undefined`
   * for a route without one. Throws the hook's error.
   */
  readonly data: RouteData<RegisteredRouter, P>;
  /**
   * What the route's `action` returned, awaited, for the submission that led to this page, or `undefined`. Throws
   * what the action threw.
   */
  readonly action: RouteAction<RegisteredRouter, P>;
  /**
   * Navigates to the current page with new search values: an object merged over the current ones, or a
   * function from the current ones to the next, such as `(search) => ({ ...search, page: search.page + 1 })`.
   * The page's params and fragment are kept. Called from a layout, it keeps the page below it too.
   *
   * @returns What `navigate` returns.
   */
  setSearch(update: SearchUpdate<RegisteredRouter, P>, options?: SearchOptions): Promise<boolean>;
}

/** Options of {@link ActiveRoute.setSearch}. */
export interface SearchOptions {
  /** Replaces the current history entry instead of adding one, such as for a filter typed letter by letter. */
  readonly replace?: boolean | undefined;
  /** State stored with the history entry, typed through `Register`'s `state`. */
  readonly state?: RegisteredState | undefined;
}

/** Where a link goes and how it behaves, as `Link` and `useLinkProps` take it. */
export type LinkOptions<P extends string> = TargetOptions<RegisteredRouter, P> & {
  /** Replaces the current history entry instead of adding one. */
  readonly replace?: boolean | undefined;
  /** State stored with the history entry, typed through `Register`'s `state`. */
  readonly state?: RegisteredState | undefined;
  /**
   * Keeps a page on screen behind the link's, such as for a modal: `true` keeps the page shown now (or its own
   * background when it has one); a location keeps that page.
   */
  readonly background?: true | RouterLocation | undefined;
  /**
   * When to preload the routes the link leads to: when the pointer rests on it, or it is touched or focused, when it
   * enters the viewport, or never.
   *
   * @defaultValue `"intent"`
   */
  readonly preload?: "intent" | "viewport" | false | undefined;
  /**
   * Whether `aria-current` and `data-active` also compare the query.
   *
   * @defaultValue `true` when `search` is given
   */
  readonly matchSearch?: boolean | undefined;
};

/** The props `useLinkProps` returns, to spread on an `<a>`. */
export interface LinkAnchorProps {
  readonly href: string;
  /** Attaches preloading; merged with the `ref` given in the options. */
  readonly ref: RefCallback<HTMLAnchorElement>;
  readonly onClick: MouseEventHandler<HTMLAnchorElement>;
  readonly "aria-current"?: "page";
  readonly "data-active"?: "";
  readonly "data-pending"?: "";
}

/** The handlers `useLinkProps` takes besides the link's options, which run before its own. */
export interface LinkHandlers {
  /** Runs before the router's; calling `preventDefault()` stops the router. */
  readonly onClick?: MouseEventHandler<HTMLAnchorElement> | undefined;
  /** Merged with the returned `ref`. */
  readonly ref?: Ref<HTMLAnchorElement> | undefined;
}

type AnchorProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">;

/**
 * Props of `Link`: a route, its params and search values, how the link behaves, and the attributes of an `<a>`.
 * For several patterns, such as `LinkProps<"/notes" | "/notes/:id">` typing a list of links kept as data, each
 * entry is checked against the route its `to` names. Without a pattern, it covers every route of the app, which
 * costs TypeScript more than in proportion to the number of routes when such props are spread into a link.
 */
export type LinkProps<P extends string = RouteTarget> =
  // Any string rather than a route's pattern, here and in `Link`: TypeScript builds the props of a type parameter's
  // constraint each time it types a link's attributes, which for a pattern would be every route's. Distributed over
  // the patterns, so a union of them is one set of props per route rather than one for all. A string that names no
  // route gets only `to`, which reports it, besides an `<a>`'s attributes.
  P extends RouteTarget ? LinkPropsOf<P> : AnchorProps & { readonly to: RouteTarget };

type LinkPropsOf<P extends string> = AnchorProps &
  LinkOptions<P> & {
    /** The route's full pattern, such as `"/users/:id"`. */
    readonly to: P;
    /** Merged with the ref that attaches preloading. */
    readonly ref?: Ref<HTMLAnchorElement> | undefined;
  };

/** What a component given to `createLink` must accept: the anchor props `useLinkProps` returns. */
export type LinkComponentProps = LinkHandlers & { readonly href?: string | undefined };

/**
 * Props of a link `createLink` made: its component's own, without the ones the link sets, and a link's, typed per
 * route as {@link LinkProps} are.
 */
export type CreatedLinkProps<Props, P extends string = RouteTarget> = P extends RouteTarget
  ? ComponentOwnProps<Props> & LinkOptions<P> & { readonly to: P }
  : ComponentOwnProps<Props> & { readonly to: RouteTarget };

// The props of a component given to `createLink` that the link does not set. Distributed over a union of props, since
// `Omit` of a union keeps only the keys its members share.
type ComponentOwnProps<Props> = Props extends unknown ? Omit<Props, "href" | "to" | keyof LinkOptions<string>> : never;

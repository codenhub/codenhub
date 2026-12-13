import type { SearchInputValues } from "./search";
import type {
  AnyRoute,
  RegisteredRouter,
  Route,
  RouteBuilder,
  RouteChildren,
  RouteHooks,
  RouteOptions,
  RouteTarget,
  TargetArgs,
  TargetOptions,
} from "./types";

/** A link or navigation target as the runtime reads it, whatever the router's types. */
export interface TargetInput {
  readonly params?: Readonly<Record<string, unknown>>;
  readonly search?: SearchInputValues | ((current: Readonly<Record<string, unknown>>) => SearchInputValues);
  readonly hash?: string;
  readonly replace?: boolean;
  readonly state?: unknown;
}

/** Where a route's `redirect` hook sends the user, as {@link redirect} describes it. */
export class Redirect extends Error {
  override readonly name = "Redirect";
  /** The pattern of the target route. */
  readonly to: string;
  /** The target's params, search values, and fragment. */
  readonly options: TargetInput | undefined;

  constructor(to: string, options?: TargetInput) {
    super(`Redirect to ${to}`);
    this.to = to;
    this.options = options;
  }
}

/**
 * Describes a redirect for a route's `redirect` hook to throw, typed like a link through `Register`. Throwing it,
 * rather than returning it, keeps the hook's return type free of the router, so the routes need no annotation.
 *
 * @example
 * ```ts
 * route("/account", {
 *   redirect: async ({ location }) => {
 *     if (!(await isSignedIn())) {
 *       throw redirect("/login", { search: { next: location.url.pathname } });
 *     }
 *   },
 * });
 * ```
 * @param to - The pattern of the target route.
 * @param args - Its params, search values, and fragment, as for `href()`.
 * @returns The redirect, which the router builds into a URL under its `basePath`.
 */
export function redirect<P extends RouteTarget<RegisteredRouter>>(
  to: P,
  ...args: TargetArgs<TargetOptions<RegisteredRouter, P>, P>
): Redirect {
  return new Redirect(to, args[0] as TargetInput | undefined);
}

/**
 * Defines a route. Patterns are made of static segments, `:name` params, optional `:name?` params, and a
 * trailing `*` that matches the rest of the path. A child's pattern is relative to its parent's.
 *
 * @param pattern - The route's pattern, starting with `/`.
 * @param options - Child routes, as a list or a function of `route` typed for them, the search function, the
 *   `params` parser, the `load`, `preload`, and `redirect` hooks, and adapter fields such as React's `component`.
 * @returns The route definition. Patterns are checked by {@link createRouter}.
 */
export function route<
  const P extends string,
  const Children extends readonly AnyRoute[] = [],
  const Search extends object = Record<never, never>,
  Data = undefined,
  Params extends object = Record<never, never>,
>(
  pattern: P,
  options: RouteOptions<Children, Search> &
    RouteHooks<NoInfer<P>, NoInfer<Search>, Data, Params> &
    RouteChildren<Children, NoInfer<P>, NoInfer<Search>, NoInfer<Params>> = {},
): Route<P, NoInfer<Children>, NoInfer<Search>, NoInfer<Data>, NoInfer<Params>> {
  const { children } = options;
  return {
    pattern,
    options:
      typeof children === "function"
        ? { ...options, children: children(route as RouteBuilder<P, Search, Params>) }
        : options,
  } as Route<P, Children, Search, Data, Params>;
}

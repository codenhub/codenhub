import { invalidRoute } from "./errors";
import type { SearchInputValues } from "./search";
import type {
  AnyRoute,
  Group,
  GroupBuilder,
  RegisteredRouter,
  RouteBuilder,
  RouterLocation,
  RouteTarget,
  TargetArgs,
  TargetOptions,
} from "./types";

type EmptyObject = Record<never, never>;

/** A link or navigation target as the runtime reads it, whatever the router's types. */
export interface TargetInput {
  readonly params?:
    | Readonly<Record<string, unknown>>
    | ((current: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>);
  readonly search?: SearchInputValues | ((current: Readonly<Record<string, unknown>>) => SearchInputValues);
  readonly hash?: string;
  readonly replace?: boolean;
  readonly state?: unknown;
  readonly background?: true | RouterLocation;
}

/** The key under which a {@link Group} holds its name, which tells a group from a route. */
export const GROUP: unique symbol = Symbol("hadar.group");

const GROUP_NAME = /^[A-Za-z0-9_.-]+$/;

// Options a group cannot have, since they belong to a route that owns a URL or an action.
const URL_OPTIONS = ["search", "params", "action", "notFound", "acceptCrossSite"] as const;

/** Whether `route` is a {@link Group}. */
export function isGroup(route: AnyRoute): route is Group {
  return GROUP in route;
}

/**
 * Where a route's `guard` or `action` sends the user, as {@link redirect} describes it. Exported as a type only:
 * check for it with {@link isRedirect}.
 */
export class Redirect extends Error {
  override readonly name = "Redirect";
  /** The pattern of the target route, or a URL of the page's origin. */
  readonly to: string | URL;
  /** The target's params, search values, and fragment, for a pattern. */
  readonly options: TargetInput | undefined;
  /** Whether the app trusts the URL to be on another origin, which then loads as a document. */
  readonly external: boolean;

  constructor(to: string | URL, options?: TargetInput, external = false) {
    super(`Redirect to ${String(to)}`);
    this.to = to;
    this.options = options;
    this.external = external;
  }
}

// One signature for patterns and URLs, as `Router.navigate` has: as two overloads, a call matching neither was
// reported against the URL form, "not assignable to parameter of type 'URL'", for a misspelled pattern.
/**
 * Describes a redirect for a route's `guard` or `action` to throw: to a route, typed like a link through
 * `Register`, or to a URL the app holds, such as one stored before sending the user to sign in. Throwing it,
 * rather than returning it, keeps the hook's return type free of the router, so the routes need no annotation. As
 * with `navigate()`, only a URL of the page's origin is followed: another origin makes the navigation fail with
 * `router.invalid_target`, unless `external` is set.
 *
 * @example
 * ```ts
 * route("/account", {
 *   guard: async ({ location }) => {
 *     if (!(await isSignedIn())) {
 *       throw redirect("/login", { search: { next: location.url.pathname } });
 *     }
 *   },
 * });
 *
 * route("/oauth/consent", {
 *   action: async ({ formData }) => {
 *     const client = await registeredClient(formData.get("client_id"));
 *     const callback = new URL(client.redirectUri);
 *     callback.searchParams.set("code", await issueCode(client));
 *     throw redirect(callback, { external: true });
 *   },
 * });
 * ```
 * @param to - The pattern of the target route, or the URL to go to.
 * @param args - For a pattern, its params, search values, and fragment, as for `href()`. For a URL,
 *   `external: true` states that the app trusts `to`, so a URL of another origin is followed: the browser loads it
 *   as a document, without asking blockers again, and `router.load` returns it as an absolute `redirect`. Pass only
 *   a URL the app built or checked, such as a client's registered redirect URI, never one read from the request,
 *   such as a `next` query value, which would make the app an open redirect. A `javascript:`, `data:`, or
 *   `vbscript:` URL fails with `router.invalid_target` even when external.
 * @returns The redirect, which the router builds into a URL under its `basePath` for a pattern.
 */
export function redirect<P extends RouteTarget<RegisteredRouter> | URL>(
  to: P,
  ...args: [P] extends [string]
    ? TargetArgs<TargetOptions<RegisteredRouter, P>, P>
    : [options?: { readonly external?: boolean }]
): Redirect;
export function redirect(to: string | URL, ...args: readonly unknown[]): Redirect {
  if (to instanceof URL) {
    return new Redirect(to, undefined, (args[0] as { external?: boolean } | undefined)?.external === true);
  }
  return new Redirect(to, args[0] as TargetInput | undefined);
}

/** Thrown by {@link notFound}: the URL names nothing. Exported as a type only: check for it with {@link isNotFound}. */
export class NotFound extends Error {
  override readonly name = "NotFound";

  constructor() {
    super("Not found");
  }
}

/**
 * Signals that the URL names nothing, such as a record that does not exist. Thrown from a `guard`, matching falls
 * through to the next route that matches the URL, such as a `/*` catch-all; from `load` or `action`, it reaches the
 * route's error component as a {@link NotFound}; on a server, `router.load` answers 404.
 *
 * @throws {NotFound} Always.
 */
export function notFound(): never {
  throw new NotFound();
}

/**
 * Whether `error` is what {@link redirect} builds, such as in a wrapper that reports a hook's errors and rethrows
 * them, so a redirect to the sign-in page is not reported as a failure.
 */
export function isRedirect(error: unknown): error is Redirect {
  return error instanceof Redirect;
}

/** Whether `error` is what {@link notFound} throws, such as in an error component. */
export function isNotFound(error: unknown): error is NotFound {
  return error instanceof NotFound;
}

function childrenOf(owner: string, options: Readonly<Record<string, unknown>>, children: unknown): readonly AnyRoute[] {
  if (options.children !== undefined) {
    throw invalidRoute(
      `The children of ${owner} are the argument after its options, such as route("/a", {}, (route) => [route("/b")]), not a "children" option.`,
    );
  }
  if (typeof children !== "function") {
    throw invalidRoute(
      `The children of ${owner} must be a function of route and group, such as (route) => [route("/a")], not ${
        Array.isArray(children) ? "an array" : typeof children
      }.`,
    );
  }
  const list: unknown = (children as (route: unknown, group: unknown) => unknown)(route, group);
  if (!Array.isArray(list)) {
    throw invalidRoute(`The children function of ${owner} must return an array of routes.`);
  }
  return list as readonly AnyRoute[];
}

/**
 * Defines a route. Patterns are made of static segments, `:name` params, optional `:name?` params, and a
 * trailing `*` that matches the rest of the path. A child's pattern is relative to its parent's.
 *
 * @example
 * ```ts
 * route("/users/:id", { load: ({ params }) => getUser(params.id) }, (route) => [route("/"), route("/posts")]);
 * ```
 * @param pattern - The route's pattern, starting with `/`.
 * @param options - The search function, the `params` parser, the `load`, `preload`, `guard`, and `action` hooks,
 *   and adapter fields such as React's `component`.
 * @param children - The child routes, as a function of `route` and `group` typed for them, whose patterns are
 *   relative to this one. A route with children matches only through one of them.
 * @returns The route definition. Patterns are checked by `createRouter`.
 * @throws {RouterError} `router.invalid_route` when `children` is not a function, such as an array, or is given
 *   as an option.
 */
export const route: RouteBuilder<"", EmptyObject, EmptyObject> = ((
  pattern: string,
  options: Readonly<Record<string, unknown>> = {},
  children?: unknown,
): AnyRoute => {
  if (children === undefined && options.children === undefined) {
    return { pattern, options };
  }
  return { pattern, options: { ...options, children: childrenOf(`route "${pattern}"`, options, children) } };
}) as RouteBuilder<"", EmptyObject, EmptyObject>;

/**
 * Defines a group: a named layout without a path, such as one whose `guard` requires sign-in for every route in it.
 * Its routes' patterns are relative to the group's parent, and hooks read it as `"(name)"`, as
 * `useRoute("(auth)")` does. A group is never a link target.
 *
 * @example
 * ```ts
 * group("auth", { guard: requireSession }, (route) => [route("/settings"), route("/billing")]);
 * ```
 * @param name - The group's name: letters, digits, `_`, `.`, and `-`, unique in the route tree.
 * @param options - The `guard`, `load`, and `preload` hooks, and adapter fields such as React's `component`.
 * @param children - The routes of the group, as a function of `route` and `group` typed for them.
 * @returns The group. Names are checked for uniqueness by `createRouter`.
 * @throws {RouterError} `router.invalid_route` when `name` is not a valid name, `children` is missing, not a
 *   function, or given as an option, or an option a group cannot have, such as `search`, is given.
 */
export const group: GroupBuilder<"", EmptyObject, EmptyObject> = ((
  name: string,
  options: Readonly<Record<string, unknown>> = {},
  children?: unknown,
): Group => {
  if (typeof name !== "string" || !GROUP_NAME.test(name)) {
    throw invalidRoute(
      `A group name must be made of letters, digits, "_", ".", and "-", not ${JSON.stringify(String(name))}.`,
    );
  }
  for (const key of URL_OPTIONS) {
    if (options?.[key] !== undefined) {
      throw invalidRoute(`Group "${name}" cannot have "${key}", which belongs to a route with a path.`);
    }
  }
  const owner = `group "${name}"`;
  if (children === undefined && options.children === undefined) {
    throw invalidRoute(`The ${owner} must have children.`);
  }
  return {
    pattern: `(${name})`,
    options: { ...options, children: childrenOf(owner, options, children) },
    [GROUP]: name,
  } as Group;
}) as GroupBuilder<"", EmptyObject, EmptyObject>;

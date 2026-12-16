import type { InspectEvent } from "./inspect";
import type { HasRequiredParams, JoinPatterns, PathParams, PathParamsInput } from "./pattern";

// `Record<never, never>` rather than `{}`, which would accept any non-nullish value.
type EmptyObject = Record<never, never>;

declare const noLoad: unique symbol;
// What a route's `Data` is inferred as when it has no `load`, which `undefined` cannot stand for: a `load` that
// returns `undefined` still shadows an ancestor's result as its children's `parent`.
interface NoLoad {
  readonly [noLoad]: true;
}

// The data a route exposes: `undefined` without a `load`.
type LoadedData<Data> = [Data] extends [NoLoad] ? undefined : Data;

// What the children of a route receive as `parent`: the route's own `load` result, or its parent's without one.
type ChildParentData<Data, ParentData> = [Data] extends [NoLoad] ? ParentData : Data;

/**
 * Options of a {@link route}. Rendering adapters add their own fields by augmenting this interface, as
 * `hadar/react` adds `component`. A {@link group} takes them too, except `search`.
 */
export interface RouteOptions<
  // oxlint-disable-next-line no-unused-vars -- Kept, so an adapter's or an app's augmentation keeps its type params.
  Children extends readonly AnyRoute[] = readonly AnyRoute[],
  Search extends object = object,
> {
  /**
   * Turns the URL's query into this route's search values, merged with those of its parents: a function of
   * the query, or a schema of a validator that implements Standard Schema, such as zod or valibot. Return
   * defaults for missing or invalid values rather than throwing: an error thrown here reaches whoever reads
   * `search`, such as a React error boundary.
   *
   * A schema validates the query as an object whose values are strings, or arrays of strings for a key the
   * query repeats. A key it rejects is left out and the rest validated again, so a default the schema gives
   * applies, and it must validate synchronously.
   */
  readonly search?: ((query: URLSearchParams) => Search) | StandardSchema<Search>;
}

/**
 * A schema of a validator that implements Standard Schema (https://standardschema.dev), such as zod, valibot,
 * or ArkType, as a route's `search` and `params` accept it.
 */
export interface StandardSchema<Output = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: unknown; readonly output: Output } | undefined;
  };
}

/** What a {@link StandardSchema} returns for a value, as Standard Schema defines it. Internal: not exported by the package. */
export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | {
      readonly issues: readonly {
        readonly message: string;
        readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
      }[];
      readonly value?: undefined;
    };

/**
 * The child routes of a route or group, the last argument of {@link route} and {@link group}: a function of `route`
 * and `group` typed for the children of a route whose full pattern is `Pattern`, so their hooks see its params,
 * search values, and `load` result with their types. Build the children with these arguments, not the module's
 * exports. The router calls the function once, when the route is defined.
 */
export type RouteChildren<
  Children extends readonly AnyRoute[],
  Pattern extends string,
  Search extends object,
  Params extends object,
  ParentData = undefined,
> = (
  route: RouteBuilder<Pattern, Search, Params, ParentData>,
  group: GroupBuilder<Pattern, Search, Params, ParentData>,
) => Children;

// Declared invariant: measuring the variance of `RouteBuilder` and `GroupBuilder`, which refer to each other, cost
// about 230,000 instantiations in every program that passed a `children` function (TypeScript 6.0.3).
// `children` is an argument of its own, after the options, rather than an option: TypeScript types the arguments
// of a call in order, so the children see the `load` result whatever the order of the options. As an option
// written before `load`, they saw none, and that `load` failed to compile (TypeScript 6.0.3).
/**
 * `route`, typed for the children of a route whose full pattern is `Prefix`, whose search values, its parents'
 * included, are `ParentSearch`, whose parsed params are `ParentParams`, and whose nearest `load` result, its own
 * or an ancestor's, is `ParentData`. {@link RouteBuilderFor} names these, for children built in a file of their own.
 */
export type RouteBuilder<
  in out Prefix extends string,
  in out ParentSearch extends object,
  in out ParentParams extends object,
  in out ParentData = undefined,
> = <
  const P extends string,
  const Children extends readonly AnyRoute[] = [],
  const Search extends object = EmptyObject,
  Data = NoLoad,
  Params extends object = EmptyObject,
  Action = undefined,
>(
  pattern: P,
  options?: RouteOptions<Children, Search> &
    RouteHooks<
      NoInfer<P>,
      NoInfer<Merge<ParentSearch, Search>>,
      Data,
      Params,
      NoInfer<JoinPatterns<Prefix, P>>,
      ParentParams,
      ParentData,
      Action
    >,
  children?: RouteChildren<
    Children,
    NoInfer<JoinPatterns<Prefix, P>>,
    NoInfer<Merge<ParentSearch, Search>>,
    NoInfer<Merge<ParentParams, Params>>,
    NoInfer<ChildParentData<Data, ParentData>>
  >,
) => Route<P, NoInfer<Children>, NoInfer<Search>, NoInfer<LoadedData<Data>>, NoInfer<Params>, NoInfer<Action>>;

/**
 * `group`, typed for the children of a route whose full pattern is `Prefix`, as {@link RouteBuilder} is for
 * `route`. A group adds a level without a path, so its own hooks see the parent's params and search values.
 */
export type GroupBuilder<
  in out Prefix extends string,
  in out ParentSearch extends object,
  in out ParentParams extends object,
  in out ParentData = undefined,
> = <const N extends string, const Children extends readonly AnyRoute[], Data = NoLoad>(
  name: N,
  options: GroupOptions<Prefix, ParentSearch, ParentParams, ParentData, Children, Data>,
  children: RouteChildren<Children, Prefix, ParentSearch, ParentParams, NoInfer<ChildParentData<Data, ParentData>>>,
) => Group<N, NoInfer<Children>, NoInfer<LoadedData<Data>>>;

/**
 * Describes the route that children built in a file of their own belong to, for {@link RouteBuilderFor} and
 * {@link GroupBuilderFor}.
 */
export interface ParentRoute {
  /** The parent's full pattern, its ancestors' included, such as `"/orgs/:org"`. */
  readonly pattern: string;
  /** The search values of the parent and its ancestors, merged. */
  readonly search?: object;
  /**
   * What the `params` parsers of the parent and its ancestors return, merged. Leave it out when none has one: the
   * path's params, as strings, come from `pattern`.
   */
  readonly parsedParams?: object;
  /** The nearest `load` result, the parent's own or an ancestor's. */
  readonly data?: unknown;
}

/**
 * The `route` argument of a children function written apart from its parent, such as in a file of its own, for
 * the parent that `Parent` describes.
 *
 * @example
 * ```ts
 * // org-routes.ts
 * export const orgRoutes = (
 *   route: RouteBuilderFor<{ pattern: "/orgs/:org"; data: Promise<Org> }>,
 * ) => [route("/projects/:id", { load: ({ params, parent }) => getProject(params.org, params.id, parent) })];
 *
 * // routes.ts: through an arrow, so TypeScript types the parent's `load` before checking `orgRoutes`.
 * route("/orgs/:org", { load: ({ params }) => getOrg(params.org) }, (route) => orgRoutes(route));
 * ```
 */
export type RouteBuilderFor<Parent extends ParentRoute> = RouteBuilder<
  Parent["pattern"],
  OrEmpty<Parent["search"]>,
  OrEmpty<Parent["parsedParams"]>,
  Parent extends { readonly data: infer Data } ? Data : undefined
>;

/** The `group` argument of a children function written apart from its parent, as {@link RouteBuilderFor} is. */
export type GroupBuilderFor<Parent extends ParentRoute> = GroupBuilder<
  Parent["pattern"],
  OrEmpty<Parent["search"]>,
  OrEmpty<Parent["parsedParams"]>,
  Parent extends { readonly data: infer Data } ? Data : undefined
>;

type OrEmpty<T> = [T] extends [object] ? T : EmptyObject;

/**
 * Options of a {@link group}: the adapter fields of a route, such as React's `component`, and the `guard`, `load`,
 * and `preload` hooks. A group owns no URL, so it has no `search`, `params`, `action`, `notFound`, or
 * `acceptCrossSite`.
 */
export type GroupOptions<
  Prefix extends string,
  ParentSearch extends object,
  ParentParams extends object,
  ParentData,
  Children extends readonly AnyRoute[],
  Data,
> = Omit<RouteOptions<Children, EmptyObject>, "search"> & {
  /** As a route's `guard`, asked for every page below the group. */
  readonly guard?: ((context: HookContext<Prefix, ParentSearch, ParentParams>) => void | Promise<void>) | undefined;
  /** As a route's `load`; its result is the `parent` of the loads below the group. */
  readonly load?: ((context: LoadContext<Prefix, ParentSearch, ParentParams, ParentData>) => Data) | undefined;
  /** As a route's `preload`. */
  readonly preload?: ((context: HookContext<Prefix, ParentSearch, ParentParams>) => unknown) | undefined;
  /** As a route's `staleTime`. @defaultValue `Infinity` */
  readonly staleTime?: number | undefined;
};

// A child's value replaces its parent's of the same key, as the runtime merge does; nothing to merge keeps the type.
type Merge<Parent, Own> = [keyof Parent] extends [never] ? Own : Omit<Parent, keyof Own> & Own;

/**
 * The value given to `createRouter({ context })`, such as the session or a query client, which every hook
 * receives. Typed through {@link Register}'s `context`; `unknown` when it is not declared.
 */
export type RegisteredContext = Register extends { context: infer C } ? C : unknown;

/**
 * The state stored with history entries, as `navigate({ state })` and a link's `state` give it. Typed through
 * {@link Register}'s `state`; `unknown` when it is not declared. The router never validates it: an entry from
 * before a deploy may hold an older shape, so the type is a promise the app keeps.
 */
export type RegisteredState = Register extends { state: infer S } ? S : unknown;

/**
 * What a route's `guard` and `preload` receive about the URL being entered. `location`, `params`, and `search` are
 * URL-derived input; `context` is the app's object and `signal` the navigation's cancellation signal.
 * `params` holds the whole URL's params, typed by the route's pattern, its parents' included for a route built
 * by a parent's `children` function; `search` holds the values of the route and its parents, computed on first
 * read.
 */
export interface HookContext<
  Pattern extends string = string,
  Search extends object = object,
  Params extends object = EmptyObject,
> {
  /** The URL being entered. */
  readonly location: RouterLocation;
  /** Percent-decoded params of the whole match, as each route's `params` parsed them. */
  readonly params: string extends Pattern
    ? Readonly<Record<string, unknown>>
    : ParsedParams<PathParams<Pattern>, Params> & Readonly<Record<string, unknown>>;
  /** The search values of the route and its parents. */
  readonly search: Search;
  /**
   * The value given to `createRouter({ context })`, typed through `Register`'s `context`. The router does not
   * watch it: after it changes, such as on sign-in or sign-out, call `router.invalidate()` to ask the guards again.
   */
  readonly context: RegisteredContext;
  /**
   * Aborted when the navigation is cancelled, such as by a newer one, and for `load`, when its result is
   * dropped: the page is left before it finished, is loaded again, or its history entry is gone; never for
   * `preload` from a link.
   */
  readonly signal: AbortSignal;
}

/** What a route's `load` receives: the hook context plus the nearest ancestor's `load` result. */
export interface LoadContext<
  Pattern extends string = string,
  Search extends object = object,
  Params extends object = EmptyObject,
  ParentData = unknown,
> extends HookContext<Pattern, Search, Params> {
  /**
   * What the nearest ancestor route or group with a `load` returned for this page, as it returned it, such as
   * its promise; `undefined` when none has one. The router does not await it. Reading it makes this `load`
   * depend on it, so this one runs again whenever the ancestor's result changes.
   */
  readonly parent: ParentData;
}

/** What a route's `action` receives: the hook context plus the submitted form. */
export interface ActionContext<
  Pattern extends string = string,
  Search extends object = object,
  Params extends object = EmptyObject,
> extends HookContext<Pattern, Search, Params> {
  /** The submitted form's data. */
  readonly formData: FormData;
  /** The server request, for `router.load`; `undefined` in the browser. */
  readonly request: Request | undefined;
  /**
   * Never aborted in the browser: a save keeps going when the user navigates or submits again, since the server
   * may already have it, and once it finishes the page on screen loads again. For `router.load`, aborted when the
   * request's signal aborts, such as when the client disconnects, or when a newer `router.load` replaces it.
   */
  readonly signal: AbortSignal;
}

// Params with the values a route's `params` parsed in place of the strings of the URL.
type ParsedParams<Raw, Parsed> = Simplify<Omit<Raw, keyof Parsed> & Readonly<Parsed>>;

/**
 * What a route's `params` option accepts: a function of the params of the route's own pattern, or a schema of
 * them, that returns their values, such as `id` as a number. A function returning `null` or `undefined` or throwing,
 * or a schema rejecting them, makes the route not match the URL, so the URL falls through to another route, such as
 * a `/*` catch-all.
 */
export type ParamsParser<Pattern extends string = string, Params extends object = object> =
  | ((params: PathParams<Pattern>) => Params | null | undefined)
  | StandardSchema<Params>;

/**
 * Functions {@link route} calls as a URL is entered, and its other per-route settings. `Pattern` is the route's
 * own, relative one, which `params` parses; the other hooks see the params of `FullPattern`, with the values
 * `ParentParams` parsed. `ParentData` is the nearest ancestor's `load` result.
 */
export interface RouteHooks<
  Pattern extends string = string,
  Search extends object = object,
  Data = unknown,
  Params extends object = EmptyObject,
  FullPattern extends string = Pattern,
  ParentParams extends object = EmptyObject,
  ParentData = unknown,
  ActionData = unknown,
> {
  /**
   * Parses the params of the route's own pattern, such as an id as a number, and decides whether the route
   * matches: a function returning the values, or `null` to not match (as a throw does), or a Standard Schema. A route whose
   * `params` reject a URL does not match it, so the URL falls through to the next route that does, such as a
   * `/*` catch-all, instead of rendering the route with a value it cannot use. It runs while matching, so it must
   * be synchronous and cheap. Parsed values are written back to a URL as search values are: a number as its
   * decimal string, and an object through its `toJSON()`.
   */
  readonly params?: ParamsParser<Pattern, Params> | undefined;
  /**
   * Loads what the route's page shows, such as its data, and returns it, typically as a promise that a
   * component reads with React's `use()`, as `useRoute(pattern).data`. A navigation starts it before the page
   * renders, and the router does not wait for it, so the page suspends where it reads the result while the
   * current page stays on screen. A link to the page starts it when the mouse rests on it, or when it is touched
   * or focused, and the navigation that follows takes that result; a navigation elsewhere aborts it. The result
   * is kept while the page is on screen, and a navigation keeps it when the route's own params and the search
   * values the hook read are unchanged, its `parent` is unchanged if it read it, and it is younger than
   * `staleTime`, as for a layout whose child changes or a filter it does not read; a hook that reads every value,
   * such as by spreading `search`, or that has not finished, loads again on any change, and one that takes
   * `params` or `search` at all loads again when a key comes or goes, since `in` leaves no trace; one that reads
   * `location` on any change of the query, values no route parses included. A navigation to the page on screen
   * loads it again. An error it throws is thrown where the data is read; throw `notFound()` for a record that
   * does not exist.
   */
  readonly load?:
    | ((context: LoadContext<FullPattern, Search, Merge<ParentParams, Params>, ParentData>) => Data)
    | undefined;
  /**
   * Starts loading what the route needs without keeping the result, such as its code, when the mouse rests on a
   * link to it, or the link is touched or focused, and when a navigation enters it. The router does not wait for
   * it. Errors are reported, as uncaught errors are, and never stop a navigation. It may be called more than once
   * for one URL, so let a cache answer the second call, as the module loader does for `import()`. For data the
   * page reads, use `load`.
   */
  readonly preload?: ((context: HookContext<FullPattern, Search, Merge<ParentParams, Params>>) => unknown) | undefined;
  /**
   * Decides, before the route is shown, whether the user may see it, such as whether they are signed in. To send
   * them elsewhere, throw `redirect()`, whose target replaces the current history entry; to let the URL fall
   * through to the next route that matches it, such as a `/*` catch-all, throw `notFound()`; to show the route,
   * return. Parents are asked before their children, and nothing is shown until every one has answered. Any other
   * error shows in place of the route and those below it, through the nearest `errorComponent` in React, and
   * their `load` hooks do not run; `router.load` rejects with it.
   *
   * A guard runs again only when what it read changed: a param or search value it read, a key that comes or goes
   * in `params` or `search` when it took them, or the URL when it read `location`. It always runs again on Back and
   * Forward, `reload()`, `invalidate()` without a filter or with one that selects its level, a form submission, and
   * the first navigation. The router does not watch `context`: after sign-in or sign-out, call `router.invalidate()`.
   */
  readonly guard?:
    | ((context: HookContext<FullPattern, Search, Merge<ParentParams, Params>>) => void | Promise<void>)
    | undefined;
  /**
   * Handles a form submission to this route: a `<form method="post">` the router intercepts,
   * `navigation.submit()`, or a POST to `router.load`. Throw `redirect()` to send the user elsewhere (the
   * submission's entry is replaced); otherwise the returned value, awaited, becomes `useRoute(pattern).action`,
   * every kept `load` result is dropped, and the page's loads run again.
   */
  readonly action?:
    | ((context: ActionContext<FullPattern, Search, Merge<ParentParams, Params>>) => ActionData)
    | undefined;
  /**
   * Marks this route as the app's not-found page, such as a `/*` catch-all: `router.load` answers 404 when it is
   * the leaf.
   *
   * @defaultValue `false`
   */
  readonly notFound?: boolean | undefined;
  /**
   * Lets this route's `action` handle a submission another site sent to `router.load`, such as a sign-in
   * provider's callback posted with OpenID Connect's `response_mode=form_post`. Without it, `router.load` answers
   * 403 to a submission whose `Sec-Fetch-Site` header is not `same-origin` or `none`, or, without that header,
   * whose `Origin` header differs from the request URL's origin, before any guard or action runs, so another
   * site cannot submit a form as the user. It applies to the route whose `action` handles the submission: the
   * deepest one of the matched chain. When a guard's `notFound()` falls through to another chain, the route whose
   * `action` would handle the submission there must set it too, or the answer is 403 before any more guards run.
   * Such an action must check the submission itself, such as its `state` parameter.
   *
   * @defaultValue `false`
   */
  readonly acceptCrossSite?: boolean | undefined;
  /**
   * How long, in milliseconds after it settled, a `load` result may be reused by a navigation: from the history,
   * a preload, or kept on screen by a layout. Older results load again.
   *
   * @defaultValue `Infinity`
   */
  readonly staleTime?: number | undefined;
}

/** A route definition built by {@link route}. */
export interface Route<
  Pattern extends string = string,
  Children extends readonly AnyRoute[] = readonly AnyRoute[],
  Search extends object = object,
  Data = unknown,
  Params extends object = EmptyObject,
  Action = unknown,
> {
  /** The pattern as written, relative to the parent route; `"(name)"` for a group. */
  readonly pattern: Pattern;
  /** The options as given, including adapter fields and hooks, with `children` as the list the function returned. */
  readonly options: RouteOptions<Children, Search> & {
    readonly children?: Children;
    readonly load?: ((context: never) => Data) | undefined;
    readonly action?: ((context: never) => Action) | undefined;
    readonly params?: ((params: never) => Params | null | undefined) | StandardSchema<Params> | undefined;
  };
}

/**
 * A named pathless layout built by {@link group}: a level of the route chain without a path segment, read with
 * hooks as `"(name)"`, and never a link target.
 */
export interface Group<
  Name extends string = string,
  Children extends readonly AnyRoute[] = readonly AnyRoute[],
  Data = unknown,
> extends Route<`(${Name})`, Children, EmptyObject, Data, EmptyObject, undefined> {}

/** Any route, whatever its pattern, children, search values, data, params, and action. */
// oxlint-disable-next-line typescript/no-explicit-any -- Variance: a route with specific children must be assignable here.
export type AnyRoute = Route<string, readonly any[], any, any, any, any>;

type IsAny<T> = 0 extends 1 & T ? true : false;

// `any` routes, as an untyped router has, stand for every pattern; recursing into them would never end. A group is
// told by its `(name)` pattern, which no route can have since a route's starts with "/": checking for `Group`
// instead cost about 4% more instantiations for every route (TypeScript 6.0.3).
type Entries<R, Prefix extends string, ParentSearch, ParentParams> =
  IsAny<R> extends true
    ? UntypedEntry
    : R extends Route<infer Pattern, infer Children, infer Search, infer Data, infer Params, infer Action>
      ? Pattern extends `(${string})`
        ? | {
              readonly pattern: Pattern;
              // The full path the group's hooks see, its parent's.
              readonly path: Prefix;
              readonly search: ParentSearch;
              readonly data: Data;
              readonly params: ParentParams;
              readonly action: undefined;
              readonly isTarget: false;
            }
          | Entries<Children[number], Prefix, ParentSearch, ParentParams>
        : | {
              readonly pattern: JoinPatterns<Prefix, Pattern>;
              readonly search: MergeSearch<ParentSearch, Search>;
              readonly data: Data;
              // Only the values the routes' `params` parsed, which replace the URL's strings.
              readonly params: MergeSearch<ParentParams, Params>;
              readonly action: Action;
              // A route with children matches a URL only through one of them.
              readonly isTarget: [Children[number]] extends [never] ? true : false;
            }
          | Entries<
              Children[number],
              JoinPatterns<Prefix, Pattern>,
              MergeSearch<ParentSearch, Search>,
              MergeSearch<ParentParams, Params>
            >
      : never;

type UntypedEntry = {
  readonly pattern: string;
  readonly search: Readonly<Record<string, unknown>>;
  readonly data: unknown;
  readonly params: EmptyObject;
  readonly action: unknown;
  readonly isTarget: true;
};

// A child's value replaces its parent's of the same key, as the runtime merge does.
type MergeSearch<ParentSearch, Search> = Omit<ParentSearch, keyof Search> & Search;

type RouteEntry<R extends AnyRouter> =
  IsAny<R["routes"]> extends true ? UntypedEntry : Entries<R["routes"][number], "", EmptyObject, EmptyObject>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/**
 * Every full route pattern of a router, such as `"/users/:id"`, groups as `"(name)"` included, or `string` for
 * an untyped router.
 */
export type RoutePattern<R extends AnyRouter = RegisteredRouter> = RouteEntry<R>["pattern"];

/**
 * Every full pattern a URL can match, which links and navigations accept: a route without children, or one
 * whose `"/"` child shares its URL; never a group. `string` for an untyped router.
 */
export type RouteTarget<R extends AnyRouter = RegisteredRouter> = Extract<RouteEntry<R>, { isTarget: true }>["pattern"];

/** The merged search values of a route and its parents. */
export type RouteSearch<R extends AnyRouter, P extends string> = string extends P | RoutePattern<R>
  ? Readonly<Record<string, unknown>>
  : Simplify<SearchByPattern<R>[P & RoutePattern<R>]>;

// Indexed by pattern, so finding a route's values is a lookup rather than a filter over every route.
type SearchByPattern<R extends AnyRouter> = { [E in RouteEntry<R> as E["pattern"]]: E["search"] };

/** What a route's `load` hook returns, `undefined` for a route without one. */
export type RouteData<R extends AnyRouter, P extends string> = string extends P | RoutePattern<R>
  ? unknown
  : DataByPattern<R>[P & RoutePattern<R>];

// A layout and its index route share a pattern; the data is the one of the level that loads, as `useRoute` reads it.
type DataByPattern<R extends AnyRouter> = { [P in keyof LoadedByPattern<R>]: OrUndefined<LoadedByPattern<R>[P]> };

type LoadedByPattern<R extends AnyRouter> = {
  // The entries of one pattern reach the template as a union, so each is checked on its own.
  [E in RouteEntry<R> as E["pattern"]]: E extends unknown
    ? [E["data"]] extends [undefined]
      ? never
      : E["data"]
    : never;
};

/**
 * What a route's `action` returned, awaited, for the submission that led to the page, or `undefined`: for a
 * route without one, and on a page no submission led to.
 */
export type RouteAction<R extends AnyRouter, P extends string> = string extends P | RoutePattern<R>
  ? unknown
  : OrUndefined<ActedByPattern<R>[P & RoutePattern<R>]> | undefined;

type ActedByPattern<R extends AnyRouter> = {
  [E in RouteEntry<R> as E["pattern"]]: E extends unknown
    ? [E["action"]] extends [undefined]
      ? never
      : Awaited<E["action"]>
    : never;
};

type OrUndefined<T> = [T] extends [never] ? undefined : T;

type ParsedByPattern<R extends AnyRouter> = { [E in RouteEntry<R> as E["pattern"]]: E["params"] };

// The full path of a group's level, whose params are its parent's.
type PathByPattern<R extends AnyRouter> = {
  [E in Extract<RouteEntry<R>, { path: string }> as E["pattern"]]: E["path"];
};

type PathOf<R extends AnyRouter, P extends string> = P extends `(${string})`
  ? P extends keyof PathByPattern<R>
    ? PathByPattern<R>[P] & string
    : P
  : P;

// The values a route's `params` and its parents' parsed, or none for a pattern outside the route table.
type ParsedOf<R extends AnyRouter, P extends string> =
  string extends RoutePattern<R> ? EmptyObject : P extends RoutePattern<R> ? ParsedByPattern<R>[P] : EmptyObject;

/**
 * The params of a route as a match holds them: the URL's percent-decoded strings, with the values its `params`
 * and its parents' parsed in their place. A group's are its parent's.
 */
export type RouteParams<R extends AnyRouter, P extends string> = ParsedParams<PathParams<PathOf<R, P>>, ParsedOf<R, P>>;

/** A value a URL can hold, which a parsed param accepts when building a URL. */
type ParamWritable = string | number | bigint | boolean | { toJSON(): string };

/**
 * Param values a link or navigation accepts for a route: the pattern's, with a parsed param taking the type its
 * `params` returns when a URL can hold it.
 */
export type ParamsInput<R extends AnyRouter, P extends string> = ParsedInput<PathParamsInput<P>, ParsedOf<R, P>>;

type ParsedInput<Input, Parsed> = [keyof Parsed] extends [never]
  ? Input
  : {
      readonly [K in keyof Input]: K extends keyof Parsed
        ? [Exclude<Parsed[K], undefined>] extends [ParamWritable]
          ? Parsed[K] | (undefined extends Input[K] ? undefined : never)
          : Input[K]
        : Input[K];
    };

/**
 * Declares the application's router, so every link, hook, and `navigate` call is typed with its routes, and
 * optionally the type of the `context` every hook receives and of the `state` history entries hold.
 *
 * @example
 * ```ts
 * declare module "hadar" {
 *   interface Register {
 *     router: typeof router;
 *     context: { session: Session; queryClient: QueryClient };
 *     state: { scrollTo?: string };
 *   }
 * }
 * ```
 */
export interface Register {}

/** The router declared through {@link Register}, or an untyped router when none is. */
export type RegisteredRouter = Register extends { router: infer R extends AnyRouter } ? R : AnyRouter;

/**
 * A value `search` accepts when building a URL. Arrays become repeated keys, `undefined` and `null` are left out,
 * and an object is written as what its `toJSON()` returns, such as a `Date` as its ISO string.
 */
export type SearchValue =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | { toJSON(): string | null }
  | readonly SearchValue[];

type SearchInput<T> = [T] extends [SearchValue] ? T : SearchValue;

/**
 * Query values a link or navigation writes. Each is optional, since a route's search function supplies
 * defaults, and has the type the search function returns for it, or any {@link SearchValue} when that type
 * is not one.
 */
export type SearchValues<R extends AnyRouter, P extends string> = {
  readonly [K in keyof RouteSearch<R, P>]?: SearchInput<RouteSearch<R, P>[K]> | undefined;
};

/**
 * The query of a link or navigation: its values, or a function from the route's values in the current URL
 * to them, which the route's search functions compute from the current query.
 */
export type SearchUpdate<R extends AnyRouter, P extends string> =
  | SearchValues<R, P>
  | ((current: RouteSearch<R, P>) => SearchValues<R, P>);

// Params given as a function of the current ones: those of the levels the target shares with the page on screen.
type ParamsUpdate<R extends AnyRouter, P extends string> =
  | ParamsInput<R, P>
  | ((current: Partial<RouteParams<R, P>>) => ParamsInput<R, P>);

/** Where a link or navigation goes, besides the pattern itself. */
export type TargetOptions<R extends AnyRouter, P extends string> = TargetOptionsOf<R, NoInfer<P>>;

// Only the pattern decides which route a target is: inferring it from `params` as well widens it to a union.
type TargetOptionsOf<R extends AnyRouter, P extends string> = {
  /**
   * Query values, or a function of the route's current ones, such as `(search) => ({ ...search, page: 2 })`.
   * A key the route's search functions read the same without, such as one set to its default, is left out
   * of the URL.
   */
  readonly search?: SearchUpdate<R, P> | undefined;
  /** The fragment, with or without the leading `#`. */
  readonly hash?: string | undefined;
} & (HasRequiredParams<P> extends true
  ? {
      /**
       * Param values, or a function of the current ones, such as `(params) => ({ ...params, id: next })`.
       * `current` holds the params of the levels the target shares with the page on screen, or none.
       */
      readonly params: ParamsUpdate<R, P>;
    }
  : {
      /**
       * Param values, or a function of the current ones, such as `(params) => ({ ...params, id: next })`.
       * `current` holds the params of the levels the target shares with the page on screen, or none.
       */
      readonly params?: ParamsUpdate<R, P> | undefined;
    });

/** Options of {@link Router.navigate}. */
export type NavigateOptions<R extends AnyRouter, P extends string> = TargetOptions<R, P> & NavigateBehavior;

/** How a navigation moves through the history, for a pattern or a URL. */
interface NavigateBehavior {
  /**
   * Replaces the current history entry instead of adding one. A navigation to the URL on screen replaces it
   * either way.
   */
  readonly replace?: boolean | undefined;
  /** State stored with the history entry, typed through `Register`'s `state`. */
  readonly state?: RegisteredState | undefined;
  /**
   * Keeps a page on screen behind this one, such as for a modal: `true` keeps the page shown now (or its own
   * background when it has one); a location keeps that page. Reloading the entry keeps it; opening the URL in a
   * new tab shows the route as a page. Render it with `<Routes view={state.background}>`.
   */
  readonly background?: true | RouterLocation | undefined;
}

/**
 * The rest arguments after a pattern: required when the pattern has required params. Internal: not exported by
 * the package.
 */
export type TargetArgs<Options, P extends string> =
  HasRequiredParams<P> extends true ? [options: Options] : [options?: Options];

/** The current URL, relative to the router's `basePath`. Every value is URL-derived input. */
export interface RouterLocation {
  /** The URL. In hash mode, the app's URL, whose path the document keeps in its fragment. */
  readonly url: URL;
  /** The pathname with `basePath` removed, always starting with `/`. */
  readonly pathname: string;
  /** The query. */
  readonly searchParams: URLSearchParams;
  /** The fragment, including `#`, or `""`. */
  readonly hash: string;
  /**
   * The state stored with the history entry, as `navigate({ state })` or a link's `state` gave it, or `undefined`.
   * For a location that is not a history entry's, such as `match()`'s or a server's, it is `undefined`.
   */
  readonly state: RegisteredState | undefined;
  /**
   * The key of the history entry, which a replace keeps, such as to store something per entry; `""` for a
   * location that is not a history entry's, such as `match()`'s or a server's.
   */
  readonly key: string;
}

/** One level of the active route chain. Param and search values are URL-derived input. */
export interface RouteMatch<
  P extends string = string,
  Search = Readonly<Record<string, unknown>>,
  Data = unknown,
  Params = string extends P ? Readonly<Record<string, unknown>> : PathParams<P>,
  Action = unknown,
> {
  /** The matched route definition, or group. */
  readonly route: AnyRoute;
  /** The route's full pattern, such as `"/users/:id"`, or `"(name)"` for a group. */
  readonly pattern: P;
  /**
   * Percent-decoded params of the whole match, as each route's `params` parsed them, on a null-prototype
   * object. `*` holds the rest of the path still percent-encoded.
   */
  readonly params: Params;
  /**
   * The search values of this route and its parents. Computed on first read, so an error from a search
   * function is thrown here.
   */
  readonly search: Search;
  /**
   * What the route's `load` hook returned for this page, such as a promise to read with React's `use()`, or
   * `undefined` for a route without one. A navigation starts the hook before the page renders; otherwise, such
   * as for `match()`, it runs on first read. Throws the hook's error.
   */
  readonly data: Data;
  /**
   * What this route's `action` returned, awaited, for the submission that led here, or `undefined`. Throws what
   * the action threw. Cleared by the next navigation.
   */
  readonly action: Action | undefined;
}

// A level of a router's route chain, as its state holds it: for a router whose routes are typed, one member per
// pattern, so checking `pattern` narrows `params`, `search`, `data`, and `action` to that route's; otherwise
// `RouteMatch`.
type StateMatch<R extends AnyRouter> =
  string extends RoutePattern<R> ? RouteMatch : { [P in RoutePattern<R>]: PatternMatch<R, P> }[RoutePattern<R>];

// An interface, whose members TypeScript computes only when read, so a union of every route's costs little until a
// narrowed member is used: built from `RouteMatch` with each member's params and search values, the union cost
// about 175,000 more type instantiations for an app of 1,100 routes (`types.cost.test.ts`). `data` and `action`
// are looked up by pattern in a map of every route's.
interface PatternMatch<R extends AnyRouter, P extends string> extends RouteMatch<
  P,
  Readonly<Record<string, unknown>>,
  unknown,
  Readonly<Record<string, unknown>>
> {
  readonly params: RouteParams<R, P>;
  readonly search: RouteSearch<R, P>;
  readonly data: MatchData<R, P>;
  readonly action: RouteAction<R, P>;
}

// A level's own data: a layout's index level shares its pattern but holds none, so a shared pattern's is either.
type MatchData<R extends AnyRouter, P extends string> = MatchDataByPattern<R>[P & RoutePattern<R>];

type MatchDataByPattern<R extends AnyRouter> = { [E in RouteEntry<R> as E["pattern"]]: E["data"] };

/**
 * A location with its route chain, as the router shows it. The matches are typed by `R`'s routes, the router
 * declared through {@link Register} by default.
 */
export interface RouteView<in out R extends AnyRouter = RegisteredRouter> {
  /** The location. */
  readonly location: RouterLocation;
  /**
   * Its route chain, from the root route to the leaf. Checking a match's `pattern` narrows its `params`,
   * `search`, `data`, and `action` to that route's.
   */
  readonly matches: readonly StateMatch<R>[];
}

/** A navigation the router is handling and has not shown yet. */
export interface PendingNavigation {
  /** Where it goes. */
  readonly location: RouterLocation;
  /** The submitted form data for a form submission, otherwise `null`. */
  readonly formData: FormData | null;
}

/** A navigation that a blocker cancelled, waiting for the app to decide. */
export interface BlockedNavigation {
  /** Where the navigation was going. */
  readonly url: URL;
  /** Runs the navigation again, past every blocker. */
  proceed(): void;
  /** Drops the navigation. */
  cancel(): void;
}

/**
 * What the router shows now. The matches are typed by `R`'s routes, the router declared through {@link Register}
 * by default.
 */
export interface RouterState<in out R extends AnyRouter = RegisteredRouter> {
  /** The current URL, or `null` when there is none, such as before `router.load` on a server, or it is outside `basePath`. */
  readonly location: RouterLocation | null;
  /**
   * The active route chain, from the root route to the leaf, or empty when no route matches. Checking a match's
   * `pattern` narrows its `params`, `search`, `data`, and `action` to that route's, as in
   * `if (match.pattern === "/users/:id") match.params.id`.
   */
  readonly matches: readonly StateMatch<R>[];
  /** The navigation the router is handling and has not shown yet, set before its guards run, or `null`. */
  readonly pending: PendingNavigation | null;
  /** The page kept on screen behind this one, such as under a modal, as `navigate({ background })` set it, or `null`. */
  readonly background: RouteView<R> | null;
  /** The navigation a blocker is holding, if any. */
  readonly blocked: BlockedNavigation | null;
}

/**
 * Called after the router state changes. What it returns is ignored, except a promise: when a navigation's
 * listener returns one, the navigation finishes, and the browser restores scroll and resets focus, only once it
 * settles. `kind` says how a navigation the router handles moved through the history; it is `undefined` for any
 * other change, such as the first state, a pending navigation, or a held one.
 */
export type RouterListener<R extends AnyRouter = RegisteredRouter> = (
  state: RouterState<R>,
  kind?: NavigationKind,
) => unknown;

/**
 * How a navigation moved through the session history: a new entry, a replaced one, or a step back or
 * forward, such as to animate a page change in the direction the user went.
 */
export type NavigationKind = "push" | "replace" | "back" | "forward";

/**
 * Decides whether to hold a navigation. `destination` is `null` when the page itself is being left, such
 * as when the tab closes, where only the browser's own prompt can be shown. A blocker that throws holds the
 * navigation, and its error is reported as an uncaught one would be.
 */
export type Blocker = (destination: URL | null) => boolean;

/**
 * The part of the Navigation API the router uses; the browser's `navigation`, `createMemoryNavigation()`, and
 * `createHistoryNavigation()` from `hadar/history` all provide it.
 */
export type RouterNavigation = Pick<
  Navigation,
  | "currentEntry"
  | "entries"
  | "navigate"
  | "reload"
  | "traverseTo"
  | "back"
  | "forward"
  | "canGoBack"
  | "canGoForward"
  | "addEventListener"
  | "removeEventListener"
>;

// A context `Register` declares is required, unless `undefined` is one of its values.
type ContextOption = undefined extends RegisteredContext
  ? {
      /**
       * A value every hook receives as `context`, such as the session or a query client, so hooks need no module
       * singletons and tests can pass their own. Its type is declared as `Register`'s `context`.
       */
      readonly context?: RegisteredContext;
    }
  : {
      /**
       * A value every hook receives as `context`, such as the session or a query client, so hooks need no module
       * singletons and tests can pass their own. Its type is declared as `Register`'s `context`, which makes it
       * required.
       */
      readonly context: RegisteredContext;
    };

/**
 * Options of {@link createRouter}. Besides those below, `context`: a value every hook receives as `context`, such
 * as the session or a query client, so hooks need no module singletons and tests can pass their own. Its type is
 * declared as `Register`'s `context`, which makes it required unless `undefined` is one of its values.
 */
// `context` comes from a conditional type, the only way an interface's property can be required for some apps and
// optional for others, so the reference cannot show its description on the property itself.
export interface CreateRouterOptions<Routes extends readonly AnyRoute[] = readonly AnyRoute[]> extends ContextOption {
  /** The route tree. */
  readonly routes: Routes;
  /**
   * The path the app lives under, such as `/app`. Only URLs under it are routed.
   *
   * @defaultValue `""`, the whole origin
   */
  readonly basePath?: string | undefined;
  /**
   * The navigation to follow. Without one, in a document, the router uses the browser's `navigation`, or loads
   * `hadar/history`'s History API fallback when the browser has none; on a server it has none.
   *
   * @defaultValue `globalThis.navigation`, or the History API fallback
   */
  readonly navigation?: RouterNavigation | undefined;
  /**
   * Turns `load` results into text and back for the page a server rendered, such as with devalue for Dates and
   * Maps.
   *
   * @defaultValue JSON
   */
  readonly serialize?:
    | { readonly stringify: (value: unknown) => string; readonly parse: (text: string) => unknown }
    | undefined;
}

/** Options of {@link Router.load}. */
export interface LoadOptions {
  /**
   * The incoming request: its URL's origin is the base for relative URLs, and a form submission's body is read from
   * it, whole and with no size limit, consuming it. Cap the body before passing the request.
   */
  readonly request?: Request | undefined;
}

/**
 * What {@link Router.load} resolves to. The state's matches are typed by `R`'s routes, the router declared through
 * {@link Register} by default.
 */
export interface LoadResult<R extends AnyRouter = RegisteredRouter> {
  /**
   * 200, a redirect's 302 (GET or HEAD) or 303 (other methods), 404 when nothing matches, a `notFound` route is the
   * leaf, or a `load` threw `notFound()` synchronously; 403 for a submission from another site, before any guard or
   * action runs, unless the handling route sets `acceptCrossSite`, and the same after a guard's `notFound()` falls
   * through to a chain whose handling route does not; 405 for a submission no route's `action`
   * handles; 415 for a submission whose body is not form data; 500 when a load threw synchronously or the action
   * threw.
   */
  readonly status: 200 | 302 | 303 | 403 | 404 | 405 | 415 | 500;
  /** The redirect's href, including `basePath`, or `null`. */
  readonly redirect: string | null;
  /** The state to render; also `router.getState()`. */
  readonly state: RouterState<R>;
  /**
   * The status once every load has settled: 404 when one threw `notFound()`, 500 when another threw, else
   * `status`. For a renderer that waits for all data before sending headers. When the request's `signal` aborts or
   * a newer `router.load` replaces the render first, it resolves then, with the status known at that moment.
   */
  readonly settled: Promise<LoadResult<R>["status"]>;
}

/** A router created by {@link createRouter}. */
export interface Router<Routes extends readonly AnyRoute[] = readonly AnyRoute[]> {
  /** The route tree, as given. */
  readonly routes: Routes;
  /** The normalized `basePath`: `""` or a path such as `/app`, percent-encoded as in a URL, so `/café` is `/caf%C3%A9`. */
  readonly basePath: string;

  /**
   * Starts handling navigations: links, form submissions to a route with an `action`, and `navigate()` under
   * `basePath` whose URL matches a route are intercepted, and the state follows the current history entry. Calls
   * may nest; handling stops when every returned function has been called. Without a navigation, such as on a
   * server, it does nothing.
   *
   * @returns A function that stops this call's handling.
   */
  start(): () => void;

  /**
   * The current state. The same object is returned until the state changes. Before `start()`, each call reads
   * the current URL and updates the state without calling listeners; `start()` then calls them only if the URL
   * changed since. After `load()`, the state it rendered.
   */
  getState(): RouterState<Router<Routes>>;

  /**
   * Calls `listener` after every state change.
   *
   * @returns A function that removes the listener.
   */
  subscribe(listener: RouterListener<Router<Routes>>): () => void;

  // One signature for patterns and URLs: as two overloads, a call matching neither was reported against the URL
  // form, "not assignable to parameter of type 'URL'", for a misspelled pattern or missing params.
  /**
   * Navigates to a route, or to a URL the app holds, such as one stored before sending the user to sign in. A
   * navigation to the URL on screen replaces its history entry, as a link to it does, and loads its routes again.
   * Only a URL of the page's origin is followed; the router handles it when a route matches it, as it does a link.
   * A URL takes only `replace`, `state`, and `background`: its params, query, and fragment are in it.
   *
   * @returns `true` once the navigation finishes, or `false` when it was cancelled, such as by a blocker or a
   *   newer navigation. A URL the router leaves to the browser settles only if the page stays, when the server
   *   answers with a download or a 204: then it resolves `false` once a newer navigation starts.
   * @throws {RouterError} Rejects with `router.invalid_target` when the target cannot be built or the URL is on
   *   another origin, and with `router.no_navigation` without a navigation, such as on a server.
   */
  navigate<P extends RouteTarget<Router<Routes>> | URL>(
    to: P,
    ...args: [P] extends [string] ? TargetArgs<NavigateOptions<Router<Routes>, P>, P> : [options?: NavigateBehavior]
  ): Promise<boolean>;

  /**
   * Loads the page on screen again without adding a history entry: runs its routes' `guard` and `load` hooks
   * again, such as after the app saved what the page shows, and keeps scroll, focus, and the entry's state.
   * Blockers are not asked, since the page stays mounted and nothing on it is lost. The browser's own reload, such
   * as the user pressing F5, still loads the document again. A navigation still entering, such as a form submission
   * whose guard or action is running, is not cancelled: the page loads again once it settled.
   *
   * @returns `true` once the page has loaded again, or `false` when it was cancelled, such as by a newer
   *   navigation.
   * @throws {RouterError} Rejects with `router.no_navigation` without a navigation.
   */
  reload(): Promise<boolean>;

  /**
   * Forgets `load` results the router keeps, of the pages in the history and of the pages links preloaded, and
   * loads them again on the page on screen, as `reload()` does, such as after the app changed data that several
   * pages show; without a filter, every guard of the page runs again, and with one, only the guards of the levels
   * it selects and those whose inputs changed. Without `filter`, every result; with a pattern, the results
   * of the levels of that pattern, such as `"/users/:id"` or `"(auth)"`, not of the routes below it; with a
   * function, those of the matches it returns `true` for. A result on screen that nothing invalidated and that
   * does not depend on one that was is kept.
   *
   * @returns What `reload()` returns; `true` at once when a filter selects nothing on screen, even while a
   *   navigation is entering, which then only forgets the kept results.
   * @throws {RouterError} Rejects with `router.no_navigation` without a navigation.
   */
  invalidate(filter?: RoutePattern<Router<Routes>> | ((match: RouteMatch) => boolean)): Promise<boolean>;

  /**
   * Builds the href of a route, including `basePath`.
   *
   * @throws {RouterError} `router.invalid_target` when a required param is empty, or a value is not
   *   one the pattern or the query accepts.
   * @throws Whatever a route's search function throws, when `search` is a function of the current values,
   *   and whatever `params` throws when it is a function.
   */
  href<P extends RouteTarget<Router<Routes>>>(to: P, ...args: TargetArgs<TargetOptions<Router<Routes>, P>, P>): string;

  /**
   * Calls the `preload` hooks of a route and its parents for a target, and starts their `load` hooks, as hovering
   * a link to it does. Given a `URL`, such as for a plain `<a href>`, it preloads whatever route the URL matches; a
   * URL on another origin or outside `basePath` is ignored.
   *
   * @throws {RouterError} `router.invalid_target` when the target cannot be built.
   */
  preload<P extends RouteTarget<Router<Routes>> | URL>(
    to: P,
    ...args: [P] extends [string] ? TargetArgs<TargetOptions<Router<Routes>, P>, P> : []
  ): void;

  /**
   * Matches an app-local path, such as `/users/42?tab=posts`, without navigating.
   *
   * @returns The route chain, from the root route to the leaf, or an empty array when no route matches or the
   *   browser would read the path as naming a host, such as `//localhost/users` or `/\localhost/users`, even
   *   the app's own; typed as the state's matches.
   */
  match(path: string): readonly StateMatch<Router<Routes>>[];

  /**
   * Holds navigations for which `blocker` returns `true` while it is registered, exposing each as
   * `getState().blocked`. A navigation to the page on screen, same path and query, such as `reload()` or a
   * submission to its own action, is not held, since the page stays mounted, and a navigation held before it stays
   * held. A held form submission the router handles is sent again with its data on `proceed()`.
   * Closing or reloading the page, or submitting a form the router does not handle, asks the browser to confirm
   * instead. A back or forward navigation is held only when the browser lets the page cancel it, which needs a
   * user interaction since the last time one was cancelled.
   *
   * @returns A function that removes the blocker.
   */
  block(blocker: Blocker): () => void;

  /**
   * Matches `url`, runs its guards and its action, and starts its loads, without a navigation, such as to render
   * on a server. Create one router per request.
   *
   * @throws {RouterError} `router.running` while `start()` is in effect. Rejects with what a guard threw that is
   *   not `redirect()` or `notFound()`.
   * @throws {DOMException} Rejects with an `AbortError` when the request's `signal` aborts before the promise
   *   resolves, such as when the client disconnects, whatever a guard or the action running then throws; one that
   *   ignores its `signal` delays the rejection until it returns. No one is left to answer, so a handler can tell
   *   it apart by the error's `name` or by `request.signal.aborted`, and ignore it.
   */
  load(url: string | URL, options?: LoadOptions): Promise<LoadResult<Router<Routes>>>;

  /**
   * Calls `listener` with every inspection event, starting with a `snapshot`, such as for devtools and logs.
   * Each event is a plain object.
   *
   * @returns A function that stops it.
   */
  inspect(listener: (event: InspectEvent) => void): () => void;
}

/** Any router. */
// oxlint-disable-next-line typescript/no-explicit-any -- Variance: a router with specific routes must be assignable here.
export type AnyRouter = Router<any>;

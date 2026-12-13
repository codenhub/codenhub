import type { HasRequiredParams, JoinPatterns, PathParams, PathParamsInput } from "./pattern";

// `Record<never, never>` rather than `{}`, which would accept any non-nullish value.
type EmptyObject = Record<never, never>;

/**
 * Options of a {@link route}. Rendering adapters add their own fields by augmenting this interface, as
 * `@codenhub/router/react` adds `component`.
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
  readonly search?: ((params: URLSearchParams) => Search) | StandardSchema<Search>;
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

/** What a {@link StandardSchema} returns for a value, as Standard Schema defines it. */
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
 * The child routes of a route: a list of routes, or a function of `route` typed for this route's children, so
 * their hooks see this route's params and search values with their types.
 */
export interface RouteChildren<
  Children extends readonly AnyRoute[],
  Pattern extends string,
  Search extends object,
  Params extends object,
> {
  /**
   * Child routes, whose patterns are relative to this one. A route with children matches only through one of
   * them. A function receives `route` typed for them, so their hooks' `params` and `search` include this route's.
   *
   * @example
   * ```ts
   * route("/orgs/:org", {
   *   children: (route) => [route("/projects/:id", { load: ({ params }) => getProject(params.org, params.id) })],
   * });
   * ```
   */
  readonly children?: Children | ((route: RouteBuilder<Pattern, Search, Params>) => Children);
}

/**
 * `route`, typed for the children of a route whose full pattern is `Prefix`, whose search values, its parents'
 * included, are `ParentSearch`, and whose parsed params are `ParentParams`.
 */
export type RouteBuilder<Prefix extends string, ParentSearch extends object, ParentParams extends object> = <
  const P extends string,
  const Children extends readonly AnyRoute[] = [],
  const Search extends object = EmptyObject,
  Data = undefined,
  Params extends object = EmptyObject,
>(
  pattern: P,
  options?: RouteOptions<Children, Search> &
    RouteHooks<
      NoInfer<P>,
      NoInfer<Merge<ParentSearch, Search>>,
      Data,
      Params,
      NoInfer<JoinPatterns<Prefix, P>>,
      ParentParams
    > &
    RouteChildren<
      Children,
      NoInfer<JoinPatterns<Prefix, P>>,
      NoInfer<Merge<ParentSearch, Search>>,
      NoInfer<Merge<ParentParams, Params>>
    >,
) => Route<P, NoInfer<Children>, NoInfer<Search>, NoInfer<Data>, NoInfer<Params>>;

// A child's value replaces its parent's of the same key, as the runtime merge does; nothing to merge keeps the type.
type Merge<Parent, Own> = [keyof Parent] extends [never] ? Own : Omit<Parent, keyof Own> & Own;

/**
 * The value given to `createRouter({ context })`, such as the session or a query client, which every hook
 * receives. Typed through {@link Register}'s `context`; `unknown` when it is not declared.
 */
export type RegisteredContext = Register extends { context: infer C } ? C : unknown;

/**
 * What a route's {@link RouteHooks} receive about the URL being entered. Every value is URL-derived input.
 * `params` holds the whole URL's params, typed by the route's pattern, its parents' included for a route built
 * by a parent's `children` function; `search` holds the values of the route and its parents, computed on first
 * read.
 */
export interface RouteContext<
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
  /** The value given to `createRouter({ context })`, typed through `Register`'s `context`. */
  readonly context: RegisteredContext;
  /**
   * Aborted when the navigation is cancelled, such as by a newer one, and for `load`, when its result is
   * dropped: the page is left before it finished, is loaded again, or its history entry is gone; never for
   * `preload` from a link.
   */
  readonly signal: AbortSignal;
}

// Params with the values a route's `params` parsed in place of the strings of the URL.
type ParsedParams<Raw, Parsed> = Simplify<Omit<Raw, keyof Parsed> & Readonly<Parsed>>;

/**
 * What a route's `params` option accepts: a function of the params of the route's own pattern, or a schema of
 * them, that returns their values, such as `id` as a number. A function returning `null` or `undefined`, or a
 * schema rejecting them, makes the route not match the URL, so the URL falls through to another route, such as
 * a `/*` catch-all.
 */
export type ParamsParser<Pattern extends string = string, Params extends object = object> =
  | ((params: PathParams<Pattern>) => Params | null | undefined)
  | StandardSchema<Params>;

/**
 * Functions {@link route} calls as a URL is entered. `Pattern` is the route's own, relative one, which `params`
 * parses; the other hooks see the params of `FullPattern`, with the values `ParentParams` parsed.
 */
export interface RouteHooks<
  Pattern extends string = string,
  Search extends object = object,
  Data = unknown,
  Params extends object = EmptyObject,
  FullPattern extends string = Pattern,
  ParentParams extends object = EmptyObject,
> {
  /**
   * Parses the params of the route's own pattern, such as an id as a number, and decides whether the route
   * matches: a function returning the values, or `null` to not match, or a Standard Schema. A route whose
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
   * values the hook read are unchanged, as for a layout whose child changes or a filter it does not read; a
   * hook that reads every value, such as by spreading `search`, or that has not finished, loads again on any
   * change, and one that reads `location` on any change of the query, values no route parses included. A navigation to the page on screen loads it again. An error it throws is thrown where the data is
   * read.
   */
  readonly load?: ((context: RouteContext<FullPattern, Search, Merge<ParentParams, Params>>) => Data) | undefined;
  /**
   * Starts loading what the route needs without keeping the result, such as its code, when the mouse rests on a
   * link to it, or the link is touched or focused, and when a navigation enters it. The router does not wait for it. Errors are reported,
   * as uncaught errors are, and never stop a navigation. It may be called more than once for one URL, so let a
   * cache answer the second call, as the module loader does for `import()`. For data the page reads, use `load`.
   */
  readonly preload?: ((context: RouteContext<FullPattern, Search, Merge<ParentParams, Params>>) => unknown) | undefined;
  /**
   * Decides, before the route is shown, whether to send the user elsewhere, such as to a sign-in page:
   * return the href to go to, which replaces the current history entry, or `null` or `undefined` to show
   * the route. Parents are asked before their children, and nothing is shown until every one has answered.
   * An error makes the navigation fail, and the route stays hidden.
   */
  readonly redirect?:
    | ((
        context: RouteContext<FullPattern, Search, Merge<ParentParams, Params>>,
      ) => RedirectTarget | Promise<RedirectTarget>)
    | undefined;
}

/** Where a {@link RouteHooks.redirect} sends the user: an href, such as one `href()` built, or nothing. */
export type RedirectTarget = string | URL | null | undefined;

/** A route definition built by {@link route}. */
export interface Route<
  Pattern extends string = string,
  Children extends readonly AnyRoute[] = readonly AnyRoute[],
  Search extends object = object,
  Data = unknown,
  Params extends object = EmptyObject,
> {
  /** The pattern as written, relative to the parent route. */
  readonly pattern: Pattern;
  /** The options as given, including adapter fields and hooks, with `children` as a list. */
  readonly options: RouteOptions<Children, Search> & {
    readonly children?: Children;
    readonly load?: ((context: never) => Data) | undefined;
    readonly params?: ((params: never) => Params | null | undefined) | StandardSchema<Params> | undefined;
  };
}

/** Any route, whatever its pattern, children, search values, data, and params. */
// oxlint-disable-next-line typescript/no-explicit-any -- Variance: a route with specific children must be assignable here.
export type AnyRoute = Route<string, readonly any[], any, any, any>;

type IsAny<T> = 0 extends 1 & T ? true : false;

// `any` routes, as an untyped router has, stand for every pattern; recursing into them would never end.
type Entries<R, Prefix extends string, ParentSearch, ParentParams> =
  IsAny<R> extends true
    ? UntypedEntry
    : R extends Route<infer Pattern, infer Children, infer Search, infer Data, infer Params>
      ? | {
            readonly pattern: JoinPatterns<Prefix, Pattern>;
            readonly search: MergeSearch<ParentSearch, Search>;
            readonly data: Data;
            // Only the values the routes' `params` parsed, which replace the URL's strings.
            readonly params: MergeSearch<ParentParams, Params>;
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
  readonly isTarget: true;
};

// A child's value replaces its parent's of the same key, as the runtime merge does.
type MergeSearch<ParentSearch, Search> = Omit<ParentSearch, keyof Search> & Search;

type RouteEntry<R extends AnyRouter> =
  IsAny<R["routes"]> extends true ? UntypedEntry : Entries<R["routes"][number], "", EmptyObject, EmptyObject>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** Every full route pattern of a router, such as `"/users/:id"`, or `string` for an untyped router. */
export type RoutePattern<R extends AnyRouter = RegisteredRouter> = RouteEntry<R>["pattern"];

/**
 * Every full pattern a URL can match, which links and navigations accept: a route without children, or one
 * whose `"/"` child shares its URL. `string` for an untyped router.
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

type OrUndefined<T> = [T] extends [never] ? undefined : T;

type ParsedByPattern<R extends AnyRouter> = { [E in RouteEntry<R> as E["pattern"]]: E["params"] };

// The values a route's `params` and its parents' parsed, or none for a pattern outside the route table.
type ParsedOf<R extends AnyRouter, P extends string> =
  string extends RoutePattern<R> ? EmptyObject : P extends RoutePattern<R> ? ParsedByPattern<R>[P] : EmptyObject;

/**
 * The params of a route as a match holds them: the URL's percent-decoded strings, with the values its `params`
 * and its parents' parsed in their place.
 */
export type RouteParams<R extends AnyRouter, P extends string> = ParsedParams<PathParams<P>, ParsedOf<R, P>>;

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
 * optionally the type of the `context` every hook receives.
 *
 * @example
 * ```ts
 * declare module "@codenhub/router" {
 *   interface Register {
 *     router: typeof router;
 *     context: { session: Session; queryClient: QueryClient };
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
  ? { readonly params: ParamsInput<R, P> }
  : { readonly params?: ParamsInput<R, P> | undefined });

/** Options of {@link Router.navigate}. */
export type NavigateOptions<R extends AnyRouter, P extends string> = TargetOptions<R, P> & {
  /**
   * Replaces the current history entry instead of adding one. A navigation to the URL on screen replaces it
   * either way.
   */
  readonly replace?: boolean | undefined;
  /** State stored with the history entry, as the Navigation API's `navigate()` accepts it. */
  readonly state?: unknown;
};

/** The rest arguments after a pattern: required when the pattern has required params. */
export type TargetArgs<Options, P extends string> =
  HasRequiredParams<P> extends true ? [options: Options] : [options?: Options];

/** The current URL, relative to the router's `basePath`. Every value is URL-derived input. */
export interface RouterLocation {
  /** The URL. */
  readonly url: URL;
  /** The pathname with `basePath` removed, always starting with `/`. */
  readonly pathname: string;
  /** The query. */
  readonly searchParams: URLSearchParams;
  /** The fragment, including `#`, or `""`. */
  readonly hash: string;
  /**
   * The state stored with the history entry, as `navigate({ state })` or a link's `state` gave it, or `undefined`.
   * Without the Navigation API, and for a location that is not the current entry's, such as `match()`'s, it is
   * `undefined`.
   */
  readonly state: unknown;
}

/** One level of the active route chain. Param and search values are URL-derived input. */
export interface RouteMatch<
  P extends string = string,
  Search = Readonly<Record<string, unknown>>,
  Data = unknown,
  Params = string extends P ? Readonly<Record<string, unknown>> : PathParams<P>,
> {
  /** The matched route definition. */
  readonly route: AnyRoute;
  /** The route's full pattern, such as `"/users/:id"`. */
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

/** What the router shows now. */
export interface RouterState {
  /** The current URL, or `null` when there is none, such as on a server, or it is outside `basePath`. */
  readonly location: RouterLocation | null;
  /** The active route chain, from the root route to the leaf, or empty when no route matches. */
  readonly matches: readonly RouteMatch[];
  /** The navigation a blocker is holding, if any. */
  readonly blocked: BlockedNavigation | null;
}

/**
 * Called after the router state changes. When a navigation's listener returns a promise, the navigation
 * finishes, and the browser restores scroll and resets focus, only once it settles. `kind` says how a
 * navigation the router handles moved through the history; it is `undefined` for any other change, such as
 * the first state or a held navigation.
 */
export type RouterListener = (state: RouterState, kind?: NavigationKind) => void | Promise<void>;

/**
 * How a navigation moved through the session history: a new entry, a replaced one, or a step back or
 * forward, such as to animate a page change in the direction the user went.
 */
export type NavigationKind = "push" | "replace" | "back" | "forward";

/**
 * Decides whether to hold a navigation. `destination` is `null` when the page itself is being left, such
 * as when the tab closes, where only the browser's own prompt can be shown.
 */
export type Blocker = (destination: URL | null) => boolean;

/** Options of {@link createRouter}. */
export interface CreateRouterOptions<Routes extends readonly AnyRoute[]> {
  /** The route tree. */
  readonly routes: Routes;
  /**
   * The path the app lives under, such as `/app`. Only URLs under it are routed.
   *
   * @defaultValue `""`, the whole origin
   */
  readonly basePath?: string;
  /**
   * The Navigation API object to use.
   *
   * @defaultValue `globalThis.navigation`
   */
  readonly navigation?: Navigation;
  /**
   * A value every hook receives as `context`, such as the session or a query client, so hooks need no module
   * singletons and tests can pass their own. Its type is declared as `Register`'s `context`.
   */
  readonly context?: RegisteredContext;
}

/** A router created by {@link createRouter}. */
export interface Router<Routes extends readonly AnyRoute[] = readonly AnyRoute[]> {
  /** The route tree, as given. */
  readonly routes: Routes;
  /** The normalized `basePath`: `""` or a path such as `/app`, percent-encoded as in a URL, so `/café` is `/caf%C3%A9`. */
  readonly basePath: string;

  /**
   * Starts handling navigations: links and `navigate()` under `basePath` whose URL matches a route are
   * intercepted, and the state follows the current history entry. Calls may nest; handling stops when
   * every returned function has been called. Without the Navigation API, the state follows the page's
   * URL, and every navigation loads a new page.
   *
   * @returns A function that stops this call's handling.
   */
  start(): () => void;

  /**
   * The current state. The same object is returned until the state changes. Before `start()`, each call reads
   * the current URL and updates the state without calling listeners; `start()` then calls them only if the URL
   * changed since.
   */
  getState(): RouterState;

  /**
   * Calls `listener` after every state change.
   *
   * @returns A function that removes the listener.
   */
  subscribe(listener: RouterListener): () => void;

  /**
   * Navigates to a route. A navigation to the URL on screen replaces its history entry, as a link to it does,
   * and loads its routes again.
   *
   * @returns `true` once the navigation finishes, or `false` when it was cancelled, such as by a blocker
   *   or a newer navigation. Without the Navigation API, the browser loads the new page, and the promise
   *   never settles.
   * @throws {RouterError} Rejects with `router.invalid_target` when the target cannot be built.
   */
  navigate<P extends RouteTarget<Router<Routes>>>(
    to: P,
    ...args: TargetArgs<NavigateOptions<Router<Routes>, P>, P>
  ): Promise<boolean>;
  /**
   * Navigates to a URL the app holds, such as one stored before sending the user to sign in. Only a URL of the
   * page's origin is followed; the router handles it when a route matches it, as it does a link.
   *
   * @returns What `navigate` to a pattern returns.
   * @throws {RouterError} Rejects with `router.invalid_target` when the URL is on another origin.
   */
  navigate(to: URL, options?: { readonly replace?: boolean | undefined; readonly state?: unknown }): Promise<boolean>;

  /**
   * Loads the page on screen again without adding a history entry: runs its routes' `redirect` and `load` hooks
   * again, such as after the app saved what the page shows, and keeps scroll, focus, and the entry's state. A
   * blocker holds it like any other navigation. The browser's own reload, such as the user pressing F5, still
   * loads the document again.
   *
   * @returns `true` once the page has loaded again, or `false` when it was cancelled, such as by a blocker or a
   *   newer navigation. Without the Navigation API, the browser loads the document again, and the promise never
   *   settles.
   */
  reload(): Promise<boolean>;

  /**
   * Forgets every `load` result the router keeps, of the pages in the history and of the pages links preloaded,
   * and loads the page on screen again, as `reload()` does, such as after the app changed data that several
   * pages show. Back and Forward then load their pages again.
   *
   * @returns What `reload()` returns.
   */
  invalidate(): Promise<boolean>;

  /**
   * Builds the href of a route, including `basePath`.
   *
   * @throws {RouterError} `router.invalid_target` when a required param is empty, or a value is not
   *   one the pattern or the query accepts.
   * @throws Whatever a route's search function throws, when `search` is a function of the current values.
   */
  href<P extends RouteTarget<Router<Routes>>>(to: P, ...args: TargetArgs<TargetOptions<Router<Routes>, P>, P>): string;

  /**
   * Calls the `preload` hooks of a route and its parents for a target, as hovering a link to it does.
   *
   * @throws {RouterError} `router.invalid_target` when the target cannot be built.
   */
  preload<P extends RouteTarget<Router<Routes>>>(to: P, ...args: TargetArgs<TargetOptions<Router<Routes>, P>, P>): void;

  /**
   * Matches an app-local path, such as `/users/42?tab=posts`, without navigating.
   *
   * @returns The route chain, from the root route to the leaf, or an empty array when no route matches.
   */
  match(path: string): readonly RouteMatch[];

  /**
   * Holds navigations for which `blocker` returns `true` while it is registered, exposing each as
   * `getState().blocked`. Closing or reloading the page, or submitting a form that posts, asks the browser
   * to confirm instead: the router could not send a held submission again with its body. A back or forward
   * navigation is held only when the browser lets the page cancel it, which needs a user interaction since
   * the last time one was cancelled.
   *
   * @returns A function that removes the blocker.
   */
  block(blocker: Blocker): () => void;
}

/** Any router. */
// oxlint-disable-next-line typescript/no-explicit-any -- Variance: a router with specific routes must be assignable here.
export type AnyRouter = Router<any>;

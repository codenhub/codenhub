---
status: APPROVED
last_updated: 2026-12-12
scope: The public surface and behavior of `@codenhub/router` and `@codenhub/router/react`, with the reason for each choice and the alternatives it rejected.
---

# Router design

`@codenhub/router` aims to be the default answer to "what should I use for routing?" in a TypeScript app: smaller and simpler than React Router and TanStack Router, with type safety comparable to TanStack Router's, built on platform APIs instead of reimplementing them. The size of the consumer's bundle comes first; the size of the published package comes second.

This design replaces the 0.0.x API (`createRouter().on()`, `notFound()`, `data-router-link`, `shouldInterceptLinks`) entirely, with no compatibility layer, because no consumer depends on it. Direction and deliberately excluded work are in [roadmap.md](roadmap.md).

## Entry points

| Import path                | Contents                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@codenhub/router`         | Framework-free core: `createRouter`, `route`, matching, href building, navigation, blocking, `RouterError`, `routerErrors`.                      |
| `@codenhub/router/react`   | React bindings: `RouterProvider`, `Outlet`, `Link`, `useRoute`, `useMatch`, `useRouterState`, `usePendingLocation`, `useNavigate`, `useBlocker`. |
| `@codenhub/router/testing` | `createMemoryNavigation`, an in-memory Navigation API for component tests in jsdom.                                                              |

React is an optional peer dependency, as in `@codenhub/error`. The package is marked `"sideEffects": false`, so an app drops every export it does not import.

Rejected: React only, which gives up the vanilla and other-framework cases the package exists to answer. Rejected: React and Svelte bindings at once, which doubles the binding work before one binding has a real consumer; a Svelte binding is additive later.

## Defining routes

Routes are declared once, as a tree of `route(pattern, options)` calls passed to `createRouter({ routes, basePath })`. A child's pattern is relative to its parent. Route options are `children`, `search`, the `redirect` and `preload` hooks, and adapter-owned fields such as React's `component`; the core treats a route tree as plain data and does not know which adapter reads it.

```tsx
export const router = createRouter({
  basePath: "/app",
  routes: [
    route("/", { component: Home }),
    route("/users", {
      component: UsersLayout,
      children: [route("/", { component: UserList }), route("/:id", { component: UserPage, search: (s) => ({ tab: s.get("tab") === "posts" ? "posts" : "profile" }) })],
    }),
    route("/*", { component: NotFound }),
  ],
});

declare module "@codenhub/router" {
  interface Register {
    router: typeof router;
  }
}
```

- **Link and navigation targets are the patterns a URL can match** (`RouteTarget`): routes without children, and layouts with a `/` child. Hooks take every pattern (`RoutePattern`), layouts included. A layout whose children all add a path matches no URL, so a link to it would load a page no route renders.
- **Routes are identified by their full pattern**, such as `"/users/:id"`. Rejected: a separate route name, which gives every route two identifiers to keep in step, where the pattern already reads like the URL.
- **`Register` types the whole app.** One module augmentation types every `Link`, `useRoute`, `useMatch`, and `navigate` without per-file imports. Rejected: a `bindRouter(router)` factory returning typed components, which needs no augmentation but makes the app import `Link` from its own module and breaks the package's own components and examples, which must import from the package.
- **Search values given to a link are typed as the search function returns them**, falling back to any search value for a type a URL cannot hold, such as a `Date`. A typo such as `tab: "post"` for `"posts" | "profile"` is a type error instead of a link that silently opens the default. Rejected: any search value for every key, which the first version shipped and which checks the keys but not the values.
- **Search values update from the current ones.** `search` in a link, `href`, or `navigate` may be a function from the target route's values in the current URL to the next, and `useRoute(p).setSearch(update, { replace, state })` navigates to the page on screen with new values: an object merged over the current ones, or such a function. It keeps the leaf's pattern, params, and fragment whichever level calls it, so a filter in a layout stays on the page below it, and keeping the fragment keeps scroll and focus. The current values are what the target route's search functions read from the current query, so they are typed. Rejected: making every caller rebuild the whole query, which 0.1.0 did and which turned a filter input into code that re-read every other key and the page's params; and a relative target such as TanStack's `to: "."`, which a pattern-typed API cannot type.
- **Default values are left out of URLs.** Building a URL drops each key the route's search functions read the same without: the query is parsed with and without the key, and the key goes when the results are deeply equal. A page then has one URL whether or not a link names its defaults, and a default that depends on another value is still handled. Every level of the route is compared, so a value a parent reads differently from a child that overrides it stays, and the route compared is the one the built URL opens, which an optional param left out can make another route. A search function that throws keeps every value. Rejected: comparing each key with the search functions' result for an empty query, which drops a value that only an absent sibling key makes the default; and a per-route `serialize`, which no consumer has needed and can be added beside `search` later.
- **`search` is a plain function** from `URLSearchParams` to the route's search type. Any validator fits, including `@codenhub/validation` and zod, and hand-written parsing needs no library. Rejected: accepting a schema type, such as Standard Schema, which adds a contract for something one line of glue already does.
- **There is no `notFound` API.** A `/*` route is the catch-all, at any level of the tree.
- **`redirect` runs before a page shows.** Each route of the page is asked, parents first and awaited in turn; the first target wins and replaces the entry, past the blockers, since the user already chose to leave the page they guard. The router asks again on every navigation, so a sign-out followed by Back is asked again, but not on a fragment change. Until the hooks answer, the state keeps the URL but no matches for a guarded page, so a first render or a render before `start()` never shows it. Rejected: a component guard such as `<Navigate>` rendered by the page, which renders the guarded page first and runs only after the transition commits; a `beforeLoad` that also returns context, which TanStack has and no consumer needs; and loop protection, which costs code for a mistake that shows up the first time the page opens.
- **`preload` starts work without the router waiting for it.** It runs on each route of a page when a navigation enters it, on start, and when a `Link` is pointed at or focused. Rejected: awaiting it, as a data loader is awaited, which holds the page outside React's transition, so `usePendingLocation` and Suspense stop describing the wait, and which brings the caching and revalidation questions that [the roadmap](roadmap.md) leaves to data libraries. A component that needs the data suspends on it, and the transition already keeps the current page on screen. Rejected: preloading on hover only when an option is set, since a route without `preload` makes a link's handlers no-ops.
- **Lazy routes need no API.** `component: lazy(() => import("./User"))` works because navigations render in a transition.
- **File-based routing is possible but not planned.** If added, it would be a build plugin that generates a route tree file of `route()` calls, so it would cost nothing at runtime and keep the types.

### No JSX routes

Routes are declared only with `route()`. Rejected: `<Routes>` and `<Route>` elements, which 0.1.0 shipped. Routes that exist only at render time cannot be typed, so every `Link`, hook, and `navigate` in an app that used them accepted any string, giving up the type safety the package is built around; the router was created again whenever the element tree changed, losing its state; and every guide had to say which of two styles it used. No consumer had adopted them.

## Matching

Matching is a pure function of the route tree and a pathname. It needs no browser, so it runs unchanged in tests and in Node.

- **Number params:** a named param accepts a finite number when building a URL, written as its decimal string, as search values do; `NaN` and infinities are rejected. Matching still yields strings. Rejected: strings only, which makes every app with numeric ids write `String(id)` at each link.
- **Syntax:** static segments, `:name`, optional `:name?`, and a trailing `*` splat, exposed as `params["*"]`. Any other syntax throws when the router is created. The same grammar is parsed at the type level to infer params, so a pattern has the same params in the types as at runtime. Validation happens only at runtime: `route("/bad//route")` type-checks, and `createRouter` throws for it. Rejected: `URLPattern`, whose regex groups and modifiers cannot be typed, and which would make the types and the runtime disagree about what a pattern matches.
- **Specificity decides, not declaration order.** At each segment, static beats `:param`, which beats optional, which beats `*`. `/users/new` beats `/users/:id` whichever is declared first. Rejected: first match in declaration order, as in wouter, where reordering routes silently changes which one renders.
- **Trailing slash:** a pathname with a trailing slash matches the route without one. Built hrefs never end in a slash, except the root.
- **Case:** matching is case-sensitive, as URL paths are.
- **Encoding:** params are percent-decoded. A segment that does not decode, such as `%E0%A4`, makes that route miss, so the URL falls through to a catch-all; matching never throws on a URL.
- **Reserved names:** a param named `__proto__`, `constructor`, or `prototype` throws when the router is created. Params are null-prototype objects.
- **Hash** is exposed on the match and never matched.

## Navigation

Browser integration uses the Navigation API, which every major engine supports from Chrome 105 (the first with `intercept()`), Firefox 147, and Safari 26.2. Without it, the router falls back to full page loads: the state follows `location.href` and `hashchange`, links load their page from the server as plain `<a>` elements do, `navigate()` calls `location.assign()` or `location.replace()` and never settles, since the page unloads, and blocking keeps only the browser's own prompt through `beforeunload`. The app keeps working in older browsers, including iOS 26.1 and earlier, as a multi-page app, for a few dozen bytes. Rejected: a `pushState` and `popstate` fallback, which reimplements link interception, scroll restoration, and focus handling that the Navigation API provides, adds code to every consumer's bundle, and doubles the browser test matrix, for browsers from before 2026. Rejected: throwing `router.unsupported_browser`, as 0.1.0 did, which turned a page that could still load into an error page, although links were plain `<a>` elements that work without the router.

- **Plain links route themselves.** The router listens to the `navigate` event and intercepts a navigation when it can be intercepted, is same-origin, is under `basePath`, is not a download, is not a fragment-only change, and its URL matches a route. `Link` is a typed `<a>` with no click handler.
- **A URL that matches no route loads normally.** Without a `/*` route, such a navigation is not intercepted, so server-rendered pages beside the app keep working. Rejected: intercepting every URL under `basePath`, which traps links to non-app pages inside the app.
- **`navigate(to, options)`** calls `navigation.navigate()` with `history: "push"` or `"replace"` and `state`, and resolves `true` when the navigation finishes or `false` when a blocker or a newer navigation cancelled it. Rejected: rejecting on cancellation, which turns an expected outcome, the user staying on a dirty form, into an error every caller must catch.
- **The core is usable alone.** `start()`, `getState()`, `subscribe()`, `match()`, and `block()` are public, so other bindings and apps without a framework use the same router. A listener may return a promise, and the intercept handler waits for it, so an adapter decides when the new page is on screen.
- **Scroll and focus** use the Navigation API's `scroll: "after-transition"` and `focusReset: "after-transition"`: the browser restores scroll on back and forward, scrolls to the top or to the fragment on a new entry, and resets focus. The intercept handler resolves only after the adapter has rendered the new route, so both happen against the new content. Titles and route-change announcements stay with the app.
- **A push or replace that keeps the path and fragment keeps scroll and focus** (`"manual"` for both), ignoring a trailing slash. A filter that writes `?q=` as the user types otherwise lost focus on every keystroke in Chromium, Firefox, and WebKit, and jumped to the top in Chromium (Playwright 1.63). A new fragment and every traversal still use `"after-transition"`. Rejected: a per-navigation option such as TanStack's `resetScroll`, which every filter would have to remember; it can be added if an app needs a reset on a query change.
- **Unchanged values keep their identity.** A new state reuses the previous `params` and each level's `search` object when they are deeply equal, so a React effect that depends on them runs again only when they change.
- **Navigating to a stored URL** uses the platform's `navigation.navigate(url)`, which the router intercepts like a link. Rejected: letting `navigate()` take any string, which would make a pattern typo compile again.

## Blocking

`router.block(fn)` and React's `useBlocker(when)` cancel a navigation while a condition holds and expose the held navigation as `{ url, proceed(), cancel() }`, `null` when none is held, so the app shows its own dialog. Every blocker is asked for every navigation, and `useBlocker` returns a held navigation only when its own `when` held it, so two forms on a page never both show a dialog for one form's changes. `proceed()` re-issues the cancelled navigation, using `traverseTo(key)` for back and forward.

- Link clicks, `navigate()`, and reloads are always cancelable.
- A link leaving the app is held like any other navigation, with its URL. Leaving without a `navigate` event, such as closing the tab, calls blockers with `null` and is guarded with `beforeunload`, which shows the browser's own prompt. The router listens for `beforeunload` only while a blocker is registered, so other pages stay eligible for the back-forward cache, and a `proceed()` that leaves the document does not prompt again.
- **WebKit fires `beforeunload` before `navigate`** for a navigation that leaves the document, so its native prompt comes first. When that prompt was confirmed, the next leaving navigation is let through instead of showing the app's dialog as well. The package's `AGENTS.md` records the evidence.
- **Back and forward are held when the browser allows it.** The specification makes a traversal cancelable only after a user interaction, once per interaction. Chromium, Firefox, and WebKit all let the page cancel both its own back button and the browser's (Playwright 1.63, WebKit 26.6). When the `navigate` event is not cancelable, the navigation proceeds. After a cancelled traversal, WebKit breaks the session history: the next `back()` or `traverseTo()` reloads the page, and the browser's back button skips an entry, on pages without the router too. The router does not work around it; the browser tests mark it as an expected WebKit failure, and the public docs state it.

## React bindings

- **Two contexts**, one for the router and one for its state, and one element per route component, so a component that only calls `useNavigate()` and a route component that reads no router state do not render again on every navigation.
- **`RouterProvider`** starts the router, subscribes with a listener that returns a promise resolved once React commits the new route, and renders the matched chain from the root; each layout renders the next level with **`Outlet`**.
- **Navigations render in `startTransition`**, so a lazy route keeps the current page on screen instead of showing a Suspense fallback. Rejected: `useSyncExternalStore`, whose updates are always synchronous and so show the fallback.
- **The browser's loading indicator shows while a navigation renders**, because the intercept handler resolves once React commits. For a page rendered from memory that is too short to see; for a lazy route it lasts as long as the route's code downloads, as it would for a page loaded from the server, and the browser's stop button cancels it.
- **`usePendingLocation()`** returns the location being rendered, `null` once its route is on screen, so a page shows its own progress. It is set urgently when the navigation starts and cleared inside the navigation's own transition, so it clears in the commit that shows the new route, and a newer navigation's location survives an older one's commit. It has its own context, so only components that show progress render again when a navigation starts. Rejected: a `pending` field on the core's `RouterState`, which the core cannot clear without a second notification, and which an app without React can read from the Navigation API's `navigation.transition`; and React's `useTransition`, whose `isPending` only the provider that starts the transition sees.
- **Animated page changes use React's `<ViewTransition>`** (React 19.3 and later), which animates updates rendered in a transition, as every navigation is. The bindings name each navigation's transition with `addTransitionType`, as `navigation-push`, `navigation-replace`, `navigation-back`, or `navigation-forward`, so an app animates a step back differently from a step forward; only the router can, because React reads the types only inside the `startTransition` call that the bindings make. The core passes the same kind as a listener's second argument, for other bindings. The browser tests wrap the playground's outlet in one and check the types. Rejected: no types, which leaves every page change with the same animation.
- **React 19 is the peer range** (`>=19`): both consumers use it, and the bindings are tested only against it.
- **`useRoute(pattern)`** returns typed `params`, `search`, `pathname`, and `hash`, and throws a `RouterError` when that route is not active. A component rendered by a route always has its route active, so a nullable result would force a check on every call for a case that only a misplaced hook reaches. Rejected: returning `null`.
- **`useMatch(pattern)`** returns the match or `null`, for code that runs whether or not the route is active, such as navigation menus.
- **`useRouterState()`** returns the router state, `location`, `matches`, and `blocked`, for components that cannot name a pattern, such as breadcrumbs or a title built from route options an app adds by augmenting `RouteOptions`. It reads the state the provider renders, so it changes together with the routes on screen. Rejected: leaving it to `useSyncExternalStore(router.subscribe, router.getState)`, which updates outside the router's transition, so while a lazy route loads a breadcrumb names the new page over the old one; and separate `useLocation` and `useMatches`, two names for one state.
- **`Link`** renders an `<a>` whose `href` includes `basePath`, takes typed `to`, `params`, and `search`, and sets `aria-current="page"` when its target is the current pathname, compared decoded and without a trailing slash, as matching reads it. When the link names `search` values, every value the route reads must also be the current one, compared as the route's search functions read it, so a link to a default such as `tab: "profile"` is current when the query leaves `tab` out and not when it says `tab=posts`, and a key no search function reads is compared as the query has it. Without this, every tab link of a page was marked current at once. A search function that throws marks no link current. The link also carries `data-active` while the current page is its page or one below it, compared segment by segment, so a menu highlights its section on every page inside it; a link to the root is active only on the root, which every page would otherwise be below. Rejected: `aria-current` on those ancestor links, which would tell a screen reader that `/notes` is the current page while `/notes/42` is; and an `activeOptions`-style prop, as TanStack has, which adds surface where one attribute and a CSS selector already cover both cases. `search` values are serialized with arrays as repeated keys and `undefined` omitted.
- **Every `Link` renders again on every navigation**, since each reads the state context to mark itself current. Measured on 2026-12-13 in jsdom with React 19, 50 navigations from typing into a filter: about 1 ms more per keystroke than plain `<a>` elements for 50 links, 3 ms for 200, and 14 ms for 1,000, growing in a straight line. The renders happen in the navigation's transition, so typing stays responsive. Rejected for now: a subscription that renders a link only when its `aria-current` or `data-active` changes, which adds code to every app for a cost that only pages of several hundred links notice.
- **`useNavigate()`** returns the router's typed `navigate`.

## Errors

The package follows [the errors spec](../../../../docs/specs/errors.md): a `RouterError` with a `code`, and a `routerErrors` registry preset.

- An invalid pattern, a duplicate pattern, or a reserved param name throws when the router is created, so the mistake surfaces at startup, not on the navigation that reaches it.
- `navigate()` with an invalid target rejects with a `RouterError`.
- An error thrown by a `search` function propagates to the rendering adapter, in React to the nearest error boundary. The public docs advise returning defaults instead of throwing. The router has no error-route concept, because error boundaries already cover rendering errors.

## Testing

- **Unit tests** with Vitest cover pattern parsing, ranking, decoding, href building, and search serialization, and type tests with `expectTypeOf` cover param, search, and link inference.
- **A type-checking cost test** compiles an app of 1,100 routes that uses every typed entry point once and fails above one million type instantiations. Measured on 2026-12-13 with TypeScript 6.0.3: about 340,000, and 74,000 for 220 routes, so the cost grows about linearly. 0.1.0 took 7.8 million for the same app, because finding a route's search values filtered every route against the pattern, and inferring a call's pattern compared it with every pattern, which grows with the square of the number of routes; the search values are now looked up in a map keyed by pattern. The test counts instantiations rather than time, so it does not depend on the machine. Rejected: a timing budget, which a slow CI runner breaks.
- **Browser tests** with Playwright run on Chromium, Firefox, and WebKit, because jsdom has no Navigation API. They cover interception, the full load on a miss, `basePath`, scroll and focus after a lazy route, blocking, and the traversal cancel behavior of each engine.
- **A testing entry point**, `@codenhub/router/testing`, exports `createMemoryNavigation(url)`, the in-memory Navigation API the package's own unit tests use, because jsdom has none and `RouterProvider` throws without one. It does not follow link clicks, since jsdom does not navigate. Rejected: leaving every app to write its own fake, about 200 lines, before its first component test.
- **A size budget** in `size.json`, written at release, guards each entry point. The ceilings are about 5.5 kB gzipped for the core and about 7.5 kB with the React bindings, the sizes measured below: a change that crosses one names what it adds. Rejected: the first targets, about 3 kB and 1.5 kB, which 0.1.0's features already exceeded, and which dropping the thrown messages would not reach. Measured on 2026-12-10 with Vite 8's default minifier and gzip, for an app importing `createRouter` and `route`: 4.5 kB for the core, and 5.7 kB with `RouterProvider`, `Outlet`, `Link`, and the hooks (4.1 kB and 5.3 kB before value sharing and the same-page scroll rule). Measured again on 2026-12-13, with Vite 8's library build and React left external, after the `redirect` and `preload` hooks, search updates, default values left out of URLs, and the full-load fallback: 5.4 kB for the core and 7.2 kB with the React bindings. Emptying every thrown message saves 0.43 kB of the core's 5.4 kB, so the messages are not where the size is.

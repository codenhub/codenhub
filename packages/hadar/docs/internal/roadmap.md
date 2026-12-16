---
status: DRAFT
last_updated: 2026-12-16
scope: `hadar` direction.
---

# Roadmap

## Purpose

Durable direction for `hadar`. The repo-wide roadmap is `docs/roadmap.md`. The surface and its decisions are in [design.md](design.md).

## Current Focus

- **Prove 0.2 in real applications**: React apps rendered in the browser and on the server, a desktop webview without the Navigation API, and a server that renders HTML strings with `enhanceLinks`. No app uses the package yet, so its tests are the only evidence for each of them; what the first apps find decides what changes before the package leaves experimental. The README's experimental notice names the same cases.

## Deferred

- **Router changes for the data package wait for its design.** A data package is planned as its own project (`docs/roadmap.md`; `packages/query/docs/internal/scope.md`). The router integrates with it, and with any other data library, through its generic hooks, and changes nothing for it before that design settles what it needs ([design.md](design.md), "Data packages"): cache options, which decide the kept results that stay the router's; a generic way to carry extra state in the server stream, for data a component loads during a server render; a way for Back and Forward to defer to a cache newer than the router's kept result; and `shouldRevalidate`-style control over when a `load` runs again. Each comes as a generic contract, if the design asks for it.
- **The request method on hooks.** A route with an `action` and no `component`, such as a `/logout` that only accepts posted forms, answers a GET with an empty page, so the app gives it a `component` that says what to do. Deferred on 2026-12-15 by the maintainer: `method` on every hook's context is one more input to keep, and a 405 from `router.load` for such a GET changes what those routes answer today. Revisit when Symbolon, the planned app with posted-only routes, moves its routes to the router ([design.md](design.md), "Hooks do not receive the request method").

## Later / Possible

Left out of 0.2 and kept as possible features, each taken up when a consumer needs it; adding any of them breaks no app. Decided 2026-12-16 by the maintainer, after the 0.2 readiness scan compared the router with React Router 7 and TanStack Router.

- **Loads that run only in the browser** when the page is rendered on a server, such as data read from IndexedDB.
- **`canGoBack`**, for the in-app Back button of a desktop webview that has no browser toolbar.
- **Per-form pending state** that React's `useFormStatus` can read, beside `pending.formData`.
- **`router.submit()`**, which runs a route's action without a form element.
- **URL policies**: case-insensitive matching, and redirects to a canonical trailing slash.
- **Keeping one search value on every link**, such as `?embed=1` for pages shown inside another site. Moved from Not Planned, whose reason, that a value every page needs belongs in the path, did not weigh a mode like this one: it is not part of what a page shows, and in the path it would double every route.
- **Something other than a blank page** when a guard throws `notFound()` and no other route, such as a `/*` catch-all, matches the URL.

## Not Planned

- **File-based routing.** Routes declared in code infer their params, search, and data types directly, and the typed children builder, which gives a child's hooks its parent's types, has no equivalent in a folder of files. It would also need a plugin per bundler. A page can export its own `route()` for an app that wants routes beside their components.
- **Route masking**, showing one URL while rendering another. A modal route's background location already gives the modal a real URL that can be shared and reloaded.
- **JSON or nested query encoding.** A value with `toJSON()` and a schema per key say what each key holds; a nested encoding hides it in one opaque key.
- **Typed props for route components.** They would be typed by the same pattern string `useRoute` takes, so they add a second way to read the same values.
- **Fetchers**, submissions that do not navigate. A change made outside a navigation belongs to a data cache, which invalidates by key without navigating: the planned data package (`packages/query/docs/internal/scope.md`) or any other. In the router, an app calls its own function and then `router.invalidate(filter)`; React already has `useActionState` and `useOptimistic` for the state around it.
- **Refetching every route when the window regains focus.** It reloads everything for the few values that go stale. Refetching the values that went stale, on focus or reconnect, is a data cache's, which the planned data package covers; in the router, `staleTime` and `invalidate()` cover them.
- **Selector subscriptions** for hooks, such as a function passed to `useRouterState` to pick the values a component renders from. A component reading a route renders once per page change, as with React Router's `useParams`; links subscribe to their own marks. Sparing a layout the renders of pages below it, with a context per level, is a separate change that `useRoute` leaves room for without breaking anything; [design.md](design.md) rejects it for now, while the React Compiler already memoizes what a layout renders.
- **Passing what a guard fetched to the page.** What it would carry already has a home: the session lives in an auth client passed as `context`, which the guard and `load` both ask, with `router.invalidate()` after sign-in or sign-out; and a record that may be missing is fetched in `load`, which throws `notFound()`, and a server waiting for `settled` still answers 404, with one request instead of a guard's check and a `load`'s fetch. [Routes](../routes.md#what-a-guard-fetched) shows both. Decided 2026-12-16 by the maintainer.
- **Bindings for other frameworks.** Link behavior lives in the core (`getLinkState`, `linkAttributes`, `preloadOnIntent`, `enhanceLinks`), so the core serves other frameworks as it is, and adding a binding later rewrites nothing.
- **Production-only error messages.** Stripping messages from production builds is an optimization pass with no effect on behavior; error codes are already stable, so it can be done at any time.

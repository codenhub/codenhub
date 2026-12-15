---
status: DRAFT
last_updated: 2026-12-14
scope: `hadar` direction.
---

# Roadmap

## Purpose

Durable direction for `hadar`. The repo-wide roadmap is `docs/roadmap.md`. The surface and its decisions are in [design.md](design.md).

## Current Focus

- **No cache options until the data package is designed.** A data package is planned as its own project (`docs/roadmap.md`; `packages/query/docs/internal/scope.md`). The router integrates with it, and with any other data library, through its generic hooks, and adds no cache surface before that design settles which kept results stay the router's ([design.md](design.md), "Data packages").
- **Prove 0.1.0 in real applications**: React apps rendered in the browser and on the server, a desktop webview without the Navigation API, and a server that renders HTML strings with `enhanceLinks`. What they find decides what changes before the package leaves experimental.

## Deferred

Nothing is deferred. Every item earlier versions of this roadmap kept for later is built in 0.1.0: parent data in a child's `load`, pathless layouts as groups, server rendering, route actions, and a History API fallback with hash mode, beside not-found handling, per-route `staleTime`, named outlets, modal routes, the route announcer, element scroll restoration, and devtools. [design.md](design.md) records each.

## Not Planned

- **File-based routing.** Routes declared in code infer their params, search, and data types directly, and the typed children builder, which gives a child's hooks its parent's types, has no equivalent in a folder of files. It would also need a plugin per bundler. A page can export its own `route()` for an app that wants routes beside their components.
- **Route masking**, showing one URL while rendering another. A modal route's background location already gives the modal a real URL that can be shared and reloaded.
- **JSON or nested query encoding.** A value with `toJSON()` and a schema per key say what each key holds; a nested encoding hides it in one opaque key.
- **Keeping search values across links.** A value every page needs, such as a workspace, belongs in the path; a link that keeps one value passes `search` as a function of the current values.
- **Typed props for route components.** They would be typed by the same pattern string `useRoute` takes, so they add a second way to read the same values.
- **Fetchers**, submissions that do not navigate. A change made outside a navigation belongs to a data cache, which invalidates by key without navigating: the planned data package (`packages/query/docs/internal/scope.md`) or any other. In the router, an app calls its own function and then `router.invalidate(filter)`; React already has `useActionState` and `useOptimistic` for the state around it.
- **Refetching every route when the window regains focus.** It reloads everything for the few values that go stale. Refetching the values that went stale, on focus or reconnect, is a data cache's, which the planned data package covers; in the router, `staleTime` and `invalidate()` cover them.
- **Selector subscriptions** for hooks. A component reading a route renders once per page change, as with React Router's `useParams`; links subscribe to their own marks.
- **Bindings for other frameworks.** Link behavior lives in the core (`getLinkState`, `linkAttributes`, `preloadOnIntent`, `enhanceLinks`), so the core serves other frameworks as it is, and adding a binding later rewrites nothing.
- **Production-only error messages.** Stripping messages from production builds is an optimization pass with no effect on behavior; error codes are already stable, so it can be done at any time.

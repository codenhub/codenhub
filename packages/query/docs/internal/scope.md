---
status: DRAFT
last_updated: 2026-12-14
scope: Why a data package is being created, what it must cover before its first release, the invariants it keeps, and the questions its design must settle. Nothing is built yet; `query` is a working name.
---

# Data package: scope

> **How to read this document.** Section 1 says why the package exists and section 2 what it covers. Section 3 lists the **invariants**, which hold unless there is a strong, explained reason to break them. Section 4 describes how it meets a router, section 5 records the decisions the maintainer took on 2026-12-14, and section 6 lists what the design session must settle before any code. Reversing a decision follows "Recording decisions" in `docs/guidelines/documentation.md`.

## 1. Context

An audit of `@codenhub/router` in December 2026 asked whether the router's data layer is complete. The router can start a page's data before it renders, keep it while the page is on screen, reuse it on Back, and drop it after a form action. It cannot hold data that no URL owns, and every refresh it offers is a navigation. Each case below needs TanStack Query or a library like it today:

- **A refresh after a change made outside a navigation.** An editor page holds navigations while it has unsaved changes. The user stars a note in the sidebar; the app saves it and calls `router.invalidate("/notes/:id")`, which resolves `false`: the blocker held it, the data stays old, and the router now asks "leave this page?" (verified against the router at `07a70c961`).
- **Data that no URL owns:** search-as-you-type results, the pages of an infinite list, a status polled every few seconds, an unread count in the header.
- **One record on two screens.** A note shown by the list and by its page is fetched twice, and after an edit the two disagree until both are loaded again.
- **Freshness beyond navigation:** refetching when the window regains focus or the network comes back, retrying a failed request, merging two identical requests in flight.

The maintainer's goal is that an app built on CodenHub's packages needs no other library for this, and that apps already on TanStack Query move off it. "Another library does it" is not a reason to leave a need unowned; the exceptions are tools such as React, Vite, and npm, where owning them costs more than it could return or the existing tool is the best in its field.

### Why a package of its own, not more router

A server-state cache is a subject of its own, not a part of routing:

- **It is complete without a router.** A dashboard widget, a browser extension popup, or a desktop tray app has no URLs to route and needs every item of section 2.
- **The router is complete without it.** A server that renders HTML strings with typed links, or an app whose `load` returns a plain `fetch()` promise, needs matching, guards, preloading, and history, and no cache.
- **The field draws the same line.** TanStack Query and SWR are used with every router and with none, and the docs of TanStack Router and React Router both send apps to a query cache once they need more than loading per page.

React Router's model, where every piece of data is a route and fetchers load or submit it without navigating, was weighed and rejected: it has no cache keyed by the data, so polling, infinite lists, merged requests, and one record shared across components stay with the app or another library.

The split of responsibility:

- **The router owns when data starts and which data belongs to which screen:** starting it before the page renders, preloading on a link the user points at, ordering loads and actions in a navigation, handing server data to the browser, and keeping what a history entry showed.
- **This package owns what the data is, how long it stays valid, and how it changes.**

## 2. Scope

### In scope (first release)

The package is released when all of this is built, not as a minimal surface that grows later (decision 4).

- **Queries.** A cache keyed by the data, such as `["note", 42]`, not by screen. Identical requests in flight merge into one. A stale time, after which a value counts as old, and a collection time, after which a value no one reads is dropped. The cached value shows while a newer one loads. Reading suspends with React's `use()` or returns a status without suspending. Queries that depend on another query's result, and values derived from a query.
- **When data loads again:** window focus, network reconnect, an interval, and a manual call; each configurable per query and as a default.
- **Failures and cancellation.** Retries with backoff, configurable and off for a mutation by default. Every request receives an `AbortSignal` that aborts when no one needs the result.
- **Mutations.** Pending, error, and success status. Invalidating by key prefix, so `["note"]` reaches every note. Writing a value into the cache directly. Optimistic updates with rollback on failure, and how they compose with React's `useOptimistic`.
- **Lists.** Keeping the previous page while the next one loads, and infinite lists that load pages forward and backward.
- **Server rendering.** Moving the server's cache to the browser, values that are still loading included, so streamed data is not fetched twice. A cache per request on the server, never shared between users.
- **Persistence.** Saving the cache to storage and restoring it, for offline use and fast starts, through a storage interface any key-value store can implement, `@codenhub/store` among them.
- **Bindings, devtools, and tests.** A framework-free core with React bindings, a devtools panel, and test helpers, the same layout the router has.

### Out of scope

- **Transport.** The package calls functions that return promises; it is not an HTTP or GraphQL client.
- **Client-only state**, such as a form's draft or a sidebar's open state, which is React's or a store's.

## 3. Invariants

1. **Agnostic.** The package never imports `@codenhub/router` and has no option, name, mode, or code path that exists for one router. Anything it offers to a router it offers to every router, and to code with none.
2. **Seamless with the router, through generic contracts only.** Both packages meet through what each exposes to everyone: promises, `AbortSignal`, keys, the router's `context`, `load`, and `preload`, and a serializable cache state. Neither depends on the other. When integrating needs more than a few lines of app code, the gap is closed by a generic contract on whichever side lacks it, never by a special case for the other package.
3. **Correct on a server.** Importing it reads no browser global. A server render gets its own cache, so one user's data never reaches another's response.
4. **Complete before release.** See decision 4.
5. **No runtime dependencies**, as the workspace's other packages.

## 4. Meeting a router

How the two packages are expected to fit, to be confirmed by the design session (section 6). The app passes the cache in the router's `context`:

- A route's `load` asks the cache for its data and returns the promise, so the navigation starts the request before the page renders and the page suspends where it reads it.
- A route's `preload`, which runs when the user points at a link, prefetches into the cache.
- Components read the data from the cache by key, so a change anywhere, such as a mutation or a refetch on focus, updates every component showing it, without a navigation and without a blocker in the way.
- Changing data invalidates keys in the cache. `router.invalidate()` stays for what only the router holds: guards after sign-in or sign-out, and route data loaded without a cache.

The router keeps its own route results, since an app without this package still needs Back to show what the user saw. The router adds no cache options of its own in the meantime (`packages/router/docs/internal/design.md`, "Data packages").

## 5. Decisions

Approved by the maintainer on 2026-12-14, in the router audit:

1. **Data is its own package**, for the reasons of section 1. Rejected: growing the router into a data layer as React Router does, which leaves polling, infinite lists, merged requests, and shared records unowned; and keeping data with third-party libraries, which contradicts the goal of section 1.
2. **The package is agnostic** (invariant 1). Rejected: options or modes for `@codenhub/router`, which would make the package worse for every other caller and tie its releases to the router's.
3. **The router does not depend on it.** The router integrates with any data library through its generic hooks, as every package here integrates with outside tools; this one is built to fit those hooks without glue.
4. **Everything in section 2 ships in the first release.** A package created to own a subject owns all of it; a small surface that exists for its own sake leaves apps on another library, which is the problem the package exists to remove.
5. **Designed in its own session, before any code**, with this document as its input. Nothing is built during the router audit.

## 6. Open questions for the design session

1. **The name.** `query` is a working name for the folder only; `docs/guidelines/package-naming.md` decides the published and display names.
2. **Server data in the browser.** The router already streams `load` results to the browser. Data a component loads during a server render is outside them. Either the app sends the cache's state on its own, or the router gains a generic way to carry extra state in its stream; the second is a router change, decided then.
3. **Back and Forward.** When a route's data lives in this cache, the router's kept result for a history entry may be older than the cache's. Which one a page shows on Back, and whether the router needs a generic way to defer to a cache, follows from how components read data.
4. **A normalized cache**, where an entity edited through one query updates every query holding it, as Apollo and Relay do. It removes manual invalidation and adds a schema per entity; whether it belongs in the first release.
5. **Frameworks beyond React**, and whether their bindings wait for a consumer, as the router's do.

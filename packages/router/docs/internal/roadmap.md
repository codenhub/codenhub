---
status: DRAFT
last_updated: 2026-12-12
scope: `@codenhub/router` direction.
---

# Roadmap

## Purpose

Durable direction for `@codenhub/router`. The repo-wide roadmap is `docs/roadmap.md`. The surface and its decisions are in [design.md](design.md).

## Current Focus

- **Prove 0.1.0 in two React applications** that need nested layouts, typed params and search, blocking, and scroll and focus handling. 0.1.0 replaces the 0.0.x router with the design in [design.md](design.md); what those applications find decides what changes before the package leaves experimental.

## Later / Possible

- **File-based routing** as a build plugin that generates a route tree of `route()` calls, so it costs nothing at runtime and keeps the types. Not planned until a consumer asks: the folder convention is the hardest part to change once adopted, and the config API already covers the same apps.
- **Bindings for other frameworks**, such as Svelte, on the same core.

## Not Planned

- **Data loaders.** Neither current consumer needs data loaded by the router, and a loader contract brings caching, revalidation, and pending-state questions that data libraries already answer. A route's `preload` starts such a library's fetch before the page renders, without the router waiting for it or keeping the result.
- **Server-side rendering.** Matching stays a pure function, so it can be added without a redesign, but no consumer renders on the server.
- **A History API fallback.** Without the Navigation API, the router falls back to full page loads instead; [design.md](design.md) gives the reason.

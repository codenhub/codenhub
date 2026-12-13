---
status: DRAFT
last_updated: 2026-12-13
scope: `@codenhub/router` direction.
---

# Roadmap

## Purpose

Durable direction for `@codenhub/router`. The repo-wide roadmap is `docs/roadmap.md`. The surface and its decisions are in [design.md](design.md).

## Current Focus

- **Prove 0.1.0 in two React applications** that need nested layouts, typed params and search, blocking, and scroll and focus handling. 0.1.0 replaces the 0.0.x router with the design in [design.md](design.md); what those applications find decides what changes before the package leaves experimental.

## Later / Possible

- **Caching data across pages**, such as keeping a page's `load` result for Back. `load` keeps data only while its page is shown, and data libraries, which `load` can call, already cache; [design.md](design.md) records why `load` replaced "Not planned: data loaders".
- **File-based routing** as a build plugin that generates a route tree of `route()` calls, so it costs nothing at runtime and keeps the types. Not planned until a consumer asks: the folder convention is the hardest part to change once adopted, and the config API already covers the same apps.
- **Bindings for other frameworks**, such as Svelte, on the same core.

## Not Planned

- **Server-side rendering.** Matching stays a pure function, and `router.match()` reads `load` lazily, so it can be added without a redesign, but no consumer renders on the server.
- **A History API fallback.** Without the Navigation API, the router falls back to full page loads instead; [design.md](design.md) gives the reason.

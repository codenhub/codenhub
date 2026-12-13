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

- **Parent data in a child's `load`.** A child's `load` could receive its parents' results, which saves a repeated fetch in apps that ask for it; no consumer has needed it yet, so it waits.
- **Distinct ids for a layout and its index route, or pathless layouts.** A layout and its `/` child share a pattern, so a pattern cannot name one of them alone. `useRoute(p).data` reading the level that has a `load` covers the common case; separate ids change how every route is named, so they wait for a case that one does not cover.
- **File-based routing** as a build plugin that generates a route tree of `route()` calls, so it costs nothing at runtime and keeps the types. Not planned until a consumer asks: the folder convention is the hardest part to change once adopted, and the config API already covers the same apps.
- **Bindings for other frameworks**, such as Svelte, on the same core.

## Not Planned

- **A route `action` for form submissions.** Decided 2026-12-13, reversing the direction recorded earlier the same day: a route `action` run from a `<form method="post">` through the `navigate` event's `formData` was meant to make forms work with JavaScript off, but an app rendered in the browser shows nothing without JavaScript, so that gain does not exist. React 19's `<form action>` followed by `router.reload()` covers forms in such an app. Revisit together with server-side rendering.
- **Server-side rendering.** Matching stays a pure function, and `router.match()` reads `load` lazily, so it can be added without a redesign, but no consumer renders on the server.
- **A History API fallback.** Without the Navigation API, the router falls back to full page loads instead; [design.md](design.md) gives the reason.

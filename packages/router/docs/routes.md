---
title: Routes
description: Patterns, params, search values, nested layouts, and how a URL picks its route.
order: 1
---

# Declare routes

Routes are a tree of `route()` calls passed to `createRouter`. Each one has a pattern and options: a `component` to render (from `@codenhub/router/react`), `children`, and a `search` function. The notes app grows into this:

```ts
import { createRouter, route } from "@codenhub/router";

export const router = createRouter({
  routes: [
    route("/", {
      component: Layout,
      children: [
        route("/", { component: Home }),
        route("/notes", {
          component: NotesLayout,
          search: (params) => ({ q: params.get("q") ?? "" }),
          children: [
            route("/", { component: PickANote }),
            route("/:id", {
              component: Note,
              search: (params) => ({ mode: params.get("mode") === "edit" ? "edit" : "view" }),
            }),
            route("/:id/files/*", { component: Attachment }),
          ],
        }),
        route("/settings/:section?", { component: Settings }),
      ],
    }),
  ],
});
```

## Patterns

A pattern starts with `/` and is split into segments at each `/`:

| Segment | Matches                                         | Example pattern       | Example URL                      |
| ------- | ----------------------------------------------- | --------------------- | -------------------------------- |
| `notes` | exactly that text                               | `/notes`              | `/notes`                         |
| `:id`   | any one non-empty segment                       | `/notes/:id`          | `/notes/groceries`               |
| `:id?`  | one segment, or nothing                         | `/settings/:section?` | `/settings`, `/settings/theme`   |
| `*`     | the rest of the path, possibly empty; last only | `/notes/:id/files/*`  | `/notes/groceries/files/a/b.png` |

Param names are letters, digits, and `_`, starting with a letter or `_`, and appear once per pattern. A trailing `/` in a URL is ignored, so `/notes/` matches `/notes`. A pattern that breaks these rules, such as `"notes"`, `"/a//b"`, `"/files/*/more"`, or `"/:id/:id"`, makes `createRouter` throw a `RouterError` with the code `router.invalid_route`, naming the pattern and what is wrong with it. You find out when the app starts, not when someone clicks.

## Params

The params of a match are decoded: `/notes/caf%C3%A9` gives `id` the value `"café"`. The `*` value is the one exception. It stays percent-encoded, as it appears in the URL, so a `%2F` inside a file name is not confused with a `/` between folders. Decode it yourself where you need the parts.

The types follow the pattern: on `/notes/:id`, `params.id` is a `string`; on `/settings/:section?`, `params.section` is `string | undefined`; on a splat, `params["*"]` is a `string`.

To build a URL, a named param also accepts a finite number, so `params={{ id: note.id }}` works with numeric ids; it is written as its decimal string, and read back as a string.

Params are user input. Anyone can type any URL, so check that `groceries` is a note that exists, and that the user may see it, before showing it.

## Nested routes and layouts

A route with `children` is a layout: its component renders the shared parts and puts the matched child where it renders `<Outlet />`. A child's pattern continues its parent's, so `/:id` under `/notes` is `/notes/:id`, and that full pattern is the name you give hooks and links.

A child with the pattern `/` matches its parent's own URL: `/notes` renders `NotesLayout` with `PickANote` inside it. A route with children matches only through one of them. Without that `/` child, `/notes` would match nothing, since there would be no page to put in the layout's outlet. A route without a `component` renders its children directly, which is handy for grouping routes under a shared pattern or search function.

## Search values

A `search` function turns the query string into the values a route reads, with defaults and validation in one place. It receives a copy of the URL's `URLSearchParams` and returns an object, and that object's type is what `useRoute(...).search` gives you. A child's search values merge over its parents', so `Note` sees both `q` and `mode`.

The function runs when a component first reads the values, not during navigation. If it throws, the error reaches the component that read them, where an error boundary can catch it. Treat it as parsing untrusted input, as with `mode` above: fall back to a default rather than trusting the value.

Links and navigations leave a value out of the URL when the route reads the same thing without it, such as `mode: "view"` above, so a note has one address whether or not a link spells out its defaults: a link to `/notes/:id` with `search={{ mode: "view" }}` is `/notes/groceries`. The check runs the route's `search` functions on the query with and without each value, so it also holds when one default depends on another value.

A `/` child shares its URL with its parent, so it cannot have a `search` function of its own. `createRouter` rejects one with `router.invalid_route`; put it on the parent instead.

## Which route wins

When several routes match a URL, the most specific one wins, wherever it is declared. URL segments are compared from left to right: static text beats a param, a param beats an optional param, and an optional param beats a splat. With `/notes/new` and `/notes/:id` both declared, `/notes/new` always opens the "new note" page, even if `/notes/:id` comes first in the tree. The flip side: a note whose id is `new` can never be opened at `/notes/:id`, so keep ids out of the way of static segments.

Two leaf routes of the same shape, with the same static text and the same kinds of params in the same places, such as `/notes/:id` and `/notes/:slug`, match exactly the same URLs. That is a mistake the router cannot settle, and rather than flip a coin, `createRouter` throws `router.invalid_route` naming both. Routes of different shapes may still overlap, such as `/*` and `/:lang?/*`; the rules above pick one.

## When nothing matches

A URL no route matches is not handled by the router at all: the browser loads it from the server, as it would without a router. That keeps links to pages your app does not own working, such as `/admin`, served by another app, or a static `/privacy.html`. It also means your server decides what a "not found" page looks like. Serve the app's HTML only for the paths it routes, or serve a 404 page for the rest.

If you'd rather show an in-app "not found" page, declare a splat route for it, such as `route("/*", { component: NotFound })`. It ranks below every route without a splat, so it only catches what those do not. Against another splat route, the rules above still apply: at `/`, `/*` beats `/:lang?/*`, which would leave its optional param empty.

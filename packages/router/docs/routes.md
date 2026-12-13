---
title: Routes
description: Patterns, params, search values, nested layouts, and how a URL picks its route.
order: 1
---

# Declare routes

Routes are a tree of `route()` calls passed to `createRouter`. Each one has a pattern and options: a `component` to render and an `errorComponent` for when it fails (from `@codenhub/router/react`), `children`, a `search` function or schema, and the `redirect`, `preload`, and `load` hooks. The notes app grows into this:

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

### Parsing params

A route's `params` option reads its own params into the values the page uses, and decides whether the URL is one the route serves at all:

```tsx
route("/notes/:id", {
  params: ({ id }) => (/^\d+$/.test(id) ? { id: Number(id) } : null),
  load: ({ params, signal }) => fetchNote(params.id, { signal }), // params.id is a number
});
```

When it returns `null` or `undefined`, the route does not match, and the URL goes to the next route that does, such as a `/*` catch-all, so `/notes/groceries` shows the "not found" page instead of a note page that cannot load. It receives only the params of the route's own pattern, already decoded; a parent's parsed values reach every route below it. It may also be a [Standard Schema](https://standardschema.dev), such as `z.object({ id: z.coerce.number().int() })`, whose rejection does the same. It runs on every match, so keep it cheap, and it must be synchronous.

Links and `navigate` then take the parsed type, such as `params={{ id: note.id }}` with a number. A parsed value is written into the URL as a number, a bigint, or a boolean as its string, and any other value through its `toJSON()`, so a `Date` is written as its ISO string. A parsed type that is none of these, such as a `Map`, is written from the pattern's string instead.

## Nested routes and layouts

A route with `children` is a layout: its component renders the shared parts and puts the matched child where it renders `<Outlet />`. A child's pattern continues its parent's, so `/:id` under `/notes` is `/notes/:id`, and that full pattern is the name you give hooks and links.

A child with the pattern `/` matches its parent's own URL: `/notes` renders `NotesLayout` with `PickANote` inside it. A route with children matches only through one of them. Without that `/` child, `/notes` would match nothing, since there would be no page to put in the layout's outlet. A route without a `component` renders its children directly, which is handy for grouping routes under a shared pattern or search function.

### Children that read their parent

`children` can also be a function. It receives `route`, typed for that parent's children, so the hooks of the routes it builds see the parent's params and search values with their types, parsed params included:

```ts
route("/notes/:id", {
  component: NoteLayout,
  params: ({ id }) => (/^\d+$/.test(id) ? { id: Number(id) } : null),
  children: (route) => [
    route("/", { component: Note }),
    route("/history", {
      component: NoteHistory,
      load: ({ params, signal }) => fetchHistory(params.id, { signal }), // params.id is a number
    }),
  ],
});
```

A plain array works too, and at runtime a hook receives the same values either way. The array only loses the types: TypeScript types each child in an array before it knows which parent the array belongs to, so a child's hooks see only the params and search values of their own pattern. Use the function whenever a child's hook reads something its parent declares.

## Search values

A `search` function turns the query string into the values a route reads, with defaults and validation in one place. It receives a copy of the URL's `URLSearchParams` and returns an object, and that object's type is what `useRoute(...).search` gives you. Literal values keep their literal types without `as const`, so `mode` above is `"edit" | "view"`, not `string`, and every value is `readonly`. The same rule types a constant as itself: a function that returns `{ page: 1 }` makes `page` the type `1`, so read it from the query, as in `Number(params.get("page") ?? "1")`, and it is a `number`. A child's search values merge over its parents', so `Note` sees both `q` and `mode`.

The function runs when a component first reads the values, not during navigation. If it throws, the error reaches the component that read them, where an error boundary can catch it. Treat it as parsing untrusted input, as with `mode` above: fall back to a default rather than trusting the value.

Links and navigations leave a value out of the URL when the route reads the same thing without it, such as `mode: "view"` above, so a note has one address whether or not a link spells out its defaults: a link to `/notes/:id` with `search={{ mode: "view" }}` is `/notes/groceries`. The check runs the route's `search` functions on the query with and without each value, so it also holds when one default depends on another value.

A value given to a link or `navigate` can be any value the route reads, including a `Date`, which is written as its `toJSON()` string, such as `2026-12-13T00:00:00.000Z`; an invalid date is left out. Read it back with `new Date(params.get("from") ?? "")`.

### With a schema

`search` also takes a [Standard Schema](https://standardschema.dev), such as one from zod, Valibot, or ArkType, and the schema's output type becomes the route's search values. The schema receives the query as an object of strings, with a repeated key as an array of them, so give it coercions and defaults:

```ts
import { z } from "zod";

route("/notes", {
  search: z.object({ q: z.string().default(""), page: z.coerce.number().int().min(1).default(1) }),
});
```

When the schema rejects a value, the router leaves that key out and validates again, so `/notes?page=abc` opens the first page instead of failing. If the schema still rejects the query, because a key it requires is missing or wrong, reading the values throws `router.invalid_search`, which reaches the component's error boundary. Give every key a default to avoid that. The schema must validate synchronously, since the router reads the values while rendering; an async one throws `router.invalid_search` too.

A `/` child shares its URL with its parent, so it cannot have a `search` function of its own. `createRouter` rejects one with `router.invalid_route`; put it on the parent instead.

## Redirects

A `redirect` function decides, before a page shows, whether to send the user somewhere else, such as to a login page. It throws `redirect()` with the target, typed like a link, or returns nothing to show the page, and may be async:

```ts
import { redirect, route } from "@codenhub/router";

route("/account", {
  redirect: async ({ location }) => {
    if (!(await session.isSignedIn())) {
      throw redirect("/login", { search: { next: location.pathname } });
    }
  },
  children: [route("/", { component: Account }), route("/billing", { component: Billing })],
});
```

It receives the URL being opened as `location`, the route's `params` and `search` values, the app's [`context`](#giving-hooks-the-apps-services), and a `signal` that aborts when a newer navigation replaces this one. The router asks every route of the page, parents first, and goes to the first target one returns, replacing the history entry so Back does not land on the page that redirected. Blockers are not asked again: the user already left the page they guard. Until the answers are in, the current page stays on screen, and on a first load the routes below a `redirect` render nothing, so a guarded page never flashes. If a `redirect` throws anything other than `redirect()`, the navigation fails with its error. Without the Navigation API, the redirect loads the target with `location.replace()`.

The router asks again on every navigation, including one to the same page, but not on a fragment change. A target that redirects back loops, so make sure each redirect's target does not redirect to it.

It may also return a URL, such as one `router.href()` built, or a string for a page outside the app. A hook that returns a value built by the router it belongs to needs its return type written, such as `Promise<RedirectTarget>`: without it, TypeScript reports that the routes and the router reference themselves (TS7022). A thrown `redirect()` is not part of the return type, so it needs none.

A redirect is a convenience for the user, not access control. Anyone can change the code running in their browser, so the server must still refuse data the user may not see.

## Loading ahead

A `preload` function starts work a page will need, such as loading its code, before the page renders. The router calls it on every route of a page, with the same context as `redirect`, when a navigation enters the page, after its redirects let it through, and when the page first loads. `<Link>` also calls it when the user is about to follow the link, once per link and URL, so the work often finishes before the click: when the mouse has rested on the link for 50 ms, when a finger or pen touches it, and when it gets keyboard focus. A mouse passing over a link on its way somewhere else starts nothing.

For a page's code, `lazyRoute` from `@codenhub/router/react` gives the route a lazy component and a `preload` that share one import, so pointing at a link starts the download the navigation then waits for:

```ts
import { lazyRoute } from "@codenhub/router/react";

route("/settings", { ...lazyRoute(() => import("./settings")) });
```

The module needs a default export. After a deploy, a tab opened before it asks for files the new build no longer has, so the import fails; `lazyRoute` then reloads the page once, which loads the new build. If the import fails again within ten seconds, the error reaches the error boundary instead, so a module that is broken rather than stale cannot reload the page in a loop.

Nothing waits for `preload`: the page renders as soon as it can, and the router's transition keeps the current page on screen while a lazy component loads. Return values are ignored, and a failure is reported as an uncaught error. `preload` runs every time the user points at a link to a new URL.

## Loading data

A `load` function starts the data a page needs as soon as a navigation enters it, before React renders, and the router keeps what it returns on the match. Return a promise and read it with React's `use()`:

```tsx
import { use } from "react";

route("/notes/:id", {
  component: Note,
  load: ({ params, signal }) => fetchNote(params.id, { signal }),
});

function Note() {
  const note = use(useRoute("/notes/:id").data);
  return <h1>{note.title}</h1>;
}
```

`load` receives the same context as `preload`. A child's `load` that reads its parent's params or search values gets their types when the parent builds it with a [`children` function](#children-that-read-their-parent). Its return type is the type of `data`, which is `undefined` for a route without `load`. Nothing waits for it: the page renders right away, and while `use()` waits for the promise, the router's transition keeps the current page on screen, as it does for a lazy route. A `<Suspense>` boundary inside the page shows its fallback instead, if you'd rather show the new page at once.

Each level keeps its data while its params, and the search values its `load` read, stay the same. The router notes which keys of `search` a finished `load` read, so a note's `load` that reads only `params` does not run again when the user types into the list's `q` filter, and a layout's `load` does not run again when only the page inside it changes. Spreading `search` or listing its keys counts as reading all of them, and reading `location`, which holds the query too, makes the `load` run again on any change of the query, values no route parses included. A `load` still running is compared on every value, since it may read more before it finishes. A navigation to the page already shown, with the same path and query, runs every `load` of the page again.

To refresh after a change, such as once a form saved, call `router.reload()`: it loads the page on screen again without adding a history entry, and keeps scroll and focus. When the change shows on other pages too, such as a renamed note that the list shows as well, call `router.invalidate()` instead. It forgets every result the router kept, for the pages in the history and the links pointed at, then loads the page on screen again as `reload()` does, and resolves the same way; Back and Forward then load their pages again.

When a link was pointed at, the navigation to its URL uses the data its `load` already started. Once a navigation lands, what links started for the pages the user did not go to is aborted through its `signal`. Back and Forward show a page with the data it had, without loading again, for the ten pages left most recently, as long as its `load` finished without failing and its history entry still exists; an older page, a new link to the same page, and `router.reload()` load it again. The `signal` aborts once the page is left before its data arrived, its data is replaced, or the router no longer keeps it, so pass it to `fetch`.

If `load` throws, reading `data` throws the same error, and a rejected promise throws from `use()`; either way it reaches the route's [`errorComponent`](react.md#when-a-page-fails), or the nearest error boundary. The router keeps a page's data only with its history entry: for data shared between pages, or kept fresh while the user stays, call a data library's cache from `load`.

### Giving hooks the app's services

Hooks often need something the app creates once, such as an API client or a data library's query client. Pass it to `createRouter` as `context`, and every hook receives it, so hooks do not import module singletons, and a test can give its router its own:

```ts
export const router = createRouter({ routes, context: { api, queryClient } });

declare module "@codenhub/router" {
  interface Register {
    router: typeof router;
    context: { api: Api; queryClient: QueryClient };
  }
}

route("/notes/:id", {
  load: ({ params, context, signal }) => context.api.getNote(params.id, { signal }),
});
```

The `context` key of `Register` types it in every hook, and `createRouter` then requires it, unless the declared type includes `undefined`; without that key, hooks see it as `unknown`.

## Which route wins

When several routes match a URL, the most specific one wins, wherever it is declared. URL segments are compared from left to right: static text beats a param, a param beats an optional param, and an optional param beats a splat. With `/notes/new` and `/notes/:id` both declared, `/notes/new` always opens the "new note" page, even if `/notes/:id` comes first in the tree. The flip side: a note whose id is `new` can never be opened at `/notes/:id`, so keep ids out of the way of static segments.

Two leaf routes of the same shape, with the same static text and the same kinds of params in the same places, such as `/notes/:id` and `/notes/:slug`, match exactly the same URLs. That is a mistake the router cannot settle, and rather than flip a coin, `createRouter` throws `router.invalid_route` naming both. Routes of different shapes may still overlap, such as `/*` and `/:lang?/*`; the rules above pick one. When the winner's [`params`](#parsing-params) rejects the URL, the next most specific route is tried.

## When nothing matches

A URL no route matches is not handled by the router at all: the browser loads it from the server, as it would without a router. That keeps links to pages your app does not own working, such as `/admin`, served by another app, or a static `/privacy.html`. It also means your server decides what a "not found" page looks like. Serve the app's HTML only for the paths it routes, or serve a 404 page for the rest.

If you'd rather show an in-app "not found" page, declare a splat route for it, such as `route("/*", { component: NotFound })`. It ranks below every route without a splat, so it only catches what those do not. Against another splat route, the rules above still apply: at `/`, `/*` beats `/:lang?/*`, which would leave its optional param empty.

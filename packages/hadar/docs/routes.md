---
title: Routes
description: Patterns, params, search values, nested layouts and groups, guards, not-found pages, and loading data.
order: 1
---

# Declare routes

Routes are a tree of `route()` calls passed to `createRouter`: each has a pattern, options, and, for a layout, its children after the options. This page shows how to match URLs and read their params and search values, share a layout between pages, keep people out of a page with a guard, answer a URL that leads nowhere, and load a page's data before it renders. The notes app grows into this:

```ts
import { createRouter, route } from "hadar";

export const router = createRouter({
  routes: [
    route("/", { component: Layout }, (route) => [
      route("/", { component: Home }),
      route(
        "/notes",
        {
          component: NotesLayout,
          search: (query) => ({ q: query.get("q") ?? "" }),
        },
        (route) => [
          route("/", { component: PickANote }),
          route("/:id", {
            component: Note,
            search: (query) => ({ mode: query.get("mode") === "edit" ? "edit" : "view" }),
          }),
          route("/:id/files/*", { component: Attachment }),
        ],
      ),
      route("/settings/:section?", { component: Settings }),
      route("/*", { component: NotFound, notFound: true }),
    ]),
  ],
});
```

The options that render, `component`, `errorComponent`, and `pendingComponent`, come from `hadar/react`, as [React](react.md) shows, and `action` and `acceptCrossSite` handle [forms](forms.md), including one [another site posts](forms.md#submissions-from-other-sites). The others have their sections below.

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

The params of a match are decoded: `/notes/caf%C3%A9` gives `id` the value `"café"`. The `*` value is the one exception. It is an encoded URL path, as it appears in the URL, so a `%2F` inside a file name is not confused with a `/` between folders: split it at `/` and decode each part with `decodeURIComponent`, as in `params["*"].split("/").map(decodeURIComponent)`. Empty segments are left out of it, so `/files//a//b` gives `a/b`, and a `%` that starts no escape is encoded, so `/files/100%` gives `100%25`; either way the value is one a link can build again.

The types follow the pattern: on `/notes/:id`, `params.id` is a `string`; on `/settings/:section?`, `params.section` is `string | undefined`; on a splat, `params["*"]` is a `string`.

To build a URL, a named param also accepts a finite number, so `params={{ id: note.id }}` works with numeric ids; it is written as its decimal string, and read back as a string. A `*` value is written as the encoded path it already is, so encode each part with `encodeURIComponent` and join them with `/`: on `/files/*`, `{ "*": ["notes", "100% done #2.md"].map(encodeURIComponent).join("/") }` builds `/files/notes/100%25%20done%20%232.md`. A `%` not followed by two hex digits, as in an unencoded `"100% done.md"`, throws `router.invalid_target` instead of building a URL that reads back as something else, and so do `?`, `#`, `\`, tabs, newlines, carriage returns, an empty segment, and a `.` or `..` segment. Spaces and other control characters are percent-encoded for you, so a value ending in a space cannot end in a `..` the browser would resolve to the parent.

Params are user input. Anyone can type any URL, so check that `groceries` is a note that exists, and that the user may see it, before showing it.

### Parsing params

A route's `params` option reads its own params into the values the page uses, and decides whether the URL is one the route serves at all:

```tsx
route("/notes/:id", {
  params: ({ id }) => (/^\d+$/.test(id) ? { id: Number(id) } : null),
  load: ({ params, signal }) => fetchNote(params.id, { signal }), // params.id is a number
});
```

When it returns `null` or `undefined`, the route does not match, and the URL goes to the next route that does, such as a `/*` catch-all, so `/notes/groceries` shows the "not found" page instead of a note page that cannot load. A parser that throws does the same, so `({ id }) => ({ id: BigInt(id) })` sends `/notes/abc` to the catch-all rather than failing the page; the error itself is dropped, so return `null` where you can. It receives only the params of the route's own pattern, already decoded; a parent's parsed values reach every route below it. It may also be a [Standard Schema](https://standardschema.dev), such as `z.object({ id: z.coerce.number().int() })`, whose rejection does the same. It runs on every match, so keep it cheap, and it must be synchronous.

Links and `navigate` then take the parsed type, such as `params={{ id: note.id }}` with a number. A parsed value is written into the URL as a number, a bigint, or a boolean as its string, and any other value through its `toJSON()`, so a `Date` is written as its ISO string. A parsed type that is none of these, such as a `Map`, is written from the pattern's string instead.

## Nested routes and layouts

A route with children is a layout: its component renders the shared parts and puts the matched child where it renders `<Outlet />`. A child's pattern continues its parent's, so `/:id` under `/notes` is `/notes/:id`, and that full pattern is the name you give hooks and links.

The children are the argument after the options, and a function. It receives `route` (and `group`, described below), typed for that parent's children, so the hooks of the routes it builds see the parent's params, search values, and data with their types, parsed params included:

```ts
route(
  "/notes/:id",
  {
    component: NoteLayout,
    params: ({ id }) => (/^\d+$/.test(id) ? { id: Number(id) } : null),
  },
  (route) => [
    route("/", { component: Note }),
    route("/history", {
      component: NoteHistory,
      load: ({ params, signal }) => fetchHistory(params.id, { signal }), // params.id is a number
    }),
  ],
);
```

A plain array of children is rejected with `router.invalid_route`: it would type each child before knowing its parent, so a child's hooks would lose the parent's params and data.

A child with the pattern `/` matches its parent's own URL: `/notes` renders `NotesLayout` with `PickANote` inside it. A route with children matches only through one of them. Without that `/` child, `/notes` would match nothing, since there would be no page to put in the layout's outlet. A route without a `component` renders its children directly, which is handy for sharing a pattern or a search function.

### Groups

Some layouts own no part of the URL: a signed-in area whose pages share a guard and a sidebar, a marketing shell around `/about` and `/pricing`, or a root layout that loads what every page needs, whose home page then [reads its own data](react.md#reading-the-route) without a cast. `group(name, options, children)` is a level of the tree with a `component`, `guard`, `load`, and `preload`, and children whose patterns continue the group's parent, as if the group were not there. A children function receives `group` as its second argument:

```ts
route("/", { component: Layout }, (route, group) => [
  route("/", { component: Home }),
  group(
    "account",
    {
      component: AccountShell,
      guard: requireSession,
    },
    (route) => [route("/settings", { component: Settings }), route("/billing", { component: Billing })],
  ),
]);
```

`/settings` and `/billing` both render inside `AccountShell`, and both ask `requireSession` first. Hooks read the group as `"(account)"`, such as `useRoute("(account)").data`, and `router.invalidate("(account)")` reloads its data. A group is never a link target. Its name is letters, digits, `_`, `.`, and `-`, unique in the tree. A group owns no URL, so it cannot have `search`, `params`, `action`, or `notFound`; `group()` throws `router.invalid_route` when given one.

### Children in a file of their own

A large tree reads better split by area, such as an organization's pages in a file of their own. Built apart from their parent, the children cannot get their types from it, so describe the parent with `RouteBuilderFor` (and `GroupBuilderFor`, for `group`): its full `pattern`, its `search` values, its `load` result as `data`, and `parsedParams` for what its `params` parsers return. The path's params come from the pattern, so leave `parsedParams` out when no route above has a `params` parser:

```ts
// org-routes.ts
import type { GroupBuilderFor, RouteBuilderFor } from "hadar";

interface OrgRoute {
  readonly pattern: "/orgs/:org";
  readonly data: Promise<Org>;
}

export const orgRoutes = (route: RouteBuilderFor<OrgRoute>, group: GroupBuilderFor<OrgRoute>) => [route("/", { component: OrgHome }), route("/projects/:id", { load: ({ params, parent }) => fetchProject(params.org, params.id, parent) }), group("admin", { guard: requireAdmin }, (route) => [route("/members", { component: Members })])];

// routes.ts
route("/orgs/:org", { component: OrgLayout, load: ({ params }) => fetchOrg(params.org) }, (route, group) => orgRoutes(route, group));
```

Pass the function through an arrow, as here, rather than as `orgRoutes`: TypeScript then checks it after the parent's options, so it sees the parent's `load` and `search`. Passed as it is, it is checked first, against a parent with neither, and fails to compile. When the description does not match the parent, such as a `data` of another type, the error points at the `orgRoutes(route, group)` call.

## Search values

A `search` function turns the query string into the values a route reads, with defaults and validation in one place. It receives a copy of the URL's `URLSearchParams` and returns an object, and that object's type is what `useRoute(...).search` gives you. Literal values keep their literal types without `as const`, so `mode` above is `"edit" | "view"`, not `string`, and every value is `readonly`. The same rule types a constant as itself: a function that returns `{ page: 1 }` makes `page` the type `1`, so read it from the query, as in `Number(query.get("page") ?? "1")`, and it is a `number`. A child's search values merge over its parents', so `Note` sees both `q` and `mode`.

The function runs when something first reads the values, not on every navigation. If it throws, the error reaches whatever read them, such as a component, where an error boundary can catch it. Treat it as parsing untrusted input, as with `mode` above: fall back to a default rather than trusting the value.

Links and navigations leave a value out of the URL when the route reads the same thing without it, such as `mode: "view"` above, so a note has one address whether or not a link spells out its defaults: a link to `/notes/:id` with `search={{ mode: "view" }}` is `/notes/groceries`. The check runs the route's `search` functions on the query with and without each value that has a default when the query is empty, so it also holds when one default depends on another value. A key that has a value only when another key is set, such as `view` read only in `mode=edit`, stays in the URL.

A value given to a link or `navigate` can be any value the route reads. A string, number, boolean, or bigint is written with `String(value)`, an array as the key repeated once per item, and `null` or `undefined` is left out. So `{ archived: false }` writes `?archived=false`, which `query.has("archived")` reads as true: read a boolean as `query.get("archived") === "true"`, and a list as `query.getAll("tag")`. A `Date` is written as its `toJSON()` string, such as `2026-12-13T00:00:00.000Z`; an invalid date is left out. Read it back with `new Date(query.get("from") ?? "")`.

### With a schema

`search` also takes a [Standard Schema](https://standardschema.dev), such as one from zod, Valibot, or ArkType, and the schema's output type becomes the route's search values. The schema receives the query as an object of strings, with a repeated key as an array of them, so give it coercions and defaults. A key given once arrives as a string; when the schema rejects it there, the router tries it again as a list of one, so `z.array(z.string()).default([])` reads `?tag=react` as `["react"]`:

```ts
import { z } from "zod";

route("/notes", {
  search: z.object({ q: z.string().default(""), page: z.coerce.number().int().min(1).default(1) }),
});
```

When the schema rejects a value, the router leaves that key out and validates again, so `/notes?page=abc` opens the first page instead of failing. When it rejects the query as a whole, naming no key, as `z.strictObject` does for a key it does not know, such as `?page=2&utm_source=x`, or an object-level `refine` does, the router validates an empty query instead, so the page opens with the schema's defaults; prefer `z.object`, which ignores unknown keys and keeps `page=2`. The router also validates an empty query once a schema has run 8 times on the query and still rejects it. A key given once that the schema rejects takes two of those runs, as itself and then as a list of one, and a schema that names one rejected key per run, as Valibot's `v.strictObject` does for keys it does not know, leaves the others for later runs, so with it `?page=2&a=&b=&c=&d=` already opens with the defaults; prefer `v.object`, which ignores unknown keys. The limit keeps a long URL of made-up keys from holding a server for seconds. If the schema still rejects the query, because a key it requires is missing or wrong, reading the values throws `router.invalid_search`, which reaches the component's error boundary. On the server, that error component renders in the HTML whether or not the page reads the values, and the response is 500. Give every key a default to avoid that. The schema must validate synchronously, since the router reads the values while rendering; an async one throws `router.invalid_search` too.

A `/` child shares its URL with its parent, so it cannot have a `search` function of its own. `createRouter` rejects one with `router.invalid_route`; put it on the parent instead.

## Guards and redirects

A `guard` function decides, before a page shows, whether the user may see it, such as whether they are signed in. To send them somewhere else, it throws `redirect()` with the target, typed like a link; to show the page, it returns. It may be async:

```ts
import { redirect, route } from "hadar";

route(
  "/account",
  {
    guard: async ({ location, context }) => {
      if (!(await context.session.isSignedIn())) {
        throw redirect("/login", { search: { next: location.pathname } });
      }
    },
  },
  (route) => [route("/", { component: Account }), route("/billing", { component: Billing })],
);
```

It receives the URL being opened as `location`, the route's `params` and `search` values, the app's [`context`](#giving-hooks-the-apps-services), and a `signal` that aborts when a newer navigation replaces this one. The router asks every guard of the page, parents first, and goes to the first redirect one throws, replacing the history entry so Back does not land on the page that redirected. Blockers are not asked again: the user already left the page they guard. A navigation to the page on screen, which blockers let through, such as `router.reload()` or a form posting to the page's own action, is the exception: its redirect leaves the page the user stayed on, so blockers are asked about it. Until the answers are in, the current page stays on screen, and on a first load nothing below a guard renders, so a guarded page never flashes; React's `RouterProvider` shows its [`pendingComponent`](react.md#showing-progress) meanwhile. If a guard throws anything else, such as when the session service is down, the navigation still lands on the page: the levels above that guard load as usual, while its own level and those below load nothing and their `match.data` throws the guard's error, which shows in its level's [`errorComponent`](react.md#when-a-page-fails), or the nearest one above, whether or not its component reads the data. `router.reload()`, which the error component's `retry()` calls, asks the guard again, as does a later navigation to the page. A modal's background whose guard fails is dropped, as one a guard redirects is. On the server, [`router.load`](server.md) rejects with the error instead.

A guard runs again only when something it read changed: a param or search value it read, a key coming or going in `params` or `search` when it took them, or the URL when it read `location`. Moving between two notes asks a guard that read `params.id` again, and leaves one that read nothing alone. Back and Forward, `router.reload()`, `router.invalidate()` without a filter, a form submission, and the first page always ask every guard; `router.invalidate(filter)` asks again the guards of the levels it selects, such as `router.invalidate("(app)")` for the `(app)` group's. The router does not watch `context`, so after the user signs in or out, call `router.invalidate()` to ask the guards again.

A target that redirects back loops. After 20 redirects in one navigation, the router stops and the navigation fails with `router.redirect_loop`, so make sure each redirect's target does not redirect to it.

To go to a URL the app stored, such as the address a user asked for before signing in, throw `redirect(url)` with a `URL`. As with [`navigate(url)`](navigation.md#navigating-from-code), only a URL of the page's origin is followed; another origin fails the navigation with `router.invalid_target`, so a crafted `next` cannot send the user to another site.

To send the user to another site on purpose, such as back to an OAuth client after its consent page, pass `{ external: true }`: `throw redirect(callback, { external: true })`. The browser then loads that URL as a page of its own, without asking blockers again, and on a server [`router.load`](server.md#loading-a-request) returns it as an absolute `redirect` with the usual status. The option states that the app trusts the URL, so only pass one the app built or checked, such as a client's registered redirect URI. Never pass one read from the request, such as a `next` value, or anyone can make a link to your app that ends on their site. Even with the option, a `javascript:`, `data:`, or `vbscript:` URL fails the navigation with `router.invalid_target`, since the browser would run it as your page; another scheme, such as a native app's `com.example.app:/callback`, is followed.

A guard is a convenience for the user, not access control. Anyone can change the code running in their browser, so the server must still refuse data the user may not see.

### A hook in a file of its own

A hook written beside its route takes its types from the route. One written elsewhere, such as a guard several routes share, names them with `HookContext`, which `guard` and `preload` receive; `LoadContext` adds `load`'s `parent`, and `ActionContext` adds an action's `formData` and `request`. Give one a pattern to type its params:

```ts
import { redirect, type HookContext, type LoadContext } from "hadar";

export const requireUser = async ({ context, location }: HookContext) => {
  if (!(await context.session.isSignedIn())) {
    throw redirect("/login", { search: { next: location.pathname } });
  }
};

export const loadNote = ({ params, context, signal }: LoadContext<"/notes/:id">) => context.api.note(params.id, { signal });
```

Without a pattern, `params` is a record of unknown values, so a guard that reads none fits every route. Its search values are typed by a second argument, such as `HookContext<"/notes", { q: string }>`.

A wrapper that reports what a hook throws, such as to an error tracker, lets the router's own signals through untouched: `isRedirect(error)` tells a `redirect()` and `isNotFound(error)` a `notFound()` from a failure, so a sign-in redirect is never reported as one:

```ts
import { isNotFound, isRedirect, type HookContext } from "hadar";

export const reported =
  <C extends HookContext>(hook: (context: C) => Promise<void>) =>
  async (context: C) => {
    try {
      await hook(context);
    } catch (error) {
      if (!isRedirect(error) && !isNotFound(error)) {
        reportError(error);
      }
      throw error;
    }
  };
```

### What a guard fetched

A guard cannot hand the page what it fetched: what it returns is ignored. Two habits cover what that would be for. The session lives in an auth client passed as [`context`](#giving-hooks-the-apps-services), which keeps it, so the guard and the page's `load` ask the same client and the server is asked once:

```ts
route("/account", {
  guard: async ({ context }) => {
    if ((await context.auth.getSession()) === null) {
      throw redirect("/login");
    }
  },
  load: ({ context }) => context.auth.getSession(),
});
```

The router does not watch the client, so call `router.invalidate()` after the user signs in or out.

A record the page shows and that may be gone, such as a note, is fetched in `load`, which throws [`notFound()`](#pages-that-do-not-exist) when it is missing, rather than checked in a guard and fetched again in `load`. The page shows its error component instead of the catch-all, and a server that waits for [`settled`](server.md#status-codes-and-settled) still answers 404, with one request instead of two.

## Pages that do not exist

Two things mean "not found", and the router handles both.

A URL no route matches, such as `/nots`, is caught by a splat route. Mark it with `notFound: true`, as the tree above does, and a server rendering the page answers 404 instead of 200. A splat ranks below every route without one, so it only catches what those do not. Without such a route, the router leaves a URL nothing matches to the browser, which loads it from the server, as it would without a router. That keeps links to pages your app does not own working, such as `/admin`, served by another app, or a static `/privacy.html`.

The router leaves a link or a `navigate()` to a URL only a `notFound: true` route matches to the browser too, since the server may answer it, such as `/oauth/authorize` or `/api/export.csv` under a `/*` catch-all. The catch-all renders when the server sends the page, on a first load, and on Back, Forward, and reload, and when a guard sends a URL there with `notFound()`. In [hash mode](navigation.md#hash-mode), the document is the only page the server has, so the router renders the catch-all for every URL it catches.

A URL that matches but names nothing, such as `/notes/deleted-yesterday`, is the page's to discover. Throw `notFound()`:

```ts
import { notFound, route } from "hadar";

route("/notes/:id", {
  guard: async ({ params, context }) => {
    if (!(await context.api.noteExists(params.id))) {
      throw notFound();
    }
  },
});
```

From a `guard`, the URL falls through to the next route that matches it, such as the `/*` catch-all, as if this route's pattern had not matched; when nothing else does, the page has no routes, and `RouterProvider` renders nothing. From a `load` or an `action`, it reaches the route's [`errorComponent`](react.md#when-a-page-fails) as a `NotFound` error, which `isNotFound(error)` tells apart from a failure. `NotFound` is exported only as a type, for annotations, so `isNotFound` is the check. Either way, a server rendering the page answers 404.

## Loading ahead

A `preload` function starts work a page will need, such as loading its code, before the page renders. The router calls it on every route of a page, with the same context as `guard`, when a navigation enters the page, after its guards let it through, and when the page first loads. A link also calls it when the user is about to follow the link, once per link and URL on each page, so the work often finishes before the click: when the mouse has rested on the link for 50 ms, when a finger or pen touches it, and when it gets keyboard focus. A mouse passing over a link on its way somewhere else starts nothing. A link can also preload when it scrolls into view, or never; [Links](react.md#links) has the options. A link calls `preload` on every route of the page before any guard runs, since loading code reveals nothing, but it starts a guarded route's `load`, and the `load` of every route below it, only after a navigation has passed that guard with the same values it read, so a link does not fetch data a guard would refuse the user.

For a page's code, `lazyRoute` from `hadar/react` gives the route a lazy component and a `preload` that share one import, so pointing at a link starts the download the navigation then waits for:

```ts
import { lazyRoute } from "hadar/react";

route("/settings", { ...lazyRoute(() => import("./settings")) });
```

The module needs a default export. After a deploy, a tab opened before it asks for files the new build no longer has, so the import fails; `lazyRoute` then reloads the page, which loads the new build. If an import fails again within 5 minutes of that reload, the error reaches the error boundary instead, so a module that is broken rather than stale cannot reload the page in a loop, while a tab left open across a later deploy still reloads. While the browser is offline, a failed import reaches the error boundary without reloading, so the app can offer to try again instead of the browser showing its offline page. If the reload is cancelled, such as when the user answers "Stay" to a prompt to leave the page, the route stays pending until the user navigates elsewhere.

Nothing waits for `preload`: the page renders as soon as it can. Return values are ignored, and a failure is reported as an uncaught error. It may run more than once for one URL, so let a cache answer the second call, as the module loader does for `import()`.

## Loading data

A `load` function starts the data a page needs as soon as a navigation enters it, before anything renders, and the router keeps what it returns on the match. Return a promise and read it with React's `use()`:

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

`load` receives the same context as `guard`, plus `parent`. Its return type is the type of `data`, which is `undefined` for a route without `load`. Nothing waits for it: the page renders right away, and while `use()` waits for the promise, React keeps the current page on screen, or shows the route's `pendingComponent` when the route is new on screen, as [Showing progress](react.md#showing-progress) describes.

### Data that depends on a parent

`parent` is what the nearest ancestor route or group with a `load` returned for this page, as it returned it: usually a promise, which the router does not await for you, so a child can start its own work at once and wait only where it needs the parent's result:

```ts
route(
  "/notes/:id",
  {
    load: ({ params, signal }) => fetchNote(params.id, { signal }),
  },
  (route) => [
    route("/history", {
      load: async ({ parent, signal }) => fetchHistory((await parent).historyId, { signal }),
    }),
  ],
);
```

### When data loads again

Each level keeps its data while what its `load` read stays the same. The router notes which params and which keys of `search` a finished `load` read, so a note's `load` that reads only `params` does not run again when the user types into the list's `q` filter, and a layout's `load` does not run again when only the page inside it changes. A `load` that read `parent` runs again when the parent's result changes. Spreading or copying `search`, as `structuredClone()` does, reads every value. Checking a key with `in` or listing the keys leaves no trace of which key, so a `load` that takes `params` or `search` at all also runs again when a key comes or goes, such as an optional value a search schema leaves out. Both are plain objects, so a hook can pass them to `structuredClone()`, `postMessage()`, IndexedDB, or a navigation's `state`. Reading `location`, which holds the query too, makes the `load` run again on any change of the query, values no route parses included. A `load` still running is compared on every value, since it may read more before it finishes. A navigation to the page already shown, with the same path and query, runs every `load` of the page again.

Back and Forward show a page with the data it had, without loading again, for the ten pages left most recently, as long as its `load` finished without failing and its history entry still exists; an older page, a new link to the same page, and `router.reload()` load it again. When a link was pointed at, the navigation to its URL uses the data its `load` already started. Once a navigation lands, what links started for the pages the user did not go to is aborted through its `signal`. The `signal` also aborts once the page is left before its data arrived, its data is replaced, or the router no longer keeps it, so pass it to `fetch`.

By default, a kept result is reused however old it is, so Back shows the page as the user left it. A result a link preloaded that was never shown is the exception: it is reused for 30 seconds after it settled, since the user never saw it and a link rested on long ago should not show data from then. For data that goes stale, such as a feed, give the route a `staleTime` in milliseconds: a result that settled longer ago than that loads again when a navigation would reuse it, from the history, from a link that preloaded it, or kept on screen by a layout.

```ts
route("/notes", { load: ({ signal }) => fetchNotes({ signal }), staleTime: 60_000 });
```

To refresh after a change, such as once a form saved, call `router.reload()`: it loads the page on screen again without adding a history entry, and keeps scroll and focus. When the change shows on other pages too, such as a renamed note that the list shows as well, call `router.invalidate()` instead. It forgets the results the router kept, for the pages in the history and the links pointed at, then loads the page on screen again. Give it a pattern, such as `router.invalidate("/notes")`, to forget only that level's results, or a function of each match; a result that depends on one it forgot, through `parent`, is forgotten too. A filtered call asks again only the guards of the levels it selects, and when it selects nothing on screen, it does not load the page on screen again. [Forms](forms.md) covers the case where the router does this for you.

If `load` throws, reading `data` throws the same error, and a rejected promise throws from `use()`; either way it reaches the route's [`errorComponent`](react.md#when-a-page-fails), or the nearest error boundary. That holds for `redirect()` too: by the time `load` runs, the navigation has landed, so a `load` that throws `redirect()` shows the `Redirect` in the error component instead of leaving the page, on a server as in the browser. Redirect in a [guard](#guards-and-redirects), which runs before the page lands; a page that redirects once its data says so, such as to a note's new URL, checks it in a guard that fetches it, as [What a guard fetched](#what-a-guard-fetched) shows. The router keeps a page's data only with its history entry: for data shared between pages, or kept fresh while the user stays, call a data library's cache from `load`.

### Giving hooks the app's services

Hooks often need something the app creates once, such as an API client or a data library's query client. Pass it to `createRouter` as `context`, and every hook receives it, so hooks do not import module singletons, and a test, or a server handling one request, can give its router its own:

```ts
export const router = createRouter({ routes, context: { api, queryClient } });

declare module "hadar" {
  interface Register {
    router: typeof router;
    context: { api: Api; queryClient: QueryClient };
  }
}

route("/notes/:id", {
  load: ({ params, context, signal }) => context.api.getNote(params.id, { signal }),
});
```

The `context` key of `Register` types it in every hook, and `createRouter` then requires it, unless the declared type includes `undefined`; without that key, hooks see it as `unknown`. `CreateRouterOptions` types everything `createRouter` takes, such as for a function that builds the router for each request. A `state` key, such as `state: { saved?: string }`, types what history entries hold, as [Navigation](navigation.md#navigating-from-code) describes.

## Which route wins

When several routes match a URL, the most specific one wins, wherever it is declared. URL segments are compared from left to right: static text beats a param, a param beats an optional param, and an optional param beats a splat. With `/notes/new` and `/notes/:id` both declared, `/notes/new` always opens the "new note" page, even if `/notes/:id` comes first in the tree. The flip side: a note whose id is `new` can never be opened at `/notes/:id`, so keep ids out of the way of static segments.

Two leaf routes of the same shape, with the same static text and the same kinds of params in the same places, such as `/notes/:id` and `/notes/:slug`, match exactly the same URLs. That is a mistake the router cannot settle, and rather than flip a coin, `createRouter` throws `router.invalid_route` naming both. Routes of different shapes may still overlap, such as `/*` and `/:lang?/*`; the rules above pick one, so at `/`, `/*` beats `/:lang?/*`, which would leave its optional param empty. When the winner's [`params`](#parsing-params) rejects the URL, or its guard throws [`notFound()`](#pages-that-do-not-exist), the next most specific route is tried.

Next, [React](react.md) renders these routes and reads them from components.

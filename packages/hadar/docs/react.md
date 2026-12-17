---
title: React
description: Render routes, read params, search values, and data, link between pages, show progress, open modals, and test components.
order: 2
---

# Use the router with React

`hadar/react` renders the routes you declared and gives components typed access to them. Its components and hooks must be rendered inside `RouterProvider`; outside it, they throw a `RouterError` with the code `router.missing_provider`.

## Rendering routes

`<RouterProvider router={router} />` starts the router, renders the root route's component, and re-renders when the URL changes. Each layout renders the next level down with `<Outlet />`:

```tsx
function NotesLayout() {
  return (
    <div className="columns">
      <NoteList />
      <Outlet />
    </div>
  );
}
```

When no route matches the current URL, `RouterProvider` renders nothing. In practice that's rare: the router leaves a URL no route matches, or only a `notFound: true` route such as a `/*` catch-all matches, to the browser, which loads it from the server, where the catch-all can render (see [Routes](routes.md#pages-that-do-not-exist)). In [hash mode](navigation.md#hash-mode), the document is the only page the server has, so the router renders the catch-all itself. Unmounting `RouterProvider` stops the router: link clicks go back to being ordinary page loads.

A route's `component`, its `outlets`, and a lazy module's default export are typed `unknown`, so a component whose return type comes from the router's own types, such as a list built from `use(useRoute("/notes").data)`, needs no return type written: typed as components, they made the router's type depend on itself, and TypeScript reported that the router references itself (TS7022). The router checks each one when it renders it instead, and a value that is not a component, such as the element `<Settings />` in place of `Settings`, reaches the [error boundary](#when-a-page-fails) as `router.invalid_route`.

`RouterProvider` takes a few more props, each covered below. `pendingComponent`, `pendingMs`, `pendingMinMs`, and `errorComponent` apply to the whole app. Use `announce` for screen readers, `nonce` for [server rendering](server.md), and `children` to render something other than the route tree, such as a page with a [modal](#modals) over it.

## Reading the route

`useRoute(pattern)` reads one route of the active chain: the component's own route or any of its parents. Pass the full pattern:

```tsx
function Note() {
  const { params, search } = useRoute("/notes/:id");
  // params.id: string, search.mode: "edit" | "view", search.q: string (from /notes)
  return <NoteView id={params.id} isEditing={search.mode === "edit"} />;
}
```

It also returns `data`, what the route's [`load`](routes.md#loading-data) returned, such as a promise to read with `use()`; `action`, what its [`action`](forms.md) returned for the form just submitted; and [`setSearch`](#updating-search-values). It says nothing about the rest of the URL: the path and fragment are on `useRouterState().location`, described below. A [group](routes.md#groups) is read by its name in parentheses, such as `useRoute("(account)").data`.

A layout and its `/` child share a pattern: with `/notes/:id` rendering `NoteLayout`, and `/` and `/edit` below it, the page at `/notes/42` is the `/` child, whose full pattern is `/notes/:id` too. `useRoute("/notes/:id").data` reads the level of that pattern that has a `load` hook, so a layout's data reads the same from the layout, its index page, and anything they render, and its type is the layout's `load` result, not `undefined`. When both levels have a `load`, each reads its own: the layout and what it renders around the outlet get the layout's data, and the index page and what it renders get the page's. A component outside both, such as one rendered beside the routes, gets the page's. The type is then either result, so cast it to the one the component reads, such as `useRoute("/notes/:id").data as Promise<Note>`. A root layout that loads what every page needs, such as the session, needs no cast as a [group](routes.md#groups) at the top of the routes: with `group("app", { component: Layout, load: loadSession }, (route) => [route("/", { component: Home, load: loadFeed })])`, `useRoute("(app)").data` is the session and `useRoute("/").data` the feed.

`useRoute` throws `router.inactive_route` when its route is not active. That means the hook sits in a component the route does not render, which is a bug better found early. When the component legitimately renders on other routes, such as a sidebar that highlights the open note, use `useMatch`, which returns `null` instead:

```tsx
function NoteList() {
  const open = useMatch("/notes/:id");
  return notes.map((note) => <NoteLink key={note.id} note={note} isOpen={open?.params.id === note.id} />);
}
```

A component two routes render, such as an editor at `/notes/:id/edit` and `/drafts/:id`, calls `useMatch` once for each, both on every render, and then picks the one that matched:

```tsx
function Editor() {
  const note = useMatch("/notes/:id/edit");
  const draft = useMatch("/drafts/:id");
  const id = (note ?? draft)?.params.id;
}
```

Writing `useMatch("/notes/:id/edit") ?? useMatch("/drafts/:id")` instead calls the second hook only when the first returns `null`, which breaks React's rule that a component calls the same hooks on every render. It reads better, right up to the first navigation between the two.

A component that renders on many routes and cannot name one, such as breadcrumbs or a page title, reads the whole state, a `RouterState`, with `useRouterState()`: `location`, with the history entry's [`state`](navigation.md#navigating-from-code) as `location.state`; `matches`, the active route chain from the root route to the leaf; and `pending`, `blocked`, and `background`, covered below. Fields an app adds to its routes are on each match's `route.options`:

```tsx
import type { AnyRoute } from "hadar";

declare module "hadar" {
  // A merged declaration repeats the type parameters of the one it extends.
  interface RouteOptions<Children extends readonly AnyRoute[], Search extends object> {
    readonly crumb?: string;
  }
}

function Breadcrumbs() {
  const { matches } = useRouterState();
  return matches.flatMap((match) => (match.route.options.crumb ? [<span key={match.pattern}>{match.route.options.crumb}</span>] : []));
}
```

Checking a match's `pattern` narrows it to that route, so its `params`, `search`, `data`, and `action` take the route's types, as `useRoute` gives them; `router.getState()` and a `router.subscribe` listener type their matches the same way:

```tsx
function NoteTitle() {
  for (const match of useRouterState().matches) {
    if (match.pattern === "/notes/:id") {
      return <title>{`Note ${match.params.id}`}</title>; // `match.params.id` is a string
    }
  }
  return null;
}
```

Before that check, a match is a `RouteMatch`, the type for a helper that takes any of them.

It follows the routes on screen, so while a lazy page loads it still describes the page the user sees.

`useRoute` and `useMatch` read `search` when they are called, so they throw whatever the route's `search` function throws, even in a component that only uses `params` or checks for `null`. `params` and `search` keep their identity while their values stay the same, so an effect that depends on them runs again only when they change.

### Updating search values

`setSearch` from `useRoute` navigates to the page on screen with new search values. Give it the values to change, and the others stay as they are; the page's params and fragment stay too:

```tsx
function NoteFilter() {
  const { search, setSearch } = useRoute("/notes");
  return <input value={search.q} onChange={(event) => setSearch({ q: event.target.value }, { replace: true })} />;
}
```

Called from a layout, as here, it keeps the page below the layout: typing in the filter on `/notes/42` stays on `/notes/42`. `replace: true` keeps the filter from adding a history entry per keystroke, and the input keeps its focus, since the path does not change. When no `load` reads the values that changed, the page renders at once rather than in a transition, so the input keeps its caret and every character typed. A value set to `undefined` is removed, and one set to its default is left out of the URL. `setSearch` keeps its identity from one navigation to the next, so an effect may list it in its dependencies.

Give it a function to compute the next values from the current ones, such as a page counter on a list whose `search` function reads `page` as a number. The function receives the values of the route whose hook it came from, and values only the routes below it read stay as they are:

```tsx
const { setSearch } = useRoute("/notes");
<button onClick={() => setSearch((search) => ({ ...search, page: search.page + 1 }))}>Next</button>;
```

It resolves as [`navigate`](navigation.md#navigating-from-code) does.

When a `load` does read the value, such as a search box whose results the page loads, every keystroke would start a navigation and a request. `useSearchState(pattern, key, { debounce })` keeps the value as local state instead: the setter updates the input at once and writes the URL with a replace navigation once the user pauses. While no write is waiting, the value follows the URL, so Back shows the earlier query:

```tsx
function NoteSearch() {
  const [q, setQ] = useSearchState("/notes", "q", { debounce: 300 });
  return <input value={q} onChange={(event) => setQ(event.target.value)} />;
}
```

The setter takes the value as the route's `search` function returns it, such as a number for `page`, or a function of the current value. A second argument writes other search values of the route in the same navigation, typed as in `setSearch`, where `undefined` removes one, so a new query can return the list to its first page: `setQ(event.target.value, { page: undefined })`. With `debounce`, the values of the latest call are written with the value.

A write still waiting when Back or Forward moves to another entry is dropped, and the value follows that entry, so the text typed on one entry never lands on another. A write waiting through a navigation that moves to a new entry, such as a link to another tab, is written over the new URL once that navigation is done, so it never cancels the navigation, and is dropped when the new page no longer renders the component that set it.

## Links

`<Link>` renders an `<a>` whose `href` is built from a pattern, its params, and its search values, all checked against your routes:

```tsx
<Link to="/notes/:id" params={{ id: note.id }} search={{ mode: "edit" }} className="note-link">
  Edit
</Link>
```

`params` is required exactly when the pattern has a required param. `to` accepts the patterns a URL can match, so a layout whose children are all under their own path, such as `/settings` with only `/settings/profile` below it, is not a link target, and neither is a group. Search values may be strings, numbers, booleans, bigints, dates, or arrays of them (repeated keys); `undefined` and `null` are left out, and so is a value the route reads the same without, such as a default. Each one is typed as the route's `search` function returns it, so `search={{ mode: "edt" }}` is a type error when `mode` is `"edit" | "view"`. Any other `<a>` attribute passes through. `RouteTarget` is the union of the patterns `to` accepts, for a prop of your own that takes one.

`params` and `search` may also be functions of the current values. `search` receives the target route's values in the current URL, so a "next page" link keeps every other filter: `search={(search) => ({ ...search, page: search.page + 1 })}`. `params` receives the params of the levels the target shares with the page on screen, and none for a target that shares nothing: on `/notes/:id/files/*`, a link to `/notes/:id/files/*` with `params={(params) => ({ ...params, "*": "next.png" })}` keeps the note's `id`.

Those current values are typed as possibly missing, since the page on screen may not share the target's levels, so `params={(params) => params}` does not compile for a target with a required param. A link that stays in the current organization, on every page under `/orgs/:org`, reads the param from the route it renders under and passes it:

```tsx
function SettingsLink() {
  const { params } = useRoute("/orgs/:org");
  return (
    <Link to="/orgs/:org/settings" params={{ org: params.org }}>
      Settings
    </Link>
  );
}
```

### Current and active links

While the link points at the current pathname, ignoring a trailing slash, and the `search` values it names are the current ones, it carries `aria-current="page"`. Search values are compared as the route's `search` function reads them, so in a row of tab links only the open tab is current, including a default tab whose key the URL leaves out. A link without `search` is current on its page whatever the query; `matchSearch` overrides either default. The attribute is also a handy styling hook: `.note-link[aria-current="page"]`.

A menu usually highlights its section on every page inside it, not only on the section's own page. For that, a link also carries `data-active` while the current page is its page or any page below it, so a link to `/notes` is active on `/notes/42` too, and `nav a[data-active]` highlights the section. A link to the root (`/`) would be active everywhere, so it is active only on the root itself. Search values count the same way as for `aria-current`.

While a navigation to the link's page is running, such as while its guards check the session, the link carries `data-pending`, so the clicked link can show that something is happening.

A link renders again only when its own marks change, or its href when `params` or `search` is a function, so a list of a thousand note links stays still while the user types into a filter, and a page change renders only the links it marks or unmarks.

### Preloading

Resting the mouse on a link for 50 ms, touching it, or focusing it calls the `preload` and `load` functions of the routes it leads to, as [Loading ahead](routes.md#loading-ahead) describes; a mouse that only passes over it starts nothing. `preload="viewport"` preloads once the link scrolls into view instead, for a short list of links the user is likely to follow, and `preload={false}` never preloads, for links to pages whose loads are expensive. Your own `onPointerEnter`, `onPointerLeave`, and `onFocus` handlers still run.

### How a click is handled

A `<Link>` is a real link: the router handles a click on it the way it handles a click on any `<a>` in the page. A middle-click, a Ctrl- or Cmd-click, "open in new tab", and copying the address all work as users expect. `replace` (replace the current history entry instead of adding one), `state` (stored with the entry), and `background` (open as a [modal](#modals)) are the props that make `<Link>` handle a plain click itself. Modified clicks still go to the browser.

Building the `href` throws `router.invalid_target` while rendering when a param cannot be part of a URL: `.` and `..`, which browsers read as "this folder" and "the parent folder", and text with unpaired UTF-16 surrogates. When param values come from users, such as usernames, reject those values where you accept them, or the page showing the link fails up to the nearest error boundary.

### Your own link component

A design system's button that navigates should stay an `<a>`. `createLink(Button)` makes a link component from a component that renders one: the link takes `to`, `params`, `search`, and the other props of `<Link>`, typed the same way, besides the button's own props, and the button receives `href`, `onClick`, `ref`, and the state attributes to put on its anchor:

```tsx
const ButtonLink = createLink(Button);

function NoteActions({ note }: { note: Note }) {
  return (
    <ButtonLink to="/notes/:id" params={{ id: note.id }} variant="primary">
      Open
    </ButtonLink>
  );
}
```

Call `createLink` once, outside any component, since React mounts a component again when its identity changes. The component can render more than the anchor's content, such as an icon before its children, which is how to give every link of a menu the same markup.

For a single anchor, `useLinkProps(to, options)` takes what `<Link>` takes and returns the props to spread on it:

```tsx
function AllNotesButton() {
  return (
    <a className="button" {...useLinkProps("/notes", { preload: "viewport" })}>
      All notes
    </a>
  );
}
```

Pass your own `onClick` and `ref` in the options rather than on the anchor: they are merged, and your `onClick` runs first, so calling `event.preventDefault()` in it stops the router. A link `createLink` made merges the `onClick` and `ref` it is given the same way. `LinkOptions<"/notes/:id">` types a pattern's options without `onClick` and `ref`, such as for a component that takes them and passes them on.

### Links kept as data

A sidebar often keeps its links in an array. Type it with `LinkProps` and the patterns it holds, and each entry is checked against the route its `to` names, as a `<Link>` is:

```tsx
const sidebar: readonly LinkProps<"/notes" | "/notes/:id" | "/settings">[] = [
  { to: "/notes", children: "All notes" },
  { to: "/notes/:id", params: { id: "groceries" }, children: "Groceries" },
  { to: "/settings", children: "Settings" },
];

function Sidebar() {
  return (
    <nav>
      {sidebar.map((link) => (
        <Link key={link.to} {...link} />
      ))}
    </nav>
  );
}
```

The same entries go to a link `createLink` made, as in `<ButtonLink key={link.to} {...link} variant="ghost" />`.

`LinkProps` without a pattern covers every route, which saves naming them, but spreading entries typed that way into a link makes TypeScript compare them route by route, and that cost grows faster than the number of routes: with TypeScript 6.0, one such list made type-checking about 2 seconds longer in an app of 220 routes and about 7 at 550, and TypeScript crashed at 1,100. Name the patterns in an app past a hundred or so routes, and add props to links with `createLink` rather than with a component that takes `LinkProps` and passes them on to `<Link>`, which costs the same.

## Navigating from code

`useNavigate()` returns the router's `navigate`, typed the same way as `<Link>`:

```tsx
function NewNoteButton() {
  const navigate = useNavigate();
  return (
    <button
      onClick={async () => {
        const note = await createNote();
        await navigate("/notes/:id", { params: { id: note.id }, search: { mode: "edit" } });
      }}
    >
      New note
    </button>
  );
}
```

[Navigation and blocking](navigation.md#navigating-from-code) covers what `navigate` resolves to, and navigating to a stored URL.

`useRouter()` returns the router itself, the one given to `RouterProvider`, typed as the registered router. Reach for it to call what `useNavigate` does not cover, such as `invalidate()` once a save changed data several pages show, and in components that tests render, where the router a test provides is not the one the app's module created:

```tsx
function RenameNote({ note }: { note: Note }) {
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        await renameNote(note.id, prompt("New title") ?? note.title);
        await router.invalidate("/notes");
      }}
    >
      Rename
    </button>
  );
}
```

For a change made by a form, a route [`action`](forms.md) does the reloading for you.

## Showing progress

The router renders each navigation in a [transition](https://react.dev/reference/react/startTransition). While the next page's code loads, or a promise it reads with `use()` waits, the page on screen stays, and the browser shows its own loading indicator, as it does for a page loaded from the server. A navigation that keeps the same path, routes, and data, such as a filter bound to the URL, renders at once instead, because in a transition a controlled input bound to the URL would lose its caret and the characters typed while it rendered. No `load` runs for it, but a component that reads a value derived from the new search values with `use()`, such as search results fetched for `?q=`, still suspends. Outside a transition, React cannot keep a page that suspended on screen, so the route's part of the page is empty until the nearest `pendingComponent`'s delay passes, then shows it for at least its minimum, both counted anew for each suspension; the search box goes blank with the rest. Pass such a value through [`useDeferredValue`](https://react.dev/reference/react/useDeferredValue) to keep the previous results on screen while the new ones load, with `fetchResults` returning the same promise for the same query, as a data library's cache does:

```tsx
function Results() {
  const { q } = useRoute("/search").search;
  const deferred = useDeferredValue(q);
  return <List items={use(fetchResults(deferred))} stale={deferred !== q} />;
}
```

Give a route a `pendingComponent` to show a placeholder if the wait takes long enough for someone to notice.

```tsx
route("/:id", {
  component: Note,
  pendingComponent: NoteSkeleton,
  load: ({ params, signal }) => fetchNote(params.id, { signal }),
});
```

Coming from the list, a note that loads in 80 ms replaces the list directly. Two settings keep the skeleton from flashing on screen.

- `pendingMs` defaults to **300 ms**. The list stays on screen for that long while the note suspends. Set it to `0` to show the skeleton at once.
- `pendingMinMs` defaults to **400 ms**. Once the skeleton appears, it stays for at least that long, even if the note is ready a moment later. Set it to `0` to show the note as soon as it is ready.

Set either time on `RouterProvider` for the whole app. A route can override either setting alongside its own `pendingComponent`, inheriting the other. Set both to `0` for an immediate placeholder with no minimum.

```tsx
<RouterProvider router={router} pendingComponent={Spinner} pendingMs={300} pendingMinMs={400} />
```

On the first page, the waiting slot stays empty until the delay passes. The provider's own `pendingComponent` covers first-page guards and a suspending route tree with no closer placeholder. [Server rendering](server.md) streams the placeholder and content as they become available. Hydration keeps the server's HTML in place without starting these timers.

Going from one note to another keeps the same route on screen, so the current note stays until the next one is ready. To show a skeleton there too, read the data in a child component wrapped in your own `<Suspense key={params.id}>`.

A slot rendered by a [named outlet](#named-outlets) is covered by its route's `errorComponent`, not by its `pendingComponent`, so a sidebar slot that suspends waits inside the layout's boundary.

For progress of your own, such as a bar at the top of the page, `usePendingLocation()` returns where a navigation is going while its guards run and its page renders, and `null` otherwise. Links carry [`data-pending`](#current-and-active-links) for the same moment:

```tsx
function Progress() {
  const pending = usePendingLocation();
  return <div className="progress" data-active={pending !== null} />;
}
```

Most navigations render at once, so delay the indicator, or it flashes on every click. A `transition-delay` does that, as long as the indicator fades rather than toggling `hidden` or `display`, which skip transitions:

```css
.progress {
  opacity: 0;
}
.progress[data-active="true"] {
  opacity: 1;
  transition: opacity 150ms 200ms;
}
```

## Lazy routes

To load a page's code only when someone opens it, give the route `lazyRoute`, which also starts the import as soon as the user rests the mouse on a `<Link>` to it, touches it, or focuses it:

```tsx
import { lazyRoute } from "hadar/react";

route("/settings/:section?", { ...lazyRoute(() => import("./settings")) });
```

When the import fails after a deploy, it reloads the page to load the new build, as [Loading ahead](routes.md#loading-ahead) describes. When it fails otherwise, such as while the browser is offline, the error reaches the route's [`errorComponent`](#when-a-page-fails), and its `retry()`, or a later visit to the page, imports the module again.

A `React.lazy` component also works as a route's `component`, such as `component: lazy(() => import("./settings"))`, but its code starts loading only when the page renders, and once its import has failed it stays failed: `retry()` and later visits show the same error until the page is loaded again. It holds a grudge.

## Scroll, focus, and announcements

A navigation finishes only once the new page has rendered. Only then does the browser restore the scroll position and focus:

- A new page scrolls to the top, or to the element its `#fragment` names. Back and forward restore the position the user left.
- Focus moves to the start of the document, or to an element with `autofocus`, so keyboard users start from the top of the new page.
- When Back closes a [modal](#modals), focus returns to the element that had focus when it opened, if that element can still take focus.
- A navigation that stays on the same path, such as a filter writing `?q=` as the user types, keeps the scroll position and focus, so the input being typed in stays focused.

The browser does this for the document only. An element that scrolls on its own, such as a note list in an `overflow: auto` sidebar, gets the same treatment from `useScrollRestoration(id)`, whose ref you put on the element:

```tsx
function NoteList() {
  return <nav ref={useScrollRestoration("note-list")}>{/* ... */}</nav>;
}
```

The element's position is saved per history entry, so Back and Forward put it back, even after the tab reloaded. A new page scrolls it to the top; a change of the query alone keeps its position. The `id` names the element among those saved, so give it the same `id` on every page that renders it, and a different one to each element: a second element with the same `id` makes the hook warn. Positions live in `sessionStorage` under the key `hadar:scroll`, the newest 200 of them.

Screen readers hear about a new page too. `RouterProvider` announces each page change in a polite live region: the document's title when it differs from the previous page's, or else the first `<h1>`, or else the pathname, so an app whose title only names the site announces each page's heading. While a [modal](#modals) is open, it reads the last `<h1>` instead, which is the modal's own when the modal has one and renders after the page behind it. Set the title in each page, for example with React 19's `<title>` element, so the announcement and the browser history both name the page. The first page is not announced, since the screen reader reads the page that loaded, and neither is a change of search values or the fragment. Pass `announce={(state) => text}` to choose the words, or `announce={false}` when the app announces pages itself.

## Named outlets

Some layouts have more than one place that depends on the page, such as a toolbar or a sidebar next to the main column. A route lists what it puts in those places as `outlets`, and the layout renders them with `<Outlet name>`:

```tsx
function NotesLayout() {
  return (
    <div className="columns">
      <aside>
        <Outlet name="tools" />
      </aside>
      <main>
        <Outlet />
      </main>
    </div>
  );
}

route("/:id", { component: Note, outlets: { tools: NoteTools } });
```

`<Outlet name="tools" />` renders the `tools` component of the deepest route that has one, from the page up to the layout itself, or nothing when none does. Hooks inside it read the route that provided it, so `NoteTools` can call `useRoute("/notes/:id")`.

## Modals

A modal route opens over the page the user was on, with a URL of its own: a note's preview over the list, which a reload keeps open and a shared link opens as a page. A link opens it with `background`, which keeps the page on screen behind the new one:

```tsx
<Link to="/notes/:id/preview" params={{ id: note.id }} background>
  Preview
</Link>
```

`useRouterState().background` is then the page behind, with its location and matches. Give `RouterProvider` children that render both: the page behind from `background`, and the current route chain over it:

```tsx
function App() {
  const { background } = useRouterState();
  return (
    <>
      <Routes view={background ?? undefined} />
      {background && <Routes skipShared />}
    </>
  );
}

createRoot(root).render(
  <RouterProvider router={router}>
    <App />
  </RouterProvider>,
);
```

Without a background, the first `<Routes>` renders the current page, and the second renders nothing. With one, `skipShared` renders only the levels of the modal's chain that the page behind does not already render: from the first level whose route, or whose pattern's params, differ. So the modal route can stay inside the layout it shares with the list, and that layout renders once, behind:

```ts
const routes = [route("/", { component: Layout }, (route) => [route("/notes", { component: NoteList, load: loadNotes }), route("/notes/:id/preview", { component: NotePreview })])];
```

Without `skipShared`, each `<Routes>` renders its whole chain from the root route down, so the layout would render a second time around the preview. A link that opens the preview directly, with no page behind, renders the whole chain either way, so the preview shows inside its layout as a page.

`useRoute`, `useMatch`, `useSearchState`, and `<Outlet>` read the chain of the `<Routes>` they render in, so the page behind keeps its params and data, and the preview still reads the levels it skipped, such as `useRoute("/").data` of the layout. `useRouterState()` and `usePendingLocation()` read the router's own state wherever they render, so inside the page behind too they return the modal's location and matches, the page behind as `background`, and where a navigation under way is going. The preview can check `useRouterState().background` to draw itself as a dialog over a page, or as a page of its own when opened directly. A link inside the modal with `background` keeps the same page behind. The pattern is the `background` option rather than history state the app builds, because a location holds a `URL`, which history entries cannot store.

Close the preview with Back, for example by calling `history.back()`. When Back reaches the background entry, the router returns focus to the element that had it when the preview opened, usually the Preview link. That lets a keyboard user tab to the next note. If the link was removed, can no longer take focus, or the document reloaded, the [usual focus behavior](#scroll-focus-and-announcements) applies.

## When a page fails

Give a route an `errorComponent` to show in its place when it, or a route below it without its own, throws while rendering, such as when its [`load`](routes.md#loading-data) failed, or when its [`guard`](routes.md#guards-and-redirects) threw something other than a redirect or `notFound()`. The layouts above it stay on screen:

```tsx
import { isNotFound } from "hadar";
import type { RouteErrorProps } from "hadar/react";

function NoteFailed({ error, retry }: RouteErrorProps) {
  if (isNotFound(error)) {
    return <p>This note doesn't exist, or it was deleted.</p>;
  }
  return (
    <p role="alert">
      This note didn't load. <button onClick={retry}>Try again</button>
    </p>
  );
}

route("/:id", { component: Note, errorComponent: NoteFailed, load: ({ params, signal }) => fetchNote(params.id, { signal }) });
```

The error component shows until the next navigation, so following a link away from a failed page shows the new page. `retry()` loads the page again, running its `load` hooks, and renders it in place of the error. `error` is whatever was thrown, so don't show it to the user as is; `isNotFound(error)` tells a [`notFound()`](routes.md#pages-that-do-not-exist) apart. To catch what no route catches, give `RouterProvider` an `errorComponent` too, such as `<RouterProvider router={router} errorComponent={AppFailed} />`; it takes the same props and shows in place of every route. Without any `errorComponent`, an error reaches the nearest error boundary of your own, which stays on its error after a navigation unless you reset it.

The router's own errors are [`RouterError`](reference/index.md#routererror)s with a stable `code`. If your app words its errors with [`@codenhub/error`](https://codenhub.dev/packages/error/), register [`routerErrors`](reference/index.md#routererrors) once at startup, and the one a visitor can cause, a link whose search values a schema rejects, reads as a sentence instead of a code:

```tsx
import { createAppError, getErrorRegistry } from "@codenhub/error";
import { routerErrors } from "hadar";

getErrorRegistry().codes.addList(Object.entries(routerErrors));

function AppFailed({ error, retry }: RouteErrorProps) {
  return (
    <p role="alert">
      {createAppError(error).message} <button onClick={retry}>Try again</button>
    </p>
  );
}
```

The other codes it lists, such as `router.redirect_loop`, are bugs in the app, so they read as "Something went wrong on our side"; codes that only show up while you develop, such as `router.invalid_route` from `createRouter`, are left out, so you see them as they are.

## Animated page changes

Because each navigation renders in a transition, React's `<ViewTransition>` animates it. Wrap the outlet, and the old page cross-fades into the new one:

```tsx
import { ViewTransition } from "react";

function Layout() {
  return (
    <main>
      <ViewTransition>
        <Outlet />
      </ViewTransition>
    </main>
  );
}
```

`<ViewTransition>` needs React 19.3 or later, and a browser with view transitions; a browser without them changes the page at once. A navigation that [renders at once](#showing-progress), such as a filter typed into an input, is not a transition, so it does not animate. Its props and CSS customize the animation, as React's documentation describes.

Each navigation's transition is named after how it moved through the history: `navigation-push` for a new page, `navigation-replace`, `navigation-back`, and `navigation-forward`. Map them to your own classes to slide pages the way the user went:

```tsx
<ViewTransition default={{ "navigation-back": "slide-back", "navigation-forward": "slide-forward", default: "auto" }}>
  <Outlet />
</ViewTransition>
```

```css
::view-transition-old(.slide-back) {
  animation: 200ms ease-out both slide-out-right;
}
::view-transition-new(.slide-back) {
  animation: 200ms ease-out both slide-in-left;
}
/* ...and the mirror image for .slide-forward, with your own @keyframes. */

@media (prefers-reduced-motion: reduce) {
  ::view-transition-old(*),
  ::view-transition-new(*) {
    animation-duration: 0s;
  }
}
```

The browser runs view transitions even when the user asked for reduced motion, so turn the animations off there, as the last rule does; the page still changes.

React renders navigations that overlap together, with the names of all of them, and a `<ViewTransition>` picks the first name it maps. So when the user clicks a link to a lazy page and presses Back before it loads, the page animates as `navigation-push`, not `navigation-back`. It is the price of not making anyone wait.

## Testing components

jsdom has no Navigation API, being a browser mostly in spirit, so `hadar/testing` provides one that lives in memory and runs each navigation inside React's `act`. Pass it to `createRouter`, and await a navigation's `finished` to await what it renders:

```tsx
import { createTestNavigation } from "hadar/testing";

// In the test setup: globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const navigation = createTestNavigation("/notes/42");
const router = createRouter({ routes, navigation });
render(<RouterProvider router={router} />);

await navigation.navigate("/notes/7").finished;
expect(screen.getByRole("heading")).toHaveTextContent("Groceries");
```

The call needs no `act` around it, since the navigation opens its own; started inside one the test opened, such as the `act` that Testing Library's `fireEvent.click(link)` clicks in, it runs in that one instead, so React renders it when that `act` ends. It starts at the given path on `http://localhost`, and its `navigate()`, `back()`, `forward()`, `reload()`, and `submit()` behave as the browser's do for the router, down to rejecting entry state that `structuredClone` cannot copy. While a router is started on it, it also follows a plain left click on a same-origin link in the document, as a browser does, so a test can click a `<Link>` and await what the page shows next. A click a handler prevented, a click with a modifier key, a `download` link, and a link with another `target` are left alone, as the browser would leave them to someone else. Work that settles after the navigation finished, such as a `load` the page did not wait for, renders outside `act`, and React warns about it; await what the page shows instead.

One difference from a browser: a [blocker](navigation.md#back-and-forward) can hold every back and forward navigation here, while a browser lets a page cancel one only after a user interaction, once per interaction. So code that calls `back()` after an async save, with no click in between, is held in a test and goes through in a browser; test that path in a real browser.

This entry imports React. Tests without React use `createMemoryNavigation` from `hadar`, as [Navigation and blocking](navigation.md#without-react) shows.

A component that calls `useRouter()` or `useNavigate()` gets the router the test gave `RouterProvider`, so a test can count on its own router and its own `context`, such as an API client that answers from memory: `createRouter({ routes, navigation, context: { api: fakeApi } })`.

### Testing one component

A component doesn't need the whole app around it, with its real guards, loads, and lazy imports. Give the test a router of its own with one route: the component, under its full pattern, and a `load` that answers from memory:

```tsx
import { act } from "react";

test("shows the note's title", async () => {
  const router = createRouter({
    routes: [route("/notes/:id", { component: NoteCard, load: async () => ({ title: "Groceries" }) })],
    navigation: createTestNavigation("/notes/42"),
  });
  await act(async () => render(<RouterProvider router={router} />));
  expect(screen.getByRole("heading")).toHaveTextContent("Groceries");
});
```

`useRoute("/notes/:id")` in `NoteCard` reads the route the test declared, wherever the app nests it, since a pattern is always the full path. Render inside `await act(async () => ...)` whenever the first page reads a promise with `use()`: React never retries a page that suspended inside a synchronous `act`, such as the one Testing Library's `render` opens, so `findBy…` waits for a page that never shows.

Next, [Navigation and blocking](navigation.md) covers navigating from code, base paths, older browsers, and unsaved changes.

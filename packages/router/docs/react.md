---
title: React
description: Render routes, read params and search values, link between pages, and load routes lazily.
order: 2
---

# Use the router with React

`@codenhub/router/react` renders the routes you declared and gives components typed access to them. `Link`, `Outlet`, and the hooks `useRoute`, `useMatch`, `useRouter`, `useNavigate`, and `useBlocker` must be rendered inside `RouterProvider`; outside it, they throw a `RouterError` with the code `router.missing_provider`.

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

When no route matches the current URL, `RouterProvider` renders nothing. In practice that's rare, since the browser loads a URL no route matches from the server instead (see [Routes](routes.md#when-nothing-matches)). Unmounting `RouterProvider` stops the router: link clicks go back to being ordinary page loads.

## Reading the route

`useRoute(pattern)` reads one route of the active chain: the component's own route or any of its parents. Pass the full pattern:

```tsx
function Note() {
  const { params, search } = useRoute("/notes/:id");
  // params.id: string, search.mode: "edit" | "view", search.q: string (from /notes)
  return <NoteView id={params.id} isEditing={search.mode === "edit"} />;
}
```

It also returns `data`, what the route's [`load`](routes.md#loading-data) returned, such as a promise to read with `use()`, and [`setSearch`](#updating-search-values). It says nothing about the rest of the URL: the path and fragment are on `useRouterState().location`, described below.

A layout and its `/` child share a pattern: with `/notes/:id` rendering `NoteLayout`, and `/` and `/edit` below it, the page at `/notes/42` is the `/` child, whose full pattern is `/notes/:id` too. `useRoute("/notes/:id").data` reads the level of that pattern that has a `load` hook, so a layout's data reads the same from the layout, its index page, and anything they render, and its type is the layout's `load` result, not `undefined`.

### Updating search values

`setSearch` from the same hook navigates to the page on screen with new search values. Give it the values to change, and the others stay as they are; the page's params and fragment stay too:

```tsx
function NoteFilter() {
  const { search, setSearch } = useRoute("/notes");
  return <input value={search.q} onChange={(event) => setSearch({ q: event.target.value }, { replace: true })} />;
}
```

Called from a layout, as here, it keeps the page below the layout: typing in the filter on `/notes/42` stays on `/notes/42`. `replace: true` keeps the filter from adding a history entry per keystroke, and the input keeps its focus, since the path does not change. When no `load` reads the values that changed, the page renders at once rather than in a [transition](#lazy-routes-scroll-and-focus), so the input keeps its caret and every character typed. A value set to `undefined` is removed, and one set to its default is left out of the URL.

`setSearch` keeps its identity from one navigation to the next, since it reads the route on screen when it is called, so an effect may list it in its dependencies without running again on every change it makes.

Give it a function to compute the next values from the current ones, such as a page counter on a list whose `search` function reads `page` as a number. The function receives the values of the route whose hook it came from, and values only the routes below it read stay as they are:

```tsx
const { setSearch } = useRoute("/notes");
<button onClick={() => setSearch((search) => ({ ...search, page: search.page + 1 }))}>Next</button>;
```

It resolves as [`navigate`](#navigating-from-code) does. A `<Link>` and `navigate` take the same function as `search`, which receives the target route's values in the current URL, so a "next page" link keeps every other filter: `<Link to="/notes" search={(search) => ({ ...search, page: search.page + 1 })}>`.

`useRoute` throws `router.inactive_route` when its route is not active. That means the hook sits in a component the route does not render, which is a bug better found early. When the component legitimately renders on other routes, such as a sidebar that highlights the open note, use `useMatch`, which returns `null` instead:

```tsx
function NoteList() {
  const open = useMatch("/notes/:id");
  return notes.map((note) => <NoteLink key={note.id} note={note} isOpen={open?.params.id === note.id} />);
}
```

A component that renders on many routes and cannot name one, such as breadcrumbs or a page title, reads the whole state with `useRouterState()`: `location`, with the history entry's [`state`](navigation.md#navigating-from-code) as `location.state`, and `matches`, the active route chain from the root route to the leaf. Fields an app adds to its routes are on each match's `route.options`:

```tsx
import type { AnyRoute } from "@codenhub/router";

declare module "@codenhub/router" {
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

It follows the routes on screen, so while a lazy page loads it still describes the page the user sees.

Both hooks read `search` when they are called, so they throw whatever the route's `search` function throws, even in a component that only uses `params` or checks for `null`.

## Links

`<Link>` renders an `<a>` whose `href` is built from a pattern, its params, and its search values, all checked against your routes:

```tsx
<Link to="/notes/:id" params={{ id: note.id }} search={{ mode: "edit" }} className="note-link">
  Edit
</Link>
```

`params` is required exactly when the pattern has a required param. `to` accepts the patterns a URL can match, so a layout whose children are all under their own path, such as `/settings` with only `/settings/profile` below it, is not a link target. Search values may be strings, numbers, booleans, bigints, dates, or arrays of them (repeated keys); `undefined` and `null` are left out, and so is a value the route reads the same without, such as a default. Each one is typed as the route's `search` function returns it, so `search={{ mode: "edt" }}` is a type error when `mode` is `"edit" | "view"`. Any other `<a>` attribute passes through. While the link points at the current pathname, ignoring a trailing slash, and the `search` values it names are the current ones, it carries `aria-current="page"`. Search values are compared as the route's `search` function reads them, so in a row of tab links only the open tab is current, including a default tab whose key the URL leaves out. A link without `search` is current on its page whatever the query. The attribute is also a handy styling hook: `.note-link[aria-current="page"]`.

A menu usually highlights its section on every page inside it, not only on the section's own page. For that, a link also carries `data-active` while the current page is its page or any page below it, so a link to `/notes` is active on `/notes/42` too, and `nav a[data-active]` highlights the section. A link to the root (`/`) would be active everywhere, so it is active only on the root itself. Search values count the same way as for `aria-current`.

Resting the mouse on a link for 50 ms, touching it, or focusing it calls the `preload` and `load` functions of the routes it leads to, as [Loading ahead](routes.md#loading-ahead) describes; a mouse that only passes over it starts nothing. Your own `onPointerEnter`, `onPointerLeave`, and `onFocus` handlers still run.

Building the `href` throws `router.invalid_target` while rendering when a param cannot be part of a URL: `.` and `..`, which browsers read as "this folder" and "the parent folder", and text with unpaired UTF-16 surrogates. When param values come from users, such as usernames, reject those values where you accept them, or the page showing the link fails up to the nearest error boundary.

A `<Link>` is a real link: the router handles a click on it the way it handles a click on any `<a>` in the page, through the Navigation API. A middle-click, a Ctrl- or Cmd-click, "open in new tab", and copying the address all work as users expect. `replace` (replace the current history entry instead of adding one) and `state` (stored with the entry) are the two props that make `<Link>` handle a plain click itself. Modified clicks still go to the browser.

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
        await router.invalidate();
      }}
    >
      Rename
    </button>
  );
}
```

## Lazy routes, scroll, and focus

A route's component can be a `React.lazy` component, so a page's code loads only when someone opens it:

```tsx
const Settings = lazy(() => import("./settings"));

route("/settings/:section?", { component: Settings });
```

To start loading the code before the click, use `lazyRoute` instead, and `<Link>` starts the import as soon as the user rests the mouse on the link, touches it, or focuses it. It also reloads the page once when the import fails after a deploy, as [Loading ahead](routes.md#loading-ahead) describes:

```tsx
import { lazyRoute } from "@codenhub/router/react";

route("/settings/:section?", { ...lazyRoute(() => import("./settings")) });
```

A lazy module whose component calls a typed hook, such as `useRoute`, needs the component's return type written, such as `function Settings(): ReactNode`: the router's types reach that module through the `import()`, so without it TypeScript reports that the routes and the router reference themselves (TS7022).

The router renders each navigation in a transition. While the settings page loads, or a promise its component reads with `use()` waits, the current page stays on screen instead of flashing a fallback, and the browser shows its own loading indicator, as it does for a page loaded from the server. The first page load is not a transition, so put a `<Suspense>` boundary around `RouterProvider`, or inside a layout around its `<Outlet />`, to show something while the first page loads. Neither is a navigation that stays on the same path and shows the same routes with the same data, such as a filter bound to the URL: nothing in it can suspend, and in a transition a controlled input bound to the URL would lose its caret and the characters typed while it rendered, so it renders at once.

To show progress in the page as well, `usePendingLocation()` returns where a navigation is going while its page renders, and `null` otherwise:

```tsx
import { usePendingLocation } from "@codenhub/router/react";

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

A navigation finishes only once the new page has rendered. Only then does the browser restore the scroll position and focus:

- A new page scrolls to the top, or to the element its `#fragment` names. Back and forward restore the position the user left.
- Focus moves to the start of the document, or to an element with `autofocus`, so keyboard and screen reader users start reading the new page from the top.
- A navigation that stays on the same path, such as a filter writing `?q=` as the user types, keeps the scroll position and focus, so the input being typed in stays focused.

The browser restores the scroll position of the document only. An element that scrolls on its own, such as a note list in an `overflow: auto` sidebar, does not get its position back on Back and Forward. Where that matters, save the element's `scrollTop` yourself, such as in `sessionStorage` keyed by the page, and set it again once the page renders.

`params` and `search` keep their identity while their values stay the same, so an effect that depends on them, such as one that fetches the filtered list, runs again only when they change.

The router does not announce the new page or change `document.title`. Set the title in each page, for example with React 19's `<title>` element, so screen readers and the browser history name the page.

## When a page fails

Give a route an `errorComponent` to show in its place when it, or a route below it without its own, throws while rendering, such as when its [`load`](routes.md#loading-data) failed. The layouts above it stay on screen:

```tsx
import type { RouteErrorProps } from "@codenhub/router/react";

function NoteFailed({ error, retry }: RouteErrorProps) {
  return (
    <p role="alert">
      This note didn't load. <button onClick={retry}>Try again</button>
    </p>
  );
}

route("/:id", { component: Note, errorComponent: NoteFailed, load: ({ params, signal }) => fetchNote(params.id, { signal }) });
```

The error component shows until the next navigation, so following a link away from a failed page shows the new page. `retry()` loads the page again, running its `load` hooks, and renders it in place of the error. `error` is whatever was thrown, so don't show it to the user as is. To catch what no route catches, give `RouterProvider` an `errorComponent` too, such as `<RouterProvider router={router} errorComponent={AppFailed} />`; it takes the same props and shows in place of every route. Without any `errorComponent`, an error reaches the nearest error boundary of your own, which stays on its error after a navigation unless you reset it.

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

`<ViewTransition>` needs React 19.3 or later, and a browser with view transitions; a browser without them changes the page at once. A navigation that [renders at once](#lazy-routes-scroll-and-focus), such as a filter typed into an input, is not a transition, so it does not animate. Its props and CSS customize the animation, as React's documentation describes.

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
```

React renders navigations that overlap together, with the names of all of them, and a `<ViewTransition>` picks the first name it maps. So when the user clicks a link to a lazy page and presses Back before it loads, the page animates as `navigation-push`, not `navigation-back`. It is the price of not making anyone wait.

## Testing components

jsdom has no Navigation API, being a browser mostly in spirit, so `@codenhub/router/testing` provides one that lives in memory. Pass it to `createRouter`:

```tsx
import { createMemoryNavigation } from "@codenhub/router/testing";

const navigation = createMemoryNavigation("/notes/42");
const router = createRouter({ routes, navigation });
render(<RouterProvider router={router} />);

// The navigation finishes once React renders the new page, which `act` does only after its callback
// returns, so start it inside `act` and await it afterwards. Returning it from `act` never settles.
let done: Promise<boolean> = Promise.resolve(false);
await act(async () => {
  done = router.navigate("/notes/:id", { params: { id: "7" } });
});
expect(await done).toBe(true);
```

It starts at the given path on `http://localhost`, and its `navigate()`, `back()`, `forward()`, and `reload()` behave as the browser's do for the router. While a router is started on it, it also follows a plain left click on a same-origin link in the document, as a browser does, so a test can click a `<Link>` and await what the page shows next. A click a handler prevented, a click with a modifier key, a `download` link, and a link with another `target` are left alone, as the browser would leave them to someone else.

A component that calls `useRouter()` or `useNavigate()` gets the router the test gave `RouterProvider`, so a test can count on its own router and its own `context`, such as an API client that answers from memory: `createRouter({ routes, navigation, context: { api: fakeApi } })`.

---
title: Navigation and blocking
description: Navigate from code, run an app under a base path, hold navigations while changes are unsaved, and use the router without React.
order: 3
---

# Navigation and blocking

## Navigating from code

`router.navigate(pattern, options)`, which [`useNavigate()`](react.md#navigating-from-code) returns in React, takes the same pattern, `params`, `search`, and `hash` as `<Link>`, plus `replace` and `state`. `search` may be a function of the target route's values in the current URL, as in `search: (search) => ({ ...search, page: 2 })`:

```ts
const isDone = await router.navigate("/notes/:id", { params: { id: "42" }, replace: true });
```

It resolves to `true` once the navigation finishes, after the new page has rendered, and to `false` when the navigation did not happen: a blocker held it, or a newer navigation replaced it. It rejects with a `RouterError` for a mistake in the call: `router.invalid_target` when the URL cannot be built, such as an empty required param or a search value that is an object. It also rejects with a `subscribe` listener's own error when that listener throws or rejects while the new page renders.

`state` is stored with the new history entry, and the page reads it back as `location.state`, from `router.getState()` or [`useRouterState()`](react.md#reading-the-route), such as a "note saved" message that should not live in the URL. It stays with its entry, so Back to that entry shows it again, and a navigation to the same URL with new state shows the new state. It is `undefined` without the Navigation API, and in a location that is not the current entry's, such as one `router.match()` built.

To send someone back to a URL the app stored, such as the page they were on before signing in, give `router.navigate` a `URL` instead of a pattern, with the same `replace` and `state` options. The router handles it like a link to that URL, and loads it from the server when no route matches. Resolve the stored value against the page first: a crafted link could point anywhere, and a prefix check is not enough, since browsers read `/\evil.example` as another host. A `URL` on another origin rejects with `router.invalid_target`, so check the origin first and fall back to a page of your own:

```ts
const stored = new URLSearchParams(location.search).get("returnTo") ?? "/";
const returnTo = new URL(router.basePath + stored, location.origin);
if (returnTo.origin === location.origin) {
  await router.navigate(returnTo, { replace: true });
} else {
  await router.navigate("/", { replace: true });
}
```

Without the Navigation API, it loads the URL as a link would, with `location.assign()`, or `location.replace()` for `replace: true`. Patterns stay the way to navigate inside the app, since a typo in a pattern is a type error and a typo in a URL is not.

A navigation to the URL already on screen replaces its history entry, as a link to it does, so Back does not land on the same page twice.

## Loading the page again

`router.reload()` loads the page on screen again, such as after the app saved what it shows: it runs the page's `guard` and `load` hooks again, without adding a history entry, and keeps scroll, focus, and the entry's state. It resolves like `navigate`, to `false` when a blocker held it. The browser's reload button still loads the whole document again.

```ts
await saveNote(note);
await router.reload();
```

`router.reload()` keeps the data the router holds for other pages, such as the ones Back and Forward return to. When a save changes what several pages show, such as a note's title in the list and on its page, call `router.invalidate()` instead: it forgets every `load` result the router kept, for the pages in the history and the links pointed at, then reloads the page on screen and resolves as `reload()` does. Back and Forward then load their pages again.

`router.href(pattern, options)` builds the same URL as a string, without navigating, and `router.match(path)` returns the route chain an app-local path such as `/notes/42?mode=edit` would render, or an empty array when nothing matches.

## Apps under a base path

When the app lives under a path such as `https://example.com/app/`, pass `basePath`:

```ts
const router = createRouter({ routes, basePath: "/app" });
```

A trailing slash is accepted, so `basePath: import.meta.env.BASE_URL` works with Vite's `base: "/app/"`.

Patterns stay relative to it: `/notes/:id` matches `/app/notes/42`, every href includes the prefix, and `useRouterState().location.pathname` leaves it out. URLs outside the base path are not routed, so links to the rest of the site are ordinary page loads. `href("/")` is `/app`.

The router only handles navigations inside a page that is already open. Opening `/app/notes/42` directly, or reloading it, asks the server, so configure the server to answer every path under the base path with the app's page. It is the step that works in development and 404s on the first deploy, so set it up early.

## Unsaved changes

`useBlocker(when)` holds navigations away from the page while `when` is `true`, and returns the held navigation so the app can ask the user:

```tsx
function NoteEditor() {
  const [isDirty, setIsDirty] = useState(false);
  const blocked = useBlocker(isDirty);
  return (
    <>
      <Editor onChange={() => setIsDirty(true)} />
      {blocked && <ConfirmDialog message="Discard your changes?" onConfirm={() => blocked.proceed()} onCancel={() => blocked.cancel()} />}
    </>
  );
}
```

`proceed()` runs the navigation again past every blocker; `cancel()` drops it. Either way, `blocked` goes back to `null`. Each `useBlocker` returns only the navigations its own `when` held, so two forms on one page each show their dialog only when they are the one with unsaved changes. Without React, `router.block(blocker)` registers a blocker, returns a function that removes it, and the held navigation is `router.getState().blocked`.

Instead of a boolean, `when` can be a function of the destination `URL`, deciding per navigation, such as letting the editor's own tabs through:

```ts
useBlocker((destination) => isDirty && !/^\/notes\/42(\/|$)/.test(destination?.pathname ?? ""));
```

A link to another site or outside the base path is held too, with its URL as the destination. The destination is `null` when the browser is leaving the page without telling the router where to: the tab closing, the reload button, or an address typed in. A form that posts is never held, since the router could not send it again with its body; submitting one is asked about the same way, with `null`. A page being left that way cannot show its own dialog, so while a blocker returns `true` for `null`, the browser shows its own "Leave site?" prompt. The router listens for that only while a blocker is registered, so pages without one stay eligible for the browser's back-forward cache.

### Back and forward

The router holds a back or forward navigation the same way, but only when the browser lets the page cancel it. Browsers allow that once per user interaction, so a page cannot trap someone who presses Back repeatedly, however much an editor full of unsaved changes might want to. When it is not allowed, the navigation happens and the blocker is not asked.

### Safari

Safari differs from Chrome, Edge, and Firefox in two ways, both checked with Safari 26 (WebKit 26.6):

- **A link that leaves the app shows the browser's prompt, not yours.** Safari asks the page about leaving before it tells the router about the navigation. For a link to another site or to a path outside the base path, the user sees the browser's "Leave site?" prompt. Answering it once is enough: the router does not ask again. Links inside the app show your dialog as in every browser.
- **History breaks after a held back or forward.** After a page cancels a back or forward navigation, Safari's next back navigation from code reloads the page instead, and the browser's Back button skips an entry. This is a Safari bug that happens on pages without the router too, and the router does not work around it.

## Without React

The core runs without React: `router.start()` begins handling navigations and returns a function that stops; `router.subscribe(listener)` calls the listener after every state change; and `router.getState()` returns the current location, the active route chain, and the held navigation:

```ts
const stop = router.start();
const unsubscribe = router.subscribe(async (state) => {
  await render(state.matches);
});
```

A route's own fields, such as a view to render, are added by augmenting `RouteOptions`, as `@codenhub/router/react` adds `component`; [Reading the route](react.md#reading-the-route) shows the declaration. Each match exposes them as `match.route.options`.

A listener's second argument says how a navigation moved through the history: `"push"`, `"replace"`, `"back"`, or `"forward"`, such as to animate the page in the direction the user went. It is `undefined` for a change no navigation made, such as the first state when the router starts.

When a listener returns a promise, as above, the navigation finishes only once it settles, so the browser restores scroll and moves focus after the new page is on screen. `start()` calls may nest, and handling stops when each returned function has been called. Without the Navigation API, the state follows the page's URL, every navigation loads a new page, and `navigate()` never settles, since the page it was called from unloads.

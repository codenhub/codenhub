---
title: Navigation and blocking
description: Navigate from code, reload data, run an app under a base path or in a webview, hold navigations while changes are unsaved, and use the router without React.
order: 3
---

# Navigation and blocking

This page covers what happens around a navigation: starting one from code, loading the page again, running under a base path or in a browser without the Navigation API, holding a navigation while changes are unsaved, and driving the router without React.

## Navigating from code

`router.navigate(pattern, options)`, which [`useNavigate()`](react.md#navigating-from-code) returns in React, takes the same pattern, `params`, `search`, and `hash` as `<Link>`, plus `replace`, `state`, and `background`, which `NavigateOptions<typeof router, "/notes/:id">` types, such as for a helper that passes them on. `params` and `search` may be functions of the current values, as in `search: (search) => ({ ...search, page: 2 })`:

```ts
const isDone = await router.navigate("/notes/:id", { params: { id: "42" }, replace: true });
```

It resolves to `true` once the navigation finishes, after the new page has rendered, and to `false` when the navigation did not happen: a blocker held it, or a newer navigation replaced it. It rejects with a `RouterError` for a mistake in the call: `router.invalid_target` when the URL cannot be built, such as an empty required param or a search value that is an object, and `router.no_navigation` where there is no history to navigate, such as on a server. It also rejects with a `subscribe` listener's own error when that listener throws or rejects while the new page renders. A navigation the router leaves to the browser, to a URL no route matches, does not settle while the browser loads the new document. When the server answers with a download or a `204 No Content`, the page stays as it was, `pending` stays `null`, and the promise resolves to `false` once the next navigation starts, in every browser and in the History API fallback.

`state` is stored with the new history entry, and the page reads it back as `location.state`, from `router.getState()` or [`useRouterState()`](react.md#reading-the-route), such as a "note saved" message that should not live in the URL. Its type is the `state` key of [`Register`](routes.md#giving-hooks-the-apps-services), which links, `navigate`, and `location.state` share and `RegisteredState` names, or `unknown` without that key. The router never checks the value, and an entry saved before a deploy may hold an older shape, so read it as you would stored data. It stays with its entry, so Back to that entry shows it again, and a navigation to the same URL with new state shows the new state. The browser copies it into the history entry, so it must be something [`structuredClone`](https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone) accepts. It is `undefined` in a location that is not a history entry's, such as one `router.match()` or a server built. `background` opens the page as a [modal](react.md#modals) over the current one.

To send someone back to a URL the app stored, such as the page they were on before signing in, give `router.navigate` a `URL` instead of a pattern, with the same `replace`, `state`, and `background` options. The router handles it like a link to that URL, and leaves it to the browser, which loads it from the server, when no route matches. Resolve the stored value against the page first: a crafted link could point anywhere, and a prefix check is not enough, since browsers read `/\evil.example` as another host. A `URL` on another origin rejects with `router.invalid_target`, so check the origin first and fall back to a page of your own:

```ts
const stored = new URLSearchParams(location.search).get("returnTo") ?? "/";
const returnTo = new URL(router.basePath + stored, location.origin);
if (returnTo.origin === location.origin) {
  await router.navigate(returnTo, { replace: true });
} else {
  await router.navigate("/", { replace: true });
}
```

To leave for another site on purpose, call `location.assign(url)`; a guard or an action uses [`redirect(url, { external: true })`](routes.md#guards-and-redirects).

Patterns stay the way to navigate inside the app, since a typo in a pattern is a type error and a typo in a URL is not. One shows up in your editor, the other in a support ticket.

A navigation to the URL already on screen replaces its history entry, as a link to it does, so Back does not land on the same page twice.

## Loading the page again

`router.reload()` loads the page on screen again, such as after the app saved what it shows: it runs the page's `guard` and `load` hooks again, without adding a history entry, and keeps scroll, focus, and the entry's state. It resolves like `navigate`, but blockers are not asked, since the page stays on screen. Called while a navigation is still entering, such as a form submission whose guard or action is running, it waits for that navigation, then loads the page again, so a guard or action that awaits `router.reload()` or `router.invalidate()` never finishes. The browser's reload button still loads the whole document again, and so does a `navigation.reload()` the app calls itself: call `router.reload()` instead.

```ts
await saveNote(note);
await router.reload();
```

`router.reload()` keeps the data the router holds for other pages, such as the ones Back and Forward return to. When a save changes what several pages show, such as a note's title in the list and on its page, call `router.invalidate()` instead: it forgets the `load` results the router kept, for the pages in the history and the links pointed at, then reloads the page on screen and resolves as `reload()` does. Give it a pattern, such as `router.invalidate("/notes")`, a group's `"(name)"`, or a function of each match, to forget only some of them, as [Routes](routes.md#when-data-loads-again) describes. A filtered call asks again only the guards of the levels it selects, so `router.invalidate("/notes")` leaves a session guard above the list alone; and when it selects nothing on screen, it only forgets the kept results and resolves `true` without loading the page again. Call `router.invalidate()` without a filter after the user signs in or out: the router does not watch `context`, and only the unfiltered call asks every guard again.

A form that saves through a route [`action`](forms.md) needs neither: the router reloads the page's data after the action runs. When the user leaves or submits again before the action finishes, the page on screen loads its data again once the action does. A reload after the user left does not wait for the action, so it may show the data from before the save until then.

## Building URLs and matching paths

`router.href(pattern, options)` builds the same URL `navigate` would go to, as a string, without navigating. `router.match(path)` returns the route chain an app-local path such as `/notes/42?mode=edit` would render, or an empty array when nothing matches or the browser would read the path as another site, such as `//other.test/notes` or `/\other.test/notes`; reading a match's `data` there runs its `load`. `router.preload(pattern, options)` does what pointing at a link does, and `router.preload(url)` does it for whatever route a `URL` matches, such as for a plain `<a>` the app renders itself.

## While a navigation runs

`router.getState().pending` is the navigation the router is handling and has not shown yet, from the moment it starts, before its guards run: its `location`, and `formData` for a form submission. It is `null` the rest of the time. Links carry [`data-pending`](react.md#current-and-active-links) meanwhile, in React and with [`enhanceLinks`](#without-react).

## Apps under a base path

When the app lives under a path such as `https://example.com/app/`, pass `basePath`:

```ts
const router = createRouter({ routes, basePath: "/app" });
```

A trailing slash is accepted, so `basePath: import.meta.env.BASE_URL` works with Vite's `base: "/app/"`.

Patterns stay relative to it: `/notes/:id` matches `/app/notes/42`, every href includes the prefix, and `useRouterState().location.pathname` leaves it out. URLs outside the base path are not routed, so links to the rest of the site are ordinary page loads. `href("/")` is `/app`.

The router only handles navigations inside a page that is already open. Opening `/app/notes/42` directly, or reloading it, asks the server, so configure the server to answer every path under the base path with the app's page, or [render it on the server](server.md). It is the step that works in development and 404s on the first deploy, so set it up early.

## Browsers and webviews without the Navigation API

Some places an app runs have no Navigation API: Safari before 26.2, and the webviews desktop frameworks such as Tauri and Electron embed on some systems. There, the first `router.start()` loads `hadar/history`, a fallback built on `history.pushState`, and navigations stay in the page as they do elsewhere. Nothing needs configuring, and browsers with the Navigation API never download it.

The fallback takes a moment to load. A link clicked in that moment, before it is ready, loads its page from the server, as it would without a router; `navigate()` waits for it.

The fallback does what the browser would: it intercepts link clicks and form submissions, restores the window's scroll position on Back and Forward and after a reload, moves focus to the new page, and holds navigations for blockers. Two things differ. The browser tells the fallback about a Back or Forward only after the URL has changed, so holding one moves the history back to where it was, and the address bar can flicker. And only a step to an entry the fallback recorded can be held: Back to a page from before the app's document loaded, such as the site the user came from, goes through. The fallback records the newest 100 entries, about as many as browsers keep, so a Back past them goes through the same way.

A link inside a web component's shadow root is intercepted too, as long as the root is open. The page cannot see into a closed shadow root, and a form's submission never leaves its shadow root, open or closed, so the fallback misses those: such a link or form loads its page from the server, as it would without a router. Browsers with the Navigation API report them all to the router.

The fallback remembers the entries it recorded in the tab's session storage, as JSON, so they survive a reload. A user who comes back by a new page load, such as by typing the URL or opening a bookmark, starts with fresh entries, while one who comes back by Back, Forward, or a reload finds them again. The tab keeps one such list per origin, so once another page on the same origin that uses the fallback has saved its own, including the app itself opened by a new page load, Back to the earlier entries finds them only when the browser restores that page from its back-forward cache instead of loading it again. After a reload, the current entry keeps its state as it was, but the state of the other entries, read through `navigation.entries()`, comes back as JSON holds it: a `Date` becomes a string and a `Map` an empty object. Going Back or Forward to one of them still gives its full state. A state JSON cannot hold, such as a `BigInt` or an object that refers to itself, stops the list from being saved, so after a reload the fallback knows only the current entry, and a Back to an earlier one cannot be held.

### Hash mode

An app served from `file://`, or from a host that answers only one path, cannot use paths in the URL: reloading `/notes/42` asks the server for a file that is not there. Hash mode keeps the app's path in the URL's fragment instead, as `index.html#/notes/42`, which never reaches the server:

```ts
import { createRouter } from "hadar";
import { createHistoryNavigation } from "hadar/history";

const router = createRouter({ routes, navigation: createHistoryNavigation({ hash: true }) });
```

Routes, links, and hooks stay the same: patterns still read `/notes/:id`, `location.pathname` is still `/notes/42`, and `href` and `<Link>` write `#/notes/42?mode=edit`. A fragment of the page itself goes after the route, as in `#/notes/42#attachments`. A `URL` given to `navigate()`, `preload()`, or `redirect()` can be either the app's URL, `https://example.test/notes/42`, or the document's, `https://example.test/index.html#/notes/42`, such as a link's `href` read from the page: a URL of the document whose fragment starts with `/` is read as the app URL in that fragment. On `file://`, which has no origin of its own, `location.url` uses `http://router.invalid` in its place. A document has one history, so it has one such navigation: a second `createHistoryNavigation()` with other options throws `router.no_navigation`.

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

The held navigation, a `BlockedNavigation`, has the destination as `url`; `proceed()` runs the navigation again past every blocker, and `cancel()` drops it. Either way, `blocked` goes back to `null`; a navigation that keeps the page on screen, such as `router.reload()` or a link to a `#section`, leaves it held. A blocker that throws holds the navigation, and its error is reported. Each `useBlocker` returns only the navigations its own `when` held, so two forms on one page each show their dialog only when they are the one with unsaved changes. Without React, `router.block(blocker)` registers a blocker, returns a function that removes it, and the held navigation is `router.getState().blocked`.

Instead of a boolean, `when` can be a function of the destination `URL`, a `Blocker` as `router.block` takes, deciding per navigation, such as letting the editor's own tabs through:

```ts
useBlocker((destination) => isDirty && !/^\/notes\/42(\/|$)/.test(destination?.pathname ?? ""));
```

A link to another site or outside the base path is held too, with its URL as the destination. A form the router handles, one posting to a route with an [`action`](forms.md), is held like a link, and `proceed()` sends it again with the data the user typed. The destination is `null` when the browser is leaving the page without telling the router where to: the tab closing, the reload button, an address typed in, or a form the router does not handle. A page being left that way cannot show its own dialog, so while a blocker returns `true` for `null`, the browser shows its own "Leave site?" prompt. The router listens for that only while a blocker is registered, so pages without one stay eligible for the browser's back-forward cache.

A navigation to the page on screen, with the same path and query, is never held, since the page stays mounted and nothing typed is lost: `router.reload()`, `router.invalidate()`, a form posting to the page's own action, such as the editor's Save, and a link to the URL already open. A change of fragment alone is never held either. When a guard redirects such a navigation to another page, such as the editor's Save to the login page once the session expired, blockers are asked about the redirect, since it leaves the page. So `useBlocker(isDirty)` lets the editor save and load its data again while `isDirty` is still `true`, and holds the navigation that follows if the app navigates before clearing it. Clear it before navigating away after a save, and keep in mind that React state changes only on the next render: `setIsDirty(false)` followed by `navigate()` in the same handler still sees `true` and holds the navigation, and the editor asks whether to discard the changes it just saved. Navigate in an effect once the new value has rendered, or wrap the update in React's `flushSync`:

```tsx
import { flushSync } from "react-dom";

flushSync(() => setIsDirty(false));
await router.navigate("/notes/:id", { params: { id } });
```

### Back and forward

The router holds a back or forward navigation the same way, but only when the browser lets the page cancel it. Browsers allow that once per user interaction, so a page cannot trap someone who presses Back repeatedly, however much an editor full of unsaved changes might want to. When it is not allowed, the navigation happens and the blocker is not asked.

### Safari

Safari differs from Chrome, Edge, and Firefox in two ways, both checked with Safari 26 (WebKit 26.6):

- **A link that leaves the app shows the browser's prompt, not yours.** Safari asks the page about leaving before it tells the router about the navigation. For a link to another site or to a path outside the base path, the user sees the browser's "Leave site?" prompt. Answering it once is enough: the router does not ask again. Links inside the app show your dialog as in every browser.
- **History breaks after a held back or forward.** After a page cancels a back or forward navigation, Safari's next back navigation from code reloads the page instead, and the browser's Back button skips an entry. This is a Safari bug that happens on pages without the router too, and the router does not work around it.

## Without React

The core runs without React: `router.start()` begins handling navigations and returns a function that stops; `router.subscribe(listener)` calls the listener after every state change; and `router.getState()` returns a `RouterState`: the current location, the active route chain, and the pending, held, and background navigations:

```ts
const unsubscribe = router.subscribe(async (state) => {
  await render(state.matches);
});
const stop = router.start();
```

Subscribe before starting: `start()` calls the listeners with the first page, so a listener added after it misses that page. When something read `router.getState()` before `start()`, the router already holds the first page and `start()` calls the listeners only if the URL changed since; render `router.getState()` once yourself in that case.

A route's own fields, such as a view to render, are added by augmenting `RouteOptions`, as `hadar/react` adds `component`; [Reading the route](react.md#reading-the-route) shows the declaration. Each match exposes them as `match.route.options`, along with its `params`, `search`, `data`, and `action`.

A listener's second argument says how a navigation moved through the history: `"push"`, `"replace"`, `"back"`, or `"forward"`, such as to animate the page in the direction the user went. It is `undefined` for a change no navigation made, such as the first state when the router starts, or a navigation starting.

When a listener returns a promise, as above, the navigation finishes only once it settles, so the browser restores scroll and moves focus after the new page is on screen. `start()` calls may nest, and handling stops when each returned function has been called.

Plain `<a href>` elements already navigate through the router once it is started. `enhanceLinks(router, root)` gives them what `<Link>` adds: `aria-current`, `data-active`, and `data-pending` as the state changes, and preloading on intent, or as `data-preload="viewport"` or `data-preload="false"` says. It returns a function that removes the behavior and the attributes it wrote:

```ts
const unenhance = enhanceLinks(router, document.querySelector("nav")!);
```

A link with a query is current only while the page's search values are the ones it names, compared as the route's `search` function reads them; one without a query is current on its page whatever the query. In a row of tab links where `/users/1` opens the default tab, the plain `/users/1` link would stay current on `/users/1?tab=posts` too, so give it `data-match-search="true"`: `<a href="/users/1" data-match-search="true">Profile</a>` is current only while the profile tab is open. `data-match-search="false"` ignores the query of an href that has one. Any other value keeps the default.

A link that only moves within the page, such as a skip link with `href="#main"`, or `href=""`, is not a link to a page: it gets none of these attributes and never preloads.

For a framework of your own, `getLinkState(router, href)` and `linkAttributes(state)` compute those attributes for one link, and `preloadOnIntent(element, preload)` and `preloadInViewport(element, preload)` attach the preloading.

### Testing and running outside a browser

`createMemoryNavigation(url)` from `hadar` is a navigation that lives in memory, for tests without React, scripts on Node, or a view embedded in another app:

```ts
import { createMemoryNavigation, createRouter } from "hadar";

const navigation = createMemoryNavigation("/notes/42");
const router = createRouter({ routes, navigation });
router.start();
await router.navigate("/notes/:id", { params: { id: "7" } });
```

Where there is a `document`, as in a browser or a test on jsdom, it follows link clicks and form submissions anywhere in it while the router runs, as the browser would, so a test can click a link. A view embedded in another page passes the element it renders into instead, as in `createMemoryNavigation("/", { followLinks: rootElement })`: otherwise a click on any relative link of the host page, such as `/pricing`, navigates the view instead of the page. Like the [fallback](#browsers-and-webviews-without-the-navigation-api), it misses links inside a closed shadow root and forms inside any shadow root, which the browser then follows itself, unless `followLinks` is an element inside that shadow root.

A navigation no route intercepts would load a document in a browser; the memory navigation records its URL in `navigation.documentLoads` instead. `navigation.submit(url, formData)` submits a form as a browser would. Entry state is copied with `structuredClone`, as a browser copies it: a `navigate()` or `reload()` with state it cannot clone, such as a function, rejects with a `DataCloneError` before any `navigate` event, and each `getState()` returns a fresh copy, so changing what it returned leaves the entry as it was. The `navigation` option of `createRouter` takes any `RouterNavigation`, the part of the Navigation API the router uses, which the browser's `navigation`, this one, and `createHistoryNavigation()` all provide. React tests use `createTestNavigation` from `hadar/testing`, as [React](react.md#testing-components) shows.

Next, [Forms](forms.md) handles form submissions with route actions.

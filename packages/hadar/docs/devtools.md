---
title: Devtools
description: A panel that shows the router's state, its guards and kept data, and a log of what it did and why.
order: 6
---

# See what the router is doing

"Why did this load run again?" and "why did Back show old data?" are hard to answer from the outside. `hadar/devtools` mounts a panel into the page that shows the router's state, what each guard read, which results it keeps and where, and a log of every navigation, guard, load, and action with the reason it ran.

## Mounting the panel

`mountDevtools(router)` adds the panel to the page and returns a function that removes it. Load it only in development, so production builds leave it out and nobody else meets the router's inner monologue:

```ts
if (import.meta.env.DEV) {
  const { mountDevtools } = await import("hadar/devtools");
  mountDevtools(router);
}
```

It needs no framework, so it works the same for React apps, plain JavaScript, and pages using [`enhanceLinks`](server.md#pages-rendered-as-html-strings). `target` mounts it inside another element than `document.body`, and `open: true` starts it opened. The panel lives in a shadow root, so the app's styles do not reach it, and the app's strings are only ever set as text. On a server, it does nothing and warns once.

## What it shows

- **State**: the current location, the navigation in progress, the one a blocker holds, the page behind a modal, and the route chain, with each level's `load` status.
- **Guards**: each guard of the page, with the params and search keys it read, or whether it read the whole URL, and how it last answered. A guard runs again only when one of those changed, so this is where to look when one runs too often, or not often enough.
- **Cache**: the `load` results the router keeps: on screen, behind a modal, with a history entry for Back and Forward, or from a link that preloaded them, each with its page and age.
- **Log**: the newest 300 events, filterable by kind: navigations and how they ended, guards and their outcome, loads and why each ran (`params`, `search`, `parent`, `stale`, `invalidate`, `action`, and so on), results reused or dropped, and actions.

## What the log leaves out

The log can end up in a screenshot or a bug report, so it keeps only what the app's code wrote: route patterns, param and search key names, reasons, and the path of each URL. It never keeps a query string or a fragment, which can hold a search term or a token in a reset link. A path keeps its params, such as a note's id in `/notes/42`. For an error, it keeps the error's name and its `RouterError` code, never its message, which can hold whatever the code that threw it knew.

The State section shows the live location, query included, since it is the page you are looking at. Crop it out of a screenshot as you would the address bar.

## Your own tools

The panel is built on `router.inspect(listener)`, which calls the listener with every event the log shows, starting with a `snapshot` of the state, the kept results, and the guards, and returns a function that stops it. Each event, an `InspectEvent`, is a plain object with its `type`, its `time` as `performance.now()` gives it, and the id of the `navigation` it belongs to:

```ts
const stop = router.inspect((event) => {
  if (event.type === "load-start") {
    console.debug(`load ${event.pattern} (${event.reason})`);
  }
});
```

Unlike the panel, events carry full URLs, and an `error` field holds what a hook threw, as thrown. Leave out what the log leaves out before sending events anywhere, such as to an error tracker. The router builds events only while a listener is attached, so an app without one pays nothing for them.

That's the router. The [Reference](reference/index.md) lists every export.

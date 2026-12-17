---
title: Overview
---

# Route apps with typed URLs

An app with more than one screen needs URLs that mean something: `/notes/groceries?mode=edit` should open the groceries note in edit mode, survive a reload, work with the back button, and open in a new tab. Doing that by hand means parsing paths, keeping links and route definitions in sync, loading each page's data, restoring scroll and focus after each navigation, and catching the "you have unsaved changes" moment before the user loses their work. Each step is simple; doing all of them on every screen, every time, is where the bugs live.

`hadar` does that work. You declare routes once, as a typed tree, and TypeScript then checks every link and every `navigate` call against it: a typo in a path or a missing `:id` is a compile error, not a 404 in production. The browser's Navigation API does the heavy lifting (it intercepts clicks on plain `<a>` elements and restores scroll and focus), so the router mostly gets to take the credit. Where a browser or webview lacks that API, the router loads a small History API fallback on its own. The same routes render on a server, in React or as plain HTML strings.

A React app that uses `createRouter`, `route`, `RouterProvider`, `Link`, `Outlet`, and a few hooks downloads about 22 kB gzipped of the router up front, about 17 kB of it the core. The History API fallback, about 5 kB more, is downloaded only by browsers without the Navigation API.

## Setup

### Installation

```sh
pnpm add hadar
```

### Quick start

The examples in these pages build one small app, a notes app with a list of notes, a page per note, and an editor that warns before throwing away changes. It starts with a layout and two pages:

```tsx
import { createRouter, route } from "hadar";
import { Link, Outlet, RouterProvider } from "hadar/react";
import { createRoot } from "react-dom/client";

function Layout() {
  return (
    <>
      <nav>
        <Link to="/">Home</Link> <Link to="/notes">Notes</Link>
      </nav>
      <Outlet />
    </>
  );
}

const Home = () => <h1>Welcome back</h1>;
const Notes = () => <h1>All notes</h1>;
const NotFound = () => <h1>Page not found</h1>;

const router = createRouter({
  routes: [route("/", { component: Layout }, (route) => [route("/", { component: Home }), route("/notes", { component: Notes }), route("/*", { component: NotFound, notFound: true })])],
});

declare module "hadar" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.querySelector("#root")!).render(<RouterProvider router={router} />);
```

`RouterProvider` starts the router, renders the layout, and renders the matching page where the layout puts `<Outlet />`. A route's children, the argument after its options, are a function that receives `route`, typed for that parent, so each child knows its parent's params and data. The `/*` route catches every path the others do not match when the page loads, and `notFound: true` tells a server rendering the page to answer 404. A link to such a path is still left to the server, which may serve it, as [Pages that do not exist](routes.md#pages-that-do-not-exist) explains. The `Register` declaration is what makes `<Link to="/nots">` a type error. Declare it once, next to the router.

## Requirements

- In a browser, nothing beyond a modern one. With the Navigation API (Chrome or Edge 105, Firefox 147, Safari 26.2, or later), the router uses it directly. Without it, such as in an older Safari or a desktop app's webview, the router loads its History API fallback the first time it starts, and navigations still stay in the page. Either way, the browser or webview needs Chrome or Edge 98, Firefox 104, Safari 15.4, or later, for JavaScript the router uses, such as `structuredClone` and `Array.prototype.findLast`.
- React 19 or later for `hadar/react`. The core, `hadar`, needs no framework.
- On a server, Node.js 24 or newer, or any other runtime with `URL`, `Request`, and `AbortController`, such as Deno, Bun, or a Worker. Every entry is safe to import there.
- For type-checking, TypeScript 6.0 or later, with the `DOM` lib, even in a project whose code runs only on a server. The types name browser APIs, such as `Navigation`, which TypeScript added in 6.0, so with `"lib": ["ES2024"]` they fail to compile, or, with `skipLibCheck`, read those types as `any`. A project that does not set `lib` has `DOM` already.

## Which setup fits your app

The router serves several kinds of app. Each starts from the same route tree; what changes is who renders the page and where.

- **A React app in the browser.** The quick start above. [React](react.md) covers rendering, hooks, and links, and [Navigation and blocking](navigation.md) covers navigating from code and unsaved changes.
- **A desktop app in a webview**, such as Tauri or Electron, or any browser without the Navigation API. Nothing to configure: the fallback loads on its own. When the app is served from `file://`, or from a host that answers only one path, pass `createHistoryNavigation({ hash: true })` from `hadar/history` to keep the route in the URL's fragment, as `#/notes/42`. [Navigation and blocking](navigation.md#browsers-and-webviews-without-the-navigation-api) has the details.
- **Pages a server renders as HTML strings**, without React. The server uses the router to match the request and build typed links (`router.load`, `router.match`, `router.href`), and the browser calls `enhanceLinks(router)` to mark the current link and preload on hover. [Server rendering](server.md#pages-rendered-as-html-strings) shows both halves.
- **A React app rendered on the server.** `router.load(url)` runs the guards and loads for the request, React streams the page, and the browser picks up the server's data without loading it again. [Server rendering](server.md) walks through it.
- **Plain JavaScript in the browser.** `router.start()`, `router.subscribe()`, and your own render function. [Navigation and blocking](navigation.md#without-react) shows the loop.

## Reading path

1. [Routes](routes.md): patterns with params, optional parts, and splats; nested layouts and groups; typed search values; guards, redirects, and not-found pages; and loading data.
2. [React](react.md): rendering routes, reading params, search values, and data with hooks, links, modals, pending states, scroll, and testing components.
3. [Navigation and blocking](navigation.md): navigating from code, reloading data, base paths, browsers and webviews without the Navigation API, unsaved changes, and the core without React.
4. [Forms](forms.md): route actions that handle form submissions, with or without JavaScript.
5. [Server rendering](server.md): rendering pages on a server, with React or as HTML strings, with the right status codes.
6. [Devtools](devtools.md): a panel that shows what the router is doing and why.
7. [Reference](reference/index.md): every export, generated from the source.

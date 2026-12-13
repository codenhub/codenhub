---
title: Overview
---

# Route browser apps with typed URLs

A browser app with more than one screen needs URLs that mean something: `/notes/groceries?mode=edit` should open the groceries note in edit mode, survive a reload, work with the back button, and open in a new tab. Doing that by hand means parsing paths, keeping links and route definitions in sync, restoring scroll and focus after each navigation, and catching the "you have unsaved changes" moment before the user loses their work. Each step is simple; doing all of them on every screen, every time, is where the bugs live.

`@codenhub/router` does that work. You declare routes once, as a typed tree, and TypeScript then checks every link and every `navigate` call against it: a typo in a path or a missing `:id` is a compile error, not a 404 in production. The browser's Navigation API does the heavy lifting (it intercepts clicks on plain `<a>` elements and restores scroll and focus), so the router stays small and mostly gets to take the credit. The core is about 5.4 kB gzipped, and the React bindings add about 1.8 kB.

## Setup

### Installation

```sh
pnpm add @codenhub/router
```

### Quick start

The examples in these pages build one small app, a notes app with a list of notes, a page per note, and an editor that warns before throwing away changes. It starts with a layout and two pages:

```tsx
import { createRouter, route } from "@codenhub/router";
import { Link, Outlet, RouterProvider } from "@codenhub/router/react";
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
  routes: [
    route("/", {
      component: Layout,
      children: [route("/", { component: Home }), route("/notes", { component: Notes }), route("/*", { component: NotFound })],
    }),
  ],
});

declare module "@codenhub/router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.querySelector("#root")!).render(<RouterProvider router={router} />);
```

`RouterProvider` starts the router, renders the layout, and renders the matching page where the layout puts `<Outlet />`. The `/*` route catches every path the others do not match. Without it, a URL no route matches is left to the server; when the server answers every path with the app's page, as most static hosts do, that page then renders nothing. The `Register` declaration is what makes `<Link to="/nots">` a type error. Declare it once, next to the router.

## Requirements

- A browser with the Navigation API, for navigations that stay in the page: Chrome or Edge 105, Firefox 147, Safari 26.2, or later. These have all shipped it since January 2026. Older browsers still work, a little slower: every link and `navigate()` loads the new page from the server, so the server must answer every path the app routes with the app's page, as it already must for a reload. Blocking shows only the browser's own "Leave site?" prompt there.
- React 19 or later for `@codenhub/router/react`. The core, `@codenhub/router`, needs no framework.
- No server rendering: the router reads the URL from the browser and renders nothing on the server.

## Reading path

1. [Routes](routes.md): writing patterns with params, optional parts, and splats; nesting layouts; typing search values; loading data; and how the router picks a route when several could match.
2. [React](react.md): rendering routes, reading params and search values with hooks, links, and lazy routes.
3. [Navigation and blocking](navigation.md): navigating from code, building URLs, apps that live under a base path, warning about unsaved changes, and using the core without React.
4. [Reference](reference/index.md): every export, generated from the source.

# hadar

A typed router for web apps, built on the Navigation API. Declare your routes once and every link, hook, and `navigate` call knows their params and search values. Nested layouts, data loading, form actions, lazy routes, modals, scroll and focus restoration, and "you have unsaved changes" prompts come with it. The same routes render on a server, with React or as HTML strings, and browsers and webviews without the Navigation API get a History API fallback on their own. The core has no framework dependency; `hadar/react` adds React bindings.

It is named after Hadar, one of the two Pointers: the star that, lined up with Alpha Centauri, shows the way to the Southern Cross without carrying anyone there. The router does the same for your app, pointing each navigation to its route while plain links and the browser do the moving.

> [!WARNING]
>
> This package is experimental. No project ships with it yet: React apps rendered in the browser and on the server, desktop webviews without the Navigation API, and servers rendering HTML strings with `enhanceLinks` are covered by tests, not by use, so a minor release may still change its API and behavior. The [changelog](docs/changelog/index.md) lists every change.

## Installation

```sh
pnpm add hadar
npm install hadar
```

## Usage

```tsx
import { createRouter, route } from "hadar";
import { Link, Outlet, RouterProvider, useRoute } from "hadar/react";
import { createRoot } from "react-dom/client";

const router = createRouter({
  routes: [
    route("/", { component: Layout }, (route) => [
      route("/", { component: Home }),
      route("/notes/:id", {
        component: Note,
        search: (query) => ({ mode: query.get("mode") === "edit" ? "edit" : "view" }),
      }),
      route("/*", { component: NotFound, notFound: true }),
    ]),
  ],
});

declare module "hadar" {
  interface Register {
    router: typeof router;
  }
}

function Home() {
  return <h1>Notes</h1>;
}

function NotFound() {
  return <h1>Page not found</h1>;
}

function Layout() {
  return (
    <>
      <Link to="/notes/:id" params={{ id: "groceries" }} search={{ mode: "edit" }}>
        Groceries
      </Link>
      <Outlet />
    </>
  );
}

function Note() {
  const { params, search } = useRoute("/notes/:id");
  return <h1>{`${params.id} (${search.mode})`}</h1>;
}

createRoot(document.querySelector("#root")!).render(<RouterProvider router={router} />);
```

Links are plain `<a href>` elements: the router takes over clicks through the browser's Navigation API, so opening in a new tab, copying, and middle-clicking work as on any link. The router borrows the click; the browser keeps the rest. The `/*` route renders every path the others do not match, and `notFound: true` makes a server rendering it answer 404. A link to such a path loads from the server like any other page, so the server's own URLs, such as `/api/export.csv`, keep working.

## Documentation

- [Documentation overview](docs/index.md): what the router does, which setup fits each kind of app, and the reading path.
- [Routes](docs/routes.md): patterns, params, search values, layouts and groups, guards and not-found pages, loading data, and the `context` hooks receive.
- [React](docs/react.md): rendering routes, links, hooks such as `useRoute` and `useSearchState`, pending states, modals, scroll restoration, and testing components with `hadar/testing`.
- [Navigation and blocking](docs/navigation.md): navigating from code, reloading and invalidating loaded data, base paths, browsers and webviews without the Navigation API, unsaved-changes prompts, and the core without React.
- [Forms](docs/forms.md): route actions for form submissions, with or without JavaScript.
- [Server rendering](docs/server.md): rendering on a server with React or as HTML strings, status codes, and handing data to the browser.
- [Devtools](docs/devtools.md): a panel showing the router's state, guards, kept data, and a log of what it did.
- [Reference](docs/reference/index.md): every export.
- [Changelog](docs/changelog/index.md): what changed in each release.

## Requirements

- In a browser, the Navigation API (Chrome or Edge 105, Firefox 147, Safari 26.2, or later) is used when present; elsewhere, such as in older Safari or a desktop app's webview, the router loads its History API fallback by itself. Either needs Chrome or Edge 98, Firefox 104, Safari 15.4, or later.
- React 19 or later for `hadar/react`. React is an optional peer dependency; the core needs no framework.
- On a server, Node.js 26 or newer, or another runtime with `URL`, `Request`, and `AbortController`, such as Deno, Bun, or a Worker. Every entry is safe to import there.
- TypeScript 6.0 or later for the types, with the `DOM` lib even in code that runs only on a server, since they name browser types such as `Navigation`, which TypeScript added in 6.0. With `"lib": ["ES2024"]`, they fail to compile, or, with `skipLibCheck`, read those types as `any`.

## Notes

- Params and search values come from the URL, so they are user input. Validate them in the route's `search` function or where you use them, and never put them into HTML unescaped.
- A server-rendered page carries what its `load` hooks returned, for the browser to reuse. Return only what the page may show.

## License

This project is licensed under the [Apache-2.0](LICENSE) license.

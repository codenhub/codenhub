# @codenhub/router

A typed router for browser apps, built on the Navigation API. Declare your routes once and every link, hook, and `navigate` call knows their params and search values. Nested layouts, data loading, lazy routes, scroll and focus restoration, and "you have unsaved changes" prompts come with it. The core has no framework dependency; `@codenhub/router/react` adds React bindings.

> [!WARNING] This package is experimental. Its API and behavior may change before a stable release.

## Installation

```sh
pnpm add @codenhub/router
npm install @codenhub/router
```

## Usage

```tsx
import { createRouter, route } from "@codenhub/router";
import { Link, Outlet, RouterProvider, useRoute } from "@codenhub/router/react";
import { createRoot } from "react-dom/client";

const router = createRouter({
  routes: [
    route("/", {
      component: Layout,
      children: [
        route("/", { component: Home }),
        route("/notes/:id", {
          component: Note,
          search: (params) => ({ mode: params.get("mode") === "edit" ? "edit" : "view" }),
        }),
        route("/*", { component: NotFound }),
      ],
    }),
  ],
});

declare module "@codenhub/router" {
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

Links are plain `<a href>` elements: the router takes over clicks through the browser's Navigation API, so opening in a new tab, copying, and middle-clicking work as on any link. The router borrows the click; the browser keeps the rest. The `/*` route renders every path the others do not match; without one, such a URL loads from the server like any other page.

## Documentation

- [Documentation overview](docs/index.md): what the router does and the reading path.
- [Routes](docs/routes.md): patterns, params, search values, layouts and children typed by their parent, loading data, the `context` hooks receive, and how a URL picks its route.
- [React](docs/react.md): rendering routes, links, hooks such as `useRoute` and `useRouter`, lazy routes, and testing components with `@codenhub/router/testing`.
- [Navigation and blocking](docs/navigation.md): navigating from code and to stored URLs, reloading and invalidating loaded data, base paths, unsaved-changes prompts, and using the core without React.
- [Reference](docs/reference/index.md): every export.

## Requirements

- A browser with the Navigation API, for navigations that stay in the page: Chrome or Edge 105, Firefox 147, Safari 26.2, or later. Older browsers load every page from the server instead.
- React 19 or later for `@codenhub/router/react`. React is an optional peer dependency; the core needs no framework.
- Rendering on the server is not supported: the router reads the URL from the browser.

## Notes

- Params and search values come from the URL, so they are user input. Validate them in the route's `search` function or where you use them, and never put them into HTML unescaped.

## License

This project is licensed under the [Apache-2.0](LICENSE) license.

import { createRouter, redirect, route } from "@codenhub/router";
import {
  Link,
  Outlet,
  RouterProvider,
  useBlocker,
  useMatch,
  useNavigate,
  usePendingLocation,
  useRoute,
  useRouterState,
} from "@codenhub/router/react";
import { lazy, StrictMode, useState, ViewTransition } from "react";
import { createRoot } from "react-dom/client";

// How long the lazy page takes to load, so a person can see the current page stay on screen meanwhile.
const SLOW_DELAY_MS = 600;

declare global {
  interface Window {
    // Set by a test, which then holds the slow page for as long as it needs instead of racing a timer.
    slowGate?: Promise<unknown>;
    releaseSlow?: () => void;
  }
}

const USERS = ["ada", "grace", "linus"];

function Layout() {
  const { location } = useRouterState();
  const user = useMatch("/users/:id");
  const pending = usePendingLocation();
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <header className="border-border mb-6 border-b pb-4">
        <h1 className="text-title text-text-strong mb-3">Router playground</h1>
        <nav className="flex flex-wrap gap-4">
          <Link to="/" className="nav-link" id="link-home">
            Home
          </Link>
          <Link to="/users" className="nav-link" id="link-users">
            Users
          </Link>
          <Link
            to="/users/:id"
            params={{ id: "ada" }}
            search={{ tab: "posts" }}
            className="nav-link"
            id="link-ada-posts"
          >
            Ada's posts
          </Link>
          <Link to="/files/*" params={{ "*": "docs/a%20b.txt" }} className="nav-link" id="link-file">
            A file
          </Link>
          <Link to="/form" className="nav-link" id="link-form">
            Form
          </Link>
          <Link to="/slow" className="nav-link" id="link-slow">
            Slow page
          </Link>
          <a href="/app/missing" className="nav-link" id="link-missing">
            Missing page
          </a>
          <a href="/elsewhere" className="nav-link" id="link-outside">
            Outside the app
          </a>
        </nav>
        <p className="text-text-secondary mt-3 text-sm">
          Location: <code id="location">{`${location?.pathname ?? ""}${location?.hash ?? ""}`}</code>
          {user !== null && <span id="viewing"> (viewing {user.params.id})</span>}
          {pending !== null && <span id="pending"> Loading {pending.pathname}…</span>}
        </p>
      </header>
      <main>
        {/* Each navigation renders in a transition, named by how it moved through the history. */}
        <ViewTransition
          default={{
            "navigation-push": "page-push",
            "navigation-replace": "page-replace",
            "navigation-back": "page-back",
            "navigation-forward": "page-forward",
            default: "auto",
          }}
        >
          <Outlet />
        </ViewTransition>
      </main>
    </div>
  );
}

function Home() {
  return (
    <>
      <h2 id="title">Home</h2>
      <p>The bottom of this page links to the slow page, to check where the browser scrolls after it loads.</p>
      <div style={{ height: "300vh" }} />
      <Link to="/slow" id="link-slow-bottom" className="nav-link">
        Slow page, from the bottom
      </Link>
    </>
  );
}

function Users() {
  const { search } = useRoute("/users");
  const navigate = useNavigate();
  const visible = USERS.filter((user) => user.includes(search.q));
  return (
    <>
      <h2 id="title">Users</h2>
      <input
        id="filter"
        aria-label="Filter users"
        className="border-border my-2 rounded border px-2 py-1"
        value={search.q}
        onChange={(event) => void navigate("/users", { search: { q: event.target.value || undefined }, replace: true })}
      />
      <ul id="users">
        {visible.map((user) => (
          <li key={user}>
            <Link to="/users/:id" params={{ id: user }} className="nav-link">
              {user}
            </Link>
          </li>
        ))}
      </ul>
      <Outlet />
    </>
  );
}

function UsersIndex() {
  return <p id="pick">Pick a user.</p>;
}

function User() {
  const { params, search } = useRoute("/users/:id");
  const isPosts = search.tab === "posts";
  return (
    <section>
      <h3 id="user">{params.id}</h3>
      <p>
        Tab: <span id="tab">{search.tab}</span>
      </p>
      <Link
        to="/users/:id"
        params={{ id: params.id }}
        search={{ tab: isPosts ? "profile" : "posts" }}
        replace
        className="nav-link"
        id="link-tab"
      >
        Switch tab
      </Link>
    </section>
  );
}

function Files() {
  const { params } = useRoute("/files/*");
  return (
    <>
      <h2 id="title">Files</h2>
      <p>
        Path: <code id="file">{params["*"]}</code>
      </p>
    </>
  );
}

function Form() {
  const [isDirty, setIsDirty] = useState(false);
  const blocked = useBlocker(isDirty);
  return (
    <>
      <h2 id="title">Form</h2>
      <label className="flex items-center gap-2">
        <input id="dirty" type="checkbox" checked={isDirty} onChange={(event) => setIsDirty(event.target.checked)} />
        Unsaved changes
      </label>
      <button type="button" className="button mt-2" id="back" onClick={() => history.back()}>
        Back
      </button>
      {blocked !== null && (
        <div role="alertdialog" aria-labelledby="leave-title" className="border-border mt-4 rounded border p-4">
          <p id="leave-title">Leave for {blocked.url.pathname}? Your changes will be lost.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="button" id="leave" onClick={blocked.proceed}>
              Leave
            </button>
            <button type="button" className="button" id="stay" onClick={blocked.cancel}>
              Stay
            </button>
          </div>
        </div>
      )}
    </>
  );
}

const Slow = lazy(async () => {
  await (window.slowGate ?? new Promise((resolve) => setTimeout(resolve, SLOW_DELAY_MS)));
  return import("./slow");
});

const router = createRouter({
  basePath: "/app",
  routes: [
    route("/", {
      component: Layout,
      children: (route) => [
        route("/", { component: Home }),
        route("/users", {
          component: Users,
          search: (params) => ({ q: params.get("q") ?? "" }),
          children: (route) => [
            route("/", { component: UsersIndex }),
            route("/:id", {
              component: User,
              search: (params) => ({ tab: params.get("tab") === "posts" ? "posts" : "profile" }),
            }),
          ],
        }),
        // An old address of the user pages, sent on to the new one. Throwing `redirect()` keeps this tree free of
        // a type annotation, though the target is typed through `Register`.
        route("/people/:id", {
          guard: ({ params }) => {
            throw redirect("/users/:id", { params: { id: params.id } });
          },
        }),
        route("/files/*", { component: Files }),
        route("/form", { component: Form }),
        route("/slow", { component: Slow }),
      ],
    }),
  ],
});

declare module "@codenhub/router" {
  interface Register {
    router: typeof router;
  }
}

const container = document.querySelector("#root");
if (container === null) {
  throw new Error("The playground page has no #root element.");
}
createRoot(container).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

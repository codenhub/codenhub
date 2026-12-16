// The playground's routes and screens, shared by every page that mounts them: `index.html` (the Navigation API),
// `shim.html` (the History API fallback), `hash.html` (hash mode), and the server-rendered pages of
// `dev/ssr-server.ts`. Nothing here may touch `window` or `document` outside an effect or a handler, since the
// server renders it too.
import { createRouter, redirect, route, type AnyRouter, type RouterNavigation } from "hadar";
import { mountDevtools } from "hadar/devtools";
import {
  Link,
  Outlet,
  RouterProvider,
  Routes,
  useBlocker,
  useMatch,
  useNavigate,
  usePendingLocation,
  useRoute,
  useRouter,
  useRouterState,
  useScrollRestoration,
} from "hadar/react";
import { lazy, Suspense, use, useEffect, useLayoutEffect, useState, ViewTransition, type ReactNode } from "react";

// How long the lazy page takes to load, so a person can see the current page stay on screen meanwhile.
const SLOW_DELAY_MS = 600;
// How long the server-rendered slow section takes, so its HTML arrives after the rest of the page.
const SSR_SLOW_DELAY_MS = 1500;

declare global {
  interface Window {
    // Set by a test, which then holds the slow page for as long as it needs instead of racing a timer.
    slowGate?: Promise<unknown>;
    releaseSlow?: () => void;
    // Set by a test, which then holds the data page's load the same way.
    dataGate?: Promise<unknown>;
    releaseData?: () => void;
    // Every guard and load the browser ran, as "guard /pattern" or "load /pattern", for the tests to read.
    routerCalls?: string[];
    // The page's router, for the tests to watch its commits.
    playgroundRouter?: AnyRouter;
    // When the data page's skeleton first committed, which is where its minimum time on screen starts.
    dataPendingShownAt?: number;
  }
}

// Records a guard or load call made in the browser; the server's calls are not recorded.
const record = (call: string): void => {
  if (typeof window !== "undefined") {
    (window.routerCalls ??= []).push(call);
  }
};

const USERS = ["ada", "grace", "linus"];
const PHOTOS = ["dunes", "harbor", "orchard"];

// Sets the document's title, which the router announces after each page change.
function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · Router playground`;
  }, [title]);
}

/** The `localStorage` key that turns the view transitions of the main playground page off. */
export const STILL_KEY = "hadar-playground-still";

function AnimatedLayout(): ReactNode {
  return <Layout animate />;
}

function Layout({ animate = false }: { readonly animate?: boolean }): ReactNode {
  const { location } = useRouterState();
  const router = useRouter();
  const user = useMatch("/users/:id");
  const pending = usePendingLocation();
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <header className="border-border mb-6 border-b pb-4">
        <div className="mb-3 flex items-center justify-between gap-4">
          <p className="text-title text-text-strong">Router playground</p>
          <DevtoolsToggle />
        </div>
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
          <Link to="/guestbook" className="nav-link" id="link-guestbook">
            Guestbook
          </Link>
          <Link to="/photos" className="nav-link" id="link-photos">
            Photos
          </Link>
          <Link to="/settings" className="nav-link" id="link-settings">
            Settings
          </Link>
          <Link to="/pane/:n" params={{ n: "1" }} className="nav-link" id="link-pane">
            Scroll pane
          </Link>
          <Link to="/data/:id" params={{ id: "1" }} className="nav-link" id="link-data">
            Data
          </Link>
          <Link to="/slow" className="nav-link" id="link-slow">
            Slow page
          </Link>
          <a href={`${router.basePath}/missing`} className="nav-link" id="link-missing">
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
      <div className="flex gap-6">
        <main className="min-w-0 flex-1">
          {/* Each navigation renders in a transition, named by how it moved through the history. */}
          {animate ? (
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
          ) : (
            <Outlet />
          )}
        </main>
        {/* The deepest route that provides a sidebar fills it, such as the users page. */}
        <aside id="sidebar" className="w-40 text-sm">
          <Outlet name="sidebar" />
        </aside>
      </div>
    </div>
  );
}

// Mounts the framework-free devtools panel on demand, as an app would in development.
function DevtoolsToggle(): ReactNode {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => (isOpen ? mountDevtools(router, { open: true }) : undefined), [router, isOpen]);
  return (
    <button type="button" className="button" id="devtools-toggle" onClick={() => setIsOpen((open) => !open)}>
      {isOpen ? "Hide devtools" : "Show devtools"}
    </button>
  );
}

function Home(): ReactNode {
  usePageTitle("Home");
  return (
    <>
      <h2 id="title">Home</h2>
      <p>The bottom of this page links to the slow page, to check where the browser scrolls after it loads.</p>
      <a href="#section" id="link-section" className="nav-link">
        To the section
      </a>
      <div style={{ height: "150vh" }} />
      <h3 id="section">A section</h3>
      <div style={{ height: "150vh" }} />
      <Link to="/slow" id="link-slow-bottom" className="nav-link">
        Slow page, from the bottom
      </Link>
    </>
  );
}

function Users(): ReactNode {
  const { search } = useRoute("/users");
  const navigate = useNavigate();
  usePageTitle("Users");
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

function UsersSidebar(): ReactNode {
  return <p id="sidebar-users">{USERS.length} users</p>;
}

function UsersIndex(): ReactNode {
  return <p id="pick">Pick a user.</p>;
}

function User(): ReactNode {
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

function Files(): ReactNode {
  const { params } = useRoute("/files/*");
  usePageTitle("Files");
  return (
    <>
      <h2 id="title">Files</h2>
      <p>
        Path: <code id="file">{params["*"]}</code>
      </p>
    </>
  );
}

// A held navigation, with the choice to leave or stay.
function LeaveDialog({ blocked }: { readonly blocked: ReturnType<typeof useBlocker> }): ReactNode {
  if (blocked === null) {
    return null;
  }
  return (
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
  );
}

function Form(): ReactNode {
  const [isDirty, setIsDirty] = useState(false);
  const blocked = useBlocker(isDirty);
  usePageTitle("Form");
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
      <LeaveDialog blocked={blocked} />
    </>
  );
}

// How many times the guestbook's `load` ran in this document, or on this server.
let guestbookLoads = 0;

// A form whose POST the route's `action` handles: in the browser through the router, and on the server for a
// browser without JavaScript.
function Guestbook(): ReactNode {
  const { data, action, search } = useRoute("/guestbook");
  const router = useRouter();
  const [isHeld, setIsHeld] = useState(false);
  const blocked = useBlocker(isHeld);
  usePageTitle("Guestbook");
  return (
    <>
      <h2 id="title">Guestbook</h2>
      <p>
        Loaded <span id="guestbook-loads">{data.loads}</span> times.
      </p>
      {action !== undefined && <p id="guestbook-result">Thanks, {action.name}!</p>}
      {search.signed !== "" && <p id="guestbook-signed">Signed by {search.signed}.</p>}
      <form method="post" action={router.href("/guestbook")} className="mt-2 flex flex-wrap gap-2">
        <input id="guestbook-name" name="name" aria-label="Name" className="border-border rounded border px-2 py-1" />
        <button type="submit" className="button" id="sign" name="intent" value="sign">
          Sign
        </button>
        <button type="submit" className="button" id="sign-redirect" name="intent" value="redirect">
          Sign and come back
        </button>
      </form>
      <label className="mt-2 flex items-center gap-2">
        <input id="hold" type="checkbox" checked={isHeld} onChange={(event) => setIsHeld(event.target.checked)} />
        Ask before leaving
      </label>
      <LeaveDialog blocked={blocked} />
    </>
  );
}

// How many times the photo gallery's `load` ran in this document.
let galleryLoads = 0;

function Photos(): ReactNode {
  const { data } = useRoute("/photos");
  usePageTitle("Photos");
  return (
    <>
      <h2 id="title">Photos</h2>
      <p>
        Gallery loaded <span id="gallery-loads">{data.loads}</span> times.
      </p>
      <ul className="mt-2 flex gap-4">
        {PHOTOS.map((photo) => (
          <li key={photo}>
            {/* Opens the photo over the gallery, which stays on screen behind it. */}
            <Link to="/photos/:id" params={{ id: photo }} background className="nav-link" id={`photo-${photo}`}>
              {photo}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

// A photo: a dialog over the page it was opened from, or a page of its own when opened directly.
function Photo(): ReactNode {
  const { params } = useRoute("/photos/:id");
  const { background } = useRouterState();
  if (background === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <h2 id="title">Photo {params.id}</h2>
        <Link to="/photos" className="nav-link" id="link-gallery">
          All photos
        </Link>
      </div>
    );
  }
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-title"
      id="photo-dialog"
      className="bg-background border-border fixed inset-x-0 top-24 mx-auto w-80 rounded border p-4 shadow"
    >
      <h2 id="photo-title">Photo {params.id}</h2>
      <button type="button" className="button mt-2" id="close-photo" onClick={() => history.back()}>
        Close
      </button>
    </div>
  );
}

function Account(): ReactNode {
  const { data } = useRoute("(account)");
  return (
    <section className="border-border rounded border p-4">
      <p id="account">Account since {data.since}</p>
      <Outlet />
    </section>
  );
}

function Settings(): ReactNode {
  usePageTitle("Settings");
  return <h2 id="title">Settings</h2>;
}

function Profile(): ReactNode {
  usePageTitle("Profile");
  return <h2 id="title">Profile</h2>;
}

// A page with a scrolling pane of its own, whose position the router keeps per history entry.
function Pane(): ReactNode {
  const { params } = useRoute("/pane/:n");
  const paneRef = useScrollRestoration("pane");
  usePageTitle(`Pane ${params.n}`);
  return (
    <>
      <h2 id="title">Pane {params.n}</h2>
      <div ref={paneRef} id="pane" className="border-border my-2 h-48 overflow-auto rounded border p-2">
        {Array.from({ length: 60 }, (_, line) => (
          <p key={line}>
            Line {line + 1} of pane {params.n}
          </p>
        ))}
      </div>
      <Link to="/pane/:n" params={{ n: String(Number(params.n) + 1) }} className="nav-link" id="link-next-pane">
        Next pane
      </Link>
    </>
  );
}

function DataPending(): ReactNode {
  // A child's layout effect runs before the router's, which starts the minimum in the same commit.
  useLayoutEffect(() => {
    window.dataPendingShownAt ??= performance.now();
  }, []);
  return <p id="data-pending">Loading the data…</p>;
}

// A page whose `load` returns a promise, read with `use()`, so its `pendingComponent` shows meanwhile.
function DataPage(): ReactNode {
  const { data, params } = useRoute("/data/:id");
  const value = use(data);
  usePageTitle(`Data ${params.id}`);
  return (
    <>
      <h2 id="title">Data {params.id}</h2>
      <p id="data-value">{value}</p>
    </>
  );
}

const Slow = lazy(async () => {
  await ((typeof window === "undefined" ? undefined : window.slowGate) ??
    new Promise((resolve) => setTimeout(resolve, SLOW_DELAY_MS)));
  return import("./slow");
});

// The server-rendered section: its loads run on the server, and the browser hydrates their results.
function Ssr(): ReactNode {
  const { data } = useRoute("/ssr");
  usePageTitle("Server rendering");
  return (
    <>
      <h2 id="title">Server rendering</h2>
      <p id="ssr-rendered">Data from the {data.from}</p>
      <Outlet />
    </>
  );
}

function SsrIndex(): ReactNode {
  return (
    <Link to="/ssr/slow" className="nav-link" id="link-ssr-slow">
      The slow section
    </Link>
  );
}

function SsrSlowText({ text }: { readonly text: Promise<string> }): ReactNode {
  return <p id="ssr-slow">{use(text)}</p>;
}

function SsrSlow(): ReactNode {
  const { data } = useRoute("/ssr/slow");
  return (
    <Suspense fallback={<p id="ssr-slow-pending">Waiting for the slow section…</p>}>
      <SsrSlowText text={data} />
    </Suspense>
  );
}

function SsrNotFound(): ReactNode {
  return <p id="ssr-not-found">Nothing here.</p>;
}

// Waits on the server for `ms`, or until the request goes away.
const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  });

/** Options of {@link createPlaygroundRouter}. */
interface PlaygroundRouterOptions {
  readonly animate?: boolean;
  readonly basePath?: string | undefined;
  readonly navigation?: RouterNavigation | undefined;
}

/** Creates a router for one playground document or server request. */
export const createPlaygroundRouter = ({ basePath, navigation, animate }: PlaygroundRouterOptions = {}) =>
  createRouter({
    basePath,
    navigation,
    routes: [
      route("/", { component: animate ? AnimatedLayout : Layout }, (route, group) => [
        route("/", { component: Home }),
        route(
          "/users",
          {
            component: Users,
            outlets: { sidebar: UsersSidebar },
            search: (query) => ({ q: query.get("q") ?? "" }),
          },
          (route) => [
            route("/", { component: UsersIndex }),
            route("/:id", {
              component: User,
              search: (query) => ({ tab: query.get("tab") === "posts" ? "posts" : "profile" }),
            }),
          ],
        ),
        // An old address of the user pages, sent on to the new one. Throwing `redirect()` keeps this tree free
        // of a type annotation, though the target is typed through `Register`.
        route("/people/:id", {
          guard: ({ params }) => {
            throw redirect("/users/:id", { params: { id: params.id } });
          },
        }),
        route("/files/*", { component: Files }),
        route("/form", { component: Form }),
        route("/guestbook", {
          component: Guestbook,
          search: (query) => ({ signed: query.get("signed") ?? "" }),
          load: () => {
            record("load /guestbook");
            guestbookLoads += 1;
            return { loads: guestbookLoads };
          },
          action: ({ formData }) => {
            const name = String(formData.get("name") ?? "");
            if (formData.get("intent") === "redirect") {
              throw redirect("/guestbook", { search: { signed: name } });
            }
            return { name };
          },
        }),
        route("/photos", {
          component: Photos,
          load: () => {
            record("load /photos");
            galleryLoads += 1;
            return { loads: galleryLoads };
          },
        }),
        group(
          "account",
          {
            component: Account,
            load: () => ({ since: 2020 }),
          },
          (route) => [route("/settings", { component: Settings }), route("/profile", { component: Profile })],
        ),
        route("/pane/:n", { component: Pane }),
        route("/data/:id", {
          component: DataPage,
          pendingComponent: DataPending,
          load: async ({ params }) => {
            record("load /data/:id");
            await (typeof window === "undefined" ? undefined : window.dataGate);
            return `The data of ${params.id}`;
          },
        }),
        route("/slow", { component: Slow }),
        route(
          "/ssr",
          {
            component: Ssr,
            guard: () => record("guard /ssr"),
            load: () => {
              record("load /ssr");
              return { from: typeof window === "undefined" ? "server" : "browser" };
            },
          },
          (route) => [
            route("/", { component: SsrIndex }),
            route("/slow", {
              component: SsrSlow,
              load: async ({ signal }) => {
                record("load /ssr/slow");
                await wait(typeof window === "undefined" ? SSR_SLOW_DELAY_MS : 0, signal);
                return "The slow section, streamed after the page";
              },
            }),
            // Anything else under /ssr: rendered, and answered with 404 on the server.
            route("/*", { component: SsrNotFound, notFound: true }),
          ],
        ),
      ]),
      // Outside the layout, so that over a page it shows only the dialog.
      route("/photos/:id", { component: Photo }),
    ],
  });

type PlaygroundRouter = ReturnType<typeof createPlaygroundRouter>;

declare module "hadar" {
  interface Register {
    router: PlaygroundRouter;
  }
}

// The page on screen, or the page behind a modal and the modal over it.
function Screens(): ReactNode {
  const { background } = useRouterState();
  return (
    <>
      <Routes view={background ?? undefined} />
      {background !== null && <Routes />}
    </>
  );
}

function AppPending(): ReactNode {
  return <p id="app-pending">Loading the playground…</p>;
}

/** Renders the playground with a separate route tree for an open modal. */
export function App({ router }: { readonly router: PlaygroundRouter }): ReactNode {
  useEffect(() => {
    window.playgroundRouter = router;
  }, [router]);
  return (
    <RouterProvider router={router} pendingComponent={AppPending}>
      <Screens />
    </RouterProvider>
  );
}

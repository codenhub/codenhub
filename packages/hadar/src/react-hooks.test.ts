// @vitest-environment jsdom
import {
  act,
  createElement,
  Fragment,
  lazy,
  Suspense,
  use,
  useLayoutEffect,
  type ComponentType,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asNavigation, FakeNavigation } from "./memory-navigation";
import {
  Outlet,
  RouterProvider,
  Routes,
  type RoutesProps,
  useBlocker,
  useMatch,
  useNavigate,
  useRouter,
  usePendingLocation,
  useRoute,
  useRouterState,
  useSearchState,
} from "./react";
import { group } from "./route";
import { createRouter, route } from "./router";
import type { AnyRoute, AnyRouter, BlockedNavigation } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
let navigation: FakeNavigation;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  navigation = new FakeNavigation("https://app.test/");
  vi.stubGlobal("navigation", asNavigation(navigation));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const render = (node: ReactNode): void => {
  act(() => root.render(node));
};

// The navigation finishes once React commits its render, which `act` runs only after its callback returns.
const go = async (url: string): Promise<void> => {
  let finished: Promise<unknown> = Promise.resolve();
  await act(async () => {
    finished = navigation.navigate(url).finished;
  });
  await finished;
};

const text = (): string => container.textContent ?? "";

const Layout = (): ReactNode => createElement("main", null, "layout:", createElement(Outlet));
const Home = (): ReactNode => "home";
const User = (): ReactNode => {
  const { params, search } = useRoute("/users/:id");
  return `user ${params.id} ${search.tab}`;
};

const tree = (): readonly AnyRoute[] => [
  route("/", { component: Layout }, (route) => [
    route("/", { component: Home }),
    route("/users/:id", { component: User, search: (params) => ({ tab: params.get("tab") ?? "profile" }) }),
  ]),
];

const provide = (routes: readonly AnyRoute[] = tree(), basePath?: string): AnyRouter => {
  const router = createRouter({ routes, ...(basePath === undefined ? {} : { basePath }) });
  render(createElement(RouterProvider, { router, announce: false }));
  return router;
};

// Calls a hook and renders its error's code instead of letting it reach React.
const probe = (use: () => unknown): ComponentType =>
  function Probe(): ReactNode {
    try {
      const value = use();
      return value === null ? "null" : JSON.stringify(value);
    } catch (error) {
      return `error ${(error as { code?: string }).code ?? String(error)}`;
    }
  };

describe("useRoute and useMatch", () => {
  it("keeps the modal and background matches separate for two views of the same route", async () => {
    const Page = (): ReactNode => {
      const { params, search } = useRoute("/users/:id");
      return `[${params.id} ${search.tab} ${useMatch("/users/:id")?.data}]`;
    };
    const Views = (): ReactNode =>
      createElement(
        Fragment,
        null,
        createElement<RoutesProps>(Routes, { view: useRouterState().background }),
        createElement(Routes),
      );
    const router = createRouter({
      routes: [
        route("/users/:id", {
          component: Page,
          search: (query) => ({ tab: query.get("tab") ?? "profile" }),
          load: ({ params }) => `user-${params.id}`,
        }),
      ],
    });
    render(createElement(RouterProvider, { router, announce: false }, createElement(Views)));
    await go("/users/1?tab=posts");
    await act(async () => {
      void router.navigate("/users/:id", { params: { id: "2" }, background: true });
    });
    expect(text()).toBe("[1 posts user-1][2 profile user-2]");
  });

  it("reads a pathless group's data and updates the leaf's query through the group", async () => {
    let layout!: ReturnType<typeof useRoute<"/">>;
    const Page = (): ReactNode => {
      layout = useRoute("(auth)" as "/");
      return String(useMatch("(auth)" as "/")?.data);
    };
    provide([group("auth", { load: () => "group" }, (route) => [route("/users/:id", { component: Page })])]);
    await go("/users/2#details");
    expect(text()).toBe("group");
    await act(async () => {
      void layout.setSearch({ tab: "posts" });
    });
    expect(navigation.currentEntry.url).toBe("https://app.test/users/2?tab=posts#details");
  });

  it("gives a layout and its index page that both load their own data, reading by caller", async () => {
    const read = (): string => String(useMatch("/")?.data);
    const Header = (): ReactNode => `header:${read()} `;
    const Shell = (): ReactNode => createElement("main", null, `layout:${read()} `, createElement(Outlet));
    const Feed = (): ReactNode => `page:${String(useRoute("/").data)}`;
    const router = createRouter({
      routes: [
        route("/", { component: Shell, load: () => "session" }, (route) => [
          route("/", { component: Feed, load: () => "feed" }),
        ]),
      ],
    });
    render(createElement(RouterProvider, { router, announce: false }, createElement(Header), createElement(Routes)));
    await act(async () => {});
    // Above the route tree, no level is the caller's, so it reads the deepest, as before.
    expect(text()).toBe("header:feed layout:session page:feed");
  });

  it("reads the action from a layout even when the index has the same pattern", async () => {
    const Page = (): ReactNode => String(useRoute("/").action);
    provide([route("/", { action: async () => "saved" }, (route) => [route("/", { component: Page })])]);
    expect(text()).toBe("undefined");
    let finished!: Promise<unknown>;
    await act(async () => {
      finished = navigation.submit("/", new FormData()).finished;
    });
    await finished;
    expect(text()).toBe("saved");
    await go("/?next");
    expect(text()).toBe("undefined");
  });

  it("leaves a failed action unread until the component asks for it", async () => {
    const failure = new Error("save failed");
    let page!: ReturnType<typeof useRoute<"/">>;
    const Page = (): ReactNode => {
      page = useRoute("/");
      return "page";
    };
    provide([
      route("/", {
        component: Page,
        action: () => {
          throw failure;
        },
      }),
    ]);
    await act(async () => {
      void navigation.submit("/", new FormData());
    });
    expect(text()).toBe("page");
    expect(() => page.action).toThrow(failure);
  });

  it("reads a parent route from a child's component", async () => {
    const Parent = probe(() => {
      const parent = useRoute("/");
      return { params: { ...parent.params }, search: parent.search };
    });
    provide([
      route(
        "/",
        {
          search: (params) => ({ page: params.get("page") }),
        },
        (route) => [route("/a", { component: Parent })],
      ),
    ]);
    await go("/a?page=2");
    expect(JSON.parse(text())).toEqual({ params: {}, search: { page: "2" } });
  });

  it("sets search values on the page shown, keeping its params, fragment, and the values of other levels", async () => {
    let fromLayout: ReturnType<typeof useRoute<"/users">> | undefined;
    let fromPage: ReturnType<typeof useRoute<"/users/:id">> | undefined;
    const Users = (): ReactNode => {
      fromLayout = useRoute("/users");
      return createElement(Outlet);
    };
    const Page = (): ReactNode => {
      fromPage = useRoute("/users/:id");
      return null;
    };
    provide([
      route(
        "/users",
        {
          component: Users,
          search: (params) => ({ q: params.get("q") ?? "" }),
        },
        (route) => [
          route("/:id", { component: Page, search: (params) => ({ page: Number(params.get("page") ?? 1) }) }),
        ],
      ),
    ]);
    await go("/users/a%2Fb?page=3#top");
    let done: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      done = fromLayout!.setSearch({ q: "ann" }, { replace: true });
    });
    expect(await done).toBe(true);
    expect(navigation.currentEntry.url).toBe("https://app.test/users/a%2Fb?q=ann&page=3#top");
    await act(async () => {
      // Typed loosely: this file registers another route tree.
      done = fromPage!.setSearch(((search: { page: number }) => ({ ...search, page: search.page - 2 })) as never);
    });
    expect(await done).toBe(true);
    expect(navigation.historyUrls.slice(-2)).toEqual([
      "https://app.test/users/a%2Fb?q=ann&page=3#top",
      "https://app.test/users/a%2Fb?q=ann#top",
    ]);
  });

  it("sets the search values of the page shown when a child's layout effect calls setSearch", async () => {
    const Tab = ({ id, setSearch }: { id: string; setSearch: (update: object) => Promise<boolean> }): ReactNode => {
      useLayoutEffect(() => {
        if (id === "2") {
          void setSearch({ tab: "posts" });
        }
      }, [id, setSearch]);
      return id;
    };
    const Note = (): ReactNode => {
      const { params, setSearch } = useRoute("/notes/:id" as never) as never as {
        params: { id: string };
        setSearch: (update: object) => Promise<boolean>;
      };
      return createElement(Tab, { id: params.id, setSearch });
    };
    provide([route("/notes/:id", { component: Note, search: (params) => ({ tab: params.get("tab") ?? "profile" }) })]);
    await go("/notes/1");
    // The child's navigation starts before this one finishes, which it aborts.
    await act(async () => {
      void navigation.navigate("/notes/2");
    });
    expect(navigation.currentEntry.url).toBe("https://app.test/notes/2?tab=posts");
  });

  it("gives a search function the values of the route that calls it, keeping those only routes below it read", async () => {
    let fromLayout: { setSearch: (update: unknown) => Promise<boolean> } | undefined;
    const Layout = (): ReactNode => {
      fromLayout = useRoute("/p" as never) as never;
      return createElement(Outlet);
    };
    provide([
      route(
        "/p",
        {
          component: Layout,
          search: (params) => ({ page: Number(params.get("page") ?? 1) }),
        },
        (route) => [
          route("/c", {
            component: () => null,
            search: (params) => ({ page: `child ${params.get("page") ?? ""}`, view: params.get("view") ?? "list" }),
          }),
        ],
      ),
    ]);
    await go("/p/c?page=2&view=grid");
    let done: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      done = fromLayout!.setSearch((search: { page: number }) => ({ page: search.page + 1 }));
    });
    expect(await done).toBe(true);
    expect(navigation.currentEntry.url).toBe("https://app.test/p/c?page=3&view=grid");
  });

  it("throws router.inactive_route from useRoute, and returns null from useMatch, for a route that is not active", () => {
    const Inactive = probe(() => useRoute("/users/:id"));
    const Maybe = probe(() => useMatch("/users/:id"));
    provide([
      route("/", {
        component: () => createElement(Fragment, null, createElement(Inactive), " ", createElement(Maybe)),
      }),
      route("/users/:id"),
    ]);
    expect(text()).toBe("error router.inactive_route null");
  });

  it("names a pattern no route has in useRoute's error, and the inactive route otherwise", () => {
    const messages: string[] = [];
    const read = (pattern: string) =>
      function Read(): ReactNode {
        try {
          useRoute(pattern as "/users/:id");
        } catch (error) {
          const { code, message } = error as { code: string; message: string };
          messages.push(`${code}: ${message}`);
        }
        return null;
      };
    provide([
      route("/", { component: read("/:id") }),
      route("/users", { component: read("/users/:id") }, (route) => [route("/:id")]),
    ]);
    expect([...new Set(messages)]).toEqual([
      expect.stringMatching(/^router\.inactive_route: useRoute\("\/:id"\) names no route; pass its full path/),
    ]);
    messages.length = 0;
    provide([route("/", { component: read("/users/:id") }), route("/users/:id")]);
    expect([...new Set(messages)]).toEqual([
      'router.inactive_route: useRoute("/users/:id") was called while that route is not active.',
    ]);
  });

  it("returns params and search from useMatch while the route is active, and nothing about the URL", async () => {
    const Maybe = probe(() => {
      const active = useMatch("/users/:id");
      return active === null
        ? null
        : { params: { ...active.params }, search: active.search, keys: Object.keys(active) };
    });
    provide([
      route(
        "/",
        {
          component: () => createElement(Fragment, null, createElement(Maybe), createElement(Outlet)),
        },
        (route) => [route("/users/:id", { search: (p) => ({ tab: p.get("tab") }) })],
      ),
    ]);
    await go("/users/2?tab=x#h");
    expect(JSON.parse(text())).toEqual({
      params: { id: "2" },
      search: { tab: "x" },
      keys: ["params", "search", "data", "action", "setSearch"],
    });
  });

  it("renders a component reading its route once per page change, not again when the navigation starts", async () => {
    const renders = vi.fn();
    const Layout = (): ReactNode => {
      renders(useMatch("/users/:id")?.params.id ?? "none");
      useRoute("/");
      return createElement(Outlet);
    };
    provide([route("/", { component: Layout }, (route) => [route("/users/:id")])]);
    await go("/users/1");
    renders.mockClear();
    await go("/users/2");
    expect(renders.mock.calls).toEqual([["2"]]);
  });

  it("gives a route's data to its component, keeping the current page on screen while use() waits for it", async () => {
    let answer!: (name: string) => void;
    const Profile = (): ReactNode => `name ${use(useRoute("/users/:id").data as unknown as Promise<string>)}`;
    provide([
      route(
        "/",
        {
          component: () => createElement(Suspense, { fallback: "loading" }, createElement(Outlet)),
        },
        (route) => [
          route("/", { component: Home }),
          route("/users/:id", {
            component: Profile,
            load: () => new Promise<string>((resolve) => (answer = resolve)),
          }),
        ],
      ),
    ]);
    let finished: Promise<unknown> = Promise.resolve();
    await act(async () => {
      finished = navigation.navigate("/users/1").finished;
    });
    expect(text()).toBe("home");
    await act(async () => answer("Ada"));
    await finished;
    expect(text()).toBe("name Ada");
  });

  it.each([
    ["useRoute", () => useRoute("/")],
    ["useMatch", () => useMatch("/")],
    ["useNavigate", () => useNavigate()],
    ["useRouter", () => useRouter()],
    ["useBlocker", () => useBlocker(true)],
  ])("%s throws router.missing_provider outside a provider", (_name, use) => {
    render(createElement(probe(use)));
    expect(text()).toBe("error router.missing_provider");
  });
});

describe("useBlocker", () => {
  const blockedOf = (when: boolean | ((url: URL | null) => boolean)): { current: BlockedNavigation | null } => {
    const seen: { current: BlockedNavigation | null } = { current: null };
    const Page = (): ReactNode => {
      seen.current = useBlocker(when);
      return seen.current === null ? "free" : `held ${seen.current.url.pathname}`;
    };
    provide([route("/", { component: Page }), route("/next", { component: () => "next" })]);
    return seen;
  };

  it("returns a held navigation only to the blockers that held it", async () => {
    const seen: Record<string, boolean> = {};
    const Form = ({ name, isDirty }: { name: string; isDirty: boolean }): ReactNode => {
      seen[name] = useBlocker(isDirty) !== null;
      return null;
    };
    const Page = (): ReactNode =>
      createElement(
        Fragment,
        null,
        createElement(Form, { name: "dirty", isDirty: true }),
        createElement(Form, { name: "clean", isDirty: false }),
        createElement(Form, { name: "other", isDirty: false }),
      );
    provide([route("/", { component: Page }), route("/next")]);
    await act(async () => {
      void navigation.navigate("https://app.test/next").committed.catch(() => {});
    });
    expect(seen).toEqual({ dirty: true, clean: false, other: false });
  });

  it("holds a navigation while true, and returns it so the page can ask", async () => {
    const seen = blockedOf(true);
    await act(async () => {
      await navigation.navigate("/next");
    });
    expect(text()).toBe("held /next");
    act(() => seen.current?.cancel());
    expect(text()).toBe("free");
  });

  it("lets the held navigation go on proceed", async () => {
    const seen = blockedOf(true);
    await act(async () => {
      await navigation.navigate("/next");
    });
    await act(async () => seen.current?.proceed());
    expect(text()).toBe("next");
  });

  it("passes the destination to a function", async () => {
    blockedOf((url) => url?.pathname === "/next");
    await act(async () => {
      await navigation.navigate("/next");
    });
    expect(text()).toBe("held /next");
  });

  it("registers no blocker while false, so the page keeps its back/forward cache", () => {
    const add = vi.spyOn(globalThis, "addEventListener");
    blockedOf(false);
    expect(add).not.toHaveBeenCalledWith("beforeunload", expect.anything());
  });

  it("does not hold anything while false", async () => {
    blockedOf(false);
    await go("/next");
    expect(text()).toBe("next");
  });
});

describe("useRouterState", () => {
  it("returns the location and the active route chain, following navigations", async () => {
    const Crumbs = (): ReactNode => {
      const { location, matches } = useRouterState();
      return `${location?.pathname ?? "none"}: ${matches.map((match) => match.pattern).join(" > ")}`;
    };
    provide([route("/", { component: Crumbs }, (route) => [route("/"), route("/users/:id")])]);
    expect(text()).toBe("/: / > /");
    await go("https://app.test/users/1");
    expect(text()).toBe("/users/1: / > /users/:id");
  });

  it("throws router.missing_provider outside RouterProvider", () => {
    render(createElement(probe(() => useRouterState())));
    expect(text()).toBe("error router.missing_provider");
  });
});

describe("usePendingLocation", () => {
  const Shell = (): ReactNode => {
    const pending = usePendingLocation();
    return createElement(Fragment, null, `pending:${pending?.pathname ?? "none"} `, createElement(Outlet));
  };

  it("shows the destination before guards answer", async () => {
    let release!: () => void;
    provide([
      route("/", { component: Shell }, (route) => [
        route("/", { component: Home }),
        route("/wait", { guard: () => new Promise<void>((resolve) => (release = resolve)), component: () => "done" }),
      ]),
    ]);
    await act(async () => {
      void navigation.navigate("/wait");
    });
    expect(text()).toBe("pending:/wait home");
    await act(async () => release());
    expect(text()).toBe("pending:none done");
  });

  it("returns the destination while its route renders, and null once it shows", async () => {
    let load = (_module: { default: ComponentType }): void => {};
    const Lazy = lazy(() => new Promise<{ default: ComponentType }>((resolve) => (load = resolve)));
    provide([
      route("/", { component: Shell }, (route) => [
        route("/", { component: Home }),
        route("/lazy", { component: Lazy }),
      ]),
    ]);
    expect(text()).toBe("pending:none home");
    await act(async () => {
      void navigation.navigate("/lazy");
    });
    expect(text()).toBe("pending:/lazy home");
    await act(async () => load({ default: () => "lazy" }));
    expect(text()).toBe("pending:none lazy");
  });

  it("follows the newest destination when a navigation replaces one still rendering", async () => {
    const Never = lazy(() => new Promise<{ default: ComponentType }>(() => {}));
    provide([
      route("/", { component: Shell }, (route) => [
        route("/", { component: Home }),
        route("/never", { component: Never }),
        route("/users/:id", { component: User, search: (params) => ({ tab: params.get("tab") ?? "profile" }) }),
      ]),
    ]);
    await act(async () => {
      void navigation.navigate("/never");
    });
    expect(text()).toBe("pending:/never home");
    await go("/users/1");
    expect(text()).toBe("pending:none user 1 profile");
  });

  it("throws router.missing_provider outside RouterProvider", () => {
    render(createElement(probe(() => usePendingLocation())));
    expect(text()).toBe("error router.missing_provider");
  });
});

describe("useSearchState", () => {
  const setup = (debounce?: number, guard?: () => Promise<void> | undefined) => {
    type SetPage = (
      value: number | ((current: number) => number),
      extra?: { readonly page?: number | undefined; readonly tab?: string | undefined },
    ) => void;
    let write!: SetPage;
    const Page = (): ReactNode => {
      // This test router parses a numeric page, unlike the registered playground router.
      const [value, setValue] = useSearchState("/", "page" as never, { debounce }) as unknown as [number, SetPage];
      write = setValue;
      return String(value);
    };
    provide([
      route("/", {
        component: Page,
        search: (query) => ({ page: Number(query.get("page") ?? 1), tab: query.get("tab") ?? "" }),
        ...(guard === undefined ? {} : { guard }),
      }),
    ]);
    return (...args: Parameters<typeof write>): void => write(...args);
  };

  it("writes other search values in the same navigation, removing one given undefined", async () => {
    const set = setup();
    await go("/?page=3&tab=posts");
    const navigate = vi.spyOn(navigation, "navigate");
    await act(async () => {
      set(2, { tab: undefined });
    });
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigation.currentEntry.url).toBe("https://app.test/?page=2");
  });

  it("writes the latest call's other values with the debounced value", async () => {
    vi.useFakeTimers();
    const set = setup(100);
    await go("/?page=3&tab=posts");
    const navigate = vi.spyOn(navigation, "navigate");
    act(() => {
      set(4, { tab: "likes" });
      set(5, { tab: undefined });
    });
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigation.currentEntry.url).toBe("https://app.test/?page=5");
  });

  it("writes synchronously by default and follows external navigations while idle", async () => {
    const set = setup();
    expect(text()).toBe("1");
    const navigate = vi.spyOn(navigation, "navigate");
    await act(async () => {
      set(2);
      expect(navigate).toHaveBeenCalledOnce();
    });
    expect(text()).toBe("2");
    expect(navigation.historyUrls).toEqual(["https://app.test/?page=2"]);
    await go("/?page=4");
    expect(text()).toBe("4");
  });

  it("updates immediately and replaces once after the latest set, composing functional updates", async () => {
    vi.useFakeTimers();
    const set = setup(100);
    const navigate = vi.spyOn(navigation, "navigate");
    act(() => {
      set(2);
      vi.advanceTimersByTime(70);
      set((value) => Number(value) + 1);
      set((value) => Number(value) + 1);
    });
    expect(text()).toBe("4");
    act(() => {
      vi.advanceTimersByTime(99);
    });
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigation.historyUrls).toEqual(["https://app.test/?page=4"]);
  });

  it("keeps a pending edit through an external change and writes it over the latest query", async () => {
    vi.useFakeTimers();
    const set = setup(100);
    act(() => set(3));
    await go("/?page=2&tab=posts");
    expect(text()).toBe("3");
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(navigation.currentEntry.url).toBe("https://app.test/?page=3&tab=posts");
    await go("/?page=5");
    expect(text()).toBe("5");
  });

  it("drops a pending edit when Back or Forward moves to another entry, leaving that entry as it was", async () => {
    vi.useFakeTimers();
    const set = setup(100);
    await go("/?page=2");
    await go("/?page=3");
    act(() => set(9));
    let back!: Promise<unknown>;
    await act(async () => {
      back = navigation.back().finished;
    });
    await back;
    expect(text()).toBe("2");
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(navigation.historyUrls).toEqual([
      "https://app.test/",
      "https://app.test/?page=2",
      "https://app.test/?page=3",
    ]);
    expect(navigation.currentEntry.url).toBe("https://app.test/?page=2");
    act(() => set(7));
    let forward!: Promise<unknown>;
    await act(async () => {
      forward = navigation.forward().finished;
    });
    await forward;
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(text()).toBe("3");
    expect(navigation.currentEntry.url).toBe("https://app.test/?page=3");
  });

  it("drops a pending edit when Back starts, before its guards let it commit", async () => {
    vi.useFakeTimers();
    let gate: PromiseWithResolvers<void> | null = null;
    const set = setup(100, () => gate?.promise);
    await go("/?page=2");
    await go("/?page=3");
    act(() => set(9));
    gate = Promise.withResolvers<void>();
    let back!: Promise<unknown>;
    await act(async () => {
      back = navigation.back().finished;
    });
    // The write's timer runs out while the guard still decides on Back.
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    await act(async () => {
      gate?.resolve();
    });
    await back;
    expect(navigation.currentEntry.url).toBe("https://app.test/?page=2");
    expect(navigation.historyUrls).toEqual([
      "https://app.test/",
      "https://app.test/?page=2",
      "https://app.test/?page=3",
    ]);
    expect(text()).toBe("2");
  });

  it("keeps the latest edit when an earlier navigation finishes", async () => {
    vi.useFakeTimers();
    const set = setup(100);
    const navigate = vi.spyOn(navigation, "navigate");
    act(() => set(2));
    await act(async () => {
      vi.advanceTimersByTime(100);
      set(3);
    });
    expect(navigate).toHaveBeenCalledOnce();
    expect(text()).toBe("3");
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(navigation.historyUrls).toEqual(["https://app.test/?page=3"]);
  });

  describe("when the delay runs out during a navigation", () => {
    const phases = [
      { phase: "its guard decides", guarded: true },
      { phase: "its page renders", guarded: false },
    ];

    // A search box in the layout or on the home page, and a notes page whose guard or rendering waits on `gate`.
    const searchApp = (place: "layout" | "home", guarded: boolean) => {
      const gate = Promise.withResolvers<void>();
      let write!: (value: string) => void;
      const Search = (): ReactNode => {
        const [q, setQ] = useSearchState("/", "q" as never, { debounce: 100 }) as unknown as [string, typeof write];
        write = setQ;
        return `search:${q} `;
      };
      const Notes = (): ReactNode => {
        if (!guarded) {
          use(gate.promise);
        }
        return "notes";
      };
      const Shell = (): ReactNode =>
        createElement(Fragment, null, place === "layout" ? createElement(Search) : null, createElement(Outlet));
      provide([
        route(
          "/",
          { component: Shell, search: (query) => ({ q: query.get("q") ?? "", tab: query.get("tab") ?? "" }) },
          (route) => [
            route("/", { component: place === "home" ? Search : Home }),
            route("/notes", { component: Notes, ...(guarded ? { guard: () => gate.promise } : {}) }),
          ],
        ),
      ]);
      return { gate, type: (value: string) => write(value) };
    };

    it.each(phases)("lets it finish while $phase, then writes over the page it showed", async ({ guarded }) => {
      vi.useFakeTimers();
      const app = searchApp("layout", guarded);
      act(() => app.type("groceries"));
      let finished!: Promise<unknown>;
      await act(async () => {
        finished = navigation.navigate("/notes?tab=posts").finished;
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(text()).toBe("search:groceries home");
      await act(async () => app.gate.resolve());
      await expect(finished).resolves.toMatchObject({ url: "https://app.test/notes?tab=posts" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(navigation.currentEntry.url).toBe("https://app.test/notes?q=groceries&tab=posts");
      expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/notes?q=groceries&tab=posts"]);
      expect(text()).toBe("search:groceries notes");
    });

    it.each(phases)("writes nothing once it unmounts the hook while $phase", async ({ guarded }) => {
      vi.useFakeTimers();
      const app = searchApp("home", guarded);
      act(() => app.type("groceries"));
      let finished!: Promise<unknown>;
      await act(async () => {
        finished = navigation.navigate("/notes?tab=posts").finished;
      });
      const navigate = vi.spyOn(navigation, "navigate");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      await act(async () => app.gate.resolve());
      await expect(finished).resolves.toMatchObject({ url: "https://app.test/notes?tab=posts" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(navigate).not.toHaveBeenCalled();
      expect(navigation.currentEntry.url).toBe("https://app.test/notes?tab=posts");
    });

    it.each(phases)("drops the write when Back starts while $phase, as it would before", async ({ guarded }) => {
      vi.useFakeTimers();
      const app = searchApp("layout", guarded);
      await go("/?tab=old");
      act(() => app.type("groceries"));
      await act(async () => {
        navigation.navigate("/notes?tab=posts").finished.catch(() => {});
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      let back!: Promise<unknown>;
      await act(async () => {
        back = navigation.back().finished;
      });
      await back;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(navigation.historyUrls).toEqual([
        "https://app.test/",
        "https://app.test/?tab=old",
        "https://app.test/notes?tab=posts",
      ]);
      expect(navigation.currentEntry.url).toBe("https://app.test/?tab=old");
      expect(text()).toBe("search: home");
    });
  });

  it("cancels an outstanding write on unmount", () => {
    vi.useFakeTimers();
    const set = setup(100);
    const navigate = vi.spyOn(navigation, "navigate");
    act(() => set(3));
    render(null);
    vi.advanceTimersByTime(100);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("returns to the parsed value when the navigation rejects and reports its error", async () => {
    const set = setup();
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const error = new Error("navigation failed");
    vi.spyOn(navigation, "navigate").mockImplementationOnce(() => {
      throw error;
    });
    await act(async () => set(3));
    expect(report).toHaveBeenCalledWith(error);
    expect(text()).toBe("1");
  });

  it.each([0, 20])(
    "follows the URL again after its write, with debounce %i, makes the page suspend",
    async (debounce) => {
      vi.useFakeTimers();
      const results = new Map<string, PromiseWithResolvers<string>>();
      const resultsFor = (q: string): PromiseWithResolvers<string> => {
        const found = results.get(q) ?? Promise.withResolvers<string>();
        results.set(q, found);
        return found;
      };
      resultsFor("").resolve("all");
      let write!: (value: string) => void;
      const Results = ({ q }: { readonly q: string }): ReactNode => use(resultsFor(q).promise);
      const Search = (): ReactNode => {
        const [q, setQ] = useSearchState("/", "q" as never, { debounce }) as unknown as [string, typeof write];
        write = setQ;
        return createElement(Fragment, null, `input:${q} `, createElement(Results, { q }));
      };
      const router = createRouter({
        routes: [
          route("/", {
            component: Search,
            pendingComponent: () => "loading",
            pendingMs: 0,
            pendingMinMs: 0,
            search: (query) => ({ q: query.get("q") ?? "" }),
          }),
        ],
      });
      // React never retries a page that suspended inside a synchronous `act`.
      await act(async () => root.render(createElement(RouterProvider, { router, announce: false })));
      expect(text()).toBe("input: all");
      await act(async () => {
        write("abc");
        await vi.advanceTimersByTimeAsync(debounce);
      });
      await act(async () => {
        resultsFor("abc").resolve("found abc");
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(navigation.currentEntry.url).toBe("https://app.test/?q=abc");
      expect(text()).toBe("input:abc found abc");
      resultsFor("other").resolve("found other");
      await go("/?q=other");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(text()).toBe("input:other found other");
    },
  );

  it("throws router.inactive_route for an inactive pattern", () => {
    provide([route("/", { component: probe(() => useSearchState("/users", "q")) })]);
    expect(text()).toBe("error router.inactive_route");
  });
});

describe("useRouter", () => {
  it("returns the provided router", () => {
    let seen: unknown;
    const router = provide([
      route("/", {
        component: () => {
          seen = useRouter();
          return null;
        },
      }),
    ]);
    expect(seen).toBe(router);
  });
});

describe("useNavigate", () => {
  it("does not render again when the location changes", async () => {
    let renders = 0;
    const Button = (): ReactNode => {
      useNavigate();
      renders += 1;
      return null;
    };
    const Shell = (): ReactNode => createElement(Fragment, null, createElement(Button), createElement(Outlet));
    provide([route("/", { component: Shell }, (route) => [route("/"), route("/users/:id")])]);
    const before = renders;
    await go("https://app.test/users/1");
    await go("https://app.test/users/2");
    expect(renders).toBe(before);
  });
});

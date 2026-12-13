// @vitest-environment jsdom
import {
  act,
  Component,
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
  lazyRoute,
  Link,
  Outlet,
  RouterProvider,
  useBlocker,
  useMatch,
  useNavigate,
  useRouter,
  usePendingLocation,
  useRoute,
  useRouterState,
} from "./react";
import type { LazyRoute, RouteErrorProps } from "./react";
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
  route("/", {
    component: Layout,
    children: [
      route("/", { component: Home }),
      route("/users/:id", { component: User, search: (params) => ({ tab: params.get("tab") ?? "profile" }) }),
    ],
  }),
];

const provide = (routes: readonly AnyRoute[] = tree(), basePath?: string): AnyRouter => {
  const router = createRouter({ routes, ...(basePath === undefined ? {} : { basePath }) });
  render(createElement(RouterProvider, { router }));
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

describe("RouterProvider", () => {
  it("renders the route chain, each layout rendering the next level in its Outlet", () => {
    provide();
    expect(container.innerHTML).toBe("<main>layout:home</main>");
  });

  it("renders the new route after a navigation", async () => {
    provide();
    await go("/users/7?tab=posts");
    expect(text()).toBe("layout:user 7 posts");
  });

  it("renders an Outlet for a route without a component", async () => {
    provide([route("/users", { children: [route("/:id", { component: () => "user" })] })]);
    await go("/users/1");
    expect(text()).toBe("user");
  });

  it("renders nothing when no route matches the current URL", () => {
    navigation = new FakeNavigation("https://app.test/elsewhere");
    vi.stubGlobal("navigation", asNavigation(navigation));
    provide();
    expect(container.innerHTML).toBe("");
  });

  it("keeps the current route on screen while a lazy route loads, and finishes the navigation once it shows", async () => {
    let load = (_module: { default: ComponentType }): void => {};
    const Lazy = lazy(() => new Promise<{ default: ComponentType }>((resolve) => (load = resolve)));
    provide([route("/", { component: Home }), route("/lazy", { component: Lazy })]);
    let isFinished = false;
    await act(async () => {
      const { finished } = navigation.navigate("/lazy");
      void (async () => {
        await finished;
        isFinished = true;
      })();
    });
    expect(text()).toBe("home");
    expect(isFinished).toBe(false);
    await act(async () => load({ default: () => "lazy" }));
    expect(text()).toBe("lazy");
    expect(isFinished).toBe(true);
  });

  it("keeps the page on screen when another navigation goes to a lazy route still loading", async () => {
    let load = (_module: { default: ComponentType }): void => {};
    const Lazy = lazy(() => new Promise<{ default: ComponentType }>((resolve) => (load = resolve)));
    const router = createRouter({ routes: [route("/", { component: Home }), route("/slow", { component: Lazy })] });
    // A boundary above the routes, as an app has, which an urgent render of the lazy route would show.
    render(createElement(Suspense, { fallback: "loading" }, createElement(RouterProvider, { router })));
    await act(async () => {
      void navigation.navigate("/slow");
    });
    await act(async () => {
      void navigation.navigate("/slow#section");
    });
    expect(text()).toBe("home");
    await act(async () => load({ default: () => "slow" }));
    expect(text()).toBe("slow");
  });

  it("finishes a navigation still rendering when unmounted", async () => {
    const Lazy = lazy(() => new Promise<{ default: ComponentType }>(() => {}));
    provide([route("/", { component: Home }), route("/lazy", { component: Lazy })]);
    let finished: Promise<unknown> = Promise.resolve();
    await act(async () => {
      finished = navigation.navigate("/lazy").finished;
    });
    act(() => root.unmount());
    root = createRoot(container);
    await expect(finished).resolves.toMatchObject({ url: "https://app.test/lazy" });
  });

  it("stops handling navigations once unmounted", () => {
    provide();
    act(() => root.unmount());
    root = createRoot(container);
    void navigation.navigate("/users/1");
    expect(navigation.loads).toEqual(["https://app.test/users/1"]);
  });
});

describe("useRoute and useMatch", () => {
  it("reads a parent route from a child's component", async () => {
    const Parent = probe(() => {
      const parent = useRoute("/");
      return { params: { ...parent.params }, search: parent.search };
    });
    provide([
      route("/", {
        search: (params) => ({ page: params.get("page") }),
        children: [route("/a", { component: Parent })],
      }),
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
      route("/users", {
        component: Users,
        search: (params) => ({ q: params.get("q") ?? "" }),
        children: [route("/:id", { component: Page, search: (params) => ({ page: Number(params.get("page") ?? 1) }) })],
      }),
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
      route("/p", {
        component: Layout,
        search: (params) => ({ page: Number(params.get("page") ?? 1) }),
        children: [
          route("/c", {
            component: () => null,
            search: (params) => ({ page: `child ${params.get("page") ?? ""}`, view: params.get("view") ?? "list" }),
          }),
        ],
      }),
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

  it("returns params and search from useMatch while the route is active, and nothing about the URL", async () => {
    const Maybe = probe(() => {
      const active = useMatch("/users/:id");
      return active === null
        ? null
        : { params: { ...active.params }, search: active.search, keys: Object.keys(active) };
    });
    provide([
      route("/", {
        component: () => createElement(Fragment, null, createElement(Maybe), createElement(Outlet)),
        children: [route("/users/:id", { search: (p) => ({ tab: p.get("tab") }) })],
      }),
    ]);
    await go("/users/2?tab=x#h");
    expect(JSON.parse(text())).toEqual({
      params: { id: "2" },
      search: { tab: "x" },
      keys: ["params", "search", "data", "setSearch"],
    });
  });

  it("gives a route's data to its component, keeping the current page on screen while use() waits for it", async () => {
    let answer!: (name: string) => void;
    const Profile = (): ReactNode => `name ${use(useRoute("/users/:id").data as unknown as Promise<string>)}`;
    provide([
      route("/", {
        component: () => createElement(Suspense, { fallback: "loading" }, createElement(Outlet)),
        children: [
          route("/", { component: Home }),
          route("/users/:id", {
            component: Profile,
            load: () => new Promise<string>((resolve) => (answer = resolve)),
          }),
        ],
      }),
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

describe("lazyRoute", () => {
  const ErrorBoundary = class extends Component<{ children: ReactNode }, { error: unknown }> {
    override state = { error: undefined };
    static getDerivedStateFromError(error: unknown): { error: unknown } {
      return { error };
    }
    override render(): ReactNode {
      return this.state.error === undefined ? this.props.children : `error ${String(this.state.error)}`;
    }
  };

  beforeEach(() => sessionStorage.clear());

  it("imports the module once, whether a preload or the navigation asks first", async () => {
    const importer = vi.fn(async () => ({ default: () => "settings" }));
    const router = provide([route("/", { component: Home }), route("/settings", lazyRoute(importer))]);
    router.preload("/settings");
    await go("/settings");
    expect(text()).toBe("settings");
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("imports again after a failed preload", async () => {
    const importer = vi
      .fn<() => Promise<{ default: ComponentType }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ default: () => "settings" });
    vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const { preload } = lazyRoute(importer);
    await expect(preload()).rejects.toThrow("offline");
    await expect(preload()).resolves.toMatchObject({ default: expect.any(Function) });
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("reloads the page once for a module that fails to load, keeping the current page meanwhile", async () => {
    // jsdom reports the reload it does not implement as an error, and the router the failed preload.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const failing = (): LazyRoute => lazyRoute(() => Promise.reject(new Error("missing chunk")));
    provide([
      route("/", {
        component: () => createElement(ErrorBoundary, null, createElement(Outlet)),
        children: [route("/", { component: Home }), route("/a", failing()), route("/b", failing())],
      }),
    ]);
    await act(async () => {
      void navigation.navigate("/a");
    });
    expect(text()).toBe("home");
    expect(sessionStorage.getItem("codenhub-router:reloaded")).not.toBeNull();
    // Had the reload not fixed it, the next failure reaches the error boundary instead of reloading again.
    await act(async () => {
      void navigation.navigate("/b");
    });
    expect(text()).toBe("error Error: missing chunk");
    expect(reportError).toHaveBeenCalledWith(new Error("missing chunk"));
  });
});

describe("layout data", () => {
  it("reads a layout's data from its index route, which shares its pattern", async () => {
    provide([
      route("/", { component: Home }),
      route("/notes/:id", {
        component: Outlet,
        load: ({ params }) => `note ${(params as { id: string }).id}`,
        children: [route("/", { component: () => useRoute("/notes/:id" as never).data as string })],
      }),
    ]);
    await go("/notes/4");
    expect(text()).toBe("note 4");
  });
});

describe("errorComponent", () => {
  const Failed = ({ error, retry }: RouteErrorProps): ReactNode =>
    createElement("button", { type: "button", onClick: retry }, `failed: ${(error as Error).message}`);

  const failingTree = (load: () => string): readonly AnyRoute[] => [
    route("/", {
      component: Layout,
      children: [
        route("/", { component: Home }),
        route("/notes", {
          component: () => useRoute("/notes" as never).data as string,
          errorComponent: Failed,
          load,
        }),
      ],
    }),
  ];

  beforeEach(() => {
    // React logs every error a boundary catches.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("renders in place of its route when the route throws, keeping the layouts above it", async () => {
    provide(
      failingTree(() => {
        throw new Error("offline");
      }),
    );
    await go("/notes");
    expect(text()).toBe("layout:failed: offline");
  });

  it("shows the next page once the user navigates away", async () => {
    provide(
      failingTree(() => {
        throw new Error("offline");
      }),
    );
    await go("/notes");
    await go("/");
    expect(text()).toBe("layout:home");
  });

  it("loads the page again on retry", async () => {
    let calls = 0;
    provide(
      failingTree(() => {
        calls += 1;
        if (calls === 1) {
          throw new Error("offline");
        }
        return "notes";
      }),
    );
    await go("/notes");
    await act(async () => container.querySelector("button")?.click());
    await vi.waitFor(() => expect(text()).toBe("layout:notes"));
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/notes"]);
  });

  it("loads the page again on retry through the router's own Navigation API", async () => {
    vi.stubGlobal("navigation", undefined);
    const own = new FakeNavigation("https://app.test/notes");
    let calls = 0;
    const router = createRouter({
      routes: failingTree(() => {
        calls += 1;
        if (calls === 1) {
          throw new Error("offline");
        }
        return "notes";
      }),
      navigation: asNavigation(own),
    });
    const reload = vi.fn();
    vi.stubGlobal("location", { ...globalThis.location, reload });
    render(createElement(RouterProvider, { router }));
    await vi.waitFor(() => expect(text()).toBe("layout:failed: offline"));
    await act(async () => container.querySelector("button")?.click());
    await vi.waitFor(() => expect(text()).toBe("layout:notes"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("falls back to the provider's errorComponent for a route without its own", async () => {
    const router = createRouter({
      routes: [
        route("/", { component: Home }),
        route("/notes", {
          component: () => {
            throw new Error("broken");
          },
        }),
      ],
    });
    render(createElement(RouterProvider, { router, errorComponent: Failed }));
    await go("/notes");
    expect(text()).toBe("failed: broken");
    await go("/");
    expect(text()).toBe("home");
  });

  it("renders a route without load again on retry", async () => {
    let isBroken = true;
    const Flaky = (): ReactNode => {
      if (isBroken) {
        throw new Error("broken");
      }
      return "fixed";
    };
    provide([route("/", { component: Layout, children: [route("/", { component: Flaky, errorComponent: Failed })] })]);
    expect(text()).toBe("layout:failed: broken");
    isBroken = false;
    await act(async () => container.querySelector("button")?.click());
    await vi.waitFor(() => expect(text()).toBe("layout:fixed"));
  });
});

describe("Link", () => {
  // Records whether the link's own handler prevented the click, then stops jsdom from following it.
  const click = (init: MouseEventInit = {}): boolean => {
    let isPrevented = false;
    const after = (event: Event): void => {
      isPrevented = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener("click", after);
    act(() => {
      container
        .querySelector("a")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
    });
    document.removeEventListener("click", after);
    return isPrevented;
  };

  const linkTo = (props: Record<string, unknown>): void => {
    const router = createRouter({ routes: tree(), basePath: "/app" });
    navigation = new FakeNavigation("https://app.test/app/users/1");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Page = (): ReactNode => createElement(Link as ComponentType<Record<string, unknown>>, props, "go");
    render(
      createElement(RouterProvider, {
        router: createRouter({
          routes: [route("/", { component: Page, children: router.routes as AnyRoute[] })],
          basePath: "/app",
        }),
      }),
    );
  };

  it("preloads the routes it leads to once per href when pointed at or focused, calling the user's handlers too", () => {
    const preload = vi.fn();
    const onFocus = vi.fn();
    const Page = (): ReactNode =>
      createElement(
        Link as ComponentType<Record<string, unknown>>,
        { to: "/users/:id", params: { id: "2" }, onFocus },
        "go",
      );
    render(
      createElement(RouterProvider, {
        router: createRouter({ routes: [route("/", { component: Page }), route("/users/:id", { preload })] }),
      }),
    );
    const link = container.querySelector("a");
    act(() => {
      link?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body }));
      link?.focus();
    });
    expect(onFocus).toHaveBeenCalledOnce();
    return vi.waitFor(() => {
      expect(preload).toHaveBeenCalledOnce();
      expect(preload).toHaveBeenCalledWith(expect.objectContaining({ params: { id: "2" } }));
    });
  });

  it("preloads for a mouse only once it rests on the link", () => {
    vi.useFakeTimers();
    try {
      const preload = vi.fn();
      const Page = (): ReactNode =>
        createElement(Link as ComponentType<Record<string, unknown>>, { to: "/users/:id", params: { id: "2" } }, "go");
      render(
        createElement(RouterProvider, {
          router: createRouter({ routes: [route("/", { component: Page }), route("/users/:id", { preload })] }),
        }),
      );
      const link = container.querySelector("a");
      const pointer = (type: string, relatedTarget: Element | null): MouseEvent =>
        Object.assign(new MouseEvent(type, { bubbles: true, relatedTarget }), { pointerType: "mouse" });
      act(() => {
        link?.dispatchEvent(pointer("pointerover", document.body));
        vi.advanceTimersByTime(30);
        link?.dispatchEvent(pointer("pointerout", document.body));
        vi.advanceTimersByTime(100);
      });
      expect(preload).not.toHaveBeenCalled();
      act(() => {
        link?.dispatchEvent(pointer("pointerover", document.body));
        vi.advanceTimersByTime(50);
      });
      expect(preload).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the route's href without default search values, marking the current page", () => {
    linkTo({ to: "/users/:id", params: { id: "1" }, search: { tab: "profile", extra: "x" }, className: "nav" });
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("/app/users/1?extra=x");
    expect(anchor?.getAttribute("aria-current")).toBe(null);
    linkTo({ to: "/users/:id", params: { id: "1" }, search: { tab: "profile" }, className: "nav" });
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/app/users/1");
    expect(container.querySelector("a")?.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector("a")?.className).toBe("nav");
  });

  it("builds its href again only when its target changes, not on every navigation", async () => {
    const Page = (): ReactNode => {
      // Renders again on every navigation, giving the link new but equal objects each time.
      const { location } = useRouterState();
      const id = location?.searchParams.get("id") ?? "1";
      return createElement(
        Link as ComponentType<Record<string, unknown>>,
        { to: "/users/:id", params: { id }, search: { tab: "posts" } },
        "go",
      );
    };
    const router = provide([
      route("/", { component: Page, search: (query) => ({ q: query.get("q") ?? "", id: query.get("id") ?? "1" }) }),
      route("/users/:id", { search: (query) => ({ tab: query.get("tab") ?? "profile" }) }),
    ]);
    const href = vi.spyOn(router, "href");
    await go("/?q=a");
    await go("/?q=ab");
    expect(href).not.toHaveBeenCalled();
    await go("/?q=ab&id=2");
    expect(href).toHaveBeenCalledOnce();
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/users/2?tab=posts");
  });

  it.each(["https://app.test/app/", "https://app.test/app"])("marks the root link as current at %s", (url) => {
    navigation = new FakeNavigation(url);
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Page = (): ReactNode => createElement(Link as ComponentType<Record<string, unknown>>, { to: "/" }, "home");
    render(
      createElement(RouterProvider, {
        router: createRouter({ routes: [route("/", { component: Page })], basePath: "/app" }),
      }),
    );
    expect(container.querySelector("a")?.getAttribute("aria-current")).toBe("page");
  });

  it("marks a link active on its page and the pages below it, and the root link only on the root", () => {
    navigation = new FakeNavigation("https://app.test/app/users/1/");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Nav = (): ReactNode =>
      createElement(
        Fragment,
        null,
        ...[
          { to: "/" },
          { to: "/users" },
          { to: "/users/:id", params: { id: "1" } },
          { to: "/users/:id", params: { id: "12" } },
        ].map((props, index) =>
          createElement(Link as ComponentType<Record<string, unknown>>, { key: index, ...props }),
        ),
      );
    render(
      createElement(RouterProvider, {
        router: createRouter({
          routes: [
            route("/", { component: Nav }),
            route("/users", { component: Nav }),
            route("/users/:id", { component: Nav }),
          ],
          basePath: "/app",
        }),
      }),
    );
    const anchors = [...container.querySelectorAll("a")];
    expect(anchors.map((anchor) => anchor.hasAttribute("data-active"))).toEqual([false, true, true, false]);
    expect(anchors.map((anchor) => anchor.getAttribute("aria-current"))).toEqual([null, null, "page", null]);
  });

  it("marks a link as current whatever the URL's trailing slash or percent-encoding", () => {
    navigation = new FakeNavigation("https://app.test/tags/a%3Ab/");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Page = (): ReactNode =>
      createElement(
        Link as ComponentType<Record<string, unknown>>,
        { to: "/tags/:tag", params: { tag: "a:b" } },
        "tag",
      );
    render(
      createElement(RouterProvider, { router: createRouter({ routes: [route("/tags/:tag", { component: Page })] }) }),
    );
    expect(container.querySelector("a")?.getAttribute("aria-current")).toBe("page");
  });

  it("does not take a param's encoded slash for a segment boundary", () => {
    navigation = new FakeNavigation("https://app.test/files/a%2Fb");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Links = (): ReactNode =>
      createElement(
        Fragment,
        null,
        createElement(Link as ComponentType<Record<string, unknown>>, {
          key: "one",
          to: "/files/:name",
          params: { name: "a/b" },
        }),
        createElement(Link as ComponentType<Record<string, unknown>>, {
          key: "two",
          to: "/files/:folder/:name",
          params: { folder: "a", name: "b" },
        }),
      );
    render(
      createElement(RouterProvider, {
        router: createRouter({
          routes: [route("/files/:name", { component: Links }), route("/files/:folder/:name", { component: Links })],
        }),
      }),
    );
    expect([...container.querySelectorAll("a")].map((anchor) => anchor.getAttribute("aria-current"))).toEqual([
      "page",
      null,
    ]);
  });

  it("marks only the tab link whose search values are the current ones, defaults included", async () => {
    navigation = new FakeNavigation("https://app.test/users/7");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Tabs = (): ReactNode =>
      createElement(
        Fragment,
        null,
        ["profile", "posts"].map((tab) =>
          createElement(Link as ComponentType<Record<string, unknown>>, {
            key: tab,
            to: "/users/:id",
            params: { id: "7" },
            search: { tab },
          }),
        ),
        createElement(Link as ComponentType<Record<string, unknown>>, {
          key: "any",
          to: "/users/:id",
          params: { id: "7" },
        }),
      );
    const router = createRouter({
      routes: [
        route("/users/:id", {
          component: Tabs,
          search: (s) => ({ tab: s.get("tab") === "posts" ? "posts" : "profile" }),
        }),
      ],
    });
    render(createElement(RouterProvider, { router }));
    const current = (): (string | null)[] =>
      [...container.querySelectorAll("a")].map((anchor) => anchor.getAttribute("aria-current"));
    expect(current()).toEqual(["page", null, "page"]);
    await go("https://app.test/users/7?tab=posts");
    expect(current()).toEqual([null, "page", "page"]);
  });

  it("compares a search key no search function reads as the query has it", () => {
    navigation = new FakeNavigation("https://app.test/list?q=a");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Links = (): ReactNode =>
      createElement(
        Fragment,
        null,
        createElement(Link as ComponentType<Record<string, unknown>>, { key: "a", to: "/list", search: { q: "a" } }),
        createElement(Link as ComponentType<Record<string, unknown>>, { key: "b", to: "/list", search: { q: "b" } }),
      );
    render(createElement(RouterProvider, { router: createRouter({ routes: [route("/list", { component: Links })] }) }));
    expect([...container.querySelectorAll("a")].map((anchor) => anchor.getAttribute("aria-current"))).toEqual([
      "page",
      null,
    ]);
  });

  it("does not mark a link to another page as current", () => {
    linkTo({ to: "/" });
    expect(container.querySelector("a")?.hasAttribute("aria-current")).toBe(false);
  });

  it("leaves a plain link's click to the browser, which the router intercepts", () => {
    const onClick = vi.fn();
    linkTo({ to: "/", onClick });
    expect(click()).toBe(false);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("navigates with replace and state on a plain click", () => {
    linkTo({ to: "/", replace: true, state: { a: 1 } });
    const navigate = vi.spyOn(navigation, "navigate");
    expect(click()).toBe(true);
    expect(navigate).toHaveBeenCalledWith("/app", { history: "replace", state: { a: 1 } });
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])(
    "leaves a click with %j to the browser even with replace",
    (init) => {
      linkTo({ to: "/", replace: true });
      expect(click(init)).toBe(false);
    },
  );

  it("leaves a click on a link with another target to the browser", () => {
    linkTo({ to: "/", replace: true, target: "_blank" });
    expect(click()).toBe(false);
  });

  it.each([true, "", "notes.txt"])("leaves a click on a download link to the browser, with download=%j", (download) => {
    linkTo({ to: "/", replace: true, download });
    expect(click()).toBe(false);
  });

  it("does nothing more when the onClick handler prevents the click", () => {
    linkTo({ to: "/", replace: true, onClick: (event: Event) => event.preventDefault() });
    const navigate = vi.spyOn(navigation, "navigate");
    click();
    expect(navigate).not.toHaveBeenCalled();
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
    provide([route("/", { component: Crumbs, children: [route("/"), route("/users/:id")] })]);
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

  it("returns the destination while its route renders, and null once it shows", async () => {
    let load = (_module: { default: ComponentType }): void => {};
    const Lazy = lazy(() => new Promise<{ default: ComponentType }>((resolve) => (load = resolve)));
    provide([
      route("/", {
        component: Shell,
        children: [route("/", { component: Home }), route("/lazy", { component: Lazy })],
      }),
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
      route("/", {
        component: Shell,
        children: [
          route("/", { component: Home }),
          route("/never", { component: Never }),
          route("/users/:id", { component: User, search: (params) => ({ tab: params.get("tab") ?? "profile" }) }),
        ],
      }),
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
    provide([route("/", { component: Shell, children: [route("/"), route("/users/:id")] })]);
    const before = renders;
    await go("https://app.test/users/1");
    await go("https://app.test/users/2");
    expect(renders).toBe(before);
  });
});

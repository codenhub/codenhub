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
  useBlocker,
  useMatch,
  useNavigate,
  useRouter,
  usePendingLocation,
  useRoute,
  useRouterState,
} from "./react";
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
    children: (route) => [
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

describe("useRoute and useMatch", () => {
  it("reads a parent route from a child's component", async () => {
    const Parent = probe(() => {
      const parent = useRoute("/");
      return { params: { ...parent.params }, search: parent.search };
    });
    provide([
      route("/", {
        search: (params) => ({ page: params.get("page") }),
        children: (route) => [route("/a", { component: Parent })],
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
        children: (route) => [
          route("/:id", { component: Page, search: (params) => ({ page: Number(params.get("page") ?? 1) }) }),
        ],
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
        children: (route) => [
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
        children: (route) => [route("/users/:id", { search: (p) => ({ tab: p.get("tab") }) })],
      }),
    ]);
    await go("/users/2?tab=x#h");
    expect(JSON.parse(text())).toEqual({
      params: { id: "2" },
      search: { tab: "x" },
      keys: ["params", "search", "data", "action", "setSearch"],
    });
  });

  it("gives a route's data to its component, keeping the current page on screen while use() waits for it", async () => {
    let answer!: (name: string) => void;
    const Profile = (): ReactNode => `name ${use(useRoute("/users/:id").data as unknown as Promise<string>)}`;
    provide([
      route("/", {
        component: () => createElement(Suspense, { fallback: "loading" }, createElement(Outlet)),
        children: (route) => [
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
    provide([route("/", { component: Crumbs, children: (route) => [route("/"), route("/users/:id")] })]);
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
        children: (route) => [route("/", { component: Home }), route("/lazy", { component: Lazy })],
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
        children: (route) => [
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
    provide([route("/", { component: Shell, children: (route) => [route("/"), route("/users/:id")] })]);
    const before = renders;
    await go("https://app.test/users/1");
    await go("https://app.test/users/2");
    expect(renders).toBe(before);
  });
});

// @vitest-environment jsdom
import { act, createElement, lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asNavigation, FakeNavigation } from "./memory-navigation";
import { Outlet, RouterProvider, useRoute } from "./react";
import type { RouteErrorProps } from "./react";
import { createRouter, route } from "./router";
import type { AnyRoute, AnyRouter } from "./types";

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
    provide([route("/users", { children: (route) => [route("/:id", { component: () => "user" })] })]);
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

describe("layout data", () => {
  it("reads a layout's data from its index route, which shares its pattern", async () => {
    provide([
      route("/", { component: Home }),
      route("/notes/:id", {
        component: Outlet,
        load: ({ params }) => `note ${(params as { id: string }).id}`,
        children: (route) => [route("/", { component: () => useRoute("/notes/:id" as never).data as string })],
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
      children: (route) => [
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
    provide([
      route("/", {
        component: Layout,
        children: (route) => [route("/", { component: Flaky, errorComponent: Failed })],
      }),
    ]);
    expect(text()).toBe("layout:failed: broken");
    isBroken = false;
    await act(async () => container.querySelector("button")?.click());
    await vi.waitFor(() => expect(text()).toBe("layout:fixed"));
  });
});

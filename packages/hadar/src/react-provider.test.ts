// @vitest-environment jsdom
import {
  act,
  createElement,
  forwardRef,
  Fragment,
  lazy,
  memo,
  StrictMode,
  Suspense,
  use,
  useContext,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RouterError } from "./errors";
import { QUEUE_NAME } from "./hydration";
import { asNavigation, FakeNavigation } from "./memory-navigation";
import { Outlet, RouterProvider, Routes, usePendingLocation, useRoute, useRouterState } from "./react";
import type { RouteErrorProps } from "./react";
import { LevelContext, useViewContext } from "./react-context";
import type { OutletProps } from "./react-types";
import { isNotFound, notFound } from "./route";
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

// The live region is a sibling of the page. It can receive the announcement on any frame after a navigation.
const text = (): string =>
  [...container.childNodes]
    .filter((node) => !(node instanceof Element && node.matches('[aria-live="polite"]')))
    .map((node) => node.textContent)
    .join("");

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
  render(createElement(RouterProvider, { router }));
  return router;
};

describe("RouterProvider", () => {
  it("renders the route chain, each layout rendering the next level in its Outlet", () => {
    provide();
    expect(container.querySelector("main")?.outerHTML).toBe("<main>layout:home</main>");
  });

  it("renders the new route after a navigation", async () => {
    provide();
    await go("/users/7?tab=posts");
    expect(text()).toBe("layout:user 7 posts");
  });

  it("renders an Outlet for a route without a component", async () => {
    provide([route("/users", {}, (route) => [route("/:id", { component: () => "user" })])]);
    await go("/users/1");
    expect(text()).toBe("user");
  });

  it("renders nothing when no route matches the current URL", () => {
    navigation = new FakeNavigation("https://app.test/elsewhere");
    vi.stubGlobal("navigation", asNavigation(navigation));
    provide();
    expect(text()).toBe("");
    expect(container.querySelector("main")).toBeNull();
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

  it("finishes a reload of the page on screen, with or without a load to run again", async () => {
    let loads = 0;
    const router = provide([
      route("/", { component: Home }),
      route("/notes", {
        component: () => "notes",
        load: () => {
          loads += 1;
        },
      }),
    ]);
    let finished: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      finished = router.reload();
    });
    await expect(finished).resolves.toBe(true);
    await go("/notes");
    await act(async () => {
      finished = router.reload();
    });
    await expect(finished).resolves.toBe(true);
    expect(loads).toBe(2);
    expect(text()).toBe("notes");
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
      route(
        "/notes/:id",
        {
          component: Outlet,
          load: ({ params }) => `note ${(params as { id: string }).id}`,
        },
        (route) => [route("/", { component: () => useRoute("/notes/:id" as never).data as string })],
      ),
    ]);
    await go("/notes/4");
    expect(text()).toBe("note 4");
  });
});

describe("errorComponent", () => {
  const Failed = ({ error, retry }: RouteErrorProps): ReactNode =>
    createElement("button", { type: "button", onClick: retry }, `failed: ${(error as Error).message}`);

  const failingTree = (load: () => string): readonly AnyRoute[] => [
    route("/", { component: Layout }, (route) => [
      route("/", { component: Home }),
      route("/notes", {
        component: () => useRoute("/notes" as never).data as string,
        errorComponent: Failed,
        load,
      }),
    ]),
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

  describe("a guard that throws", () => {
    let isFailing: boolean;
    const guard = (): void => {
      if (isFailing) {
        throw new Error("no session");
      }
    };

    beforeEach(() => {
      isFailing = true;
    });

    it("shows its route's errorComponent after a link click, though the page reads no data", async () => {
      provide([
        route("/", { component: Layout }, (route) => [
          route("/", { component: Home }),
          route("/notes", { component: () => "notes", errorComponent: Failed, guard }),
        ]),
      ]);
      await go("/notes");
      expect(text()).toBe("layout:failed: no session");
    });

    it("shows the error of a nested level's guard under its parent layout", async () => {
      provide([
        route("/", { component: Layout }, (route) => [
          route("/", { component: Home }),
          route("/notes", { component: Layout, errorComponent: () => "parent failed" }, (route) => [
            route("/:id", { component: () => "note", errorComponent: Failed, guard }, (route) => [
              route("/", { component: () => "below" }),
            ]),
          ]),
        ]),
      ]);
      await go("/notes/1");
      expect(text()).toBe("layout:layout:failed: no session");
    });

    it("falls back to the nearest errorComponent above a level without its own", async () => {
      const router = createRouter({
        routes: [
          route("/", { component: Layout }, (route) => [
            route("/", { component: Home }),
            route("/notes", { component: () => "notes", guard }),
          ]),
        ],
      });
      render(createElement(RouterProvider, { router, errorComponent: Failed }));
      await go("/notes");
      expect(text()).toBe("failed: no session");
    });

    it("asks the guard again on retry and shows the page once it passes", async () => {
      provide([
        route("/", { component: Layout }, (route) => [
          route("/", { component: Home }),
          route("/notes", { component: () => "notes", errorComponent: Failed, guard }),
        ]),
      ]);
      await go("/notes");
      expect(text()).toBe("layout:failed: no session");
      isFailing = false;
      await act(async () => container.querySelector("button")?.click());
      await vi.waitFor(() => expect(text()).toBe("layout:notes"));
    });

    it("keeps the error on retry while the guard still throws", async () => {
      provide([
        route("/", { component: Layout }, (route) => [
          route("/", { component: Home }),
          route("/notes", { component: () => "notes", errorComponent: Failed, guard }),
        ]),
      ]);
      await go("/notes");
      await act(async () => container.querySelector("button")?.click());
      expect(text()).toBe("layout:failed: no session");
    });
  });

  it("renders a route without load again on retry", async () => {
    let isBroken = true;
    const Flaky = (): ReactNode => {
      if (isBroken) {
        throw new Error("broken");
      }
      return "fixed";
    };
    provide([route("/", { component: Layout }, (route) => [route("/", { component: Flaky, errorComponent: Failed })])]);
    expect(text()).toBe("layout:failed: broken");
    isBroken = false;
    await act(async () => container.querySelector("button")?.click());
    await vi.waitFor(() => expect(text()).toBe("layout:fixed"));
  });
});

const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } => {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};

describe("errorComponent and pending", () => {
  it("gives a route's errorComponent the NotFound its load threw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    provide([
      route("/", { component: Home }),
      route("/notes/:id", {
        component: () => useRoute("/notes/:id" as never).data as string,
        errorComponent: ({ error }) => (isNotFound(error) ? "no such note" : "failed"),
        load: () => notFound(),
      }),
    ]);
    await go("/notes/1");
    expect(text()).toBe("no such note");
  });

  it("leaves a load that threw to the page on a navigation in the browser, which may not read it", async () => {
    provide([
      route("/", { component: Home }),
      route("/notes/:id", {
        component: () => {
          try {
            return String(useRoute("/notes/:id" as never).data);
          } catch {
            return "offline copy";
          }
        },
        errorComponent: () => "failed",
        load: () => {
          throw new Error("offline");
        },
      }),
    ]);
    await go("/notes/1");
    expect(text()).toBe("offline copy");
  });

  it("keeps a route's error on screen while a navigation away is still pending", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const gate = deferred<void>();
    provide([
      route("/", { component: Home }),
      route("/notes", {
        component: () => {
          throw new Error("broken");
        },
        errorComponent: ({ error }) => `failed: ${(error as Error).message}`,
      }),
      route("/held", { component: () => "held", guard: () => gate.promise }),
    ]);
    await go("/notes");
    await act(async () => {
      void navigation.navigate("/held");
    });
    expect(text()).toBe("failed: broken");
    await act(async () => gate.resolve());
    expect(text()).toBe("held");
  });
});

describe("pendingComponent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it("keeps the previous page until a fast route is ready and skips the skeleton entirely", async () => {
    const gate = deferred<string>();
    const skeleton = vi.fn(() => "loading");
    provide([
      route("/", { component: Home }),
      route("/notes", { component: () => use(gate.promise), pendingComponent: skeleton }),
    ]);
    await act(async () => {
      void navigation.navigate("/notes");
    });
    await advance(80);
    expect(text()).toBe("home");
    await act(async () => gate.resolve("notes"));
    expect(text()).toBe("notes");
    await advance(700);
    expect(skeleton).not.toHaveBeenCalled();
  });

  it("shows the new route's fallback even when its sibling also has one", async () => {
    const gate = deferred<string>();
    provide([
      route("/", { component: Home, pendingComponent: () => "loading home" }),
      route("/notes", { component: () => use(gate.promise), pendingComponent: () => "loading notes" }),
    ]);
    await act(async () => {
      void navigation.navigate("/notes");
    });
    await advance(299);
    expect(text()).toBe("home");
    await advance(1);
    expect(text()).toBe("loading notes");
    await advance(50);
    await act(async () => gate.resolve("notes"));
    await advance(349);
    expect(text()).toBe("loading notes");
    await advance(1);
    expect(text()).toBe("notes");
  });

  it("leaves just the first route's slot empty and inherits both provider times in StrictMode", async () => {
    const gate = deferred<string>();
    const router = createRouter({
      routes: [
        route("/", { component: Layout }, (route) => [
          route("/", { component: () => use(gate.promise), pendingComponent: () => "notes pending" }),
        ]),
      ],
    });
    await act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(RouterProvider, {
            router,
            pendingComponent: () => "app pending",
            pendingMs: 50,
            pendingMinMs: 100,
          }),
        ),
      ),
    );
    await advance(49);
    expect(text()).toBe("layout:");
    await advance(1);
    expect(text()).toBe("layout:notes pending");
    await act(async () => gate.resolve("notes"));
    await advance(99);
    expect(text()).toBe("layout:notes pending");
    await advance(1);
    expect(text()).toBe("layout:notes");
  });

  it("lets a route override the provider's delay and minimum independently", async () => {
    const gate = deferred<string>();
    const router = createRouter({
      routes: [
        route("/", { component: Home }),
        route("/notes", {
          component: () => use(gate.promise),
          pendingComponent: () => "loading",
          pendingMs: 0,
        }),
      ],
    });
    render(createElement(RouterProvider, { router, pendingMs: 1000, pendingMinMs: 10 }));
    await go("/notes");
    expect(text()).toBe("loading");
    await act(async () => gate.resolve("notes"));
    expect(text()).toBe("loading");
    await advance(10);
    expect(text()).toBe("notes");
  });

  it("uses the closest route's timing even when its new layout has a faster fallback", async () => {
    const gate = deferred<string>();
    const router = createRouter({
      routes: [
        route("/", { component: Home }),
        route(
          "/notes",
          {
            component: Layout,
            pendingComponent: () => "layout pending",
            pendingMs: 0,
          },
          (route) => [
            route("/:id", {
              component: () => use(gate.promise),
              pendingComponent: () => "note pending",
              pendingMinMs: 0,
            }),
          ],
        ),
      ],
    });
    render(createElement(RouterProvider, { router, pendingMs: 50, pendingMinMs: 100 }));
    await act(async () => {
      void navigation.navigate("/notes/1");
    });
    await advance(49);
    expect(text()).toBe("home");
    await advance(1);
    expect(text()).toBe("layout:note pending");
    await act(async () => gate.resolve("note"));
    expect(text()).toBe("layout:note");
  });

  it.each([
    { place: "the route's", route: { pendingComponent: () => "loading" }, provider: {} },
    { place: "the provider's", route: {}, provider: { pendingComponent: () => "loading" } },
  ])("waits $place delay and holds its minimum again for each later suspension of a page on screen", async (spec) => {
    const results = new Map<string, ReturnType<typeof deferred<string>>>();
    const resultOf = (q: string): Promise<string> => {
      const result = results.get(q) ?? deferred<string>();
      results.set(q, result);
      return result.promise;
    };
    const Search = (): ReactNode => use(resultOf(String((useRoute("/" as never).search as { q: string }).q)));
    navigation = new FakeNavigation("https://app.test/?q=a");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const router = createRouter({
      routes: [
        route("/", {
          component: Search,
          search: (query) => ({ q: query.get("q") ?? "" }),
          ...spec.route,
        }),
      ],
    });
    await act(async () => root.render(createElement(RouterProvider, { router, ...spec.provider })));
    await advance(300);
    expect(text()).toBe("loading");
    await act(async () => results.get("a")?.resolve("results a"));
    await advance(400);
    expect(text()).toBe("results a");

    // A search value nothing loads from renders at once, so the component reading it suspends outside a transition.
    for (const q of ["b", "c"]) {
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await act(async () => {
        void navigation.navigate(`/?q=${q}`);
      });
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(299);
      expect(text()).not.toContain("loading");
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(1);
      expect(text()).toBe("loading");
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await act(async () => results.get(q)?.resolve(`results ${q}`));
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(399);
      expect(text()).toBe("loading");
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(1);
      expect(text()).toBe(`results ${q}`);
    }
  });

  it.each([
    {
      place: "the route's",
      route: { pendingComponent: (): ReactNode => "loading" },
      provider: { pendingComponent: (): ReactNode => "app loading" },
      around: "layout:",
    },
    { place: "the provider's", route: {}, provider: { pendingComponent: (): ReactNode => "loading" }, around: "" },
  ])("waits $place delay and minimum for each later suspension of a page a navigation showed", async (spec) => {
    // React hides the content a later suspension replaces rather than removing it.
    const visible = (node: Node): string => {
      if (node instanceof HTMLElement && (node.style.display === "none" || node.matches('[aria-live="polite"]'))) {
        return "";
      }
      return node instanceof Text ? node.data : [...node.childNodes].map(visible).join("");
    };
    const text = (): string => visible(container);
    const tabs = [deferred<string>(), deferred<string>()];
    let setTab: (tab: number) => void = () => {};
    const Tabs = (): ReactNode => {
      const [tab, set] = useState(-1);
      setTab = set;
      return tab === -1 ? "start" : use((tabs[tab] as ReturnType<typeof deferred<string>>).promise);
    };
    const router = createRouter({
      routes: [
        route("/", { component: Layout }, (route) => [
          route("/", { component: Home }),
          route("/tabs", { component: Tabs, ...spec.route }),
        ]),
      ],
    });
    await act(async () => root.render(createElement(RouterProvider, { router, ...spec.provider })));
    await go("/tabs");
    expect(text()).toBe("layout:start");

    // A state update of the page's own renders outside a transition, so the page suspends where it is on screen.
    for (const [tab, result] of tabs.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await act(async () => setTab(tab));
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(299);
      expect(text()).toBe(spec.around);
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(1);
      expect(text()).toBe(`${spec.around}loading`);
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await act(async () => result.resolve(`tab ${tab}`));
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(399);
      expect(text()).toBe(`${spec.around}loading`);
      // oxlint-disable-next-line no-await-in-loop -- one suspension after another
      await advance(1);
      expect(text()).toBe(`layout:tab ${tab}`);
    }
  });

  it("does not start timers for a route that renders immediately", () => {
    const timer = vi.spyOn(globalThis, "setTimeout");
    provide([route("/", { component: Home, pendingComponent: () => "loading" })]);
    expect(text()).toBe("home");
    expect(timer).not.toHaveBeenCalled();
  });

  it("shows a route's pendingComponent when the route is new on screen, and keeps a shown route instead", async () => {
    const results = new Map<string, ReturnType<typeof deferred<string>>>();
    const Item = (): ReactNode => use(useRoute("/items/:id" as never).data as Promise<string>);
    provide([
      route("/", { component: Home }),
      route("/items/:id", {
        component: Item,
        pendingComponent: () => "loading",
        pendingMs: 0,
        pendingMinMs: 0,
        load: ({ params }) => {
          const result = deferred<string>();
          results.set((params as { id: string }).id, result);
          return result.promise;
        },
      }),
    ]);
    await act(async () => {
      void navigation.navigate("/items/1");
    });
    expect(text()).toBe("loading");
    await act(async () => results.get("1")?.resolve("item 1"));
    expect(text()).toBe("item 1");
    await act(async () => {
      void navigation.navigate("/items/2");
    });
    await advance(1000);
    expect(text()).toBe("item 1");
    await act(async () => results.get("2")?.resolve("item 2"));
    expect(text()).toBe("item 2");
  });

  it("shows the provider's pendingComponent while the first page's guards run", async () => {
    const gate = deferred<void>();
    const router = createRouter({ routes: [route("/", { component: Home, guard: () => gate.promise })] });
    await act(async () =>
      root.render(
        createElement(RouterProvider, { router, pendingComponent: () => "starting", pendingMs: 10, pendingMinMs: 20 }),
      ),
    );
    expect(text()).toBe("");
    await advance(10);
    expect(text()).toBe("starting");
    await act(async () => gate.resolve());
    await advance(19);
    expect(text()).toBe("starting");
    await advance(1);
    expect(text()).toBe("home");
  });

  it("counts a first-page guard and a suspended route as one wait for the provider", async () => {
    const guard = deferred<void>();
    const data = deferred<string>();
    const router = createRouter({
      routes: [route("/", { guard: () => guard.promise, component: () => use(data.promise) })],
    });
    await act(async () => root.render(createElement(RouterProvider, { router, pendingComponent: () => "starting" })));
    await advance(150);
    await act(async () => guard.resolve());
    await advance(149);
    expect(text()).toBe("");
    await advance(1);
    expect(text()).toBe("starting");
    await act(async () => data.resolve("ready"));
    await advance(399);
    expect(text()).toBe("starting");
    await advance(1);
    expect(text()).toBe("ready");
  });

  it("shows the provider's pendingComponent while the route tree suspends with no route's own closer", async () => {
    let load = (_module: { default: ComponentType }): void => {};
    const Lazy = lazy(() => new Promise<{ default: ComponentType }>((resolve) => (load = resolve)));
    navigation = new FakeNavigation("https://app.test/lazy");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const router = createRouter({ routes: [route("/lazy", { component: Lazy })] });
    await act(async () => root.render(createElement(RouterProvider, { router, pendingComponent: () => "starting" })));
    expect(text()).toBe("");
    await advance(300);
    expect(text()).toBe("starting");
    await advance(500);
    await act(async () => load({ default: () => "lazy" }));
    expect(text()).toBe("lazy");
  });

  it("keeps the shown page and the newest pending location until React has committed the destination", async () => {
    const gate = deferred<void>();
    const Never = lazy(() => new Promise<{ default: ComponentType }>(() => {}));
    const Shell = (): ReactNode =>
      createElement("main", null, `pending:${usePendingLocation()?.pathname ?? "none"} `, createElement(Outlet));
    const router = createRouter({
      routes: [
        route("/", { component: Shell }, (route) => [
          route("/", { component: Home }),
          route("/b", { component: Never }),
          route("/c", { component: () => "c", guard: () => gate.promise }),
        ]),
      ],
    });
    // An app's boundary above the routes, which an urgent render of the suspended route would show.
    render(createElement(Suspense, { fallback: "fallback" }, createElement(RouterProvider, { router })));
    await act(async () => {
      navigation.navigate("/b").finished.catch(() => {});
    });
    expect(text()).toBe("pending:/b home");
    let finished: Promise<unknown> = Promise.resolve();
    await act(async () => {
      finished = navigation.navigate("/c").finished;
    });
    expect(text()).toBe("pending:/c home");
    await act(async () => gate.resolve());
    expect(text()).toBe("pending:none c");
    await expect(finished).resolves.toMatchObject({ url: "https://app.test/c" });
  });
});

describe("announcer", () => {
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame = 0;

  beforeEach(() => {
    frames = new Map();
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      nextFrame += 1;
      frames.set(nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number): void => {
      frames.delete(id);
    });
    document.title = "";
  });

  const flushFrame = (): void => {
    act(() => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) {
        callback(performance.now());
      }
    });
  };

  const region = (): Element | null => container.querySelector('[aria-live="polite"]');
  const announced = (): string | null | undefined => region()?.textContent;

  it("announces the document title in a polite, visually hidden live region after a pathname change", async () => {
    provide();
    expect(region()?.getAttribute("aria-atomic")).toBe("true");
    expect((region() as HTMLElement | null)?.style.position).toBe("absolute");
    document.title = "User 7";
    await go("/users/7");
    flushFrame();
    expect(announced()).toBe("User 7");
  });

  it("announces nothing for the first page under StrictMode, which runs its effects twice", async () => {
    const router = createRouter({ routes: tree() });
    const announce = vi.fn(() => "User 7");
    render(createElement(StrictMode, null, createElement(RouterProvider, { router, announce })));
    flushFrame();
    expect(announced()).toBe("");
    expect(announce).not.toHaveBeenCalled();
    await go("/users/7");
    flushFrame();
    expect(announced()).toBe("User 7");
    expect(announce).toHaveBeenCalledOnce();
  });

  it("falls back to the first h1's text, then to the pathname", async () => {
    provide([
      route("/", { component: Home }),
      route("/about", { component: () => createElement("h1", null, " About us ") }),
      route("/plain", { component: () => "plain" }),
    ]);
    await go("/about");
    flushFrame();
    expect(announced()).toBe("About us");
    await go("/plain");
    flushFrame();
    expect(announced()).toBe("/plain");
  });

  it("announces the h1, then the pathname, instead of a title the app never changes", async () => {
    document.title = "Notes app";
    provide([
      route("/", { component: Home }),
      route("/about", { component: () => createElement("h1", null, "About us") }),
      route("/plain", { component: () => "plain" }),
    ]);
    await go("/about");
    flushFrame();
    expect(announced()).toBe("About us");
    await go("/plain");
    flushFrame();
    expect(announced()).toBe("/plain");
  });

  it("announces the h1 of an open modal, not the first one of the page behind it", async () => {
    const heading = (text: string): ReactNode => createElement("h1", null, text);
    const router = createRouter({
      routes: [
        route("/", { component: Home }),
        route("/notes", { component: () => createElement(Fragment, null, heading("All notes"), heading("Archived")) }),
        route("/notes/:id", { component: () => heading("Note 1") }),
      ],
    });
    const App = (): ReactNode => {
      const { background } = useRouterState();
      return [
        createElement(Routes, { key: "page", view: background ?? undefined }),
        background === null ? null : createElement(Routes, { key: "modal", skipShared: true }),
      ];
    };
    render(createElement(RouterProvider, { router }, createElement(App)));
    await go("/notes");
    flushFrame();
    expect(announced()).toBe("All notes");
    let done: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      done = router.navigate(new URL("https://app.test/notes/1"), { background: true });
    });
    await done;
    flushFrame();
    expect(announced()).toBe("Note 1");
    let finished: Promise<unknown> = Promise.resolve();
    await act(async () => {
      finished = navigation.back().finished;
    });
    await finished;
    flushFrame();
    expect(announced()).toBe("All notes");
  });

  it("announces a title only when it differs from the one before", async () => {
    document.title = "Notes app";
    const Titled =
      (title: string, heading: string): (() => ReactNode) =>
      () => {
        document.title = title;
        return createElement("h1", null, heading);
      };
    provide([
      route("/", { component: Home }),
      route("/a", { component: Titled("Page A", "Heading A") }),
      route("/b", { component: Titled("Page A", "Heading B") }),
      route("/c", { component: Titled("Page C", "Heading C") }),
    ]);
    await go("/a");
    flushFrame();
    expect(announced()).toBe("Page A");
    await go("/b");
    flushFrame();
    expect(announced()).toBe("Heading B");
    await go("/c");
    flushFrame();
    expect(announced()).toBe("Page C");
  });

  it("announces nothing on the first render", () => {
    document.title = "Home";
    provide();
    flushFrame();
    expect(frames.size).toBe(0);
    expect(announced()).toBe("");
  });

  it("announces nothing for a change of search values or fragment, nor while a navigation is pending", async () => {
    const gate = deferred<void>();
    provide([
      route("/", { component: Home }),
      route("/users/:id", { component: () => "user", search: (query) => ({ tab: query.get("tab") ?? "" }) }),
      route("/held", { component: () => "held", guard: () => gate.promise }),
    ]);
    document.title = "User";
    await go("/users/7?tab=a");
    flushFrame();
    expect(announced()).toBe("User");
    document.title = "Changed";
    await go("/users/7?tab=b");
    await go("/users/7?tab=b#top");
    await act(async () => {
      void navigation.navigate("/held");
    });
    expect(frames.size).toBe(0);
    expect(announced()).toBe("User");
  });

  it("renders no live region with announce={false}", () => {
    const router = createRouter({ routes: tree() });
    render(createElement(RouterProvider, { router, announce: false }));
    expect(region()).toBeNull();
  });

  it("announces what a custom function returns", async () => {
    const router = createRouter({ routes: tree() });
    render(createElement(RouterProvider, { router, announce: (state) => `Now at ${state.location?.pathname}` }));
    await go("/users/2");
    flushFrame();
    expect(announced()).toBe("Now at /users/2");
  });

  it("announces the same text twice by clearing it first", async () => {
    const router = createRouter({ routes: tree() });
    render(createElement(RouterProvider, { router, announce: () => "Same" }));
    await go("/users/1");
    flushFrame();
    expect(announced()).toBe("Same");
    await go("/users/2");
    expect(announced()).toBe("");
    flushFrame();
    expect(announced()).toBe("Same");
  });
});

describe("Routes", () => {
  const Shell = (): ReactNode =>
    createElement("section", null, `[${useViewContext("Shell")?.location.pathname}]`, createElement(Outlet));

  const photos = (): AnyRouter =>
    createRouter({
      routes: [
        route("/", { component: Shell }, (route) => [
          route("/", { component: Home }),
          route("/photos/:id", { component: () => `photo ${useViewContext("Photo")?.location.pathname}` }),
        ]),
      ],
    });

  const App = (): ReactNode => {
    const { background } = useRouterState();
    return [
      createElement(Routes, { key: "page", view: background ?? undefined }),
      background === null ? null : createElement(Routes, { key: "modal" }),
    ];
  };

  it("renders the page behind a modal from the background view, each chain read by its own hooks", async () => {
    const router = photos();
    render(createElement(RouterProvider, { router }, createElement(App)));
    expect(text()).toBe("[/]home");
    let done: Promise<boolean> = Promise.resolve(true);
    await act(async () => {
      done = router.navigate(new URL("https://app.test/photos/1"), { background: true });
    });
    await done;
    expect(text()).toBe("[/]home[/photos/1]photo /photos/1");
    let finished: Promise<unknown> = Promise.resolve();
    await act(async () => {
      finished = navigation.back().finished;
    });
    await finished;
    expect(text()).toBe("[/]home");
  });

  describe("skipShared", () => {
    const Modal = (): ReactNode => {
      const { background } = useRouterState();
      return [
        createElement(Routes, { key: "page", view: background ?? undefined }),
        background === null ? null : createElement(Routes, { key: "modal", skipShared: true }),
      ];
    };

    const open = async (router: AnyRouter, url: string): Promise<void> => {
      let done: Promise<boolean> = Promise.resolve(true);
      await act(async () => {
        done = router.navigate(new URL(url), { background: true });
      });
      await done;
    };

    it("renders only the levels the page behind does not, with hooks reading the shared levels", async () => {
      const Preview = (): ReactNode => {
        const shell = useRoute("/" as never);
        const { params } = useRoute("/photos/:id" as never);
        return `preview ${(params as { id: string }).id} in ${String(shell.data)}`;
      };
      const router = createRouter({
        routes: [
          route("/", { component: Shell, load: () => "shell data" }, (route) => [
            route("/", { component: Home }),
            route("/photos/:id", { component: Preview }),
          ]),
        ],
      });
      render(createElement(RouterProvider, { router }, createElement(Modal)));
      await open(router, "https://app.test/photos/1");
      expect(text()).toBe("[/]homepreview 1 in shell data");
    });

    it("renders a shared level again when its params differ from the page behind", async () => {
      const router = createRouter({
        routes: [
          route("/users/:id", { component: Shell }, (route) => [
            route("/", { component: () => `user ${useViewContext("User")?.location.pathname}` }),
            route("/preview", { component: () => "preview" }),
          ]),
        ],
      });
      navigation = new FakeNavigation("https://app.test/users/1");
      vi.stubGlobal("navigation", asNavigation(navigation));
      render(createElement(RouterProvider, { router }, createElement(Modal)));
      await open(router, "https://app.test/users/2/preview");
      expect(text()).toBe("[/users/1]user /users/1[/users/2/preview]preview");
    });

    it("renders the whole chain when there is no page behind, as for a shared link", async () => {
      navigation = new FakeNavigation("https://app.test/photos/1");
      vi.stubGlobal("navigation", asNavigation(navigation));
      render(createElement(RouterProvider, { router: photos() }, createElement(Routes, { skipShared: true })));
      expect(text()).toBe("[/photos/1]photo /photos/1");
    });

    it.each([
      { levels: "the layout", shell: true, notes: false, shown: "[/notes]notes:listshell caught broken" },
      { levels: "the section", shell: false, notes: true, shown: "[/notes]notes:listnotes caught broken" },
      { levels: "both, the closest", shell: true, notes: true, shown: "[/notes]notes:listnotes caught broken" },
      { levels: "neither, the provider", shell: false, notes: false, shown: "app caught broken" },
    ])("catches an error in the preview with the errorComponent of $levels it skipped", async (row) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const caught =
        (by: string) =>
        ({ error }: RouteErrorProps): ReactNode =>
          `${by} caught ${(error as Error).message}`;
      const Notes = (): ReactNode => createElement("div", null, "notes:", createElement(Outlet));
      const router = createRouter({
        routes: [
          route("/", { component: Shell, ...(row.shell ? { errorComponent: caught("shell") } : {}) }, (route) => [
            route("/", { component: Home }),
            route(
              "/notes",
              { component: Notes, ...(row.notes ? { errorComponent: caught("notes") } : {}) },
              (route) => [
                route("/", { component: () => "list" }),
                route("/:id/preview", {
                  component: () => {
                    throw new Error("broken");
                  },
                }),
              ],
            ),
          ]),
        ],
      });
      render(createElement(RouterProvider, { router, errorComponent: caught("app") }, createElement(Modal)));
      await go("/notes");
      await open(router, "https://app.test/notes/1/preview");
      expect(text()).toBe(row.shown);
    });
  });

  it("renders nothing for a null view", () => {
    const router = photos();
    render(createElement(RouterProvider, { router }, createElement(Routes, { view: null })));
    expect(text()).toBe("");
  });

  it("renders the provider's children instead of the default Routes", () => {
    const router = photos();
    render(createElement(RouterProvider, { router }, "custom ", createElement(Routes)));
    expect(text()).toBe("custom [/]home");
  });
});

describe("named Outlet", () => {
  const Frame = (): ReactNode =>
    createElement(
      "div",
      null,
      createElement("aside", null, createElement(Outlet as ComponentType<OutletProps>, { name: "sidebar" })),
      createElement("main", null, createElement(Outlet)),
    );
  const LevelSide = (): ReactNode => `b side at ${useContext(LevelContext)}`;
  const Failed = ({ error }: RouteErrorProps): ReactNode => `failed: ${(error as Error).message}`;

  const sidebars = (): readonly AnyRoute[] => [
    route("/", { component: Frame }, (route) => [
      route("/", { component: Home }),
      route(
        "/a",
        {
          component: Outlet,
          outlets: { sidebar: () => "a side" },
        },
        (route) => [
          route("/", { component: () => "a" }),
          route("/b", { component: () => "b", outlets: { sidebar: LevelSide } }),
        ],
      ),
      route("/c", {
        component: () => "c",
        errorComponent: Failed,
        outlets: {
          sidebar: () => {
            throw new Error("side broke");
          },
        },
      }),
    ]),
  ];

  const aside = (): string => container.querySelector("aside")?.textContent ?? "";

  it("renders nothing when no level provides the slot", () => {
    provide(sidebars());
    expect(aside()).toBe("");
    expect(text()).toBe("home");
  });

  it("renders the slot of the deepest level that provides it, in that level's context", async () => {
    provide(sidebars());
    await go("/a");
    expect(aside()).toBe("a side");
    await go("/a/b");
    expect(aside()).toBe("b side at 2");
    expect(text()).toBe("b side at 2b");
  });

  it("renders the slot inside its level's error boundary", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    provide(sidebars());
    await go("/c");
    expect(aside()).toBe("failed: side broke");
    expect(container.querySelector("main")?.textContent).toBe("c");
  });
});

describe("route components", () => {
  const Failed = ({ error }: RouteErrorProps): ReactNode =>
    `${(error as RouterError).code}: ${(error as RouterError).message}`;
  const renderWith = (
    component: unknown,
    outlets?: Readonly<Record<string, unknown>>,
    errorComponent?: ComponentType<RouteErrorProps>,
  ): void => {
    const Frame = (): ReactNode =>
      createElement(
        Fragment,
        null,
        createElement(Outlet as ComponentType<OutletProps>, { name: "side" }),
        createElement(Outlet),
      );
    const router = createRouter({
      routes: [
        route("/", { component: Frame }, (route) => [
          route("/", { component, ...(outlets ? { outlets } : {}), ...(errorComponent ? { errorComponent } : {}) }),
        ]),
      ],
    });
    render(createElement(RouterProvider, { router, errorComponent: Failed, announce: false }));
  };

  beforeEach(() => {
    // React logs every error a boundary catches.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("renders a function, or an object React renders as a component", () => {
    renderWith(memo(Home), { side: forwardRef(() => "side:") });
    expect(text()).toBe("side:home");
  });

  it.each([
    ["an element", createElement(Home), "must be a component, such as NoteList, not an element, such as <NoteList />."],
    ["a string", "Home", "must be a component, not string."],
    ["null", null, "must be a component, not null."],
    ["a portal", createPortal("away", document.body), "must be a component, not a portal."],
  ])("rejects %s as a component", (_kind, component, message) => {
    renderWith(component);
    expect(text()).toBe(`router.invalid_route: The component of route "/" ${message}`);
  });

  it("rejects an element as an outlet", () => {
    renderWith(Home, { side: createElement(Home) });
    expect(text()).toBe(
      'router.invalid_route: Outlet "side" of route "/" must be a component, such as NoteList, not an element, such as <NoteList />.',
    );
  });

  it.each([
    ["null", null],
    ["false", false],
    ["an empty string", ""],
  ])("rejects %s as an outlet", (_kind, slot) => {
    renderWith(Home, { side: slot });
    expect(text()).toMatch(/^router\.invalid_route: Outlet "side" of route "\/" must be a component, not /);
  });

  const Own = ({ error }: RouteErrorProps): ReactNode => `own ${(error as RouterError).code};`;

  it("rejects a component in the route's own error boundary", () => {
    renderWith(createElement(Home), undefined, Own);
    expect(text()).toBe("own router.invalid_route;");
  });

  it("rejects an outlet in the route's own error boundary, keeping the layout around it", () => {
    renderWith(Home, { side: createElement(Home) }, Own);
    expect(text()).toBe("own router.invalid_route;home");
  });
});

describe("server rendering", () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[QUEUE_NAME];
  });

  // Renders on the server's stream, calling `onShell` with a reader of the HTML written so far, and resolves to the
  // whole page. Without `onShell`, it writes once every boundary has settled, so each is complete in place.
  const renderStream = async (
    node: ReactNode,
    onShell?: (html: () => string) => void,
    nonce?: string,
  ): Promise<string> => {
    const { Writable } = await import("node:stream");
    const { renderToPipeableStream } = await import("react-dom/server");
    return new Promise((resolve, reject) => {
      let html = "";
      const writable = new Writable({
        write(chunk: Buffer, _encoding, callback) {
          html += chunk.toString();
          callback();
        },
      });
      writable.on("finish", () => resolve(html));
      const { pipe } = renderToPipeableStream(node, {
        ...(nonce === undefined ? {} : { nonce }),
        onShellReady() {
          if (onShell !== undefined) {
            pipe(writable);
            onShell(() => html);
          }
        },
        onAllReady() {
          if (onShell === undefined) {
            pipe(writable);
          }
        },
        onShellError: reject,
        onError: () => {},
      });
    });
  };

  // Every entry the router's scripts push, in document order, with each script's attributes.
  const routerScripts = (html: string): { attributes: string; entry: Record<string, unknown> }[] =>
    [...html.matchAll(/<script([^>]*)>(\(self\.__hadar[^<]*)<\/script>/g)].map(([, attributes, body]) => {
      const pushed: string[] = [];
      new Function("self", body ?? "")({ [QUEUE_NAME]: pushed });
      return { attributes: attributes ?? "", entry: JSON.parse(pushed[0] ?? "null") as Record<string, unknown> };
    });

  it("emits the state script before the page, and each streamed load's script once it settles, with the nonce", async () => {
    const notes = deferred<string>();
    const Notes = (): ReactNode => use(useRoute("/notes" as never).data as Promise<string>);
    const router = createRouter({
      routes: [
        route("/", { component: Layout }, (route) => [
          route("/notes", { component: Notes, pendingComponent: () => "loading", load: () => notes.promise }),
        ]),
      ],
    });
    await router.load("https://app.test/notes");
    let written = (): string => "";
    // Inside an element, as in a page's <body>: React 19.3 holds the whole stream while a boundary outside every
    // element is pending.
    const page = renderStream(
      createElement("div", null, createElement(RouterProvider, { router, nonce: "n0nce" })),
      (html) => {
        written = html;
      },
      "n0nce",
    );
    await vi.waitFor(() => expect(written()).toContain("loading"));
    const shell = written();
    expect(routerScripts(shell).map(({ entry }) => entry.t)).toEqual(["state"]);
    expect(shell.indexOf(QUEUE_NAME)).toBeLessThan(shell.indexOf("layout:"));
    notes.resolve("my notes");
    const html = await page;
    const scripts = routerScripts(html);
    expect(scripts.map(({ entry }) => entry.t)).toEqual(["state", "load"]);
    expect(scripts.every(({ attributes }) => attributes.includes('nonce="n0nce"'))).toBe(true);
    expect([...html.matchAll(/<script\b[^>]*>/gi)].every(([tag]) => tag.includes('nonce="n0nce"'))).toBe(true);
    expect(scripts[1]?.entry.result).toEqual({ ok: true, value: '"my notes"' });
    expect(html).toContain("my notes");
  });

  it("streams a failure record for a rejected load, read by a page or by none, without its message", async () => {
    const Notes = (): ReactNode => use(useRoute("/notes" as never).data as Promise<string>);
    const router = createRouter({
      routes: [
        route(
          "/",
          {
            component: Layout,
            load: () => Promise.reject(new Error("layout secret")),
          },
          (route) => [
            route("/notes", {
              component: Notes,
              pendingComponent: () => "loading",
              load: () => Promise.reject(new Error("notes secret")),
            }),
          ],
        ),
      ],
    });
    await router.load("https://app.test/notes");
    const html = await renderStream(createElement(RouterProvider, { router }));
    const scripts = routerScripts(html);
    const loads = scripts.filter(({ entry }) => entry.t === "load");
    expect(loads.map(({ entry }) => (entry.result as { ok: boolean }).ok)).toEqual([false, false]);
    // React's development build writes the page's own error into its markup; the router's scripts never do.
    expect(JSON.stringify(scripts)).not.toContain("secret");
  });

  it("hydrates the server's markup without a mismatch, running no guard or load and keeping the scripts", async () => {
    const calls: string[] = [];
    const Notes = (): ReactNode => use(useRoute("/notes" as never).data as Promise<string>);
    const routes = (): readonly AnyRoute[] => [
      route(
        "/",
        {
          component: Layout,
          load: () => {
            calls.push("layout");
            return "frame";
          },
          guard: () => {
            calls.push("guard");
          },
        },
        (route) => [
          route("/", { component: Home }),
          route("/notes", {
            component: Notes,
            pendingComponent: () => "loading",
            load: async () => {
              calls.push("notes");
              return "my notes";
            },
          }),
        ],
      ),
    ];
    const server = createRouter({ routes: routes() });
    await server.load("https://app.test/notes");
    // The whole page at once: jsdom's document is never "loading", and React 19 client-renders a boundary that is
    // still pending when it hydrates in a loaded document.
    const html = await renderStream(createElement("div", null, createElement(RouterProvider, { router: server })));
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    // As the browser runs the scripts while it parses the page.
    for (const script of host.querySelectorAll("script")) {
      if (script.textContent?.includes(QUEUE_NAME) === true) {
        new Function(script.textContent)();
      }
    }
    const scripts = [...host.querySelectorAll("script")];
    calls.length = 0;
    navigation = new FakeNavigation("https://app.test/notes");
    vi.stubGlobal("navigation", asNavigation(navigation));
    const client = createRouter({ routes: routes() });
    const onRecoverableError = vi.fn();
    const errors = vi.spyOn(console, "error");
    let hydrated: Root | undefined;
    await act(async () => {
      hydrated = hydrateRoot(host, createElement("div", null, createElement(RouterProvider, { router: client })), {
        onRecoverableError,
      });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    // Rendering on the server and hydrating in one test shares React's contexts between two renderers, which React
    // warns about; a browser never runs both.
    expect(errors.mock.calls.filter(([message]) => !String(message).includes("multiple renderers"))).toEqual([]);
    expect(calls).toEqual([]);
    expect(host.textContent).toContain("layout:my notes");
    expect([...host.querySelectorAll("script")]).toEqual(scripts);
    let finished: Promise<unknown> = Promise.resolve();
    await act(async () => {
      finished = navigation.navigate("/").finished;
    });
    await finished;
    expect(host.textContent).toContain("layout:home");
    // The server's script nodes, untouched, and no copy of them.
    expect([...host.querySelectorAll("script")]).toEqual(scripts);
    expect(scripts.every((script) => script.isConnected)).toBe(true);
    act(() => hydrated?.unmount());
    host.remove();
  });
});

// @vitest-environment jsdom
import { act, Component, createElement, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asNavigation, FakeNavigation } from "./memory-navigation";
import { lazyRoute, Outlet, RouterProvider, useRoute } from "./react";
import type { LazyRoute, RouteErrorProps } from "./react";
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
      route(
        "/",
        {
          component: () => createElement(ErrorBoundary, null, createElement(Outlet)),
        },
        (route) => [route("/", { component: Home }), route("/a", failing()), route("/b", failing())],
      ),
    ]);
    await act(async () => {
      void navigation.navigate("/a");
    });
    expect(text()).toBe("home");
    expect(sessionStorage.getItem("hadar:reloaded")).not.toBeNull();
    // Had the reload not fixed it, the next failure reaches the error boundary instead of reloading again.
    await act(async () => {
      void navigation.navigate("/b");
    });
    expect(text()).toBe("error Error: missing chunk");
    expect(reportError).toHaveBeenCalledWith(new Error("missing chunk"));
  });

  it("reports a module whose default export is not a component, without reloading the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    provide([
      route("/", { component: () => createElement(ErrorBoundary, null, createElement(Outlet)) }, (route) => [
        route("/", { component: Home }),
        route(
          "/a",
          lazyRoute(async () => ({ default: createElement(Home) })),
        ),
      ]),
    ]);
    await go("/a");
    expect(text()).toBe(
      "error RouterError: The default export of a lazyRoute module must be a component, such as NoteList, not an element, such as <NoteList />.",
    );
    expect(sessionStorage.getItem("hadar:reloaded")).toBeNull();
  });

  const failAt = async (): Promise<void> => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    provide([
      route(
        "/",
        {
          component: () => createElement(ErrorBoundary, null, createElement(Outlet)),
        },
        (route) => [
          route("/", { component: Home }),
          route(
            "/a",
            lazyRoute(() => Promise.reject(new Error("missing chunk"))),
          ),
        ],
      ),
    ]);
    await act(async () => {
      void navigation.navigate("/a");
    });
  };

  it("does not reload again in the page a reload opened, however long after it started", async () => {
    // The previous page reloaded five seconds before this one started; this import fails twenty seconds in.
    const marker = String(performance.timeOrigin - 5000);
    sessionStorage.setItem("hadar:reloaded", marker);
    vi.spyOn(Date, "now").mockReturnValue(performance.timeOrigin + 20_000);
    await failAt();
    expect(text()).toBe("error Error: missing chunk");
    expect(sessionStorage.getItem("hadar:reloaded")).toBe(marker);
  });

  it("reloads in a page opened long after an earlier reload", async () => {
    sessionStorage.setItem("hadar:reloaded", String(performance.timeOrigin - 60_000));
    await failAt();
    expect(text()).toBe("home");
    expect(Number(sessionStorage.getItem("hadar:reloaded"))).toBeGreaterThan(performance.timeOrigin);
  });

  it("does not reload while the browser is offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await failAt();
    expect(text()).toBe("error Error: missing chunk");
    expect(sessionStorage.getItem("hadar:reloaded")).toBeNull();
  });

  describe("after an import that failed offline", () => {
    const Failed = ({ retry }: RouteErrorProps): ReactNode =>
      createElement("button", { onClick: () => void retry() }, "failed");

    // The first import fails while the browser is offline, so the page shows the error instead of reloading.
    const failOffline = async (): Promise<ReturnType<typeof vi.fn>> => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
      const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      const importer = vi.fn(async (): Promise<{ default: ComponentType }> => {
        if (!navigator.onLine) {
          throw new TypeError("Failed to fetch dynamically imported module");
        }
        return { default: () => "settings" };
      });
      provide([
        route("/", { component: Home }),
        route("/settings", { ...lazyRoute(importer), errorComponent: Failed }),
      ]);
      await act(async () => {
        void navigation.navigate("/settings");
      });
      expect(text()).toBe("failed");
      // Once: the navigation's preload and the component share the import, and rendering never starts another.
      expect(importer).toHaveBeenCalledTimes(1);
      online.mockReturnValue(true);
      return importer;
    };

    it("imports again and renders the page on retry", async () => {
      const importer = await failOffline();
      await act(async () => container.querySelector("button")?.click());
      expect(text()).toBe("settings");
      expect(importer).toHaveBeenCalledTimes(2);
      expect(sessionStorage.getItem("hadar:reloaded")).toBeNull();
    });

    it("imports again and renders the page when a later navigation returns to it", async () => {
      await failOffline();
      await go("/");
      expect(text()).toBe("home");
      await go("/settings");
      expect(text()).toBe("settings");
    });
  });
});

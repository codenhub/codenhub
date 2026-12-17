// @vitest-environment jsdom
import { act, createElement, type ReactNode, use } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMemoryNavigation } from "./memory-navigation";
import { Outlet, RouterProvider, useRoute } from "./react";
import { createRouter, route } from "./router";
import { createTestNavigation } from "./testing";
import type { AnyRoute } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const User = (): ReactNode => {
  const { params } = useRoute("/users/:id");
  return `user ${params.id}`;
};

// A plain anchor: the navigation follows clicks on it, as a browser would.
const Home = (): ReactNode => createElement("a", { href: "/users/7" }, "to seven");

const routes = (guard?: () => Promise<void>): readonly AnyRoute[] => [
  route("/", { component: Home }),
  route("/users/:id", { component: User, ...(guard === undefined ? {} : { guard }) }),
  route("/other", { component: () => "other", action: () => "done" }),
];

const mount = (navigation: ReturnType<typeof createTestNavigation>, tree = routes()): void => {
  const router = createRouter({ routes: tree, navigation });
  act(() => root.render(createElement(RouterProvider, { router, announce: false })));
};

// A call of `console.error` that React makes about `act`.
const actWarnings = (spy: { mock: { calls: unknown[][] } }): unknown[][] =>
  spy.mock.calls.filter((call) => String(call[0]).includes("act("));

describe("createTestNavigation", () => {
  it("flushes a router reload before its promise resolves", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const navigation = createTestNavigation("/");
    let loads = 0;
    const router = createRouter({
      navigation,
      routes: [route("/", { component: () => String(useRoute("/").data), load: () => ++loads })],
    });
    act(() => root.render(createElement(RouterProvider, { router, announce: false })));
    expect(container.textContent).toBe("1");
    await expect(router.reload()).resolves.toBe(true);
    expect(container.textContent).toBe("2");
    expect(actWarnings(error)).toEqual([]);
  });

  it("finishes after React has rendered, with no act around the wait", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const navigation = createTestNavigation("/users/42");
    mount(navigation);
    expect(container.textContent).toBe("user 42");
    const result = navigation.navigate("/users/7");
    await result.finished;
    expect(container.textContent).toBe("user 7");
    expect(actWarnings(error)).toEqual([]);
  });

  it("starts at an absolute URL or a path on localhost, like the core's", () => {
    expect(createTestNavigation().currentEntry?.url).toBe("http://localhost/");
    expect(createTestNavigation("/a?b=1").currentEntry?.url).toBe("http://localhost/a?b=1");
    expect(createTestNavigation("https://app.test/x").currentEntry?.url).toBe("https://app.test/x");
  });

  it("passes committed through as the navigation's own promise", async () => {
    const navigation = createTestNavigation("/");
    const raw = createMemoryNavigation("/");
    mount(navigation);
    const result = navigation.navigate("/other");
    expect(result.committed).toBeInstanceOf(Promise);
    await expect(result.committed).resolves.toMatchObject({ url: "http://localhost/other" });
    await expect(result.finished).resolves.toMatchObject({ url: "http://localhost/other" });
    // The shape is the core's.
    expect(Object.keys(raw.navigate("/x")).sort()).toEqual(Object.keys(result).sort());
  });

  it("rejects finished for a navigation that a newer one cancelled, without an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const navigation = createTestNavigation("/");
    const slow = Promise.withResolvers<void>();
    mount(
      navigation,
      routes(() => slow.promise),
    );
    const first = navigation.navigate("/users/1");
    const second = navigation.navigate("/other");
    await expect(first.finished).rejects.toMatchObject({ name: "AbortError" });
    await second.finished;
    expect(container.textContent).toBe("other");
    // A navigation whose result nobody reads must not fail the test run either.
    void navigation.navigate("/users/2");
    void navigation.navigate("/other");
    slow.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("waits for a guard that is delayed, and renders once it answers", async () => {
    // What settles after the operation started is outside its `act`, which React reports and still renders.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const gate = Promise.withResolvers<void>();
    const navigation = createTestNavigation("/");
    mount(
      navigation,
      routes(() => gate.promise),
    );
    const result = navigation.navigate("/users/9");
    // Still on the old page while the guard has not answered.
    expect(container.textContent).toBe("to seven");
    gate.resolve();
    await result.finished;
    expect(container.textContent).toBe("user 9");
  });

  it("wraps a link click that the navigation follows", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const navigation = createTestNavigation("/");
    mount(navigation);
    container.querySelector("a")?.click();
    await vi.waitFor(() => expect(container.textContent).toBe("user 7"));
    expect(navigation.currentEntry?.url).toBe("http://localhost/users/7");
    expect(actWarnings(error)).toEqual([]);
  });

  it("wraps back, forward, traverseTo, and submit once each", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const navigation = createTestNavigation("/users/1");
    mount(navigation);
    await navigation.navigate("/users/2").finished;
    expect(container.textContent).toBe("user 2");
    await navigation.back().finished;
    expect(container.textContent).toBe("user 1");
    await navigation.forward().finished;
    expect(container.textContent).toBe("user 2");
    const first = navigation.entries()[0]?.key ?? "";
    await navigation.traverseTo(first).finished;
    expect(container.textContent).toBe("user 1");

    let submitted: FormData | null = null;
    navigation.addEventListener("navigate", (event) => {
      submitted = (event as NavigateEvent).formData;
    });
    const data = new FormData();
    data.set("name", "x");
    await expect(navigation.submit("/other", data).finished).resolves.toBeDefined();
    expect(submitted).toBe(data);
    expect(actWarnings(error)).toEqual([]);
  });

  it("throws what the navigation throws, synchronously", () => {
    const navigation = createTestNavigation("/");
    expect(() => navigation.navigate("http://[bad")).toThrow(TypeError);
  });

  // The pattern docs/react.md "Testing one component" shows: the component's own full pattern declared as the
  // only route, with a `load` that answers from memory. A page that suspends on `use()` inside a synchronous
  // `act` is never retried once that `act` ends (React 19.3), so the first render is awaited in an async one.
  it("renders one component under a one-route router whose load answers from memory", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const UserCard = (): ReactNode => `user ${use(useRoute("/users/:id").data as unknown as Promise<string>)}`;
    const router = createRouter({
      routes: [route("/users/:id", { component: UserCard, load: async ({ params }) => `name ${params.id}` })],
      navigation: createTestNavigation("/users/42"),
    });
    await act(async () => root.render(createElement(RouterProvider, { router, announce: false })));
    expect(container.textContent).toBe("user name 42");
    expect(actWarnings(error)).toEqual([]);
  });

  it("renders nested layouts through the same entry", async () => {
    const navigation = createTestNavigation("/a");
    const router = createRouter({
      routes: [
        route(
          "/",
          {
            component: () => createElement("main", null, "layout:", createElement(Outlet)),
          },
          (route) => [route("/a", { component: () => "a" }), route("/b", { component: () => "b" })],
        ),
      ],
      navigation,
    });
    act(() => root.render(createElement(RouterProvider, { router, announce: false })));
    expect(container.textContent).toBe("layout:a");
    await navigation.navigate("/b").finished;
    expect(container.textContent).toBe("layout:b");
  });

  // What Testing Library's `fireEvent.click` does: dispatch the click inside a synchronous `act`.
  const click = (element: Element | null): void => {
    act(() => {
      element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  };

  // Every call of `console.error`, so a warning about overlapping `act` scopes shows too.
  const errors = (spy: { mock: { calls: unknown[][] } }): string[] => spy.mock.calls.map((call) => String(call[0]));

  describe("inside the test's own act", () => {
    it("follows a link clicked in a synchronous act, as fireEvent.click does", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const navigation = createTestNavigation("/");
      mount(navigation);
      click(container.querySelector("a"));
      await vi.waitFor(() => expect(container.textContent).toBe("user 7"));
      await navigation.navigate("/users/3").finished;
      expect(container.textContent).toBe("user 3");
      expect(errors(error)).toEqual([]);
    });

    it("follows a link clicked in an asynchronous act", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const navigation = createTestNavigation("/");
      mount(navigation);
      await act(async () => {
        (container.querySelector("a") as HTMLElement).click();
      });
      expect(container.textContent).toBe("user 7");
      await navigation.navigate("/users/3").finished;
      expect(container.textContent).toBe("user 3");
      expect(errors(error)).toEqual([]);
    });

    it("navigates from an onClick handler run in a synchronous act", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const navigation = createTestNavigation("/");
      const Button = (): ReactNode =>
        createElement("button", { onClick: () => void navigation.navigate("/users/5") }, "go");
      mount(navigation, [route("/", { component: Button }), ...routes().slice(1)]);
      click(container.querySelector("button"));
      await vi.waitFor(() => expect(container.textContent).toBe("user 5"));
      await navigation.navigate("/users/3").finished;
      expect(container.textContent).toBe("user 3");
      expect(errors(error)).toEqual([]);
    });

    it("leaves later tests in the file rendering", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const navigation = createTestNavigation("/users/1");
      mount(navigation);
      expect(container.textContent).toBe("user 1");
      await navigation.navigate("/users/2").finished;
      expect(container.textContent).toBe("user 2");
      expect(errors(error)).toEqual([]);
    });
  });
});

// @vitest-environment jsdom
import { act, createElement, Fragment, StrictMode, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Outlet, RouterProvider, Routes, useRouterState, useScrollRestoration, type RoutesProps } from "./react";
import { createRouter, route } from "./router";
import { createTestNavigation } from "./testing";
import type { AnyRoute, AnyRouter } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STORAGE_KEY = "@codenhub/router:scroll";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const Pane = ({ id }: { readonly id: string }): ReactNode => {
  const ref = useScrollRestoration(id);
  return createElement("div", { ref, "data-pane": id });
};

// The pane lives in the layout, so one element stays mounted across pages.
const layout = (): ReactNode => createElement("main", null, createElement(Pane, { id: "main" }), createElement(Outlet));

const tree = (extra: readonly AnyRoute[] = [], guard?: () => Promise<void>): readonly AnyRoute[] => [
  route("/", {
    component: layout,
    children: (route) => [
      route("/a", { component: () => "a" }),
      route("/b", { component: () => "b", ...(guard === undefined ? {} : { guard }) }),
      route("/c", { component: () => "c" }),
    ],
  }),
  ...extra,
];

interface Mounted {
  readonly navigation: ReturnType<typeof createTestNavigation>;
  readonly router: AnyRouter;
}

const mount = (url: string, routes: readonly AnyRoute[] = tree()): Mounted => {
  const navigation = createTestNavigation(url);
  const router = createRouter({ routes, navigation });
  act(() => root.render(createElement(RouterProvider, { router })));
  return { navigation, router };
};

const pane = (id = "main"): HTMLElement => {
  const element = container.querySelector<HTMLElement>(`[data-pane="${id}"]`);
  if (element === null) {
    throw new Error(`No pane ${id}.`);
  }
  return element;
};

const stored = (): Record<string, [number, number]> =>
  JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Record<string, [number, number]>;

const hide = (): void => {
  window.dispatchEvent(new Event("pagehide"));
};

describe("useScrollRestoration", () => {
  it("keeps the background pane on its own entry while a modal is open, including under StrictMode", async () => {
    const Views = (): ReactNode => {
      const { background } = useRouterState();
      return createElement(
        Fragment,
        null,
        createElement<RoutesProps>(Routes, { view: background ?? undefined }),
        background && createElement(Routes),
      );
    };
    const navigation = createTestNavigation("/a");
    const router = createRouter({
      navigation,
      routes: [
        route("/a", { component: () => createElement(Pane, { id: "page" }) }),
        route("/modal", { component: () => "modal" }),
      ],
    });
    act(() => {
      root.render(createElement(StrictMode, null, createElement(RouterProvider, { router }, createElement(Views))));
    });
    pane("page").scrollTop = 100;
    await router.navigate("/modal", { background: true });
    expect(pane("page").scrollTop).toBe(100);
    pane("page").scrollTop = 130;
    hide();
    expect(Object.values(stored())).toEqual([[0, 130]]);
    await navigation.back().finished;
    expect(pane("page").scrollTop).toBe(130);
  });

  it("restores the position of an entry on Back and Forward, by its key", async () => {
    const { navigation } = mount("/a");
    pane().scrollTop = 120;
    await navigation.navigate("/b").finished;
    pane().scrollTop = 40;
    await navigation.navigate("/c").finished;
    expect(pane().scrollTop).toBe(0);
    await navigation.back().finished;
    expect(pane().scrollTop).toBe(40);
    await navigation.back().finished;
    expect(pane().scrollTop).toBe(120);
    await navigation.forward().finished;
    expect(pane().scrollTop).toBe(40);
  });

  it("restores the horizontal position too", async () => {
    const { navigation } = mount("/a");
    pane().scrollLeft = 33;
    pane().scrollTop = 7;
    await navigation.navigate("/b").finished;
    await navigation.back().finished;
    expect([pane().scrollLeft, pane().scrollTop]).toEqual([33, 7]);
  });

  it("saves when a navigation starts, not when it commits", async () => {
    const gate = Promise.withResolvers<void>();
    const { navigation, router } = mount(
      "/a",
      tree([], () => gate.promise),
    );
    pane().scrollTop = 120;
    const result = navigation.navigate("/b");
    await vi.waitFor(() => expect(router.getState().pending).not.toBeNull());
    // Scrolling while the guard answers is not what the entry showed when the user left it.
    pane().scrollTop = 50;
    gate.resolve();
    await result.finished;
    await navigation.back().finished;
    expect(pane().scrollTop).toBe(120);
  });

  it("resets to the top on a new pathname", async () => {
    const { navigation } = mount("/a");
    pane().scrollTop = 120;
    await navigation.navigate("/b").finished;
    expect(pane().scrollTop).toBe(0);
  });

  it("keeps the position on a push that changes only the query", async () => {
    const { navigation } = mount("/a");
    pane().scrollTop = 120;
    await navigation.navigate("/a?q=1").finished;
    expect(navigation.currentEntry?.url).toBe("http://localhost/a?q=1");
    expect(pane().scrollTop).toBe(120);
    // Back to the entry before it, which saved the same position.
    await navigation.back().finished;
    expect(pane().scrollTop).toBe(120);
  });

  it("keeps the position on a replace that changes only the query", async () => {
    const { navigation } = mount("/a");
    pane().scrollTop = 120;
    await navigation.navigate("/a?q=1", { history: "replace" }).finished;
    expect(pane().scrollTop).toBe(120);
  });

  it("resets on a replace that changes the pathname, and forgets what that entry held", async () => {
    const { navigation } = mount("/a");
    pane().scrollTop = 80;
    await navigation.navigate("/b", { history: "replace" }).finished;
    expect(pane().scrollTop).toBe(0);
    hide();
    expect(Object.values(stored())).toEqual([[0, 0]]);
  });

  it("resets a pane mounted by a different page when replace keeps the same entry key", async () => {
    const { navigation } = mount("/a", [
      route("/a", { component: () => createElement(Pane, { id: "page" }) }),
      route("/b", { component: () => createElement(Pane, { id: "page" }) }),
    ]);
    pane("page").scrollTop = 80;
    await navigation.navigate("/b", { history: "replace" }).finished;
    expect(pane("page").scrollTop).toBe(0);
  });

  it("restores into an element that mounts after the page committed, as on Back to a page with the pane", async () => {
    const Page = (): ReactNode => createElement(Pane, { id: "page" });
    const { navigation } = mount("/a", [route("/a", { component: Page }), route("/b", { component: () => "b" })]);
    pane("page").scrollTop = 90;
    await navigation.navigate("/b").finished;
    expect(container.querySelector("[data-pane]")).toBeNull();
    await navigation.back().finished;
    expect(pane("page").scrollTop).toBe(90);
  });

  it("restores a pane that appears later on the same entry", async () => {
    let show: (value: boolean) => void = () => {};
    const Later = (): ReactNode => {
      const [shown, setShown] = useState(false);
      show = setShown;
      return shown ? createElement(Pane, { id: "late" }) : null;
    };
    const { navigation } = mount("/a", [route("/a", { component: Later }), route("/b", { component: () => "b" })]);
    act(() => show(true));
    pane("late").scrollTop = 25;
    await navigation.navigate("/b").finished;
    act(() => show(false));
    await navigation.back().finished;
    act(() => show(true));
    expect(pane("late").scrollTop).toBe(25);
  });

  it("scrolls each pane by its own id", async () => {
    const Two = (): ReactNode =>
      createElement("div", null, createElement(Pane, { id: "one" }), createElement(Pane, { id: "two" }));
    const { navigation } = mount("/a", [route("/a", { component: Two }), route("/b", { component: () => "b" })]);
    pane("one").scrollTop = 10;
    pane("two").scrollTop = 20;
    await navigation.navigate("/b").finished;
    await navigation.back().finished;
    expect([pane("one").scrollTop, pane("two").scrollTop]).toEqual([10, 20]);
  });

  describe("sessionStorage", () => {
    it("is written on pagehide and read by the next document", async () => {
      const first = mount("/a");
      pane().scrollTop = 77;
      expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
      hide();
      const entry = first.navigation.currentEntry?.key;
      expect(entry).toBeDefined();
      expect(Object.values(stored())).toEqual([[0, 77]]);
      act(() => root.unmount());

      // A reloaded document: a new router over the entry with the same key.
      root = createRoot(container);
      mount("/a");
      expect(pane().scrollTop).toBe(77);
    });

    it("falls back to memory when storage throws", async () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new DOMException("denied", "SecurityError");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("denied", "SecurityError");
      });
      const { navigation } = mount("/a");
      pane().scrollTop = 120;
      await navigation.navigate("/b").finished;
      hide();
      await navigation.back().finished;
      expect(pane().scrollTop).toBe(120);
    });

    it("ignores stored data that is not a map of positions", () => {
      sessionStorage.setItem(STORAGE_KEY, '{"[\\"0\\",\\"main\\"]":"x","bad":[1],"[\\"0\\",\\"other\\"]":[1,2]}');
      mount("/a");
      expect(pane().scrollTop).toBe(0);
    });

    it("keeps the newest 200 positions", () => {
      const Many = (): ReactNode =>
        createElement(
          "div",
          null,
          Array.from({ length: 250 }, (_, index) => createElement(Pane, { id: `p${index}`, key: index })),
        );
      mount("/a", [route("/a", { component: Many })]);
      for (let index = 0; index < 250; index += 1) {
        pane(`p${index}`).scrollTop = index + 1;
      }
      hide();
      const saved = Object.entries(stored());
      expect(saved).toHaveLength(200);
      expect(saved.map(([key]) => (JSON.parse(key) as [string, string])[1])).toEqual(
        Array.from({ length: 200 }, (_, index) => `p${index + 50}`),
      );
    });

    it("never stores under the empty key of a location that is not an entry", () => {
      const router = createRouter({ routes: tree() });
      act(() => root.render(createElement(RouterProvider, { router })));
      hide();
      expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    });
  });

  it("warns once about a second element with the same id, and the last one registered wins", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const Twin = (): ReactNode =>
      createElement("div", null, createElement(Pane, { id: "twin" }), createElement(Pane, { id: "twin" }));
    mount("/a", [route("/a", { component: Twin })]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('"twin"');
    const [first, second] = container.querySelectorAll<HTMLElement>('[data-pane="twin"]');
    first!.scrollTop = 5;
    second!.scrollTop = 9;
    hide();
    expect(Object.values(stored())).toEqual([[0, 9]]);
  });

  it("throws outside RouterProvider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => act(() => root.render(createElement(Pane, { id: "x" })))).toThrow(/RouterProvider/);
  });
});

// @vitest-environment jsdom
import { act, createElement, Fragment, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asNavigation, FakeNavigation } from "./memory-navigation";
import { Link, Outlet, RouterProvider, useRoute, useRouterState } from "./react";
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
          routes: [route("/", { component: Page, children: () => router.routes as AnyRoute[] })],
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

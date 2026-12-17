// @vitest-environment jsdom
import {
  act,
  createElement,
  createRef,
  Fragment,
  Profiler,
  use,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { URLS } from "./internal";
import { asNavigation, FakeNavigation } from "./memory-navigation";
import { createLink, Link, Outlet, RouterProvider, useLinkProps, useRoute, useRouterState } from "./react";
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

// These tests provide different routes from the playground registered in this TypeScript project.
const TestLink = Link as ComponentType<Record<string, unknown>>;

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

  const linkTo = (props: Record<string, unknown>, followLinks = false): void => {
    const router = createRouter({ routes: tree(), basePath: "/app" });
    navigation = new FakeNavigation("https://app.test/app/users/1", { followLinks });
    vi.stubGlobal("navigation", asNavigation(navigation));
    const Page = (): ReactNode => createElement(TestLink, props, "go");
    render(
      createElement(RouterProvider, {
        router: createRouter({
          routes: [route("/", { component: Page }, () => router.routes as AnyRoute[])],
          basePath: "/app",
        }),
      }),
    );
  };

  it("preloads the routes it leads to once per href when pointed at or focused, calling the user's handlers too", () => {
    const preload = vi.fn();
    const onFocus = vi.fn();
    const Page = (): ReactNode => createElement(TestLink, { to: "/users/:id", params: { id: "2" }, onFocus }, "go");
    render(
      createElement(RouterProvider, {
        router: createRouter({ routes: [route("/", { component: Page }), route("/users/:id", { preload })] }),
      }),
    );
    const link = container.querySelector("a");
    act(() => {
      link?.dispatchEvent(new Event("touchstart"));
      link?.focus();
    });
    expect(onFocus).toHaveBeenCalledOnce();
    return vi.waitFor(() => {
      expect(preload).toHaveBeenCalledOnce();
      expect(preload).toHaveBeenCalledWith(expect.objectContaining({ params: { id: "2" } }));
    });
  });

  it("preloads a link that stays on screen again on each page, since the router drops preloads on a page change", async () => {
    const preload = vi.fn();
    const Nav = (): ReactNode =>
      createElement(
        "nav",
        null,
        createElement(TestLink, { to: "/users/:id", params: { id: "2" } }, "go"),
        createElement(Outlet),
      );
    render(
      createElement(RouterProvider, {
        router: createRouter({
          routes: [
            route("/", { component: Nav }, (route) => [route("/"), route("/about"), route("/users/:id", { preload })]),
          ],
        }),
        announce: false,
      }),
    );
    const focus = (): void =>
      act(() => {
        container.querySelector("a")?.blur();
        container.querySelector("a")?.focus();
      });
    focus();
    focus();
    await vi.waitFor(() => expect(preload).toHaveBeenCalledOnce());
    await go("/about");
    focus();
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(2));
  });

  it("does not preload or mark pending a link the router leaves to the browser", async () => {
    const preload = vi.fn();
    const load = vi.fn();
    const control = vi.fn();
    const Page = (): ReactNode => [
      createElement(TestLink, { key: "csv", to: "/api/export.csv" }, "export"),
      createElement(TestLink, { key: "user", to: "/users/:id", params: { id: "2" } }, "user"),
    ];
    render(
      createElement(RouterProvider, {
        router: createRouter({
          routes: [
            route("/", { component: Page }),
            route("/users/:id", { preload: control }),
            route("/*", { notFound: true, preload, load }),
          ],
        }),
      }),
    );
    const [csv, user] = container.querySelectorAll("a");
    act(() => {
      csv?.focus();
      user?.focus();
    });
    await vi.waitFor(() => expect(control).toHaveBeenCalledOnce());
    expect(preload).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    // Any pending mark, even one removed before the navigation settles.
    const marked: (string | null)[] = [];
    const observer = new MutationObserver((records) => marked.push(...records.map((record) => record.attributeName)));
    if (csv) {
      observer.observe(csv, { attributes: true });
    }
    await act(async () => {
      void navigation.navigate("/api/export.csv");
    });
    observer.disconnect();
    expect(navigation.loads).toEqual(["https://app.test/api/export.csv"]);
    expect(marked).not.toContain("data-pending");
    expect(csv?.hasAttribute("data-pending")).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("preloads for a mouse only once it rests on the link", () => {
    vi.useFakeTimers();
    try {
      const preload = vi.fn();
      const Page = (): ReactNode => createElement(TestLink, { to: "/users/:id", params: { id: "2" } }, "go");
      render(
        createElement(RouterProvider, {
          router: createRouter({ routes: [route("/", { component: Page }), route("/users/:id", { preload })] }),
        }),
      );
      const link = container.querySelector("a");
      const pointer = (type: string, relatedTarget: Element | null): MouseEvent =>
        Object.assign(new MouseEvent(type, { bubbles: true, relatedTarget }), { pointerType: "mouse" });
      act(() => {
        link?.dispatchEvent(pointer("pointerenter", document.body));
        vi.advanceTimersByTime(30);
        link?.dispatchEvent(pointer("pointerleave", document.body));
        vi.advanceTimersByTime(100);
      });
      expect(preload).not.toHaveBeenCalled();
      act(() => {
        link?.dispatchEvent(pointer("pointerenter", document.body));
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
      return createElement(TestLink, { to: "/users/:id", params: { id }, search: { tab: "posts" } }, "go");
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
    const Page = (): ReactNode => createElement(TestLink, { to: "/" }, "home");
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
        ].map((props, index) => createElement(TestLink, { key: index, ...props })),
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
    const Page = (): ReactNode => createElement(TestLink, { to: "/tags/:tag", params: { tag: "a:b" } }, "tag");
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
        createElement(TestLink, {
          key: "one",
          to: "/files/:name",
          params: { name: "a/b" },
        }),
        createElement(TestLink, {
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
          createElement(TestLink, {
            key: tab,
            to: "/users/:id",
            params: { id: "7" },
            search: { tab },
          }),
        ),
        createElement(TestLink, {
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
        createElement(TestLink, { key: "a", to: "/list", search: { q: "a" } }),
        createElement(TestLink, { key: "b", to: "/list", search: { q: "b" } }),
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
    linkTo({ to: "/", onClick }, true);
    click();
    expect(onClick).toHaveBeenCalledOnce();
    // The fake follows the click as a browser does; the router intercepts the navigation it starts.
    expect(navigation.currentEntry.url).toBe("https://app.test/app");
    expect(navigation.interceptions.map((item) => item.url)).toEqual(["https://app.test/app"]);
  });

  it("navigates with replace and state on a plain click", () => {
    linkTo({ to: "/", replace: true, state: { a: 1 } });
    const navigate = vi.spyOn(navigation, "navigate");
    expect(click()).toBe(true);
    expect(navigate).toHaveBeenCalledWith("/app", expect.objectContaining({ history: "replace", state: { a: 1 } }));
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

  it("merges the custom anchor's ref and honors its click handler", () => {
    const ref = createRef<HTMLAnchorElement>();
    const Custom = (): ReactNode =>
      createElement("a", useLinkProps("/form", { ref, replace: true, onClick: (event) => event.preventDefault() }));
    const router = provide([route("/", { component: Custom }), route("/form")]);
    const navigate = vi.spyOn(router, "navigate");
    const preload = vi.spyOn(router, "preload");
    expect(ref.current?.getAttribute("href")).toBe("/form");
    ref.current?.focus();
    expect(preload).toHaveBeenCalledOnce();
    expect(click()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    render(null);
    expect(ref.current).toBeNull();
  });

  it("cleans up both the callback ref and the preload listeners", () => {
    const cleanup = vi.fn();
    const ref = vi.fn(() => cleanup);
    const Page = (): ReactNode => createElement(TestLink, { to: "/form", ref });
    const router = provide([route("/", { component: Page }), route("/form")]);
    const preload = vi.spyOn(router, "preload");
    const link = container.querySelector("a");
    expect(ref).toHaveBeenCalledWith(link);
    render(null);
    expect(cleanup).toHaveBeenCalledOnce();
    link?.dispatchEvent(new Event("touchstart"));
    expect(preload).not.toHaveBeenCalled();
  });

  it("preloads on intersection alone in viewport mode, and never when disabled", () => {
    let intersect!: (target: Element) => void;
    const observe = vi.fn();
    const unobserve = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = observe;
        unobserve = unobserve;
        constructor(callback: IntersectionObserverCallback) {
          intersect = (target) =>
            callback(
              [{ target, isIntersecting: true } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
        }
      },
    );
    const router = createRouter({ routes: tree() });
    const page = (to: string): ReactNode =>
      createElement(
        RouterProvider,
        { router },
        createElement(TestLink, { to, preload: "viewport" }),
        createElement(TestLink, { to: "/", preload: false }),
      );
    render(page("/one"));
    const preload = vi.spyOn(router, "preload");
    const links = container.querySelectorAll("a");
    for (const link of links) {
      link.focus();
      link.dispatchEvent(new Event("touchstart"));
    }
    expect(preload).not.toHaveBeenCalled();
    expect(observe).toHaveBeenCalledOnce();
    const first = links.item(0);
    intersect(first);
    intersect(first);
    expect(preload).toHaveBeenCalledOnce();
    expect(unobserve).toHaveBeenCalledWith(first);
    render(page("/two"));
    intersect(first);
    expect(preload).toHaveBeenCalledTimes(2);
  });

  it("resolves function params and search on each page and preloads each href once", async () => {
    const Next = (): ReactNode =>
      createElement(
        "a",
        useLinkProps("/users/:id", {
          params: (current) => ({ id: String(Number(current.id) + 1) }),
          search: (current) => ({ tab: current.tab === "posts" ? "profile" : "posts" }),
        }),
      );
    const router = provide([
      route("/users/:id", {
        component: Next,
        search: (query) => ({ tab: query.get("tab") ?? "profile" }),
      }),
    ]);
    const preload = vi.spyOn(router, "preload");
    await go("/users/1");
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/users/2?tab=posts");
    link?.dispatchEvent(new Event("touchstart"));
    link?.focus();
    expect(preload).toHaveBeenCalledOnce();
    await go("/users/2?tab=posts");
    expect(link?.getAttribute("href")).toBe("/users/3");
    link?.dispatchEvent(new Event("touchstart"));
    expect(preload).toHaveBeenCalledTimes(2);
  });

  it("builds and matches a function link against the snapshot on screen even after the core moves ahead", async () => {
    const gate = Promise.withResolvers<string>();
    const Current = (): ReactNode =>
      createElement(
        "a",
        useLinkProps("/users/:id", {
          params: (current) => ({ id: String(current.id) }),
          search: (current) => ({ tab: current.tab }),
          replace: true,
        }),
      );
    const router = provide([
      route("/users/:id", {
        component: () => (useRoute("/users/:id").params.id === "2" ? use(gate.promise) : createElement(Current)),
        search: (query) => ({ tab: query.get("tab") ?? "profile" }),
      }),
    ]);
    await go("/users/1?tab=posts");
    await act(async () => {
      void navigation.navigate("/users/2").finished.catch(() => {});
    });
    expect(router.getState().location?.pathname).toBe("/users/2");
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/users/1?tab=posts");
    expect(link?.getAttribute("aria-current")).toBe("page");
    expect(click()).toBe(true);
    await act(async () => gate.resolve("user 2"));
    expect(navigation.currentEntry.url).toBe("https://app.test/users/1?tab=posts");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/users/1?tab=posts");
  });

  it("keeps unrelated pathname links asleep during a query change, including while its guard waits", async () => {
    let release!: () => void;
    const router = createRouter({
      routes: [
        route("/", {
          search: (query) => ({ q: query.get("q") ?? "" }),
          guard: ({ search }) => (search.q ? new Promise<void>((resolve) => (release = resolve)) : undefined),
        }),
        route("/other"),
      ],
    });
    const plain = vi.fn();
    const filtered = vi.fn();
    render(
      createElement(
        RouterProvider,
        { router },
        createElement(Profiler, { id: "plain", onRender: plain }, createElement(TestLink, { to: "/other" })),
        createElement(
          Profiler,
          { id: "filtered", onRender: filtered },
          createElement(TestLink, { to: "/", search: { q: "x" } }),
        ),
        createElement(TestLink, { to: "/" }),
      ),
    );
    await act(async () => {});
    plain.mockClear();
    filtered.mockClear();
    let finished!: Promise<unknown>;
    await act(async () => {
      finished = navigation.navigate("/?q=x").finished;
    });
    const pending = (): boolean[] =>
      [...container.querySelectorAll("a")].map((link) => link.hasAttribute("data-pending"));
    expect(pending()).toEqual([false, true, true]);
    expect(plain).not.toHaveBeenCalled();
    await act(async () => release());
    await finished;
    expect(pending()).toEqual([false, false, false]);
    expect(plain).not.toHaveBeenCalled();
    expect(filtered).toHaveBeenCalled();
    expect(container.querySelectorAll("a").item(1).getAttribute("aria-current")).toBe("page");
  });

  describe("render counts on a page change", () => {
    const COUNT = 1000;
    // Each link renders once on mount; a navigation renders again only the links whose marks change.
    const counted = (props: (index: number) => Record<string, unknown>) => {
      const renders = vi.fn();
      const Counted = ({ index }: { readonly index: number }): ReactNode => {
        renders(index);
        return createElement("a", useLinkProps("/items/:id" as "/", props(index) as never));
      };
      const links = Array.from({ length: COUNT }, (_, index) => createElement(Counted, { key: index, index }));
      const List = (): ReactNode => createElement(Fragment, null, links);
      return { renders, List };
    };
    const itemsApp = (List: ComponentType): readonly AnyRoute[] => [
      route(
        "/",
        { component: () => createElement(Fragment, null, createElement(List), createElement(Outlet)) },
        (route) => [route("/items/:id", { search: (query) => ({ tab: query.get("tab") ?? "info" }) })],
      ),
    ];
    const marks = (): string[] =>
      [...container.querySelectorAll("a")].flatMap((link, index) =>
        link.hasAttribute("aria-current") || link.hasAttribute("data-pending") ? [`${index}`] : [],
      );

    it("renders only the links whose marks change, for pathname links", async () => {
      const { renders, List } = counted((index) => ({ params: { id: String(index) } }));
      provide(itemsApp(List));
      await go("/items/1");
      expect(marks()).toEqual(["1"]);
      renders.mockClear();
      await go("/items/2");
      expect(marks()).toEqual(["2"]);
      // The new link is marked pending, then current; the old one loses its mark.
      expect(new Set(renders.mock.calls.flat())).toEqual(new Set([1, 2]));
      expect(renders.mock.calls.length).toBeLessThanOrEqual(3);
    });

    it("renders only the links whose marks change, for links that name search values", async () => {
      const { renders, List } = counted((index) => ({ params: { id: String(index) }, search: { tab: "info" } }));
      provide(itemsApp(List));
      await go("/items/1");
      renders.mockClear();
      await go("/items/2");
      expect(marks()).toEqual(["2"]);
      expect(new Set(renders.mock.calls.flat())).toEqual(new Set([1, 2]));
      expect(renders.mock.calls.length).toBeLessThanOrEqual(3);
    });
  });

  it("marks links in the same commit as the page they point at shows", async () => {
    const Page = (): ReactNode => `page ${(useRoute("/items/:id" as "/users/:id").params as { id: string }).id}`;
    const Nav = (): ReactNode =>
      createElement(
        Fragment,
        null,
        createElement(TestLink, { to: "/items/:id", params: { id: "1" } }),
        createElement(TestLink, { to: "/items/:id", params: { id: "2" }, search: { tab: "info" } }),
      );
    const router = createRouter({
      routes: [
        route(
          "/",
          { component: () => createElement(Fragment, null, createElement(Nav), createElement(Outlet)) },
          (route) => [
            route("/items/:id", { component: Page, search: (query) => ({ tab: query.get("tab") ?? "info" }) }),
          ],
        ),
      ],
    });
    // The announcer sets its text a frame after each page, which a slow run records next to the page's own.
    render(createElement(RouterProvider, { router, announce: false }));
    await go("/items/1");
    const seen: string[] = [];
    const record = (): void => {
      const current = [...container.querySelectorAll("a")].findIndex((link) => link.hasAttribute("aria-current"));
      seen.push(`${container.textContent} current ${current + 1}`);
    };
    const observer = new MutationObserver(record);
    observer.observe(container, { subtree: true, childList: true, characterData: true, attributes: true });
    await go("/items/2");
    await go("/items/1");
    observer.disconnect();
    expect(new Set(seen)).toEqual(new Set(["page 2 current 2", "page 1 current 1"]));
  });

  it("compares app pathnames and preloads the app URL when the document uses hash links", async () => {
    Object.assign(navigation, {
      [URLS]: {
        toHref: (url: URL) => "#" + url.pathname + url.search + url.hash,
        fromHref: (href: string) => new URL(href.slice(1), "https://app.test/"),
      },
    });
    const router = createRouter({ routes: tree() });
    render(
      createElement(
        RouterProvider,
        { router },
        createElement(TestLink, { to: "/users/:id", params: { id: "7" }, hash: "info" }),
      ),
    );
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("#/users/7#info");
    const preload = vi.spyOn(router, "preload");
    link?.focus();
    expect(preload).toHaveBeenCalledWith(expect.objectContaining({ href: "https://app.test/users/7#info" }));
    await go("/users/7");
    expect(link?.getAttribute("aria-current")).toBe("page");
  });

  it("switches between pathname and search matching as props change", async () => {
    const router = createRouter({ routes: [route("/", { search: (query) => ({ q: query.get("q") ?? "" }) })] });
    const page = (matchSearch: boolean): ReactNode =>
      createElement(RouterProvider, { router }, createElement(TestLink, { to: "/", matchSearch }));
    render(page(false));
    await go("/?q=x");
    const link = container.querySelector("a");
    expect(link?.getAttribute("aria-current")).toBe("page");
    render(page(true));
    expect(link?.hasAttribute("aria-current")).toBe(false);
    render(page(false));
    expect(link?.getAttribute("aria-current")).toBe("page");
  });

  it("keeps the current page as the background on a plain modal click", async () => {
    const router = createRouter({ routes: [route("/"), route("/modal")] });
    render(createElement(RouterProvider, { router }, createElement(TestLink, { to: "/modal", background: true })));
    const before = router.getState().location;
    expect(click({ ctrlKey: true })).toBe(false);
    expect(click()).toBe(true);
    await act(async () => {});
    expect(router.getState().location?.pathname).toBe("/modal");
    expect(router.getState().background?.location).toEqual(before);
  });

  describe("made with createLink", () => {
    const received: Record<string, unknown>[] = [];
    const Button = ({ variant, ...anchor }: ComponentProps<"a"> & { readonly variant: string }): ReactNode => {
      received.push({ variant, ...anchor });
      return createElement("a", { ...anchor, className: `button ${variant}` });
    };
    const ButtonLink = createLink(Button) as ComponentType<Record<string, unknown>>;
    const linkOptions = ["to", "params", "search", "hash", "replace", "state", "background", "preload", "matchSearch"];

    beforeEach(() => {
      received.length = 0;
    });

    it("renders the component with the link's href and marks and its own props, never the link's options", () => {
      const Page = (): ReactNode => [
        createElement(ButtonLink, { key: "home", to: "/", variant: "ghost" }, "home"),
        createElement(
          ButtonLink,
          {
            key: "user",
            to: "/users/:id",
            params: { id: "2" },
            search: { tab: "posts" },
            replace: true,
            variant: "primary",
          },
          "user",
        ),
      ];
      provide([route("/", { component: Page }), route("/users/:id", { search: (q) => ({ tab: q.get("tab") ?? "" }) })]);
      const [home, user] = container.querySelectorAll("a");
      expect(home?.getAttribute("aria-current")).toBe("page");
      expect(home?.hasAttribute("data-active")).toBe(true);
      expect(home?.className).toBe("button ghost");
      expect(user?.getAttribute("href")).toBe("/users/2?tab=posts");
      expect(user?.hasAttribute("aria-current")).toBe(false);
      expect(user?.className).toBe("button primary");
      expect(user?.textContent).toBe("user");
      const props = received.findLast((candidate) => candidate.variant === "primary");
      expect(props).toMatchObject({ href: "/users/2?tab=posts", children: "user" });
      for (const option of linkOptions) {
        expect(props).not.toHaveProperty(option);
      }
    });

    it("runs its own click handler before the router's, merges its ref, and preloads like Link", () => {
      const onClick = vi.fn();
      const ref = createRef<HTMLAnchorElement>();
      const Page = (): ReactNode =>
        createElement(ButtonLink, { to: "/form", replace: true, onClick, ref, variant: "primary" }, "form");
      const router = provide([route("/", { component: Page }), route("/form")]);
      const preload = vi.spyOn(router, "preload");
      const navigate = vi.spyOn(navigation, "navigate");
      expect(ref.current?.getAttribute("href")).toBe("/form");
      ref.current?.focus();
      expect(preload).toHaveBeenCalledOnce();
      expect(click()).toBe(true);
      expect(onClick).toHaveBeenCalledOnce();
      expect(navigate).toHaveBeenCalledWith("/form", expect.objectContaining({ history: "replace" }));
    });
  });
});

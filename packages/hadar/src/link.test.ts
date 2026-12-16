// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { getInternals, setInternals, type UrlCodec } from "./internal";
import { getLinkState, linkAttributes, pathLinkState, preloadInViewport, preloadOnIntent } from "./link";
import { createMemoryNavigation } from "./memory-navigation";
import { route } from "./route";
import { createRouter } from "./router";
import type { AnyRoute, AnyRouter } from "./types";

// One observer for the whole file, as `link.ts` creates it once; each test reads the calls made during it.
class MockObserver {
  static readonly instances: MockObserver[] = [];
  readonly observed = new Set<Element>();
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit | undefined,
  ) {
    MockObserver.instances.push(this);
  }
  observe(element: Element): void {
    this.observed.add(element);
  }
  unobserve(element: Element): void {
    this.observed.delete(element);
  }
  disconnect(): void {
    this.observed.clear();
  }
  enter(element: Element): void {
    this.callback(
      [{ target: element, isIntersecting: true } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}
vi.stubGlobal("IntersectionObserver", MockObserver);

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  vi.useRealTimers();
});

const tree = (): readonly AnyRoute[] => [
  route("/", {}, (route) => [
    route("/"),
    route("/users", {}, (route) => [
      route("/"),
      route("/:id", { search: (query) => ({ tab: query.get("tab") === "posts" ? "posts" : "profile" }) }),
    ]),
    route("/tags/:tag"),
    route("/files/:name"),
    route("/files/:folder/:name"),
    route("/list"),
  ]),
];

// A router started on `url`, once its first state is in.
const startAt = async (
  url: string,
  options: { readonly basePath?: string; readonly routes?: readonly AnyRoute[] } = {},
): Promise<AnyRouter> => {
  const router = createRouter({
    routes: options.routes ?? tree(),
    navigation: createMemoryNavigation(url, { followLinks: false }),
    ...(options.basePath === undefined ? {} : { basePath: options.basePath }),
  });
  stops.push(router.start());
  await vi.waitFor(() => expect(router.getState().location).not.toBeNull());
  return router;
};

const NONE = { current: false, active: false, pending: false };

it("matches pathnames alone with the same root and segment rules as a full link", () => {
  expect(pathLinkState(null, "/app", "/app")).toEqual({ active: false, current: false });
  expect(pathLinkState("/app/", "/app", "/app")).toEqual({ active: true, current: true });
  expect(pathLinkState("/app/files/a%2Fb", "/app", "/app")).toEqual({ active: false, current: false });
  expect(pathLinkState("/app/files/a%2Fb", "/app/files", "/app")).toEqual({ active: true, current: false });
  expect(pathLinkState("/app/files/a%2Fb", "/app/files/a", "/app")).toEqual({ active: false, current: false });
  expect(pathLinkState("/app/files/a%2Fb", "/app/files/a%2fb/", "/app")).toEqual({ active: true, current: true });
});

describe("getLinkState", () => {
  it("marks a link active on its page and the pages below it, and the root link only on the root", async () => {
    const router = await startAt("https://app.test/app/users/1/", { basePath: "/app" });
    expect(["/app", "/app/users", "/app/users/1", "/app/users/12"].map((href) => getLinkState(router, href))).toEqual([
      NONE,
      { current: false, active: true, pending: false },
      { current: true, active: true, pending: false },
      NONE,
    ]);
  });

  it.each(["javascript:/", "data:/", "tauri://elsewhere/"])(
    "marks no state on a link to %s from a tauri://localhost page, whose origins all read null",
    async (href) => {
      const router = await startAt("tauri://localhost/");
      expect(getLinkState(router, href)).toEqual(NONE);
      expect(getLinkState(router, "tauri://localhost/")).toEqual({ current: true, active: true, pending: false });
    },
  );

  it("marks the root link current on the root", async () => {
    const router = await startAt("https://app.test/app", { basePath: "/app" });
    expect(getLinkState(router, "/app/")).toEqual({ current: true, active: true, pending: false });
    expect(getLinkState(router, "/app/users")).toEqual(NONE);
  });

  it("marks a link as current whatever the URL's trailing slash or percent-encoding", async () => {
    const router = await startAt("https://app.test/tags/a%3Ab/");
    expect(getLinkState(router, "/tags/a:b").current).toBe(true);
  });

  it("does not take a param's encoded slash for a segment boundary", async () => {
    const router = await startAt("https://app.test/files/a%2Fb");
    expect(getLinkState(router, "/files/a%2Fb").current).toBe(true);
    expect(getLinkState(router, "/files/a/b").current).toBe(false);
  });

  it("resolves a relative href against the page", async () => {
    const router = await startAt("https://app.test/users/1");
    expect(getLinkState(router, "2")).toEqual(NONE);
    expect(getLinkState(router, "1").current).toBe(true);
  });

  describe("on a page with a <base> element", () => {
    afterEach(() => {
      document.querySelector("base")?.remove();
      history.replaceState(null, "", "/");
    });

    const addBase = (href: string): void => {
      const base = document.createElement("base");
      base.href = href;
      document.head.append(base);
    };

    // A router reads the document's own URL before it starts, as it does on the browser's Navigation API.
    it("resolves a relative href against the base, as the browser opens it", () => {
      history.replaceState(null, "", "/app/users/7");
      addBase("/app/");
      const router = createRouter({ routes: tree(), basePath: "/app" });
      expect(["users", "users/7"].map((href) => getLinkState(router, href))).toEqual([
        { current: false, active: true, pending: false },
        { current: true, active: true, pending: false },
      ]);
    });

    it("resolves a relative href against a server render's own URL, which is not the document's", async () => {
      addBase("/elsewhere/");
      const router = createRouter({ routes: tree(), basePath: "/app" });
      await router.load("https://app.test/app/users/7");
      expect(getLinkState(router, "7")).toEqual({ current: true, active: true, pending: false });
    });
  });

  it.each(["", "#", "#main", "#/users/1", "#/users", "#?x"])(
    "marks no state on the fragment-only href %j, which moves within the page",
    async (href) => {
      const router = await startAt("https://app.test/users/1");
      expect(getLinkState(router, href)).toEqual(NONE);
    },
  );

  it("ignores a link to another origin or outside basePath", async () => {
    const router = await startAt("https://app.test/app/users", { basePath: "/app" });
    expect(getLinkState(router, "https://elsewhere.test/app/users")).toEqual(NONE);
    expect(getLinkState(router, "/users")).toEqual(NONE);
    expect(getLinkState(router, "/application")).toEqual(NONE);
  });

  it("knows no link as current on a page outside basePath", () => {
    const router = createRouter({
      routes: tree(),
      navigation: createMemoryNavigation("https://app.test/users", { followLinks: false }),
      basePath: "/app",
    });
    expect(router.getState().location).toBeNull();
    expect(getLinkState(router, "/app/users")).toEqual(NONE);
  });

  describe("matchSearch", () => {
    it("compares the query by default only when the href has one, defaults included", async () => {
      const router = await startAt("https://app.test/users/7");
      expect(getLinkState(router, "/users/7?tab=profile").current).toBe(true);
      expect(getLinkState(router, "/users/7?tab=posts").current).toBe(false);
      // An href that leaves the default out is compared only when asked to.
      expect(getLinkState(router, "/users/7", { matchSearch: true }).current).toBe(true);
      const posts = await startAt("https://app.test/users/7?tab=posts");
      expect(getLinkState(posts, "/users/7").current).toBe(true);
      expect(getLinkState(posts, "/users/7", { matchSearch: true }).current).toBe(false);
      expect(getLinkState(posts, "/users/7?tab=posts").current).toBe(true);
    });

    it("ignores the href's query when matchSearch is false", async () => {
      const router = await startAt("https://app.test/users/7");
      expect(getLinkState(router, "/users/7?tab=posts", { matchSearch: false }).current).toBe(true);
    });

    it("compares a search key no search function reads as the query has it", async () => {
      const router = await startAt("https://app.test/list?q=a");
      expect(getLinkState(router, "/list?q=a").current).toBe(true);
      expect(getLinkState(router, "/list?q=b").current).toBe(false);
    });

    it("keeps links usable when the current page cannot parse its query", async () => {
      const router = await startAt("/list?page=bad", {
        routes: [
          route("/list", {
            search: (query) => {
              if (query.get("page") === "bad") {
                throw new Error("invalid page");
              }
              return { page: query.get("page") };
            },
          }),
        ],
      });
      expect(getLinkState(router, "/list?page=1")).toEqual(NONE);
      expect(() => router.getState().matches[0]?.search).toThrow("invalid page");
    });
  });

  // Needs the router to publish `state.pending` before guards run (item 4, package 1A).
  it("marks a link pending while a navigation to its page is", async () => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const router = await startAt("https://app.test/", {
      routes: [route("/"), route("/users", { guard: () => held }), route("/list")],
    });
    const navigated = router.navigate(new URL("https://app.test/users?q=1"));
    await vi.waitFor(() => expect(router.getState().pending).not.toBeNull());
    expect(getLinkState(router, "/users")).toEqual({ current: false, active: false, pending: true });
    expect(getLinkState(router, "/users?q=1").pending).toBe(true);
    expect(getLinkState(router, "/users?q=2").pending).toBe(false);
    expect(getLinkState(router, "/list").pending).toBe(false);
    release();
    await navigated;
    expect(getLinkState(router, "/users")).toEqual({ current: true, active: true, pending: false });
  });

  it("understands a hash-mode href through the navigation's codec", async () => {
    const router = await startAt("https://app.test/users/1");
    const hash: UrlCodec = {
      toHref: (url) => `https://app.test/#${url.pathname}${url.search}`,
      fromHref: (href) => {
        const url = new URL(href, "https://app.test/");
        if (url.hash.startsWith("#/")) {
          return new URL(url.hash.slice(1), url.origin);
        }
        return href.startsWith("#") ? new URL(`/users/1${url.hash || "#"}`, url.origin) : null;
      },
    };
    setInternals(router, { ...getInternals(router), codec: () => hash });
    expect(getLinkState(router, "#/users")).toEqual({ current: false, active: true, pending: false });
    // As hash mode reads a fragment that is not a path: one within the page on screen.
    expect(getLinkState(router, "#main")).toEqual(NONE);
    expect(getLinkState(router, "#")).toEqual(NONE);
    expect(getLinkState(router, "#/users#top")).toEqual({ current: false, active: true, pending: false });
    expect(getLinkState(router, "#/users/1").current).toBe(true);
    expect(getLinkState(router, "/users/1")).toEqual(NONE);
  });
});

describe("linkAttributes", () => {
  it("sets an attribute for each true flag and leaves the others out", () => {
    expect(linkAttributes(NONE)).toEqual({});
    expect(linkAttributes({ current: true, active: true, pending: true })).toEqual({
      "aria-current": "page",
      "data-active": "",
      "data-pending": "",
    });
    expect(linkAttributes({ current: false, active: true, pending: false })).toEqual({ "data-active": "" });
  });
});

describe("preloadOnIntent", () => {
  const pointer = (type: string, pointerType: string): Event => Object.assign(new MouseEvent(type), { pointerType });

  it("preloads once a mouse rests on the element for 50 ms, not when it leaves sooner", () => {
    vi.useFakeTimers();
    const element = document.createElement("a");
    const preload = vi.fn();
    stops.push(preloadOnIntent(element, preload));
    element.dispatchEvent(pointer("pointerenter", "mouse"));
    vi.advanceTimersByTime(49);
    element.dispatchEvent(pointer("pointerleave", "mouse"));
    vi.advanceTimersByTime(100);
    expect(preload).not.toHaveBeenCalled();
    element.dispatchEvent(pointer("pointerenter", "mouse"));
    vi.advanceTimersByTime(50);
    expect(preload).toHaveBeenCalledOnce();
  });

  it("preloads at once for another pointer, a focus, or a touch", () => {
    const element = document.createElement("a");
    const preload = vi.fn();
    stops.push(preloadOnIntent(element, preload));
    element.dispatchEvent(pointer("pointerenter", "pen"));
    element.dispatchEvent(new FocusEvent("focus"));
    element.dispatchEvent(new Event("touchstart"));
    expect(preload).toHaveBeenCalledTimes(3);
  });

  it("stops listening and drops a pending hover once stopped", () => {
    vi.useFakeTimers();
    const element = document.createElement("a");
    const preload = vi.fn();
    const stop = preloadOnIntent(element, preload);
    element.dispatchEvent(pointer("pointerenter", "mouse"));
    stop();
    vi.advanceTimersByTime(100);
    element.dispatchEvent(new FocusEvent("focus"));
    element.dispatchEvent(new Event("touchstart"));
    expect(preload).not.toHaveBeenCalled();
  });
});

describe("preloadInViewport", () => {
  it("shares one observer of the viewport, and preloads once when the element first enters it", () => {
    const first = document.createElement("a");
    const second = document.createElement("a");
    const preloadFirst = vi.fn();
    stops.push(preloadInViewport(first, preloadFirst), preloadInViewport(second, vi.fn()));
    expect(MockObserver.instances).toHaveLength(1);
    const [observer] = MockObserver.instances;
    expect(observer?.options).toEqual({ rootMargin: "0px", threshold: 0 });
    expect(observer?.observed.has(first) && observer.observed.has(second)).toBe(true);
    observer?.enter(first);
    observer?.enter(first);
    expect(preloadFirst).toHaveBeenCalledOnce();
    expect(observer?.observed.has(first)).toBe(false);
  });

  it("does not preload an element leaving the viewport", () => {
    const element = document.createElement("a");
    const preload = vi.fn();
    stops.push(preloadInViewport(element, preload));
    const [observer] = MockObserver.instances;
    observer?.callback(
      [{ target: element, isIntersecting: false } as unknown as IntersectionObserverEntry],
      observer as unknown as IntersectionObserver,
    );
    expect(preload).not.toHaveBeenCalled();
    expect(observer?.observed.has(element)).toBe(true);
  });

  it("unobserves the element once stopped, leaving a newer watch of it", () => {
    const element = document.createElement("a");
    const preload = vi.fn();
    const stopOld = preloadInViewport(element, vi.fn());
    stops.push(preloadInViewport(element, preload));
    stopOld();
    const [observer] = MockObserver.instances;
    expect(observer?.observed.has(element)).toBe(true);
    observer?.enter(element);
    expect(preload).toHaveBeenCalledOnce();

    const other = document.createElement("a");
    const stop = preloadInViewport(other, preload);
    stop();
    expect(observer?.observed.has(other)).toBe(false);
  });
});

describe("getLinkState with many query keys", () => {
  it("compares the query of a link with many keys without scanning it per key", async () => {
    const query = Array.from({ length: 50_000 }, (_, index) => `k${index}=${index}`).join("&");
    const router = await startAt(`https://app.test/list?${query}`);
    const start = performance.now();
    const state = getLinkState(router, `/list?${query}`);
    // One scan per key takes seconds at this size; one pass takes milliseconds.
    expect(performance.now() - start).toBeLessThan(1500);
    expect(state.current).toBe(true);
  });
});

describe("getLinkState with search values", () => {
  it("reads a link's search values from the route table, once per href, without matching a page", async () => {
    const search = vi.fn((query: URLSearchParams) => ({ tab: query.get("tab") ?? "profile" }));
    const router = await startAt("https://app.test/users/1", {
      routes: [route("/users/:id", { search, load: () => "user" })],
    });
    const match = vi.spyOn(router, "match");
    expect(getLinkState(router, "/users/1?tab=profile").current).toBe(true);
    const calls = search.mock.calls.length;
    expect(getLinkState(router, "/users/1?tab=profile").current).toBe(true);
    expect(getLinkState(router, "/users/1?tab=posts").current).toBe(false);
    expect(match).not.toHaveBeenCalled();
    // The second link to the same href reads nothing again; the new href reads once.
    expect(search.mock.calls.length - calls).toBe(1);
  });
});

// @vitest-environment jsdom
import { Session } from "node:inspector/promises";
import { setImmediate } from "node:timers/promises";

import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterError } from "./errors";
import type * as HistoryNavigation from "./history-navigation";
import { drainQueue, QUEUE_NAME, type StateEntry } from "./hydration";
import type { InspectEvent } from "./inspect";
import { getInternals, URLS } from "./internal";
import { asNavigation, createMemoryNavigation, FakeNavigation } from "./memory-navigation";
import { notFound } from "./route";
import { createRouter, group, Redirect, redirect, route } from "./router";
import type { AnyRoute, AnyRouter, NavigationKind, RouterState, StandardSchema } from "./types";

const historyFactory = vi.hoisted(() => vi.fn<() => Navigation>());
vi.mock("./history-navigation", () => ({ createHistoryNavigation: historyFactory }));

const routes = [
  route("/", {}),
  route(
    "/users",
    {
      search: (params) => ({ q: params.get("q") ?? "" }),
    },
    (route) => [route("/"), route("/:id", { search: (params) => ({ tab: params.get("tab") ?? "profile" }) })],
  ),
  route("/broken", {
    search: (): Record<string, never> => {
      throw new Error("bad search");
    },
  }),
] as const;

const stops: (() => void)[] = [];

const setup = (options: { url?: string; basePath?: string; routes?: readonly AnyRoute[] } = {}) => {
  const navigation = new FakeNavigation(options.url ?? "https://app.test/");
  const router = createRouter({
    routes: (options.routes ?? routes) as typeof routes,
    navigation: asNavigation(navigation),
    ...(options.basePath === undefined ? {} : { basePath: options.basePath }),
  });
  const states: RouterState<AnyRouter>[] = [];
  router.subscribe((state) => {
    states.push(state);
  });
  return { navigation, router, states, start: () => stops.push(router.start()) };
};

const patternsOf = (state: RouterState<AnyRouter>): string[] => state.matches.map((match) => match.pattern);

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  historyFactory.mockReset();
});

describe("createRouter", () => {
  it("rejects a basePath with params", () => {
    expect(() => createRouter({ routes: [], basePath: "/:tenant" })).toThrow(
      expect.objectContaining({
        code: "router.invalid_route",
        message: 'basePath "/:tenant" may only hold static segments.',
      }),
    );
  });

  it("rejects a basePath that is not a path", () => {
    expect(() => createRouter({ routes: [], basePath: "app" })).toThrow(
      expect.objectContaining({ code: "router.invalid_route" }),
    );
  });

  it("drops a trailing slash from basePath, as Vite's BASE_URL spells it", () => {
    expect(createRouter({ basePath: "/app/", routes: [] }).basePath).toBe("/app");
  });

  it.each(["//", "/app//"])("rejects basePath %s, whose last segment is empty", (basePath) => {
    expect(() => createRouter({ basePath, routes: [] })).toThrow(
      expect.objectContaining({ code: "router.invalid_route" }),
    );
  });

  it('normalizes a basePath of "/" to the whole origin', () => {
    expect(createRouter({ routes: [], basePath: "/" }).basePath).toBe("");
  });

  it("does nothing until started", () => {
    const { navigation, states } = setup();
    void navigation.navigate("/users/1");
    expect(navigation.loads).toEqual(["https://app.test/users/1"]);
    expect(states).toEqual([]);
  });
});

describe("routers built from one route array", () => {
  it("share one compiled route table and keep their own state", async () => {
    const tree = [route("/"), route("/users/:id")];
    const first = setup({ routes: tree });
    const second = setup({ routes: tree });
    expect(getInternals(first.router).table).toBe(getInternals(second.router).table);
    first.start();
    second.start();
    await first.router.navigate("/users/:id" as never, { params: { id: "1" } } as never);
    expect(first.router.getState().location?.pathname).toBe("/users/1");
    expect(second.router.getState().location?.pathname).toBe("/");
  });

  it("compiles the array again once a route was added to it", () => {
    const tree: AnyRoute[] = [route("/")];
    createRouter({ routes: tree });
    tree.push(route("/later"));
    expect(createRouter({ routes: tree }).match("/later")).toHaveLength(1);
  });

  it("compiles the array again once a route deeper in it changed", () => {
    let children: AnyRoute[] = [];
    const tree = [route("/a", {}, (route) => (children = [route("/b")]))];
    createRouter({ routes: tree });
    children.push(route("/c"));
    expect(createRouter({ routes: tree }).match("/a/c")).toHaveLength(2);
  });

  it("compiles the array again once a route's params option was replaced", () => {
    const options: { params?: (params: { id: string }) => { id: number } | null } = {};
    const tree = [route("/users/:id", options)];
    expect(createRouter({ routes: tree }).match("/users/abc")).toHaveLength(1);
    options.params = ({ id }) => (/^\d+$/.test(id) ? { id: Number(id) } : null);
    const router = createRouter({ routes: tree });
    expect(router.match("/users/abc")).toEqual([]);
    expect(router.match("/users/123")?.[0]?.params).toEqual({ id: 123 });
  });

  it("compiles the array again once a route's search option was added", () => {
    const options: { search?: (query: unknown) => object } = {};
    const tree = [route("/a", {}, (route) => [route("/", options)])];
    createRouter({ routes: tree });
    options.search = () => ({});
    expect(() => createRouter({ routes: tree })).toThrow(RouterError);
  });
});

describe("start", () => {
  it("shares the lazy history adapter across restarts and queued commands", async () => {
    vi.stubGlobal("navigation", undefined);
    const navigation = new FakeNavigation("https://app.test/users/42?tab=posts");
    vi.stubGlobal("location", { href: navigation.currentEntry.url });
    historyFactory.mockReturnValue(asNavigation(navigation));
    const router = createRouter({ routes });
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]);
    expect(historyFactory).not.toHaveBeenCalled();
    router.start()();
    stops.push(router.start());
    await expect(router.navigate("/users")).resolves.toBe(true);
    expect(historyFactory).toHaveBeenCalledTimes(1);
    expect(navigation.interceptions).toHaveLength(1);
    await navigation.navigate("#files").finished;
    expect(router.getState().location?.hash).toBe("#files");
    expect(router.getState().location?.key).toBe(navigation.currentEntry.key);
  });

  it("reads the current entry, from the root route to the leaf", () => {
    const { router, start } = setup({ url: "https://app.test/users/42?tab=posts&q=x#top" });
    start();
    const state = router.getState();
    expect(patternsOf(state)).toEqual(["/users", "/users/:id"]);
    expect({ ...state.matches[1]?.params }).toEqual({ id: "42" });
    expect(state.matches[1]?.search).toEqual({ q: "x", tab: "posts" });
    expect(state.matches[0]?.search).toEqual({ q: "x" });
    expect(state.location?.pathname).toBe("/users/42");
    expect(state.location?.hash).toBe("#top");
  });

  it("removes the app's basePath from the location", () => {
    const { router, start } = setup({ url: "https://app.test/app/users/1", basePath: "/app" });
    start();
    expect(router.getState().location?.pathname).toBe("/users/1");
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]);
  });

  it("treats the basePath itself as the root path", () => {
    const { router, start } = setup({ url: "https://app.test/app", basePath: "/app" });
    start();
    expect(router.getState().location?.pathname).toBe("/");
    expect(patternsOf(router.getState())).toEqual(["/"]);
  });

  it.each(["/café", "/my app", "/a[b]|c", "/a:b@c"])(
    "recognizes the browser's spelling of the basePath %s",
    (basePath) => {
      const url = new URL(`${basePath}/users/1`, "https://app.test");
      const { router, start } = setup({ url: url.href, basePath });
      start();
      expect(router.getState().location?.pathname).toBe("/users/1");
      expect(router.href("/users/:id", { params: { id: "1" } })).toBe(url.pathname);
    },
  );

  it("has no location outside the basePath, including paths that only start like it", () => {
    const { router, start } = setup({ url: "https://app.test/apple", basePath: "/app" });
    start();
    expect(router.getState()).toEqual({ location: null, matches: [], pending: null, blocked: null, background: null });
  });

  // The order docs/navigation.md's "Without React" shows: `start()` calls the listeners with the first page.
  it("renders the first page through a listener subscribed before start", async () => {
    const router = createRouter({ routes, navigation: createMemoryNavigation("https://app.test/users/42") });
    const rendered: string[][] = [];
    router.subscribe(async (state) => {
      rendered.push(patternsOf(state));
    });
    stops.push(router.start());
    expect(rendered).toEqual([["/users", "/users/:id"]]);
    await expect(router.navigate("/users")).resolves.toBe(true);
    expect(rendered.at(-1)).toEqual(["/users", "/users"]);
  });

  it("keeps handling navigations until every start is stopped", () => {
    const { navigation, router } = setup();
    const stopFirst = router.start();
    const stopSecond = router.start();
    stopFirst();
    stopFirst();
    void navigation.navigate("/users/1");
    expect(navigation.interceptions).toHaveLength(1);
    stopSecond();
    void navigation.navigate("/users/2");
    expect(navigation.loads).toEqual(["https://app.test/users/2"]);
  });
});

describe("getState", () => {
  it("follows the current entry before start without notifying", () => {
    const { router, states } = setup({ url: "https://app.test/users/7" });
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]);
    expect(states).toEqual([]);
  });

  it("returns the same object until the state changes", () => {
    const { router, start } = setup();
    start();
    expect(router.getState()).toBe(router.getState());
  });

  it("returns an empty state with neither a Navigation API nor a page URL, as on a server", () => {
    vi.stubGlobal("location", undefined);
    expect(createRouter({ routes: [] }).getState()).toEqual({
      location: null,
      matches: [],
      pending: null,
      blocked: null,
      background: null,
    });
  });
});

describe("intercepting navigations", () => {
  it("releases the previous matches and their data on repeated replacements", async () => {
    const navigation = new FakeNavigation();
    const router = createRouter({
      routes: [route("/", { load: () => ({}) })],
      navigation: asNavigation(navigation),
    });
    stops.push(router.start());
    const first = new WeakRef(router.getState().matches[0]?.data as object);
    for (let i = 0; i < 12; i++) {
      // oxlint-disable-next-line no-await-in-loop -- Each reload replaces the previous result.
      await router.reload();
    }
    // A WeakRef keeps its target alive until the current job ends.
    await setImmediate();
    const session = new Session();
    session.connect();
    try {
      await session.post("HeapProfiler.collectGarbage");
      expect(first.deref()).toBeUndefined();
    } finally {
      session.disconnect();
    }
  });

  it("does not start child loads after their layout navigates away", async () => {
    const child = vi.fn();
    const navigation = new FakeNavigation();
    const router = createRouter({
      routes: [
        route("/"),
        route("/users", { load: () => void navigation.navigate("/") }, (route) => [route("/:id", { load: child })]),
      ],
      navigation: asNavigation(navigation),
    });
    stops.push(router.start());
    await expect(router.navigate("/users/:id", { params: { id: "7" } })).resolves.toBe(false);
    expect(router.getState().location?.pathname).toBe("/");
    expect(child).not.toHaveBeenCalled();
  });

  it("lets a navigation started by an outgoing load's abort handler take over", async () => {
    const navigation = new FakeNavigation();
    const load = vi.fn();
    const router = createRouter({
      routes: [
        route("/", {
          load: ({ signal }) => {
            signal.addEventListener("abort", () => void navigation.navigate("/latest"), { once: true });
            return new Promise(() => {});
          },
        }),
        route("/superseded", { load }),
        route("/latest"),
      ],
      navigation: asNavigation(navigation),
    });
    stops.push(router.start());
    await expect(router.navigate("/superseded")).resolves.toBe(false);
    expect(navigation.currentEntry.url).toBe("https://app.test/latest");
    expect(router.getState().location?.pathname).toBe("/latest");
    expect(load).not.toHaveBeenCalled();
  });

  it("intercepts a navigation to a route, letting the browser restore scroll and focus after it", async () => {
    const { navigation, router, states, start } = setup();
    start();
    await navigation.navigate("https://app.test/users/1").finished;
    expect(navigation.interceptions).toEqual([
      { url: "https://app.test/users/1", scroll: "after-transition", focusReset: "after-transition" },
    ]);
    expect(navigation.loads).toEqual([]);
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]);
    expect(states.at(-1)).toBe(router.getState());
  });

  it("keeps scroll and focus where they are when only the query changes, so a filter input keeps working", async () => {
    const { navigation, start } = setup({ url: "https://app.test/users?q=a" });
    start();
    await navigation.navigate("https://app.test/users?q=ab", { history: "replace" }).finished;
    await navigation.navigate("https://app.test/users/?q=abc").finished;
    expect(navigation.interceptions.map(({ scroll, focusReset }) => [scroll, focusReset])).toEqual([
      ["manual", "manual"],
      ["manual", "manual"],
    ]);
  });

  it("lets the browser scroll to a new fragment and restore scroll on back and forward on the same page", async () => {
    const { navigation, start } = setup({ url: "https://app.test/users?q=a" });
    start();
    await navigation.navigate("https://app.test/users?q=b#top").finished;
    await navigation.navigate("https://app.test/users?q=c").finished;
    await navigation.back().finished;
    expect(navigation.interceptions.map(({ scroll }) => scroll)).toEqual([
      "after-transition",
      "after-transition",
      "after-transition",
    ]);
  });

  it("keeps params and search values that did not change as the same objects", async () => {
    const { navigation, router, start } = setup({ url: "https://app.test/users/1?q=a" });
    start();
    const [layout, leaf] = router.getState().matches;
    const layoutSearch = layout?.search;
    const leafSearch = leaf?.search;
    await navigation.navigate("https://app.test/users/1?q=a#x").finished;
    await navigation.navigate("https://app.test/users/1?q=a&tab=profile").finished;
    const [nextLayout, nextLeaf] = router.getState().matches;
    expect(nextLayout?.params).toBe(layout?.params);
    expect(nextLayout?.search).toBe(layoutSearch);
    expect(nextLeaf?.search).toBe(leafSearch);
    await navigation.navigate("https://app.test/users/2?q=a&tab=posts").finished;
    const [lastLayout, lastLeaf] = router.getState().matches;
    expect(lastLayout?.search).toBe(layoutSearch);
    expect(lastLeaf?.params).not.toBe(layout?.params);
    expect(lastLeaf?.search).toEqual({ q: "a", tab: "posts" });
  });

  it("publishes pending and then clears it in the same notification as the commit", async () => {
    const { navigation, states, start } = setup();
    start();
    states.length = 0;
    await navigation.navigate("/users/1").finished;
    expect(states.map(({ pending, location }) => [pending?.location.pathname, location?.pathname])).toEqual([
      ["/users/1", "/"],
      [undefined, "/users/1"],
    ]);
  });

  it("leaves a URL no route matches to the browser", () => {
    const { navigation, start } = setup();
    start();
    void navigation.navigate("/admin");
    expect(navigation.interceptions).toEqual([]);
    expect(navigation.loads).toEqual(["https://app.test/admin"]);
  });

  it("leaves a URL outside the basePath to the browser", () => {
    const { navigation, start } = setup({ url: "https://app.test/app", basePath: "/app" });
    start();
    void navigation.navigate("/users/1");
    expect(navigation.loads).toEqual(["https://app.test/users/1"]);
  });

  it("leaves a form submission to the browser, so the server receives the post", () => {
    const { navigation, start } = setup();
    start();
    void navigation.submit("/users", new FormData());
    expect(navigation.interceptions).toEqual([]);
    expect(navigation.loads).toEqual(["https://app.test/users"]);
  });

  it("leaves a reload to the browser", () => {
    const { navigation, start } = setup({ url: "https://app.test/users/1" });
    start();
    void navigation.reload();
    expect(navigation.interceptions).toEqual([]);
    expect(navigation.loads).toEqual(["https://app.test/users/1"]);
  });

  it("follows a fragment change without intercepting it", async () => {
    const { navigation, router, start } = setup({ url: "https://app.test/users/1" });
    start();
    await navigation.navigate("#posts").finished;
    expect(navigation.interceptions).toEqual([]);
    expect(router.getState().location?.hash).toBe("#posts");
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]);
  });

  it("follows back and forward", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    await navigation.back().finished;
    expect(patternsOf(router.getState())).toEqual(["/"]);
  });

  it("tells listeners how each navigation moved through the history", async () => {
    const { navigation, router, start } = setup();
    const kinds: (NavigationKind | undefined)[] = [];
    const pendingKinds: (NavigationKind | undefined)[] = [];
    router.subscribe((state, kind) => {
      if (state.pending === null) {
        kinds.push(kind);
      } else {
        pendingKinds.push(kind);
      }
    });
    start();
    await navigation.navigate("/users/1").finished;
    await navigation.navigate("/users/2", { history: "replace" }).finished;
    await navigation.navigate("/users").finished;
    await navigation.back().finished;
    await navigation.forward().finished;
    // The first state, read when the router starts, comes from no navigation.
    expect(kinds).toEqual([undefined, "push", "replace", "push", "back", "forward"]);
    expect(pendingKinds).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("leaves the direction unknown when the destination has no history index", async () => {
    const { navigation, router, start } = setup();
    navigation.addEventListener("navigate", (event) => {
      const move = event as NavigateEvent;
      if (move.navigationType === "traverse") {
        Object.defineProperty(move.destination, "index", { value: -1 });
      }
    });
    start();
    await router.navigate("/users");
    const listener = vi.fn();
    router.subscribe(listener);
    await navigation.back().finished;
    expect(listener).toHaveBeenLastCalledWith(router.getState(), undefined);
  });

  it("pairs each state with the kind of the navigation that made it when a listener redirects", async () => {
    const { navigation, router, start } = setup();
    start();
    let redirected: Promise<unknown> | undefined;
    router.subscribe((state) => {
      if (state.pending === null && state.location?.pathname === "/users/1") {
        redirected = navigation.navigate("/users/2", { history: "replace" }).finished;
      }
    });
    const seen: string[] = [];
    router.subscribe((state, kind) => {
      if (state.pending === null) {
        seen.push(`${state.location?.pathname} ${kind}`);
      }
    });
    // The redirect replaces the push, which then rejects as aborted.
    await expect(navigation.navigate("/users/1").finished).rejects.toThrow("aborted");
    await redirected;
    expect(seen.every((entry) => entry === "/users/2 replace" || entry === "/users/1 push")).toBe(true);
    expect(seen.at(-1)).toBe("/users/2 replace");
  });

  it("tells listeners how a fragment navigation moved through the history", async () => {
    const { navigation, router, start } = setup();
    const kinds: (NavigationKind | undefined)[] = [];
    start();
    router.subscribe((_state, kind) => {
      kinds.push(kind);
    });
    await navigation.navigate("#comments").finished;
    await navigation.back().finished;
    await navigation.forward().finished;
    expect(kinds).toEqual(["push", "back", "forward"]);
  });

  it("finishes the navigation only once every listener's promise settles", async () => {
    const { navigation, router, start } = setup();
    let release = (): void => {};
    router.subscribe(() => new Promise<void>((resolve) => (release = resolve)));
    start();
    let isFinished = false;
    const finished = (async () => {
      await navigation.navigate("/users/1").finished;
      isFinished = true;
    })();
    // A task boundary drains every microtask, so a navigation that ignored the promise would be done.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isFinished).toBe(false);
    release();
    await finished;
    expect(isFinished).toBe(true);
  });

  it("stops notifying a listener once it unsubscribes", async () => {
    const { navigation, router, start } = setup();
    const listener = vi.fn();
    const unsubscribe = router.subscribe(listener);
    start();
    listener.mockClear();
    unsubscribe();
    await navigation.navigate("/users/1").finished;
    expect(listener).not.toHaveBeenCalled();
  });

  it("skips a listener that an earlier listener removed during the same notification", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    const second = vi.fn();
    let removeSecond = (): void => {};
    router.subscribe(() => removeSecond());
    removeSecond = router.subscribe(second);
    await navigation.navigate("/users/2").finished;
    expect(second).not.toHaveBeenCalled();
  });

  it("throws a search function's error when the search values are read, not when navigating", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/broken").finished;
    const [match] = router.getState().matches;
    expect(() => match?.search).toThrow("bad search");
  });
});

describe("navigate", () => {
  it("pushes the route's href and resolves true once finished", async () => {
    const { navigation, router, start } = setup({ basePath: "/app", url: "https://app.test/app" });
    start();
    await expect(
      router.navigate("/users/:id", { params: { id: "a b" }, search: { tab: "posts" }, hash: "x" }),
    ).resolves.toBe(true);
    expect(navigation.historyUrls).toEqual(["https://app.test/app", "https://app.test/app/users/a%20b?tab=posts#x"]);
  });

  it("replaces the current entry when asked", async () => {
    const { navigation, router, start } = setup();
    start();
    await router.navigate("/users", { replace: true });
    expect(navigation.historyUrls).toEqual(["https://app.test/users"]);
  });

  it("stores state with the entry", async () => {
    const { navigation, router, start } = setup();
    start();
    const push = vi.spyOn(navigation, "navigate");
    await router.navigate("/users", { state: { from: "home" } });
    expect(push).toHaveBeenCalledWith("/users", { history: "auto", state: { from: "home" } });
  });

  it("replaces the entry of the page on screen instead of adding another", async () => {
    const { navigation, router, start } = setup();
    start();
    await router.navigate("/users");
    await router.navigate("/users");
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/users"]);
  });

  it("rejects with router.invalid_target when a required param is missing", async () => {
    const { router, start } = setup();
    start();
    // @ts-expect-error -- The missing param is the point.
    await expect(router.navigate("/users/:id", { params: {} })).rejects.toMatchObject({
      code: "router.invalid_target",
    });
  });

  it("prefers explicit navigation to the lazy adapter", async () => {
    vi.stubGlobal("navigation", undefined);
    const { router, start, navigation } = setup();
    start();
    await router.navigate("/users/:id", { params: { id: "1" } });
    await router.navigate("/users/:id", { params: { id: "2" }, replace: true });
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/users/2"]);
    expect(historyFactory).not.toHaveBeenCalled();
  });

  it("resolves false when a blocker cancels the navigation", async () => {
    const { router, start } = setup();
    start();
    router.block(() => true);
    await expect(router.navigate("/users")).resolves.toBe(false);
  });
});

describe("parsed params", () => {
  const tree = [
    route("/notes/:id/:day?", {
      params: ({ id, day }) =>
        /^\d+$/.test(id) ? { id: Number(id), day: day === undefined ? undefined : new Date(day) } : null,
    }),
    route("/*"),
  ] as const;

  it("matches with the parsed values, and leaves a rejected URL to the next route", () => {
    const router = createRouter({ routes: tree });
    expect(router.match("/notes/4/2026-01-02")[0]?.params).toEqual({ id: 4, day: new Date("2026-01-02") });
    expect(router.match("/notes/x")[0]?.pattern).toBe("/*");
  });

  it("writes parsed values back into a URL", () => {
    const router = createRouter({ routes: tree });
    expect(router.href("/notes/:id/:day?", { params: { id: 4, day: new Date("2026-01-02T00:00:00Z") } })).toBe(
      "/notes/4/2026-01-02T00:00:00.000Z",
    );
  });

  it("does not intercept a URL whose params no route accepts", async () => {
    const { navigation, start } = setup({ routes: [tree[0]] });
    start();
    void navigation.navigate("/notes/x");
    expect(navigation.loads).toEqual(["https://app.test/notes/x"]);
  });
});

describe("reload", () => {
  it("loads the page's routes again without adding an entry, keeping scroll and focus", async () => {
    let count = 0;
    const tree = [route("/", {}), route("/users", { load: () => ++count })] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/users").finished;
    await expect(router.reload()).resolves.toBe(true);
    expect(router.getState().matches[0]?.data).toBe(2);
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/users"]);
    expect(navigation.interceptions.at(-1)).toMatchObject({ scroll: "manual", focusReset: "manual" });
  });

  it("keeps the entry's state", async () => {
    const { navigation, router, start } = setup();
    start();
    await router.navigate("/users", { state: { from: "home" } });
    await router.reload();
    expect(navigation.currentEntry.getState()).toEqual({ from: "home" });
  });

  it("leaves the browser's own reload to the browser", async () => {
    const { navigation, start } = setup({ url: "https://app.test/users" });
    start();
    void navigation.reload();
    expect(navigation.loads).toEqual(["https://app.test/users"]);
  });

  it("reports a history adapter failure and rejects queued reloads", async () => {
    vi.stubGlobal("navigation", undefined);
    const error = new Error("adapter unavailable");
    historyFactory.mockImplementation(() => {
      throw error;
    });
    const report = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const router = createRouter({ routes });
    stops.push(router.start());
    await expect(router.reload()).rejects.toBe(error);
    expect(report).toHaveBeenCalledWith(error);
  });
});

describe("href", () => {
  const { router } = setup({ basePath: "/app" });

  it.each([".\t./.\t./x", "..\n/x", "a/.\r./x", "a\tb"])(
    "rejects a splat holding a character the URL parser drops, such as %j",
    (splat) => {
      const untyped = createRouter({ routes: [] as AnyRoute[] });
      expect(() => untyped.href("/files/*", { params: { "*": splat } })).toThrow(
        expect.objectContaining({ code: "router.invalid_target" }),
      );
    },
  );

  it.each([".. ", "..\u0000", "..\u001f", ". "])(
    "keeps a splat ending in a space or control character, such as %j, inside its route",
    async (splat) => {
      const files = [route("/files/*", {}), route("/*", { notFound: true })] as AnyRoute[];
      const context = setup({ routes: files });
      context.start();
      const href = context.router.href("/files/*" as never, { params: { "*": splat } } as never);
      expect(href).toBe(`/files/${encodeURIComponent(splat)}`);
      const [match] = context.router.match(href);
      expect(match?.pattern).toBe("/files/*");
      expect(decodeURIComponent(String((match?.params as Record<string, unknown> | undefined)?.["*"]))).toBe(splat);
      await context.router.navigate("/files/*" as never, { params: { "*": splat } } as never);
      expect(context.navigation.historyUrls.at(-1)).toBe(`https://app.test${href}`);
    },
  );

  it("rejects a param that is not well-formed UTF-16", () => {
    expect(() => router.href("/users/:id", { params: { id: "\ud800" } })).toThrow(
      expect.objectContaining({ code: "router.invalid_target" }),
    );
  });

  it("adds the basePath, and nothing after it for the root route", () => {
    expect(router.href("/")).toBe("/app");
    expect(router.href("/users")).toBe("/app/users");
  });

  it("leaves out each search value the route's search functions read the same without", () => {
    expect(router.href("/users/:id", { params: { id: "1" }, search: { q: "", tab: "profile" } })).toBe("/app/users/1");
    expect(router.href("/users/:id", { params: { id: "1" }, search: { q: "x", tab: "posts" } })).toBe(
      "/app/users/1?q=x&tab=posts",
    );
  });

  it("keeps a value whose absence another value's default depends on", () => {
    const paged = createRouter({
      routes: [
        route("/list", {
          search: (params) => ({
            view: params.get("view") ?? "grid",
            size: Number(params.get("size") ?? (params.get("view") === "rows" ? 50 : 20)),
          }),
        }),
      ],
    });
    expect(paged.href("/list", { search: { view: "rows", size: 50 } })).toBe("/list?view=rows");
    expect(paged.href("/list", { search: { view: "grid", size: 50 } })).toBe("/list?size=50");
  });

  it("keeps every search value when a search function throws", () => {
    expect(router.href("/broken", { search: { x: 1 } } as never)).toBe("/app/broken?x=1");
  });

  it("builds search values from the target route's current ones", () => {
    const { router: current, start } = setup({ url: "https://app.test/users/1?q=notes&tab=posts" });
    start();
    expect(
      current.href("/users/:id", { params: { id: "2" }, search: (search) => ({ ...search, tab: "profile" }) }),
    ).toBe("/users/2?q=notes");
    expect(current.href("/users", { search: (search) => ({ q: `${search.q}!` }) })).toBe("/users?q=notes%21");
  });

  it("serializes search values, repeating keys for arrays and leaving out undefined and null", () => {
    const untyped = createRouter({ routes: [route("/s")] as AnyRoute[] });
    expect(untyped.href("/s", { search: { a: [1, 2], b: true, c: undefined, d: null, e: 10n, f: "x y" } })).toBe(
      "/s?a=1&a=2&b=true&e=10&f=x+y",
    );
  });

  it("rejects a search value that is an object", () => {
    const untyped = createRouter({ routes: [route("/s")] as AnyRoute[] });
    expect(() => untyped.href("/s", { search: { a: {} as never } })).toThrow(
      expect.objectContaining({
        code: "router.invalid_target",
        message:
          'Cannot build a URL for "/s": the search value "a" is an object without a toJSON() that returns a string.',
      }),
    );
  });

  it("writes an object with toJSON(), such as a Date, as what it returns, and leaves out a null result", () => {
    const untyped = createRouter({ routes: [route("/s")] as AnyRoute[] });
    expect(untyped.href("/s", { search: { from: new Date(0), to: new Date(Number.NaN) } })).toBe(
      "/s?from=1970-01-01T00%3A00%3A00.000Z",
    );
  });

  it("leaves out a Date equal to the route's default, and spreads the current values back", () => {
    const epoch = (params: URLSearchParams): { from: Date } => ({ from: new Date(params.get("from") ?? 0) });
    const current = createRouter({ routes: [route("/s", { search: epoch })] });
    expect(current.href("/s", { search: { from: new Date(0) } })).toBe("/s");
    expect(current.href("/s", { search: (search) => ({ ...search, from: new Date(1) }) })).toBe(
      "/s?from=1970-01-01T00%3A00%3A00.001Z",
    );
  });

  it("accepts a hash with or without #", () => {
    expect(router.href("/users", { hash: "#a" })).toBe("/app/users#a");
    expect(router.href("/users", { hash: "a" })).toBe("/app/users#a");
    expect(router.href("/users", { hash: "" })).toBe("/app/users");
  });

  it("builds a pattern that is not a route of an untyped router", () => {
    const untyped = createRouter({ routes: [] as AnyRoute[] });
    expect(untyped.href("/teams/:id", { params: { id: "1" } })).toBe("/teams/1");
  });

  it("reports a target that is not a pattern as an invalid target", () => {
    const untyped = createRouter({ routes: [] as AnyRoute[] });
    expect(() => untyped.href("/teams?x=1")).toThrow(expect.objectContaining({ code: "router.invalid_target" }));
  });
});

describe("match", () => {
  const { router } = setup();

  it("matches an app-local path and its query without navigating", () => {
    const matches = router.match("/users/3?tab=posts");
    expect(matches.map((match) => match.pattern)).toEqual(["/users", "/users/:id"]);
    expect(matches[1]?.search).toEqual({ q: "", tab: "posts" });
  });

  it.each([
    "users/3",
    "//evil.test/users/3",
    "https://evil.test/users/3",
    "/\\evil.test/users/3",
    "/\t/evil.test/users/3",
    "/\n/evil.test/users/3",
    "/\r/evil.test/users/3",
    "/\t\t/evil.test/users/3",
    "\\\\evil.test/users/3",
    "//",
    "//[",
    "/\\[",
    "/\t/[",
  ])("matches nothing for %j, which is not an app-local path", (path) => {
    expect(router.match(path)).toEqual([]);
  });

  // Every spelling the URL parser reads as the start of a host, found by asking it about each ASCII character before
  // the leading slashes, and alone, before a slash, and doubled before a slash after the first one.
  const hostStarts = (() => {
    const characters = Array.from({ length: 128 }, (_, code) => String.fromCodePoint(code));
    const candidates = [
      "/\t\r\n/",
      ...characters.flatMap((c) => [
        `${c}//`,
        ...["/", "\\"].flatMap((first) => [first + c, `${first}${c}/`, `${first}${c}${c}/`]),
      ]),
    ];
    const isHostStart = (prefix: string): boolean => {
      try {
        return new URL(`${prefix}localhost/users/3`, "http://base.invalid").hostname === "localhost";
      } catch {
        return false;
      }
    };
    return [...new Set(candidates.filter(isHostStart))];
  })();

  it("finds the host starts a check for // alone would miss", () => {
    expect(hostStarts).toEqual(
      expect.arrayContaining(["//", "\\\\", "/\\", "\\/", "/\t/", "/\t\t/", "/\r/", "/\r\r/", "/\n/", "/\t\r\n/"]),
    );
  });

  const routers = {
    "a browser router": async () => {
      const context = setup();
      context.start();
      return { router: context.router, host: "app.test" };
    },
    "a server router after load": async () => {
      const server = createRouter({ routes });
      await server.load("https://app.example/");
      return { router: server, host: "app.example" };
    },
  };

  it.each(Object.keys(routers) as (keyof typeof routers)[])(
    "matches nothing for a path that names a host on %s",
    async (name) => {
      const { router: subject, host } = await routers[name]();
      const hosts = ["localhost", "LOCALHOST", "localhost:80", host, `${host.toUpperCase()}:443`];
      const paths = hostStarts.flatMap((start) => hosts.map((spelling) => `${start}${spelling}/users/3`));
      expect(paths.filter((path) => subject.match(path).length > 0)).toEqual([]);
    },
  );

  it.each(Object.keys(routers) as (keyof typeof routers)[])(
    "still matches a path, its query, and its hash on %s",
    async (name) => {
      const { router: subject } = await routers[name]();
      for (const path of ["/users/3", "/users/3?tab=posts", "/users/3#top"]) {
        expect(subject.match(path).map((match) => match.pattern)).toEqual(["/users", "/users/:id"]);
      }
    },
  );
});

describe("block", () => {
  it("holds a navigation while the blocker returns true, and drops it on cancel", async () => {
    const { navigation, router, start } = setup();
    start();
    const destinations: (URL | null)[] = [];
    router.block((destination) => {
      destinations.push(destination);
      return true;
    });
    await expect(navigation.navigate("/users").finished).rejects.toMatchObject({ name: "AbortError" });
    expect(destinations.map((url) => url?.href)).toEqual(["https://app.test/users"]);
    const blocked = router.getState().blocked;
    expect(blocked?.url.href).toBe("https://app.test/users");
    blocked?.cancel();
    expect(router.getState().blocked).toBeNull();
    expect(navigation.historyUrls).toEqual(["https://app.test/"]);
  });

  it("clears the held navigation when the blocker holding it is removed and the others let it through", async () => {
    const { router, start } = setup();
    start();
    const offHolding = router.block(() => true);
    router.block(() => false);
    await router.navigate("/users").catch(() => {});
    expect(router.getState().blocked).not.toBeNull();
    offHolding();
    expect(router.getState().blocked).toBeNull();
  });

  it("keeps the held navigation when a blocker that still holds it remains", async () => {
    const { router, start } = setup();
    start();
    const offFirst = router.block(() => true);
    router.block((destination) => destination?.pathname === "/users");
    await router.navigate("/users").catch(() => {});
    const held = router.getState().blocked;
    offFirst();
    expect(router.getState().blocked).toBe(held);
  });

  it("drops a held navigation once another the blockers let through leaves the page", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block((destination) => destination?.pathname === "/users/1");
    void navigation.navigate("/users/1");
    expect(router.getState().blocked?.url.pathname).toBe("/users/1");
    await navigation.navigate("/users").finished;
    expect(router.getState().blocked).toBeNull();
  });

  it("lets a navigation through when the blocker returns false", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => false);
    await navigation.navigate("/users").finished;
    expect(patternsOf(router.getState())).toEqual(["/users", "/users"]);
  });

  it("runs a held push again past every blocker on proceed", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/users/1", { state: { a: 1 } });
    const push = vi.spyOn(navigation, "navigate");
    router.getState().blocked?.proceed();
    expect(push).toHaveBeenCalledWith("https://app.test/users/1", {
      history: "push",
      state: { a: 1 },
      info: expect.anything(),
    });
    await vi.waitFor(() => expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]));
    expect(router.getState().blocked).toBeNull();
    // The bypass covers one navigation only.
    await expect(navigation.navigate("/").finished).rejects.toMatchObject({ name: "AbortError" });
  });

  it("ignores proceed after the held navigation was settled, by proceed or cancel", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/elsewhere");
    const first = router.getState().blocked;
    first?.proceed();
    first?.proceed();
    void navigation.navigate("/other");
    const second = router.getState().blocked;
    second?.cancel();
    second?.proceed();
    expect(navigation.loads).toEqual(["https://app.test/elsewhere"]);
  });

  it("holds back and forward when the browser lets the page cancel them, and traverses on proceed", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    router.block(() => true);
    await expect(navigation.back().finished).rejects.toMatchObject({ name: "AbortError" });
    router.getState().blocked?.proceed();
    await vi.waitFor(() => expect(patternsOf(router.getState())).toEqual(["/"]));
  });

  it("lets back and forward through when the browser does not let the page cancel them", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    navigation.isTraversalCancelable = false;
    router.block(() => true);
    await navigation.back().finished;
    expect(patternsOf(router.getState())).toEqual(["/"]);
    expect(router.getState().blocked).toBeNull();
  });

  it("holds a reload and reloads on proceed", () => {
    const { navigation, router, start } = setup({ url: "https://app.test/users/1" });
    start();
    router.block(() => true);
    void navigation.reload();
    expect(navigation.loads).toEqual([]);
    router.getState().blocked?.proceed();
    expect(navigation.loads).toEqual(["https://app.test/users/1"]);
  });

  it("does not hold a fragment change", async () => {
    const { navigation, router, start } = setup({ url: "https://app.test/users/1" });
    start();
    router.block(() => true);
    await navigation.navigate("#x").finished;
    expect(router.getState().location?.hash).toBe("#x");
  });

  describe("on the page on screen", () => {
    // A form page with unsaved changes: its blocker holds every navigation it is asked about.
    const form = () => {
      const action = vi.fn(async () => "saved");
      const load = vi.fn(() => "note");
      const tree = [route("/", {}), route("/notes/:id", { load, action }), route("/other", { action })] as const;
      const context = setup({ url: "https://app.test/notes/1?mode=edit", routes: tree });
      context.start();
      const asked: (string | undefined)[] = [];
      context.router.block((destination) => {
        asked.push(destination?.href);
        return true;
      });
      return { ...context, action, load, asked };
    };

    it("does not hold router.reload()", async () => {
      const { router, asked, load } = form();
      await expect(router.reload()).resolves.toBe(true);
      expect(asked).toEqual([]);
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("does not hold router.invalidate()", async () => {
      const { router, asked, load } = form();
      await expect(router.invalidate()).resolves.toBe(true);
      expect(asked).toEqual([]);
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("does not hold a submission to the page's own action", async () => {
      const { navigation, router, asked, action } = form();
      await navigation.submit("/notes/1?mode=edit", new FormData()).finished;
      expect(asked).toEqual([]);
      expect(action).toHaveBeenCalledOnce();
      expect(router.getState().blocked).toBeNull();
    });

    it("does not hold a navigation to the URL on screen", async () => {
      const { router, asked } = form();
      await expect(router.navigate(new URL("https://app.test/notes/1?mode=edit"))).resolves.toBe(true);
      expect(asked).toEqual([]);
    });

    it.each([
      [
        "another query",
        (context: ReturnType<typeof form>) => context.router.navigate(new URL("https://app.test/notes/1")),
      ],
      [
        "another path",
        (context: ReturnType<typeof form>) => context.router.navigate(new URL("https://app.test/notes/2?mode=edit")),
      ],
      [
        "a submission to another URL",
        async (context: ReturnType<typeof form>) => {
          try {
            await context.navigation.submit("/other", new FormData()).finished;
          } catch {
            // The blocker cancels the submission.
          }
        },
      ],
    ])("still holds a navigation to %s", async (_, go) => {
      const context = form();
      await go(context);
      expect(context.asked).toHaveLength(1);
      expect(context.router.getState().blocked).not.toBeNull();
      expect(context.action).not.toHaveBeenCalled();
    });

    // The user follows a link away from the form, and the blocker holds it.
    const hold = (context: ReturnType<typeof form>) => {
      void context.navigation.navigate("/notes/2");
      const held = context.router.getState().blocked;
      expect(held?.url.pathname).toBe("/notes/2");
      return held;
    };

    it.each([
      [
        "the reload after an action the held navigation interrupted",
        async (context: ReturnType<typeof form>) => {
          const saving = Promise.withResolvers<void>();
          context.action.mockImplementationOnce(async () => {
            await saving.promise;
            return "saved";
          });
          // oxlint-disable-next-line promise/prefer-await-to-then -- awaiting would wait for the action the test holds
          context.navigation.submit("/notes/1?mode=edit", new FormData()).finished.catch(() => {});
          await vi.waitFor(() => expect(context.action).toHaveBeenCalledOnce());
          const held = hold(context);
          saving.resolve();
          await vi.waitFor(() => expect(context.load).toHaveBeenCalledTimes(2));
          return held;
        },
      ],
      [
        "router.reload()",
        async (context: ReturnType<typeof form>) => {
          const held = hold(context);
          await expect(context.router.reload()).resolves.toBe(true);
          expect(context.load).toHaveBeenCalledTimes(2);
          return held;
        },
      ],
      [
        "router.invalidate()",
        async (context: ReturnType<typeof form>) => {
          const held = hold(context);
          await expect(context.router.invalidate()).resolves.toBe(true);
          expect(context.load).toHaveBeenCalledTimes(2);
          return held;
        },
      ],
      [
        "a link to a #section",
        async (context: ReturnType<typeof form>) => {
          const held = hold(context);
          await context.navigation.navigate("#section").finished;
          expect(context.router.getState().location?.hash).toBe("#section");
          return held;
        },
      ],
      [
        "a link to the URL on screen",
        async (context: ReturnType<typeof form>) => {
          const held = hold(context);
          const published = context.states.length;
          await context.navigation.navigate("/notes/1?mode=edit").finished;
          expect(context.states.length).toBeGreaterThan(published);
          return held;
        },
      ],
      [
        "a submission to the page's own action",
        async (context: ReturnType<typeof form>) => {
          const held = hold(context);
          await context.navigation.submit("/notes/1?mode=edit", new FormData()).finished;
          expect(context.action).toHaveBeenCalledOnce();
          return held;
        },
      ],
    ])("keeps a held navigation through %s, which stays on the page", async (_, go) => {
      const context = form();
      const held = await go(context);
      expect(context.router.getState().blocked).toBe(held);
      expect(context.asked).toEqual(["https://app.test/notes/2"]);
      held?.proceed();
      await vi.waitFor(() => expect(context.router.getState().location?.pathname).toBe("/notes/2"));
    });

    // The editor's session expired while the user typed: a guard sends its Save to the login page.
    const expiring = () => {
      let isExpired = false;
      const action = vi.fn(() => {
        throw redirect("/");
      });
      const guard = () => {
        if (isExpired) {
          throw redirect("/login" as never);
        }
      };
      const tree = [route("/", {}), route("/login", {}), route("/notes/:id", { guard, action })] as const;
      const context = setup({ url: "https://app.test/notes/1", routes: tree });
      context.start();
      const asked: (string | undefined)[] = [];
      context.router.block((destination) => {
        asked.push(destination?.pathname);
        return true;
      });
      return { ...context, action, expire: () => (isExpired = true), asked };
    };

    it.each([
      [
        "a submission",
        async (context: ReturnType<typeof expiring>) => {
          try {
            await context.navigation.submit("/notes/1", new FormData()).finished;
          } catch {
            // The redirect replaces the submission.
          }
        },
      ],
      ["router.reload()", (context: ReturnType<typeof expiring>) => context.router.reload()],
    ])("holds a guard's redirect away from the page on screen after %s", async (_, go) => {
      const context = expiring();
      context.expire();
      await go(context);
      await vi.waitFor(() => expect(context.router.getState().blocked?.url.pathname).toBe("/login"));
      expect(context.asked).toEqual(["/login"]);
      expect(context.router.getState().location?.pathname).toBe("/notes/1");
      expect(context.router.getState().pending).toBeNull();
      expect(context.action).not.toHaveBeenCalled();
      context.router.getState().blocked?.proceed();
      await vi.waitFor(() => expect(context.router.getState().location?.pathname).toBe("/login"));
    });

    it("lets the action's own redirect through after a save", async () => {
      const context = expiring();
      try {
        await context.navigation.submit("/notes/1", new FormData()).finished;
      } catch {
        // The redirect replaces the submission.
      }
      await vi.waitFor(() => expect(context.router.getState().location?.pathname).toBe("/"));
      expect(context.asked).toEqual([]);
      expect(context.router.getState().blocked).toBeNull();
    });

    it("holds a navigation to the page still loading, which is not on screen yet", async () => {
      const slow = Promise.withResolvers<void>();
      const tree = [
        route("/notes/:id", { guard: ({ params }) => (params.id === "2" ? slow.promise : undefined) }),
      ] as const;
      const { navigation, router, start } = setup({ url: "https://app.test/notes/1", routes: tree });
      start();
      let isDirty = false;
      router.block(() => isDirty);
      void navigation.navigate("/notes/2");
      await vi.waitFor(() => expect(router.getState().pending?.location.pathname).toBe("/notes/2"));
      expect(router.getState().location?.pathname).toBe("/notes/1");
      // The user types into the page still on screen, then follows the same link again.
      isDirty = true;
      const again = navigation.navigate("/notes/2").finished;
      expect(router.getState().blocked?.url.pathname).toBe("/notes/2");
      slow.resolve();
      await expect(again).rejects.toMatchObject({ name: "AbortError" });
    });
  });

  it("does not let a failed proceed open the way for the next navigation", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    router.block(() => true);
    void navigation.back();
    const blocked = router.getState().blocked;
    vi.spyOn(navigation, "traverseTo").mockImplementation(() => {
      const error = new DOMException("gone", "InvalidStateError");
      return { committed: Promise.reject(error), finished: Promise.reject(error) };
    });
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    blocked?.proceed();
    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ name: "InvalidStateError" })),
    );
    await expect(navigation.navigate("/").finished).rejects.toMatchObject({ name: "AbortError" });
  });

  it("clears a held navigation when the last blocker is removed", () => {
    const { navigation, router, start } = setup();
    start();
    const unblock = router.block(() => true);
    void navigation.navigate("/users");
    unblock();
    expect(router.getState().blocked).toBeNull();
  });

  it("asks the browser to confirm leaving the page only while a blocker is registered and the router is started", () => {
    const add = vi.spyOn(globalThis, "addEventListener");
    const { router, start } = setup();
    const unblock = router.block((destination) => destination === null);
    expect(add).not.toHaveBeenCalledWith("beforeunload", expect.anything());
    start();
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    unblock();
    const later = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });

  it("leaves a form submission to the browser's own prompt instead of holding it, since a replay would drop its body", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.submit("/elsewhere", new FormData());
    expect(router.getState().blocked).toBeNull();
    expect(navigation.loads).toEqual(["https://app.test/elsewhere"]);
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it("does not ask to confirm the page unload a proceed causes", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/elsewhere");
    router.getState().blocked?.proceed();
    expect(navigation.loads).toEqual(["https://app.test/elsewhere"]);
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });

  it("does not ask to confirm a proceed's unload when the browser fires beforeunload before navigate", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/elsewhere");
    const original = navigation.navigate.bind(navigation);
    const unload = new Event("beforeunload", { cancelable: true });
    vi.spyOn(navigation, "navigate").mockImplementation((url, options) => {
      globalThis.dispatchEvent(unload);
      return original(url, options);
    });
    router.getState().blocked?.proceed();
    expect(unload.defaultPrevented).toBe(false);
    expect(navigation.loads).toEqual(["https://app.test/elsewhere"]);
  });

  it("asks to confirm an unload again once another navigation starts after a proceed", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/elsewhere");
    router.getState().blocked?.proceed();
    await expect(navigation.navigate("/users").finished).rejects.toMatchObject({ name: "AbortError" });
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it("does not hold a navigation leaving the page after the browser's own prompt confirmed it, as WebKit orders them", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    void navigation.navigate("/elsewhere");
    expect(router.getState().blocked).toBeNull();
    expect(navigation.loads).toEqual(["https://app.test/elsewhere"]);
  });

  it("holds a navigation leaving the page once a task passed since the user stayed at the browser's prompt", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    void navigation.navigate("/elsewhere");
    expect(router.getState().blocked?.url.pathname).toBe("/elsewhere");
    expect(navigation.loads).toEqual([]);
  });

  it.each(["pointerdown", "keydown"])(
    "holds a navigation leaving the page after a %s that followed the browser's prompt",
    (type) => {
      const { navigation, router, start } = setup();
      start();
      router.block(() => true);
      globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
      globalThis.dispatchEvent(new Event(type));
      void navigation.navigate("/elsewhere");
      expect(router.getState().blocked?.url.pathname).toBe("/elsewhere");
    },
  );

  it("still holds an in-app navigation after the user stayed at the browser's prompt", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    void navigation.navigate("/users");
    expect(router.getState().blocked?.url.pathname).toBe("/users");
  });

  it("still prompts for a page unload that follows a navigation the browser's earlier prompt let through", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    void navigation.navigate("/elsewhere");
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it("lets the browser's earlier prompt through one navigation only", () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    void navigation.navigate("/users");
    router.getState().blocked?.cancel();
    void navigation.navigate("/elsewhere");
    expect(router.getState().blocked?.url.pathname).toBe("/elsewhere");
  });

  it("still prompts before the page unloads after a proceed that stayed in the app", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/users");
    router.getState().blocked?.proceed();
    await vi.waitFor(() => expect(patternsOf(router.getState())).toEqual(["/users", "/users"]));
    const unload = new Event("beforeunload", { cancelable: true });
    globalThis.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it("asks every blocker, so each knows whether it is the one holding", async () => {
    const { navigation, router, start } = setup();
    start();
    const second = vi.fn(() => false);
    router.block(() => true);
    router.block(second);
    await navigation.navigate("https://app.test/users").committed.catch(() => {});
    expect(second).toHaveBeenCalledOnce();
  });

  it("removes each registration of the same blocker separately", async () => {
    const { navigation, router, start } = setup();
    start();
    const blocker = (): boolean => true;
    const first = router.block(blocker);
    router.block(blocker);
    first();
    await expect(navigation.navigate("/users").finished).rejects.toMatchObject({ name: "AbortError" });
  });

  it("holds a navigation leaving the page when a blocker throws, and reports the error", () => {
    const { navigation, router, start } = setup();
    start();
    const failure = new Error("blocker failed");
    router.block(() => {
      throw failure;
    });
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    void navigation.navigate("/elsewhere");
    expect(router.getState().blocked?.url.pathname).toBe("/elsewhere");
    expect(navigation.loads).toEqual([]);
    expect(reportError).toHaveBeenCalledWith(failure);
  });

  it("is a RouterError class instances can be checked against", () => {
    expect(new RouterError("router.invalid_route", "x")).toBeInstanceOf(Error);
  });
});

describe("listener failures", () => {
  it("reports a listener that throws while starting, and still returns a working stop", () => {
    const { navigation, router } = setup({ url: "https://app.test/users" });
    const failure = new Error("listener failed");
    router.subscribe(() => {
      throw failure;
    });
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const stop = router.start();
    stop();
    return vi.waitFor(() => {
      expect(reportError).toHaveBeenCalledWith(failure);
      void navigation.navigate("/users/1");
      expect(navigation.loads).toEqual(["https://app.test/users/1"]);
    });
  });

  it("reports a listener promise that rejects outside an intercepted navigation", async () => {
    const { navigation, router, start } = setup();
    start();
    const failure = new Error("listener failed");
    router.subscribe(async () => {
      throw failure;
    });
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    router.block(() => true);
    void navigation.navigate("/users");
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(failure));
  });

  it("rejects navigate with the error of a listener that fails during the navigation", async () => {
    const { router, start } = setup();
    start();
    const failure = new Error("listener failed");
    router.subscribe(async (state) => {
      if (state.pending === null) {
        throw failure;
      }
    });
    await expect(router.navigate("/users")).rejects.toBe(failure);
  });
});

describe("replaying a held navigation", () => {
  it("does not let the next navigation past the blockers when the replay throws", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    router.block(() => true);
    void navigation.back();
    vi.spyOn(navigation, "traverseTo").mockImplementation(() => {
      throw new DOMException("gone", "InvalidStateError");
    });
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    router.getState().blocked?.proceed();
    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ name: "InvalidStateError" })),
    );
    await expect(navigation.navigate("/").finished).rejects.toMatchObject({ name: "AbortError" });
  });

  it("lets only the replay past the blockers, not a navigation that starts before it", async () => {
    const { navigation, router, start } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    router.block(() => true);
    void navigation.back();
    const original = navigation.traverseTo.bind(navigation);
    const traversals: (() => void)[] = [];
    // A browser queues a traversal, so a navigation started in the same turn fires its event first.
    vi.spyOn(navigation, "traverseTo").mockImplementation((key, options) => {
      let result: ReturnType<typeof original> | undefined;
      traversals.push(() => {
        result = original(key, options);
      });
      const pending = new Promise<NavigationHistoryEntry>(() => {});
      return { committed: result?.committed ?? pending, finished: result?.finished ?? pending };
    });
    router.getState().blocked?.proceed();
    void router.navigate("/users");
    expect(router.getState().blocked?.url.pathname).toBe("/users");
    router.getState().blocked?.cancel();
    for (const traverse of traversals) {
      traverse();
    }
    await vi.waitFor(() => expect(patternsOf(router.getState())).toEqual(["/"]));
  });

  it("asks before the page unloads again when a replay leaving the page is cancelled", async () => {
    const { navigation, router, start } = setup();
    start();
    router.block(() => true);
    void navigation.navigate("/elsewhere");
    const cancelNext = (event: Event): void => {
      event.preventDefault();
    };
    navigation.addEventListener("navigate", cancelNext, { once: true });
    router.getState().blocked?.proceed();
    expect(navigation.loads).toEqual([]);
    await vi.waitFor(() => {
      const unload = new Event("beforeunload", { cancelable: true });
      globalThis.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(true);
    });
  });
});

describe("a catch-all page", () => {
  const app = [
    route("/"),
    route("/notes/:id", {
      guard: ({ params }) => {
        if (params.id === "gone") {
          notFound();
        }
      },
    }),
    route("/*", { notFound: true }),
  ] as const;

  it.each([
    ["a link", (navigation: FakeNavigation) => void navigation.navigate("/oauth/authorize?client_id=1")],
    [
      "a replacing navigation",
      (navigation: FakeNavigation) => void navigation.navigate("/oauth/authorize?client_id=1", { history: "replace" }),
    ],
  ])("leaves %s to a URL only it matches to the browser", async (_, go) => {
    const { navigation, router, start } = setup({ routes: app });
    start();
    go(navigation);
    await vi.waitFor(() => expect(navigation.documentLoads).toEqual(["https://app.test/oauth/authorize?client_id=1"]));
    expect(router.getState().location?.pathname).toBe("/");
    expect(patternsOf(router.getState())).toEqual(["/"]);
  });

  it("leaves navigate() to a URL only it matches to the browser", async () => {
    const { navigation, router, start } = setup({ routes: app });
    start();
    void router.navigate(new URL("https://app.test/api/export.csv"));
    await vi.waitFor(() => expect(navigation.documentLoads).toEqual(["https://app.test/api/export.csv"]));
    expect(patternsOf(router.getState())).toEqual(["/"]);
  });

  // As a browser does when the server answers with a download or a 204. Firefox needs the router's own settling,
  // which `router.spec.ts` covers.
  it("resolves navigate() left to the browser to false once another navigation starts", async () => {
    const { navigation, router, start } = setup({ routes: app });
    start();
    const leaving = router.navigate(new URL("https://app.test/api/export.csv"));
    await vi.waitFor(() => expect(navigation.documentLoads).toHaveLength(1));
    expect(router.getState().pending).toBeNull();
    await expect(router.navigate(new URL("https://app.test/notes/1"))).resolves.toBe(true);
    await expect(leaving).resolves.toBe(false);
  });

  it("leaves a guard's redirect to a URL only it matches to the browser", async () => {
    const tree = [
      route("/"),
      route("/connect", {
        guard: () => {
          throw redirect("/*" as never, { params: { "*": "oauth/authorize" } } as never);
        },
      }),
      route("/*", { notFound: true }),
    ] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    void router.navigate("/connect" as never);
    await vi.waitFor(() => expect(navigation.documentLoads).toEqual(["https://app.test/oauth/authorize"]));
  });

  it("does not preload a URL only it matches, which the router leaves to the browser", async () => {
    const preload = vi.fn();
    const load = vi.fn();
    const control = vi.fn();
    const tree = [
      route("/"),
      route("/users/:id", { preload: control }),
      route("/*", { notFound: true, preload, load }),
    ];
    const { router, start } = setup({ routes: tree });
    start();
    router.preload(new URL("https://app.test/api/export.csv"));
    router.preload(new URL("https://app.test/users/1"));
    await vi.waitFor(() => expect(control).toHaveBeenCalledOnce());
    expect(preload).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("renders on the first page", () => {
    const { router, start } = setup({ url: "https://app.test/missing", routes: app });
    start();
    expect(patternsOf(router.getState())).toEqual(["/*"]);
  });

  it("renders when a guard sends a matched URL there with notFound()", async () => {
    const { navigation, router, start } = setup({ routes: app });
    start();
    await expect(router.navigate("/notes/:id" as never, { params: { id: "gone" } } as never)).resolves.toBe(true);
    expect(navigation.documentLoads).toEqual([]);
    expect(patternsOf(router.getState())).toEqual(["/*"]);
  });
});

describe("guard", () => {
  const guarded = (guard: () => void | Promise<void>) =>
    [route("/", {}), route("/login", {}), route("/admin", { guard }, (route) => [route("/"), route("/:id")])] as const;

  const toLogin = (): never => {
    throw redirect("/login" as never);
  };

  it("replaces a navigation with the target a guard throws, past the blockers", async () => {
    const { navigation, router, start } = setup({ routes: guarded(toLogin) });
    start();
    router.block((url) => url?.pathname === "/login");
    await expect(router.navigate("/admin" as never)).resolves.toBe(false);
    await vi.waitFor(() => expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/login"]));
    expect(patternsOf(router.getState())).toEqual(["/login"]);
    expect(router.getState().blocked).toBeNull();
  });

  it("builds the target of a redirect() under basePath", async () => {
    const tree = [
      route("/", {}),
      route("/login", { search: (query) => ({ next: query.get("next") ?? "" }) }),
      route("/teams/:team", {
        guard: async ({ location }) => {
          throw redirect("/login" as never, { search: { next: location.pathname }, hash: "form" } as never);
        },
      }),
    ] as const;
    const { navigation, router, start } = setup({ routes: tree, url: "https://app.test/app/", basePath: "/app" });
    start();
    await router.navigate("/teams/:team" as never, { params: { team: "a" } } as never);
    await vi.waitFor(() =>
      expect(navigation.historyUrls.at(-1)).toBe("https://app.test/app/login?next=%2Fteams%2Fa#form"),
    );
    expect(patternsOf(router.getState())).toEqual(["/login"]);
  });

  it("goes to a URL of the page's origin that redirect() names", async () => {
    const { navigation, router, start } = setup({
      routes: guarded(() => {
        throw redirect(new URL("https://app.test/login?next=%2Fadmin"));
      }),
    });
    start();
    await router.navigate("/admin" as never);
    await vi.waitFor(() => expect(navigation.historyUrls.at(-1)).toBe("https://app.test/login?next=%2Fadmin"));
    expect(patternsOf(router.getState())).toEqual(["/login"]);
  });

  it("fails the navigation for a redirect() to another origin", async () => {
    const { navigation, router, start } = setup({
      routes: guarded(() => {
        throw redirect(new URL("https://evil.test/"));
      }),
    });
    start();
    await expect(router.navigate("/admin" as never)).rejects.toMatchObject({ code: "router.invalid_target" });
    expect(navigation.historyUrls.map((url) => new URL(url).origin)).not.toContain("https://evil.test");
  });

  it("loads another site's URL as a document when redirect() marks it external", async () => {
    const { navigation, router, start } = setup({
      routes: guarded(() => {
        throw redirect(new URL("https://client.test/callback?code=1"), { external: true });
      }),
    });
    start();
    const asked: (string | undefined)[] = [];
    router.block((destination) => {
      asked.push(destination?.href);
      return destination?.origin === "https://client.test";
    });
    await expect(router.navigate("/admin" as never)).resolves.toBe(false);
    expect(navigation.documentLoads).toEqual(["https://client.test/callback?code=1"]);
    expect(asked).toEqual(["https://app.test/admin"]);
    expect(router.getState().blocked).toBeNull();
    expect(router.getState().pending).toBeNull();
  });

  // Each spelling the URL parser reads as a scheme that runs script or builds a document in the app's origin.
  const scriptUrls = [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "DATA:text/html,x",
    "vbscript:msgbox(1)",
  ];

  it.each(scriptUrls)("refuses an external redirect() to %j, which would run in the app's origin", async (href) => {
    const { navigation, router, start } = setup({
      routes: guarded(() => {
        throw redirect(new URL(href), { external: true });
      }),
    });
    start();
    await expect(router.navigate("/admin" as never)).rejects.toMatchObject({
      code: "router.invalid_target",
      message: `Cannot redirect to a ${new URL(href).protocol} URL.`,
    });
    expect(navigation.documentLoads).toEqual([]);
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/admin"]);
  });

  it("follows an external redirect() to an app's own scheme, as a native app's callback", async () => {
    const { navigation, router, start } = setup({
      routes: guarded(() => {
        throw redirect(new URL("com.example.app:/oauth2redirect?code=1"), { external: true });
      }),
    });
    start();
    await expect(router.navigate("/admin" as never)).resolves.toBe(false);
    expect(navigation.documentLoads).toEqual(["com.example.app:/oauth2redirect?code=1"]);
  });

  // A team page whose member level's guard throws `failure` while `failing` is set; every hook is counted.
  const failingTeam = (failure: Error) => {
    const state = { failing: true };
    const calls: string[] = [];
    const tree = [
      route("/", {}),
      route(
        "/teams/:team",
        {
          guard: () => void calls.push("team guard"),
          load: () => {
            calls.push("team load");
            return "team";
          },
        },
        (route) => [
          route(
            "/:member",
            {
              guard: () => {
                calls.push("member guard");
                if (state.failing) {
                  throw failure;
                }
              },
              preload: () => void calls.push("member preload"),
              load: () => {
                calls.push("member load");
                return "member";
              },
            },
            (route) => [
              route("/", {
                preload: () => void calls.push("profile preload"),
                load: () => {
                  calls.push("profile load");
                  return "profile";
                },
              }),
            ],
          ),
        ],
      ),
    ] as const;
    return { state, calls, tree };
  };

  const dataOf = (match: { readonly data: unknown } | undefined): unknown => {
    try {
      return match?.data;
    } catch (error) {
      return { threw: error };
    }
  };

  it("shows the page with a guard's error on its level and the levels below, loading none of them", async () => {
    const failure = new Error("session check failed");
    const { calls, tree } = failingTeam(failure);
    const { router, start } = setup({ routes: tree });
    start();
    await expect(router.navigate("/teams/a/b" as never)).resolves.toBe(true);
    const { location, matches } = router.getState();
    expect(location?.pathname).toBe("/teams/a/b");
    expect(patternsOf(router.getState())).toEqual(["/teams/:team", "/teams/:team/:member", "/teams/:team/:member"]);
    expect(matches.map(dataOf)).toEqual(["team", { threw: failure }, { threw: failure }]);
    expect(calls).toEqual(["team guard", "member guard", "team load"]);
    const { guardError } = getInternals(router);
    expect(matches.map((match) => guardError(match))).toEqual([null, { error: failure }, null]);
  });

  it("shows the page a link opens with the error its guard throws", async () => {
    const failure = new Error("session check failed");
    const { tree } = failingTeam(failure);
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/teams/a/b").finished;
    expect(router.getState().location?.pathname).toBe("/teams/a/b");
    expect(dataOf(router.getState().matches[1])).toEqual({ threw: failure });
  });

  it("shows the first page with the error its guard throws", async () => {
    const failure = new Error("session check failed");
    const { calls, tree } = failingTeam(failure);
    const { router, start } = setup({ routes: tree, url: "https://app.test/teams/a/b" });
    start();
    await vi.waitFor(() => expect(router.getState().matches).toHaveLength(3));
    expect(router.getState().matches.map(dataOf)).toEqual(["team", { threw: failure }, { threw: failure }]);
    expect(calls).not.toContain("member load");
  });

  it("reports a guard's error and commits the page it failed on", async () => {
    const failure = new Error("session check failed");
    const { tree } = failingTeam(failure);
    const { router, start } = setup({ routes: tree });
    start();
    const events: InspectEvent[] = [];
    router.inspect((event) => events.push(event));
    await router.navigate("/teams/a/b" as never);
    expect(events).toContainEqual(expect.objectContaining({ type: "guard-end", outcome: "error", error: failure }));
    expect(events).toContainEqual(expect.objectContaining({ type: "navigation-commit" }));
    expect(events).not.toContainEqual(expect.objectContaining({ type: "navigation-cancel" }));
  });

  it.each([
    ["reload()", (router: AnyRouter) => router.reload()],
    ["a navigation to the same page", (router: AnyRouter) => router.navigate("/teams/a/b" as never)],
  ])("asks a guard that failed again on %s, then loads what it lets through", async (_, again) => {
    const failure = new Error("session check failed");
    const { state, calls, tree } = failingTeam(failure);
    const { router, start } = setup({ routes: tree });
    start();
    await router.navigate("/teams/a/b" as never);
    state.failing = false;
    calls.length = 0;
    await expect(again(router)).resolves.toBe(true);
    expect(calls).toContain("member guard");
    expect(router.getState().matches.map(dataOf)).toEqual(["team", "member", "profile"]);
    expect(router.getState().matches.map((match) => getInternals(router).guardError(match))).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("shows the route when every guard returns, asking parents first with each one's params", async () => {
    const calls: string[] = [];
    const tree = [
      route(
        "/teams/:team",
        {
          guard: ({ params }) => {
            calls.push(`team ${params.team}`);
          },
        },
        (route) => [
          route("/:member", {
            guard: async ({ params, search }) => {
              calls.push(`member ${params.team}/${params.member} ${JSON.stringify(search)}`);
            },
            search: (query) => ({ tab: query.get("tab") ?? "bio" }),
          }),
        ],
      ),
    ] as const;
    const { router, start } = setup({ routes: tree, url: "https://app.test/" });
    start();
    await expect(router.navigate("/teams/a/b" as never)).resolves.toBe(true);
    expect(calls).toEqual(["team a", 'member a/b {"tab":"bio"}']);
    expect(patternsOf(router.getState())).toEqual(["/teams/:team", "/teams/:team/:member"]);
  });

  it("shows nothing a guard holds before it answers, even before start", async () => {
    let allow!: () => void;
    const answer = new Promise<void>((resolve) => {
      allow = resolve;
    });
    const { router, start } = setup({ routes: guarded(() => answer), url: "https://app.test/admin/1" });
    expect(router.getState().matches).toEqual([]);
    expect(router.getState().location?.pathname).toBe("/admin/1");
    start();
    expect(router.getState().matches).toEqual([]);
    allow();
    await vi.waitFor(() => expect(patternsOf(router.getState())).toEqual(["/admin", "/admin/:id"]));
  });

  it("asks again on a same-URL navigation, but not for a fragment change on the page it let through", async () => {
    const guard = vi.fn();
    const { navigation, router, start } = setup({ routes: guarded(guard), url: "https://app.test/admin" });
    start();
    await vi.waitFor(() => expect(router.getState().matches).toHaveLength(2));
    await navigation.navigate("/admin#top").finished;
    expect(guard).toHaveBeenCalledTimes(1);
    await router.navigate("/admin" as never);
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it("runs no action of a page whose guard throws an error, and shows that error", async () => {
    const failure = new Error("session check failed");
    const action = vi.fn(() => "saved");
    const { navigation, router, start } = setup({
      routes: [
        route("/"),
        route("/edit", {
          guard: () => {
            throw failure;
          },
          action,
        }),
      ],
    });
    start();
    await navigation.submit("/edit", new FormData()).finished;
    expect(action).not.toHaveBeenCalled();
    expect(router.getState().location?.pathname).toBe("/edit");
    expect(router.getState().matches.map(dataOf)).toEqual([{ threw: failure }]);
  });

  it("shows the page a layout's guard failed on with its error on every level", async () => {
    const failure = new Error("guard failed");
    const { router, start } = setup({
      routes: guarded(() => {
        throw failure;
      }),
    });
    start();
    await expect(router.navigate("/admin" as never)).resolves.toBe(true);
    expect(router.getState().matches.map(dataOf)).toEqual([{ threw: failure }, { threw: failure }]);
  });

  it("replaces the page through the lazy adapter on a guard redirect", async () => {
    vi.stubGlobal("navigation", undefined);
    const navigation = new FakeNavigation("https://app.test/admin");
    historyFactory.mockReturnValue(asNavigation(navigation));
    const router = createRouter({ routes: guarded(toLogin) });
    stops.push(router.start());
    await vi.waitFor(() => expect(navigation.historyUrls).toEqual(["https://app.test/login"]));
    expect(patternsOf(router.getState())).toEqual(["/login"]);
  });
});

describe("preload", () => {
  it("calls each level's preload when a navigation enters it, without waiting for it", async () => {
    const calls: string[] = [];
    const never = new Promise(() => {});
    const tree = [
      route("/", {}),
      route(
        "/users",
        {
          preload: ({ location }) => {
            calls.push(`users ${location.pathname}`);
            return never;
          },
        },
        (route) => [
          route("/:id", {
            preload: ({ params, signal }) => {
              calls.push(`user ${params.id} ${signal.aborted}`);
            },
          }),
        ],
      ),
    ] as const;
    const { router, start } = setup({ routes: tree });
    start();
    await expect(router.navigate("/users/:id", { params: { id: "1" } })).resolves.toBe(true);
    expect(calls).toEqual(["users /users/1", "user 1 false"]);
  });

  it("preloads a target on request, such as when a link is pointed at", async () => {
    const preload = vi.fn();
    const tree = [route("/", {}), route("/users/:id", { preload })] as const;
    const { router } = setup({ routes: tree });
    router.preload("/users/:id", { params: { id: "7" } });
    await vi.waitFor(() => expect(preload).toHaveBeenCalledWith(expect.objectContaining({ params: { id: "7" } })));
    expect(router.getState().location?.pathname).toBe("/");
  });

  it("preloads the page shown on start", async () => {
    const preload = vi.fn();
    const { start } = setup({ routes: [route("/", { preload })], url: "https://app.test/" });
    start();
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(1));
  });

  it("reports a preload that fails instead of failing the navigation", async () => {
    const failure = new Error("chunk failed");
    const tree = [route("/", {}), route("/users", { preload: () => Promise.reject(failure) })] as const;
    const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
    const { router, start } = setup({ routes: tree });
    start();
    await expect(router.navigate("/users")).resolves.toBe(true);
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(failure));
  });

  it("does not preload a route a guard sends away from", async () => {
    const preload = vi.fn();
    const guard = (): never => {
      throw redirect("/login" as never);
    };
    const tree = [route("/", {}), route("/login", {}), route("/admin", { guard, preload })] as const;
    const { router, start } = setup({ routes: tree });
    start();
    await router.navigate("/admin" as never);
    expect(preload).not.toHaveBeenCalled();
  });
});

describe("router.preload and guards", () => {
  it.each([
    [
      "a guard that redirects",
      () => {
        throw redirect("/" as never);
      },
    ],
    ["a guard that falls through with notFound()", notFound],
  ])("starts no load at or below %s, but runs the preload hooks", async (_, guard) => {
    const load = vi.fn();
    const preload = vi.fn();
    const fallback = vi.fn();
    const guardSpy = vi.fn(guard);
    const tree = [
      route("/", { load: () => "root" }, (route) => [route("/")]),
      route("/:slug", { guard: guardSpy, load, preload }),
      route("/*", { load: fallback }),
    ];
    const { router } = setup({ routes: tree, url: "https://app.test/elsewhere/deep" });
    router.preload("/admin" as never);
    await setImmediate();
    expect(guardSpy).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    expect(preload).toHaveBeenCalledOnce();
  });

  it("starts the loads of the levels above the first guarded one", async () => {
    const layout = vi.fn(() => "layout");
    const load = vi.fn();
    const tree = [
      route("/", {}),
      route("/app", { load: layout }, (route) => [
        route("/admin", {
          guard: () => {
            throw redirect("/" as never);
          },
          load,
        }),
      ]),
    ];
    const { router } = setup({ routes: tree });
    router.preload("/app/admin" as never);
    expect(layout).toHaveBeenCalledOnce();
    expect(load).not.toHaveBeenCalled();
  });

  it("starts loads below a guard that passed for the page on screen with the inputs it read unchanged", async () => {
    const guard = vi.fn(({ params }: { params: { team: string } }) => {
      void params.team;
    });
    const load = vi.fn();
    const tree = [route("/", {}), route("/t/:team", { guard }, (route) => [route("/a"), route("/b", { load })])];
    const { router, start } = setup({ routes: tree, url: "https://app.test/t/1/a" });
    start();
    await vi.waitFor(() => expect(router.getState().matches).toHaveLength(2));
    router.preload("/t/1/b" as never);
    expect(load).toHaveBeenCalledOnce();
    router.preload("/t/2/b" as never);
    expect(load).toHaveBeenCalledOnce();
    expect(guard).toHaveBeenCalledOnce();
  });
});

describe("load", () => {
  it("starts each level's load when a navigation enters it, and keeps the result on the match", async () => {
    const tree = [
      route("/", {}),
      route("/users/:id", { load: ({ params }) => ({ name: `user ${params.id}` }) }),
    ] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/users/1").finished;
    expect(router.getState().matches[0]?.data).toEqual({ name: "user 1" });
  });

  it("calls load before listeners hear of the navigation", async () => {
    const load = vi.fn(() => "data");
    const tree = [route("/", {}), route("/users", { load })] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    let calledFirst = false;
    router.subscribe(() => {
      calledFirst ||= load.mock.calls.length === 1;
    });
    await navigation.navigate("/users").finished;
    expect(calledFirst).toBe(true);
  });

  it("keeps a layout's data when only a child changes", async () => {
    const layout = vi.fn(() => ({}));
    const child = vi.fn(({ params }: { params: { id: string } }) => params.id);
    const tree = [
      route("/", {}),
      route("/users", { load: layout }, (route) => [route("/:id", { load: child })]),
    ] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/users/1").finished;
    const first = router.getState().matches[0]?.data;
    await navigation.navigate("/users/2").finished;
    expect(router.getState().matches[0]?.data).toBe(first);
    expect(router.getState().matches[1]?.data).toBe("2");
    expect(layout).toHaveBeenCalledTimes(1);
    expect(child).toHaveBeenCalledTimes(2);
  });

  it("loads again when the level's search values change", async () => {
    const load = vi.fn((q: string) => q);
    const tree = [
      route("/", {}),
      route("/users", { search: (params) => ({ q: params.get("q") ?? "" }), load: ({ search }) => load(search.q) }),
    ] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/users?q=a").finished;
    await navigation.navigate("/users?q=a#top").finished;
    expect(load).toHaveBeenCalledTimes(1);
    await navigation.navigate("/users?q=b").finished;
    expect(router.getState().matches[0]?.data).toBe("b");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads again once a search value its parser rejected is corrected", async () => {
    const parse = (value: string | null): number => {
      const n = Number(value);
      if (!Number.isInteger(n)) {
        throw new TypeError("n must be an integer");
      }
      return n;
    };
    const tree = [
      route("/", {}),
      route("/items", { search: (params) => ({ n: parse(params.get("n")) }), load: ({ search }) => search.n }),
    ] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/items?n=bad").finished.catch(() => undefined);
    await navigation.navigate("/items?n=2").finished;
    expect(router.getState().matches[0]?.data).toBe(2);
  });

  it("loads again on a navigation to the page already shown", async () => {
    let count = 0;
    const tree = [route("/", {}), route("/users", { load: () => ++count })] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/users").finished;
    await navigation.navigate("/users").finished;
    expect(router.getState().matches[0]?.data).toBe(2);
  });

  it("reuses what a preload loaded when the navigation lands on the same page", async () => {
    const load = vi.fn(() => ({}));
    const tree = [route("/", {}), route("/users/:id", { load })] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    router.preload("/users/:id", { params: { id: "1" } });
    expect(load).toHaveBeenCalledTimes(1);
    await navigation.navigate("/users/1").finished;
    expect(load).toHaveBeenCalledTimes(1);
    await navigation.navigate("/").finished;
    await navigation.navigate("/users/1").finished;
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("aborts the signal when the page is left before its load finished", async () => {
    let signal: AbortSignal | undefined;
    const tree = [
      route("/", {}),
      route("/users", {
        load: (context) => {
          signal = context.signal;
          return new Promise(() => undefined);
        },
      }),
    ] as const;
    const { start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/users").finished;
    expect(signal?.aborted).toBe(false);
    await navigation.navigate("/").finished;
    expect(signal?.aborted).toBe(true);
  });

  describe("across the history", () => {
    const counted = () => {
      const signals: AbortSignal[] = [];
      const load = vi.fn(async ({ params, signal }: { params: { id: string }; signal: AbortSignal }) => {
        signals.push(signal);
        return `user ${params.id}`;
      });
      const tree = [route("/", {}), route("/users/:id", { load })] as const;
      return { load, signals, ...setup({ routes: tree }) };
    };

    it("shows a page's finished data again on Back and Forward, without loading", async () => {
      const { load, signals, router, start, navigation } = counted();
      start();
      await navigation.navigate("/users/1").finished;
      const data = router.getState().matches[0]?.data;
      await data;
      await navigation.navigate("/users/2").finished;
      await navigation.back().finished;
      expect(router.getState().matches[0]?.data).toBe(data);
      await navigation.forward().finished;
      expect(load).toHaveBeenCalledTimes(2);
      expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
    });

    it("loads again for a new entry of the same page, and for reload()", async () => {
      const { load, router, start, navigation } = counted();
      start();
      await navigation.navigate("/users/1").finished;
      await router.getState().matches[0]?.data;
      await navigation.navigate("/").finished;
      await navigation.navigate("/users/1").finished;
      expect(load).toHaveBeenCalledTimes(2);
      await router.getState().matches[0]?.data;
      await navigation.navigate("/").finished;
      await navigation.back().finished;
      await router.reload();
      expect(load).toHaveBeenCalledTimes(3);
    });

    it("loads again on Back when the load failed", async () => {
      let count = 0;
      const tree = [
        route("/", {}),
        route("/users", {
          load: async () => {
            count += 1;
            throw new Error("load failed");
          },
        }),
      ] as const;
      const { router, start, navigation } = setup({ routes: tree });
      start();
      await navigation.navigate("/users").finished;
      await expect(router.getState().matches[0]?.data).rejects.toThrow("load failed");
      await navigation.navigate("/").finished;
      await navigation.back().finished;
      expect(count).toBe(2);
    });

    it("drops a page's data, aborting its signal, once its entry leaves the history", async () => {
      const { signals, router, start, navigation } = counted();
      start();
      await navigation.navigate("/users/1").finished;
      await router.getState().matches[0]?.data;
      await navigation.back().finished;
      expect(signals[0]?.aborted).toBe(false);
      await navigation.navigate("/users/2").finished;
      expect(signals[0]?.aborted).toBe(true);
    });
  });

  it("throws a load's error when data is read, without failing the navigation", async () => {
    const failure = new Error("load failed");
    const tree = [
      route("/", {}),
      route("/users", {
        load: () => {
          throw failure;
        },
      }),
    ] as const;
    const { router, start, navigation } = setup({ routes: tree });
    start();
    await navigation.navigate("/users").finished;
    expect(router.getState().location?.pathname).toBe("/users");
    expect(() => router.getState().matches[0]?.data).toThrow(failure);
  });

  it("leaves data undefined on a route without load", async () => {
    const { router, start, navigation } = setup();
    start();
    await navigation.navigate("/users/1").finished;
    expect(router.getState().matches.map((match) => match.data)).toEqual([undefined, undefined]);
  });

  it("runs load on the first read of a match from match()", () => {
    const load = vi.fn(() => "data");
    const { router } = setup({ routes: [route("/", {}), route("/users", { load })] });
    const matches = router.match("/users");
    expect(load).not.toHaveBeenCalled();
    expect(matches[0]?.data).toBe("data");
    expect(matches[0]?.data).toBe("data");
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("guard after a newer navigation", () => {
  const pending = () => {
    let answer!: (target: string | URL | null) => void;
    const redirect = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          answer = (target) => (target === null ? resolve() : reject(new Redirect(target)));
        }),
    );
    return { redirect, answer: (target: string | URL | null) => answer(target) };
  };

  it.each([null, "/login", new URL("https://other.test/")])(
    "ignores the first page's late answer %s once the user went elsewhere",
    async (target) => {
      const reportError = vi.spyOn(globalThis, "reportError").mockImplementation(() => {});
      const guard = pending();
      const tree = [route("/login", {}), route("/other", {}), route("/admin", { guard: guard.redirect })] as const;
      const { navigation, router, start } = setup({ routes: tree, url: "https://app.test/admin" });
      start();
      const signal = (guard.redirect.mock.calls[0] as unknown as [{ signal: AbortSignal }])[0].signal;
      await expect(router.navigate("/other" as never)).resolves.toBe(true);
      expect(signal.aborted).toBe(true);
      guard.answer(target);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(router.getState().location?.pathname).toBe("/other");
      expect(patternsOf(router.getState())).toEqual(["/other"]);
      expect(navigation.historyUrls.at(-1)).toBe("https://app.test/other");
      expect(reportError).not.toHaveBeenCalled();
    },
  );

  it("aborts a pending redirect when the router stops", () => {
    const guard = pending();
    const { router } = setup({
      routes: [route("/admin", { guard: guard.redirect })],
      url: "https://app.test/admin",
    });
    const stop = router.start();
    const signal = (guard.redirect.mock.calls[0] as unknown as [{ signal: AbortSignal }])[0].signal;
    stop();
    expect(signal.aborted).toBe(true);
  });
});

describe("leaving default values out of a URL", () => {
  it("keeps a value a parent reads differently from the child that overrides it", () => {
    const tree = [
      route(
        "/p",
        {
          search: (query) => ({ page: Number(query.get("page") ?? "1") }),
        },
        (route) => [route("/c", { search: (query) => ({ page: query.get("page") ?? "child" }) })],
      ),
    ] as const;
    const router = createRouter({ routes: tree });
    expect(router.href("/p/c", { search: { page: "2" } })).toBe("/p/c?page=2");
  });

  it("leaves out a default that depends on another key's value", () => {
    const tree = [
      route("/l", {
        search: (query) => {
          const view = query.get("view") ?? "list";
          return { view, sort: query.get("sort") ?? (view === "grid" ? "name" : "date") };
        },
      }),
    ] as const;
    const router = createRouter({ routes: tree });
    expect(router.href("/l", { search: { view: "grid", sort: "name" } })).toBe("/l?view=grid");
    expect(router.href("/l", { search: { view: "list", sort: "name" } })).toBe("/l?sort=name");
  });

  it("keeps every value when a search function throws after an earlier value was found to be a default", () => {
    const tree = [
      route("/f", {
        search: (query) => {
          const b = query.get("b");
          if (b === null) {
            throw new Error("b is required");
          }
          return { a: query.get("a") ?? "x", b };
        },
      }),
    ] as const;
    const router = createRouter({ routes: tree });
    expect(router.href("/f", { search: { a: "x", b: "y" } })).toBe("/f?a=x&b=y");
  });

  it("reads the defaults of the route the URL opens, when a missing optional param opens another", () => {
    const tree = [
      route("/list", { search: (query) => ({ page: Number(query.get("page") ?? "1") }) }),
      route("/list/:id?", { search: (query) => ({ page: Number(query.get("page") ?? "2") }) }),
    ] as const;
    const router = createRouter({ routes: tree });
    expect(router.href("/list/:id?", { search: { page: 2 } })).toBe("/list?page=2");
    expect(router.href("/list/:id?", { params: { id: "7" }, search: { page: 2 } })).toBe("/list/7");
  });

  it("reads the defaults of the page a pattern opens, not of a layout with the same pattern", () => {
    const tree = [
      route("/x", {}, (route) => [route("/a", { search: (query) => ({ q: query.get("q") ?? "x" }) })]),
      route(
        "/x/a",
        {
          search: (query) => ({ q: query.get("q") ?? "y" }),
        },
        (route) => [route("/b")],
      ),
    ] as const;
    const router = createRouter({ routes: tree });
    expect(router.href("/x/a", { search: { q: "y" } })).toBe("/x/a?q=y");
    expect(router.href("/x/a", { search: { q: "x" } })).toBe("/x/a");
  });
});

describe("preload starting a navigation", () => {
  it("lets the navigation a preload starts take over from the one entering", async () => {
    const holder: { router?: ReturnType<typeof setup>["router"] } = {};
    const tree = [
      route("/", {}),
      route("/a", {
        preload: () => {
          void holder.router?.navigate("/b" as never);
        },
      }),
      route("/b", {}),
    ] as const;
    const context = setup({ routes: tree });
    const { router } = context;
    holder.router = router;
    context.start();
    await router.navigate("/a" as never);
    await vi.waitFor(() => expect(router.getState().location?.pathname).toBe("/b"));
    expect(context.navigation.historyUrls.at(-1)).toBe("https://app.test/b");
    expect(patternsOf(router.getState())).toEqual(["/b"]);
  });
});

describe("search schemas", () => {
  type Issue = { readonly message: string; readonly path?: readonly PropertyKey[] };
  // A Standard Schema as validators such as zod implement it, built from a function returning the value or issues.
  const schema = <T>(
    validate: (input: Record<string, unknown>) => { value: T } | { issues: readonly Issue[] },
  ): StandardSchema<T> => ({
    "~standard": { version: 1, vendor: "test", validate: (input) => validate(input as Record<string, unknown>) },
  });
  // `page` must be digits, and defaults to 1; `tags` is every value of the key.
  const list = schema((input) => {
    const issues: Issue[] = [];
    if (input.page !== undefined && !/^\d+$/.test(String(input.page))) {
      issues.push({ message: "Not a number", path: ["page"] });
    }
    if (issues.length > 0) {
      return { issues };
    }
    const tags = input.tags === undefined ? [] : [input.tags].flat().map(String);
    return { value: { page: input.page === undefined ? 1 : Number(input.page), tags } };
  });

  it("reads the query through the schema, a repeated key as an array", () => {
    const router = createRouter({ routes: [route("/list", { search: list })] });
    expect(router.match("/list?page=3&tags=a&tags=b")[0]?.search).toEqual({ page: 3, tags: ["a", "b"] });
    expect(router.match("/list?tags=a")[0]?.search).toEqual({ page: 1, tags: ["a"] });
  });

  it("leaves out each key the schema rejects, so its default applies", () => {
    const router = createRouter({ routes: [route("/list", { search: list })] });
    expect(router.match("/list?page=abc&tags=a")[0]?.search).toEqual({ page: 1, tags: ["a"] });
  });

  it("leaves default values out of hrefs, as for a search function", () => {
    const router = createRouter({ routes: [route("/list", { search: list })] });
    expect(router.href("/list", { search: { page: 1, tags: ["a"] } })).toBe("/list?tags=a");
  });

  // `tag` must be an array of strings, and defaults to none, as `z.array(z.string()).default([])` declares it.
  const tagged = schema((input) =>
    input.tag === undefined || Array.isArray(input.tag)
      ? { value: { tag: (input.tag as string[] | undefined) ?? [] } }
      : { issues: [{ message: "Expected array", path: ["tag"] }] },
  );

  it("reads a single value of a list key as a list of one", () => {
    const router = createRouter({ routes: [route("/list", { search: tagged })] });
    expect(router.match("/list?tag=react")[0]?.search).toEqual({ tag: ["react"] });
    expect(router.match("/list?tag=react&tag=vue")[0]?.search).toEqual({ tag: ["react", "vue"] });
  });

  it("keeps a list of one in hrefs", () => {
    const router = createRouter({ routes: [route("/list", { search: tagged })] });
    expect(router.href("/list", { search: { tag: ["react"] } })).toBe("/list?tag=react");
    expect(router.href("/list", { search: { tag: [] } })).toBe("/list");
  });

  it("leaves out a single value the schema rejects as a list too", () => {
    const numbers = schema((input) =>
      input.n === undefined || (Array.isArray(input.n) && input.n.every((value) => /^\d+$/.test(String(value))))
        ? {
            value: { n: ((input.n as string[] | undefined) ?? []).map(Number) },
          }
        : { issues: [{ message: "Expected digits", path: ["n"] }] },
    );
    const router = createRouter({ routes: [route("/list", { search: numbers })] });
    expect(router.match("/list?n=abc")[0]?.search).toEqual({ n: [] });
    expect(router.match("/list?n=4")[0]?.search).toEqual({ n: [4] });
  });

  it("throws router.invalid_search where the values are read when the schema still rejects them", () => {
    const required = schema((input) =>
      input.id === undefined ? { issues: [{ message: "Required", path: ["id"] }] } : { value: { id: input.id } },
    );
    const router = createRouter({ routes: [route("/item", { search: required })] });
    const [match] = router.match("/item?other=1");
    expect(() => match?.search).toThrow(
      expect.objectContaining({
        code: "router.invalid_search",
        message:
          'The search values of "/item" cannot be read: its schema rejects them, even with every rejected key left out.',
      }),
    );
  });

  it("throws router.invalid_search for a schema that validates asynchronously", () => {
    const async: StandardSchema<object> = {
      "~standard": { version: 1, vendor: "test", validate: async () => ({ value: {} }) },
    };
    const [match] = createRouter({ routes: [route("/a", { search: async })] }).match("/a");
    expect(() => match?.search).toThrow(
      expect.objectContaining({
        code: "router.invalid_search",
        message: 'The search values of "/a" cannot be read: its schema validates asynchronously.',
      }),
    );
  });
});

describe("navigate to a URL", () => {
  describe("in hash mode", () => {
    const hashMode = async () => {
      vi.spyOn(window, "scrollTo").mockImplementation(() => {});
      history.replaceState(null, "", "/index.html#/");
      const { createHistoryNavigation } = await vi.importActual<typeof HistoryNavigation>("./history-navigation");
      const navigation = createHistoryNavigation({ hash: true });
      const router = createRouter({
        routes: [
          route("/"),
          route("/login", {
            guard: () => {
              throw redirect(new URL(`${location.origin}/index.html#/github?wt=X`));
            },
          }),
          route("/github", { search: (query) => ({ wt: query.get("wt") ?? "" }), load }),
          route("/*", { notFound: true, preload: catchAll }),
        ],
        navigation,
      });
      stops.push(router.start());
      return router;
    };
    const load = vi.fn((_context: unknown) => "github");
    const catchAll = vi.fn();

    afterEach(() => {
      history.replaceState(null, "", "/");
    });

    it("reads a URL of the document whose fragment is a path as the app URL it holds", async () => {
      const router = await hashMode();
      await expect(router.navigate(new URL(`${location.origin}/index.html#/github?wt=X`))).resolves.toBe(true);
      expect(location.hash).toBe("#/github?wt=X");
      expect(patternsOf(router.getState())).toEqual(["/github"]);
      expect(router.getState().matches[0]?.search).toEqual({ wt: "X" });
    });

    it("reads a redirect to a URL of the document as the app URL it holds", async () => {
      const router = await hashMode();
      await router.navigate("/login");
      await vi.waitFor(() => expect(location.hash).toBe("#/github?wt=X"));
      expect(patternsOf(router.getState())).toEqual(["/github"]);
    });

    it("preloads the app URL a URL of the document holds", async () => {
      const router = await hashMode();
      load.mockClear();
      router.preload(new URL(`${location.origin}/index.html#/github?wt=Z`));
      expect(load).toHaveBeenCalledWith(expect.objectContaining({ search: { wt: "Z" } }));
    });

    it("preloads a catch-all page, since the document is the only page the server has", async () => {
      const router = await hashMode();
      catchAll.mockClear();
      router.preload(new URL(`${location.origin}/index.html#/missing`));
      await vi.waitFor(() => expect(catchAll).toHaveBeenCalledOnce());
    });

    it("renders a catch-all page, since the document is the only page the server has", async () => {
      const router = await hashMode();
      await expect(router.navigate(new URL(`${location.origin}/missing`))).resolves.toBe(true);
      expect(location.hash).toBe("#/missing");
      expect(patternsOf(router.getState())).toEqual(["/*"]);
    });

    it("still takes an app URL as it is", async () => {
      const router = await hashMode();
      await expect(router.navigate(new URL(`${location.origin}/github?wt=Y`))).resolves.toBe(true);
      expect(location.hash).toBe("#/github?wt=Y");
    });
  });

  it("navigates to a stored URL on the same origin", async () => {
    const { navigation, router, start } = setup();
    start();
    await expect(router.navigate(new URL("https://app.test/users/7?tab=posts"), { state: 1 })).resolves.toBe(true);
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/users/7?tab=posts"]);
    expect(router.getState().location?.state).toBe(1);
  });

  it("rejects a URL on another origin", async () => {
    const { navigation, router, start } = setup();
    start();
    await expect(router.navigate(new URL("https://evil.test/"))).rejects.toMatchObject({
      code: "router.invalid_target",
    });
    expect(navigation.historyUrls).toEqual(["https://app.test/"]);
  });

  it("waits for the lazy adapter before checking a URL's origin", async () => {
    vi.stubGlobal("navigation", undefined);
    const navigation = new FakeNavigation("https://app.test/");
    historyFactory.mockReturnValue(asNavigation(navigation));
    const router = createRouter({ routes });
    stops.push(router.start());
    await router.navigate(new URL("https://app.test/users?q=a"), { replace: true });
    expect(navigation.historyUrls).toEqual(["https://app.test/users?q=a"]);
  });
});

describe("location state", () => {
  it("carries the state of the current entry, and of an entry of the same URL that replaced it", async () => {
    const { router, start } = setup();
    start();
    expect(router.getState().location?.state).toBeUndefined();
    await router.navigate("/users", { state: { from: "home" } });
    expect(router.getState().location?.state).toEqual({ from: "home" });
    await router.navigate("/users", { state: { from: "menu" } });
    expect(router.getState().location?.state).toEqual({ from: "menu" });
  });
});

describe("context", () => {
  it("passes the router's context to every hook", async () => {
    const seen: unknown[] = [];
    const context = { api: "client" };
    const tree = [
      route("/", {}),
      route("/a", {
        guard: ({ context }) => {
          seen.push(context);
        },
        preload: ({ context }) => {
          seen.push(context);
        },
        load: ({ context }) => {
          seen.push(context);
          return 1;
        },
      }),
    ] as const;
    const navigation = new FakeNavigation("https://app.test/");
    const router = createRouter({ routes: tree, navigation: asNavigation(navigation), context });
    stops.push(router.start());
    await router.navigate("/a");
    await router.getState().matches[0]?.data;
    expect(seen).toEqual([context, context, context]);
  });
});

describe("invalidate", () => {
  it("loads the page on screen again and forgets what the history and links kept", async () => {
    const load = vi.fn(async ({ params }: { params: { id: string } }) => `user ${params.id}`);
    const tree = [route("/", {}), route("/users/:id", { load })] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/users/1").finished;
    await router.getState().matches[0]?.data;
    await navigation.navigate("/users/2").finished;
    await router.getState().matches[0]?.data;
    router.preload("/users/:id", { params: { id: "3" } });
    expect(load).toHaveBeenCalledTimes(3);
    await expect(router.invalidate()).resolves.toBe(true);
    await router.getState().matches[0]?.data;
    expect(load).toHaveBeenCalledTimes(4);
    await navigation.back().finished;
    await router.getState().matches[0]?.data;
    expect(load).toHaveBeenCalledTimes(5);
    await navigation.navigate("/users/3").finished;
    await router.getState().matches[0]?.data;
    expect(load).toHaveBeenCalledTimes(6);
  });

  it("never shows a result from before it again, even when a newer navigation cancelled the reload", async () => {
    let calls = 0;
    const load = vi.fn(async ({ params }: { params: { id: string } }) => `user ${params.id}, load ${++calls}`);
    const tree = [route("/", {}), route("/users/:id", { load })] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/users/1").finished;
    expect(await router.getState().matches[0]?.data).toBe("user 1, load 1");
    const reloading = router.invalidate();
    await navigation.navigate("/users/2").finished;
    await expect(reloading).resolves.toBe(false);
    await router.getState().matches[0]?.data;
    await navigation.back().finished;
    expect(await router.getState().matches[0]?.data).not.toBe("user 1, load 1");
  });
});

describe("children built from their parent", () => {
  it("builds the same tree as a list of children", () => {
    const tree = [
      route(
        "/orgs/:org",
        {
          search: (params) => ({ q: params.get("q") ?? "" }),
        },
        (child) => [child("/"), child("/projects/:id")],
      ),
    ] as const;
    const { router } = setup({ routes: tree });
    expect(router.match("/orgs/a/projects/1").map((match) => [match.pattern, match.params])).toEqual([
      ["/orgs/:org", { org: "a", id: "1" }],
      ["/orgs/:org/projects/:id", { org: "a", id: "1" }],
    ]);
  });
});

describe("preloads nobody follows", () => {
  it("aborts the loads links started for pages the user did not go to", async () => {
    const signals = new Map<string, AbortSignal>();
    const load = vi.fn(({ params, signal }: { params: { id: string }; signal: AbortSignal }) => {
      signals.set(params.id, signal);
      return new Promise<string>(() => {});
    });
    const tree = [route("/", {}), route("/users/:id", { load })] as const;
    const { router, start } = setup({ routes: tree });
    start();
    router.preload("/users/:id", { params: { id: "1" } });
    router.preload("/users/:id", { params: { id: "2" } });
    await router.navigate("/users/:id", { params: { id: "2" } });
    expect(load).toHaveBeenCalledTimes(2);
    expect(signals.get("1")?.aborted).toBe(true);
    expect(signals.get("2")?.aborted).toBe(false);
  });
});

describe("load and the search values it reads", () => {
  const tree = (load: (context: { search: Readonly<Record<string, unknown>> }) => unknown) =>
    [
      route("/", {}),
      route(
        "/users",
        {
          search: (query) => ({ q: query.get("q") ?? "" }),
        },
        (route) => [
          route("/:id", {
            search: (query) => ({ tab: query.get("tab") ?? "profile" }),
            load: load as () => unknown,
          }),
        ],
      ),
    ] as const;

  it("loads again only when a value the hook read changes", async () => {
    const load = vi.fn(async ({ search }: { search: Readonly<Record<string, unknown>> }) => search["tab"]);
    const { navigation, router, start } = setup({ routes: tree(load) });
    start();
    await navigation.navigate("/users/1?tab=posts").finished;
    await router.getState().matches[1]?.data;
    await navigation.navigate("/users/1?tab=posts&q=ada").finished;
    expect(load).toHaveBeenCalledTimes(1);
    await navigation.navigate("/users/1?tab=likes&q=ada").finished;
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads again on any change when the hook read every value", async () => {
    const load = vi.fn(async ({ search }: { search: Readonly<Record<string, unknown>> }) => ({ ...search }));
    const { navigation, router, start } = setup({ routes: tree(load) });
    start();
    await navigation.navigate("/users/1").finished;
    await router.getState().matches[1]?.data;
    await navigation.navigate("/users/1?q=ada").finished;
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads again when a key the hook checked with `in` comes or goes, though its value stays undefined", async () => {
    const load = vi.fn(async ({ search }: { search: Readonly<Record<string, unknown>> }) => "flag" in search);
    const tree = [
      route("/", {}),
      route("/list", {
        search: (query) => (query.has("flag") ? { flag: undefined } : {}),
        load: load as never,
      }),
    ] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/list?x=0").finished;
    await expect(router.getState().matches[0]?.data).resolves.toBe(false);
    await navigation.navigate("/list?flag=1").finished;
    await expect(router.getState().matches[0]?.data).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("loads again when a key the hook checked with `in` goes away", async () => {
    const load = vi.fn(async ({ search }: { search: Readonly<Record<string, unknown>> }) => "flag" in search);
    const tree = [
      route("/", {}),
      route("/list", {
        search: (query) => (query.has("flag") ? { flag: undefined } : {}),
        load: load as never,
      }),
    ] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/list?flag=1").finished;
    await expect(router.getState().matches[0]?.data).resolves.toBe(true);
    await navigation.navigate("/list").finished;
    await expect(router.getState().matches[0]?.data).resolves.toBe(false);
  });

  it("lets a guard and a load structured-clone their search and params, as reading every key", async () => {
    const seen: unknown[] = [];
    const load = vi.fn(async ({ search, params }: { search: object; params: object }) => ({
      search: structuredClone(search),
      params: structuredClone(params),
    }));
    const tree = [
      route("/", {}),
      route(
        "/users",
        {
          search: (query) => ({ q: query.get("q") ?? "" }),
          guard: ({ search, params }) => {
            seen.push(structuredClone(search), structuredClone(params));
          },
        },
        (route) => [route("/:id", { load: load as never })],
      ),
    ] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/users/1?q=a").finished;
    await expect(router.getState().matches[1]?.data).resolves.toEqual({ search: { q: "a" }, params: { id: "1" } });
    expect(seen).toEqual([{ q: "a" }, { id: "1" }]);
    await navigation.navigate("/users/1?q=b").finished;
    await expect(router.getState().matches[1]?.data).resolves.toEqual({ search: { q: "b" }, params: { id: "1" } });
    expect(seen).toHaveLength(4);
  });

  it("loads again when the query changes, for a hook that read it from the location, though no route parses it", async () => {
    const load = vi.fn(async ({ location }: { location: { searchParams: URLSearchParams } }) =>
      location.searchParams.get("q"),
    );
    const tree = [route("/", {}), route("/items", { load: load as never })] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/items?q=a").finished;
    await expect(router.getState().matches[0]?.data).resolves.toBe("a");
    await navigation.navigate("/items?q=b").finished;
    await expect(router.getState().matches[0]?.data).resolves.toBe("b");
  });

  it("loads again on any change when the hook read the location, which holds the query too", async () => {
    const load = vi.fn(async ({ location }: { location: { searchParams: URLSearchParams } }) =>
      location.searchParams.get("q"),
    );
    const { navigation, router, start } = setup({ routes: tree(load as never) });
    start();
    await navigation.navigate("/users/1?q=first").finished;
    await router.getState().matches[1]?.data;
    await navigation.navigate("/users/1?q=second").finished;
    expect(load).toHaveBeenCalledTimes(2);
    await expect(router.getState().matches[1]?.data).resolves.toBe("second");
  });

  it("compares every value while the hook still runs, as it may read more", async () => {
    const load = vi.fn(() => new Promise(() => {}));
    const { navigation, start } = setup({ routes: tree(load) });
    start();
    await navigation.navigate("/users/1").finished;
    await navigation.navigate("/users/1?q=ada").finished;
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("results kept in the history", () => {
  it("keeps the results of the 10 pages left last", async () => {
    const load = vi.fn(async ({ params }: { params: { id: string } }) => params.id);
    const { navigation, router, start } = setup({ routes: [route("/", {}), route("/users/:id", { load })] });
    start();
    for (let id = 0; id <= 11; id += 1) {
      // Each page is left once its data finished, so the history keeps it.
      // oxlint-disable-next-line no-await-in-loop -- Each navigation follows the one before.
      await navigation.navigate(`/users/${id}`).finished;
      // oxlint-disable-next-line no-await-in-loop -- As above.
      await router.getState().matches[0]?.data;
    }
    expect(load).toHaveBeenCalledTimes(12);
    await navigation.back().finished;
    expect(load).toHaveBeenCalledTimes(12);
    await navigation.traverseTo(navigation.entries()[1]?.key ?? "").finished;
    expect(load).toHaveBeenCalledTimes(13);
  });
});

const observe = (router: Pick<ReturnType<typeof createRouter>, "inspect">): InspectEvent[] => {
  const events: InspectEvent[] = [];
  const remove = router.inspect((event) => events.push(event));
  stops.push(remove);
  return events;
};

describe("pending navigation", () => {
  it("sets the destination before the initial guard, and clears it on stop", () => {
    const guard = vi.fn(() => new Promise<void>(() => {}));
    const { router, states } = setup({ routes: [route("/", { guard })] });
    const stop = router.start();
    expect(states[0]?.pending?.location.pathname).toBe("/");
    expect(states[0]?.matches).toEqual([]);
    expect(guard).toHaveBeenCalledOnce();
    stop();
    expect(states.at(-1)?.pending).toBeNull();
  });

  it("skips blocked destinations and clears an error without committing it", async () => {
    const { router, states, start } = setup({
      routes: [
        route("/"),
        route("/users", {
          guard: () => {
            throw redirect("/users" as never);
          },
        }),
      ],
    });
    start();
    const unblock = router.block(() => true);
    expect(await router.navigate("/users")).toBe(false);
    expect(states.every((state) => state.pending === null)).toBe(true);
    unblock();
    await expect(router.navigate("/users")).rejects.toMatchObject({ code: "router.redirect_loop" });
    expect(states.at(-2)?.pending?.location.pathname).toBe("/users");
    expect(states.at(-1)?.pending).toBeNull();
    expect(router.getState().location?.pathname).toBe("/");
  });

  it("lets a pending listener take over before a guard runs", async () => {
    const guard = vi.fn();
    const { router, start } = setup({ routes: [route("/"), route("/users", { guard })] });
    start();
    router.subscribe(({ pending }) => {
      if (pending?.location.pathname === "/users") {
        void router.navigate("/");
      }
    });
    expect(await router.navigate("/users")).toBe(false);
    expect(guard).not.toHaveBeenCalled();
    expect(router.getState().pending).toBeNull();
    expect(router.getState().location?.pathname).toBe("/");
  });

  it("clears a cancelled submission without committing its late action or redirect", async () => {
    const result = Promise.withResolvers<void>();
    const action = vi.fn(() => result.promise);
    const { states, navigation, start, router } = setup({ routes: [route("/"), route("/save", { action })] });
    start();
    states.length = 0;
    const submission = navigation.submit("/save", new FormData());
    expect(action).toHaveBeenCalledOnce();
    void navigation.navigate("/outside");
    await expect(submission.finished).rejects.toMatchObject({ name: "AbortError" });
    result.reject(new Redirect("/"));
    await Promise.resolve();
    expect(states.map((state) => state.pending?.location.pathname)).toEqual(["/save", undefined]);
    expect(router.getState().location?.pathname).toBe("/");
    expect(navigation.currentEntry.url).toBe("https://app.test/save");
  });

  it.each([
    { name: "a navigation elsewhere", interrupt: (navigation: FakeNavigation) => navigation.navigate("/other") },
    {
      name: "a second submission",
      interrupt: (navigation: FakeNavigation) => navigation.submit("/save", new FormData()),
    },
  ])("keeps an action's signal unaborted when $name takes its place", async ({ interrupt }) => {
    const saving = Promise.withResolvers<void>();
    const signals: AbortSignal[] = [];
    const action = vi.fn(({ signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return saving.promise;
    });
    const { navigation, start } = setup({ routes: [route("/"), route("/other"), route("/save", { action })] });
    start();
    const submission = navigation.submit("/save", new FormData());
    const interrupting = interrupt(navigation);
    await expect(submission.finished).rejects.toMatchObject({ name: "AbortError" });
    expect(signals[0]?.aborted).toBe(false);
    saving.resolve();
    await interrupting.finished;
  });

  it("moves pending directly to the redirect target", async () => {
    const { states, navigation, start } = setup({
      routes: [
        route("/"),
        route("/a", {
          guard: () => {
            throw new Redirect("/b");
          },
        }),
        route("/b"),
      ],
    });
    start();
    states.length = 0;
    await expect(navigation.navigate("/a").finished).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(states.at(-1)?.location?.pathname).toBe("/b"));
    expect(states.map((state) => state.pending?.location.pathname)).toEqual(["/a", "/b", undefined]);
  });

  it("rejects a redirect loop at the 21st redirect and leaves the shown state alone", async () => {
    const guard = vi.fn(() => {
      throw new Redirect("/users");
    });
    const { router, start } = setup({ routes: [route("/"), route("/users", { guard })] });
    start();
    const before = router.getState();
    await expect(router.navigate("/users")).rejects.toMatchObject({ code: "router.redirect_loop" });
    expect(guard).toHaveBeenCalledTimes(21);
    expect(router.getState()).toEqual(before);
  });

  it("keeps guard redirects between sections in the same redirect chain", async () => {
    let count = 0;
    const guard = () => {
      // Bound the reproduction even if a fragment change loses the redirect counter.
      if (++count < 24) {
        throw new Redirect(new URL(`https://app.test/users#${count % 2 ? "first" : "second"}`));
      }
    };
    const { router, start } = setup({ routes: [route("/"), route("/users", { guard })] });
    start();
    await expect(router.navigate("/users")).rejects.toMatchObject({ code: "router.redirect_loop" });
    expect(count).toBe(21);
    expect(router.getState().location?.pathname).toBe("/");
  });

  it("clears pending without waiting for a redirect to another document", async () => {
    const { router, navigation, start } = setup({
      routes: [
        route("/"),
        route("/users", {
          guard: () => {
            throw new Redirect("/outside");
          },
        }),
      ],
    });
    start();
    const result = router.navigate("/users");
    await vi.waitFor(() => expect(navigation.documentLoads).toHaveLength(1));
    expect(router.getState().pending).toBeNull();
    await expect(result).resolves.toBe(false);
  });
});

describe("guard records", () => {
  it("reuses the guarded layout across children and reports the changes that ask it again", async () => {
    const guard = vi.fn();
    const { router, navigation, start } = setup({
      routes: [
        route("/"),
        route(
          "/team/:team",
          {
            search: (query) => ({ mode: query.get("mode") }),
            guard: ({ params, search }) => guard(params.team, search.mode),
          },
          (route) => [route("/a"), route("/b")],
        ),
      ],
    });
    start();
    const events = observe(router);
    await navigation.navigate("/team/1/a").finished;
    await navigation.navigate("/team/1/b?extra").finished;
    expect(guard).toHaveBeenCalledOnce();
    await navigation.navigate("/team/2/b").finished;
    await navigation.navigate("/team/2/a?mode=x").finished;
    await navigation.back().finished;
    await navigation.forward().finished;
    await router.reload();
    await router.invalidate();
    await navigation.navigate("/team/2/a?mode=x").finished;
    const starts = events.filter((event) => event.type === "guard-start");
    expect(starts.map(({ reason }) => reason)).toEqual([
      "first",
      "params",
      "search",
      "traverse",
      "traverse",
      "reload",
      "invalidate",
      "refresh",
    ]);
    expect(starts[1]?.keys).toEqual(["team"]);
    expect(starts[2]?.keys).toEqual(["mode"]);
  });

  it("does not remember a superseded guard's late answer", async () => {
    const answer = Promise.withResolvers<void>();
    const guard = vi.fn(({ params }: { params: { id: string } }) => {
      if (params.id === "2") {
        return answer.promise;
      }
    });
    const { navigation, start } = setup({ routes: [route("/"), route("/:id", { guard })] });
    start();
    await navigation.navigate("/1").finished;
    const slow = navigation.navigate("/2").finished;
    await navigation.navigate("/1?next").finished;
    answer.resolve();
    await expect(slow).rejects.toMatchObject({ name: "AbortError" });
    await navigation.navigate("/1?last").finished;
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it("keeps the allowed branch after two fall-throughs, including fragment changes", async () => {
    const guard = vi.fn();
    const { router, navigation, start } = setup({
      routes: [
        route("/"),
        route("/users", { guard }, (route) => [
          route("/new", { guard: notFound }),
          route("/:id", { guard: notFound }),
          route("/*"),
        ]),
      ],
    });
    start();
    await navigation.navigate("/users/new").finished;
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/*"]);
    await navigation.navigate("#details").finished;
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/*"]);
    expect(guard).toHaveBeenCalledOnce();
  });

  it("commits an empty branch if no route remains", async () => {
    const { navigation, router, start } = setup({ routes: [route("/"), route("/users", { guard: notFound })] });
    start();
    await navigation.navigate("/users").finished;
    expect(router.getState().matches).toEqual([]);
  });
});

describe("form actions", () => {
  // A list with a counting load, and an edit page whose action waits for `gate`; resolves to how often the list loaded.
  const interrupted = async (end: () => void | Promise<void>): Promise<number> => {
    const gate = Promise.withResolvers<void>();
    let started = (): void => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const load = vi.fn(() => "list");
    const tree = [
      route("/list", { load }),
      route("/edit", {
        action: async () => {
          started();
          await gate.promise;
          await end();
          return "saved";
        },
      }),
    ];
    const { navigation, start } = setup({ url: "https://app.test/list", routes: tree });
    start();
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    await navigation.navigate("/edit").finished;
    void navigation.submit("/edit", new FormData());
    await running;
    await navigation.back().finished;
    expect(load).toHaveBeenCalledOnce();
    gate.resolve();
    await setImmediate();
    await navigation.forward().finished;
    await navigation.back().finished;
    return load.mock.calls.length;
  };

  it("loads another site's URL as a document when an action redirects there as external", async () => {
    const { navigation, router, start } = setup({
      url: "https://app.test/consent",
      routes: [
        route("/consent", {
          action: () => {
            throw redirect(new URL("https://client.test/callback?code=1"), { external: true });
          },
        }),
      ],
    });
    start();
    router.block((destination) => destination?.origin === "https://client.test");
    void navigation.submit("/consent", new FormData());
    await vi.waitFor(() => expect(navigation.documentLoads).toEqual(["https://client.test/callback?code=1"]));
    expect(router.getState().blocked).toBeNull();
  });

  it("refuses an external redirect from an action to a javascript: URL", async () => {
    const { navigation, router, start } = setup({
      url: "https://app.test/consent",
      routes: [
        route("/consent", {
          action: () => {
            throw redirect(new URL("javascript:alert(1)"), { external: true });
          },
        }),
      ],
    });
    start();
    const errors: unknown[] = [];
    router.inspect((event) => {
      if (event.type === "navigation-cancel" && event.reason === "error") {
        errors.push(event);
      }
    });
    await navigation.submit("/consent", new FormData()).finished.catch(() => {});
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(navigation.documentLoads).toEqual([]);
  });

  // The action may have changed what the list shows, so its kept result is not shown again.
  it("drops kept results when Back interrupts a running action", async () => {
    expect(await interrupted(() => {})).toBe(2);
  });

  // Back lands after the action returns, a few microtasks on, at each step the run takes before its turn.
  it.each([1, 2, 3, 4, 5, 6])(
    "drops kept results when Back lands %i microtasks after the action returns",
    async (delay) => {
      const load = vi.fn(() => "list");
      const holder: { navigation?: FakeNavigation } = {};
      const later = (count: number, work: () => void): void => {
        if (count === 0) {
          work();
        } else {
          queueMicrotask(() => later(count - 1, work));
        }
      };
      const tree = [
        route("/list", { load }),
        route("/edit", {
          action: () => {
            later(delay, () => void holder.navigation?.back());
            return "saved";
          },
        }),
      ];
      const { navigation, start } = setup({ url: "https://app.test/list", routes: tree });
      holder.navigation = navigation;
      start();
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
      await navigation.navigate("/edit").finished;
      await navigation.submit("/edit", new FormData()).finished.catch(() => {});
      await setImmediate();
      await navigation.forward().finished;
      await navigation.back().finished;
      expect(navigation.currentEntry?.url).toBe("https://app.test/list");
      expect(load).toHaveBeenCalledTimes(2);
    },
  );

  it("drops kept results when Back interrupts an action that then redirects", async () => {
    expect(
      await interrupted(() => {
        throw redirect("/list" as never);
      }),
    ).toBe(2);
  });

  // A save that finishes after the page it would refresh has loaded; resolves the router and a way to finish it.
  const slowSave = (initial: string) => {
    const saved = { title: initial };
    const gates: PromiseWithResolvers<void>[] = [];
    const started: (() => void)[] = [];
    const list = vi.fn(() => saved.title);
    const edit = vi.fn(() => saved.title);
    const tree = [
      route("/list", { load: list }),
      route("/edit", {
        load: edit,
        action: async ({ formData }) => {
          const gate = Promise.withResolvers<void>();
          gates.push(gate);
          started.shift()?.();
          if (formData.get("wait") === "yes") {
            await gate.promise;
          }
          saved.title = String(formData.get("title"));
          return "saved";
        },
      }),
    ];
    const harness = setup({ url: "https://app.test/edit", routes: tree });
    const submit = (title: string, wait: boolean): Promise<void> => {
      const body = new FormData();
      body.set("title", title);
      body.set("wait", wait ? "yes" : "no");
      const running = new Promise<void>((resolve) => started.push(resolve));
      void harness.navigation.submit("/edit", body);
      return running;
    };
    return { ...harness, list, edit, gates, submit };
  };

  it("loads the page on screen again when an action that a navigation left finishes", async () => {
    const { router, start, list, gates, submit } = slowSave("old");
    start();
    await submit("new", true);
    await router.navigate("/list" as never);
    expect(router.getState().matches[0]?.data).toBe("old");
    gates[0]?.resolve();
    await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe("new"));
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("loads the page again when an action that a link to the same page interrupted finishes", async () => {
    const { navigation, router, start, edit, gates, submit } = slowSave("old");
    start();
    await vi.waitFor(() => expect(edit).toHaveBeenCalledOnce());
    await submit("new", true);
    await navigation.navigate("/edit").finished;
    expect(router.getState().matches[0]?.data).toBe("old");
    gates[0]?.resolve();
    await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe("new"));
    expect(edit).toHaveBeenCalledTimes(3);
  });

  it("loads the page again when the first of two submits finishes after the second", async () => {
    const { router, start, edit, gates, submit } = slowSave("old");
    start();
    await vi.waitFor(() => expect(edit).toHaveBeenCalledOnce());
    await submit("first", true);
    await submit("second", false);
    await vi.waitFor(() => expect(router.getState().matches[0]?.action).toBe("saved"));
    await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe("second"));
    const before = edit.mock.calls.length;
    gates[0]?.resolve();
    await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe("first"));
    expect(edit).toHaveBeenCalledTimes(before + 1);
  });

  // A save posted to the note's own action, held up in its guard or in its action.
  const saving = (phase: "guard" | "action") => {
    const gate = Promise.withResolvers<void>();
    let isSubmitting = false;
    const guard = vi.fn(async () => {
      if (phase === "guard" && isSubmitting) {
        await gate.promise;
      }
    });
    const action = vi.fn(async () => {
      if (phase === "action") {
        await gate.promise;
      }
      return "saved";
    });
    const load = vi.fn(() => "note");
    const tree = [route("/notes/:id", { guard, load, action }), route("/other", {})] as const;
    const context = setup({ url: "https://app.test/notes/1", routes: tree });
    context.start();
    const submit = () => {
      isSubmitting = true;
      return context.navigation.submit("/notes/1", new FormData()).finished;
    };
    return { ...context, guard, action, load, gate, submit };
  };

  // Each call, how many times the guard has run once it settles, and which settles first. A reload waits for the
  // submission and asks the guard again; a filter that selects nothing on screen reloads nothing and resolves at once.
  const waits = ["submission", "call"];
  const doesNotWait = ["call", "submission"];
  const calls = [
    ["router.reload()", (router: AnyRouter) => router.reload(), 3, waits],
    ["router.invalidate()", (router: AnyRouter) => router.invalidate(), 3, waits],
    ["router.invalidate() of the page", (router: AnyRouter) => router.invalidate("/notes/:id" as never), 3, waits],
    [
      "router.invalidate() of nothing on screen",
      (router: AnyRouter) => router.invalidate("/other" as never),
      2,
      doesNotWait,
    ],
  ] as const;
  const duringSave = calls.flatMap(([name, call, guards, order]) =>
    (["guard", "action"] as const).map((phase) => [name, phase, call, guards, order] as const),
  );

  it.each(calls.filter(([, , , order]) => order === waits))(
    "drops %s waiting for a submission when the router stops meanwhile, which nothing would intercept",
    async (_, call) => {
      const context = saving("action");
      await vi.waitFor(() => expect(context.load).toHaveBeenCalledOnce());
      const submitted = Promise.allSettled([context.submit()]);
      await vi.waitFor(() => expect(context.action).toHaveBeenCalledOnce());
      const reload = vi.spyOn(context.navigation, "reload");
      // A reload left to the browser loads the document again and never settles here, so the test waits for either.
      let result: boolean | undefined;
      void (async () => {
        result = await call(context.router);
      })();
      for (const stop of stops.splice(0)) {
        stop();
      }
      context.gate.resolve();
      await submitted;
      await vi.waitFor(() => expect(result !== undefined || reload.mock.calls.length > 0).toBe(true));
      expect(reload).not.toHaveBeenCalled();
      expect(result).toBe(false);
    },
  );

  it.each(duringSave)(
    "lets a submission finish when %s is called during its %s",
    async (_, phase, call, guards, order) => {
      const context = saving(phase);
      await vi.waitFor(() => expect(context.load).toHaveBeenCalledOnce());
      const settled: string[] = [];
      const submitted = (async () => {
        const entry = await context.submit();
        settled.push("submission");
        return entry;
      })();
      await vi.waitFor(() =>
        expect(phase === "guard" ? context.guard : context.action).toHaveBeenCalledTimes(phase === "guard" ? 2 : 1),
      );
      const called = (async () => {
        const result = await call(context.router);
        settled.push("call");
        return result;
      })();
      context.gate.resolve();
      await expect(submitted).resolves.toMatchObject({ url: "https://app.test/notes/1" });
      await expect(called).resolves.toBe(true);
      expect(settled).toEqual(order);
      expect(context.action).toHaveBeenCalledOnce();
      expect(context.guard).toHaveBeenCalledTimes(guards);
    },
  );

  it.each(calls.filter(([, , , order]) => order === waits))(
    "does not hold %s on a guard of a navigation the user already left",
    async (_, call) => {
      const gate = Promise.withResolvers<void>();
      const stuck = vi.fn(() => new Promise<void>(() => {}));
      const guard = vi.fn(() => gate.promise);
      const context = setup({
        url: "https://app.test/notes/1",
        routes: [route("/notes/:id", {}), route("/slow", { guard: stuck }), route("/other", { guard })],
      });
      context.start();
      void Promise.allSettled([context.navigation.navigate("/slow").finished]);
      await vi.waitFor(() => expect(stuck).toHaveBeenCalledOnce());
      const left = context.navigation.navigate("/other").finished;
      await vi.waitFor(() => expect(guard).toHaveBeenCalledOnce());
      let result: boolean | undefined;
      void (async () => {
        result = await call(context.router);
      })();
      gate.resolve();
      await expect(left).resolves.toMatchObject({ url: "https://app.test/other" });
      await vi.waitFor(() => expect(result).toBe(true));
    },
  );

  it("replays a blocked POST to a section of another page", async () => {
    const action = vi.fn(() => "saved");
    const { router, navigation, start } = setup({
      url: "https://app.test/other",
      routes: [route("/", { action }), route("/other")],
    });
    start();
    router.block(() => true);
    const body = new FormData();
    await expect(navigation.submit("/#result", body).finished).rejects.toMatchObject({ name: "AbortError" });
    router.getState().blocked?.proceed();
    await vi.waitFor(() => expect(router.getState().location?.hash).toBe("#result"));
    expect(action).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ formData: body }));
    expect(router.getState().matches[0]?.action).toBe("saved");
  });

  it("revalidates after an action redirects to a section on the same page", async () => {
    const load = vi.fn(() => ({}));
    const action = vi.fn(() => {
      throw new Redirect(new URL("https://app.test/#result"));
    });
    const { router, navigation, start } = setup({ routes: [route("/", { load, action })] });
    start();
    await expect(navigation.submit("/", new FormData()).finished).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(router.getState().location?.hash).toBe("#result"));
    expect(load).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledOnce();
  });

  it("publishes the body first, then guards, then runs the parent action and clears its result on leave", async () => {
    const formData = new FormData();
    const calls: string[] = [];
    const { router, start, navigation } = setup({
      routes: [
        route("/"),
        route(
          "/users",
          {
            guard: ({ signal }) => {
              expect(router.getState().pending?.formData).toBe(calls.length === 0 ? formData : null);
              expect(signal.aborted).toBe(false);
              calls.push("guard");
            },
            action: async (context) => {
              expect(context.formData).toBe(formData);
              expect(context.signal.aborted).toBe(false);
              expect(context.request).toBeUndefined();
              calls.push("action");
              return 12;
            },
          },
          (route) => [route("/")],
        ),
      ],
    });
    start();
    const events = observe(router);
    await navigation.submit("/users", formData).finished;
    expect(calls).toEqual(["guard", "action"]);
    expect(events.find(({ type }) => type === "guard-start")).toMatchObject({ reason: "submit" });
    expect(router.getState().matches.map((match) => match.action)).toEqual([12, undefined]);
    await navigation.navigate("/").finished;
    await navigation.back().finished;
    expect(router.getState().matches[0]?.action).toBeUndefined();
  });

  it("keeps an action error lazy on its handling level", async () => {
    const error = new Error("action failed");
    const { router, start, navigation } = setup({
      routes: [
        route("/"),
        route(
          "/users",
          {
            action: () => {
              throw error;
            },
          },
          (route) => [route("/:id")],
        ),
      ],
    });
    start();
    await navigation.submit("/users/3", new FormData()).finished;
    expect(() => router.getState().matches[0]?.action).toThrow(error);
    expect(router.getState().matches[1]?.action).toBeUndefined();
  });

  it("dispatches only to the final branch and fails when no handler remains", async () => {
    const action = vi.fn();
    const { start, navigation } = setup({
      routes: [route("/"), route("/save", { guard: notFound, action }), route("/*")],
    });
    start();
    await expect(navigation.submit("/save", new FormData()).finished).rejects.toMatchObject({
      code: "router.method_not_allowed",
    });
    expect(action).not.toHaveBeenCalled();
    void navigation.submit("/unknown", new FormData());
    expect(navigation.documentLoads).toEqual(["https://app.test/unknown"]);
  });

  it("replays the original form once without putting it into history or trusting caller info", async () => {
    const action = vi.fn();
    const { router, start, navigation } = setup({ routes: [route("/"), route("/save", { action })] });
    start();
    const unblock = router.block(() => true);
    const body = new FormData();
    await expect(navigation.submit("/save", body).finished).rejects.toMatchObject({ name: "AbortError" });
    expect(action).not.toHaveBeenCalled();
    const held = router.getState().blocked;
    held?.proceed();
    held?.proceed();
    await vi.waitFor(() => expect(router.getState().location?.pathname).toBe("/save"));
    expect(action.mock.calls[0]?.[0].formData).toBe(body);
    expect(navigation.currentEntry.getState()).toBeUndefined();
    unblock();
    await navigation.navigate("/save", { info: { formData: body } }).finished;
    expect(action).toHaveBeenCalledOnce();
  });

  describe("the history", () => {
    const pages = () => {
      const load = vi.fn(({ params }: { params: { id: string } }) => params.id);
      const context = setup({ routes: [route("/", { load: () => "home" }), route("/users/:id", { load })] });
      context.start();
      return context;
    };

    it("is not read in full on a navigation that cannot remove an entry", async () => {
      const { navigation } = pages();
      for (let id = 1; id <= 5; id += 1) {
        // oxlint-disable-next-line no-await-in-loop -- Each navigation follows the one before.
        await navigation.navigate(`/users/${id}`).finished;
      }
      const entries = vi.spyOn(navigation, "entries");
      await navigation.navigate("/users/6").finished;
      await navigation.back().finished;
      await navigation.navigate("/users/3", { history: "replace" }).finished;
      await navigation.navigate("#section").finished;
      expect(entries).not.toHaveBeenCalled();
    });

    it("drops the kept results of the entries a push removed", async () => {
      const { navigation, router } = pages();
      const events = observe(router);
      await navigation.navigate("/users/1").finished;
      await navigation.navigate("/users/2").finished;
      const removed = navigation.currentEntry.key;
      await navigation.back().finished;
      await navigation.navigate("/users/3").finished;
      expect(events).toContainEqual(
        expect.objectContaining({ type: "cache-evict", key: removed, reason: "entry-gone" }),
      );
    });

    it("drops the kept results of the oldest entry when a full history drops it", async () => {
      const { navigation, router } = pages();
      const events = observe(router);
      const oldest = navigation.currentEntry.key;
      await navigation.navigate("/users/1").finished;
      // A browser drops the oldest entries once its history is full, as Chromium does past 50.
      const base = navigation as unknown as {
        list: unknown[];
        index: number;
        committed: () => void;
      };
      const committed = base.committed.bind(navigation);
      base.committed = () => {
        base.list.shift();
        base.index -= 1;
        committed();
      };
      await navigation.navigate("/users/2").finished;
      expect(navigation.entries().map((entry) => entry.key)).not.toContain(oldest);
      base.committed = committed;
      await navigation.navigate("/users/3").finished;
      expect(events).toContainEqual(
        expect.objectContaining({ type: "cache-evict", key: oldest, reason: "entry-gone" }),
      );
    });

    it("drops the kept results of an entry a fragment push removed", async () => {
      const { navigation, router } = pages();
      const events = observe(router);
      await navigation.navigate("/users/1").finished;
      await navigation.navigate("/users/2").finished;
      const removed = navigation.currentEntry.key;
      await navigation.back().finished;
      await navigation.navigate("#section").finished;
      await navigation.navigate("/users/3").finished;
      expect(events).toContainEqual(
        expect.objectContaining({ type: "cache-evict", key: removed, reason: "entry-gone" }),
      );
    });
  });

  it("discards kept data and refreshes the page after a mutation", async () => {
    const load = vi.fn(() => ({}));
    const { router, navigation, start } = setup({
      routes: [route("/", { load }), route("/users", { load, action: () => 1 }), route("/users/:id", { load })],
    });
    start();
    const events = observe(router);
    await navigation.navigate("/users").finished;
    router.preload("/users/:id", { params: { id: "3" } });
    await navigation.submit("/users", new FormData()).finished;
    expect(load).toHaveBeenCalledTimes(4);
    expect(events.filter((event) => event.type === "cache-evict").map(({ reason }) => reason)).toEqual([
      "action",
      "action",
    ]);
    await navigation.traverseTo(navigation.entries()[0]?.key ?? "").finished;
    await navigation.navigate("/users/3").finished;
    expect(load).toHaveBeenCalledTimes(6);
  });

  it("replaces on redirect and refreshes preloaded data without forwarding the body", async () => {
    const load = vi.fn(() => ({}));
    const action = vi.fn();
    const { router, navigation, start } = setup({
      routes: [
        route("/"),
        route("/save", {
          action: () => {
            throw new Redirect("/users");
          },
        }),
        route("/users", { load, action }),
      ],
    });
    start();
    router.preload("/users");
    await expect(navigation.submit("/save", new FormData()).finished).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(router.getState().location?.pathname).toBe("/users"));
    expect(navigation.historyUrls).toEqual(["https://app.test/", "https://app.test/users"]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(action).not.toHaveBeenCalled();
  });
});

describe("selective invalidation", () => {
  it("keeps an unrelated preload through a filtered reload", async () => {
    const load = vi.fn(() => ({}));
    const { start, router } = setup({ routes: [route("/", { load: () => 1 }), route("/users", { load })] });
    start();
    router.preload("/users");
    await router.invalidate("/");
    await router.navigate("/users");
    expect(load).toHaveBeenCalledOnce();
  });

  it("forgets a preload the navigation under way would show, without stopping it", async () => {
    const checking = Promise.withResolvers<void>();
    let isChecking = false;
    const load = vi.fn(() => ({}));
    const guard = () => (isChecking ? checking.promise : undefined);
    // A preload loads the levels above the first guard.
    const tree = [route("/"), route("/users", { load }, (route) => [route("/", { guard })])];
    const { start, router } = setup({ routes: tree });
    start();
    router.preload("/users");
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    isChecking = true;
    const navigated = router.navigate("/users");
    await vi.waitFor(() => expect(router.getState().pending?.location.pathname).toBe("/users"));
    await expect(router.invalidate("/users")).resolves.toBe(true);
    checking.resolve();
    await expect(navigated).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("revalidates a group and its dependent without replacing independent data", async () => {
    const parent = vi.fn(() => ({}));
    const dependent = vi.fn();
    const navigation = new FakeNavigation("https://app.test/users/1");
    const router = createRouter({
      navigation: asNavigation(navigation),
      routes: [
        group("shell", { load: parent }, (route) => [
          route(
            "/users",
            {
              load: ({ parent }) => dependent(parent),
            },
            (route) => [route("/:id", { load: () => ({}) })],
          ),
        ]),
      ],
    });
    stops.push(router.start());
    const leaf = router.getState().matches[2]?.data;
    await router.invalidate("(shell)");
    expect(parent).toHaveBeenCalledTimes(2);
    expect(dependent).toHaveBeenCalledTimes(2);
    expect(router.getState().matches[2]?.data).toBe(leaf);
    await router.invalidate("/users/:id");
    expect(router.getState().matches[2]?.data).not.toBe(leaf);
    expect(dependent).toHaveBeenCalledTimes(2);
  });

  it("forgets only the selected history and preload slots", async () => {
    const load = vi.fn(() => ({}));
    const { router, navigation, start } = setup({ routes: [route("/"), route("/users/:id", { load })] });
    start();
    await navigation.navigate("/users/1").finished;
    await navigation.navigate("/users/2").finished;
    await navigation.navigate("/").finished;
    router.preload("/users/:id", { params: { id: "3" } });
    await router.invalidate((match) => match.params.id !== "2");
    await navigation.back().finished;
    expect(load).toHaveBeenCalledTimes(3);
    await navigation.back().finished;
    await navigation.navigate("/users/3").finished;
    expect(load).toHaveBeenCalledTimes(5);
  });

  it("retains the filter on proceed and leaves stale marks on cancel", async () => {
    const child = vi.fn(() => ({}));
    const parent = vi.fn(() => ({}));
    const { router, start } = setup({
      url: "https://app.test/users/1",
      routes: [route("/users", { load: parent, staleTime: 0 }, (route) => [route("/:id", { load: child })])],
    });
    start();
    const remove = router.block(() => true);
    await router.invalidate("/users/:id");
    router.getState().blocked?.proceed();
    await vi.waitFor(() => expect(child).toHaveBeenCalledTimes(2));
    expect(parent).toHaveBeenCalledOnce();
    await router.invalidate("/users/:id");
    router.getState().blocked?.cancel();
    remove();
    await router.invalidate(() => false);
    expect(child).toHaveBeenCalledTimes(3);
    expect(parent).toHaveBeenCalledOnce();
  });
});

describe("guards and a filtered invalidate", () => {
  const app = () => {
    const session = vi.fn();
    const org = vi.fn();
    const projects = vi.fn(() => "projects");
    const stats = vi.fn(() => "stats");
    const tree = [
      route("/", {}),
      group("app", { guard: session }, (route) => [
        route("/orgs/:org", { guard: org }, (route) => [
          route("/projects", { load: projects }),
          route("/stats", { load: stats }),
        ]),
      ]),
    ] as const;
    return { session, org, projects, stats, tree };
  };

  it("asks again only the guards of the levels a pattern selects", async () => {
    const { session, org, projects, tree } = app();
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/orgs/a/projects").finished;
    await expect(router.invalidate("/orgs/:org/projects" as never)).resolves.toBe(true);
    expect(projects).toHaveBeenCalledTimes(2);
    expect(session).toHaveBeenCalledOnce();
    expect(org).toHaveBeenCalledOnce();
    await router.invalidate("(app)" as never);
    expect(session).toHaveBeenCalledTimes(2);
    expect(org).toHaveBeenCalledOnce();
    await router.invalidate((match) => match.pattern === "/orgs/:org");
    expect(session).toHaveBeenCalledTimes(2);
    expect(org).toHaveBeenCalledTimes(2);
  });

  it("asks again the guards a filter selects on the page behind a modal", async () => {
    const { session, org, tree } = app();
    const { navigation, router, start } = setup({ routes: [...tree, route("/modal", {})] });
    start();
    await navigation.navigate("/orgs/a/projects").finished;
    await router.navigate("/modal" as never, { background: true } as never);
    expect(session).toHaveBeenCalledOnce();
    await router.invalidate("(app)" as never);
    expect(session).toHaveBeenCalledTimes(2);
    expect(org).toHaveBeenCalledOnce();
    expect(router.getState().background?.matches.map((match) => match.pattern)).toEqual([
      "(app)",
      "/orgs/:org",
      "/orgs/:org/projects",
    ]);
  });

  it("asks every guard without a filter", async () => {
    const { session, org, tree } = app();
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/orgs/a/projects").finished;
    await router.invalidate();
    expect(session).toHaveBeenCalledTimes(2);
    expect(org).toHaveBeenCalledTimes(2);
  });

  it("forgets a kept result for a route not on screen without loading the page on screen again", async () => {
    const { session, stats, projects, tree } = app();
    const { navigation, router, start, states } = setup({ routes: tree });
    start();
    await navigation.navigate("/orgs/a/stats").finished;
    await navigation.navigate("/orgs/a/projects").finished;
    const seen = states.length;
    await expect(router.invalidate("/orgs/:org/stats" as never)).resolves.toBe(true);
    expect(states.slice(seen)).toEqual([]);
    expect(session).toHaveBeenCalledOnce();
    expect(projects).toHaveBeenCalledOnce();
    await navigation.back().finished;
    expect(stats).toHaveBeenCalledTimes(2);
  });
});

describe("modal routes", () => {
  it("returns focus after rendering the background, including after visiting a second modal", async () => {
    const { router, navigation, start } = setup();
    start();
    const opener = document.createElement("button");
    const close = document.createElement("button");
    document.body.append(opener, close);
    stops.push(
      () => opener.remove(),
      () => close.remove(),
    );
    opener.focus();
    await router.navigate("/users", { background: true });
    close.focus();
    await router.navigate("/users/:id", { params: { id: "1" }, background: true });
    await navigation.back().finished;
    expect(document.activeElement).toBe(close);
    let beforeRender: Element | null = null;
    router.subscribe(async (state) => {
      if (state.location?.pathname === "/") {
        await Promise.resolve();
        beforeRender = document.activeElement;
        close.remove();
      }
    });
    await navigation.back().finished;
    expect(beforeRender).toBe(close);
    expect(document.activeElement).toBe(opener);
  });

  it("does not restore focus on an ordinary Back or a different entry with the background's URL", async () => {
    const { router, navigation, start } = setup();
    start();
    const opener = document.createElement("button");
    document.body.append(opener);
    stops.push(() => opener.remove());
    opener.focus();
    await router.navigate("/users");
    opener.blur();
    await navigation.back().finished;
    expect(document.activeElement).toBe(document.body);
    await router.navigate("/users");
    await router.navigate("/");
    opener.focus();
    await router.navigate("/users", { background: true });
    opener.blur();
    await navigation.traverseTo(navigation.entries()[0]?.key ?? "").finished;
    expect(document.activeElement).toBe(document.body);
  });

  it("holds an in-flight background through another modal and returns to it on Back", async () => {
    const pending = Promise.withResolvers<number>();
    const load = vi.fn(() => pending.promise);
    const { router, navigation, start } = setup({ routes: [route("/", { load }), route("/users/:id")] });
    start();
    const background = router.getState().location;
    await router.navigate("/users/:id", { params: { id: "1" }, state: { page: 1 }, background: true });
    expect(navigation.currentEntry.getState()).toEqual({
      "~router": { background: { href: background?.url.href, key: background?.key } },
      state: { page: 1 },
    });
    expect(router.getState().location?.state).toEqual({ page: 1 });
    expect(router.getState().background?.matches[0]?.data).toBe(pending.promise);
    await router.navigate("/users/:id", { params: { id: "2" }, background: true });
    expect(router.getState().background?.location).toEqual(background);
    pending.resolve(1);
    await navigation.back().finished;
    await navigation.back().finished;
    expect(router.getState().background).toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it("guards a cold background, revalidates it while open and drops it when denied", async () => {
    const load = vi.fn(() => ({}));
    const guard = vi.fn(() => {});
    const navigation = new FakeNavigation();
    const first = createRouter({ routes, navigation: asNavigation(navigation) });
    const stop = first.start();
    await first.navigate("/users", { background: true });
    stop();
    const router = createRouter({
      routes: [route("/", { load, guard }), route("/users")],
      navigation: asNavigation(navigation),
    });
    stops.push(router.start());
    await vi.waitFor(() => expect(router.getState().background?.location.pathname).toBe("/"));
    expect(guard).toHaveBeenCalledOnce();
    await router.invalidate("/");
    expect(load).toHaveBeenCalledTimes(2);
    guard.mockImplementation(() => {
      throw new Redirect("/");
    });
    await router.reload();
    expect(router.getState().background).toBeNull();
    expect(router.getState().location?.pathname).toBe("/users");
    expect(guard).toHaveBeenCalledTimes(3);
  });

  it("drops a background whose guard throws an error and shows the modal alone", async () => {
    const guard = vi.fn(() => {});
    const load = vi.fn(() => "home");
    const { router, start } = setup({ routes: [route("/", { load, guard }), route("/users")] });
    start();
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    await router.navigate("/users" as never, { background: true });
    expect(router.getState().background?.location.pathname).toBe("/");
    guard.mockImplementation(() => {
      throw new Error("session check failed");
    });
    await expect(router.reload()).resolves.toBe(true);
    expect(router.getState().background).toBeNull();
    expect(router.getState().location?.pathname).toBe("/users");
  });
});

describe("server rendering", () => {
  it("never consults the document navigation while rendering a request", async () => {
    const read = vi.fn(() => {
      throw new Error("read browser navigation");
    });
    const navigation = Object.defineProperty({}, "currentEntry", { get: read });
    vi.stubGlobal("navigation", navigation);
    const router = createRouter({ routes });
    await router.load("https://app.test/users");
    expect(router.href("/users")).toBe("/users");
    expect(read).not.toHaveBeenCalled();
  });

  const post = (body: BodyInit = new URLSearchParams()) => new Request("https://app.test/", { method: "POST", body });

  it("matches against the request and publishes a render without client listeners or preloads", async () => {
    const preload = vi.fn();
    const listener = vi.fn();
    const router = createRouter({ routes: [route("/users", { load: () => 7, preload })], basePath: "/app" });
    router.subscribe(listener);
    const result = await router.load("/app/users", { request: new Request("https://app.test/") });
    expect(result.status).toBe(200);
    expect(result.state.location?.url.href).toBe("https://app.test/app/users");
    expect(result.state.location?.key).toBe("");
    expect(result.state.matches[0]?.data).toBe(7);
    expect(router.getState()).toBe(result.state);
    expect(getInternals(router).render()?.state).toBe(result.state);
    expect(listener).not.toHaveBeenCalled();
    expect(preload).not.toHaveBeenCalled();
    const outside = await router.load("/users");
    expect(outside.status).toBe(404);
    expect(outside.state.location).toBeNull();
  });

  it("uses the request origin in a Worker and ignores ambient navigation without a document", async () => {
    vi.stubGlobal("document", undefined);
    vi.stubGlobal("location", { href: "https://worker.test/" });
    vi.stubGlobal("navigation", asNavigation(new FakeNavigation("https://worker.test/")));
    const router = createRouter({
      routes: [
        route("/old", {
          guard: () => {
            throw new Redirect(new URL("https://app.test/new"));
          },
        }),
      ],
    });
    const stop = router.start();
    const result = await router.load("/old", { request: new Request("https://app.test/") });
    expect(result.status).toBe(302);
    expect(result.redirect).toBe("/new");
    await expect(router.navigate("/old")).rejects.toMatchObject({ code: "router.no_navigation" });
    await expect(router.reload()).rejects.toMatchObject({ code: "router.no_navigation" });
    await expect(router.invalidate()).rejects.toMatchObject({ code: "router.no_navigation" });
    expect(historyFactory).not.toHaveBeenCalled();
    stop();
  });

  it("runs an explicitly supplied navigation without a document", async () => {
    vi.stubGlobal("document", undefined);
    const { router, start } = setup();
    start();
    await expect(router.load("/")).rejects.toMatchObject({ code: "router.running" });
    await expect(router.navigate("/users")).resolves.toBe(true);
  });

  it("writes an external redirect as its absolute URL", async () => {
    const callback = new URL("https://client.test/callback?code=1");
    const router = createRouter({
      routes: [
        route("/authorize", {
          guard: () => {
            throw redirect(callback, { external: true });
          },
        }),
        route("/consent", {
          action: () => {
            throw redirect(callback, { external: true });
          },
        }),
      ],
    });
    const guarded = await router.load("https://app.test/authorize", { request: new Request("https://app.test/") });
    expect(guarded.status).toBe(302);
    expect(guarded.redirect).toBe("https://client.test/callback?code=1");
    const submitted = await router.load("https://app.test/consent", {
      request: new Request("https://app.test/consent", { method: "POST", body: new URLSearchParams() }),
    });
    expect(submitted.status).toBe(303);
    expect(submitted.redirect).toBe("https://client.test/callback?code=1");
  });

  it.each(["javascript:alert(1)", "data:text/html,x", "vbscript:msgbox(1)"])(
    "rejects an external redirect to %j",
    async (href) => {
      const router = createRouter({
        routes: [
          route("/authorize", {
            guard: () => {
              throw redirect(new URL(href), { external: true });
            },
          }),
        ],
      });
      await expect(router.load("https://app.test/authorize")).rejects.toMatchObject({
        code: "router.invalid_target",
      });
    },
  );

  it("rejects a redirect to another origin without the external option", async () => {
    const router = createRouter({
      routes: [
        route("/authorize", {
          guard: () => {
            throw redirect(new URL("https://client.test/callback"));
          },
        }),
      ],
    });
    await expect(router.load("https://app.test/authorize")).rejects.toMatchObject({
      code: "router.invalid_target",
      message: "Cannot navigate to another origin: https://client.test.",
    });
  });

  it("writes a same-origin URL redirect as a path, as a pattern redirect is", async () => {
    // Behind a proxy, the request URL holds the address the server listens on, not the one the browser used.
    const router = createRouter({
      routes: [
        route("/login", {
          guard: ({ location }) => {
            throw redirect(new URL(location.searchParams.get("next") ?? "/", location.url));
          },
        }),
        route("/sessions", {
          action: ({ location }) => {
            throw redirect(new URL("/account/sessions?tab=all#current", location.url));
          },
        }),
      ],
    });
    const guarded = await router.load("http://127.0.0.1:3000/login?next=/account", {
      request: new Request("http://127.0.0.1:3000/login?next=/account"),
    });
    expect(guarded.status).toBe(302);
    expect(guarded.redirect).toBe("/account");
    const submitted = await router.load("http://127.0.0.1:3000/sessions", {
      request: new Request("http://127.0.0.1:3000/sessions", { method: "POST", body: new URLSearchParams() }),
    });
    expect(submitted.status).toBe(303);
    expect(submitted.redirect).toBe("/account/sessions?tab=all#current");
  });

  it.each(["//outside.test/x", "/\\outside.test/x", "/\t/outside.test/x", "//outside.test"])(
    "keeps a same-origin URL redirect to the path %j on the app's origin",
    async (path) => {
      const router = createRouter({
        routes: [
          route("/login", {
            guard: () => {
              throw redirect(new URL(`https://app.test${path}`));
            },
          }),
        ],
      });
      const result = await router.load("https://app.test/login");
      const followed = new URL(result.redirect ?? "", "https://app.test/login");
      expect(followed.href).toBe(new URL(`https://app.test${path}`).href);
    },
  );

  it("uses the request query in a guard redirect's search updater", async () => {
    const router = createRouter({
      routes: [
        route("/old", {
          guard: () => {
            throw new Redirect("/new", { search: (current) => ({ page: Number(current.page) + 1 }) });
          },
        }),
        route("/new", { search: (query) => ({ page: Number(query.get("page")) }) }),
      ],
    });
    const result = await router.load("https://app.test/old?page=3");
    expect(result.redirect).toBe("/new?page=4");
    expect(result.state.matches).toEqual([]);
  });

  it("handles form data, redirects, and HTTP failures after guard selection", async () => {
    const action = vi.fn();
    const router = createRouter({
      basePath: "/app",
      routes: [
        route("/save", {
          action: (input) => {
            action(input);
            throw new Redirect("/done");
          },
        }),
        route("/done", { load: () => 42 }),
        route("/missing", { action: notFound }),
        route("/dead", {
          action: () => {
            throw new Error("failed");
          },
        }),
        route("/old", { action, guard: notFound }),
        route("/*"),
      ],
    });
    const request = post(new URLSearchParams({ op: "save" }));
    const result = await router.load("/app/save", { request });
    expect(result.status).toBe(303);
    expect(result.redirect).toBe("/app/done");
    expect(action.mock.calls[0]?.[0].request).toBe(request);
    expect(action.mock.calls[0]?.[0].formData.get("op")).toBe("save");
    expect((await router.load("/app/save", { request: post("plain") })).status).toBe(415);
    expect((await router.load("/app/missing", { request: post() })).status).toBe(404);
    expect((await router.load("/app/dead", { request: post() })).status).toBe(500);
    expect((await router.load("/app/old", { request: post() })).status).toBe(405);
    const unhandled = await router.load("/app/done", { request: post() });
    expect(unhandled.status).toBe(405);
    expect(unhandled.state.matches[0]?.data).toBe(42);
    expect(action).toHaveBeenCalledOnce();
  });

  it.each([
    { name: "no route matches", routes: [route("/save", { action: () => 1 })] },
    {
      name: "only a notFound route matches",
      routes: [route("/save", { action: () => 1 }), route("/*", { notFound: true })],
    },
  ])("answers 404, not 405, to a submission where $name", async ({ routes }) => {
    const router = createRouter({ routes });
    expect((await router.load("https://app.test/gone", { request: post() })).status).toBe(404);
  });

  it("distinguishes synchronous errors from those that settle after the shell", async () => {
    const fail = () => {
      throw new Error("unavailable");
    };
    const router = createRouter({
      routes: [
        route("/missing", { notFound: true }),
        route("/gone", { load: notFound }),
        route("/denied", { guard: fail }),
        route("/failed", { load: fail }),
        route("/late", { load: async () => notFound() }),
        route("/reject", { load: async () => fail() }),
      ],
    });
    expect((await router.load("/")).status).toBe(404);
    expect((await router.load("/missing")).status).toBe(404);
    expect((await router.load("/gone")).status).toBe(404);
    expect((await router.load("/failed")).status).toBe(500);
    await expect(router.load("/denied")).rejects.toThrow("unavailable");
    const late = await router.load("/late");
    expect(late.status).toBe(200);
    expect(await late.settled).toBe(404);
    expect(await (await router.load("/reject")).settled).toBe(500);
  });

  it("isolates consecutive renders and aborts guards and loads on replacement or disconnect", async () => {
    const signals: AbortSignal[] = [];
    const pause = Promise.withResolvers<void>();
    const router = createRouter({
      routes: [
        route("/wait", {
          guard: ({ signal }) => {
            signals.push(signal);
            return pause.promise;
          },
        }),
        route("/next", {
          load: ({ signal }) => {
            signals.push(signal);
            return {};
          },
        }),
      ],
    });
    const old = router.load("/wait");
    const next = await router.load("/next");
    pause.resolve();
    await expect(old).rejects.toMatchObject({ name: "AbortError" });
    expect(signals[0]?.aborted).toBe(true);
    expect(router.getState()).toBe(next.state);
    const disconnect = new AbortController();
    const request = new Request("https://app.test/", { signal: disconnect.signal });
    const last = await router.load("/next", { request });
    expect(last.state.matches[0]?.data).not.toBe(next.state.matches[0]?.data);
    expect(signals[1]?.aborted).toBe(true);
    disconnect.abort();
    expect(signals[2]?.aborted).toBe(true);
  });

  it("lets the later of two loads started together win", async () => {
    const guard = vi.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve())),
    );
    const router = createRouter({ routes: [route("/first", { guard }), route("/second")] });
    const first = router.load("/first");
    const second = router.load("/second");
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect((await second).state.location?.pathname).toBe("/second");
    expect(router.getState().location?.pathname).toBe("/second");
  });

  it("aborts a delayed server guard when the client disconnects", async () => {
    const disconnect = new AbortController();
    const request = new Request("https://app.test/", { signal: disconnect.signal });
    const guard = vi.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve())),
    );
    const load = vi.fn();
    const router = createRouter({ routes: [route("/", { guard, load })] });
    const pending = router.load("/", { request });
    await vi.waitFor(() => expect(guard).toHaveBeenCalled());
    disconnect.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(guard.mock.calls[0]?.[0].signal.aborted).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });
});

describe("adopting a server render", () => {
  const reads = { params: [], search: [], location: false };
  const seed = (overrides: Partial<StateEntry> = {}) => {
    const entry: StateEntry = {
      t: "state",
      v: 1,
      stream: "first",
      path: "/",
      skip: [],
      routes: [0],
      guards: [{ route: 0, reads }],
      slots: [{ route: 0, kind: "value", reads, readsParent: false, result: { ok: true, value: "7" } }],
      ...overrides,
    };
    const queue = [JSON.stringify(entry)];
    vi.stubGlobal(QUEUE_NAME, queue);
    return queue;
  };

  it("shows seeded matches immediately and keeps them through a restart, including the browser fragment", () => {
    seed();
    const guard = vi.fn();
    const load = vi.fn();
    const { router, start, navigation } = setup({
      routes: [route("/", { guard, load, staleTime: 0 })],
      url: "https://app.test/#section",
    });
    const events = observe(router);
    expect(router.getState().matches[0]?.data).toBe(7);
    expect(router.getState().location?.hash).toBe("#section");
    expect(router.getState().location?.key).toBe(navigation.currentEntry.key);
    router.start()();
    start();
    expect(router.getState().matches[0]?.data).toBe(7);
    expect(guard).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(events).toContainEqual(expect.objectContaining({ type: "load-reuse", from: "hydration" }));
  });

  it("drops a stopped stream after the synchronous restart window", async () => {
    const queue = seed({ slots: [{ kind: "promise", route: 0 }] });
    const load = vi.fn();
    const { router, states } = setup({ routes: [route("/", { load })] });
    router.start()();
    await Promise.resolve();
    states.length = 0;
    queue.push(
      JSON.stringify({ t: "load", stream: "first", route: 0, reads, readsParent: false, result: { skip: true } }),
    );
    expect(load).not.toHaveBeenCalled();
    expect(states).toEqual([]);
  });

  it("reconstructs the entry's background without rerunning the hydrated foreground", async () => {
    const navigation = new FakeNavigation();
    const first = createRouter({ routes, navigation: asNavigation(navigation) });
    const stop = first.start();
    await first.navigate("/users", { background: true });
    stop();
    seed({
      path: "/users",
      routes: [1],
      guards: [{ route: 1, reads }],
      slots: [{ route: 1, kind: "value", reads, readsParent: false, result: { ok: true, value: "7" } }],
    });
    const guard = vi.fn();
    const load = vi.fn();
    const behind = vi.fn();
    const router = createRouter({
      navigation: asNavigation(navigation),
      routes: [route("/", { guard: behind, load: () => 1 }), route("/users", { guard, load })],
    });
    stops.push(router.start());
    expect(router.getState().matches[0]?.data).toBe(7);
    await vi.waitFor(() => expect(router.getState().background?.matches[0]?.data).toBe(1));
    expect(behind).toHaveBeenCalledOnce();
    expect(guard).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("adopts the server's fall-through selection and skips rechecking an unchanged guard", async () => {
    seed({ routes: [1], skip: [0], guards: [{ route: 1, reads }], slots: [] });
    const guard = vi.fn();
    const { router, start, navigation } = setup({ routes: [route("/", { guard: notFound }), route("/*", { guard })] });
    start();
    expect(patternsOf(router.getState())).toEqual(["/*"]);
    await navigation.navigate("#more").finished;
    expect(patternsOf(router.getState())).toEqual(["/*"]);
    await navigation.navigate("/other").finished;
    expect(guard).not.toHaveBeenCalled();
  });

  it.each([{ path: "/?other" }, { routes: [3] }])("rejects a mismatched render %j", async (change) => {
    seed(change);
    const guard = vi.fn();
    const load = vi.fn(() => 1);
    const { router, start } = setup({ routes: [route("/", { guard, load })] });
    start();
    await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe(1));
    expect(guard).toHaveBeenCalledOnce();
  });

  describe("behind a proxy, which serves the page at another origin than the server saw", () => {
    const proxied = (path: string) => {
      seed({ path });
      const guard = vi.fn();
      const load = vi.fn(() => 1);
      const context = setup({
        routes: [route("/users/:id", { guard, load })],
        url: "https://example.com/users/3?tab=a",
      });
      context.start();
      return { ...context, guard, load };
    };

    it("adopts the render of the same path and query", () => {
      const { router, guard, load } = proxied("/users/3?tab=a");
      expect(router.getState().matches[0]?.data).toBe(7);
      expect(guard).not.toHaveBeenCalled();
      expect(load).not.toHaveBeenCalled();
    });

    it.each(["/users/4?tab=a", "/users/3?tab=b", "/users/3"])("discards the render of %s", async (path) => {
      const { router, guard } = proxied(path);
      await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe(1));
      expect(guard).toHaveBeenCalledOnce();
    });
  });

  it("routes a late result by stream and level and ignores duplicates", async () => {
    const queue = seed({ slots: [{ kind: "promise", route: 0 }] });
    const load = vi.fn();
    const { router, start } = setup({ routes: [route("/", { load })] });
    start();
    const pending = router.getState().matches[0]?.data;
    const push = (stream: string, value: string) =>
      queue.push(
        JSON.stringify({
          t: "load",
          route: 0,
          stream,
          reads,
          readsParent: false,
          result: { ok: true, value },
        }),
      );
    push("other", "3");
    push("first", "5");
    push("first", "8");
    await expect(pending).resolves.toBe(5);
    expect(load).not.toHaveBeenCalled();
  });

  it("discards both buffered and late records when the server URL does not match", () => {
    const queue = seed({ path: "/other", slots: [{ kind: "promise", route: 0 }] });
    const record = JSON.stringify({
      t: "load",
      stream: "first",
      route: 0,
      reads,
      readsParent: false,
      result: { ok: true, value: "7" },
    });
    queue.push(record);
    const { start } = setup();
    start();
    queue.push(record);
    const listener = vi.fn();
    drainQueue()?.listen("first", listener)();
    expect(listener).not.toHaveBeenCalled();
  });

  it("stops decoding an abandoned stream when the last pending route leaves", async () => {
    const queue = seed({ guards: [], slots: [{ kind: "promise", route: 0 }] });
    const parse = vi.fn(() => 1);
    const navigation = new FakeNavigation();
    const router = createRouter({
      routes: [route("/", { load: async () => 2 }), route("/users")],
      navigation: asNavigation(navigation),
      serialize: { stringify: JSON.stringify, parse },
    });
    stops.push(router.start());
    await router.navigate("/users");
    queue.push(
      JSON.stringify({
        t: "load",
        stream: "first",
        route: 0,
        reads,
        readsParent: false,
        result: { ok: true, value: "1" },
      }),
    );
    expect(parse).not.toHaveBeenCalled();
  });

  it("does not adopt an abandoned streamed result after leaving and returning to its level", async () => {
    const queue = seed({ guards: [], slots: [{ kind: "promise", route: 0 }] });
    const load = vi.fn(async () => 42);
    const { router, navigation, start } = setup({ routes: [route("/", { load }), route("/users")] });
    start();
    await navigation.navigate("/users").finished;
    await navigation.back().finished;
    queue.push(
      JSON.stringify({
        t: "load",
        stream: "first",
        route: 0,
        reads,
        readsParent: false,
        result: { ok: true, value: "1" },
      }),
    );
    await expect(router.getState().matches[0]?.data).resolves.toBe(42);
    expect(load).toHaveBeenCalledOnce();
  });

  it("preserves a buffered result as a settled promise before the first read", async () => {
    const queue = seed({ slots: [{ kind: "promise", route: 0 }] });
    queue.push(
      JSON.stringify({
        t: "load",
        route: 0,
        stream: "first",
        reads,
        readsParent: false,
        result: { ok: true, value: "8" },
      }),
    );
    const load = vi.fn();
    const { router, start } = setup({ routes: [route("/", { load })] });
    const data = router.getState().matches[0]?.data;
    expect(data).toMatchObject({ status: "fulfilled", value: 8 });
    start();
    await expect(data).resolves.toBe(8);
    expect(router.getState().matches[0]?.data).toBe(data);
    expect(load).not.toHaveBeenCalled();
  });

  it.each(["value", "promise"] as const)(
    "keeps an independent buffered child when its parent's %s could not be serialized",
    async (kind) => {
      const queue = seed({
        routes: [0, 1],
        guards: [],
        slots: [
          kind === "value" ? { kind, route: 0, result: { skip: true }, reads, readsParent: false } : { kind, route: 0 },
          { kind: "promise", route: 1 },
        ],
      });
      if (kind === "promise") {
        queue.push(
          JSON.stringify({ t: "load", stream: "first", route: 0, reads, readsParent: false, result: { skip: true } }),
        );
      }
      queue.push(
        JSON.stringify({
          t: "load",
          stream: "first",
          route: 1,
          reads,
          readsParent: false,
          result: { ok: true, value: "7" },
        }),
      );
      const child = vi.fn(async () => 8);
      const { router, start } = setup({
        routes: [route("/", { load: () => 1 }, (route) => [route("/", { load: child })])],
      });
      start();
      await expect(router.getState().matches[1]?.data).resolves.toBe(7);
      expect(child).not.toHaveBeenCalled();
    },
  );

  it("runs only a skipped slot without repeating a POST", () => {
    seed({
      slots: [{ kind: "value", route: 0, result: { skip: true }, reads, readsParent: false }],
      action: { route: 0, result: { ok: true, value: "12" } },
    });
    const action = vi.fn();
    const load = vi.fn(() => 9);
    const { router, start } = setup({ routes: [route("/", { load, action })] });
    start();
    expect(router.getState().matches[0]?.data).toBe(9);
    expect(router.getState().matches[0]?.action).toBe(12);
    expect(action).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledOnce();
  });

  it("restarts a late skipped slot", async () => {
    const queue = seed({ slots: [{ kind: "promise", route: 0 }] });
    const load = vi.fn(async () => 9);
    const { router, start, states } = setup({ routes: [route("/", { load })] });
    start();
    const before = router.getState();
    states.length = 0;
    queue.push(
      JSON.stringify({ t: "load", route: 0, stream: "first", reads, readsParent: false, result: { skip: true } }),
    );
    expect(states).toHaveLength(1);
    expect(router.getState()).not.toBe(before);
    await expect(router.getState().matches[0]?.data).resolves.toBe(9);
    expect(load).toHaveBeenCalledOnce();
  });
});

describe("building targets", () => {
  it("builds function targets from the rendered page while the next transition is pending", async () => {
    const { router, start, navigation } = setup({ url: "https://app.test/users/1?tab=posts" });
    start();
    const { hrefAt } = getInternals(router);
    const target = {
      params: (current: Record<string, unknown>) => ({ id: String(current.id) }),
      search: (current: Record<string, unknown>) => ({ tab: String(current.tab) }),
    };
    const rendered = router.getState();
    expect(hrefAt(rendered, "/users/:id", target)).toBe(router.href("/users/:id", target));
    const transition = Promise.withResolvers<void>();
    router.subscribe((_state, kind) => (kind === "push" ? transition.promise : undefined));
    const next = navigation.navigate("/users/2");
    await next.committed;
    try {
      expect(hrefAt(rendered, "/users/:id", target)).toBe("/users/1?tab=posts");
      expect(router.href("/users/:id", target)).toBe("/users/2");
      expect(hrefAt(router.getState(), "/users/:id", target)).toBe(router.href("/users/:id", target));
    } finally {
      transition.resolve();
      await next.finished;
    }
  });

  it("keeps the request query for links from a server error page outside the base path", async () => {
    const router = createRouter({ routes, basePath: "/app" });
    await router.load("https://app.test/elsewhere?q=recent");
    const target = { search: (current: Record<string, unknown>) => ({ q: String(current.q) }) };
    expect(router.getState().location).toBeNull();
    expect(router.href("/users", target)).toBe("/app/users?q=recent");
    expect(getInternals(router).hrefAt(router.getState(), "/users", target)).toBe(router.href("/users", target));
  });

  it("projects only shared parsed params through a group, on the server too", async () => {
    const router = createRouter({
      routes: [
        route(
          "/teams/:team",
          {
            params: ({ team }) => ({ team: Number(team) }),
          },
          (_route, group) => [group("shell", {}, (route) => [route("/items/:id"), route("/other/:id")])],
        ),
        route("/users/:id"),
      ],
    });
    const params = vi.fn(() => ({ team: 4, id: "new" }));
    expect(router.href("/teams/:team/other/:id", { params })).toBe("/teams/4/other/new");
    expect(params).toHaveBeenCalledWith({});
    await router.load("/teams/3/items/old");
    router.href("/teams/:team/other/:id", { params });
    expect(params).toHaveBeenLastCalledWith({ team: 3 });
    router.href("/teams/:team/items/:id", { params });
    expect(params).toHaveBeenLastCalledWith({ team: 3, id: "old" });
    router.href("/users/:id", { params });
    expect(params).toHaveBeenLastCalledWith({});
  });

  it("encodes the DOM href once and keeps app URLs for navigation and preload", async () => {
    const load = vi.fn();
    const { router, navigation, start } = setup({ routes: [route("/"), route("/users", { load })] });
    Object.assign(navigation, {
      [URLS]: {
        toHref: (url: URL) => "#" + url.pathname + url.search + url.hash,
        fromHref: (href: string) => new URL(href.slice(1), "https://app.test/"),
      },
    });
    start();
    expect(router.href("/users", { hash: "info" })).toBe("#/users#info");
    router.preload(new URL("https://other.test/users"));
    expect(load).not.toHaveBeenCalled();
    router.preload(new URL("https://app.test/users"));
    expect(load).toHaveBeenCalledOnce();
    await router.navigate("/users");
    expect(navigation.currentEntry.url).toBe("https://app.test/users");
    expect(load).toHaveBeenCalledOnce();
  });
});

describe("inspection", () => {
  it("sends the snapshot synchronously and updates guard and slot details on commit and late settlement", async () => {
    const data = Promise.withResolvers<number>();
    const { router, navigation, start } = setup({
      routes: [
        route("/"),
        route("/users/:id", {
          guard: ({ params }) => {
            void params.id;
          },
          load: () => data.promise,
        }),
      ],
    });
    start();
    const events = observe(router);
    expect(events.map(({ type }) => type)).toEqual(["snapshot"]);
    await navigation.navigate("/users/1").finished;
    const transitions = events.filter(({ type }) => type !== "snapshot");
    expect(transitions.map(({ type }) => type)).toEqual([
      "navigation-start",
      "guard-start",
      "guard-end",
      "load-start",
      "navigation-commit",
    ]);
    expect(new Set(transitions.map(({ navigation }) => navigation)).size).toBe(1);
    expect(events.findLast(({ type }) => type === "snapshot")).toMatchObject({
      slots: [{ status: "pending" }],
      guards: [{ reads: { params: ["id"] } }],
    });
    const snapshot = events.findLast((event) => event.type === "snapshot");
    expect(snapshot?.type === "snapshot" && snapshot.guards[0]?.reads).toEqual({
      params: ["id"],
      search: [],
      location: false,
    });
    data.resolve(7);
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: "snapshot", slots: [{ status: "fulfilled" }] }));
    expect(events.find(({ type }) => type === "load-settle")?.navigation).toBe(transitions[0]?.navigation);
  });

  it("reports why results were reused or abandoned", async () => {
    const { router, navigation, start } = setup({
      routes: [
        route("/", { load: () => 1 }),
        route("/users", { load: () => 2 }, (route) => [route("/:id")]),
        route("/wait", { load: () => new Promise(() => {}) }),
      ],
    });
    start();
    const events = observe(router);
    router.preload("/users/:id", { params: { id: "1" } });
    await navigation.navigate("/users/1").finished;
    await navigation.navigate("/users/2").finished;
    await navigation.back().finished;
    await navigation.back().finished;
    await router.navigate("/users/:id", { params: { id: "3" }, background: true });
    await navigation.back().finished;
    await navigation.navigate("/wait").finished;
    await router.navigate("/");
    const sources = events.filter((event) => event.type === "load-reuse").map((event) => event.from);
    expect(sources).toEqual(expect.arrayContaining(["preload", "screen", "history", "background"]));
    expect(events).toContainEqual(expect.objectContaining({ type: "load-abort", reason: "left" }));
  });

  it("does not emit when nobody is inspecting", async () => {
    const { router, start } = setup({ routes: [route("/"), route("/users", { guard: () => {}, load: () => 1 })] });
    const emit = vi.spyOn(getInternals(router).inspector, "emit");
    start();
    await router.navigate("/users");
    expect(emit).not.toHaveBeenCalled();
  });

  it("reports unobserved errors to the console when the host lacks reportError", async () => {
    vi.stubGlobal("reportError", undefined);
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    const { router, start } = setup();
    const error = new Error("listener failed");
    router.inspect(() => {
      throw error;
    });
    start();
    await router.navigate("/users");
    expect(report).toHaveBeenCalledWith(error);
  });
});

describe("queries with many keys", () => {
  const manyKeys = (keys: number): string => Array.from({ length: keys }, (_, index) => `k${index}=${index}`).join("&");
  // How much longer the work takes at 16 times the keys, compared in the same run so a slow machine slows both
  // sizes alike. One pass over the query grows about 16 times; a scan of the whole query per key, about 256.
  const SMALL = 1_000;
  const LARGE = SMALL * 16;
  const MAX_GROWTH = 64;
  const RUNS = 7;
  // A query scanned per key takes about a second per run at LARGE, so a failing test takes its runs that long.
  const SLOW_FAILURE_MS = 30_000;
  // The fastest of a few runs at each size, after one to warm up, so a pause from the machine or the garbage
  // collector in one run does not count. The larger size stops at the first run within the bound, since more
  // runs only lower the fastest.
  const growth = async (measure: (keys: number) => Promise<number>): Promise<number> => {
    await measure(SMALL);
    let small = Number.POSITIVE_INFINITY;
    for (let run = 0; run < RUNS; run++) {
      // oxlint-disable-next-line no-await-in-loop -- runs at once would slow each other
      small = Math.min(small, await measure(SMALL));
    }
    let large = Number.POSITIVE_INFINITY;
    for (let run = 0; run < RUNS && large / small >= MAX_GROWTH; run++) {
      // oxlint-disable-next-line no-await-in-loop -- runs at once would slow each other
      large = Math.min(large, await measure(LARGE));
    }
    return large / small;
  };

  it(
    "leaves a page whose guard read the location without scanning the query per key",
    async () => {
      const leave = async (keys: number): Promise<number> => {
        const { router, navigation, start } = setup({
          url: `https://app.test/a?${manyKeys(keys)}`,
          routes: [
            route("/a", {
              guard: ({ location }) => {
                void location;
              },
            }),
            route("/b"),
          ],
        });
        start();
        observe(router);
        await vi.waitFor(() => expect(router.getState().matches).toHaveLength(1));
        const begin = performance.now();
        await navigation.navigate("/a?k0=changed").finished;
        const elapsed = performance.now() - begin;
        expect(router.getState().location?.searchParams.get("k0")).toBe("changed");
        return elapsed;
      };
      expect(await growth(leave)).toBeLessThan(MAX_GROWTH);
    },
    SLOW_FAILURE_MS,
  );

  it(
    "reads a schema's search values without scanning the query per key",
    async () => {
      const passThrough: StandardSchema<Record<string, unknown>> = {
        "~standard": { version: 1, vendor: "test", validate: (input) => ({ value: input as Record<string, unknown> }) },
      };
      const router = createRouter({ routes: [route("/s", { search: passThrough })] });
      const read = async (keys: number): Promise<number> => {
        const query = manyKeys(keys);
        const begin = performance.now();
        const search = router.match(`/s?${query}`)[0]?.search;
        const elapsed = performance.now() - begin;
        expect(search).toMatchObject({ k0: "0", [`k${keys - 1}`]: String(keys - 1) });
        return elapsed;
      };
      expect(await growth(read)).toBeLessThan(MAX_GROWTH);
    },
    SLOW_FAILURE_MS,
  );

  it("builds an href that keeps every unknown key without parsing the query once per key", () => {
    // Counts the route's search function runs instead of timing them, so a slow machine cannot fail it: a
    // parse per key runs it once more for each key added, while one pass over the query runs it as often at
    // any size.
    const parses = (keys: number): { calls: number; href: string } => {
      let calls = 0;
      const tree = [
        route("/", {
          search: (query) => {
            calls += 1;
            return { ...Object.fromEntries(query), page: Number(query.get("page") ?? "1") };
          },
        }),
      ] as const;
      const router = createRouter({ routes: tree });
      const values = Object.fromEntries(Array.from({ length: keys }, (_, index) => [`k${index}`, String(index)]));
      const href = router.href("/", { search: { ...values, page: 1 } });
      return { calls, href };
    };
    const few = parses(10);
    const many = parses(1_000);
    expect(many.calls).toBe(few.calls);
    expect(many.href).toBe(`/?${manyKeys(1_000)}`);
  });
});

describe("pages on an opaque origin", () => {
  // Each pair is a page and a URL elsewhere, both with an origin that serializes as "null".
  const elsewhere = [
    ["tauri://localhost/", "javascript:/alert(1)"],
    ["tauri://localhost/", "mailto:someone@example.com"],
    ["tauri://localhost/", "tauri://elsewhere/"],
    ["file:///", "javascript:/alert(1)"],
    ["file:///", "data:text/html,hi"],
  ] as const;

  it.each(elsewhere)("rejects navigate() from %s to %s", async (page, target) => {
    const { navigation, router, start } = setup({ url: page, routes: [route("/"), route("/*")] });
    start();
    await expect(router.navigate(new URL(target))).rejects.toMatchObject({
      code: "router.invalid_target",
      message: `Cannot navigate to another origin: ${new URL(target).protocol}.`,
    });
    expect(navigation.historyUrls).toEqual([page]);
  });

  it.each(elsewhere)("fails a guard's redirect() from %s to %s", async (page, target) => {
    const tree = [
      route("/"),
      route("/admin", {
        guard: () => {
          throw redirect(new URL(target));
        },
      }),
    ];
    const { navigation, router, start } = setup({ url: page, routes: tree });
    start();
    await expect(router.navigate("/admin" as never)).rejects.toMatchObject({ code: "router.invalid_target" });
    expect(navigation.historyUrls).not.toContain(target);
  });

  it.each(elsewhere)("does not preload from %s for %s", (page, target) => {
    const preload = vi.fn();
    const load = vi.fn();
    const { router } = setup({ url: page, routes: [route("/", { preload, load }), route("/*", { preload, load })] });
    router.preload(new URL(target));
    expect(preload).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("navigates to a stored URL on the page's own opaque origin", async () => {
    const { navigation, router, start } = setup({ url: "tauri://localhost/", routes: [route("/"), route("/notes")] });
    start();
    await expect(router.navigate(new URL("tauri://localhost/notes"))).resolves.toBe(true);
    expect(navigation.historyUrls).toEqual(["tauri://localhost/", "tauri://localhost/notes"]);
  });

  it("does not read a URL whose path does not start with a slash as an app page", () => {
    const preload = vi.fn();
    // Two `mailto:` URLs share an origin, so only the path tells this one apart from an app page.
    const { router } = setup({
      url: "mailto:me@example.com",
      routes: [route("/", { preload }), route("/*", { preload })],
    });
    router.preload(new URL("mailto:someone@example.com"));
    expect(preload).not.toHaveBeenCalled();
  });
});

describe("params parsers that throw", () => {
  const tree = [
    route("/"),
    route("/n/:id", { params: ({ id }) => ({ id: BigInt(id) }) }),
    route("/n/*"),
    route("/*", { notFound: true }),
  ];

  it("lets router.match fall through to the next route", () => {
    expect(createRouter({ routes: tree }).match("/n/abc").at(-1)?.pattern).toBe("/n/*");
  });

  it("starts on the route the URL falls through to", () => {
    const { router, start } = setup({ url: "https://app.test/n/abc", routes: tree });
    start();
    expect(patternsOf(router.getState())).toEqual(["/n/*"]);
  });

  it("navigates to the route the URL falls through to", async () => {
    const { router, start } = setup({ routes: tree });
    start();
    await expect(router.navigate(new URL("https://app.test/n/abc"))).resolves.toBe(true);
    expect(patternsOf(router.getState())).toEqual(["/n/*"]);
  });

  it("loads a request for the URL as not found instead of failing", async () => {
    const router = createRouter({
      routes: [route("/n/:id", { params: ({ id }) => ({ id: BigInt(id) }) }), route("/*", { notFound: true })],
    });
    const result = await router.load("/n/abc");
    expect(result.status).toBe(404);
    expect(patternsOf(result.state)).toEqual(["/*"]);
  });
});

describe("splat values with empty segments", () => {
  it.each([
    ["https://app.test/files//x", undefined, "x"],
    ["https://app.test/files/a//b", undefined, "a/b"],
    ["https://app.test/app/files//x", "/app", "x"],
    ["https://app.test/app//x", "/app", "x"],
  ])("rebuilds %s with new search values", async (url, basePath, rest) => {
    const tree = [route("/files/*", { search: (query) => ({ q: query.get("q") ?? "" }) }), route("/*")];
    const { router, start } = setup({ url, routes: tree, ...(basePath === undefined ? {} : { basePath }) });
    start();
    expect(router.getState().matches.at(-1)?.params).toEqual({ "*": rest });
    const pattern: string | undefined = router.getState().matches.at(-1)?.pattern;
    await expect(
      router.navigate(pattern as never, { params: (current: object) => current, search: { q: "a" } } as never),
    ).resolves.toBe(true);
    expect(router.getState().location?.url.href).toBe(
      `https://app.test${basePath ?? ""}${pattern === "/*" ? "" : "/files"}/${rest}?q=a`,
    );
  });
});

describe("splat values with a % that starts no escape", () => {
  it("rebuilds the page on screen with new search values", async () => {
    const tree = [route("/files/*", { search: (query) => ({ q: query.get("q") ?? "" }) })];
    const { router, start } = setup({ url: "https://app.test/files/100%", routes: tree });
    start();
    await expect(
      router.navigate("/files/*" as never, { params: (current: object) => current, search: { q: "a" } } as never),
    ).resolves.toBe(true);
    expect(router.getState().location?.url.href).toBe("https://app.test/files/100%25?q=a");
  });
});

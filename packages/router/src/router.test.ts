// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterError } from "./errors";
import { asNavigation, FakeNavigation } from "./memory-navigation";
import { createRouter, Redirect, redirect, route } from "./router";
import type { AnyRoute, NavigationKind, RouterState, StandardSchema } from "./types";

const routes = [
  route("/", {}),
  route("/users", {
    search: (params) => ({ q: params.get("q") ?? "" }),
    children: (route) => [route("/"), route("/:id", { search: (params) => ({ tab: params.get("tab") ?? "profile" }) })],
  }),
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
  const states: RouterState[] = [];
  router.subscribe((state) => {
    states.push(state);
  });
  return { navigation, router, states, start: () => stops.push(router.start()) };
};

const patternsOf = (state: RouterState): string[] => state.matches.map((match) => match.pattern);

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

describe("start", () => {
  it("follows the page's URL without a Navigation API, including fragment changes", () => {
    const location = { href: "https://app.test/users/42?tab=posts" };
    vi.stubGlobal("location", location);
    const router = createRouter({ routes });
    const kinds: (NavigationKind | undefined)[] = [];
    router.subscribe((_state, kind) => {
      kinds.push(kind);
    });
    expect(patternsOf(router.getState())).toEqual(["/users", "/users/:id"]);
    stops.push(router.start());
    location.href = "https://app.test/users/42?tab=posts#files";
    globalThis.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(router.getState().location?.hash).toBe("#files");
    expect(kinds).toEqual([undefined]);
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

  it("notifies once per navigation", async () => {
    const { navigation, states, start } = setup();
    start();
    states.length = 0;
    await navigation.navigate("/users/1").finished;
    expect(states).toHaveLength(1);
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
    router.subscribe((_state, kind) => {
      kinds.push(kind);
    });
    start();
    await navigation.navigate("/users/1").finished;
    await navigation.navigate("/users/2", { history: "replace" }).finished;
    await navigation.navigate("/users").finished;
    await navigation.back().finished;
    await navigation.forward().finished;
    // The first state, read when the router starts, comes from no navigation.
    expect(kinds).toEqual([undefined, "push", "replace", "push", "back", "forward"]);
  });

  it("pairs each state with the kind of the navigation that made it when a listener redirects", async () => {
    const { navigation, router, start } = setup();
    start();
    let redirected: Promise<unknown> | undefined;
    router.subscribe((state) => {
      if (state.location?.pathname === "/users/1") {
        redirected = navigation.navigate("/users/2", { history: "replace" }).finished;
      }
    });
    const seen: string[] = [];
    router.subscribe((state, kind) => {
      seen.push(`${state.location?.pathname} ${kind}`);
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

  it("loads the page without a Navigation API, replacing the entry when asked", () => {
    const location = { href: "https://app.test/", assign: vi.fn(), replace: vi.fn() };
    vi.stubGlobal("location", location);
    const router = createRouter({ routes, basePath: "/app" });
    void router.navigate("/users/:id", { params: { id: "1" } });
    void router.navigate("/users/:id", { params: { id: "2" }, replace: true });
    expect(location.assign).toHaveBeenCalledWith("/app/users/1");
    expect(location.replace).toHaveBeenCalledWith("/app/users/2");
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

  it("resolves false when a blocker cancels it", async () => {
    const { router, start } = setup();
    start();
    router.block(() => true);
    await expect(router.reload()).resolves.toBe(false);
  });

  it("loads the page again in the document when a held reload proceeds", async () => {
    let count = 0;
    const tree = [route("/", {}), route("/users", { load: () => ++count })] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/users").finished;
    router.block(() => true);
    await expect(router.reload()).resolves.toBe(false);
    router.getState().blocked?.proceed();
    await vi.waitFor(() => expect(router.getState().matches[0]?.data).toBe(2));
    expect(navigation.loads).toEqual([]);
  });

  it("leaves the browser's own reload to the browser", async () => {
    const { navigation, start } = setup({ url: "https://app.test/users" });
    start();
    void navigation.reload();
    expect(navigation.loads).toEqual(["https://app.test/users"]);
  });

  it("reloads the document without a Navigation API", () => {
    const location = { href: "https://app.test/", reload: vi.fn() };
    vi.stubGlobal("location", location);
    const router = createRouter({ routes });
    void router.reload();
    expect(location.reload).toHaveBeenCalled();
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

  it.each(["users/3", "//evil.test/users/3", "https://evil.test/users/3"])(
    "matches nothing for %j, which is not an app-local path",
    (path) => {
      expect(router.match(path)).toEqual([]);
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
    router.subscribe(async () => {
      throw failure;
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

describe("guard", () => {
  const guarded = (guard: () => void | Promise<void>) =>
    [
      route("/", {}),
      route("/login", {}),
      route("/admin", { guard, children: (route) => [route("/"), route("/:id")] }),
    ] as const;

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

  it("fails the navigation with any other error a guard throws", async () => {
    const failure = new Error("session check failed");
    const tree = [
      route("/", {}),
      route("/admin", {
        guard: () => {
          throw failure;
        },
      }),
    ] as const;
    const { router, start } = setup({ routes: tree });
    start();
    await expect(router.navigate("/admin" as never)).rejects.toBe(failure);
  });

  it("shows the route when every guard returns, asking parents first with each one's params", async () => {
    const calls: string[] = [];
    const tree = [
      route("/teams/:team", {
        guard: ({ params }) => {
          calls.push(`team ${params.team}`);
        },
        children: (route) => [
          route("/:member", {
            guard: async ({ params, search }) => {
              calls.push(`member ${params.team}/${params.member} ${JSON.stringify(search)}`);
            },
            search: (query) => ({ tab: query.get("tab") ?? "bio" }),
          }),
        ],
      }),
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

  it("asks again on every navigation, but not for a fragment change on the page it let through", async () => {
    const guard = vi.fn();
    const { navigation, router, start } = setup({ routes: guarded(guard), url: "https://app.test/admin" });
    start();
    await vi.waitFor(() => expect(guard).toHaveBeenCalledTimes(1));
    await navigation.navigate("/admin#top").finished;
    expect(guard).toHaveBeenCalledTimes(1);
    await router.navigate("/admin" as never);
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it("rejects the navigation with the error a layout's guard throws", async () => {
    const failure = new Error("guard failed");
    const { router, start } = setup({
      routes: guarded(() => {
        throw failure;
      }),
    });
    start();
    await expect(router.navigate("/admin" as never)).rejects.toBe(failure);
  });

  it("replaces the page without a Navigation API", async () => {
    const location = { href: "https://app.test/admin", assign: vi.fn(), replace: vi.fn() };
    vi.stubGlobal("location", location);
    const router = createRouter({ routes: guarded(toLogin) });
    stops.push(router.start());
    await vi.waitFor(() => expect(location.replace).toHaveBeenCalledWith("/login"));
    expect(router.getState().matches).toEqual([]);
  });
});

describe("preload", () => {
  it("calls each level's preload when a navigation enters it, without waiting for it", async () => {
    const calls: string[] = [];
    const never = new Promise(() => {});
    const tree = [
      route("/", {}),
      route("/users", {
        preload: ({ location }) => {
          calls.push(`users ${location.pathname}`);
          return never;
        },
        children: (route) => [
          route("/:id", {
            preload: ({ params, signal }) => {
              calls.push(`user ${params.id} ${signal.aborted}`);
            },
          }),
        ],
      }),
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
      route("/users", { load: layout, children: (route) => [route("/:id", { load: child })] }),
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
      route("/p", {
        search: (query) => ({ page: Number(query.get("page") ?? "1") }),
        children: (route) => [route("/c", { search: (query) => ({ page: query.get("page") ?? "child" }) })],
      }),
    ] as const;
    const router = createRouter({ routes: tree });
    expect(router.href("/p/c", { search: { page: "2" } })).toBe("/p/c?page=2");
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
      route("/x", { children: (route) => [route("/a", { search: (query) => ({ q: query.get("q") ?? "x" }) })] }),
      route("/x/a", {
        search: (query) => ({ q: query.get("q") ?? "y" }),
        children: (route) => [route("/b")],
      }),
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

  it("loads the URL without a Navigation API", () => {
    const location = { href: "https://app.test/", assign: vi.fn(), replace: vi.fn() };
    vi.stubGlobal("location", location);
    const router = createRouter({ routes });
    void router.navigate(new URL("https://app.test/users?q=a"), { replace: true });
    expect(location.replace).toHaveBeenCalledWith("https://app.test/users?q=a");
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

  it("never shows a result from before it again, even when a blocker cancelled the reload", async () => {
    const load = vi.fn(async ({ params }: { params: { id: string } }) => `user ${params.id}`);
    const tree = [route("/", {}), route("/users/:id", { load })] as const;
    const { navigation, router, start } = setup({ routes: tree });
    start();
    await navigation.navigate("/users/1").finished;
    await router.getState().matches[0]?.data;
    const unblock = router.block(() => true);
    await expect(router.invalidate()).resolves.toBe(false);
    unblock();
    await navigation.navigate("/users/2").finished;
    await router.getState().matches[0]?.data;
    await navigation.back().finished;
    await router.getState().matches[0]?.data;
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe("children built from their parent", () => {
  it("builds the same tree as a list of children", () => {
    const tree = [
      route("/orgs/:org", {
        search: (params) => ({ q: params.get("q") ?? "" }),
        children: (child) => [child("/"), child("/projects/:id")],
      }),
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
      route("/users", {
        search: (query) => ({ q: query.get("q") ?? "" }),
        children: (route) => [
          route("/:id", {
            search: (query) => ({ tab: query.get("tab") ?? "profile" }),
            load: load as () => unknown,
          }),
        ],
      }),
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

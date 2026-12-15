import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createInspector, type InspectEvent } from "./inspect";
import type { ChainRequest, LoadMode, SlotView } from "./internal";
import { createLoadCache, type ContextOf } from "./loads";
import { compileRoutes } from "./match";
import { route } from "./route";
import { parseSearch } from "./search";
import { changeOf, decodeReads, encodeReads, track } from "./tracking";
import type { AnyRoute, HookContext, LoadContext, RouteMatch, RouterLocation } from "./types";

const locationOf = (href: string, key = "", state?: unknown): RouterLocation => {
  const url = new URL(href, "https://app.test");
  return {
    url,
    pathname: url.pathname,
    searchParams: url.searchParams,
    hash: url.hash,
    state,
    key,
  };
};

const contextOf: ContextOf = (location, found, index, signal) => ({
  location,
  params: found.params,
  signal,
  context: undefined,
  get search() {
    return parseSearch(found.levels.slice(0, index + 1), location.searchParams);
  },
});

const never = (): Promise<never> => new Promise(() => undefined);

// A router's use of the cache, reduced to what the cache sees: bind a chain, commit it, start it.
const setup = (routes: readonly AnyRoute[]) => {
  const table = compileRoutes(routes);
  const inspector = createInspector();
  const events: InspectEvent[] = [];
  inspector.add((event) => events.push(event));
  const cache = createLoadCache(table, contextOf, inspector);
  let screen: readonly RouteMatch[] = [];
  let background: readonly RouteMatch[] = [];
  let key: string | null = null;
  let navigation = 0;
  const live = new Set<string>();

  const request = (href: string, mode: LoadMode = "navigate", entry = "", state?: unknown): ChainRequest => {
    const location = locationOf(href, entry, state);
    const found = table.match(location.pathname);
    if (found === null) {
      throw new Error(`No route matches ${href}.`);
    }
    navigation += 1;
    const matches = found.levels.map((level) => {
      const match = {
        route: level.route,
        pattern: level.pattern,
        params: found.params,
        search: {},
        get data() {
          return cache.read(match);
        },
        action: undefined,
      } as RouteMatch;
      return match;
    });
    return { location, found, matches, mode, navigation };
  };

  interface Go {
    readonly to?: string;
    readonly kept?: string | null;
    readonly mode?: LoadMode;
    readonly background?: readonly RouteMatch[];
    readonly state?: unknown;
  }
  // Shows a page: `to` is its entry key, `kept` the entry whose stash it may take (a traversal's own key).
  const go = (href: string, options: Go = {}): readonly RouteMatch[] => {
    const mode = options.mode ?? "navigate";
    const to = options.to ?? key ?? "k0";
    live.add(to);
    const next = request(href, mode, to, options.state);
    cache.bind(next, options.kept ?? null);
    cache.turn({
      previous: screen,
      next: next.matches,
      background: options.background ?? [],
      from: key,
      to,
      mode,
      live: () => live,
      navigation: next.navigation,
    });
    cache.start(next.matches);
    screen = next.matches;
    background = options.background ?? [];
    key = to;
    return next.matches;
  };
  const preload = (href: string): readonly RouteMatch[] => {
    const next = request(href);
    cache.preload(next, [...screen, ...background]);
    return next.matches;
  };
  const invalidate = (filter: ((match: RouteMatch) => boolean) | null = null): void => {
    cache.invalidate(filter, [...screen, ...background]);
  };
  const ofType = <T extends InspectEvent["type"]>(type: T) =>
    events.filter((event): event is Extract<InspectEvent, { type: T }> => event.type === type);
  return {
    table,
    cache,
    events,
    ofType,
    request,
    go,
    preload,
    invalidate,
    live,
    screen: () => screen,
  };
};

const dataOf = (matches: readonly RouteMatch[], index = -1): unknown => matches.at(index)?.data;

describe("createLoadCache", () => {
  it("leaves a plain result with a pending status untouched", () => {
    const order = { status: "pending" };
    const { go } = setup([route("/", { load: () => order })]);
    expect(dataOf(go("/"))).toBe(order);
    expect(order).toEqual({ status: "pending" });
  });

  describe("parent", () => {
    // `/p` reads the search value `v`, so changing it loads `/p` again while the child's own inputs hold.
    const tree = (child: (context: LoadContext) => unknown, sibling?: (context: LoadContext) => unknown) => {
      const parent = vi.fn(({ search }: LoadContext) => ({
        v: (search as { v: string | null }).v,
      }));
      const routes = [
        route(
          "/p",
          {
            search: (query) => ({ v: query.get("v") }),
            load: parent,
          },
          (route) => [route("/c", { load: child }), route("/d", { load: sibling ?? child })],
        ),
      ];
      return { parent, ...setup(routes) };
    };

    it("loads a child that read `parent` again when the parent loads again", () => {
      const child = vi.fn(({ parent }: LoadContext) => ({ from: parent }));
      const { go, ofType } = tree(child);
      const first = go("/p/c?v=1", { to: "a" });
      expect(dataOf(first)).toEqual({ from: { v: "1" } });
      const second = go("/p/c?v=2", { to: "b" });
      expect(child).toHaveBeenCalledTimes(2);
      expect(dataOf(second)).toEqual({ from: { v: "2" } });
      expect(dataOf(second, 0)).toBe((dataOf(second) as { from: unknown }).from);
      expect(ofType("load-start").at(-1)).toMatchObject({
        pattern: "/p/c",
        reason: "parent",
      });
    });

    it("keeps the result of a child that did not read `parent`", () => {
      const child = vi.fn(() => ({ own: true }));
      const { go, parent } = tree(child);
      const first = go("/p/c?v=1");
      const second = go("/p/c?v=2");
      expect(parent).toHaveBeenCalledTimes(2);
      expect(child).toHaveBeenCalledTimes(1);
      expect(dataOf(second)).toBe(dataOf(first));
    });

    it("restores a child when a new parent promise settled to the same value", async () => {
      const child = vi.fn(async ({ parent }: LoadContext) => ({ from: await parent }));
      const { go } = setup([
        route("/p", { load: async () => 42 }, (route) => [route("/c", { load: child }), route("/d")]),
        route("/other"),
      ]);
      const first = go("/p/c", { to: "a" });
      await dataOf(first);
      go("/other", { to: "b" });
      const next = go("/p/d", { to: "c" });
      await dataOf(next, 0);
      expect(dataOf(next, 0)).not.toBe(dataOf(first, 0));
      const back = go("/p/c", { to: "a", kept: "a" });
      expect(dataOf(back)).toBe(dataOf(first));
      expect(child).toHaveBeenCalledOnce();
    });

    it("loads a child that has not settled again when the parent slot changes, read or not", () => {
      const child = vi.fn(never);
      const { go } = tree(child);
      go("/p/c?v=1");
      go("/p/c?v=2");
      expect(child).toHaveBeenCalledTimes(2);
    });

    it("switches a pending child to the selected parent's preload even when the parents resolved alike", async () => {
      const child = vi.fn(never);
      const { go, preload } = setup([
        route(
          "/p",
          {
            load: async ({ location }) => location.pathname,
          },
          (route) => [route("/c", { load: child })],
        ),
      ]);
      const first = go("/p/c", { state: { tab: 1 } });
      await dataOf(first, 0);
      const next = preload("/p/c");
      await dataOf(next, 0);
      const shown = go("/p/c", { to: "b" });
      expect(dataOf(shown, 0)).toBe(dataOf(next, 0));
      expect(dataOf(shown)).toBe(dataOf(next));
    });

    it("passes the preloaded parent to a preloaded child, and a navigation takes both", () => {
      const child = vi.fn(({ parent }: LoadContext) => ({ from: parent }));
      const { go, preload, parent, ofType } = tree(child);
      go("/p/d?v=0");
      const preloaded = preload("/p/c?v=1");
      expect(dataOf(preloaded)).toEqual({ from: dataOf(preloaded, 0) });
      const shown = go("/p/c?v=1", { to: "b" });
      expect(parent).toHaveBeenCalledTimes(2);
      expect(child).toHaveBeenCalledTimes(2);
      expect(dataOf(shown)).toBe(dataOf(preloaded));
      expect(ofType("load-reuse").map((event) => [event.pattern, event.from])).toEqual([
        ["/p", "preload"],
        ["/p/c", "preload"],
      ]);
    });

    it("gives `parent` as the ancestor returned it, and throws what it threw", () => {
      const failure = new Error("parent failed");
      const promise = Promise.resolve(1);
      const seen: unknown[] = [];
      const routes = [
        route("/ok", { load: () => promise }, (route) => [route("/c", { load: ({ parent }) => seen.push(parent) })]),
        route(
          "/bad",
          {
            load: () => {
              throw failure;
            },
          },
          (route) => [route("/c", { load: ({ parent }) => parent })],
        ),
        route("/none", {}, (route) => [route("/c", { load: ({ parent }) => seen.push(parent) })]),
      ];
      const { go } = setup(routes);
      go("/ok/c");
      expect(seen[0]).toBe(promise);
      const bad = go("/bad/c");
      expect(() => dataOf(bad)).toThrow(failure);
      go("/none/c");
      expect(seen[1]).toBeUndefined();
    });

    it("tells a layout from its index, which share a pattern, by level", () => {
      const routes = [
        route("/users", { load: () => "layout" }, (route) => [
          route("/", { load: ({ parent }) => `index of ${String(parent)}` }),
          route("/:id"),
        ]),
        route("/other"),
      ];
      const { go, preload, table } = setup(routes);
      expect(table.levelsOf("/users")).toHaveLength(2);
      const preloaded = preload("/users");
      expect(preloaded.map((match) => match.data)).toEqual(["layout", "index of layout"]);
      const shown = go("/users", { to: "a" });
      expect(shown.map((match) => match.data)).toEqual(["layout", "index of layout"]);
      go("/other", { to: "b" });
      const back = go("/users", { to: "a", kept: "a" });
      expect(back.map((match) => match.data)).toEqual(["layout", "index of layout"]);
    });

    it("keeps the results of one route object mounted under two prefixes apart", () => {
      const load = vi.fn(({ params }: LoadContext) => `${String(params.org ?? "")}/${String(params.team ?? "")}`);
      const shared = route("/members", { load });
      const routes = [route("/orgs/:org", {}, () => [shared]), route("/teams/:team", {}, () => [shared])];
      const { go, cache, screen } = setup(routes);
      const orgs = go("/orgs/a/members", { to: "a" });
      const teams = go("/teams/a/members", { to: "b" });
      expect(dataOf(orgs)).toBe("a/");
      expect(dataOf(teams)).toBe("/a");
      expect(cache.slotOf(screen().at(-1) as RouteMatch)?.level).not.toBe(
        cache.slotOf(orgs.at(-1) as RouteMatch)?.level,
      );
    });
  });

  describe("staleTime", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("reuses a stashed result within `staleTime`, and loads it again beyond", () => {
      const load = vi.fn(() => ({}));
      const { go, ofType } = setup([route("/a", { load, staleTime: 1000 }), route("/b")]);
      const first = go("/a", { to: "a" });
      go("/b", { to: "b" });
      vi.advanceTimersByTime(500);
      const back = go("/a", { to: "a", kept: "a" });
      expect(dataOf(back)).toBe(dataOf(first));
      go("/b", { to: "b", kept: "b" });
      vi.advanceTimersByTime(600);
      const late = go("/a", { to: "a", kept: "a" });
      expect(dataOf(late)).not.toBe(dataOf(first));
      expect(load).toHaveBeenCalledTimes(2);
      expect(ofType("load-start").at(-1)).toMatchObject({
        pattern: "/a",
        reason: "stale",
      });
    });

    it("loads a layout kept on screen again once it is older than `staleTime`", () => {
      const load = vi.fn(() => ({}));
      const { go } = setup([
        route(
          "/l",
          {
            load,
            staleTime: 1000,
          },
          (route) => [route("/x"), route("/y")],
        ),
      ]);
      go("/l/x");
      vi.advanceTimersByTime(999);
      go("/l/y");
      expect(load).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      go("/l/x");
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("expires a zero `staleTime` within the same tick", () => {
      const load = vi.fn(() => ({}));
      const { go } = setup([
        route(
          "/l",
          {
            load,
            staleTime: 0,
          },
          (route) => [route("/x"), route("/y")],
        ),
      ]);
      go("/l/x");
      go("/l/y");
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("never counts a result that has not settled as stale", () => {
      const load = vi.fn(never);
      const { go } = setup([
        route(
          "/l",
          {
            load,
            staleTime: 0,
          },
          (route) => [route("/x"), route("/y")],
        ),
      ]);
      go("/l/x");
      vi.advanceTimersByTime(10_000);
      go("/l/y");
      expect(load).toHaveBeenCalledTimes(1);
    });

    it("ages a promise from when it settled", async () => {
      let resolve = (_: unknown): void => undefined;
      const load = vi.fn(() => new Promise((done) => (resolve = done)));
      const { go, cache } = setup([
        route(
          "/l",
          {
            load,
            staleTime: 1000,
          },
          (route) => [route("/x"), route("/y")],
        ),
      ]);
      go("/l/x");
      vi.advanceTimersByTime(5000);
      resolve(1);
      await Promise.resolve();
      await Promise.resolve();
      const [layout] = go("/l/y");
      expect(load).toHaveBeenCalledTimes(1);
      expect(layout === undefined ? null : cache.slotOf(layout)?.status()).toBe("fulfilled");
      vi.advanceTimersByTime(1000);
      go("/l/x");
      expect(load).toHaveBeenCalledTimes(2);
    });

    it.each([
      [29_999, 1],
      [30_000, 2],
    ])("after a preload never shown is %i ms old, a navigation has called load %i times", (age, calls) => {
      const load = vi.fn(() => ({}));
      const { go, preload } = setup([route("/", {}), route("/a", { load })]);
      go("/");
      preload("/a");
      vi.advanceTimersByTime(age);
      go("/a");
      expect(load).toHaveBeenCalledTimes(calls);
    });

    it("keeps a shorter `staleTime` for a preload", () => {
      const load = vi.fn(() => ({}));
      const { go, preload } = setup([route("/", {}), route("/a", { load, staleTime: 1000 })]);
      go("/");
      preload("/a");
      vi.advanceTimersByTime(1000);
      go("/a");
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("keeps reusing a shown preload by `staleTime`, not the preload window", () => {
      const load = vi.fn(() => ({}));
      const { go, preload } = setup([route("/", {}), route("/a", { load }), route("/b")]);
      go("/", { to: "k0" });
      preload("/a");
      go("/a", { to: "a" });
      go("/b", { to: "b" });
      vi.advanceTimersByTime(30 * 60_000);
      go("/a", { to: "a", kept: "a" });
      expect(load).toHaveBeenCalledTimes(1);
    });

    it("reuses kept results however old by default", () => {
      const load = vi.fn(() => ({}));
      const { go } = setup([route("/a", { load }), route("/b")]);
      go("/a", { to: "a" });
      go("/b", { to: "b" });
      vi.advanceTimersByTime(365 * 24 * 3_600_000);
      go("/a", { to: "a", kept: "a" });
      expect(load).toHaveBeenCalledTimes(1);
    });
  });

  describe("modes", () => {
    const layout = () => {
      const outer = vi.fn(() => ({ outer: true }));
      const inner = vi.fn(({ params }: LoadContext) => ({ id: params.id }));
      const routes = [route("/l", { load: outer }, (route) => [route("/:id", { load: inner })]), route("/b")];
      return { outer, inner, ...setup(routes) };
    };

    it("`navigate` keeps the slots whose inputs are unchanged", () => {
      const { go, outer, inner, ofType } = layout();
      const first = go("/l/1");
      const second = go("/l/2");
      expect(outer).toHaveBeenCalledTimes(1);
      expect(inner).toHaveBeenCalledTimes(2);
      expect(dataOf(second, 0)).toBe(dataOf(first, 0));
      expect(ofType("load-start").at(-1)).toMatchObject({
        pattern: "/l/:id",
        reason: "params",
        keys: ["id"],
      });
      expect(ofType("load-reuse").at(-1)).toMatchObject({
        pattern: "/l",
        from: "screen",
      });
    });

    it("`refresh` loads every slot again", () => {
      const { go, outer, inner, ofType } = layout();
      go("/l/1");
      go("/l/1", { mode: "refresh" });
      expect(outer).toHaveBeenCalledTimes(2);
      expect(inner).toHaveBeenCalledTimes(2);
      expect(
        ofType("load-start")
          .slice(-2)
          .map((event) => event.reason),
      ).toEqual(["refresh", "refresh"]);
    });

    it("`invalidate` loads again only the marked slots and those depending on them", () => {
      const a = vi.fn(() => ({}));
      const b = vi.fn(({ parent }: LoadContext) => ({ parent }));
      const c = vi.fn(() => ({}));
      const routes = [
        route("/a", { load: a }, (route) => [
          route("/b", { load: b }, (route) => [route("/c", { load: c, staleTime: 0 })]),
        ]),
      ];
      const { go, invalidate, ofType } = setup(routes);
      const first = go("/a/b/c");
      invalidate((match) => match.pattern === "/a");
      const second = go("/a/b/c", { mode: "invalidate" });
      expect([a, b, c].map((load) => load.mock.calls.length)).toEqual([2, 2, 1]);
      expect(dataOf(second)).toBe(dataOf(first));
      expect(
        ofType("load-start")
          .slice(-2)
          .map((event) => [event.pattern, event.reason]),
      ).toEqual([
        ["/a", "invalidate"],
        ["/a/b", "parent"],
      ]);
    });

    it("`invalidate` with no filter marks every slot", () => {
      const { go, invalidate, outer, inner } = layout();
      go("/l/1");
      invalidate();
      go("/l/1", { mode: "invalidate" });
      expect([outer, inner].map((load) => load.mock.calls.length)).toEqual([2, 2]);
    });

    it("keeps marks of an invalidate whose reload has not run, even through a navigation", () => {
      const { go, invalidate, outer } = layout();
      go("/l/1");
      invalidate();
      go("/l/2");
      expect(outer).toHaveBeenCalledTimes(2);
    });

    it("`action` drops the stash and preloads, and loads every slot again", () => {
      const { go, preload, cache, outer, inner, ofType } = layout();
      go("/l/1", { to: "a" });
      go("/b", { to: "b" });
      preload("/l/3");
      go("/b", { to: "b", mode: "action" });
      expect(ofType("cache-evict").map((event) => event.reason)).toEqual(["action", "action", "action", "action"]);
      expect(cache.slots().filter((entry) => entry.where !== "screen")).toEqual([]);
      go("/l/1", { to: "a", kept: "a" });
      expect([outer, inner].map((load) => load.mock.calls.length)).toEqual([3, 3]);
    });
  });

  describe("kept results", () => {
    it("neither aborts nor stashes the slots held behind a modal", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return {};
          },
        }),
        route("/m"),
        route("/n"),
      ];
      const { go, cache, ofType } = setup(routes);
      const page = go("/a", { to: "a" });
      go("/m", { to: "m", background: page });
      go("/n", { to: "n", background: page });
      expect(signals[0]?.aborted).toBe(false);
      expect(ofType("cache-stash")).toEqual([]);
      expect(cache.slots().map((entry) => entry.where)).toEqual(["background"]);
      const back = go("/a", { to: "a", kept: "a" });
      expect(dataOf(back)).toBe(dataOf(page));
      expect(ofType("load-reuse").at(-1)).toMatchObject({ from: "background" });
    });

    it("lists each slot with where it is kept, its status, and its age", async () => {
      vi.useFakeTimers();
      try {
        let reject = (_: unknown): void => undefined;
        const routes = [
          route("/a", { load: () => 1 }),
          route("/b", { load: () => Promise.resolve(2) }),
          route("/c", {
            load: () => new Promise((_, fail) => (reject = fail)),
          }),
          route("/d", { load: never }),
        ];
        const { go, preload, cache } = setup(routes);
        go("/a", { to: "a" });
        go("/b", { to: "b" });
        await vi.advanceTimersByTimeAsync(10);
        go("/c", { to: "c" });
        reject(new Error("failed"));
        await vi.advanceTimersByTimeAsync(10);
        preload("/d");
        vi.advanceTimersByTime(5);
        const listed = cache.slots().map(({ slot, where, key }) => ({
          page: slot.page,
          where,
          key,
          status: slot.status(),
          isPromise: slot.isPromise(),
          settled: slot.settledAt() !== null,
        }));
        expect(listed).toEqual([
          {
            page: "/c",
            where: "screen",
            key: "c",
            status: "rejected",
            isPromise: true,
            settled: true,
          },
          {
            page: "/a",
            where: "history",
            key: "a",
            status: "value",
            isPromise: false,
            settled: true,
          },
          {
            page: "/b",
            where: "history",
            key: "b",
            status: "fulfilled",
            isPromise: true,
            settled: true,
          },
          {
            page: "/d",
            where: "preload",
            key: null,
            status: "pending",
            isPromise: true,
            settled: false,
          },
        ]);
        await expect(cache.slots()[0]?.slot.settled()).resolves.toMatchObject({
          ok: false,
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("never stashes a rejected result", async () => {
      const load = vi.fn(() => Promise.reject(new Error("failed")));
      const { go } = setup([route("/a", { load }), route("/b")]);
      const first = go("/a", { to: "a" });
      await (dataOf(first) as Promise<unknown>).catch(() => undefined);
      go("/b", { to: "b" });
      go("/a", { to: "a", kept: "a" });
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("keeps the results of 10 pages, evicting the oldest", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/:n", {
          load: ({ signal }) => {
            signals.push(signal);
            return {};
          },
        }),
      ];
      const { go, ofType } = setup(routes);
      for (let n = 0; n <= 11; n += 1) {
        go(`/${n}`, { to: `k${n}` });
      }
      expect(ofType("cache-evict")).toMatchObject([{ key: "k0", reason: "limit", pattern: "/:n" }]);
      expect(signals.map((signal) => signal.aborted)).toEqual([true, ...Array<boolean>(11).fill(false)]);
    });

    it("aborts a result when its page is left before it settled", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return never();
          },
        }),
        route("/b"),
      ];
      const { go, ofType } = setup(routes);
      go("/a", { to: "a" });
      go("/b", { to: "b" });
      expect(signals[0]?.aborted).toBe(true);
      expect(ofType("load-abort")).toMatchObject([{ pattern: "/a", reason: "left" }]);
    });

    it("aborts a result that a load of the same level replaces", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return never();
          },
        }),
      ];
      const { go, ofType } = setup(routes);
      go("/a");
      go("/a", { mode: "refresh" });
      expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
      expect(ofType("load-abort")).toMatchObject([{ reason: "superseded" }]);
    });

    it("drops and aborts the results kept with an entry that left the history", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return {};
          },
        }),
        route("/b"),
      ];
      const { go, live, ofType } = setup(routes);
      go("/a", { to: "a" });
      live.delete("a");
      go("/b", { to: "b" });
      expect(signals[0]?.aborted).toBe(true);
      expect(ofType("cache-evict")).toMatchObject([{ key: "a", reason: "entry-gone" }]);
      expect(ofType("load-abort")).toMatchObject([{ reason: "evicted" }]);
    });

    it("stashes a page's finished results with its entry, and reports it", () => {
      const { go, ofType } = setup([
        route("/a", { load: () => 1 }, (route) => [route("/x", { load: () => 2 })]),
        route("/b"),
      ]);
      go("/a/x", { to: "a" });
      go("/b", { to: "b" });
      expect(ofType("cache-stash")).toMatchObject([{ key: "a", patterns: ["/a", "/a/x"] }]);
    });

    it("drops the preloads a navigation did not take, aborting them", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return never();
          },
        }),
        route("/b"),
      ];
      const { go, preload, cache, ofType } = setup(routes);
      go("/b", { to: "b" });
      preload("/a");
      expect(ofType("cache-preload")).toMatchObject([{ pattern: "/a", page: "/a" }]);
      go("/b?x", { to: "c" });
      expect(signals[0]?.aborted).toBe(true);
      expect(cache.slots().filter((entry) => entry.where === "preload")).toEqual([]);
    });

    it("never takes a preload by URL alone: what the load read must hold too", () => {
      const load = vi.fn(({ location }: LoadContext) => location.state);
      const { go, preload } = setup([route("/a", { load }), route("/b")]);
      go("/b");
      preload("/a");
      go("/a", { state: { from: "link" } });
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("aborts everything on clear", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return never();
          },
        }),
      ];
      const { go, cache, ofType } = setup(routes);
      go("/a");
      cache.clear();
      expect(signals[0]?.aborted).toBe(true);
      expect(cache.slots()).toEqual([]);
      expect(ofType("load-abort")).toMatchObject([{ reason: "stopped" }]);
    });
  });

  describe("invalidate", () => {
    it("drops the matching kept results, by pattern or predicate, and calls the predicate once per slot", () => {
      const routes = [route("/a", { load: () => 1 }), route("/b", { load: () => 2 }), route("/c")];
      const { go, cache, invalidate, ofType } = setup(routes);
      const a = go("/a", { to: "a" });
      go("/b", { to: "b" });
      go("/c", { to: "c" });
      const filter = vi.fn((match: RouteMatch) => match.pattern === "/a");
      invalidate(filter);
      expect(filter).toHaveBeenCalledTimes(2);
      expect(filter.mock.calls.map(([match]) => match.data)).toEqual([dataOf(a), 2]);
      expect(ofType("cache-evict")).toMatchObject([{ key: "a", pattern: "/a", reason: "invalidate" }]);
      expect(cache.slots().map((entry) => entry.slot.page)).toEqual(["/b"]);
    });

    it("drops a preload made before the navigation that would take it", () => {
      const load = vi.fn(() => ({}));
      const { go, preload, invalidate } = setup([route("/a", { load }), route("/b")]);
      go("/b");
      preload("/a");
      invalidate();
      go("/a");
      expect(load).toHaveBeenCalledTimes(2);
    });

    it("marks a layout kept behind a modal without aborting it, and loads it again", () => {
      const signals: AbortSignal[] = [];
      const routes = [
        route("/a", {
          load: ({ signal }) => {
            signals.push(signal);
            return {};
          },
        }),
        route("/m"),
      ];
      const { go, invalidate, cache } = setup(routes);
      const page = go("/a", { to: "a" });
      go("/m", { to: "m", background: page });
      invalidate();
      expect(signals[0]?.aborted).toBe(false);
      expect(cache.slots().map((entry) => entry.where)).toEqual(["background"]);
      go("/a", { to: "a", kept: "a" });
      expect(signals).toHaveLength(2);
    });
  });

  describe("hydration", () => {
    const routes = () => {
      const outer = vi.fn(() => Promise.resolve("outer"));
      const inner = vi.fn(async ({ parent }: LoadContext) => `${await (parent as Promise<string>)}+inner`);
      const own = vi.fn(() => Promise.resolve("own"));
      return {
        outer,
        inner,
        own,
        ...setup([route("/l", { load: outer }, (route) => [route("/i", { load: inner }), route("/o", { load: own })])]),
      };
    };
    const reads = (readsParent: boolean) => ({
      reads: {
        params: new Set<string>(),
        search: new Set<string>(),
        location: false,
      },
      readsParent,
    });

    it("binds the plain results a server's loads returned, without running them", () => {
      const { request, cache, outer, inner, ofType } = routes();
      const first = request("/l/i");
      const slots = cache.seed(first, [
        {
          level: 0,
          outcome: { ok: true, value: "outer" },
          reads: reads(false),
        },
        {
          level: 1,
          outcome: { ok: false, error: new Error("inner failed") },
          reads: reads(true),
        },
      ]);
      cache.start(first.matches);
      expect(outer).not.toHaveBeenCalled();
      expect(inner).not.toHaveBeenCalled();
      expect(slots.map((slot) => [slot?.status(), slot?.isPromise()])).toEqual([
        ["value", false],
        ["rejected", false],
      ]);
      expect(first.matches[0]?.data).toBe("outer");
      expect(() => first.matches[1]?.data).toThrow("inner failed");
      expect(ofType("load-reuse").map((event) => event.from)).toEqual(["hydration", "hydration"]);
    });

    it("seeds a streaming result in webviews without Promise.withResolvers", async () => {
      const { request, cache } = routes();
      const first = request("/l/i");
      const unavailable = vi.spyOn(Promise, "withResolvers").mockImplementation(() => {
        throw new TypeError("Promise.withResolvers is unavailable");
      });
      try {
        const [outer] = cache.seed(first, [{ level: 0, outcome: null, reads: null }]);
        cache.settle(outer as SlotView, { ok: true, value: "late" }, reads(false));
      } finally {
        unavailable.mockRestore();
      }
      await expect(first.matches[0]?.data).resolves.toBe("late");
    });

    it("settles a pending seeded slot when its late record arrives, and ignores a superseded one", async () => {
      const { request, cache, go } = routes();
      const first = request("/l/i");
      const [outerSlot, innerSlot] = cache.seed(first, [
        { level: 0, outcome: null, reads: null },
        { level: 1, outcome: null, reads: null },
      ]) as [SlotView, SlotView];
      const data = first.matches[0]?.data as Promise<unknown> & {
        status?: string;
      };
      expect(data.status).toBe("pending");
      expect(outerSlot.settledAt()).toBeNull();
      cache.settle(outerSlot, { ok: true, value: "late" }, reads(false));
      await expect(data).resolves.toBe("late");
      expect(data).toMatchObject({ status: "fulfilled", value: "late" });
      expect(outerSlot.settledAt()).not.toBeNull();
      go("/l/o", { to: "x" });
      cache.settle(innerSlot, { ok: true, value: "ignored" }, reads(true));
      expect(innerSlot.status()).toBe("pending");
    });

    it("does not seed a child that read a parent its seed lacks, so it never pairs with a new parent", () => {
      const { request, cache, outer, inner, own } = routes();
      const first = request("/l/i");
      const slots = cache.seed(first, [{ level: 1, outcome: { ok: true, value: "x" }, reads: reads(true) }]);
      cache.start(first.matches);
      expect(outer).toHaveBeenCalledTimes(1);
      expect(inner).toHaveBeenCalledTimes(1);
      expect(slots[1]?.isPromise()).toBe(true);
      expect(slots[1]?.status()).toBe("pending");
      const other = request("/l/o");
      cache.seed(other, [{ level: 2, outcome: { ok: true, value: "own" }, reads: reads(false) }]);
      cache.start(other.matches);
      expect(own).not.toHaveBeenCalled();
    });

    it("runs a load again in the browser on a late skip, and the loads that read its result", async () => {
      const { request, cache, outer, inner } = routes();
      const first = request("/l/i");
      const [outerSlot] = cache.seed(first, [
        { level: 0, outcome: null, reads: null },
        { level: 1, outcome: null, reads: null },
      ]) as [SlotView, SlotView];
      const outerData = first.matches[0]?.data;
      const innerData = first.matches[1]?.data;
      cache.settle(outerSlot, null, reads(false));
      expect(outer).toHaveBeenCalledTimes(1);
      expect(inner).toHaveBeenCalledTimes(1);
      expect(first.matches[0]?.data).toBe(outerData);
      expect(first.matches[1]?.data).toBe(innerData);
      await expect(outerData).resolves.toBe("outer");
      await expect(innerData).resolves.toBe("outer+inner");
    });

    it("starts the age of a seeded result when it is adopted or arrives", () => {
      vi.useFakeTimers();
      try {
        const { request, cache } = routes();
        vi.advanceTimersByTime(1000);
        const first = request("/l/i");
        const [settled, pending] = cache.seed(first, [
          {
            level: 0,
            outcome: { ok: true, value: "outer" },
            reads: reads(false),
          },
          { level: 1, outcome: null, reads: null },
        ]) as [SlotView, SlotView];
        expect(settled.settledAt()).toBe(performance.now());
        vi.advanceTimersByTime(500);
        cache.settle(pending, { ok: true, value: "inner" }, reads(true));
        expect(pending.settledAt()).toBe(performance.now());
        expect(pending.reads().readsParent).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("inspection", () => {
    it("reports a load's start, its reuse, and its settlement with the navigation that started it", async () => {
      const { go, ofType } = setup([
        route("/a", { load: () => Promise.resolve(1) }, (route) => [route("/x"), route("/y")]),
      ]);
      const first = go("/a/x");
      go("/a/y");
      await dataOf(first, 0);
      await Promise.resolve();
      const [start] = ofType("load-start");
      expect(start).toMatchObject({
        pattern: "/a",
        page: "/a/x",
        reason: "first",
        level: 0,
      });
      expect(ofType("load-reuse")).toMatchObject([{ pattern: "/a", page: "/a/x", from: "screen", slot: start?.slot }]);
      expect(ofType("load-settle")).toMatchObject([{ ok: true, slot: start?.slot, navigation: start?.navigation }]);
    });

    it("builds no event without a listener", () => {
      const table = compileRoutes([route("/a", { load: () => 1 })]);
      const inspector = createInspector();
      const emit = vi.spyOn(inspector, "emit");
      const cache = createLoadCache(table, contextOf, inspector);
      const location = locationOf("/a");
      const found = table.match("/a");
      if (found === null) {
        throw new Error("No match.");
      }
      const match = {
        route: found.levels[0]?.route,
        pattern: "/a",
        params: found.params,
      } as RouteMatch;
      cache.bind({ location, found, matches: [match], mode: "navigate", navigation: 1 }, null);
      cache.start([match]);
      expect(emit).not.toHaveBeenCalled();
    });
  });

  describe("groups", () => {
    it("loads a group's result and passes it as `parent`, keyed by its parent's params", () => {
      const load = vi.fn(({ params }: LoadContext) => `group of ${String(params.org)}`);
      const routes = [
        route("/orgs/:org", {}, (_route, group) => [
          group("settings", { load }, (route) => [route("/a", { load: ({ parent }) => parent })]),
        ]),
      ];
      const { go } = setup(routes);
      const first = go("/orgs/1/a");
      expect(dataOf(first)).toBe("group of 1");
      go("/orgs/1/a?q");
      expect(load).toHaveBeenCalledTimes(1);
      expect(dataOf(go("/orgs/2/a"))).toBe("group of 2");
    });
  });
});

describe("track", () => {
  const contextFor = (search: object, parent?: () => unknown): HookContext & { parent?: unknown } => {
    const context = {
      location: locationOf("/a?x=1"),
      params: Object.assign(Object.create(null) as Record<string, unknown>, {
        id: "1",
        tab: "a",
      }),
      search,
      signal: new AbortController().signal,
      context: undefined,
    };
    return parent === undefined
      ? context
      : Object.defineProperty(context, "parent", {
          enumerable: true,
          get: parent,
        });
  };

  it("records the params and search keys whose values were read, and that each was taken at all", () => {
    const tracked = track(contextFor({ q: "x", page: 1 }));
    void tracked.context.params.id;
    void ("page" in tracked.context.search);
    void Object.getOwnPropertyDescriptor(tracked.context.search, "q");
    expect(encodeReads(tracked.reads())).toEqual({
      params: ["id"],
      search: [],
      location: false,
      paramKeys: true,
      searchKeys: true,
    });
    expect(tracked.readsParent()).toBe(false);
  });

  it("records nothing of an input the hook never took", () => {
    const tracked = track(contextFor({ q: "x" }));
    void tracked.context.location;
    expect(encodeReads(tracked.reads())).toEqual({ params: [], search: [], location: true });
  });

  it("records spreading as reading every value, and listing keys as reading the key set alone", () => {
    const tracked = track(contextFor({ q: "x", page: 1 }));
    void { ...tracked.context.search };
    void Object.keys(tracked.context.params);
    expect(encodeReads(tracked.reads())).toEqual({
      params: [],
      search: ["q", "page"],
      location: false,
      paramKeys: true,
      searchKeys: true,
    });
  });

  it("gives search and params that structured clone copies as plain values, which reads every key", () => {
    const tracked = track(contextFor({ q: "x", page: 1 }));
    expect(structuredClone(tracked.context.search)).toEqual({ q: "x", page: 1 });
    expect(structuredClone(tracked.context.params)).toEqual({ id: "1", tab: "a" });
    expect(encodeReads(tracked.reads())).toMatchObject({ params: ["id", "tab"], search: ["q", "page"] });
  });

  it("records a search that throws as reading all of it, and gives the throw through", () => {
    const failure = new TypeError("bad query");
    const context = Object.defineProperty(contextFor({}), "search", {
      enumerable: true,
      get: () => {
        throw failure;
      },
    });
    const tracked = track(context);
    expect(() => tracked.context.search).toThrow(failure);
    expect(tracked.reads().search).toBe("all");
  });

  it("records `location` and `parent`, giving `parent` through, a throw included", () => {
    const failure = new Error("parent failed");
    const tracked = track(
      contextFor({}, () => {
        throw failure;
      }) as LoadContext,
    );
    void tracked.context.location;
    expect(() => tracked.context.parent).toThrow(failure);
    expect(tracked.reads().location).toBe(true);
    expect(tracked.readsParent()).toBe(true);
  });

  it("round-trips a read set through its plain data", () => {
    const reads = {
      params: new Set(["id"]),
      search: "all" as const,
      location: true,
    };
    expect(decodeReads(encodeReads(reads))).toEqual(reads);
    const taken = { ...reads, paramKeys: true, searchKeys: true };
    expect(decodeReads(encodeReads(taken))).toEqual(taken);
  });
});

describe("changeOf", () => {
  const inputs = (href: string, params: Record<string, unknown>, search: object, state?: unknown) => ({
    params,
    search: () => search,
    location: locationOf(href, "k", state),
  });
  const none = {
    params: new Set<string>(),
    search: new Set<string>(),
    location: false,
  };

  it("reports the first read input that changed, with its keys", () => {
    const reads = { ...none, params: new Set(["id"]), search: new Set(["q"]) };
    expect(changeOf(reads, inputs("/", { id: 1 }, { q: 1 }), inputs("/", { id: 1, x: 2 }, { q: 1, y: 2 }))).toBeNull();
    expect(changeOf(reads, inputs("/", { id: 1 }, {}), inputs("/", { id: 2 }, {}))).toEqual({
      reason: "params",
      keys: ["id"],
    });
    expect(changeOf(reads, inputs("/", {}, { q: 1 }), inputs("/", {}, { q: 2 }))).toEqual({
      reason: "search",
      keys: ["q"],
    });
  });

  it("tells a key that is missing from one that is there as `undefined`", () => {
    const reads = { ...none, search: new Set(["q"]) };
    expect(changeOf(reads, inputs("/", {}, {}), inputs("/", {}, { q: undefined }))).toEqual({
      reason: "search",
      keys: ["q"],
    });
  });

  it("compares the keys present of an input the hook took, since `in` and `Object.keys` leave no other trace", () => {
    const reads = { ...none, search: new Set<string>(), searchKeys: true };
    expect(changeOf(reads, inputs("/", {}, { a: 1 }), inputs("/", {}, { a: 2 }))).toBeNull();
    expect(changeOf(reads, inputs("/", {}, { a: 1 }), inputs("/", {}, { a: 1, b: undefined }))).toEqual({
      reason: "search",
      keys: ["b"],
    });
    expect(changeOf(reads, inputs("/", {}, { a: 1 }), inputs("/", {}, {}))).toEqual({ reason: "search", keys: ["a"] });
    expect(changeOf(none, inputs("/", {}, { a: 1 }), inputs("/", {}, {}))).toBeNull();
  });

  it("compares every key of an enumerated input", () => {
    const reads = { ...none, search: "all" as const };
    expect(changeOf(reads, inputs("/", {}, { a: 1 }), inputs("/", {}, { a: 1, b: 2 }))).toEqual({
      reason: "search",
      keys: ["b"],
    });
  });

  it("compares the query, the pathname, and the entry's state for a hook that read `location`", () => {
    const reads = { ...none, location: true };
    expect(changeOf(reads, inputs("/a?x=1#h", {}, {}), inputs("/a?x=1#i", {}, {}))).toBeNull();
    expect(changeOf(reads, inputs("/a?x=1", {}, {}), inputs("/a?x=2", {}, {}))).toEqual({
      reason: "query",
      keys: ["x"],
    });
    expect(changeOf(reads, inputs("/a", {}, {}), inputs("/b", {}, {}))).toMatchObject({ reason: "location" });
    expect(changeOf(reads, inputs("/a", {}, {}, { n: 1 }), inputs("/a", {}, {}, { n: 2 }))).toMatchObject({
      reason: "location",
    });
  });

  it("counts search values that cannot be read as changed", () => {
    const reads = { ...none, search: new Set(["q"]) };
    const unreadable = {
      params: {},
      search: () => {
        throw new Error("bad");
      },
      location: locationOf("/"),
    };
    expect(changeOf(reads, inputs("/", {}, { q: 1 }), unreadable)).toEqual({
      reason: "search",
      keys: [],
    });
  });
});

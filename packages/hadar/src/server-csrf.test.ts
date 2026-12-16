// @vitest-environment node
import { describe, expect, it, vi, type Mock } from "vitest";

import { createRouter, notFound, route, type AnyRouter, type InspectEvent } from "./index";
import { hydrationScript } from "./server";

const ORIGIN = "https://app.test";
const SITES = [undefined, "same-origin", "same-site", "cross-site", "none"] as const;
const ORIGINS = [undefined, ORIGIN, "https://evil.test", "null"] as const;
const METHODS = ["GET", "HEAD", "POST", "PUT"] as const;

// Go's CrossOriginProtection and SvelteKit's checkOrigin: Sec-Fetch-Site decides when present, else Origin.
const expectedCrossSite = (site: string | undefined, origin: string | undefined): boolean =>
  site === undefined ? origin !== undefined && origin !== ORIGIN : site !== "same-origin" && site !== "none";

const requestFor = (method: string, headers: Record<string, string>, path = "/sign-in"): Request => {
  const submission = method !== "GET" && method !== "HEAD";
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    ...(submission ? { body: new URLSearchParams({ email: "a@example.test" }) } : {}),
  });
};

const headersOf = (site: string | undefined, origin: string | undefined): Record<string, string> => ({
  ...(site === undefined ? {} : { "Sec-Fetch-Site": site }),
  ...(origin === undefined ? {} : { Origin: origin }),
});

const cases = METHODS.flatMap((method) =>
  SITES.flatMap((site) =>
    ORIGINS.flatMap((origin) => [false, true].map((acceptCrossSite) => ({ method, site, origin, acceptCrossSite }))),
  ),
);

describe("a cross-site submission to router.load", () => {
  it.each(cases)(
    "$method with Sec-Fetch-Site $site and Origin $origin, acceptCrossSite $acceptCrossSite",
    async ({ method, site, origin, acceptCrossSite }) => {
      const guard = vi.fn();
      const action = vi.fn(() => "done");
      const load = vi.fn(() => "page");
      const router = createRouter({ routes: [route("/sign-in", { guard, action, load, acceptCrossSite })] });
      const request = requestFor(method, headersOf(site, origin));
      const result = await router.load(request.url, { request });
      const rejected = method !== "GET" && method !== "HEAD" && !acceptCrossSite && expectedCrossSite(site, origin);
      expect(result.status).toBe(rejected ? 403 : 200);
      expect(guard).toHaveBeenCalledTimes(rejected ? 0 : 1);
      expect(action).toHaveBeenCalledTimes(rejected || method === "GET" || method === "HEAD" ? 0 : 1);
      expect(load).toHaveBeenCalledTimes(rejected ? 0 : 1);
    },
  );

  it("answers 403 before any guard, action, or load, with nothing to render", async () => {
    const parentGuard = vi.fn();
    const guard = vi.fn();
    const action = vi.fn();
    const load = vi.fn();
    const router = createRouter({
      routes: [route("/", { guard: parentGuard, load }, (route) => [route("/sign-in", { guard, action, load })])],
    });
    const request = requestFor("POST", { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.test" });
    const result = await router.load(request.url, { request });
    expect(result).toMatchObject({ status: 403, redirect: null, state: { location: null, matches: [] } });
    await expect(result.settled).resolves.toBe(403);
    expect([parentGuard, guard, action, load].map((hook) => hook.mock.calls.length)).toEqual([0, 0, 0, 0]);
    expect(request.bodyUsed).toBe(false);
    expect(() => hydrationScript(router)).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
  });

  it.each([
    { name: "the deepest action's route accepts it", parent: false, child: true, status: 200 },
    { name: "only a parent whose action is not the one that runs accepts it", parent: true, child: false, status: 403 },
  ])("reads acceptCrossSite from the route whose action runs: $name", async ({ parent, child, status }) => {
    const router = createRouter({
      routes: [
        route("/auth", { action: () => "parent", acceptCrossSite: parent }, (route) => [
          route("/callback", { action: () => "child", acceptCrossSite: child }),
        ]),
      ],
    });
    const request = requestFor("POST", { "Sec-Fetch-Site": "cross-site" }, "/auth/callback");
    expect((await router.load(request.url, { request })).status).toBe(status);
  });

  it("rejects a cross-site submission to a page with no action, or to no page", async () => {
    const router = createRouter({ routes: [route("/about")] });
    for (const path of ["/about", "/missing"]) {
      const request = requestFor("POST", { Origin: "https://evil.test" }, path);
      // oxlint-disable-next-line no-await-in-loop -- one router serves one load at a time
      expect((await router.load(request.url, { request })).status).toBe(403);
    }
  });
});

interface FallThroughTree {
  readonly router: AnyRouter;
  // The guard that declines the URL with `notFound()`, on the route that accepts posts from other sites.
  readonly decline: Mock;
  // The guards and loads of the routes the URL falls through to.
  readonly entered: readonly Mock[];
  // The action that handles a submission there, if any.
  readonly actions: readonly Mock[];
}

const declineUnknown = (name: string): void => {
  if (name !== "acme") {
    throw notFound();
  }
};

// Each tree has a route that accepts posts from other sites and whose guard declines `/…/victim/…` or
// `/auth/other/…` with `notFound()`, so the router falls through to other routes. `accepts` sets `acceptCrossSite`
// on the route whose action handles the submission there.
const fallThroughs = [
  {
    name: "a sibling route with its own action",
    path: "/teams/victim/sso",
    status: 200,
    build: (accepts: boolean): FallThroughTree => {
      const decline = vi.fn(declineUnknown);
      const section = { guard: vi.fn(), load: vi.fn(() => "section"), action: vi.fn(() => "section") };
      const routes = [
        route("/teams/:team/sso", {
          acceptCrossSite: true,
          guard: ({ params }) => decline(params.team),
          action: () => "sso",
        }),
        route("/teams/:team/:section", { ...section, acceptCrossSite: accepts }),
      ];
      return {
        router: createRouter({ routes }),
        decline,
        entered: [section.guard, section.load],
        actions: [section.action],
      };
    },
  },
  {
    name: "a layout's action, the layout outside the declined branch",
    path: "/teams/victim/sso",
    status: 200,
    build: (accepts: boolean): FallThroughTree => {
      const decline = vi.fn(declineUnknown);
      const team = { guard: vi.fn(), load: vi.fn(() => "team"), action: vi.fn(() => "team") };
      const section = { guard: vi.fn(), load: vi.fn(() => "section") };
      const routes = [
        route("/teams/:team/sso", {
          acceptCrossSite: true,
          guard: ({ params }) => decline(params.team),
          action: () => "sso",
        }),
        route("/teams/:team", { ...team, acceptCrossSite: accepts }, (route) => [route("/:section", section)]),
      ];
      return {
        router: createRouter({ routes }),
        decline,
        entered: [team.guard, team.load, section.guard, section.load],
        actions: [team.action],
      };
    },
  },
  {
    name: "a layout's action, the layout above the declining route",
    path: "/auth/other/callback",
    status: 404,
    build: (accepts: boolean): FallThroughTree => {
      const decline = vi.fn(declineUnknown);
      const app = { load: vi.fn(() => "app"), action: vi.fn(() => "app") };
      const missing = { guard: vi.fn(), load: vi.fn(() => "missing") };
      const routes = [
        route("/", { ...app, acceptCrossSite: accepts }, (route) => [
          route("/auth/:provider/callback", {
            acceptCrossSite: true,
            guard: ({ params }) => decline(params.provider),
            action: () => "callback",
          }),
          route("/*", { ...missing, notFound: true }),
        ]),
      ];
      return {
        router: createRouter({ routes }),
        decline,
        entered: [app.load, missing.guard, missing.load],
        actions: [app.action],
      };
    },
  },
  {
    name: "a route with no action",
    path: "/teams/victim/sso",
    status: 404,
    build: (): FallThroughTree => {
      const decline = vi.fn(declineUnknown);
      const missing = { guard: vi.fn(), load: vi.fn(() => "missing") };
      const routes = [
        route("/teams/:team/sso", {
          acceptCrossSite: true,
          guard: ({ params }) => decline(params.team),
          action: () => "sso",
        }),
        route("/*", { ...missing, notFound: true }),
      ];
      return { router: createRouter({ routes }), decline, entered: [missing.guard, missing.load], actions: [] };
    },
  },
  {
    name: "no route",
    path: "/teams/victim/sso",
    status: 404,
    build: (): FallThroughTree => {
      const decline = vi.fn(declineUnknown);
      const routes = [
        route("/teams/:team/sso", {
          acceptCrossSite: true,
          guard: ({ params }) => decline(params.team),
          action: () => "sso",
        }),
      ];
      return { router: createRouter({ routes }), decline, entered: [], actions: [] };
    },
  },
];

const ACTIONLESS: ReadonlySet<string> = new Set(["a route with no action", "no route"]);

const CROSS_SITE = { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.test" };

const callsOf = (hooks: readonly Mock[]): number[] => hooks.map((hook) => hook.mock.calls.length);

describe("a submission whose guard falls through with notFound()", () => {
  it.each(fallThroughs)(
    "answers a cross-site one 403 when it falls through to $name, which does not accept it",
    async ({ path, build }) => {
      const { router, decline, entered, actions } = build(false);
      const events: InspectEvent[] = [];
      router.inspect((event) => events.push(event));
      const request = requestFor("POST", CROSS_SITE, path);
      const result = await router.load(request.url, { request });
      expect(result).toMatchObject({ status: 403, redirect: null, state: { location: null, matches: [] } });
      await expect(result.settled).resolves.toBe(403);
      expect(decline).toHaveBeenCalledOnce();
      expect(callsOf([...entered, ...actions])).toEqual([...entered, ...actions].map(() => 0));
      expect(request.bodyUsed).toBe(false);
      expect(events.at(-1)).toMatchObject({ type: "navigation-cancel", url: request.url, reason: "blocked" });
      expect(() => hydrationScript(router)).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
    },
  );

  it.each(fallThroughs.filter(({ name }) => !ACTIONLESS.has(name)))(
    "runs a cross-site one where it falls through to $name, which accepts it too",
    async ({ path, status, build }) => {
      const { router, entered, actions } = build(true);
      const request = requestFor("POST", CROSS_SITE, path);
      expect((await router.load(request.url, { request })).status).toBe(status);
      expect(callsOf([...entered, ...actions])).toEqual([...entered, ...actions].map(() => 1));
    },
  );

  it.each(
    fallThroughs.flatMap((tree) => [
      {
        ...tree,
        kind: "a same-site POST",
        method: "POST",
        headers: { "Sec-Fetch-Site": "same-origin", Origin: ORIGIN },
      },
      { ...tree, kind: "a cross-site GET", method: "GET", headers: CROSS_SITE },
    ]),
  )("lets $kind fall through to $name as before", async ({ path, status, build, method, headers }) => {
    const { router, entered, actions } = build(false);
    const request = requestFor(method, headers, path);
    expect((await router.load(request.url, { request })).status).toBe(status);
    expect(callsOf(entered)).toEqual(entered.map(() => 1));
    expect(callsOf(actions)).toEqual(actions.map(() => (method === "POST" ? 1 : 0)));
  });
});

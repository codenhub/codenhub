// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { createRouter, route } from "./index";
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

// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { HydrationEntry, LoadEntry, StateEntry } from "./hydration";
import { createRouter, notFound, redirect, route } from "./index";
import { hydrationScript, loadScripts } from "./server";
import type { AnyRoute, AnyRouter } from "./types";

const TAG = /^<script(?: nonce="[^"]*")?>(.*)<\/script>$/s;

// Runs a script's body as a browser would, against a stand-in for `self`, and returns what it pushed.
const run = (tag: string): HydrationEntry[] => {
  const body = TAG.exec(tag)?.[1];
  expect(body).toBeDefined();
  const host: { __hadar?: unknown[] } = {};
  // oxlint-disable-next-line typescript/no-implied-eval -- evaluating the emitted script is what this test checks
  new Function("self", body ?? "")(host);
  return (host.__hadar ?? []).map((item) => JSON.parse(item as string) as HydrationEntry);
};

const stateOf = (router: AnyRouter): StateEntry => {
  const [entry] = run(hydrationScript(router));
  expect(entry?.t).toBe("state");
  return entry as StateEntry;
};

const loadOf = (tag: string): LoadEntry => {
  const [entry] = run(tag);
  expect(entry?.t).toBe("load");
  return entry as LoadEntry;
};

const collect = async (scripts: AsyncIterable<string>): Promise<string[]> => {
  const tags: string[] = [];
  for await (const tag of scripts) {
    tags.push(tag);
  }
  return tags;
};

const rendered = async (routes: readonly AnyRoute[], url: string) => {
  const router = createRouter({ routes });
  await router.load(url);
  return router;
};

describe("hydrationScript", () => {
  it("carries the render's state in a script that evaluates to its entry", async () => {
    const router = await rendered(
      [
        route(
          "/users",
          {
            load: () => ({ title: "Users" }),
          },
          (route) => [route("/:id", { load: async () => 1 })],
        ),
      ],
      "/users/7",
    );
    const entry = stateOf(router);
    expect(entry).toMatchObject({ v: 1, href: "http://localhost/users/7", skip: [] });
    expect(entry.routes).toHaveLength(2);
    expect(entry.slots).toEqual([
      expect.objectContaining({
        route: entry.routes[0],
        kind: "value",
        result: { ok: true, value: '{"title":"Users"}' },
      }),
      { route: entry.routes[1], kind: "promise" },
    ]);
  });

  it("escapes text that would end the script, open a comment, or end a line", async () => {
    const text = "</script><script>alert(1)</script><!-- \u2028\u2029";
    const router = await rendered([route("/", { load: () => text })], "/");
    const tag = hydrationScript(router);
    expect(tag.indexOf("</script")).toBe(tag.length - "</script>".length);
    expect(tag).not.toContain("<!--");
    expect(tag).not.toMatch(/[\u2028\u2029]/);
    const [slot] = stateOf(router).slots;
    expect(slot).toMatchObject({ kind: "value", result: { ok: true } });
    expect(JSON.parse((slot as { result: { value: string } }).result.value)).toBe(text);
  });

  it("serializes values with the router's serializer", async () => {
    const router = createRouter({
      routes: [route("/", { load: () => new Date(0) })],
      serialize: {
        stringify: (value) => `date:${(value as Date).getTime()}`,
        parse: (text) => new Date(Number(text.slice("date:".length))),
      },
    });
    await router.load("/");
    expect(stateOf(router).slots[0]).toMatchObject({ result: { ok: true, value: "date:0" } });
  });

  it("puts the nonce on the script, escaped as an attribute", async () => {
    const router = await rendered([route("/")], "/");
    expect(hydrationScript(router, { nonce: 'r4nd"<&' })).toMatch(/^<script nonce="r4nd&#34;&#60;&#38;">/);
    expect(hydrationScript(router)).toMatch(/^<script>/);
  });

  it("throws until router.load renders, and after one that redirected", async () => {
    const router = createRouter({
      routes: [
        route("/old", {
          guard: () => {
            throw redirect("/");
          },
        }),
        route("/"),
      ],
    });
    expect(() => hydrationScript(router)).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
    expect(() => loadScripts(router)).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
    await router.load("/");
    expect(() => hydrationScript(router)).not.toThrow();
    expect((await router.load("/old")).redirect).toBe("/");
    expect(() => hydrationScript(router)).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
  });
});

describe("loadScripts", () => {
  it("tracks settlement while the renderer writes the shell before pulling the first script", async () => {
    const parent = Promise.withResolvers<string>();
    const child = Promise.withResolvers<string>();
    const router = createRouter({
      routes: [route("/a", { load: () => parent.promise }, (route) => [route("/b", { load: () => child.promise })])],
    });
    const { settled } = await router.load("/a/b");
    const scripts = loadScripts(router);
    child.resolve("child");
    parent.resolve("parent");
    await settled;
    expect((await collect(scripts)).map((tag) => loadOf(tag).result)).toEqual([
      { ok: true, value: '"child"' },
      { ok: true, value: '"parent"' },
    ]);
  });

  it("keeps settlement order while the renderer is writing an earlier script", async () => {
    const parent = Promise.withResolvers<string>();
    const child = Promise.withResolvers<string>();
    const router = createRouter({
      routes: [
        route("/a", { load: () => parent.promise }, (route) => [
          route("/b", { load: () => child.promise }, (route) => [route("/c", { load: async () => "first" })]),
        ]),
      ],
    });
    const { settled } = await router.load("/a/b/c");
    const scripts = loadScripts(router)[Symbol.asyncIterator]();
    expect(loadOf((await scripts.next()).value as string).result).toEqual({ ok: true, value: '"first"' });
    child.resolve("child");
    parent.resolve("parent");
    await settled;
    expect(loadOf((await scripts.next()).value as string).result).toEqual({ ok: true, value: '"child"' });
    expect(loadOf((await scripts.next()).value as string).result).toEqual({ ok: true, value: '"parent"' });
    expect((await scripts.next()).done).toBe(true);
  });

  it("yields each promise result as it settles, then ends", async () => {
    const slow = Promise.withResolvers<string>();
    const fast = Promise.withResolvers<string>();
    const router = await rendered(
      [
        route("/a", { load: () => "plain" }, (route) => [
          route("/b", { load: () => slow.promise }, (route) => [route("/c", { load: () => fast.promise })]),
        ]),
      ],
      "/a/b/c",
    );
    const { stream, routes } = stateOf(router);
    const scripts = loadScripts(router)[Symbol.asyncIterator]();
    const first = scripts.next();
    fast.resolve("fast");
    expect(loadOf((await first).value as string)).toMatchObject({
      t: "load",
      stream,
      route: routes[2],
      result: { ok: true, value: '"fast"' },
    });
    const second = scripts.next();
    slow.resolve("slow");
    expect(loadOf((await second).value as string)).toMatchObject({
      route: routes[1],
      result: { ok: true, value: '"slow"' },
    });
    expect(await scripts.next()).toEqual({ done: true, value: undefined });
  });

  it("streams a promise that had already settled, and nothing for plain results", async () => {
    const settled = await rendered([route("/", { load: () => Promise.resolve(3) })], "/");
    const tags = await collect(loadScripts(settled));
    expect(tags.map((tag) => loadOf(tag).result)).toEqual([{ ok: true, value: "3" }]);
    const plain = await rendered([route("/", { load: () => 3 })], "/");
    expect(await collect(loadScripts(plain))).toEqual([]);
  });

  it("writes failures as error records that never carry the error's message", async () => {
    const router = await rendered(
      [
        route(
          "/a",
          {
            load: async () => {
              throw new Error("internal detail");
            },
          },
          (route) => [
            route("/b", { load: async () => notFound() }, (route) => [
              route("/c", { load: async () => ({ later: Promise.resolve(1) }) }),
            ]),
          ],
        ),
      ],
      "/a/b/c",
    );
    const { routes } = stateOf(router);
    const tags = await collect(loadScripts(router));
    expect(tags.join("")).not.toContain("internal detail");
    const results = new Map(tags.map((tag) => loadOf(tag)).map((entry) => [entry.route, entry.result]));
    expect(results.get(routes[0] as number)).toEqual({
      ok: false,
      error: { name: "Error", message: expect.not.stringContaining("internal") },
    });
    expect(results.get(routes[1] as number)).toMatchObject({ ok: false, error: { name: "NotFound", notFound: true } });
    expect(results.get(routes[2] as number)).toEqual({ skip: true });
  });

  it("puts the nonce on every script", async () => {
    const router = await rendered([route("/", { load: async () => 1 })], "/");
    const tags = await collect(loadScripts(router, { nonce: "abc" }));
    expect(tags).toHaveLength(1);
    expect(tags[0]).toMatch(/^<script nonce="abc">/);
  });

  it("ends without a result once a newer router.load replaced the render", async () => {
    const slow = Promise.withResolvers<string>();
    const router = createRouter({ routes: [route("/slow", { load: () => slow.promise }), route("/next")] });
    await router.load("/slow");
    const scripts = loadScripts(router)[Symbol.asyncIterator]();
    const next = scripts.next();
    await router.load("/next");
    slow.resolve("stale");
    expect(await next).toEqual({ done: true, value: undefined });
  });
});

// The pattern docs/server.md's "Headers and cookies from an action" shows.
describe("a response the context carries", () => {
  interface ResponseContext {
    readonly response: { status?: number; readonly headers: Headers };
  }

  const routes = [
    route("/sign-in", {
      action: async ({ formData, context }) => {
        const { response } = context as ResponseContext;
        if (formData.get("password") !== "right") {
          response.status = 422;
          return { error: "Wrong password" };
        }
        response.headers.append("Set-Cookie", "session=abc; Path=/; HttpOnly; Secure; SameSite=Lax");
        throw redirect("/");
      },
    }),
    route("/"),
  ];

  const handle = async (request: Request): Promise<Response> => {
    const response: ResponseContext["response"] = { headers: new Headers() };
    const router = createRouter({ routes, context: { response } });
    const result = await router.load(request.url, { request });
    if (result.redirect !== null) {
      response.headers.set("Location", result.redirect);
      return new Response(null, { status: result.status, headers: response.headers });
    }
    const status = result.status === 200 ? (response.status ?? 200) : result.status;
    return new Response("page", { status, headers: response.headers });
  };

  const signIn = (password: string) =>
    handle(new Request("https://app.test/sign-in", { method: "POST", body: new URLSearchParams({ password }) }));

  it("sends the cookie an action set with its redirect", async () => {
    const response = await signIn("right");
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/");
    expect(response.headers.getSetCookie()).toEqual(["session=abc; Path=/; HttpOnly; Secure; SameSite=Lax"]);
  });

  it("answers with the status an action set", async () => {
    const response = await signIn("wrong");
    expect(response.status).toBe(422);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("keeps each request's response apart", async () => {
    const [wrong, right] = await Promise.all([signIn("wrong"), signIn("right")]);
    expect(wrong.headers.getSetCookie()).toEqual([]);
    expect(right.headers.getSetCookie()).toHaveLength(1);
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { HydrationEntry, LoadEntry, StateEntry } from "./hydration";
import { createRouter, notFound, redirect, route } from "./index";
import { hydrationScript, loadScripts } from "./server";
import type { AnyRoute, AnyRouter } from "./types";

// A script element's opening tag. Tags are compared as strings, not regexes: CodeQL reads a regex for `<script>` as
// an HTML filter that misses upper case (js/bad-tag-filter), though these only check what the server emits.
const openingTag = (tag: string): string => tag.slice(0, tag.indexOf(">") + 1);

// Runs a script's body as a browser would, against a stand-in for `self`, and returns what it pushed.
const run = (tag: string): HydrationEntry[] => {
  const open = openingTag(tag);
  expect(open === "<script>" || (open.startsWith('<script nonce="') && open.endsWith('">'))).toBe(true);
  expect(tag.endsWith("</script>")).toBe(true);
  const body = tag.slice(open.length, -"</script>".length);
  const host: { __hadar?: unknown[] } = {};
  // oxlint-disable-next-line typescript/no-implied-eval -- evaluating the emitted script is what this test checks
  new Function("self", body)(host);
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
  it("writes neither the server's own origin nor how many pages it rendered", async () => {
    const routes = [route("/notes", { load: async () => "a note" })];
    const renders = await Promise.all(
      [0, 1].map(async () => {
        const router = createRouter({ routes });
        await router.load("http://10.0.3.17:3000/notes?q=1");
        return { state: hydrationScript(router), loads: await collect(loadScripts(router)) };
      }),
    );
    const [first, second] = renders.map(({ state }) => run(state)[0] as StateEntry);
    for (const { state, loads } of renders) {
      expect([state, ...loads].join("")).not.toContain("10.0.3.17");
    }
    expect(first?.path).toBe("/notes?q=1");
    expect(first?.stream).not.toBe(second?.stream);
    expect(first?.stream).not.toMatch(/^\d+$/);
    expect(loadOf(renders[0]!.loads[0]!).stream).toBe(first?.stream);
  });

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
    expect(entry).toMatchObject({ v: 1, path: "/users/7", skip: [] });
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
    expect(openingTag(hydrationScript(router, { nonce: 'r4nd"<&' }))).toBe('<script nonce="r4nd&#34;&#60;&#38;">');
    expect(openingTag(hydrationScript(router))).toBe("<script>");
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
    expect(openingTag(tags[0] ?? "")).toBe('<script nonce="abc">');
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

// The pattern docs/server.md's "Limiting the request body" shows; keep the two in step.
describe("a request body capped before router.load", () => {
  const LIMIT = 1024;

  async function capped(request: Request, limit: number): Promise<Request | null> {
    if (request.body === null) {
      return request;
    }
    const reader = request.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- reads the body chunk by chunk to stop at the limit
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > limit) {
        // oxlint-disable-next-line no-await-in-loop -- runs once, just before returning
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: new Blob(chunks),
      signal: request.signal,
    });
  }

  const handle = async (request: Request): Promise<Response> => {
    const limited = await capped(request, LIMIT);
    if (!limited) {
      return new Response("Payload too large", { status: 413 });
    }
    const router = createRouter({
      routes: [route("/notes", { action: ({ formData }) => String(formData.get("body")).length })],
    });
    const result = await router.load(limited.url, { request: limited });
    return new Response(String(result.state.matches[0]?.action), { status: result.status });
  };

  const post = (body: BodyInit) => new Request("https://app.test/notes", { method: "POST", body });

  it("passes a form within the limit to the action", async () => {
    const form = new URLSearchParams({ body: "x".repeat(LIMIT - 10) });
    const response = await handle(post(form));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(String(LIMIT - 10));
  });

  it("answers 413 to a body one byte over the limit, without reading the rest", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(LIMIT / 4));
      },
    });
    // Node needs `duplex` for a streamed body; TypeScript's DOM types do not list it yet.
    const init = { method: "POST", body: endless, duplex: "half" };
    const response = await handle(new Request("https://app.test/notes", init));
    expect(response.status).toBe(413);
    expect(pulled).toBeLessThan(10);
    expect((await handle(post(new URLSearchParams({ b: "x".repeat(LIMIT - 1) })))).status).toBe(413);
    expect((await handle(post(new URLSearchParams({ b: "x".repeat(LIMIT - 2) })))).status).toBe(200);
  });

  it("keeps the request's signal and passes a GET through", async () => {
    const disconnect = new AbortController();
    const request = new Request("https://app.test/notes", { method: "POST", body: "a=1", signal: disconnect.signal });
    const limited = await capped(request, LIMIT);
    disconnect.abort();
    expect(limited?.signal.aborted).toBe(true);
    const get = new Request("https://app.test/notes");
    expect(await capped(get, LIMIT)).toBe(get);
  });
});

describe("a client that disconnects", () => {
  const never = () => new Promise<never>(() => {});

  const disconnected = async (routes: readonly AnyRoute[], url: string) => {
    const disconnect = new AbortController();
    const router = createRouter({ routes });
    const result = await router.load(url, { request: new Request(url, { signal: disconnect.signal }) });
    return { router, result, disconnect };
  };

  it.each([
    { name: "every load is pending", status: 200, routes: [route("/", { load: never })] },
    {
      name: "a load already threw notFound()",
      status: 404,
      routes: [route("/", { load: () => notFound() }, (route) => [route("/", { load: never })])],
    },
  ])("resolves settled with the status known when $name", async ({ routes, status }) => {
    const { result, disconnect } = await disconnected(routes, "https://app.test/");
    disconnect.abort();
    await expect(result.settled).resolves.toBe(status);
  });

  it.each([
    { when: "before router.load starts", early: true },
    { when: "while a guard runs, which rejects with its own error", early: false },
  ])("rejects router.load with an AbortError DOMException when it disconnects $when", async ({ early }) => {
    const disconnect = new AbortController();
    const entered = Promise.withResolvers<void>();
    const guard = ({ signal }: { signal: AbortSignal }) => {
      entered.resolve();
      return new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("the guard saw the abort")));
      });
    };
    const router = createRouter({ routes: [route("/", { guard })] });
    if (early) {
      disconnect.abort(new Error("closed"));
    }
    const request = new Request("https://app.test/", { signal: disconnect.signal });
    const loading = router.load(request.url, { request });
    if (!early) {
      await entered.promise;
      disconnect.abort(new Error("closed"));
    }
    const error: unknown = await loading.catch((error: unknown) => error);
    expect(error).toBeInstanceOf(DOMException);
    expect(error).toMatchObject({ name: "AbortError" });
  });

  it("resolves settled once a newer router.load replaces the render", async () => {
    const router = createRouter({ routes: [route("/slow", { load: never }), route("/next")] });
    const { settled } = await router.load("/slow");
    await router.load("/next");
    await expect(settled).resolves.toBe(200);
  });

  it("ends loadScripts without a script for a load that never settles", async () => {
    const settles = Promise.withResolvers<string>();
    const { router, disconnect } = await disconnected(
      [route("/", { load: () => settles.promise }, (route) => [route("/", { load: never })])],
      "https://app.test/",
    );
    const scripts = loadScripts(router)[Symbol.asyncIterator]();
    const next = scripts.next();
    disconnect.abort();
    await expect(next).resolves.toEqual({ done: true, value: undefined });
    settles.resolve("late");
  });

  it("aborts an action's signal when the client disconnects while it runs", async () => {
    const disconnect = new AbortController();
    const started = Promise.withResolvers<AbortSignal>();
    const saving = Promise.withResolvers<void>();
    const router = createRouter({
      routes: [
        route("/notes", {
          action: ({ signal }) => {
            started.resolve(signal);
            return saving.promise;
          },
        }),
      ],
    });
    const body = new URLSearchParams({ title: "Groceries" });
    const request = new Request("https://app.test/notes", { method: "POST", body, signal: disconnect.signal });
    const loading = router.load(request.url, { request });
    const signal = await started.promise;
    expect(signal.aborted).toBe(false);
    disconnect.abort();
    expect(signal.aborted).toBe(true);
    saving.resolve();
    await loading.catch(() => {});
  });

  it("ends loadScripts at once when the client had already disconnected", async () => {
    const { router, disconnect } = await disconnected([route("/", { load: never })], "https://app.test/");
    disconnect.abort();
    await expect(collect(loadScripts(router))).resolves.toEqual([]);
  });
});

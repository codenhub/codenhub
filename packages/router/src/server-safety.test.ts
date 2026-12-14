// @vitest-environment node
// The core, `./server`, and every other entry must load and render on a server: no `window`, `document`, or
// `navigation`. Entries are imported inside the tests, after the globals are checked, so a module that reads a
// browser global while it loads fails here.
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AnyRoute } from "./types";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const entries = async () => {
  const [core, server, react, devtools, history] = await Promise.all([
    import("./index"),
    import("./server"),
    import("./react"),
    import("./devtools"),
    import("./history"),
  ]);
  return { core, server, react, devtools, history };
};

const appRoutes = async (spies: { action?: () => void } = {}): Promise<readonly AnyRoute[]> => {
  const { core } = await entries();
  const { route, redirect } = core;
  return [
    route("/", { load: () => ({ title: "Home" }) }),
    route("/slow", { load: async () => "later" }),
    route("/old", {
      guard: () => {
        throw redirect("/");
      },
    }),
    route("/save", {
      action: ({ formData }) => {
        spies.action?.();
        return formData.get("name");
      },
    }),
    route("/missing", { notFound: true }),
  ];
};

const html = async (stream: ReadableStream<Uint8Array>): Promise<string> => new Response(stream).text();

describe("server safety", () => {
  it("runs without browser globals", () => {
    expect(typeof window).toBe("undefined");
    expect(typeof document).toBe("undefined");
    expect((globalThis as { navigation?: unknown }).navigation).toBeUndefined();
  });

  it("imports every entry", async () => {
    const { core, server, react, devtools, history } = await entries();
    expect(typeof core.createRouter).toBe("function");
    expect(typeof server.hydrationScript).toBe("function");
    expect(typeof react.RouterProvider).toBe("function");
    expect(typeof devtools.mountDevtools).toBe("function");
    expect(typeof history.createHistoryNavigation).toBe("function");
  });

  it("answers GET, redirect, not found, and POST through router.load", async () => {
    const { core, server } = await entries();
    const action = vi.fn();
    const router = core.createRouter({ routes: await appRoutes({ action }) });

    const home = await router.load("https://app.test/", { request: new Request("https://app.test/") });
    expect(home).toMatchObject({ status: 200, redirect: null });
    expect(home.state.matches[0]?.data).toEqual({ title: "Home" });
    expect(await home.settled).toBe(200);
    expect(server.hydrationScript(router)).toContain("__codenhubRouter");

    await router.load("/slow");
    const scripts: string[] = [];
    for await (const script of server.loadScripts(router)) {
      scripts.push(script);
    }
    expect(scripts).toHaveLength(1);

    expect(await router.load("/old")).toMatchObject({ status: 302, redirect: "/" });
    expect((await router.load("/missing")).status).toBe(404);
    expect((await router.load("/nowhere")).status).toBe(404);

    const post = new Request("https://app.test/save", { method: "POST", body: new URLSearchParams({ name: "Ada" }) });
    const saved = await router.load(post.url, { request: post });
    expect(saved.status).toBe(200);
    expect(saved.state.matches[0]?.action).toBe("Ada");
    expect(action).toHaveBeenCalledOnce();
  });

  it("rejects navigate, reload, and invalidate with router.no_navigation, and start is a no-op", async () => {
    const { core } = await entries();
    const router = core.createRouter({ routes: await appRoutes() });
    const stop = router.start();
    await expect(router.navigate("/")).rejects.toMatchObject({ code: "router.no_navigation" });
    await expect(router.reload()).rejects.toMatchObject({ code: "router.no_navigation" });
    await expect(router.invalidate()).rejects.toMatchObject({ code: "router.no_navigation" });
    stop();
    expect((await router.load("/")).status).toBe(200);
  });

  it("renders from the request, not a Worker's own location", async () => {
    vi.stubGlobal("location", new URL("https://worker.test/"));
    vi.stubGlobal("self", globalThis);
    const { core } = await entries();
    const router = core.createRouter({
      routes: [
        core.route("/old", {
          guard: () => {
            throw core.redirect(new URL("https://app.test/new"));
          },
        }),
        core.route("/here", { load: ({ location }) => location.url.href }),
      ],
    });
    const request = new Request("https://app.test/old");
    const moved = await router.load(request.url, { request });
    expect(moved.status).toBe(302);
    expect(moved.redirect).toMatch(/\/new$/);
    expect(moved.redirect).not.toContain("worker.test");
    const here = await router.load("/here", { request: new Request("https://app.test/") });
    expect(here.state.matches[0]?.data).toBe("https://app.test/here");
  });

  it("aborts a delayed load when the client disconnects", async () => {
    const { core } = await entries();
    const signals: AbortSignal[] = [];
    const router = core.createRouter({
      routes: [
        core.route("/", {
          load: ({ signal }) => {
            signals.push(signal);
            return new Promise((resolve) => signal.addEventListener("abort", () => resolve(null)));
          },
        }),
      ],
    });
    const disconnect = new AbortController();
    await router.load("https://app.test/", {
      request: new Request("https://app.test/", { signal: disconnect.signal }),
    });
    expect(signals[0]?.aborted).toBe(false);
    disconnect.abort();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("runs an explicitly started memory router without unload listeners", async () => {
    const addEventListener = vi.fn();
    vi.stubGlobal("addEventListener", addEventListener);
    vi.stubGlobal("removeEventListener", vi.fn());
    const { core } = await entries();
    const router = core.createRouter({
      routes: await appRoutes(),
      navigation: core.createMemoryNavigation("https://app.test/"),
    });
    const stop = router.start();
    const unblock = router.block(() => false);
    await expect(router.navigate("/slow")).resolves.toBe(true);
    expect(router.getState().location?.pathname).toBe("/slow");
    unblock();
    stop();
    expect(addEventListener).not.toHaveBeenCalled();
  });

  // Waits on 2A: the provider's state script.
  it("renders RouterProvider to a stream holding the state script and the nonce", async () => {
    const { core, react } = await entries();
    const router = core.createRouter({ routes: await appRoutes() });
    await router.load("https://app.test/");
    const stream = await renderToReadableStream(createElement(react.RouterProvider, { router, nonce: "n0nce" }), {
      nonce: "n0nce",
    });
    await stream.allReady;
    const page = await html(stream);
    expect(page).toMatch(/<script nonce="n0nce">\(self\.__codenhubRouter\|\|=\[\]\)\.push\(/);
  });
});

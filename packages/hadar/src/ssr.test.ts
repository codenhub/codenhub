// @vitest-environment jsdom
// A page rendered by React's streaming server renderer, then hydrated in the browser: the browser's router starts
// from the streamed data and never runs a guard or a load the server already ran.
//
// Every test here renders `RouterProvider`'s hydration scripts, so all of them wait on package 2A.
import { act, createElement, StrictMode, Suspense, use, type ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import { QUEUE_NAME } from "./hydration";
import { createMemoryNavigation, createRouter, isNotFound, notFound, route } from "./index";
import {
  Outlet,
  RouterProvider,
  useRoute,
  useRouterState,
  type RouteErrorProps,
  type RouterProviderProps,
} from "./react";
import type { AnyRoute, AnyRouter } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NONCE = "n0nce";
const globals = globalThis as unknown as Record<string, unknown>;
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
  // React's scheduler runs a hydrated root's late work on a later task; let it finish here, or it runs while the next
  // test renders with no window and throws reading `window.event`.
  for (let turn = 0; turn < 5; turn++) {
    // oxlint-disable-next-line no-await-in-loop -- each turn lets the scheduler run the task it queued in the last one
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  delete globals[QUEUE_NAME];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Calls {
  readonly guard: Mock<(pattern: string) => void>;
  readonly load: Mock<(pattern: string) => void>;
}

const calls = (): Calls => ({ guard: vi.fn(), load: vi.fn() });

// Reads a server stream in steps, as a browser receives it: what arrived until the stream went quiet, then the rest.
const reader = (stream: ReadableStream<Uint8Array>) => {
  const source = stream.getReader();
  const decoder = new TextDecoder();
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  const read = async (untilDone: boolean): Promise<string> => {
    let html = "";
    for (;;) {
      pending ??= source.read();
      const quiet = new Promise<null>((resolve) => setTimeout(() => resolve(null), 50));
      // oxlint-disable-next-line no-await-in-loop -- chunks arrive one after another
      const next = await (untilDone ? pending : Promise.race([pending, quiet]));
      if (next === null) {
        return html;
      }
      pending = null;
      if (next.done) {
        return html + decoder.decode();
      }
      html += decoder.decode(next.value, { stream: true });
    }
  };
  return { shell: () => read(false), rest: () => read(true) };
};

// Renders on the "server": no document, window, or navigation while the shell renders.
const serve = async (routes: readonly AnyRoute[], url: string) => {
  vi.stubGlobal("document", undefined);
  vi.stubGlobal("window", undefined);
  vi.stubGlobal("navigation", undefined);
  const router = createRouter({ routes });
  const result = await router.load(url, { request: new Request(url) });
  const errors = vi.fn();
  // Inside an element: React streams nothing while a pending boundary sits at the root, outside every element.
  const app = createElement("div", null, createElement(RouterProvider, { router, nonce: NONCE }));
  const stream = await renderToReadableStream(app, {
    nonce: NONCE,
    onError: errors,
  });
  const page = reader(stream);
  const shell = await page.shell();
  vi.unstubAllGlobals();
  return { router, result, errors, shell, rest: page.rest };
};

// Runs the scripts of streamed HTML in document order, as the browser's parser would. Each runs once.
const insert = (html: string): HTMLElement => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.append(holder);
  cleanups.push(() => holder.remove());
  for (const script of holder.querySelectorAll("script")) {
    // oxlint-disable-next-line no-eval -- runs the server's inline script in the page's global scope
    (0, eval)(script.textContent ?? "");
  }
  return holder;
};

const hydrate = async (container: HTMLElement, router: AnyRouter) => {
  const recoverable = vi.fn();
  // React hydrates a still-pending boundary only while the document is loading; jsdom always reports "complete".
  Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
  cleanups.push(() => {
    delete (document as { readyState?: unknown }).readyState;
  });
  let root!: Root;
  await act(async () => {
    root = hydrateRoot(
      container,
      createElement(
        StrictMode,
        null,
        createElement("div", null, createElement(RouterProvider, { router, nonce: NONCE })),
      ),
      { onRecoverableError: recoverable },
    );
  });
  cleanups.push(() => act(() => root.unmount()));
  return recoverable;
};

const clientRouter = (routes: readonly AnyRoute[], url: string): AnyRouter =>
  createRouter({ routes, navigation: createMemoryNavigation(url) });

// The page's text, without the source of the router's inline scripts.
const text = (element: HTMLElement): string => {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const script of copy.querySelectorAll("script")) {
    script.remove();
  }
  return copy.textContent ?? "";
};

describe("server rendering, then hydration", () => {
  it("keeps the streamed skeleton through hydration and reveals the server content without a client timer", async () => {
    const gate = Promise.withResolvers<string>();
    const routes = [
      route("/", {
        pendingComponent: () => createElement("p", null, "loading notes"),
        pendingMs: 60_000,
        pendingMinMs: 60_000,
        load: () => gate.promise,
        component: () => createElement("h1", null, use(useRouterState().matches[0]?.data as Promise<string>)),
      }),
    ];
    const url = "https://app.test/";
    const rendered = await serve(routes, url);
    const container = insert(rendered.shell);
    const skeleton = container.querySelector("p");
    expect(skeleton?.textContent).toBe("loading notes");
    const recoverable = await hydrate(container, clientRouter(routes, url));
    expect(container.querySelector("p")).toBe(skeleton);
    gate.resolve("Notes");
    const late = await rendered.rest();
    await act(async () => {
      insert(late);
    });
    await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Notes"));
    expect(recoverable).not.toHaveBeenCalled();
  });

  // A layout whose title streams in late, around a user page whose data settles at once and whose guard, in the
  // browser, never answers: if the browser ran it, the page would stay hidden.
  const usersApp = (spies: Calls, title: Promise<{ title: string }>, browser: boolean): readonly AnyRoute[] => {
    const Title = (): ReactNode => {
      const { data } = useRoute("/users");
      return createElement("h1", null, use(data as unknown as Promise<{ title: string }>).title);
    };
    const Users = (): ReactNode =>
      createElement(
        "main",
        null,
        createElement(Suspense, { fallback: createElement("p", null, "loading title") }, createElement(Title)),
        createElement(Suspense, { fallback: createElement("p", null, "loading user") }, createElement(Outlet)),
      );
    const User = (): ReactNode => {
      const { data, params } = useRoute("/users/:id");
      return createElement("p", null, `user ${params.id}: ${use(data as unknown as Promise<{ name: string }>).name}`);
    };
    return [
      route(
        "/users",
        {
          component: Users,
          guard: () => {
            spies.guard("/users");
          },
          load: () => {
            spies.load("/users");
            return title;
          },
        },
        (route) => [
          route("/:id", {
            component: User,
            guard: () => {
              spies.guard("/users/:id");
              return browser ? new Promise<void>(() => {}) : undefined;
            },
            load: () => {
              spies.load("/users/:id");
              return Promise.resolve({ name: "Ada" });
            },
          }),
        ],
      ),
    ];
  };

  it.each(["https://app.test/users/7", "https://app.test/users/7#bio"])(
    "hydrates %s without a client guard or load, and takes the late result from the stream",
    async (clientUrl) => {
      const server = calls();
      const title = Promise.withResolvers<{ title: string }>();
      const rendered = await serve(usersApp(server, title.promise, false), "https://app.test/users/7");
      expect(rendered.result.status).toBe(200);
      expect(server.load).toHaveBeenCalledTimes(2);
      expect(rendered.shell).toContain(`<script nonce="${NONCE}">(self.${QUEUE_NAME}||=[]).push(`);

      // The shell arrives and its scripts run before the app's bundle starts the router.
      const container = insert(rendered.shell);
      const client = calls();
      const router = clientRouter(usersApp(client, new Promise(() => {}), true), clientUrl);
      const recoverable = await hydrate(container, router);
      await vi.waitFor(() => expect(text(container)).toContain("user 7: Ada"));
      expect(text(container)).toContain("loading title");

      // The title's load settles on the server, and its script reaches the page after hydration.
      title.resolve({ title: "Users" });
      const late = await rendered.rest();
      await act(async () => {
        insert(late);
      });
      await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Users"));

      expect(client.guard).not.toHaveBeenCalled();
      expect(client.load).not.toHaveBeenCalled();
      expect(recoverable).not.toHaveBeenCalled();
      expect(rendered.errors).not.toHaveBeenCalled();
      await expect(router.getState().matches[0]?.data).resolves.toEqual({ title: "Users" });
    },
  );

  it("shows a streamed failure in the route's error component, without the server's message", async () => {
    const Failure = ({ error }: RouteErrorProps): ReactNode =>
      createElement("p", null, `failed: ${error instanceof Error ? error.message : "?"}`);
    const app = (spies: Calls, failing: Promise<never>, unread: Promise<never>): readonly AnyRoute[] => {
      const Page = (): ReactNode => {
        const data = useRouterState().matches.at(-1)?.data;
        return createElement("p", null, String(use(data as Promise<unknown>)));
      };
      return [
        route(
          "/",
          {
            // Nobody reads this result: its rejection must still reach the browser without going unhandled.
            load: () => {
              spies.load("/");
              return unread;
            },
            component: () =>
              createElement(Suspense, { fallback: createElement("p", null, "loading") }, createElement(Outlet)),
          },
          (route) => [
            route("/broken", {
              component: Page,
              errorComponent: Failure,
              load: () => {
                spies.load("/broken");
                return failing;
              },
            }),
          ],
        ),
      ];
    };
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    cleanups.push(() => process.off("unhandledRejection", unhandled));

    const server = calls();
    const failing = Promise.withResolvers<never>();
    const unread = Promise.withResolvers<never>();
    const rendered = await serve(app(server, failing.promise, unread.promise), "https://app.test/broken");
    const container = insert(rendered.shell);
    const client = calls();
    const router = clientRouter(app(client, new Promise(() => {}), new Promise(() => {})), "https://app.test/broken");
    await hydrate(container, router);

    failing.reject(new Error("internal detail"));
    unread.reject(new Error("other detail"));
    const late = await rendered.rest();
    // React's own development output may carry the message; the router's scripts must not.
    const routerScripts = late.split("<script").filter((script) => script.includes(QUEUE_NAME));
    expect(routerScripts).toHaveLength(2);
    expect(routerScripts.join("")).not.toMatch(/internal detail|other detail/);
    await act(async () => {
      insert(late);
    });

    await vi.waitFor(() => expect(text(container)).toMatch(/^failed: /));
    expect(text(container)).not.toContain("internal detail");
    await expect(router.getState().matches[0]?.data).rejects.toBeInstanceOf(Error);
    expect(client.load).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("a load that fails on the server", () => {
  const Failure = ({ error }: RouteErrorProps): ReactNode =>
    createElement("p", null, isNotFound(error) ? "missing" : `failed: ${error instanceof Error ? error.message : "?"}`);
  const Placeholder = (): ReactNode => createElement("p", null, "loading");
  // Reads its data, as most pages do.
  const Consent = (): ReactNode =>
    createElement("h1", null, String(use(useRoute("/consent" as "/ssr").data as unknown as Promise<unknown>)));
  const Layout = (): ReactNode =>
    createElement("main", null, createElement("nav", null, "menu"), createElement(Outlet));

  interface Case {
    readonly name: string;
    // The failing page's own options, its layout's, and the provider's.
    readonly own?: Record<string, unknown>;
    readonly layout?: Record<string, unknown>;
    readonly provider?: Partial<RouterProviderProps>;
  }

  const appOf = (spec: Case, load: () => unknown): readonly AnyRoute[] => [
    route("/", { component: Layout, ...spec.layout }, (route) => [
      route("/consent", { component: Consent, load, ...spec.own }),
    ]),
  ];

  const serveWith = async (spec: Case, load: () => unknown, url: string) => {
    vi.stubGlobal("document", undefined);
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("navigation", undefined);
    const router = createRouter({ routes: appOf(spec, load) });
    const result = await router.load(url, { request: new Request(url) });
    const errors = vi.fn();
    const app = createElement("div", null, createElement(RouterProvider, { router, nonce: NONCE, ...spec.provider }));
    try {
      const stream = await renderToReadableStream(app, { nonce: NONCE, onError: errors });
      const html = await reader(stream).rest();
      return { result, errors, html };
    } finally {
      vi.unstubAllGlobals();
    }
  };

  const hydrateWith = async (container: HTMLElement, router: AnyRouter, spec: Case) => {
    Object.defineProperty(document, "readyState", { value: "loading", configurable: true });
    cleanups.push(() => {
      delete (document as { readyState?: unknown }).readyState;
    });
    const recoverable = vi.fn();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let root!: Root;
    await act(async () => {
      root = hydrateRoot(
        container,
        createElement(
          StrictMode,
          null,
          createElement("div", null, createElement(RouterProvider, { router, nonce: NONCE, ...spec.provider })),
        ),
        { onRecoverableError: recoverable },
      );
    });
    cleanups.push(() => act(() => root.unmount()));
    return { recoverable, logged };
  };

  const cases: readonly Case[] = [
    { name: "the route's own error component", own: { errorComponent: Failure } },
    {
      name: "the route's own error component, around its pending component",
      own: { errorComponent: Failure, pendingComponent: Placeholder },
    },
    { name: "the layout's error component", layout: { errorComponent: Failure } },
    {
      name: "the layout's error component, around its pending component",
      layout: { errorComponent: Failure, pendingComponent: Placeholder },
    },
    { name: "the provider's error component", provider: { errorComponent: Failure } },
    {
      name: "the provider's error component, around its pending component",
      provider: { errorComponent: Failure, pendingComponent: Placeholder },
    },
  ];

  const failures = [
    { kind: "notFound()", status: 404, error: () => notFound(), shown: "missing" },
    {
      kind: "another error",
      status: 500,
      error: () => new Error("database detail"),
      shown: /failed: (?!.*database detail)/,
    },
  ] as const;

  describe.each(cases)("with $name", (spec) => {
    it.each(failures)(
      "sends the error page for a load rejecting with $kind, and hydrates it as is",
      async (failure) => {
        const url = "https://app.test/consent";
        const load = async (): Promise<never> => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          throw failure.error();
        };
        const served = await serveWith(spec, load, url);
        expect(served.result.status).toBe(200);
        await expect(served.result.settled).resolves.toBe(failure.status);
        const container = insert(served.html);
        // React reveals a streamed boundary on a timer.
        await vi.waitFor(() => expect(text(container)).not.toContain("loading"));
        expect(text(container)).toMatch(failure.shown);
        // The browser shows it where its boundary is: the layout's and the provider's replace the layout.
        expect(text(container).includes("menu")).toBe(spec.own !== undefined);
        const shown = container.firstElementChild?.innerHTML;

        const client = calls();
        const router = clientRouter(
          appOf(spec, () => {
            client.load("/consent");
            return new Promise(() => {});
          }),
          url,
        );
        const { recoverable, logged } = await hydrateWith(container, router, spec);
        expect(recoverable).not.toHaveBeenCalled();
        // The server and client renderers sharing this process's contexts is the test's doing, not the page's.
        const messages = logged.mock.calls
          .map((call) => call.join(" "))
          .filter((m) => !m.includes("multiple renderers"));
        expect(messages).toEqual([]);
        expect(client.load).not.toHaveBeenCalled();
        expect(container.firstElementChild?.innerHTML).toBe(shown);
      },
    );
  });

  it("sends the error page for a load that throws at once", async () => {
    const served = await serveWith(
      { name: "", own: { errorComponent: Failure } },
      () => {
        throw notFound();
      },
      "https://app.test/consent",
    );
    await expect(served.result.settled).resolves.toBe(404);
    expect(text(insert(served.html))).toBe("menumissing");
  });

  it("sends the page of a load that succeeds, waiting for it", async () => {
    const served = await serveWith(
      { name: "", own: { errorComponent: Failure } },
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return "consent";
      },
      "https://app.test/consent",
    );
    expect(text(insert(served.html))).toBe("menuconsent");
    expect(served.errors).not.toHaveBeenCalled();
  });
});

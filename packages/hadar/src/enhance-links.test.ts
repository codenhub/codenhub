// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { enhanceLinks } from "./enhance-links";
import { RouterError } from "./errors";
import { createMemoryNavigation } from "./memory-navigation";
import { route } from "./route";
import { createRouter } from "./router";
import type { AnyRoute, AnyRouter } from "./types";

// One observer for the whole file, as `link.ts` creates it once.
class MockObserver {
  static readonly instances: MockObserver[] = [];
  readonly observed = new Set<Element>();
  constructor(readonly callback: IntersectionObserverCallback) {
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
const observed = (element: Element): boolean => MockObserver.instances[0]?.observed.has(element) ?? false;

let container: HTMLElement;
const stops: (() => void)[] = [];

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", MockObserver);
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const routes = [
  route("/", {}, (route) => [route("/"), route("/users", {}, (route) => [route("/"), route("/:id")]), route("/about")]),
];

// A router started on `url`, once its first state is in, with `router.preload` recorded.
const startAt = async (url: string, basePath?: string, tree: readonly AnyRoute[] = routes) => {
  const router = createRouter({
    routes: tree,
    navigation: createMemoryNavigation(url, { followLinks: false }),
    ...(basePath === undefined ? {} : { basePath }),
  });
  stops.push(router.start());
  await vi.waitFor(() => expect(router.getState().location).not.toBeNull());
  const preload = vi.spyOn(router as { preload(url: URL): void }, "preload").mockImplementation(() => {});
  return { router, preload, preloaded: () => preload.mock.calls.map(([url]) => url.href) };
};

const links = (html: string): HTMLAnchorElement[] => {
  container.innerHTML = html;
  return [...container.querySelectorAll("a")];
};

const enhance = (router: AnyRouter): (() => void) => {
  const stop = enhanceLinks(router, container);
  stops.push(stop);
  return stop;
};

// Lets the batched update run.
const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const states = (anchors: readonly Element[]): string[] =>
  anchors.map((anchor) =>
    ["aria-current", "data-active", "data-pending"].filter((name) => anchor.hasAttribute(name)).join(" "),
  );

const pointer = (type: string, relatedTarget: Element | null): Event =>
  Object.assign(new MouseEvent(type, { bubbles: true, relatedTarget }), { pointerType: "mouse" });

describe("enhanceLinks", () => {
  it("sets the links' state attributes and updates them on navigation, writing only what changed", async () => {
    const { router } = await startAt("https://app.test/users/1");
    const anchors = links(
      '<a href="/">home</a><a href="/users">users</a><a href="/users/1">one</a><a href="/about">about</a>',
    );
    enhance(router);
    expect(states(anchors)).toEqual(["", "data-active", "aria-current data-active", ""]);

    const writes: string[] = [];
    const recorder = new MutationObserver((records) => {
      writes.push(...records.map((record) => `${(record.target as Element).textContent} ${record.attributeName}`));
    });
    recorder.observe(container, { subtree: true, attributes: true });
    await router.navigate(new URL("https://app.test/users"));
    await settle();
    expect(states(anchors)).toEqual(["", "aria-current data-active", "", ""]);
    // The home and about links did not change, and the users link kept its `data-active`.
    expect(writes.toSorted()).toEqual(["one aria-current", "one data-active", "users aria-current"]);
    recorder.disconnect();
  });

  it("preloads a link the mouse rests on, through listeners on the root, once per href", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { router, preloaded } = await startAt("https://app.test/");
    const [anchor] = links('<a href="/users/2"><span>a</span><b>b</b></a>');
    enhance(router);
    const [first, second] = [anchor?.querySelector("span"), anchor?.querySelector("b")];

    first?.dispatchEvent(pointer("pointerover", document.body));
    vi.advanceTimersByTime(30);
    first?.dispatchEvent(pointer("pointerout", document.body));
    vi.advanceTimersByTime(100);
    expect(preloaded()).toEqual([]);

    // Moving between the link's own children keeps it hovered.
    first?.dispatchEvent(pointer("pointerover", document.body));
    vi.advanceTimersByTime(30);
    first?.dispatchEvent(pointer("pointerout", second ?? null));
    second?.dispatchEvent(pointer("pointerover", first ?? null));
    vi.advanceTimersByTime(20);
    expect(preloaded()).toEqual(["https://app.test/users/2"]);

    anchor?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(preloaded()).toHaveLength(1);
    anchor?.setAttribute("href", "/users/3");
    anchor?.dispatchEvent(new Event("touchstart", { bubbles: true }));
    expect(preloaded()).toEqual(["https://app.test/users/2", "https://app.test/users/3"]);
    // Once per link and URL, as the React Link does, even after the href changed back.
    anchor?.setAttribute("href", "/users/2");
    anchor?.dispatchEvent(new Event("touchstart", { bubbles: true }));
    expect(preloaded()).toHaveLength(2);
  });

  it("preloads a link that stays on screen again on each page, since the router drops preloads on a page change", async () => {
    const { router, preloaded } = await startAt("https://app.test/");
    const [anchor] = links('<a href="/users/2">2</a>');
    enhance(router);
    anchor?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    anchor?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(preloaded()).toEqual(["https://app.test/users/2"]);
    await router.navigate("/about");
    anchor?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(preloaded()).toEqual(["https://app.test/users/2", "https://app.test/users/2"]);
  });

  it("drops a delayed hover when the link is removed or stops preloading on intent", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { router, preloaded } = await startAt("https://app.test/");
    const [removed, disabled] = links('<a href="/users/2">2</a><a href="/users/3">3</a>');
    enhance(router);
    removed?.dispatchEvent(pointer("pointerover", document.body));
    removed?.remove();
    vi.advanceTimersByTime(50);
    disabled?.dispatchEvent(pointer("pointerover", document.body));
    disabled?.setAttribute("data-preload", "false");
    vi.advanceTimersByTime(50);
    expect(preloaded()).toEqual([]);
  });

  it("preloads a link with data-preload=viewport when it first enters the viewport, and never one with false", async () => {
    const { router, preloaded } = await startAt("https://app.test/");
    const [viewport, never] = links(
      '<a href="/users/2" data-preload="viewport">2</a><a href="/users/3" data-preload="false">3</a>',
    );
    enhance(router);
    expect(viewport && observed(viewport)).toBe(true);
    expect(never && observed(never)).toBe(false);

    never?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(preloaded()).toEqual([]);
    expect(viewport).toBeDefined();
    MockObserver.instances[0]?.enter(viewport as Element);
    expect(observed(viewport as Element)).toBe(false);
    expect(preloaded()).toEqual(["https://app.test/users/2"]);
  });

  it("handles a link added or changed later", async () => {
    const { router } = await startAt("https://app.test/users/1");
    links("");
    enhance(router);
    container.insertAdjacentHTML("beforeend", '<a href="/users/1" data-preload="viewport">one</a>');
    const anchor = container.querySelector("a");
    await settle();
    expect(anchor && observed(anchor)).toBe(true);
    expect(anchor?.getAttribute("aria-current")).toBe("page");

    anchor?.setAttribute("href", "https://elsewhere.test/users/1");
    await settle();
    expect(anchor && observed(anchor)).toBe(false);
    expect(states(anchor === null ? [] : [anchor])).toEqual([""]);
  });

  it("ignores links to another origin or outside basePath", async () => {
    const { router, preloaded } = await startAt("https://app.test/app/users", "/app");
    const anchors = links(
      '<a href="https://elsewhere.test/app/users" data-preload="viewport">a</a><a href="/users" data-preload="viewport">b</a><a href="/app/users">c</a>',
    );
    enhance(router);
    expect(states(anchors)).toEqual(["", "", "aria-current data-active"]);
    expect(anchors.map(observed)).toEqual([false, false, false]);
    for (const anchor of anchors) {
      anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    }
    expect(preloaded()).toEqual(["https://app.test/app/users"]);
  });

  it("ignores links to another opaque origin on a tauri://localhost page", async () => {
    const { router, preloaded } = await startAt("tauri://localhost/users");
    const anchors = links(
      '<a href="javascript:/users">a</a><a href="tauri://elsewhere/users">b</a><a href="/users">c</a>',
    );
    enhance(router);
    expect(states(anchors)).toEqual(["", "", "aria-current data-active"]);
    for (const anchor of anchors) {
      anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    }
    expect(preloaded()).toEqual(["tauri://localhost/users"]);
  });

  it("leaves fragment-only links unmarked and unpreloaded", async () => {
    const { router, preloaded } = await startAt("https://app.test/users/1");
    const anchors = links(
      '<a href="#main" data-preload="viewport">a</a><a href="">b</a><a href="#">c</a><a href="/users/1">d</a>',
    );
    enhance(router);
    expect(states(anchors)).toEqual(["", "", "", "aria-current data-active"]);
    expect(anchors.map(observed)).toEqual([false, false, false, false]);
    for (const anchor of anchors) {
      anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    }
    expect(preloaded()).toEqual(["https://app.test/users/1"]);
  });

  it("compares the query as a link's data-match-search says", async () => {
    const tabs = [
      route("/users/:id", { search: (query) => ({ tab: query.get("tab") === "posts" ? "posts" : "profile" }) }),
    ];
    const { router } = await startAt("https://app.test/users/1?tab=posts", undefined, tabs);
    const anchors = links(
      [
        '<a href="/users/1">profile</a>',
        '<a href="/users/1" data-match-search="true">profile</a>',
        '<a href="/users/1?tab=posts">posts</a>',
        '<a href="/users/1?tab=profile">profile</a>',
        '<a href="/users/1?tab=profile" data-match-search="false">profile</a>',
        '<a href="/users/1" data-match-search="other">profile</a>',
      ].join(""),
    );
    enhance(router);
    expect(states(anchors)).toEqual([
      "aria-current data-active",
      "",
      "aria-current data-active",
      "",
      "aria-current data-active",
      "aria-current data-active",
    ]);

    anchors[0]?.setAttribute("data-match-search", "true");
    await settle();
    expect(states(anchors.slice(0, 1))).toEqual([""]);
  });

  it("removes everything once stopped", async () => {
    const { router, preloaded } = await startAt("https://app.test/users");
    const [anchor, viewport] = links('<a href="/users">users</a><a href="/about" data-preload="viewport">about</a>');
    const stop = enhance(router);
    expect(viewport && observed(viewport)).toBe(true);
    stop();
    expect(states([anchor, viewport].filter((element) => element !== undefined))).toEqual(["", ""]);
    expect(viewport && observed(viewport)).toBe(false);

    anchor?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await router.navigate(new URL("https://app.test/about"));
    container.insertAdjacentHTML("beforeend", '<a href="/users/1" data-preload="viewport">one</a>');
    await settle();
    expect(preloaded()).toEqual([]);
    expect(states([...container.querySelectorAll("a")])).toEqual(["", "", ""]);
    expect([...container.querySelectorAll("a")].some(observed)).toBe(false);
  });

  it("throws router.no_navigation without a document", () => {
    const router = createRouter({ routes, navigation: createMemoryNavigation("https://app.test/") });
    vi.stubGlobal("document", undefined);
    expect(() => enhanceLinks(router)).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
    expect(() => enhanceLinks(router)).toThrow(RouterError);
  });
});

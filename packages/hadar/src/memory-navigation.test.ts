// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

import { RouterError } from "./errors";
import { createMemoryNavigation, type MemoryNavigation } from "./memory-navigation";
import { createRouter, route } from "./router";

afterEach(() => document.body.replaceChildren());

const listening = () => {
  const navigation = createMemoryNavigation("/", { followLinks: false });
  navigation.addEventListener("navigate", (event) => event.intercept({ handler: async () => {} }));
  return navigation;
};

it("pushes, replaces the same URL automatically, and preserves only the slot key on replace", async () => {
  const navigation = listening();
  await navigation.navigate("/a").finished;
  const first = navigation.currentEntry;
  await navigation.navigate("/a").finished;
  expect(navigation.currentEntry?.key).toBe(first?.key);
  expect(navigation.currentEntry?.id).not.toBe(first?.id);
  await navigation.navigate("/b", { history: "replace" }).finished;
  expect(navigation.currentEntry?.key).toBe(first?.key);
  await navigation.navigate("/b", { history: "push" }).finished;
  expect(navigation.entries()).toHaveLength(3);
  expect(navigation.currentEntry?.key).not.toBe(first?.key);
});

it("commits before running handlers and finishes only when they settle", async () => {
  const navigation = createMemoryNavigation("/", { followLinks: false });
  const events: string[] = [];
  const task = Promise.withResolvers<void>();
  navigation.addEventListener("navigate", (event) => {
    events.push(event.type);
    event.intercept({
      handler: () => {
        events.push("handler");
        return task.promise;
      },
    });
  });
  navigation.addEventListener("currententrychange", (event) => events.push(event.type));
  navigation.addEventListener("navigatesuccess", (event) => events.push(event.type));
  const result = navigation.navigate("/next");
  expect((await result.committed)?.url).toBe("http://localhost/next");
  expect(events).toEqual(["navigate", "currententrychange", "handler"]);
  task.resolve();
  await result.finished;
  expect(events).toEqual(["navigate", "currententrychange", "handler", "navigatesuccess"]);
});

it("rejects both promises for a cancelled navigation", async () => {
  const navigation = listening();
  navigation.addEventListener("navigate", (event) => event.preventDefault());
  const result = navigation.navigate("/next");
  await expect(result.committed).rejects.toMatchObject({ name: "AbortError" });
  await expect(result.finished).rejects.toMatchObject({ name: "AbortError" });
  expect(navigation.entries()).toHaveLength(1);
});

it("reports a failed handler without undoing the commit", async () => {
  const navigation = listening();
  const failure = new Error("render");
  const errors: unknown[] = [];
  navigation.addEventListener("navigateerror", (event) => errors.push(event.error));
  navigation.addEventListener("navigate", (event) => event.intercept({ handler: () => Promise.reject(failure) }));
  const result = navigation.navigate("/next");
  await expect(result.finished).rejects.toBe(failure);
  expect(errors).toEqual([failure]);
  expect(navigation.currentEntry?.index).toBe(1);
});

it("aborts the previous signal and ignores late completion", async () => {
  const navigation = listening();
  const task = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const success = vi.fn();
  navigation.addEventListener("navigatesuccess", success);
  navigation.addEventListener(
    "navigate",
    (event) => {
      signals.push(event.signal);
      event.intercept({ handler: () => task.promise });
    },
    { once: true },
  );
  const slow = navigation.navigate("/slow");
  await navigation.navigate("/next").finished;
  await expect(slow.finished).rejects.toMatchObject({ name: "AbortError" });
  expect(signals[0]?.aborted).toBe(true);
  task.resolve();
  await task.promise;
  expect(success).toHaveBeenCalledTimes(1);
});

it("traverses by key without replacing entries and discards forward entries on push", async () => {
  const navigation = listening();
  const home = navigation.currentEntry;
  await navigation.navigate("/a").finished;
  const a = navigation.currentEntry;
  await navigation.back().finished;
  expect(navigation.currentEntry?.id).toBe(home?.id);
  await navigation.forward().finished;
  expect(navigation.currentEntry?.id).toBe(a?.id);
  await navigation.traverseTo(home?.key ?? "").finished;
  await navigation.navigate("/b").finished;
  expect(navigation.canGoForward).toBe(false);
  expect(navigation.entries().map((entry) => entry.url)).toEqual(["http://localhost/", "http://localhost/b"]);
  await expect(navigation.traverseTo(a?.key ?? "").finished).rejects.toMatchObject({ name: "InvalidStateError" });
});

it("carries the exact reload info and POST data and retains state on reload", async () => {
  const navigation = listening();
  await navigation.navigate("/a", { state: { page: 2 } }).finished;
  const events: NavigateEvent[] = [];
  navigation.addEventListener("navigate", (event) => events.push(event));
  const info = {};
  await navigation.reload({ info }).finished;
  expect(events[0]?.info).toBe(info);
  expect(events[0]?.navigationType).toBe("reload");
  expect(navigation.currentEntry?.getState()).toEqual({ page: 2 });
  const data = new FormData();
  await navigation.submit("/save", data).finished;
  expect(events[1]?.formData).toBe(data);
  expect(events[1]?.hashChange).toBe(false);
});

it("keeps a copy of entry state, as a browser does, and gives each reader its own copy", async () => {
  const navigation = listening();
  const state = { count: 1 };
  const destinations: unknown[] = [];
  navigation.addEventListener("navigate", (event) => destinations.push(event.destination.getState()));
  await navigation.navigate("/a", { state }).finished;
  state.count = 2;
  expect(destinations[0]).toEqual({ count: 1 });
  expect(destinations[0]).not.toBe(state);
  const read = navigation.currentEntry?.getState() as { count: number };
  read.count = 5;
  expect(navigation.currentEntry?.getState()).toEqual({ count: 1 });
  await navigation.navigate("/b").finished;
  expect(navigation.entries()[1]?.getState()).toEqual({ count: 1 });
  const reloaded = { count: 3 };
  await navigation.reload({ state: reloaded }).finished;
  reloaded.count = 4;
  expect(navigation.currentEntry?.getState()).toEqual({ count: 3 });
});

it.each([
  ["navigate", (navigation: MemoryNavigation) => navigation.navigate("/a", { state: { fn: () => 1 } })],
  ["reload", (navigation: MemoryNavigation) => navigation.reload({ state: { id: Symbol("id") } })],
])("rejects state a browser cannot clone in %s before firing navigate", async (_name, call) => {
  const navigation = listening();
  const events: NavigateEvent[] = [];
  navigation.addEventListener("navigate", (event) => events.push(event));
  const result = call(navigation);
  await expect(result.committed).rejects.toMatchObject({ name: "DataCloneError" });
  await expect(result.finished).rejects.toMatchObject({ name: "DataCloneError" });
  expect(events).toEqual([]);
  expect(navigation.entries()).toHaveLength(1);
});

it("records document loads when no listener handles the navigation", () => {
  const navigation = createMemoryNavigation();
  navigation.navigate("/outside");
  navigation.reload();
  expect(navigation.documentLoads).toEqual(["http://localhost/outside", "http://localhost/"]);
});

it("rejects a programmatic submission to a matched route without an action", async () => {
  const navigation = createMemoryNavigation();
  const router = createRouter({ navigation, routes: [route("/"), route("/other")] });
  const stop = router.start();
  try {
    const result = navigation.submit("/other", new FormData());
    expect(navigation.documentLoads).toEqual(["http://localhost/other"]);
    await expect(result.finished).rejects.toBeInstanceOf(RouterError);
    await expect(result.finished).rejects.toMatchObject({ code: "router.method_not_allowed" });
    await expect(result.committed).rejects.toMatchObject({ code: "router.method_not_allowed" });
    expect(router.getState().location?.pathname).toBe("/");
  } finally {
    stop();
  }
});

it("leaves the native default intact for an unhandled POST from a form", () => {
  const navigation = createMemoryNavigation();
  const router = createRouter({ navigation, routes: [route("/"), route("/other")] });
  const stop = router.start();
  const error = vi.fn();
  navigation.addEventListener("navigateerror", error);
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/other";
  document.body.append(form);
  try {
    expect(form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))).toBe(true);
    expect(error).not.toHaveBeenCalled();
    expect(navigation.documentLoads).toEqual(["http://localhost/other"]);
  } finally {
    stop();
  }
});

it("follows clicks and submissions only inside the given element while listening", () => {
  const scope = document.createElement("section");
  const anchor = document.createElement("a");
  anchor.href = "/next";
  const form = document.createElement("form");
  form.action = "/save";
  document.body.append(scope, anchor, form);
  const navigation = createMemoryNavigation("/", { followLinks: scope });
  const urls: string[] = [];
  const follow = (event: NavigateEvent) => {
    urls.push(event.destination.url);
    event.intercept();
  };
  navigation.addEventListener("navigate", follow);
  const visit = () => {
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  };
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  visit();
  expect(urls).toEqual([]);
  scope.append(anchor, form);
  visit();
  expect(urls).toEqual(["http://localhost/next", "http://localhost/save"]);
  expect(navigation.currentEntry?.url).toBe("http://localhost/save");
  navigation.removeEventListener("navigate", follow);
  form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  expect(navigation.documentLoads).toEqual([]);
});

// Every URL here has an opaque origin, which serializes as "null", as a `tauri://localhost` page's does.
const OPAQUE_ELSEWHERE = [
  "mailto:someone@example.com",
  "tel:+15550100",
  "javascript:/void(0)",
  "data:text/html,hi",
  "tauri://elsewhere/notes",
  "file:///notes",
];
const OPAQUE_PAGE = "tauri://localhost/notes";

const followed = (page: string) => {
  const navigation = createMemoryNavigation(page, { followLinks: true });
  const urls: string[] = [];
  navigation.addEventListener("navigate", (event) => {
    urls.push(event.destination.url);
    if (event.canIntercept) {
      event.intercept();
    }
  });
  return { navigation, urls };
};

// Whether the navigation prevented the event, read after its listener and before jsdom acts on it.
const leftToBrowser = (target: EventTarget, event: Event): boolean => {
  let prevented = true;
  const record = (seen: Event) => {
    prevented = seen.defaultPrevented;
    seen.preventDefault();
  };
  window.addEventListener(event.type, record, { once: true });
  target.dispatchEvent(event);
  return !prevented;
};

it.each(OPAQUE_ELSEWHERE)("leaves a link to %s on a tauri://localhost page to the browser", (href) => {
  const { urls } = followed(OPAQUE_PAGE);
  const anchor = document.createElement("a");
  anchor.setAttribute("href", href);
  document.body.append(anchor);
  expect(leftToBrowser(anchor, new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(true);
  expect(urls).toEqual([]);
});

it.each(OPAQUE_ELSEWHERE)("leaves a form posting to %s on a tauri://localhost page to the browser", (action) => {
  const { urls } = followed(OPAQUE_PAGE);
  const form = document.createElement("form");
  form.setAttribute("action", action);
  document.body.append(form);
  expect(leftToBrowser(form, new SubmitEvent("submit", { bubbles: true, cancelable: true }))).toBe(true);
  expect(urls).toEqual([]);
});

it.each(OPAQUE_ELSEWHERE)("cannot intercept a navigation to %s from a tauri://localhost page", (url) => {
  const { navigation } = followed(OPAQUE_PAGE);
  const seen: boolean[] = [];
  navigation.addEventListener("navigate", (event) => seen.push(event.canIntercept));
  navigation.navigate(url);
  expect(seen).toEqual([false]);
  expect(navigation.currentEntry?.url).toBe(OPAQUE_PAGE);
});

// Both are blob: URLs with no host, but only the second has an opaque origin.
it.each([
  ["blob:https://app.test/id", "blob:null/other"],
  ["blob:null/other", "blob:https://app.test/id"],
])("cannot intercept a navigation from %s to %s", (page, url) => {
  const { navigation } = followed(page);
  const seen: boolean[] = [];
  navigation.addEventListener("navigate", (event) => seen.push(event.canIntercept));
  navigation.navigate(url);
  expect(seen).toEqual([false]);
  expect(navigation.currentEntry?.url).toBe(page);
});

// A link a web component renders in its shadow root, and the element a click lands on. The click reaches the
// document retargeted to the component, and only an open root shows the link in the event's path.
const shadowLink = (mode: ShadowRootMode, slotted: boolean): HTMLElement => {
  const host = document.createElement("div");
  const anchor = document.createElement("a");
  anchor.href = "/users/3";
  const label = document.createElement("span");
  anchor.append(slotted ? document.createElement("slot") : label);
  host.attachShadow({ mode }).append(anchor);
  if (slotted) {
    host.append(label);
  }
  document.body.append(host);
  return label;
};

it.each([
  ["inside an open shadow root", "open", false, true],
  ["in an open shadow root around the clicked slotted content", "open", true, true],
  ["inside a closed shadow root, which the document cannot see into", "closed", false, false],
] as const)("follows a link %s only when the click's path shows it", (_, mode, slotted, follows) => {
  const { urls } = followed("http://localhost/");
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
  expect(leftToBrowser(shadowLink(mode, slotted), click)).toBe(!follows);
  expect(urls).toEqual(follows ? ["http://localhost/users/3"] : []);
});

it("follows a link and a form inside a closed shadow root when followLinks is an element inside it", () => {
  const view = document.createElement("div");
  const anchor = document.createElement("a");
  anchor.href = "/users/3";
  const form = document.createElement("form");
  form.action = "/save";
  view.append(anchor, form);
  const host = document.createElement("div");
  host.attachShadow({ mode: "closed" }).append(view);
  document.body.append(host);
  const navigation = createMemoryNavigation("/", { followLinks: view });
  const urls: string[] = [];
  navigation.addEventListener("navigate", (event) => {
    urls.push(event.destination.url);
    event.intercept();
  });
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
  expect(leftToBrowser(anchor, click)).toBe(false);
  // A submission never leaves its shadow root, so only the return value shows it was taken.
  expect(form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }))).toBe(false);
  expect(urls).toEqual(["http://localhost/users/3", "http://localhost/save"]);
});

it("follows a link and intercepts a navigation within its own opaque origin", () => {
  const { navigation, urls } = followed(OPAQUE_PAGE);
  const anchor = document.createElement("a");
  anchor.setAttribute("href", "tauri://localhost/other");
  document.body.append(anchor);
  expect(leftToBrowser(anchor, new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(false);
  expect(urls).toEqual(["tauri://localhost/other"]);
  expect(navigation.currentEntry?.url).toBe("tauri://localhost/other");
});

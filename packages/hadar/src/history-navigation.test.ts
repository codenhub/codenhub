// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { codecOf } from "./internal";
import type { RouterNavigation } from "./types";

const slot = "hadar";
const fresh = async (hash = false) => {
  vi.resetModules();
  const { createHistoryNavigation } = await import("./history-navigation");
  return createHistoryNavigation({ hash });
};

const detach: (() => void)[] = [];
const listen = (
  navigation: RouterNavigation,
  listener: (event: NavigateEvent) => void = (event) => event.intercept(),
) => {
  navigation.addEventListener("navigate", listener);
  const stop = () => navigation.removeEventListener("navigate", listener);
  detach.push(stop);
  return stop;
};

beforeEach(() => {
  window.sessionStorage.clear();
  history.replaceState({ other: 42 }, "", "/");
  history.scrollRestoration = "auto";
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  for (const stop of detach.splice(0)) {
    stop();
  }
  document.body.replaceChildren();
  document.querySelector("base")?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// jsdom has no synchronous history traversal. Deliver the browser's already committed entry and event together.
const snapshot = () => ({ url: location.href, state: history.state as unknown });
const pop = ({ url, state }: ReturnType<typeof snapshot>) => {
  history.replaceState(state, "", url);
  window.dispatchEvent(new PopStateEvent("popstate", { state }));
};

it("seeds and persists keys, ids and state alongside foreign fields, writing once per commit", async () => {
  const navigation = await fresh();
  const first = navigation.currentEntry;
  expect(history.state).toMatchObject({ other: 42, [slot]: { key: first?.key, id: first?.id, index: 0 } });
  listen(navigation);
  const push = vi.spyOn(history, "pushState");
  const replace = vi.spyOn(history, "replaceState");
  await navigation.navigate("/a", { state: { tab: 1 } }).finished;
  const second = navigation.currentEntry;
  expect(history.state).toMatchObject({ [slot]: { key: second?.key, id: second?.id, index: 1, state: { tab: 1 } } });
  expect(second?.key).not.toBe(first?.key);
  await navigation.navigate("/a", { state: { tab: 2 } }).finished;
  expect(navigation.currentEntry?.key).toBe(second?.key);
  expect(navigation.currentEntry?.id).not.toBe(second?.id);
  expect(push).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledTimes(1);
  const restored = await fresh();
  expect(restored.entries().map((entry) => entry.id)).toEqual(navigation.entries().map((entry) => entry.id));
  expect(restored.currentEntry?.getState()).toEqual({ tab: 2 });
});

it("keeps another script's history.state on the entry it replaces, not on a new entry it pushes", async () => {
  const navigation = await fresh();
  listen(navigation);
  await navigation.navigate("/a").finished;
  expect(history.state).not.toHaveProperty("other");
  history.replaceState({ ...history.state, other: 43 }, "");
  await navigation.navigate("/b", { history: "replace" }).finished;
  expect(history.state).toMatchObject({ other: 43 });
});

it("starts from the current entry when storage disagrees or throws", async () => {
  const navigation = await fresh();
  listen(navigation);
  await navigation.navigate("/joined").finished;
  const current = snapshot();
  history.replaceState(null, "", "/foreign");
  expect((await fresh()).entries()).toHaveLength(1);
  history.replaceState(current.state, "", current.url);
  expect((await fresh()).entries()).toHaveLength(1);
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new Error("unavailable");
  });
  const isolated = await fresh();
  expect(isolated.currentEntry?.key).toBe(navigation.currentEntry?.key);
  expect(isolated.canGoBack).toBe(false);
  listen(isolated);
  await isolated.navigate("/next").finished;
  expect(isolated.canGoBack).toBe(true);
});

it("keeps the entry list on failed writes", async () => {
  const navigation = await fresh();
  listen(navigation);
  const before = navigation.currentEntry;
  vi.spyOn(history, "pushState").mockImplementationOnce(() => {
    throw new DOMException("clone", "DataCloneError");
  });
  const result = navigation.navigate("/failed");
  await expect(result.committed).rejects.toMatchObject({ name: "DataCloneError" });
  await expect(result.finished).rejects.toMatchObject({ name: "DataCloneError" });
  expect(navigation.entries().map((entry) => entry.key)).toEqual([before?.key]);
});

it("keeps a requested traversal pending until its own pop and adopts unhandled moves in place", async () => {
  const navigation = await fresh();
  const home = snapshot();
  const stop = listen(navigation);
  await navigation.navigate("/next").finished;
  const next = snapshot();
  stop();
  const events: NavigateEvent[] = [];
  const changes: NavigationCurrentEntryChangeEvent[] = [];
  listen(navigation, (event) => events.push(event));
  navigation.addEventListener("currententrychange", (event) => changes.push(event));
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const info = {};
  const back = navigation.back({ info });
  expect(go).toHaveBeenCalledWith(-1);
  expect(events).toHaveLength(0);
  pop(home);
  await back.finished;
  expect(events[0]?.info).toBe(info);
  expect(events[0]?.destination).toMatchObject({ index: 0, sameDocument: true });
  expect(changes[0]?.from.index).toBe(1);
  expect(navigation.currentEntry?.index).toBe(0);
  pop(next);
  expect(events[1]?.destination.index).toBe(1);
  expect(events[1]?.userInitiated).toBe(true);
  expect(navigation.entries()).toHaveLength(2);
  await navigation.traverseTo(navigation.currentEntry?.key ?? "").finished;
  await expect(navigation.forward().finished).rejects.toMatchObject({ name: "InvalidStateError" });
  expect(go).toHaveBeenCalledTimes(1);
});

it("reverses a prevented pop, consumes only its echo and waits to replay with the exact bypass", async () => {
  const navigation = await fresh();
  const home = snapshot();
  const stop = listen(navigation);
  await navigation.navigate("/next").finished;
  const next = snapshot();
  stop();
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const events: NavigateEvent[] = [];
  const bypass = {};
  listen(navigation, (event) => {
    events.push(event);
    if (event.info !== bypass) {
      event.preventDefault();
    } else {
      event.intercept();
    }
  });
  const first = navigation.back();
  pop(home);
  const replay = navigation.back({ info: bypass });
  await expect(first.finished).rejects.toMatchObject({ name: "AbortError" });
  expect(navigation.currentEntry?.index).toBe(1);
  expect(go.mock.calls).toEqual([[-1], [1]]);
  pop(next);
  expect(events).toHaveLength(1);
  expect(go.mock.calls).toEqual([[-1], [1], [-1]]);
  pop(home);
  await replay.finished;
  expect(events[1]?.info).toBe(bypass);
  expect(navigation.currentEntry?.index).toBe(0);
});

it("reconciles a second Back during restoration and never gives it a queued replay's info", async () => {
  const navigation = await fresh();
  const home = snapshot();
  const stop = listen(navigation);
  await navigation.navigate("/a").finished;
  const a = snapshot();
  await navigation.navigate("/b").finished;
  stop();
  vi.spyOn(history, "go").mockImplementation(() => {});
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    if (events.length === 1) {
      event.preventDefault();
    }
  });
  pop(a);
  const replay = navigation.back({ info: {} });
  pop(home);
  await expect(replay.finished).rejects.toMatchObject({ name: "AbortError" });
  expect(events[1]?.info).toBeUndefined();
  expect(navigation.currentEntry?.index).toBe(0);
});

it("assigns a key to a foreign entry without guessing direction or consuming a pending traversal", async () => {
  const navigation = await fresh();
  listen(navigation);
  await navigation.navigate("/known").finished;
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => events.push(event));
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const move = navigation.back({ info: {} });
  pop({ state: { other: true }, url: "/foreign" });
  await expect(move.committed).rejects.toMatchObject({ name: "AbortError" });
  expect(history.state).toMatchObject({ other: true, [slot]: { key: navigation.currentEntry?.key } });
  expect(events[0]?.cancelable).toBe(false);
  expect(events[0]?.destination.index).toBe(-1);
  expect(events[0]?.info).toBeUndefined();
  expect(navigation.canGoBack).toBe(false);
  expect(go).toHaveBeenCalledTimes(1);
});

it("does not guess a delta across a third-party pushState", async () => {
  const navigation = await fresh();
  listen(navigation);
  await navigation.navigate("/known").finished;
  history.pushState({ foreign: true }, "", "/outside");
  await navigation.navigate("/next").finished;
  expect(navigation.entries().map((entry) => entry.url)).toEqual([
    location.origin + "/outside",
    location.origin + "/next",
  ]);
});

it("owns scroll restoration while active and reconciles a persisted pageshow only once", async () => {
  const navigation = await fresh();
  expect(history.scrollRestoration).toBe("auto");
  const home = snapshot();
  const stop = listen(navigation);
  expect(history.scrollRestoration).toBe("manual");
  await navigation.navigate("/next").finished;
  const changes = vi.fn();
  navigation.addEventListener("currententrychange", changes);
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  history.replaceState(home.state, "", home.url);
  history.scrollRestoration = "auto";
  vi.mocked(window.scrollTo).mockClear();
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  pop(home);
  await Promise.resolve();
  expect(navigation.currentEntry?.index).toBe(0);
  expect(history.scrollRestoration).toBe("manual");
  expect(changes).toHaveBeenCalledTimes(1);
  expect(window.scrollTo).not.toHaveBeenCalled();
  stop();
  expect(history.scrollRestoration).toBe("auto");
});

it("restores the scroll restoration the tab had before the router first set it, after a reload too", async () => {
  listen(await fresh())();
  // A reload keeps the value the router set on the entry.
  history.scrollRestoration = "manual";
  const stop = listen(await fresh());
  expect(history.scrollRestoration).toBe("manual");
  stop();
  expect(history.scrollRestoration).toBe("auto");
});

it("restores an app's own manual scroll restoration", async () => {
  history.scrollRestoration = "manual";
  listen(await fresh())();
  expect(history.scrollRestoration).toBe("manual");
});

const click = (anchor: Element, init: MouseEventInit = {}) => {
  let prevented = false;
  window.addEventListener(
    "click",
    (event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    },
    { once: true },
  );
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
  return prevented;
};

it("prevents clicks only on interception or cancellation and skips native link behaviors", async () => {
  const navigation = await fresh();
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    if (event.destination.url.endsWith("/inside")) {
      event.intercept();
    }
    if (event.destination.url.endsWith("/held")) {
      event.preventDefault();
    }
  });
  const anchor = document.createElement("a");
  anchor.href = "/outside";
  document.body.append(anchor);
  expect(click(anchor)).toBe(false);
  anchor.href = "/held";
  expect(click(anchor)).toBe(true);
  anchor.href = "/inside";
  expect(click(anchor)).toBe(true);
  expect(events[2]?.userInitiated).toBe(true);
  expect(click(anchor, { ctrlKey: true })).toBe(false);
  anchor.download = "file";
  expect(click(anchor)).toBe(false);
  anchor.removeAttribute("download");
  anchor.target = "_blank";
  expect(click(anchor)).toBe(false);
  anchor.target = "";
  anchor.href = "https://elsewhere.test/";
  expect(click(anchor)).toBe(false);
  expect(events).toHaveLength(3);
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
] as const)("follows a link %s only when the click's path shows it", async (_, mode, slotted, followed) => {
  const navigation = await fresh();
  const urls: string[] = [];
  listen(navigation, (event) => {
    urls.push(event.destination.url);
    event.intercept();
  });
  expect(click(shadowLink(mode, slotted), { composed: true })).toBe(followed);
  expect(urls).toEqual(followed ? [location.origin + "/users/3"] : []);
});

const submit = (form: HTMLFormElement, submitter: HTMLElement | null = null) =>
  !form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter }));

it("resolves submitter overrides, replaces the GET query in order, and sends only POST data", async () => {
  const navigation = await fresh();
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    if (!event.destination.url.endsWith("/declined")) {
      event.intercept();
    }
  });
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/declined";
  form.innerHTML =
    '<input name="q" value="a b"><input name="q" value="c"><input name="f" type="file"><button name="find" value="yes" formmethod="get" formaction="/search?old=1#results"></button><button name="save" value="yes" formaction="/store" formenctype="multipart/form-data"></button>';
  document.body.append(form);
  const [find, save] = form.querySelectorAll("button");
  expect(submit(form, find)).toBe(true);
  expect(events[0]?.destination.url).toBe(location.origin + "/search?q=a+b&q=c&f=&find=yes#results");
  expect(events[0]?.formData).toBeNull();
  expect(submit(form, save)).toBe(true);
  expect(events[1]?.destination.url).toBe(location.origin + "/store");
  expect(events[1]?.formData?.getAll("save")).toEqual(["yes"]);
  expect(events[1]?.formData?.has("find")).toBe(false);
  expect(submit(form)).toBe(false);
  expect(events).toHaveLength(3);
});

it("honors the document target, empty action, dialog and external actions", async () => {
  const navigation = await fresh();
  const base = document.createElement("base");
  base.target = "_blank";
  base.href = "/base/";
  document.head.append(base);
  const form = document.createElement("form");
  form.method = "post";
  form.setAttribute("action", "");
  document.body.append(form);
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    event.intercept();
  });
  expect(submit(form)).toBe(false);
  form.target = "_self";
  expect(submit(form)).toBe(true);
  expect(events[0]?.destination.url).toBe(location.origin + "/");
  expect(events[0]?.formData).toBeInstanceOf(FormData);
  form.method = "dialog";
  expect(submit(form)).toBe(false);
  form.method = "get";
  form.action = "https://elsewhere.test/";
  expect(submit(form)).toBe(false);
  expect(events).toHaveLength(1);
});

it("restores scroll by outgoing key on Back and honors manual scroll and focus", async () => {
  const navigation = await fresh();
  const home = snapshot();
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  vi.spyOn(window, "scrollY", "get").mockReturnValue(123);
  const stop = listen(navigation, (event) => event.intercept({ scroll: "manual", focusReset: "manual" }));
  await navigation.navigate("/next").finished;
  expect(window.scrollTo).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
  stop();
  listen(navigation);
  vi.spyOn(history, "go").mockImplementation(() => {});
  const back = navigation.back();
  pop(home);
  await back.finished;
  expect(window.scrollTo).toHaveBeenCalledWith(0, 123);
  expect(document.activeElement).toBe(document.body);
});

it.each(["available", "removed", "disabled"])(
  "restores scroll and hands focus back to an %s opener when possible",
  async (state) => {
    const navigation = await fresh();
    const { createRouter, route } = await import("./router");
    const router = createRouter({ routes: [route("/"), route("/photo")], navigation });
    detach.push(router.start());
    const home = snapshot();
    const opener = document.createElement("button");
    const close = document.createElement("button");
    const fallback = document.createElement("input");
    fallback.autofocus = true;
    document.body.append(opener, close, fallback);
    opener.focus();
    vi.spyOn(window, "scrollY", "get").mockReturnValue(123);
    await router.navigate("/photo", { background: true });
    close.focus();
    if (state === "removed") {
      opener.remove();
    }
    opener.disabled = state === "disabled";
    vi.spyOn(history, "go").mockImplementation(() => {});
    const back = navigation.back();
    pop(home);
    await back.finished;
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 123);
    expect(document.activeElement).toBe(state === "available" ? opener : fallback);
  },
);

it("forgets scroll positions for forward entries discarded by a push", async () => {
  const navigation = await fresh();
  listen(navigation);
  const home = snapshot();
  await navigation.navigate("/discarded").finished;
  const discarded = navigation.currentEntry?.key;
  pop(home);
  const stored = () => window.sessionStorage.getItem(`${slot}.scroll.${discarded}`);
  expect(stored()).not.toBeNull();
  await navigation.navigate("/new").finished;
  expect(stored()).toBeNull();
});

it("keeps the newest 100 entries, forgetting the scroll positions of older ones, and finds them after a reload", async () => {
  const navigation = await fresh();
  listen(navigation);
  const keys = [navigation.currentEntry?.key];
  let previous = snapshot();
  for (let page = 1; page <= 104; page += 1) {
    previous = snapshot();
    // oxlint-disable-next-line no-await-in-loop -- Each navigation follows the one before.
    await navigation.navigate(`/${page}`).finished;
    keys.push(navigation.currentEntry?.key);
  }
  const kept = keys.slice(-100);
  expect(navigation.entries().map((entry) => entry.key)).toEqual(kept);
  expect(navigation.currentEntry?.index).toBe(99);
  expect((JSON.parse(window.sessionStorage.getItem(slot) ?? "[]") as unknown[]).length).toBe(100);
  for (const key of keys.slice(0, 5)) {
    expect(window.sessionStorage.getItem(`${slot}.scroll.${key}`)).toBeNull();
  }
  expect(window.sessionStorage.getItem(`${slot}.scroll.${keys[5]}`)).not.toBeNull();

  const backs: NavigateEvent[] = [];
  listen(navigation, (event) => backs.push(event));
  pop(previous);
  expect(backs[0]?.cancelable).toBe(true);
  expect(navigation.currentEntry?.key).toBe(kept[98]);
  expect(navigation.entries()).toHaveLength(100);

  const reloaded = await fresh();
  expect(reloaded.entries().map((entry) => entry.key)).toEqual(kept);
  expect(reloaded.currentEntry?.key).toBe(kept[98]);
});

it("scrolls once on early request and preserves focus moved by the adapter", async () => {
  const navigation = await fresh();
  const input = document.createElement("input");
  document.body.append(input);
  listen(navigation, (event) =>
    event.intercept({
      handler: async () => {
        event.scroll();
        input.focus();
      },
    }),
  );
  await navigation.navigate("/next").finished;
  expect(window.scrollTo).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(input);
});

it("ignores a superseded handler's late focus and scroll work", async () => {
  const navigation = await fresh();
  const task = Promise.withResolvers<void>();
  const stop = listen(navigation, (event) => event.intercept({ handler: () => task.promise }));
  const slow = navigation.navigate("/slow");
  stop();
  listen(navigation, (event) => event.intercept({ scroll: "manual", focusReset: "manual" }));
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  await navigation.navigate("/fast").finished;
  await expect(slow.finished).rejects.toMatchObject({ name: "AbortError" });
  task.resolve();
  await task.promise;
  await Promise.resolve();
  expect(window.scrollTo).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
});

it("decodes the virtual path, query and fragment only for the hosting document", async () => {
  history.replaceState(null, "", "/host?outer=1#/users?tab=a#bio");
  const navigation = await fresh(true);
  const codec = codecOf(navigation, location.href);
  expect(navigation.currentEntry?.url).toBe(location.origin + "/users?tab=a#bio");
  expect(codec.toHref(new URL("/users?tab=b#bio", location.href))).toBe("#/users?tab=b#bio");
  expect(codec.fromHref("#section")?.href).toBe(location.origin + "/users?tab=a#section");
  expect(codec.fromHref("/host?outer=1#/next")?.pathname).toBe("/next");
  expect(codec.fromHref("/other#/next")).toBeNull();
  expect(codec.fromHref("/host?outer=2#/next")).toBeNull();
  expect(codec.fromHref("#//elsewhere.test/")?.origin).toBe(location.origin);
});

it("keeps the app query and scrolls to a decoded bare section in hash mode", async () => {
  history.replaceState(null, "", "/host?outer=1#/users?tab=a");
  const navigation = await fresh(true);
  const anchor = document.createElement("a");
  anchor.href = "#a%20b";
  anchor.id = "a b";
  anchor.scrollIntoView = vi.fn();
  document.body.append(anchor);
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => events.push(event));
  expect(click(anchor)).toBe(true);
  await Promise.resolve();
  expect(location.hash).toBe("#/users?tab=a#a%20b");
  expect(events[0]?.hashChange).toBe(true);
  expect(anchor.scrollIntoView).toHaveBeenCalledTimes(1);
});

it("adopts a typed hash once and deduplicates paired popstate and hashchange on Back", async () => {
  history.replaceState(null, "", "/host#/users");
  const navigation = await fresh(true);
  const home = snapshot();
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    event.intercept();
  });
  history.pushState(null, "", "#/settings");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(events[0]?.navigationType).toBe("push");
  expect(events[0]?.hashChange).toBe(false);
  expect(navigation.entries()).toHaveLength(2);
  pop(home);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(events.map((event) => event.navigationType)).toEqual(["push", "traverse"]);
  expect(navigation.currentEntry?.url).toBe(location.origin + "/users");
});

it("submits a GET into the app query without changing the host query", async () => {
  history.replaceState(null, "", "/host?outer=1#/users");
  const navigation = await fresh(true);
  listen(navigation);
  const form = document.createElement("form");
  form.action = "#/find?old=1#result";
  form.innerHTML = '<input name="q" value="a">';
  document.body.append(form);
  expect(submit(form)).toBe(true);
  expect(location.search).toBe("?outer=1");
  expect(location.hash).toBe("#/find?q=a#result");
});

it.each([
  ["null", "Firefox"],
  ["file://", "Chromium and WebKit"],
])(
  "uses a virtual origin for file documents whose origin reads %j (%s) and refuses a different file",
  async (origin) => {
    const url = new URL("file:///app/index.html?host=1#/a?tab=1#b");
    const file = {
      href: url.href,
      origin,
      protocol: url.protocol,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
    };
    vi.stubGlobal("window", {
      location: file,
      history: { state: null, replaceState: vi.fn() },
      document: { baseURI: file.href },
    });
    const navigation = await fresh(true);
    const codec = codecOf(navigation, file.href);
    expect(navigation.currentEntry?.url).toBe("http://router.invalid/a?tab=1#b");
    expect(codec.fromHref("#/next")?.href).toBe("http://router.invalid/next");
    expect(codec.fromHref("file:///other/index.html?host=1#/next")).toBeNull();
  },
);

it.each(["javascript:/void(0)", "mailto:someone@example.com", "tauri://elsewhere/notes"])(
  "does not restore a saved entry list holding %s on a file page, though both origins read null",
  async (foreign) => {
    const page = "file:///app/index.html";
    const meta = { key: "k1", id: "i1", index: 1, state: null };
    const saved = [
      { key: "k0", id: "i0", url: foreign, state: null },
      { key: "k1", id: "i1", url: page, state: null },
    ];
    const file = new URL(page);
    vi.stubGlobal("window", {
      location: { href: page, origin: "null", protocol: file.protocol, pathname: file.pathname, search: "", hash: "" },
      history: { state: { [slot]: meta }, replaceState: vi.fn() },
      sessionStorage: { getItem: (key: string) => (key === slot ? JSON.stringify(saved) : null) },
      document: { baseURI: page },
    });
    const navigation = await fresh();
    expect(navigation.entries().map((entry) => entry.url)).toEqual([page]);
  },
);

it("shares a document instance and rejects incompatible options or a missing browser", async () => {
  const navigation = await fresh();
  const { createHistoryNavigation } = await import("./history-navigation");
  expect(createHistoryNavigation()).toBe(navigation);
  expect(() => createHistoryNavigation({ hash: true })).toThrow(
    expect.objectContaining({ code: "router.no_navigation" }),
  );
  vi.stubGlobal("window", undefined);
  expect(() => createHistoryNavigation()).toThrow(expect.objectContaining({ code: "router.no_navigation" }));
});

it("does not treat a blocked hash traversal's paired hashchange as another Back", async () => {
  history.replaceState(null, "", "/host#/home");
  const navigation = await fresh(true);
  const home = snapshot();
  const stop = listen(navigation);
  await navigation.navigate("/next").finished;
  const next = snapshot();
  stop();
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    event.preventDefault();
  });
  pop(home);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  pop(next);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(events).toHaveLength(1);
  expect(go.mock.calls).toEqual([[1]]);
});

it("queues even a replay requested synchronously by a blocker", async () => {
  const navigation = await fresh();
  const home = snapshot();
  const stop = listen(navigation);
  await navigation.navigate("/next").finished;
  const next = snapshot();
  stop();
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const bypass = {};
  const seen: unknown[] = [];
  let replay: NavigationResult | undefined;
  listen(navigation, (event) => {
    seen.push(event.info);
    if (event.info !== bypass) {
      event.preventDefault();
      replay = navigation.traverseTo(event.destination.key, { info: bypass });
    } else {
      event.intercept();
    }
  });
  pop(home);
  expect(go.mock.calls).toEqual([[1]]);
  pop(next);
  expect(go.mock.calls).toEqual([[1], [-1]]);
  pop(home);
  await replay?.finished;
  expect(seen).toEqual([undefined, bypass]);
  expect(navigation.currentEntry?.index).toBe(0);
});

it("aborts an outstanding traversal on a new push even before popstate", async () => {
  const navigation = await fresh();
  listen(navigation);
  await navigation.navigate("/next").finished;
  vi.spyOn(history, "go").mockImplementation(() => {});
  const back = navigation.back();
  await navigation.navigate("/new").finished;
  await expect(back.finished).rejects.toMatchObject({ name: "AbortError" });
});

it("leaves native section scrolling to the browser and observes only one commit", async () => {
  const navigation = await fresh();
  const events: NavigateEvent[] = [];
  const changes = vi.fn();
  listen(navigation, (event) => events.push(event));
  navigation.addEventListener("currententrychange", changes);
  const section = document.createElement("a");
  section.href = "#bio";
  document.body.append(section);
  expect(click(section)).toBe(false);
  pop({ url: "/#bio", state: null });
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(events.map((event) => event.hashChange)).toEqual([true]);
  expect(changes).toHaveBeenCalledTimes(1);
  expect(window.scrollTo).not.toHaveBeenCalled();
});

it("restores the last pagehide position after a bfcache reconciliation", async () => {
  const navigation = await fresh();
  const home = snapshot();
  listen(navigation);
  await navigation.navigate("/second").finished;
  const second = snapshot();
  const y = vi.spyOn(window, "scrollY", "get").mockReturnValue(123);
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  y.mockReturnValue(456);
  history.replaceState(home.state, "", home.url);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  pop(home);
  await Promise.resolve();
  pop(second);
  await Promise.resolve();
  expect(window.scrollTo).toHaveBeenLastCalledWith(0, 123);
});

// Leaves the document as the browser would before loading it again, and returns the scroll the new document should
// start with. The fallback's manual scroll restoration stays on every entry it wrote, so the browser restores none.
const leaveFor: Record<string, () => Promise<[number, number][]>> = {
  "a reload": async () => {
    const navigation = await fresh();
    const stop = listen(navigation);
    await navigation.navigate("/list").finished;
    vi.spyOn(window, "scrollY", "get").mockReturnValue(456);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
    stop();
    return [[0, 456]];
  },
  "a Back that loads the document again": async () => {
    const navigation = await fresh();
    const stop = listen(navigation);
    await navigation.navigate("/list").finished;
    const list = snapshot();
    vi.spyOn(window, "scrollY", "get").mockReturnValue(123);
    await navigation.navigate("/users/3").finished;
    vi.spyOn(window, "scrollY", "get").mockReturnValue(456);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
    stop();
    history.replaceState(list.state, "", list.url);
    return [[0, 123]];
  },
  "a new entry at the same URL, as when the address is typed": async () => {
    const navigation = await fresh();
    const stop = listen(navigation);
    await navigation.navigate("/list").finished;
    vi.spyOn(window, "scrollY", "get").mockReturnValue(456);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
    stop();
    history.pushState(null, "", "/list");
    return [];
  },
};

it.each(Object.keys(leaveFor))("starts at the saved scroll position of its entry after %s", async (way) => {
  const expected = await leaveFor[way]?.();
  vi.spyOn(window, "scrollY", "get").mockReturnValue(0);
  const loaded = await fresh();
  vi.mocked(window.scrollTo).mockClear();
  listen(loaded);
  expect(vi.mocked(window.scrollTo).mock.calls).toEqual(expected);
});

it("restores the position of a loaded entry only on its first start in the document", async () => {
  await leaveFor["a reload"]?.();
  const loaded = await fresh();
  listen(loaded)();
  vi.mocked(window.scrollTo).mockClear();
  listen(loaded);
  expect(window.scrollTo).not.toHaveBeenCalled();
});

it("works in older webviews without Promise.withResolvers or URL.canParse", async () => {
  const navigation = await fresh();
  listen(navigation);
  vi.resetModules();
  const { createHistoryNavigation } = await import("./history-navigation");
  class LegacyPromise<T> extends Promise<T> {}
  class LegacyURL extends URL {}
  Object.defineProperty(LegacyPromise, "withResolvers", { value: undefined });
  Object.defineProperty(LegacyURL, "canParse", { value: undefined });
  vi.stubGlobal("Promise", LegacyPromise);
  vi.stubGlobal("URL", LegacyURL);
  await navigation.navigate("/legacy").finished;
  expect(createHistoryNavigation().currentEntry?.url).toBe(location.href);
});

it("reconciles the mirror when a persisted page returns to the same entry", async () => {
  const navigation = await fresh();
  const home = snapshot();
  listen(navigation);
  await navigation.navigate("/a").finished;
  pop(home);
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  const restored = await fresh();
  const detachRestored = listen(restored);
  await restored.navigate("/b").finished;
  const latest = restored.currentEntry?.key;
  detachRestored();
  history.replaceState(home.state, "", home.url);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  expect(navigation.entries().at(-1)?.key).toBe(latest);
});

it("keeps its own entries when the back-forward cache returns it after another app on the origin saved its list", async () => {
  const navigation = await fresh();
  listen(navigation);
  await navigation.navigate("/app/users").finished;
  const users = snapshot();
  const own = navigation.entries().map((entry) => entry.key);
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  // The other app's document: a new entry without state, as after following a plain link.
  history.pushState(null, "", "/admin");
  const admin = await fresh();
  const stopAdmin = listen(admin);
  await admin.navigate("/admin/roles").finished;
  stopAdmin();
  history.replaceState(users.state, "", users.url);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  expect(navigation.entries().map((entry) => entry.key)).toEqual(own);
  expect(navigation.currentEntry?.index).toBe(1);
  expect((await fresh()).entries().map((entry) => entry.key)).toEqual(own);
});

it.each([
  ["no event, as in Firefox", false],
  ["a popstate matching the current entry, as in Chromium and WebKit", true],
])("does not await a section link to the current URL, which fires %s", async (_, fires) => {
  const navigation = await fresh();
  const events: NavigateEvent[] = [];
  listen(navigation, (event) => {
    events.push(event);
    if (!event.hashChange) {
      event.intercept();
    }
  });
  const section = document.createElement("a");
  section.href = "#bio";
  document.body.append(section);
  click(section);
  pop({ url: "/#bio", state: null });
  const bio = snapshot();
  click(section);
  if (fires) {
    pop(bio);
  }
  await navigation.navigate("/next").finished;
  pop(bio);
  expect(events.at(-1)?.navigationType).toBe("traverse");
  expect(navigation.entries().map((entry) => entry.url)).toEqual([
    "http://localhost:3000/",
    "http://localhost:3000/#bio",
    "http://localhost:3000/next",
  ]);
});

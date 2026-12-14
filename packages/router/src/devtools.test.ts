// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { mountDevtools } from "./devtools";
import { createInspector, type InspectEventInit, type SlotInfo } from "./inspect";
import type { AnyRouter, RouterListener, RouterState } from "./types";

// A router stand-in that only has what the panel uses, driven by synthetic events through the real emitter.
interface Fake {
  readonly router: AnyRouter;
  readonly inspector: ReturnType<typeof createInspector>;
  readonly stateListeners: Set<RouterListener>;
  emit(event: InspectEventInit): void;
  setState(state: RouterState): void;
}

const url = (href: string): URL => new URL(href, "http://localhost");

const location = (href: string): NonNullable<RouterState["location"]> => {
  const u = url(href);
  return { url: u, pathname: u.pathname, searchParams: u.searchParams, hash: u.hash, state: undefined, key: "k" };
};

const match = (pattern: string, params: Record<string, unknown> = {}): RouterState["matches"][number] =>
  ({ route: {}, pattern, params, search: {}, data: undefined, action: undefined }) as never;

const state = (overrides: Partial<RouterState> = {}): RouterState => ({
  location: location("/users/42?tab=posts#bio"),
  matches: [match("/users", {}), match("/users/:id", { id: "42" })],
  pending: null,
  background: null,
  blocked: null,
  ...overrides,
});

const slot = (overrides: Partial<SlotInfo> = {}): SlotInfo => ({
  slot: 1,
  level: 2,
  pattern: "/users/:id",
  page: "/users/42",
  where: "screen",
  status: "fulfilled",
  age: 120,
  key: null,
  ...overrides,
});

const fake = (initial: Partial<{ state: RouterState; slots: SlotInfo[]; snapshot: boolean }> = {}): Fake => {
  const inspector = createInspector();
  const stateListeners = new Set<RouterListener>();
  let current = initial.state ?? state();
  const router = {
    inspect(listener: Parameters<AnyRouter["inspect"]>[0]) {
      const remove = inspector.add(listener);
      if (initial.snapshot !== false) {
        inspector.emit({
          navigation: 0,
          type: "snapshot",
          state: current,
          slots: initial.slots ?? [],
          guards: [],
        });
      }
      return remove;
    },
    subscribe(listener: RouterListener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    getState: () => current,
  } as unknown as AnyRouter;
  return {
    router,
    inspector,
    stateListeners,
    emit: (event) => inspector.emit(event),
    setState(next) {
      current = next;
      for (const listener of Array.from(stateListeners)) {
        void listener(next);
      }
    },
  };
};

const cleanups: (() => void)[] = [];
const mount = (f: Fake, options: Parameters<typeof mountDevtools>[1] = {}) => {
  const target = options.target ?? document.body;
  const unmount = mountDevtools(f.router, { open: true, ...options });
  cleanups.push(unmount);
  const host = Array.from(target.children).at(-1) as HTMLElement;
  const root = host.shadowRoot as ShadowRoot;
  const q = <T extends HTMLElement>(selector: string): T => root.querySelector(selector) as T;
  return {
    host,
    root,
    unmount,
    q,
    toggle: () => q<HTMLButtonElement>('[data-part="toggle"]'),
    panel: () => q<HTMLElement>('[data-part="panel"]'),
    text: (part: string) => q(`[data-part="${part}"]`).textContent ?? "",
    rows: () => Array.from(root.querySelectorAll<HTMLElement>('[data-part="log"] li')),
    visibleRows: () => Array.from(root.querySelectorAll<HTMLElement>('[data-part="log"] li')).filter((r) => !r.hidden),
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("mounting", () => {
  it("mounts one host in a shadow root at the target, leaving no panel node in the document", () => {
    const target = document.createElement("main");
    document.body.append(target);
    const f = fake();
    const view = mount(f, { target });

    expect(view.host.parentElement).toBe(target);
    expect(view.host.shadowRoot).not.toBeNull();
    expect(view.host.children).toHaveLength(0);
    expect(document.querySelector('[data-part="panel"]')).toBeNull();
    expect(view.panel()).not.toBeNull();
  });

  it("defaults the target to document.body", () => {
    const f = fake();
    const view = mount(f);
    expect(view.host.parentElement).toBe(document.body);
  });

  it("is collapsed by default and opens from a labelled toggle that says what it controls", () => {
    const f = fake();
    const unmount = mountDevtools(f.router);
    cleanups.push(unmount);
    const root = (document.body.lastElementChild as HTMLElement).shadowRoot as ShadowRoot;
    const toggle = root.querySelector<HTMLButtonElement>('[data-part="toggle"]') as HTMLButtonElement;
    const panel = root.querySelector<HTMLElement>('[data-part="panel"]') as HTMLElement;

    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.hidden).toBe(true);

    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);

    toggle.click();
    expect(panel.hidden).toBe(true);
  });

  it("starts opened with `open: true`", () => {
    const view = mount(fake());
    expect(view.panel().hidden).toBe(false);
    expect(view.toggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("closes on Escape and returns focus to the toggle", () => {
    const view = mount(fake());
    const close = view.q<HTMLButtonElement>('[data-part="close"]');
    close.focus();
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));

    expect(view.panel().hidden).toBe(true);
    expect(view.root.activeElement).toBe(view.toggle());
  });

  it("has a labelled panel region, and a close button", () => {
    const view = mount(fake());
    expect(view.panel().getAttribute("role")).toBe("region");
    expect(view.panel().getAttribute("aria-label")).toBe("Router devtools");
    view.q<HTMLButtonElement>('[data-part="close"]').click();
    expect(view.panel().hidden).toBe(true);
  });

  it("has collapsible sections that are native disclosure widgets", () => {
    const view = mount(fake());
    const sections = Array.from(view.root.querySelectorAll<HTMLDetailsElement>("details[data-section]"));
    expect(sections.map((s) => s.dataset.section)).toEqual(["state", "guards", "cache", "log"]);
    for (const section of sections) {
      expect(section.querySelector("summary")).not.toBeNull();
      expect(section.open).toBe(true);
    }
  });

  it("makes the scrolling log reachable and labelled for keyboard users", () => {
    const view = mount(fake());
    const log = view.q<HTMLElement>('[data-part="log-scroll"]');
    expect(log.tabIndex).toBe(0);
    expect(log.getAttribute("aria-label")).toBe("Event log");
  });
});

describe("state", () => {
  it("shows the snapshot's location, search, matches with params, and none for the rest", () => {
    const view = mount(fake({ state: state() }));
    const text = view.text("state-body");

    expect(text).toContain("/users/42");
    expect(text).toContain("#bio");
    expect(text).toContain("tab=posts");
    expect(text).toContain("/users/:id");
    expect(text).toContain("id=42");
    expect(view.text("state-pending")).toBe("none");
    expect(view.text("state-blocked")).toBe("none");
    expect(view.text("state-background")).toBe("none");
  });

  it("shows pending, blocked, and background from the state, and follows router.subscribe", () => {
    const f = fake();
    const view = mount(f);

    f.setState(
      state({
        pending: { location: location("/settings"), formData: null },
        blocked: { url: url("/away?secret=1"), proceed() {}, cancel() {} },
        background: { location: location("/feed"), matches: [] },
      }),
    );
    expect(view.text("state-pending")).toBe("/settings");
    expect(view.text("state-blocked")).toBe("/away");
    expect(view.text("state-background")).toBe("/feed");

    f.setState(state({ pending: { location: location("/save"), formData: new FormData() } }));
    expect(view.text("state-pending")).toBe("/save (form submission)");
    expect(view.text("state-blocked")).toBe("none");
  });

  it("shows an empty state before any location", () => {
    const view = mount(fake({ state: state({ location: null, matches: [] }) }));
    expect(view.text("state-location")).toBe("none");
    expect(view.text("state-body")).toContain("No route matches");
  });

  it("shows nothing but a waiting note before the first snapshot", () => {
    const view = mount(fake({ snapshot: false }));
    expect(view.text("state-body")).toContain("Waiting");
  });

  it("does not read a match's lazy search or data", () => {
    const lazy = {
      route: {},
      pattern: "/lazy",
      params: {},
      get search(): never {
        throw new Error("search was read");
      },
      get data(): never {
        throw new Error("data was read");
      },
      action: undefined,
    } as never;
    const view = mount(fake({ state: state({ matches: [lazy] }) }));
    expect(view.text("state-body")).toContain("/lazy");
  });

  it("joins each match with the load kept for it on screen", () => {
    const view = mount(fake({ slots: [slot({ status: "pending", age: null })] }));
    const item = Array.from(view.root.querySelectorAll('[data-part="matches"] li')).find((li) =>
      li.textContent?.includes("/users/:id"),
    );
    expect(item?.textContent).toContain("pending");
  });
});

describe("kept data and why a load ran", () => {
  it("lists slots by where they are kept, with status, age, page, and key", () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const f = fake({ slots: [] });
    const view = mount(f);
    f.inspector.emit({
      navigation: 1,
      type: "snapshot",
      state: state(),
      slots: [
        slot({ slot: 1, where: "screen" }),
        slot({
          slot: 2,
          level: 3,
          pattern: "/",
          page: "/",
          where: "history",
          key: "entry-7",
          status: "value",
          age: 5000,
        }),
        slot({ slot: 3, pattern: "/users/:id", page: "/users/9", where: "preload", status: "rejected" }),
      ],
      guards: [],
    });
    const text = view.text("cache-body");

    expect(view.text("cache-summary")).toContain("3");
    expect(text).toContain("On screen");
    expect(text).toContain("History");
    expect(text).toContain("Preloaded");
    expect(text).toContain("entry-7");
    expect(text).toContain("/users/9");
    expect(text).toContain("rejected");
    expect(text).toContain("fulfilled");
  });

  it("keeps the ages current once a second while open, with no timer while closed or unmounted", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
    try {
      const f = fake({ slots: [slot({ age: 120 })] });
      const view = mount(f);
      expect(view.text("cache-body")).toContain("120 ms old");
      vi.advanceTimersByTime(2000);
      expect(view.text("cache-body")).toContain("2.1 s old");

      view.toggle().click();
      expect(vi.getTimerCount()).toBe(0);
      view.toggle().click();
      expect(vi.getTimerCount()).toBe(1);
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("explains why a load ran or was reused, and updates its status as it settles", () => {
    const f = fake({ slots: [slot({ status: "pending", age: null })] });
    const view = mount(f);
    f.emit({
      navigation: 2,
      type: "load-start",
      slot: 1,
      level: 2,
      pattern: "/users/:id",
      page: "/users/42",
      reason: "params",
      keys: ["id"],
    });
    expect(view.text("cache-body")).toContain("ran: params (id)");

    f.emit({
      navigation: 2,
      type: "load-settle",
      slot: 1,
      level: 2,
      pattern: "/users/:id",
      page: "/users/42",
      ok: true,
    });
    expect(view.text("cache-body")).toContain("fulfilled");

    f.emit({
      navigation: 3,
      type: "load-reuse",
      slot: 1,
      level: 2,
      pattern: "/users/:id",
      page: "/users/42",
      from: "history",
    });
    expect(view.text("cache-body")).toContain("reused from history");
  });

  it("adds a slot a load started before the next snapshot, and drops it on abort or eviction", () => {
    const f = fake();
    const view = mount(f);
    f.emit({
      navigation: 2,
      type: "load-start",
      slot: 9,
      level: 4,
      pattern: "/slow",
      page: "/slow",
      reason: "first",
    });
    expect(view.text("cache-body")).toContain("/slow");

    f.emit({
      navigation: 2,
      type: "load-abort",
      slot: 9,
      level: 4,
      pattern: "/slow",
      page: "/slow",
      reason: "superseded",
    });
    expect(view.text("cache-body")).not.toContain("/slow");

    f.emit({ navigation: 3, type: "load-start", slot: 10, level: 4, pattern: "/p", page: "/p", reason: "preload" });
    expect(view.text("cache-body")).toContain("Preloaded");
    f.emit({ navigation: 3, type: "cache-evict", key: null, slot: 10, level: 4, pattern: "/p", reason: "limit" });
    expect(view.text("cache-body")).not.toContain("/p");
  });

  it("tells two loads of one pattern apart by slot", () => {
    const f = fake({
      slots: [
        slot({ slot: 1, page: "/users/1", status: "pending", age: null }),
        slot({ slot: 2, page: "/users/2", status: "pending", age: null }),
      ],
    });
    const view = mount(f);
    f.emit({
      navigation: 2,
      type: "load-settle",
      slot: 2,
      level: 2,
      pattern: "/users/:id",
      page: "/users/2",
      ok: false,
    });
    const rows = Array.from(view.root.querySelectorAll('[data-part="cache-body"] li'));
    expect(rows.find((r) => r.textContent?.includes("/users/1"))?.textContent).toContain("pending");
    expect(rows.find((r) => r.textContent?.includes("/users/2"))?.textContent).toContain("rejected");
  });
});

describe("guards", () => {
  it("shows what each guard read and why it last ran or was reused", () => {
    const f = fake();
    const view = mount(f);
    f.emit({
      navigation: 1,
      type: "snapshot",
      state: state(),
      slots: [],
      guards: [
        { level: 1, pattern: "/users", reads: { params: [], search: ["tab"], location: false } },
        { level: 2, pattern: "(auth)", reads: { params: "all", search: [], location: true } },
      ],
    });
    let text = view.text("guards-body");
    expect(text).toContain("/users");
    expect(text).toContain("search: tab");
    expect(text).toContain("params: all");
    expect(text).toContain("location");

    f.emit({ navigation: 2, type: "guard-start", level: 1, pattern: "/users", reason: "search", keys: ["tab"] });
    f.emit({ navigation: 2, type: "guard-end", level: 1, pattern: "/users", outcome: "pass" });
    f.emit({ navigation: 2, type: "guard-reuse", level: 2, pattern: "(auth)" });
    text = view.text("guards-body");
    expect(text).toContain("ran: search (tab) → pass");
    expect(text).toContain("reused");
  });

  it("shows a redirect outcome", () => {
    const f = fake();
    const view = mount(f);
    f.emit({
      navigation: 1,
      type: "snapshot",
      state: state(),
      slots: [],
      guards: [{ level: 3, pattern: "/admin", reads: { params: [], search: [], location: false } }],
    });
    f.emit({ navigation: 1, type: "guard-start", level: 3, pattern: "/admin", reason: "first" });
    f.emit({ navigation: 1, type: "guard-end", level: 3, pattern: "/admin", outcome: "redirect" });
    expect(view.text("guards-body")).toContain("ran: first → redirect");
  });

  it("says when the page has no guards", () => {
    const view = mount(fake());
    expect(view.text("guards-body")).toContain("No guards");
  });
});

describe("log", () => {
  it("logs events newest first with their navigation, and not snapshots", () => {
    const f = fake();
    const view = mount(f);
    f.emit({
      navigation: 4,
      type: "navigation-start",
      url: "http://localhost/a",
      navigationType: "push",
      formData: false,
    });
    f.emit({ navigation: 4, type: "navigation-commit", url: "http://localhost/a", kind: "push" });
    f.emit({ navigation: 0, type: "snapshot", state: state(), slots: [], guards: [] });

    const rows = view.rows();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.dataset.type).toBe("navigation-commit");
    expect(rows[1]?.dataset.type).toBe("navigation-start");
    expect(rows[1]?.textContent).toContain("push /a");
    expect(rows[1]?.textContent).toContain("#4");
  });

  it("describes every kind of event", () => {
    const f = fake();
    const view = mount(f);
    const base = { navigation: 1, level: 1, pattern: "/p" };
    const events: InspectEventInit[] = [
      { navigation: 1, type: "navigation-start", url: "http://localhost/f", navigationType: "push", formData: true },
      { navigation: 1, type: "navigation-redirect", from: "http://localhost/a", to: "http://localhost/b" },
      { navigation: 1, type: "navigation-cancel", url: "http://localhost/c", reason: "blocked" },
      { ...base, type: "guard-start", reason: "traverse" },
      { ...base, type: "guard-end", outcome: "notFound" },
      { ...base, type: "guard-reuse" },
      { ...base, type: "load-start", slot: 1, page: "/p", reason: "stale" },
      { ...base, type: "load-settle", slot: 1, page: "/p", ok: false, error: new Error("boom") },
      { ...base, type: "load-reuse", slot: 1, page: "/p", from: "preload" },
      { ...base, type: "load-abort", slot: 1, page: "/p", reason: "evicted" },
      { navigation: 1, type: "cache-stash", key: "k1", patterns: ["/p", "/q"] },
      { ...base, type: "cache-evict", key: "k1", slot: 1, reason: "invalidate" },
      { ...base, type: "cache-preload", slot: 2, page: "/p" },
      { ...base, type: "action-start" },
      { ...base, type: "action-end", outcome: "redirect" },
    ];
    for (const event of events) {
      f.emit(event);
    }
    const text = view.rows().map((row) => row.textContent ?? "");
    const all = text.join("\n");

    expect(all).toContain("form submission");
    expect(all).toContain("/a → /b");
    expect(all).toContain("blocked");
    expect(all).toContain("traverse");
    expect(all).toContain("notFound");
    expect(all).toContain("reused");
    expect(all).toContain("stale");
    expect(all).toContain("failed");
    expect(all).toContain("from preload");
    expect(all).toContain("evicted");
    expect(all).toContain("k1");
    expect(all).toContain("invalidate");
    expect(all).toContain("redirect");
  });

  it("keeps the latest 300 events", () => {
    const f = fake();
    const view = mount(f);
    for (let i = 0; i < 350; i++) {
      f.emit({
        navigation: i + 1,
        type: "navigation-start",
        url: `http://localhost/p${i}`,
        navigationType: "push",
        formData: false,
      });
    }
    const rows = view.rows();
    expect(rows).toHaveLength(300);
    expect(rows[0]?.textContent).toContain("/p349");
    expect(rows.at(-1)?.textContent).toContain("/p50");
    expect(view.text("log-summary")).toContain("300");
  });

  it("filters by category, and shows what was logged while filtered", () => {
    const f = fake();
    const view = mount(f);
    f.emit({
      navigation: 1,
      type: "navigation-start",
      url: "http://localhost/a",
      navigationType: "push",
      formData: false,
    });
    f.emit({ navigation: 1, type: "guard-reuse", level: 1, pattern: "/g" });
    f.emit({ navigation: 1, type: "load-start", slot: 1, level: 1, pattern: "/l", page: "/l", reason: "first" });

    const filter = view.q<HTMLSelectElement>('[data-part="filter"]');
    expect(filter.getAttribute("aria-label") ?? view.q('label[for="rd-filter"]')?.textContent).toBeTruthy();
    expect(view.visibleRows()).toHaveLength(3);

    filter.value = "guard";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    expect(view.visibleRows().map((r) => r.dataset.type)).toEqual(["guard-reuse"]);

    f.emit({ navigation: 2, type: "load-start", slot: 2, level: 1, pattern: "/l", page: "/l", reason: "first" });
    expect(view.visibleRows()).toHaveLength(1);

    filter.value = "load";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    expect(view.visibleRows()).toHaveLength(2);

    filter.value = "all";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    expect(view.visibleRows()).toHaveLength(4);
  });

  it("clears the log", () => {
    const f = fake();
    const view = mount(f);
    f.emit({ navigation: 1, type: "guard-reuse", level: 1, pattern: "/g" });
    view.q<HTMLButtonElement>('[data-part="clear"]').click();
    expect(view.rows()).toHaveLength(0);
    expect(view.text("log-summary")).toContain("0");
  });

  it("keeps logging while closed and shows it on opening", () => {
    const f = fake();
    const view = mount(f, { open: false });
    f.emit({ navigation: 1, type: "guard-reuse", level: 1, pattern: "/closed" });
    f.setState(state({ pending: { location: location("/later"), formData: null } }));
    view.toggle().click();
    expect(view.rows()[0]?.textContent).toContain("/closed");
    expect(view.text("state-pending")).toBe("/later");
  });

  it("keeps no query string, fragment, or error message in the log", () => {
    const f = fake();
    const view = mount(f);
    f.emit({
      navigation: 1,
      type: "navigation-start",
      url: "http://localhost/search?token=SECRET1#frag1",
      navigationType: "push",
      formData: false,
    });
    f.emit({
      navigation: 1,
      type: "navigation-cancel",
      url: "http://localhost/x?q=SECRET2",
      reason: "error",
      error: new Error("failed for SECRET3"),
    });
    f.emit({
      navigation: 1,
      type: "load-start",
      slot: 1,
      level: 1,
      pattern: "/search",
      page: "/search?token=SECRET4",
      reason: "first",
    });
    f.emit({ navigation: 1, type: "navigation-redirect", from: "/a?x=SECRET5", to: "/b?y=SECRET6#SECRET7" });
    const text = view.text("log");

    expect(text).toContain("/search");
    expect(text).toContain("Error");
    for (const secret of ["SECRET1", "frag1", "SECRET2", "SECRET3", "SECRET4", "SECRET5", "SECRET6", "SECRET7"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("shows a router error's code and not its message", () => {
    const f = fake();
    const view = mount(f);
    const error = Object.assign(new Error("has private words"), { name: "RouterError", code: "router.redirect_loop" });
    f.emit({ navigation: 1, type: "guard-end", level: 1, pattern: "/g", outcome: "error", error });
    expect(view.text("log")).toContain("router.redirect_loop");
    expect(view.text("log")).not.toContain("private words");
  });

  it("copes with a thrown value that is not an error", () => {
    const f = fake();
    const view = mount(f);
    f.emit({ navigation: 1, type: "guard-end", level: 1, pattern: "/g", outcome: "error", error: "a string" });
    f.emit({ navigation: 1, type: "guard-end", level: 1, pattern: "/g", outcome: "error", error: null });
    f.emit({
      navigation: 1,
      type: "guard-end",
      level: 1,
      pattern: "/g",
      outcome: "error",
      error: {
        get name(): string {
          throw new Error("getter");
        },
      },
    });
    expect(view.rows()).toHaveLength(3);
    expect(view.text("log")).not.toContain("a string");
  });
});

describe("app strings", () => {
  const evil = '<img src=x onerror="window.__pwned = true">';

  it("renders patterns, params, pages, keys, and search as text, never as HTML", () => {
    const f = fake({
      state: state({
        location: location(`/x?${encodeURIComponent(evil)}=${encodeURIComponent(evil)}`),
        matches: [match(evil, { id: evil })],
        pending: { location: location(`/${encodeURIComponent(evil)}`), formData: null },
      }),
      slots: [slot({ pattern: evil, page: `/${evil}`, key: evil, where: "history" })],
    });
    const view = mount(f);
    f.emit({
      navigation: 1,
      type: "snapshot",
      state: f.router.getState(),
      slots: [slot({ pattern: evil, page: `/${evil}`, key: evil, where: "history" })],
      guards: [{ level: 1, pattern: evil, reads: { params: [evil], search: [evil], location: false } }],
    });
    f.emit({ navigation: 1, type: "guard-start", level: 1, pattern: evil, reason: "params", keys: [evil] });
    f.emit({ navigation: 1, type: "cache-stash", key: evil, patterns: [evil] });
    f.emit({
      navigation: 1,
      type: "load-start",
      slot: 1,
      level: 1,
      pattern: evil,
      page: evil,
      reason: "search",
      keys: [evil],
    });

    expect(view.root.querySelector("img")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined();
    expect(view.text("log")).toContain("<img");
  });

  it("renders a param value that is an object as a placeholder, not by calling its methods", () => {
    const toString = vi.fn(() => "called");
    const f = fake({ state: state({ matches: [match("/o/:o", { o: { toString } })] }) });
    const view = mount(f);
    expect(toString).not.toHaveBeenCalled();
    expect(view.text("state-body")).toContain("/o/:o");
  });
});

describe("unmount", () => {
  it("removes the panel, the inspection listener, and the state subscription", () => {
    const f = fake();
    const view = mount(f);
    expect(f.inspector.has()).toBe(true);
    expect(f.stateListeners.size).toBe(1);

    view.unmount();
    expect(view.host.isConnected).toBe(false);
    expect(document.body.children).toHaveLength(0);
    expect(f.inspector.has()).toBe(false);
    expect(f.stateListeners.size).toBe(0);
  });

  it("is safe to call twice, and a later mount works", () => {
    const f = fake();
    const first = mount(f);
    first.unmount();
    first.unmount();

    const second = mount(f);
    expect(second.host.isConnected).toBe(true);
    expect(f.stateListeners.size).toBe(1);
  });

  it("ignores events after unmount", () => {
    const f = fake();
    const view = mount(f);
    view.unmount();
    expect(() => f.emit({ navigation: 1, type: "guard-reuse", level: 1, pattern: "/g" })).not.toThrow();
    expect(() => f.setState(state())).not.toThrow();
  });

  it("returns focus handling to the page: a focused toggle does not leave an error on unmount", () => {
    const f = fake();
    const view = mount(f);
    view.toggle().focus();
    expect(() => view.unmount()).not.toThrow();
  });

  it("supports several panels at once, each unmounting alone", () => {
    const f = fake();
    const a = document.createElement("div");
    const b = document.createElement("div");
    document.body.append(a, b);
    const one = mount(f, { target: a });
    const two = mount(f, { target: b });
    one.unmount();
    expect(a.children).toHaveLength(0);
    expect(b.children).toHaveLength(1);
    expect(f.inspector.has()).toBe(true);
    two.unmount();
    expect(f.inspector.has()).toBe(false);
  });
});

describe("without a document", () => {
  it("does nothing and warns once, since devtools are often mounted from code that also runs on a server", async () => {
    vi.resetModules();
    const { mountDevtools: fresh } = await import("./devtools");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("document", undefined);

    const f = fake();
    const first = fresh(f.router);
    const second = fresh(f.router);

    expect(typeof first).toBe("function");
    expect(() => first()).not.toThrow();
    expect(() => second()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(f.inspector.has()).toBe(false);
    expect(f.stateListeners.size).toBe(0);
  });
});

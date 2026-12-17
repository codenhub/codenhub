import { describe, expect, it, vi } from "vitest";

import type { GuardElement, GuardEntry, GuardPage, GuardReport } from "./guard-client.ts";
import { runGuard } from "./guard-client.ts";
import { GuardLog, guardEntriesOf, guardModuleOf } from "./guard.ts";

const removed = (selector: string, missing: string[], source = "kit.css") => ({ source, selector, missing });

describe("frisket/vite: the guard's entries", () => {
  it("holds each removed selector once per source, with the names the page holds", () => {
    const entries = guardEntriesOf([
      removed(".dropdown-menu.show", [".show"]),
      removed(".dropdown-menu.show", [".show"]),
      removed(".dropdown-menu.show", [".show"], "other.css"),
      removed(String.raw`.md\:grid`, [String.raw`.md\:grid`]),
      removed("#main[data-state] DIALOG", ["#main", "[data-state]", "DIALOG"]),
    ]);

    expect(entries.map(({ selector, source, keys }) => ({ selector, source, keys }))).toStrictEqual([
      { selector: ".dropdown-menu.show", source: "kit.css", keys: ["c:show"] },
      { selector: ".dropdown-menu.show", source: "other.css", keys: ["c:show"] },
      { selector: String.raw`.md\:grid`, source: "kit.css", keys: ["c:md:grid"] },
      { selector: "#main[data-state] DIALOG", source: "kit.css", keys: ["i:main", "a:data-state", "e:dialog"] },
    ]);
  });

  it("tests a selector without its states and pseudo-elements", () => {
    const [entry] = guardEntriesOf([removed(".tip:hover::after", [".tip"])]);

    expect(entry?.test).toBe(".tip");
  });

  it("leaves out a selector that lacks no name, which never matches", () => {
    expect(guardEntriesOf([removed(".btn", [])])).toStrictEqual([]);
  });
});

describe("frisket/vite: the guard's line in the terminal", () => {
  const entries = guardEntriesOf([removed(".dropdown-menu.show", [".show"])]);
  const report = { source: "kit.css", selector: ".dropdown-menu.show", page: "/docs" };

  it("names the selector, its stylesheet, the page, and the keep entry", () => {
    expect(new GuardLog().lineFor(report, entries)).toBe(
      '.dropdown-menu.show (kit.css) matched an element at /docs; add to keep: [".show"]',
    );
  });

  it("is printed once per selector", () => {
    const log = new GuardLog();

    expect(log.lineFor(report, entries)).toBeDefined();
    expect(log.lineFor({ ...report, page: "/other" }, entries)).toBeUndefined();
  });

  it.each([
    ["a selector the server did not send", { ...report, selector: "body{}" }],
    ["no object", "matched"],
    ["null", null],
    // `String()` throws on it.
    ["a source that cannot be made a string", { ...report, source: { toString: null, valueOf: null } }],
  ])("is not printed for %s", (_case, data) => {
    expect(new GuardLog().lineFor(data, entries)).toBeUndefined();
  });

  it("leaves out of the page's entries one already printed", () => {
    const log = new GuardLog();

    log.lineFor(report, entries);

    expect(log.unreported(entries)).toStrictEqual([]);
    expect(new GuardLog().unreported(entries)).toStrictEqual(entries);
  });

  it("gives the reason a selector cannot be tested, without the page's control characters", () => {
    const line = new GuardLog().lineFor(
      { ...report, page: "/a\u001b[31m", reason: `bad\nselector${"x".repeat(400)}` },
      entries,
    );

    expect(line).toMatch(/^\.dropdown-menu\.show \(kit\.css\) cannot be tested in the page at \/a\[31m, /);
    // oxlint-disable-next-line no-control-regex -- control characters are what it checks for
    expect(line).not.toMatch(/[\u0000-\u001f]/);
    expect(line).toContain(`badselector${"x".repeat(289)}…; add to keep: [".show"]`);
  });

  describe("an entry a listed stylesheet wrote", () => {
    const entryOf = (selector: string, source: string, missing: string[]): GuardEntry => ({
      selector,
      source,
      missing,
      test: ".x",
      keys: [],
    });
    const lineOf = (entry: GuardEntry) =>
      new GuardLog().lineFor({ source: entry.source, selector: entry.selector, page: "/docs" }, [entry]);

    it("prints its selector and stylesheet without their control characters", () => {
      const line = lineOf(entryOf(".x\u001b]0;x\u0007.y\u009b", "kit\u001b[2J.css", [".show"]));

      expect(line).toBe('.x]0;x.y (kit[2J.css) matched an element at /docs; add to keep: [".show"]');
      // oxlint-disable-next-line no-control-regex -- control characters are what it checks for
      expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    });

    it("cuts a selector longer than 300 characters", () => {
      expect(lineOf(entryOf(`.a${"b".repeat(400)}`, "kit.css", [".show"]))).toBe(
        `.a${"b".repeat(298)}… (kit.css) matched an element at /docs; add to keep: [".show"]`,
      );
    });

    it("writes a missing name's C1 control character as its JSON escape", () => {
      const line = lineOf(entryOf(".a\u009bb", "kit.css", [".a\u009bb"]))!;
      const keep = line.slice(line.indexOf("; add to keep: ") + "; add to keep: ".length);

      expect(keep).toBe(String.raw`[".a\u009bb"]`);
      expect(JSON.parse(keep)).toStrictEqual([".a\u009bb"]);
      // oxlint-disable-next-line no-control-regex -- control characters are what it checks for
      expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    });
  });
});

// A page of elements a test builds, which matches a selector by its last class only.
class FakeElement implements GuardElement {
  readonly nodeType = 1;
  readonly children: FakeElement[] = [];
  id = "";
  classList: string[] = [];
  attributes: { name: string }[] = [];

  constructor(readonly localName: string) {}

  querySelectorAll(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll()]);
  }
}

function fakePage(root: FakeElement, matches: (selector: string) => boolean) {
  const warnings: string[] = [];
  let notify: ((records: Parameters<ConstructorParameters<GuardPage["MutationObserver"]>[0]>[0]) => void) | undefined;
  const disconnect = vi.fn();
  // The tests the guard waits to run, which `flush` runs.
  const timers: (() => void)[] = [];
  const page: GuardPage = {
    document: {
      documentElement: root,
      querySelector: (selector) => (matches(selector) ? root : null),
      querySelectorAll: () => [root, ...root.querySelectorAll()],
    },
    location: { pathname: "/docs" },
    console: { warn: (message) => warnings.push(message) },
    setTimeout: (callback) => timers.push(callback),
    clearTimeout: () => timers.splice(0),
    MutationObserver: class {
      constructor(callback: NonNullable<typeof notify>) {
        notify = callback;
      }

      observe(): void {}

      disconnect = disconnect;
    },
  };

  return {
    page,
    warnings,
    disconnect,
    timers,
    notify: (records: Parameters<NonNullable<typeof notify>>[0]) => notify?.(records),
    flush: () => timers.splice(0).forEach((run) => run()),
  };
}

describe("frisket/vite: the guard in the page", () => {
  const entries: GuardEntry[] = guardEntriesOf([
    removed(".dropdown-menu.show", [".show"]),
    removed(".card", [".card"]),
  ]);
  const classes = (root: FakeElement) => new Set(root.querySelectorAll().flatMap((each) => each.classList));

  it("reports a removed selector an element matches when the page loads", () => {
    const root = new FakeElement("html");
    const menu = new FakeElement("ul");
    const sent: GuardReport[] = [];

    menu.classList = ["dropdown-menu", "show"];
    root.children.push(menu);

    const { page, warnings } = fakePage(root, (selector) => selector === ".dropdown-menu.show");

    runGuard(entries, (report) => sent.push(report), page);

    expect(sent).toStrictEqual([{ source: "kit.css", selector: ".dropdown-menu.show", page: "/docs" }]);
    expect(warnings).toStrictEqual([
      'frisket: .dropdown-menu.show (kit.css) was trimmed, and an element of this page matches it; add to keep: [".show"]',
    ]);
  });

  it("reports one a script's change makes match, once, and tests only selectors whose missing names the page shows", () => {
    const root = new FakeElement("html");
    const menu = new FakeElement("ul");
    const tested: string[] = [];
    const sent: GuardReport[] = [];

    menu.classList = ["dropdown-menu"];
    root.children.push(menu);

    const { page, notify, flush, timers, disconnect } = fakePage(root, (selector) => {
      tested.push(selector);

      return selector === ".dropdown-menu.show" && classes(root).has("show");
    });
    const stop = runGuard(entries, (report) => sent.push(report), page);

    expect(sent).toStrictEqual([]);

    // A change that brings no missing name tests nothing.
    notify([{ type: "attributes", target: menu, attributeName: "title", addedNodes: [] }]);

    expect(timers).toHaveLength(0);

    menu.classList = ["dropdown-menu", "show"];
    notify([{ type: "attributes", target: menu, attributeName: "class", addedNodes: [] }]);
    notify([{ type: "attributes", target: menu, attributeName: "class", addedNodes: [] }]);

    expect(timers).toHaveLength(1);

    flush();
    notify([{ type: "attributes", target: menu, attributeName: "class", addedNodes: [] }]);
    flush();

    expect(sent.map(({ selector }) => selector)).toStrictEqual([".dropdown-menu.show"]);
    expect(tested).toStrictEqual([".dropdown-menu.show"]);

    const card = new FakeElement("div");

    card.classList = ["card"];
    root.children.push(card);
    notify([{ type: "childList", target: root, attributeName: null, addedNodes: [card] }]);
    stop();
    flush();

    expect(tested).toStrictEqual([".dropdown-menu.show"]);

    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("reports one that matches once an element is added below a name already on the page", () => {
    const root = new FakeElement("html");
    const main = new FakeElement("main");
    const sent: GuardReport[] = [];

    root.classList = ["dark"];
    root.children.push(main);

    const isCard = (element: FakeElement) => element.classList.includes("card");
    const { page, notify, flush } = fakePage(
      root,
      (selector) => selector === ".dark .card" && root.querySelectorAll().some(isCard),
    );

    runGuard(guardEntriesOf([removed(".dark .card", [".dark"])]), (report) => sent.push(report), page);

    expect(sent).toStrictEqual([]);

    const card = new FakeElement("div");

    card.classList = ["card"];
    main.children.push(card);
    notify([{ type: "childList", target: main, attributeName: null, addedNodes: [card] }]);
    flush();

    expect(sent).toStrictEqual([{ source: "kit.css", selector: ".dark .card", page: "/docs" }]);
  });

  it("reports one whose matching branch shows only one of its missing names", () => {
    const root = new FakeElement("html");
    const sent: GuardReport[] = [];
    const { page, notify, flush } = fakePage(
      root,
      (selector) => selector === ":is(.show, .open)" && root.classList.includes("show"),
    );

    runGuard(guardEntriesOf([removed(":is(.show, .open)", [".show", ".open"])]), (report) => sent.push(report), page);
    root.classList = ["show"];
    notify([{ type: "attributes", target: root, attributeName: "class", addedNodes: [] }]);
    flush();

    expect(sent).toStrictEqual([{ source: "kit.css", selector: ":is(.show, .open)", page: "/docs" }]);
  });

  it("counts a selector the page cannot test as a match, with the reason", () => {
    const root = new FakeElement("html");
    const sent: GuardReport[] = [];

    root.classList = ["card"];

    const { page } = fakePage(root, () => {
      throw new SyntaxError("not a valid selector");
    });

    runGuard(entries, (report) => sent.push(report), page);

    expect(sent).toStrictEqual([
      { source: "kit.css", selector: ".card", page: "/docs", reason: "not a valid selector" },
    ]);
  });
});

describe("frisket/vite: the guard's module", () => {
  it("runs on its own text, with nothing from outside it", () => {
    const text = guardModuleOf([]);
    const own = text.slice(0, text.indexOf("\nconst stop"));
    const loaded = new Function(`${own}\nreturn runGuard;`)() as typeof runGuard;
    const root = new FakeElement("html");

    root.classList = ["card"];

    const sent: GuardReport[] = [];

    loaded(
      guardEntriesOf([removed(".card", [".card"])]),
      (report) => sent.push(report),
      fakePage(root, () => true).page,
    );

    expect(sent).toHaveLength(1);
  });
});

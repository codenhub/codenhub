import { noNavigation } from "./errors";
import { isSameOrigin, URLS, type UrlCodec } from "./internal";
import { NavigationBase, type BaseEntry, type NavigationTask } from "./navigation-base";
import type { RouterNavigation } from "./types";

const slot = "hadar";
const RESTORATION = slot + ".scrollRestoration";
// Browsers keep 50 to 100 session history entries, so the user cannot reach an older one anyway.
const MAX_ENTRIES = 100;

interface Metadata {
  readonly key: string;
  readonly id: string;
  readonly index: number;
  readonly state: unknown;
}

const identifier = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

const entryFrom = (url: string, meta: Metadata | null): BaseEntry => ({
  url,
  key: meta?.key ?? identifier(),
  id: meta?.id ?? identifier(),
  state: meta?.state,
});

const metadata = (state: unknown): Metadata | null => {
  if (typeof state !== "object" || state === null || !(slot in state)) {
    return null;
  }
  const item = state[slot] as Partial<Metadata> | null;
  if (
    !item ||
    typeof item.key !== "string" ||
    typeof item.id !== "string" ||
    typeof item.index !== "number" ||
    !Number.isSafeInteger(item.index) ||
    item.index < 0
  ) {
    return null;
  }
  return { key: item.key, id: item.id, index: item.index, state: item.state };
};

const write = (browser: Window, entry: BaseEntry, index: number, href: string, push: boolean) => {
  const history = browser.history;
  const { key, id, state } = entry;
  const meta = { [slot]: { key, id, index, state } };
  if (push) {
    // Another script's fields describe the entry they were written on, not the new one.
    history.pushState(meta, "", href);
  } else {
    history.replaceState({ ...history.state, ...meta }, "", href);
  }
};

const stored = (browser: Window, key: string): unknown => {
  try {
    const raw = browser.sessionStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
};

const store = (browser: Window, key: string, value: unknown): void => {
  try {
    browser.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable or full. The live document still has its own entries and positions.
  }
};

const withoutFragment = (url: string) => url.split("#", 1)[0];
const appUrl = (location: Location | URL): URL => {
  // Firefox gives a file document the origin "null"; Chromium and WebKit give "file://".
  const origin =
    location.origin === "null" || location.protocol === "file:" ? "http://router.invalid" : location.origin;
  const path = location.hash.slice(1);
  // Concatenate to the origin so a path with two leading slashes cannot select another host.
  return new URL(origin + (path.startsWith("/") ? path : "/" + location.hash));
};

const codecFor = (browser: Window, hash: boolean): UrlCodec => ({
  toHref: (url) => (hash ? "#" + url.pathname + url.search + url.hash : url.href),
  fromHref: (href) => {
    try {
      const target = new URL(href, browser.document.baseURI);
      if (!hash) {
        return target;
      }
      if (withoutFragment(target.href) !== withoutFragment(browser.location.href) || !target.href.includes("#")) {
        return null;
      }
      if (target.hash.startsWith("#/")) {
        return appUrl(target);
      }
      const current = appUrl(browser.location);
      current.hash = target.hash || "#";
      return current;
    } catch {
      return null;
    }
  },
});

const currentUrl = (browser: Window, hash: boolean) => (hash ? appUrl(browser.location).href : browser.location.href);

const matches = (entry: BaseEntry | undefined, meta: Metadata, url: string) =>
  entry?.key === meta.key && entry.id === meta.id && entry.url === url;

// Found by key, since dropping the oldest entries moves the rest away from the index stamped on them.
const position = (list: readonly BaseEntry[], meta: Metadata, url: string): number => {
  const index = list.findIndex((entry) => entry.key === meta.key);
  return matches(list[index], meta, url) ? index : -1;
};

const sameOrigin = (url: string, page: URL): boolean => {
  try {
    return isSameOrigin(new URL(url), page);
  } catch {
    return false;
  }
};

// A mirror describes only a contiguous, known part of history. The browser's current entry must
// vouch for its position and identity. Never infer an offset from history.length.
const savedList = (browser: Window, meta: Metadata, current: BaseEntry) => {
  const saved = stored(browser, slot);
  const page = new URL(current.url);
  if (
    !Array.isArray(saved) ||
    !saved.every(
      (item: Partial<BaseEntry> | null) =>
        item &&
        typeof item.key === "string" &&
        typeof item.id === "string" &&
        typeof item.url === "string" &&
        sameOrigin(item.url, page),
    )
  ) {
    return null;
  }
  const entries: BaseEntry[] = saved;
  const index = position(entries, meta, current.url);
  if (index < 0) {
    return null;
  }
  entries[index] = current;
  return { entries, index };
};

const seed = (browser: Window, hash: boolean) => {
  const url = currentUrl(browser, hash);
  const meta = metadata(browser.history.state);
  const current = entryFrom(url, meta);
  const saved = meta && savedList(browser, meta, current);
  if (saved) {
    return saved;
  }
  if (meta?.index !== 0) {
    write(browser, current, 0, browser.location.href, false);
  }
  return { entries: [current], index: 0 };
};

interface Traversal {
  readonly task: NavigationTask;
  readonly from: string;
  readonly target: string;
  readonly delta: number;
  readonly info: unknown;
}

class HistoryNavigation extends NavigationBase {
  private readonly browser: Window;
  readonly hash: boolean;
  private pending: Traversal | null = null;
  private restoring: { from: string; rejected: string } | null = null;
  private fragment: string | null = null;
  private previousRestoration: ScrollRestoration = "auto";
  // The browser restores no scroll on an entry the fallback made manual, so a reload, or a Back that loads the
  // document again, would open at the top. The first start in a document restores the entry's saved position.
  private firstStart = true;
  private readonly positions = new Map<string, readonly [number, number]>();

  constructor(browser: Window, hash: boolean) {
    const { entries, index } = seed(browser, hash);
    super(entries, index, { codec: codecFor(browser, hash), followLinks: true });
    this.browser = browser;
    this.hash = hash;
    this.committed();
  }

  protected override nextId(): string {
    return identifier();
  }

  protected override active(start: boolean): void {
    const { browser } = this;
    if (start) {
      // A reload keeps the "manual" set here on the entry, so the tab's first value is what a stop puts back.
      const saved = stored(browser, RESTORATION);
      if (saved === "auto" || saved === "manual") {
        this.previousRestoration = saved;
      } else {
        this.previousRestoration = browser.history.scrollRestoration;
        store(browser, RESTORATION, this.previousRestoration);
      }
      browser.history.scrollRestoration = "manual";
      browser.addEventListener("popstate", this.pop);
      browser.addEventListener("hashchange", this.hashChanged);
      browser.addEventListener("pageshow", this.show);
      browser.addEventListener("pagehide", this.hide);
      this.sync();
      if (this.firstStart) {
        this.firstStart = false;
        this.restorePosition(this.currentEntry.key);
      }
    } else {
      browser.removeEventListener("popstate", this.pop);
      browser.removeEventListener("hashchange", this.hashChanged);
      browser.removeEventListener("pageshow", this.show);
      browser.removeEventListener("pagehide", this.hide);
      browser.history.scrollRestoration = this.previousRestoration;
      this.cancelPending();
      this.restoring = null;
    }
  }

  protected override sync(visit = false): void {
    if (visit) {
      this.cancelPending();
    }
    if (this.restoring) {
      return;
    }
    const meta = metadata(this.browser.history.state);
    if (!meta || !matches(this.list[this.index], meta, currentUrl(this.browser, this.hash))) {
      this.cancelPending();
      const { entries, index } = seed(this.browser, this.hash);
      this.list = entries;
      this.index = index;
      this.committed();
    }
  }

  protected override commitEntry(entry: BaseEntry, type: NavigationType, index: number, observed: boolean): void {
    const meta = metadata(this.browser.history.state);
    // A pop has already moved the browser. Only stamp newly observed entries that lack our metadata.
    if (observed && meta?.key === entry.key && meta.id === entry.id && meta.index === index) {
      return;
    }
    write(this.browser, entry, index, this[URLS].toHref(new URL(entry.url)), !observed && type === "push");
    // Only a successful push permanently discards the forward entries.
    if (type === "push") {
      this.forget(this.list.slice(index));
    }
  }

  protected override committed(): void {
    // Drop the oldest entries, never the current one.
    const dropped = Math.min(this.list.length - MAX_ENTRIES, this.index);
    if (dropped > 0) {
      this.forget(this.list.slice(0, dropped));
      this.list = this.list.slice(dropped);
      this.index -= dropped;
    }
    store(this.browser, slot, this.list);
  }

  private forget(entries: readonly BaseEntry[]): void {
    for (const { key } of entries) {
      this.positions.delete(key);
      try {
        this.browser.sessionStorage.removeItem(slot + ".scroll." + key);
      } catch {
        // Storage is best effort, as when saving a position.
      }
    }
  }

  protected override nativeFragment(url: string, _type: NavigationType, event?: Event): boolean {
    if (!event || this.hash) {
      return false;
    }
    // Leave path-mode section links to the browser for native anchor scrolling. A link to the fragment already
    // shown may fire no event, so it is not awaited.
    this.fragment = url === this.currentEntry.url ? null : url;
    return true;
  }

  protected override notIntercepted(url: string, type: NavigationType, event?: Event): void {
    if (event) {
      return;
    }
    const { location } = this.browser;
    const target = new URL(url);
    const href = isSameOrigin(target, new URL(this.currentEntry.url)) ? this[URLS].toHref(target) : url;
    if (type === "reload") {
      location.reload();
    } else if (type === "replace") {
      location.replace(href);
    } else {
      location.assign(href);
    }
  }

  private cancelPending(): void {
    this.pending?.task.reject();
    this.pending = null;
  }

  protected override traverse(entry: BaseEntry, index: number, info: unknown, task: NavigationTask): void {
    this.cancelPending();
    this.pending = { task, target: entry.key, from: this.currentEntry.key, delta: index - this.index, info };
    if (!this.restoring) {
      this.go(this.pending);
    }
  }

  private go(move: Traversal): void {
    try {
      this.browser.history.go(move.delta);
    } catch (error) {
      this.pending = null;
      move.task.reject(error);
    }
  }

  private readonly pop = () => this.observe(false);
  private readonly hashChanged = () => this.observe(true);
  private readonly hide = () => this.savePosition();
  private readonly show = (event: PageTransitionEvent) => {
    if (!event.persisted) {
      return;
    }
    this.browser.history.scrollRestoration = "manual";
    this.observe(false, true);
  };

  private observe(hashChange: boolean, resume = false): void {
    const { browser } = this;
    const url = currentUrl(browser, this.hash);
    const meta = metadata(browser.history.state);
    const from = this.currentEntry;
    const same = meta && matches(this.list[this.index], meta, url);
    if (this.restoring) {
      if (hashChange && meta?.key === this.restoring.rejected) {
        return;
      }
      if (meta?.key === this.restoring.from && same) {
        this.restoring = null;
        if (this.pending) {
          this.go(this.pending);
        }
        return;
      }
      // A second Back is not the expected return. Forget any enqueued replay.
      this.restoring = null;
      this.cancelPending();
    }
    if (same) {
      if (resume) {
        // Another document of this app may have changed the saved list. Another app on this origin may have
        // replaced it with its own, which this page's entries are not part of.
        const saved = savedList(browser, meta, entryFrom(url, meta));
        if (saved) {
          this.list = saved.entries;
          this.index = saved.index;
        }
        this.committed();
      }
      return;
    }

    const index = meta ? position(this.list, meta, url) : -1;
    const requested = this.pending;
    this.pending = null;
    const matched =
      requested &&
      requested.from === from.key &&
      requested.target === meta?.key &&
      index === this.index + requested.delta;
    if (!matched) {
      requested?.task.reject();
    }

    // Browsers can report a new fragment via popstate followed by hashchange. After stamping
    // the first event the second one matches the current entry and exits above.
    const freshFragment =
      !meta &&
      (hashChange ||
        (browser.history.state === null &&
          (this.hash || withoutFragment(url) === withoutFragment(from.url)) &&
          url !== from.url));
    const entry = entryFrom(url, meta);
    const native = this.fragment === url;
    this.fragment = null;
    if (native) {
      this.savePosition();
      this.adopt(entry, "push", -1, true);
      return;
    }
    const delta = index - this.index;
    const reversible = index >= 0 && delta !== 0 && !resume;
    this.run(
      {
        entry,
        index,
        type: freshFragment ? "push" : "traverse",
        observed: true,
        info: matched ? requested.info : undefined,
        userInitiated: !matched,
        cancelable: reversible,
        resume,
        cancel: () => {
          this.restoring = { from: from.key, rejected: entry.key };
          browser.history.go(-delta);
        },
      },
      matched ? requested.task : undefined,
    );
  }

  protected override savePosition(): void {
    const key = this.currentEntry.key;
    const position = [this.browser.scrollX, this.browser.scrollY] as const;
    this.positions.set(key, position);
    store(this.browser, slot + ".scroll." + key, position);
  }

  // Scrolls to the position saved for an entry, and tells whether one was saved.
  private restorePosition(key: string): boolean {
    const position = this.positions.get(key) ?? stored(this.browser, slot + ".scroll." + key);
    if (Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)) {
      this.browser.scrollTo(position[0], position[1]);
      return true;
    }
    return false;
  }

  protected override scroll(url: string, type: NavigationType): void {
    const { browser } = this;
    if (type === "traverse" && this.restorePosition(this.currentEntry.key)) {
      return;
    }
    const hash = new URL(url).hash.slice(1);
    if (hash) {
      let id = hash;
      try {
        id = decodeURIComponent(hash);
      } catch {
        /* A malformed escape can still be part of a literal id. */
      }
      const target = browser.document.getElementById(id) ?? browser.document.getElementsByName(id)[0];
      if (target) {
        target.scrollIntoView();
        return;
      }
    }
    browser.scrollTo(0, 0);
  }

  protected override focused(): Element | null {
    return this.browser.document.activeElement;
  }

  protected override afterHandlers(before: Element | null): void {
    const doc = this.browser.document;
    if (doc.activeElement !== before && doc.activeElement !== doc.body) {
      return;
    }
    for (const target of doc.querySelectorAll<HTMLElement>("[autofocus]")) {
      target.focus({ preventScroll: true });
      if (doc.activeElement === target) {
        return;
      }
    }
    if (doc.activeElement instanceof HTMLElement) {
      doc.activeElement.blur();
    }
  }
}

let instance: HistoryNavigation | undefined;
let owner: Document | undefined;

/** Options of {@link createHistoryNavigation}. */
export interface HistoryNavigationOptions {
  /**
   * Keeps the app's path in the URL fragment, as `#/users/42`, for `file://`, Electron, and hosts that serve one file.
   *
   * @defaultValue `false`
   */
  readonly hash?: boolean | undefined;
}

/**
 * A Navigation-API-shaped object over `history.pushState` and `popstate`, for browsers without the Navigation API.
 * The router loads it by itself when `navigation` is missing; create one only for hash mode or to choose it
 * explicitly. A document has at most one: a second call with the same options returns the first.
 *
 * @example
 * ```ts
 * const router = createRouter({ routes, navigation: createHistoryNavigation({ hash: true }) });
 * ```
 *
 * @throws {RouterError} `router.no_navigation` without `window.history`, or when one with other options already
 *   runs in this document.
 */
export function createHistoryNavigation(options?: HistoryNavigationOptions): RouterNavigation {
  if (typeof window === "undefined" || !window.history) {
    throw noNavigation("A history navigation needs window.history.");
  }
  const hash = options?.hash ?? false;
  if (!instance || owner !== window.document) {
    instance = new HistoryNavigation(window, hash);
    owner = window.document;
  } else if (instance.hash !== hash) {
    throw noNavigation("A history navigation with other options already runs in this document.");
  }
  return instance as unknown as RouterNavigation;
}

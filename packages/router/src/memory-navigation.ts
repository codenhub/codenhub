// An in-memory Navigation API, for tests, since jsdom has none, Node, and embedded views, published as the core's
// `createMemoryNavigation`. It models what the router relies on: the `navigate` event with `intercept()` and
// `preventDefault()`, `currententrychange` on commit, and the `committed` and `finished` promises. Browser tests
// cover the real API. The test-only knobs stay on `FakeNavigation`, which the package never exports.
import type { RouterNavigation } from "./types";

interface Entry {
  readonly url: string;
  /** The entry's slot in the history, which a replace keeps. */
  readonly key: string;
  /** The entry itself, which a replace changes. */
  readonly id: string;
  readonly state: unknown;
}

interface FakeNavigateEventInit {
  readonly url: string;
  readonly navigationType: NavigationType;
  readonly key: string;
  readonly state: unknown;
  readonly isCancelable: boolean;
  readonly canIntercept: boolean;
  readonly hashChange: boolean;
  readonly formData?: FormData;
  readonly info?: unknown;
}

export interface Interception {
  readonly url: string;
  readonly scroll: string | undefined;
  readonly focusReset: string | undefined;
}

// The Navigation API marks its result promises as handled, so an ignored rejection is not reported.
const handled = <T>(promise: Promise<T>): Promise<T> => {
  void Promise.allSettled([promise]);
  return promise;
};

// `NavigationResult` with both promises present, as browsers return it.
export interface FakeResult {
  readonly committed: Promise<NavigationHistoryEntry>;
  readonly finished: Promise<NavigationHistoryEntry>;
}

// Clicks a memory navigation followed, so another one, such as one a test left started, does not take the click
// for one the page prevented.
const followed = new WeakSet<Event>();

const abortError = (): DOMException => new DOMException("The navigation was aborted.", "AbortError");

export class FakeNavigation extends EventTarget {
  readonly loads: string[] = [];
  readonly interceptions: Interception[] = [];
  /** Whether a back or forward navigation fires a cancelable `navigate` event. */
  isTraversalCancelable = true;
  private list: Entry[];
  private index = 0;
  private nextKey = 1;
  private nextId = 1;
  // Aborts the navigation whose handlers are still running, as a newer navigation does in browsers.
  private abortOngoing: (() => void) | null = null;

  // Whether a plain click on a link in the document navigates, as in browsers, while something listens to `navigate`.
  private readonly followsLinks: boolean;
  private navigateListeners = 0;
  private stopFollowing: (() => void) | null = null;

  constructor(url = "https://app.test/", options: { followLinks?: boolean } = {}) {
    super();
    this.list = [{ url, key: "0", id: "0", state: undefined }];
    this.followsLinks = options.followLinks === true;
  }

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    super.addEventListener(type, listener, options);
    if (type === "navigate" && listener !== null && this.followsLinks) {
      this.navigateListeners += 1;
      if (this.navigateListeners === 1) {
        this.stopFollowing = this.followLinks();
      }
    }
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void {
    super.removeEventListener(type, listener, options);
    if (type === "navigate" && listener !== null && this.followsLinks && this.navigateListeners > 0) {
      this.navigateListeners -= 1;
      if (this.navigateListeners === 0) {
        this.stopFollowing?.();
        this.stopFollowing = null;
      }
    }
  }

  // Listens after the page's own handlers, on the document, so a click a handler prevented, such as a `Link`
  // with `replace`, is left to it.
  private followLinks(): (() => void) | null {
    const document = (globalThis as { document?: Document }).document;
    if (document === undefined) {
      return null;
    }
    const onClick = (event: MouseEvent): void => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        anchor === null ||
        (event.defaultPrevented && !followed.has(event)) ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        anchor.hasAttribute("download") ||
        !["", "_self"].includes(anchor.getAttribute("target") ?? "")
      ) {
        return;
      }
      const url = new URL(anchor.getAttribute("href") ?? "", this.currentEntry.url);
      if (url.origin !== new URL(this.currentEntry.url).origin) {
        return;
      }
      event.preventDefault();
      followed.add(event);
      this.navigate(url.href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }

  get currentEntry(): { url: string; key: string; id: string; index: number; getState: () => unknown } {
    const entry = this.list[this.index];
    if (entry === undefined) {
      throw new Error("No current entry.");
    }
    return { url: entry.url, key: entry.key, id: entry.id, index: this.index, getState: () => entry.state };
  }

  entries(): { url: string; key: string; id: string; index: number; getState: () => unknown }[] {
    return this.list.map((entry, index) => ({
      url: entry.url,
      key: entry.key,
      id: entry.id,
      index,
      getState: () => entry.state,
    }));
  }

  get historyUrls(): string[] {
    return this.list.map((entry) => entry.url);
  }

  navigate(
    url: string,
    options: { history?: "push" | "replace" | "auto"; state?: unknown; info?: unknown } = {},
  ): FakeResult {
    const destination = new URL(url, this.currentEntry.url).href;
    // As in browsers, "auto" replaces the entry when the URL is the current one, fragment included.
    const isReplace =
      options.history === "replace" || (options.history !== "push" && destination === this.currentEntry.url);
    return this.run({
      url: destination,
      navigationType: isReplace ? "replace" : "push",
      // As in browsers, a replace keeps the entry's key and gives it a new id.
      key: isReplace ? this.currentEntry.key : String(this.nextKey++),
      state: options.state,
      isCancelable: true,
      canIntercept: new URL(destination).origin === new URL(this.currentEntry.url).origin,
      hashChange: this.isHashChange(destination),
      info: options.info,
    });
  }

  /** URLs that a browser would have loaded as new documents, because no handler intercepted them, oldest first. */
  get documentLoads(): readonly string[] {
    return this.loads;
  }

  // A form submission, as a POST to `url` from a form on the current page.
  submit(url: string | URL, formData: FormData): FakeResult {
    const destination = new URL(url, this.currentEntry.url).href;
    return this.run({
      url: destination,
      navigationType: "push",
      key: String(this.nextKey++),
      state: undefined,
      isCancelable: true,
      canIntercept: true,
      hashChange: false,
      formData,
    });
  }

  reload(options: { state?: unknown; info?: unknown } = {}): FakeResult {
    const entry = this.currentEntry;
    return this.run({
      url: entry.url,
      navigationType: "reload",
      key: entry.key,
      state: "state" in options ? options.state : entry.getState(),
      isCancelable: true,
      canIntercept: true,
      hashChange: false,
      info: options.info,
    });
  }

  back(): FakeResult {
    const entry = this.list[this.index - 1];
    if (entry === undefined) {
      throw new Error("No entry to go back to.");
    }
    return this.traverseTo(entry.key);
  }

  forward(): FakeResult {
    const entry = this.list[this.index + 1];
    if (entry === undefined) {
      throw new Error("No entry to go forward to.");
    }
    return this.traverseTo(entry.key);
  }

  get canGoBack(): boolean {
    return this.index > 0;
  }

  get canGoForward(): boolean {
    return this.index < this.list.length - 1;
  }

  traverseTo(key: string, options: { info?: unknown } = {}): FakeResult {
    const entry = this.list.find((candidate) => candidate.key === key);
    if (entry === undefined) {
      const error = new DOMException("No entry with that key.", "InvalidStateError");
      return { committed: handled(Promise.reject(error)), finished: handled(Promise.reject(error)) };
    }
    if (key === this.currentEntry.key) {
      // Traversing to the current entry fires no event and resolves with it.
      const current = Promise.resolve(this.currentEntry as unknown as NavigationHistoryEntry);
      return { committed: current, finished: current };
    }
    return this.run({
      url: entry.url,
      navigationType: "traverse",
      key,
      state: entry.state,
      isCancelable: this.isTraversalCancelable,
      canIntercept: true,
      hashChange: this.isHashChange(entry.url, true),
      info: options.info,
    });
  }

  // Same URL without fragments, and for a push or replace a destination with a fragment, possibly empty;
  // for a traversal, a different fragment, where none differs from an empty one.
  private isHashChange(url: string, isTraversal = false): boolean {
    const fragmentOf = (href: string): string | null => (href.includes("#") ? href.slice(href.indexOf("#")) : null);
    const current = new URL(this.currentEntry.url);
    const next = new URL(url);
    const fragments = [fragmentOf(next.href), fragmentOf(current.href)];
    current.hash = "";
    next.hash = "";
    if (next.href !== current.href) {
      return false;
    }
    return isTraversal ? fragments[0] !== fragments[1] : fragments[0] !== null;
  }

  private commit(init: FakeNavigateEventInit): void {
    const from = this.currentEntry;
    const id = init.navigationType === "reload" ? from.id : String(this.nextId++);
    const entry = { url: init.url, key: init.key, id, state: init.state };
    if (init.navigationType === "traverse") {
      this.index = this.list.findIndex((candidate) => candidate.key === init.key);
    } else if (init.navigationType === "replace" || init.navigationType === "reload") {
      this.list[this.index] = entry;
    } else {
      this.list = [...this.list.slice(0, this.index + 1), entry];
      this.index = this.list.length - 1;
    }
    this.dispatchEvent(Object.assign(new Event("currententrychange"), { navigationType: init.navigationType, from }));
  }

  private run(init: FakeNavigateEventInit): FakeResult {
    this.abortOngoing?.();
    this.abortOngoing = null;
    const controller = new AbortController();
    const handlers: NavigationInterceptHandler[] = [];
    let isPrevented = false;
    const event = Object.assign(new Event("navigate", { cancelable: init.isCancelable }), {
      destination: {
        url: init.url,
        key: init.key,
        // As in browsers, only a traversal's destination is an entry with an index.
        index: init.navigationType === "traverse" ? this.list.findIndex((candidate) => candidate.key === init.key) : -1,
        getState: () => init.state,
      },
      navigationType: init.navigationType,
      canIntercept: init.canIntercept,
      hashChange: init.hashChange,
      downloadRequest: null,
      formData: init.formData ?? null,
      info: init.info,
      userInitiated: false,
      signal: controller.signal,
      intercept: (options: NavigationInterceptOptions = {}) => {
        this.interceptions.push({ url: init.url, scroll: options.scroll, focusReset: options.focusReset });
        if (options.handler !== undefined) {
          handlers.push(options.handler);
        }
      },
    });
    const preventDefault = event.preventDefault.bind(event);
    event.preventDefault = () => {
      if (!init.isCancelable) {
        return;
      }
      isPrevented = true;
      preventDefault();
    };
    this.dispatchEvent(event);

    if (isPrevented) {
      return { committed: handled(Promise.reject(abortError())), finished: handled(Promise.reject(abortError())) };
    }
    if (handlers.length === 0 && !init.hashChange) {
      // Not intercepted: the browser would load another document.
      this.loads.push(init.url);
      return { committed: new Promise(() => {}), finished: new Promise(() => {}) };
    }
    this.commit(init);
    const entry = this.currentEntry as unknown as NavigationHistoryEntry;
    const finished = new Promise<NavigationHistoryEntry>((resolve, reject) => {
      const abort = (): void => {
        controller.abort(abortError());
        reject(abortError());
      };
      this.abortOngoing = abort;
      // A handler that settles after a newer navigation began neither settles this one again nor clears
      // the newer one.
      void (async () => {
        try {
          await Promise.all(handlers.map((handler) => handler()));
          resolve(entry);
        } catch (error) {
          reject(error);
        } finally {
          if (this.abortOngoing === abort) {
            this.abortOngoing = null;
          }
        }
      })();
    });
    return { committed: Promise.resolve(entry), finished: handled(finished) };
  }
}

export const asNavigation = (fake: FakeNavigation): Navigation => fake as unknown as Navigation;

/** Options of {@link createMemoryNavigation}. */
export interface MemoryNavigationOptions {
  /**
   * Follows plain clicks on same-origin links in the document while something listens to `navigate`, as a browser
   * would, so a test can click a link. An element limits it to the links in it.
   *
   * @defaultValue `true` when a `document` exists
   */
  readonly followLinks?: boolean | Element | undefined;
}

/** An in-memory navigation, as {@link createMemoryNavigation} creates it. */
export interface MemoryNavigation extends RouterNavigation {
  /** Submits a form as a browser would: a `navigate` event with `formData`, as a POST to `url`. */
  submit(url: string | URL, formData: FormData): NavigationResult;
  /** URLs that a browser would have loaded as new documents, because no handler intercepted them, oldest first. */
  readonly documentLoads: readonly string[];
}

/**
 * Creates an in-memory navigation, to pass as `createRouter({ navigation })` in tests, on Node, or in an embedded
 * view. It starts with one history entry at `url`, and its `navigate()`, `reload()`, `back()`, `forward()`,
 * `traverseTo()`, and `submit()` fire the `navigate` event the router handles. A navigation no handler intercepts is
 * recorded in `documentLoads` instead of loading a document. While a router is started on it, a plain click on a
 * same-origin link in the document navigates, as in a browser; a click a handler prevented, a modified click, and a
 * link with `download` or another `target` are left alone. For React tests, `createTestNavigation` from
 * `@codenhub/router/testing` runs each navigation inside `act`.
 *
 * @example
 * ```ts
 * const navigation = createMemoryNavigation("/users/42");
 * const router = createRouter({ routes, navigation });
 * router.start();
 * await router.navigate("/users/:id", { params: { id: "7" } });
 * ```
 *
 * @param url - The first entry's URL, absolute or a path on `http://localhost`.
 * @param options - Whether it follows link clicks in the document.
 * @returns A navigation the router can follow.
 */
export function createMemoryNavigation(
  url: string | URL = "/",
  options: MemoryNavigationOptions = {},
): MemoryNavigation {
  const followLinks = options.followLinks ?? typeof document !== "undefined";
  // Limiting the links followed to an element's is the navigation layer's to build; until then an element follows
  // the whole document's.
  const fake = new FakeNavigation(new URL(url, "http://localhost").href, { followLinks: followLinks !== false });
  return fake as unknown as MemoryNavigation;
}

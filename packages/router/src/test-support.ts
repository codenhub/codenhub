// A Navigation API stand-in for unit tests, since jsdom has none. It models what the router relies on:
// the `navigate` event with `intercept()` and `preventDefault()`, `currententrychange` on commit, and the
// `committed` and `finished` promises. Browser tests cover the real API.

interface Entry {
  readonly url: string;
  readonly key: string;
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

const abortError = (): DOMException => new DOMException("The navigation was aborted.", "AbortError");

export class FakeNavigation extends EventTarget {
  readonly loads: string[] = [];
  readonly interceptions: Interception[] = [];
  /** Whether a back or forward navigation fires a cancelable `navigate` event. */
  isTraversalCancelable = true;
  private entries: Entry[];
  private index = 0;
  private nextKey = 1;

  constructor(url = "https://app.test/") {
    super();
    this.entries = [{ url, key: "0", state: undefined }];
  }

  get currentEntry(): { url: string; key: string } {
    const entry = this.entries[this.index];
    if (entry === undefined) {
      throw new Error("No current entry.");
    }
    return entry;
  }

  get historyUrls(): string[] {
    return this.entries.map((entry) => entry.url);
  }

  navigate(url: string, options: { history?: "push" | "replace" | "auto"; state?: unknown } = {}): FakeResult {
    const destination = new URL(url, this.currentEntry.url).href;
    return this.run({
      url: destination,
      navigationType: options.history === "replace" ? "replace" : "push",
      key: String(this.nextKey++),
      state: options.state,
      isCancelable: true,
      canIntercept: new URL(destination).origin === new URL(this.currentEntry.url).origin,
      hashChange: this.isHashChange(destination),
    });
  }

  // A form submission, as a POST to `url` from a form on the current page.
  submit(url: string, formData: FormData): FakeResult {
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

  reload(): FakeResult {
    const entry = this.currentEntry;
    return this.run({
      url: entry.url,
      navigationType: "reload",
      key: entry.key,
      state: undefined,
      isCancelable: true,
      canIntercept: true,
      hashChange: false,
    });
  }

  back(): FakeResult {
    const entry = this.entries[this.index - 1];
    if (entry === undefined) {
      throw new Error("No entry to go back to.");
    }
    return this.traverseTo(entry.key);
  }

  traverseTo(key: string): FakeResult {
    const entry = this.entries.find((candidate) => candidate.key === key);
    if (entry === undefined) {
      const error = new DOMException("No entry with that key.", "InvalidStateError");
      return { committed: handled(Promise.reject(error)), finished: handled(Promise.reject(error)) };
    }
    return this.run({
      url: entry.url,
      navigationType: "traverse",
      key,
      state: entry.state,
      isCancelable: this.isTraversalCancelable,
      canIntercept: true,
      hashChange: this.isHashChange(entry.url),
    });
  }

  private isHashChange(url: string): boolean {
    const current = new URL(this.currentEntry.url);
    const next = new URL(url);
    return next.hash !== current.hash && next.href.replace(next.hash, "") === current.href.replace(current.hash, "");
  }

  private commit(init: FakeNavigateEventInit): void {
    const entry = { url: init.url, key: init.key, state: init.state };
    if (init.navigationType === "traverse") {
      this.index = this.entries.findIndex((candidate) => candidate.key === init.key);
    } else if (init.navigationType === "replace" || init.navigationType === "reload") {
      this.entries[this.index] = entry;
    } else {
      this.entries = [...this.entries.slice(0, this.index + 1), entry];
      this.index = this.entries.length - 1;
    }
    this.dispatchEvent(new Event("currententrychange"));
  }

  private run(init: FakeNavigateEventInit): FakeResult {
    const handlers: NavigationInterceptHandler[] = [];
    let isPrevented = false;
    const event = Object.assign(new Event("navigate", { cancelable: init.isCancelable }), {
      destination: { url: init.url, key: init.key, getState: () => init.state },
      navigationType: init.navigationType,
      canIntercept: init.canIntercept,
      hashChange: init.hashChange,
      downloadRequest: null,
      formData: init.formData ?? null,
      userInitiated: false,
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
    const finished = (async (): Promise<NavigationHistoryEntry> => {
      await Promise.all(handlers.map((handler) => handler()));
      return entry;
    })();
    return { committed: Promise.resolve(entry), finished: handled(finished) };
  }
}

export const asNavigation = (fake: FakeNavigation): Navigation => fake as unknown as Navigation;

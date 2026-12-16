// The in-memory and History API navigations share one event and promise lifecycle.
import { isSameOrigin, URLS, type UrlCodec } from "./internal";

/** A slot in the known part of the document's history. */
export interface BaseEntry {
  readonly url: string;
  readonly key: string;
  readonly id: string;
  readonly state: unknown;
}

/** How this navigation follows DOM actions and converts their URLs. */
export interface NavigationBaseOptions {
  readonly followLinks: boolean | Element;
  readonly codec: UrlCodec;
  /** Simultaneous memory navigations distinguish one another's clicks from a page cancellation. */
  readonly followed?: WeakSet<Event>;
}

/** A navigation's result, with both promises, as browsers return it. */
export interface BaseResult {
  readonly committed: Promise<NavigationHistoryEntry>;
  readonly finished: Promise<NavigationHistoryEntry>;
}

const abortError = () => new DOMException("The navigation was aborted.", "AbortError");

// Webviews that need the fallback can predate Promise.withResolvers.
const pendingEntry = () => {
  let resolve!: (entry: NavigationHistoryEntry) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<NavigationHistoryEntry>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

/** Keeps the same result alive from a traversal request through its eventual popstate. */
export class NavigationTask {
  readonly committed = pendingEntry();
  readonly finished = pendingEntry();
  readonly result: BaseResult = { committed: this.committed.promise, finished: this.finished.promise };

  constructor() {
    // Browsers mark both as handled even if a caller ignores one of them.
    void Promise.allSettled([this.result.committed, this.result.finished]);
  }

  reject(error: unknown = abortError()): void {
    this.committed.reject(error);
    this.finished.reject(error);
  }
}

// Entries keep their own copy of state and hand out a fresh one, as a browser stores it serialized.
const readState = (entry: BaseEntry): unknown => structuredClone(entry.state);

// A navigation whose state cannot be cloned fails before its navigate event, as the Navigation API's does.
const earlyError = (error: unknown): BaseResult => {
  const task = new NavigationTask();
  task.reject(error);
  return task.result;
};

const view = (entry: BaseEntry, index: number) =>
  Object.assign(new EventTarget(), {
    url: entry.url,
    key: entry.key,
    id: entry.id,
    index,
    sameDocument: true,
    ondispose: null,
    getState: () => readState(entry),
  });

interface Move {
  readonly entry: BaseEntry;
  readonly type: NavigationType;
  readonly info?: unknown;
  readonly source?: Event;
  readonly formData?: FormData;
  readonly observed?: boolean;
  readonly index?: number;
  readonly cancelable?: boolean;
  readonly userInitiated?: boolean;
  readonly cancel?: () => void;
  readonly resume?: boolean;
}

// DOM actions pass through navigate() too, so the React test adapter can wrap all visits the same way.
const source = Symbol();
interface VisitOptions extends NavigationNavigateOptions {
  readonly [source]?: { event?: Event; formData?: FormData };
}

const targetsSelf = (target: string | null): boolean => {
  const name = target ?? document.querySelector("base[target]")?.getAttribute("target") ?? "";
  return name === "" || name.toLowerCase() === "_self";
};

const isFragment = (from: string, to: string, traverse: boolean): boolean => {
  const [before] = from.split("#");
  const [after, ...newHash] = to.split("#");
  return before === after && (traverse ? from !== to : newHash.length > 0);
};

/** The shared navigation engine. Subclasses supply the storage and document effects. */
export abstract class NavigationBase extends EventTarget {
  readonly [URLS]: UrlCodec;
  protected list: BaseEntry[];
  protected index: number;
  private readonly scope: boolean | Element;
  private readonly followed: WeakSet<Event> | undefined;
  private readonly listeners = new Set<{
    listener: EventListenerOrEventListenerObject;
    capture: boolean;
    remove: () => void;
  }>();
  private abortOngoing: (() => void) | null = null;
  private sequence = 0;

  constructor(entries: readonly BaseEntry[], index: number, options: NavigationBaseOptions) {
    super();
    this.list = [...entries];
    this.index = index;
    this.scope = options.followLinks;
    this.followed = options.followed;
    this[URLS] = options.codec;
  }

  protected nextId(): string {
    return String(++this.sequence);
  }
  protected active(_active: boolean): void {}
  protected sync(_visit = false): void {}
  protected intercepted(_url: string, _options: NavigationInterceptOptions): void {}
  protected savePosition(): void {}
  protected commitEntry(_entry: BaseEntry, _type: NavigationType, _index: number, _observed: boolean): void {}
  protected committed(): void {}
  protected scroll(_url: string, _type: NavigationType): void {}
  protected afterHandlers(_focus: Element | null): void {}
  protected focused(): Element | null {
    return null;
  }
  protected abstract notIntercepted(url: string, type: NavigationType, source?: Event, formData?: FormData): void;
  protected nativeFragment(_url: string, _type: NavigationType, _source?: Event): boolean {
    return false;
  }

  // Listening to navigate is the router's start/stop boundary. Account for duplicate registrations,
  // once and AbortSignal too, since EventTarget removes those listeners without calling our override.
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    if (type !== "navigate" || listener === null) {
      super.addEventListener(type, listener, options);
      return;
    }
    const opts = typeof options === "boolean" ? { capture: options } : options;
    const capture = opts?.capture ?? false;
    if (opts?.signal?.aborted || this.find(listener, capture)) {
      return;
    }
    const invoke = (event: Event) => {
      if (opts?.once) {
        record.remove();
      }
      if (typeof listener === "function") {
        listener.call(this, event);
      } else {
        listener.handleEvent(event);
      }
    };
    const record = {
      listener,
      capture,
      remove: () => {
        super.removeEventListener(type, invoke, capture);
        opts?.signal?.removeEventListener("abort", record.remove);
        if (this.listeners.delete(record) && this.listeners.size === 0) {
          this.follow(false);
        }
      },
    };
    this.listeners.add(record);
    super.addEventListener(type, invoke, options);
    opts?.signal?.addEventListener("abort", record.remove, { once: true });
    if (this.listeners.size === 1) {
      this.follow(true);
    }
  }

  private find(listener: EventListenerOrEventListenerObject | null, capture: boolean) {
    return Array.from(this.listeners).find((record) => record.listener === listener && record.capture === capture);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void {
    if (type === "navigate") {
      this.find(listener, typeof options === "boolean" ? options : (options?.capture ?? false))?.remove();
    } else {
      super.removeEventListener(type, listener, options);
    }
  }

  private follow(start: boolean): void {
    this.active(start);
    if (!this.scope || typeof document === "undefined") {
      return;
    }
    const root = this.scope === true ? document : this.scope;
    if (start) {
      root.addEventListener("click", this.click);
      root.addEventListener("submit", this.submitForm);
    } else {
      root.removeEventListener("click", this.click);
      root.removeEventListener("submit", this.submitForm);
    }
  }

  private readonly click = (event: Event): void => {
    if (
      !(event instanceof MouseEvent) ||
      (event.defaultPrevented && !this.followed?.has(event)) ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    // A click in a component's open shadow root reaches this listener retargeted to the component, but its path
    // still holds the link, as the browser's own activation finds it. A closed root's path ends at the component.
    const link = event
      .composedPath()
      .find((node): node is Element => node instanceof Element && node.matches("a[href], area[href]"));
    if (!link || link.hasAttribute("download") || !targetsSelf(link.getAttribute("target"))) {
      return;
    }
    const url = this[URLS].fromHref(link.getAttribute("href") ?? "");
    if (url && isSameOrigin(url, new URL(this.currentEntry.url))) {
      this.navigate(url, { [source]: { event } });
    }
  };

  private readonly submitForm = (event: Event): void => {
    const form = event.target;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement)) {
      return;
    }
    const button = event instanceof SubmitEvent ? event.submitter : null;
    const field = (name: string) => button?.getAttribute("form" + name) ?? form.getAttribute(name);
    const method = field("method")?.toLowerCase();
    if (method === "dialog" || !targetsSelf(field("target"))) {
      return;
    }
    const action = field("action");
    const url = action ? this[URLS].fromHref(action) : new URL(this.currentEntry.url);
    if (!url || !isSameOrigin(url, new URL(this.currentEntry.url))) {
      return;
    }
    // All POST encodings expose the same successful controls as FormData. The browser owns encoding
    // (including formenctype) when no handler takes the submission.
    const data = new FormData(form, button);
    if (method === "post") {
      this.navigate(url, { [source]: { event, formData: data } });
      return;
    }
    const query = new URLSearchParams();
    for (const [key, value] of data) {
      query.append(key, typeof value === "string" ? value : value.name);
    }
    url.search = query.toString();
    this.navigate(url, { [source]: { event } });
  };

  get currentEntry() {
    const entry = this.list[this.index];
    if (!entry) {
      throw new Error("No current entry.");
    }
    return view(entry, this.index);
  }

  entries(): NavigationHistoryEntry[] {
    return this.list.map(view);
  }
  get canGoBack(): boolean {
    return this.index > 0;
  }
  get canGoForward(): boolean {
    return this.index + 1 < this.list.length;
  }

  navigate(url: string | URL, options: VisitOptions = {}): BaseResult {
    let state: unknown;
    try {
      state = structuredClone(options.state);
    } catch (error) {
      return earlyError(error);
    }
    this.sync(true);
    const current = this.currentEntry;
    const href = new URL(url, current.url).href;
    const replace = options.history === "replace" || (options.history !== "push" && href === current.url);
    const dom = options[source];
    return this.run({
      type: replace ? "replace" : "push",
      entry: { url: href, key: replace ? current.key : this.nextId(), id: this.nextId(), state },
      info: options.info,
      ...(dom?.event && { source: dom.event }),
      ...(dom?.formData && { formData: dom.formData }),
    });
  }

  /** Submits a POST as a navigate event carrying the original form data. */
  submit(url: string | URL, formData: FormData): BaseResult {
    return this.navigate(url, { [source]: { formData } });
  }

  reload(options: NavigationReloadOptions = {}): BaseResult {
    let state: unknown;
    try {
      state = "state" in options ? structuredClone(options.state) : undefined;
    } catch (error) {
      return earlyError(error);
    }
    this.sync(true);
    const { key, id, url } = this.currentEntry;
    return this.run({
      type: "reload",
      entry: { key, id, url, state: "state" in options ? state : this.list[this.index]?.state },
      info: options.info,
    });
  }

  back(options?: NavigationOptions): BaseResult {
    this.sync();
    return this.traverseTo(this.list[this.index - 1]?.key ?? "", options);
  }

  forward(options?: NavigationOptions): BaseResult {
    this.sync();
    return this.traverseTo(this.list[this.index + 1]?.key ?? "", options);
  }

  traverseTo(key: string, options?: NavigationOptions): BaseResult {
    this.sync();
    const task = new NavigationTask();
    const index = this.list.findIndex((entry) => entry.key === key);
    const entry = this.list[index];
    if (!entry) {
      task.reject(new DOMException("No entry with that key.", "InvalidStateError"));
    } else if (index === this.index) {
      const current = this.currentEntry;
      task.committed.resolve(current);
      task.finished.resolve(current);
    } else {
      this.abortOngoing?.();
      this.traverse(entry, index, options?.info, task);
    }
    return task.result;
  }

  protected traverse(entry: BaseEntry, index: number, info: unknown, task: NavigationTask): void {
    this.run({ type: "traverse", entry, index, info }, task);
  }

  protected adopt(entry: BaseEntry, type: NavigationType, index: number, observed: boolean): NavigationHistoryEntry {
    const from = this.currentEntry;
    const next = type === "push" ? this.index + 1 : type === "traverse" ? index : this.index;
    // Write before editing the list. A DataCloneError must leave even the forward stack intact.
    this.commitEntry(entry, type, Math.max(0, next), observed);
    if (next < 0) {
      this.list = [entry];
    } else if (type === "push") {
      this.list.splice(next, Infinity, entry);
    } else {
      this.list[next] = entry;
    }
    this.index = Math.max(0, next);
    this.committed();
    const current = this.currentEntry;
    this.dispatchEvent(
      Object.assign(new Event("currententrychange"), {
        navigationType: type,
        from: next < 0 ? Object.assign(from, { index: -1 }) : from,
      }),
    );
    return current;
  }

  protected run(move: Move, task = new NavigationTask()): BaseResult {
    this.abortOngoing?.();
    const { entry, type, source, index = -1 } = move;
    const { url } = entry;
    const from = this.currentEntry;
    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => {
      this.abortOngoing = null;
      const error = abortError();
      task.reject(error);
      controller.abort(error);
    };
    this.abortOngoing = abort;
    const handlers: NavigationInterceptHandler[] = [];
    const hashChange = type !== "reload" && !move.formData && isFragment(from.url, url, type === "traverse");
    const canIntercept = isSameOrigin(new URL(url), new URL(from.url));
    let intercepted = false;
    let manualScroll = false;
    let manualFocus = false;
    let scrolled = false;
    let committed = false;
    const scroll = () => {
      if (!committed || scrolled || signal.aborted || this.abortOngoing !== abort) {
        return;
      }
      scrolled = true;
      this.scroll(url, type);
    };
    const event = Object.assign(new Event("navigate", { cancelable: move.cancelable ?? true }), {
      destination: {
        url,
        key: entry.key,
        id: entry.id,
        index,
        sameDocument: !!move.observed || type === "traverse" || hashChange,
        getState: () => readState(entry),
      },
      navigationType: type,
      canIntercept,
      hashChange,
      downloadRequest: null,
      formData: move.formData ?? null,
      info: move.info,
      userInitiated: move.userInitiated ?? !!source,
      signal,
      scroll,
      intercept: (options: NavigationInterceptOptions = {}) => {
        if (!canIntercept) {
          throw new DOMException("Cannot intercept this navigation.", "SecurityError");
        }
        intercepted = true;
        this.intercepted(url, options);
        if (options.scroll) {
          manualScroll = options.scroll === "manual";
        }
        if (options.focusReset) {
          manualFocus = options.focusReset === "manual";
        }
        if (options.handler) {
          handlers.push(options.handler);
        }
      },
    });
    if (move.cancel && event.cancelable) {
      // A subscriber may replay from inside the navigate listener. Queue the return before
      // preventDefault() hands control back to that subscriber.
      const prevent = event.preventDefault.bind(event);
      event.preventDefault = () => {
        if (!event.defaultPrevented) {
          prevent();
          if (event.defaultPrevented) {
            move.cancel?.();
          }
        }
      };
    }
    const focus = this.focused();
    this.dispatchEvent(event);
    if ((intercepted || event.defaultPrevented) && source) {
      this.followed?.add(source);
      source.preventDefault();
    }
    if (signal.aborted) {
      return task.result;
    }
    if (event.defaultPrevented) {
      abort();
      return task.result;
    }
    const fail = (error: unknown) => {
      if (signal.aborted) {
        return;
      }
      this.abortOngoing = null;
      task.reject(error);
      this.dispatchEvent(Object.assign(new Event("navigateerror"), { error }));
    };
    try {
      if (!intercepted && !move.observed && type !== "traverse") {
        if (!hashChange) {
          this.notIntercepted(url, type, source, move.formData);
          return task.result;
        }
        if (this.nativeFragment(url, type, source)) {
          return task.result;
        }
        source?.preventDefault();
      }
      if (!move.resume) {
        this.savePosition();
      }
      const current = this.adopt(entry, type, index, !!move.observed);
      committed = true;
      task.committed.resolve(current);
      if (signal.aborted) {
        return task.result;
      }
      void (async () => {
        try {
          await Promise.all(handlers.map((handler) => handler()));
          if (signal.aborted) {
            return;
          }
          if (!move.resume) {
            if (!manualFocus && intercepted) {
              this.afterHandlers(focus);
            }
            if (!manualScroll) {
              scroll();
            }
          }
          if (signal.aborted) {
            return;
          }
          this.abortOngoing = null;
          this.dispatchEvent(new Event("navigatesuccess"));
          task.finished.resolve(current);
        } catch (error) {
          fail(error);
        }
      })();
    } catch (error) {
      fail(error);
    }
    return task.result;
  }
}

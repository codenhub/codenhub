// The Navigation-API-shaped engine shared by the memory and history navigations: the entry list, dispatching
// `navigate`, collecting `intercept()` handlers, the `committed` and `finished` promises, aborting the ongoing
// navigation, traversal, and following document clicks and submissions.
import type { UrlCodec } from "./internal";

/** An entry of a {@link NavigationBase}. */
export interface BaseEntry {
  readonly url: string;
  /** The entry's slot in the history, which a replace keeps. */
  readonly key: string;
  /** The entry itself, which a replace changes. */
  readonly id: string;
  readonly state: unknown;
}

/** Options of a {@link NavigationBase}. */
export interface NavigationBaseOptions {
  /** Whether it follows plain clicks and form submissions in the document, or in an element. */
  readonly followLinks: boolean | Element;
  /** How app URLs become document hrefs and back. */
  readonly codec: UrlCodec;
}

/** A navigation's result, with both promises, as browsers return it. */
export interface BaseResult {
  readonly committed: Promise<NavigationHistoryEntry>;
  readonly finished: Promise<NavigationHistoryEntry>;
}

/** The engine of a Navigation-API-shaped object; subclasses supply how an entry commits and what is not handled. */
export abstract class NavigationBase extends EventTarget {
  constructor(entries: readonly BaseEntry[], index: number, options: NavigationBaseOptions) {
    super();
    void entries;
    void index;
    void options;
    throw new Error("not implemented");
  }

  /** Writes an entry, as an array write or a `history` call. */
  protected abstract commitEntry(entry: BaseEntry, type: NavigationType, index: number): void;
  /** Handles a navigation no handler intercepted, such as by loading a document. */
  protected abstract notIntercepted(url: string, type: NavigationType): void;
  /** Runs after a handled navigation's handlers settle, such as to restore scroll and focus. */
  protected abstract afterHandlers(url: string, type: NavigationType): void;

  get currentEntry(): NavigationHistoryEntry | null {
    throw new Error("not implemented");
  }

  entries(): NavigationHistoryEntry[] {
    throw new Error("not implemented");
  }

  get canGoBack(): boolean {
    throw new Error("not implemented");
  }

  get canGoForward(): boolean {
    throw new Error("not implemented");
  }

  navigate(url: string, options?: NavigationNavigateOptions): BaseResult {
    void url;
    void options;
    throw new Error("not implemented");
  }

  /** Submits a form: a `navigate` event with `formData`, as a POST to `url`. */
  submit(url: string | URL, formData: FormData): BaseResult {
    void url;
    void formData;
    throw new Error("not implemented");
  }

  reload(options?: NavigationReloadOptions): BaseResult {
    void options;
    throw new Error("not implemented");
  }

  traverseTo(key: string, options?: NavigationOptions): BaseResult {
    void key;
    void options;
    throw new Error("not implemented");
  }

  back(options?: NavigationOptions): BaseResult {
    void options;
    throw new Error("not implemented");
  }

  forward(options?: NavigationOptions): BaseResult {
    void options;
    throw new Error("not implemented");
  }
}

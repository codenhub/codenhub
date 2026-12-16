import { RouterError } from "./errors";
import { NavigationBase, type BaseEntry, type BaseResult, type NavigationTask } from "./navigation-base";
import type { RouterNavigation } from "./types";

const followed = new WeakSet<Event>();

class Memory extends NavigationBase {
  readonly loads: string[] = [];

  constructor(url: string, options: MemoryNavigationOptions) {
    super([{ url, key: "0", id: "0", state: undefined }], 0, {
      followLinks: options.followLinks ?? false,
      followed,
      codec: {
        toHref: (target) => target.href,
        fromHref: (href) => {
          try {
            return new URL(href, this.currentEntry.url);
          } catch {
            return null;
          }
        },
      },
    });
  }

  get documentLoads(): readonly string[] {
    return this.loads;
  }

  protected override notIntercepted(url: string, _type: NavigationType, source?: Event, formData?: FormData): void {
    this.loads.push(url);
    if (!source && formData) {
      throw new RouterError("router.method_not_allowed", "No action handles this submission.");
    }
  }
}

/** The scroll and focus choices recorded by the package's tests. */
export interface Interception {
  readonly url: string;
  readonly scroll: string | undefined;
  readonly focusReset: string | undefined;
}

/** The navigation result with both promises present. */
export type FakeResult = BaseResult;

/** The package's test navigation, including controls that stay out of the public factory. */
export class FakeNavigation extends Memory {
  readonly interceptions: Interception[] = [];
  isTraversalCancelable = true;

  constructor(url = "https://app.test/", options: MemoryNavigationOptions = {}) {
    super(url, options);
  }

  get historyUrls(): string[] {
    return this.list.map((entry) => entry.url);
  }

  protected override intercepted(url: string, options: NavigationInterceptOptions): void {
    this.interceptions.push({ url, scroll: options.scroll, focusReset: options.focusReset });
  }

  protected override traverse(entry: BaseEntry, index: number, info: unknown, task: NavigationTask): void {
    this.run({ type: "traverse", entry, index, info, cancelable: this.isTraversalCancelable }, task);
  }
}

/** Adapts the package's fake to tests that stub the browser's full Navigation API. */
export const asNavigation = (fake: FakeNavigation): Navigation => fake as unknown as Navigation;

/** Options of {@link createMemoryNavigation}. */
export interface MemoryNavigationOptions {
  /**
   * Follows same-origin links and form submissions while something listens to `navigate`, as a browser
   * would, so a test can click a link. An element limits it to that element: a view embedded in another page passes
   * the element it renders into, or every relative link of the host page navigates the view.
   *
   * @defaultValue `true` when a `document` exists
   */
  readonly followLinks?: boolean | Element | undefined;
}

/** An in-memory navigation, as {@link createMemoryNavigation} creates it. */
export interface MemoryNavigation extends RouterNavigation {
  /**
   * Submits a form as a browser would: a `navigate` event with `formData`, as a POST to `url`. An unhandled
   * submission is recorded in `documentLoads` and rejects with `router.method_not_allowed`.
   */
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
 * link with `download` or another `target` are left alone. An embedded view passes `followLinks: rootElement`, the
 * element it renders into, so the host page's links keep working. Unlike a browser, it lets a `navigate` listener,
 * such as a blocker, cancel every back, forward, and `traverseTo()`: browsers let a page cancel a traversal only after
 * a user interaction, once per interaction, so code that goes back after an async save, with no click since, is held
 * here and goes through in a browser. For React tests, `createTestNavigation` from `hadar/testing` runs each
 * navigation inside `act`.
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
 * @param options - Where it follows clicks and form submissions.
 * @returns A navigation the router can follow.
 */
export function createMemoryNavigation(
  url: string | URL = "/",
  options: MemoryNavigationOptions = {},
): MemoryNavigation {
  const followLinks = options.followLinks ?? typeof document !== "undefined";
  return new Memory(new URL(url, "http://localhost").href, { followLinks }) as unknown as MemoryNavigation;
}

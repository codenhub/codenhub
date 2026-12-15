/**
 * React test helpers: a memory navigation whose navigations run inside React's `act`, so a test awaits what they
 * render. This entry imports `react`; tests without React use `createMemoryNavigation` from `hadar`.
 *
 * @packageDocumentation
 */

import { act } from "react";

import { createMemoryNavigation, type MemoryNavigation, type MemoryNavigationOptions } from "./memory-navigation";

// A navigation's result, with both promises, as every memory navigation gives it.
type Result = Required<NavigationResult>;

// Awaits a promise and drops its failure, as browsers do for a navigation's promises that no caller reads.
const handled = async (promise: Promise<unknown>): Promise<void> => {
  try {
    await promise;
  } catch {
    // Whoever reads the promise gets the failure.
  }
};

// `finished` of an operation, once what it rendered is flushed.
const after = async (flushed: Promise<void>, started: Result): Promise<NavigationHistoryEntry> => {
  await flushed;
  return started.finished;
};

// The methods whose navigation React renders, so each runs inside `act`. A link click or a form submission that
// the navigation follows calls `navigate()` itself, and `back()` and `forward()` call `traverseTo()`.
const WRAPPED = ["navigate", "reload", "traverseTo", "back", "forward", "submit"] as const;

/**
 * Creates a memory navigation, as `createMemoryNavigation` does, whose `navigate()`, `reload()`, `traverseTo()`,
 * `back()`, `forward()`, `submit()`, and followed link clicks run inside React's `act`, so awaiting their `finished`
 * promise awaits what the navigation renders. Started inside an `act` the test opened, such as the one Testing
 * Library's `fireEvent.click` clicks a link in, a navigation runs in that `act` instead of opening another. Set
 * `globalThis.IS_REACT_ACT_ENVIRONMENT = true` in the test setup.
 *
 * @example
 * ```tsx
 * const navigation = createTestNavigation("/users/42");
 * const router = createRouter({ routes, navigation });
 * render(<RouterProvider router={router} />);
 * await navigation.navigate("/users/7").finished;
 * ```
 *
 * @param url - The first entry's URL, absolute or a path on `http://localhost`.
 * @param options - `followLinks`: whether it follows same-origin link clicks and form submissions, or an element to limit that to; on by default when a `document` exists.
 * @returns A navigation the router can follow.
 */
export function createTestNavigation(url?: string | URL, options?: MemoryNavigationOptions): MemoryNavigation {
  const navigation = createMemoryNavigation(url, options);
  const methods = navigation as unknown as Record<string, (...args: unknown[]) => Result>;
  // One `act` per operation: a method that calls another is not wrapped twice.
  let running = false;
  for (const name of WRAPPED) {
    const original = methods[name]?.bind(navigation);
    if (original === undefined) {
      continue;
    }
    methods[name] = (...args) => {
      if (running) {
        return original(...args);
      }
      let result: Result | undefined;
      let failure: { readonly error: unknown } | undefined;
      let scope: PromiseLike<null>;
      running = true;
      try {
        // Synchronous, so it nests in an `act` the test has open, such as the one Testing Library's
        // `fireEvent.click` dispatches a link click in: an asynchronous `act` opened there closes after the
        // test's, which React reports as overlapping, leaving later tests rendering nothing.
        scope = act(() => {
          try {
            result = original(...args);
          } catch (error) {
            failure = { error };
          }
          return null;
        });
      } finally {
        running = false;
      }
      // Awaiting what a synchronous `act` returns keeps flushing what the navigation renders, suspended work
      // included, until it settles; nested in the test's `act`, it resolves at once and that `act` flushes it.
      const flushed = new Promise<void>((resolve, reject) => {
        // oxlint-disable-next-line promise/prefer-await-to-then -- called now: `await` would call it a microtask later, leaving the navigation's first microtask outside `act`
        scope.then(() => resolve(), reject);
      });
      if (result === undefined) {
        // As the navigation itself does, throw what it threw, here, once `act` has closed.
        void handled(flushed);
        throw failure?.error;
      }
      const started = result;
      // Browsers mark `finished` as handled even when a caller ignores it; so does this one.
      const finished = after(flushed, started);
      void handled(finished);
      return { committed: started.committed, finished };
    };
  }
  return navigation;
}

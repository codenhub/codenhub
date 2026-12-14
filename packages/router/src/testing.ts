/**
 * React test helpers: a memory navigation whose navigations run inside React's `act`, so a test awaits what they
 * render. This entry imports `react`; tests without React use `createMemoryNavigation` from `@codenhub/router`.
 *
 * @packageDocumentation
 */

import type { MemoryNavigation, MemoryNavigationOptions } from "./memory-navigation";

/**
 * Creates a memory navigation, as `createMemoryNavigation` does, whose `navigate()`, `reload()`, `traverseTo()`,
 * `back()`, `forward()`, `submit()`, and followed link clicks run inside React's `act`, so awaiting their `finished`
 * promise awaits what the navigation renders. Set `globalThis.IS_REACT_ACT_ENVIRONMENT = true` in the test setup.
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
 * @param options - Whether it follows link clicks in the document.
 * @returns A navigation the router can follow.
 */
export function createTestNavigation(url?: string | URL, options?: MemoryNavigationOptions): MemoryNavigation {
  void url;
  void options;
  throw new Error("not implemented");
}

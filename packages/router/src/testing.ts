/**
 * Test helpers: an in-memory Navigation API, so components that use the router render in jsdom, which has none.
 *
 * @packageDocumentation
 */

import { FakeNavigation, asNavigation } from "./memory-navigation";

/**
 * Creates an in-memory Navigation API for tests, to pass as `createRouter({ navigation })`. It starts with one
 * history entry at `url`, and its `navigate()`, `reload()`, `back()`, `forward()`, and `traverseTo()` fire the
 * `navigate` event the router handles. It does not follow link clicks, since jsdom does not navigate: call
 * `navigate()` on it or on the router instead.
 *
 * @example
 * ```tsx
 * const navigation = createMemoryNavigation("/users/42");
 * const router = createRouter({ routes, navigation });
 * render(<RouterProvider router={router} />);
 * await router.navigate("/users/:id", { params: { id: "7" } });
 * ```
 *
 * @param url - The first entry's URL, absolute or a path on `http://localhost`.
 * @returns A Navigation API object.
 */
export function createMemoryNavigation(url = "/"): Navigation {
  return asNavigation(new FakeNavigation(new URL(url, "http://localhost").href));
}

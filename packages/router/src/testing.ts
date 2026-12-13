/**
 * Test helpers: an in-memory Navigation API, so components that use the router render in jsdom, which has none.
 *
 * @packageDocumentation
 */

import { FakeNavigation, asNavigation } from "./memory-navigation";

/**
 * Creates an in-memory Navigation API for tests, to pass as `createRouter({ navigation })`. It starts with one
 * history entry at `url`, and its `navigate()`, `reload()`, `back()`, `forward()`, and `traverseTo()` fire the
 * `navigate` event the router handles. While a router is started on it, a plain click on a same-origin link in
 * the document navigates, as in a browser, so a test can click a `Link`; a click a handler prevented, a modified
 * click, and a link with `download` or another `target` are left alone.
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
  return asNavigation(new FakeNavigation(new URL(url, "http://localhost").href, { followLinks: true }));
}

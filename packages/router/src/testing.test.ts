// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { createMemoryNavigation } from "./memory-navigation";
import { Link, RouterProvider, useRoute } from "./react";
import { createRouter, route } from "./router";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("renders and navigates a React app in jsdom, which has no Navigation API", async () => {
  const User = (): ReactNode => {
    const { params } = useRoute("/users/:id");
    return createElement(Link as ComponentType<{ to: string }>, { to: "/" }, `user ${params.id}`);
  };
  const navigation = createMemoryNavigation("/users/42");
  const router = createRouter({
    routes: [route("/", { component: () => "home" }), route("/users/:id", { component: User })],
    navigation,
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  expect(container.innerHTML).toBe('<a href="/">user 42</a>');

  let done: Promise<boolean> = Promise.resolve(false);
  await act(async () => {
    done = router.navigate("/users/:id", { params: { id: "7" } });
  });
  expect(await done).toBe(true);
  expect(container.textContent).toBe("user 7");

  await act(async () => {
    await navigation.back().committed;
  });
  expect(container.textContent).toBe("user 42");
  expect(navigation.canGoForward).toBe(true);
  act(() => root.unmount());
});

it("resolves a path against http://localhost", () => {
  expect(createMemoryNavigation("/a?b=1").currentEntry?.url).toBe("http://localhost/a?b=1");
  expect(createMemoryNavigation().currentEntry?.url).toBe("http://localhost/");
});

it("aborts a navigation still running when a newer one starts, as browsers do", async () => {
  const navigation = createMemoryNavigation("/");
  const slow = Promise.withResolvers<void>();
  let signal: AbortSignal | undefined;
  navigation.addEventListener("navigate", (event) => {
    const { destination } = event as NavigateEvent;
    if (destination.url.endsWith("/a")) {
      signal = (event as NavigateEvent).signal;
    }
    (event as NavigateEvent).intercept({ handler: () => (destination.url.endsWith("/a") ? slow.promise : undefined) });
  });
  const first = navigation.navigate("/a");
  const second = navigation.navigate("/b");
  await expect(first.finished).rejects.toMatchObject({ name: "AbortError" });
  expect(signal?.aborted).toBe(true);
  slow.resolve();
  await expect(second.finished).resolves.toMatchObject({ url: "http://localhost/b" });
  expect(navigation.currentEntry?.url).toBe("http://localhost/b");
});

it("follows a click on a link while a router is started, as a browser does", async () => {
  const Home = (): ReactNode => createElement(Link as ComponentType<{ to: string }>, { to: "/about" }, "about");
  const navigation = createMemoryNavigation("/");
  const router = createRouter({
    routes: [route("/", { component: Home }), route("/about", { component: () => "about page" })],
    navigation,
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  const anchor = container.querySelector("a");
  const modified = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
  anchor?.dispatchEvent(modified);
  expect(navigation.currentEntry?.url).toBe("http://localhost/");
  await act(async () => {
    anchor?.click();
    await vi.waitFor(() => expect(navigation.currentEntry?.url).toBe("http://localhost/about"));
  });
  expect(navigation.currentEntry?.url).toBe("http://localhost/about");
  expect(container.textContent).toBe("about page");
  act(() => root.unmount());
  container.remove();
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { createBlocking } from "./blocking";
import type { BlockedNavigation } from "./types";

const setup = () => {
  const host = { held: null as BlockedNavigation | null };
  const blocking = createBlocking({
    blocked: () => host.held,
    setBlocked: (held) => {
      host.held = held;
    },
  });
  const blocker = vi.fn(() => true);
  blocking.block(blocker);
  const url = new URL("https://app.test/save");
  const submit = (info?: object, cancelable = true) =>
    Object.assign(new Event("navigate", { cancelable }), { formData: new FormData(), info }) as NavigateEvent;
  return { host, blocking, blocker, url, submit };
};

describe("blocking submissions", () => {
  it("holds handled submissions and passes the exact replay info once", () => {
    const { host, blocking, blocker, url, submit } = setup();
    const replay = vi.fn(
      async (info: object) => !blocking.check(submit(info), { url, isIntercepted: true, isOnScreen: false, replay }),
    );
    const event = submit();
    expect(blocking.check(event, { url, isIntercepted: true, isOnScreen: false, replay })).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    const held = host.held;
    held?.proceed();
    held?.proceed();
    expect(host.held).toBeNull();
    expect(replay).toHaveBeenCalledTimes(1);
    expect(blocker).toHaveBeenCalledTimes(1);
    expect(
      blocking.check(submit(replay.mock.calls[0]?.[0]), { url, isIntercepted: true, isOnScreen: false, replay }),
    ).toBe(true);
  });

  it("leaves native POSTs to the browser's own prompt", () => {
    const { blocking, host, url, submit } = setup();
    blocking.sync(true);
    try {
      expect(blocking.check(submit(), { url, isIntercepted: false, isOnScreen: false, replay: vi.fn() })).toBe(false);
      expect(host.held).toBeNull();
      const unload = new Event("beforeunload", { cancelable: true });
      globalThis.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(true);
    } finally {
      blocking.sync(false);
    }
  });

  it("leaves a noncancelable submission alone", () => {
    const { blocking, host, url, submit } = setup();
    expect(
      blocking.check(submit(undefined, false), { url, isIntercepted: true, isOnScreen: false, replay: vi.fn() }),
    ).toBe(false);
    expect(host.held).toBeNull();
  });
});

describe("the page on screen", () => {
  it("is not held when the router handles the navigation, which keeps it mounted", () => {
    const { blocking, blocker, host, url, submit } = setup();
    expect(blocking.check(submit(), { url, isIntercepted: true, isOnScreen: true, replay: vi.fn() })).toBe(false);
    expect(blocker).not.toHaveBeenCalled();
    expect(host.held).toBeNull();
  });

  it("is still held when the browser loads it again, such as with its reload button", () => {
    const { blocking, blocker, url } = setup();
    const reload = Object.assign(new Event("navigate", { cancelable: true }), { formData: null }) as NavigateEvent;
    expect(blocking.check(reload, { url, isIntercepted: false, isOnScreen: true, replay: vi.fn() })).toBe(true);
    expect(blocker).toHaveBeenCalledWith(url);
  });
});

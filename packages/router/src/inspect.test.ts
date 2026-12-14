import { describe, expect, it, vi } from "vitest";

import { createInspector } from "./inspect";

describe("createInspector", () => {
  it("skips a listener that an earlier listener removed during the same event, as the DOM does", () => {
    const inspector = createInspector();
    const second = vi.fn();
    let removeSecond = (): void => {};
    inspector.add(() => removeSecond());
    removeSecond = inspector.add(second);

    inspector.emit({ type: "navigation-redirect", navigation: 1, from: "/a", to: "/b" });

    expect(second).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from "vitest";

import { createWebauthn } from "./index";

describe("createWebauthn", () => {
  it("falls back to the package name", () => {
    expect(createWebauthn()).toBe("webauthn");
  });

  it("uses the placeholder it is given", () => {
    expect(createWebauthn({ placeholder: "given" })).toBe("given");
  });
});

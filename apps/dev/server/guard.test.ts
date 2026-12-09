import { describe, expect, it } from "vitest";

import { isAllowedHost, isAllowedOrigin } from "./guard.ts";

describe("isAllowedHost", () => {
  it("accepts the app's own address under either name", () => {
    expect(isAllowedHost("127.0.0.1:4300")).toBe(true);
    expect(isAllowedHost("LOCALHOST:4300")).toBe(true);
  });

  it("refuses another name pointed at the loopback address, another port, and no header", () => {
    expect(isAllowedHost("attacker.example:4300")).toBe(false);
    expect(isAllowedHost("127.0.0.1:4301")).toBe(false);
    expect(isAllowedHost("127.0.0.1")).toBe(false);
    expect(isAllowedHost(undefined)).toBe(false);
  });
});

describe("isAllowedOrigin", () => {
  it("accepts the app's own page", () => {
    expect(isAllowedOrigin("http://127.0.0.1:4300")).toBe(true);
    expect(isAllowedOrigin("http://localhost:4300")).toBe(true);
  });

  it("refuses other pages, an opaque origin, and none", () => {
    expect(isAllowedOrigin("https://attacker.example")).toBe(false);
    expect(isAllowedOrigin("http://127.0.0.1:5173")).toBe(false);
    expect(isAllowedOrigin("null")).toBe(false);
    expect(isAllowedOrigin(undefined)).toBe(false);
  });
});

import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, createToken, isAllowedHost, isAllowedOrigin, isValidToken } from "./guard.ts";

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

describe("contentSecurityPolicy", () => {
  it("allows the page's inline scripts by hash and nothing else inline", () => {
    const html =
      '<head><script>document.documentElement.dataset.theme="dark"</script><script type="module" src="/a.js"></script></head>';
    const hash = createHash("sha256").update('document.documentElement.dataset.theme="dark"').digest("base64");
    expect(contentSecurityPolicy(html)).toBe(
      `default-src 'self'; script-src 'self' 'sha256-${hash}'; img-src 'self' data:; style-src 'self' 'unsafe-inline'`,
    );
  });

  it("finds inline scripts whatever their case and attributes, and skips files", () => {
    const html = '<SCRIPT type="text/javascript">a()</SCRIPT ><script src="/b.js">ignored</script>';
    const hash = createHash("sha256").update("a()").digest("base64");
    expect(contentSecurityPolicy(html)).toContain(`script-src 'self' 'sha256-${hash}';`);
  });

  it("allows only the app's own files when the page has no inline script", () => {
    expect(contentSecurityPolicy("<head></head>")).toContain("script-src 'self';");
  });
});

describe("isValidToken", () => {
  it("accepts only the exact token, sent once", () => {
    const token = createToken();
    expect(isValidToken(token, token)).toBe(true);
    expect(isValidToken(`${token}x`, token)).toBe(false);
    expect(isValidToken("", token)).toBe(false);
    expect(isValidToken(undefined, token)).toBe(false);
    expect(isValidToken([token, token], token)).toBe(false);
  });

  it("creates a different token each time", () => {
    expect(createToken()).not.toBe(createToken());
  });
});

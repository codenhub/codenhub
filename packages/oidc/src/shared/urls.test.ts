import { describe, expect, it } from "vitest";

import { isHttpsUrl, isLoopbackHttpUrl, isRedirectUri } from "./urls";

describe("isHttpsUrl", () => {
  it.each(["https://example。com/cb", "https://​example.com/cb", "https://op.example/café"])(
    "refuses non-ASCII characters, which the URL parser would rewrite: %s",
    (value) => {
      expect(isHttpsUrl(value)).toBe(false);
    },
  );

  it("accepts a punycode host", () => {
    expect(isHttpsUrl("https://xn--caf-dma.example/cb")).toBe(true);
  });

  it.each(["https://example.com\\evil.com/cb", "https://example.com/\\@evil.com/cb"])(
    "refusesBackslash_%s, which the URL parser rewrites to a slash",
    (value) => {
      expect(isHttpsUrl(value)).toBe(false);
    },
  );

  it.each(["https:example.com", "https:/example.com/cb"])(
    "refusesSchemeWithoutDoubleSlash_%s, which the URL parser rewrites to a host it did not name",
    (value) => {
      expect(isHttpsUrl(value)).toBe(false);
    },
  );

  it.each(["https:///example.com/cb", "https:////example.com/cb", "HTTPS:///example.com"])(
    "refusesExtraSlashAfterScheme_%s, which the URL parser reads as a host the string does not hold",
    (value) => {
      expect(isHttpsUrl(value)).toBe(false);
    },
  );

  it("shouldAcceptUppercaseSchemeWithDoubleSlash", () => {
    expect(isHttpsUrl("HTTPS://provider.test/authorize")).toBe(true);
  });

  it("shouldAcceptAbsoluteHttpsUrl", () => {
    expect(isHttpsUrl("https://provider.test/authorize")).toBe(true);
  });

  it("shouldRejectHttpUrl", () => {
    expect(isHttpsUrl("http://provider.test/authorize")).toBe(false);
  });

  it("shouldRejectUrlWithUsernameAndPassword", () => {
    expect(isHttpsUrl("https://user:pw@x")).toBe(false);
  });

  it("shouldRejectUrlWithUsernameOnly", () => {
    expect(isHttpsUrl("https://user@x")).toBe(false);
  });

  it("shouldRejectUrlWithFragment", () => {
    expect(isHttpsUrl("https://x/cb#token")).toBe(false);
  });

  it("shouldRejectUrlWithEmptyFragment", () => {
    expect(isHttpsUrl("https://x/#")).toBe(false);
  });

  it("shouldRejectRelativeUrl", () => {
    expect(isHttpsUrl("/authorize")).toBe(false);
  });

  it("shouldRejectNonStrings", () => {
    expect(isHttpsUrl(new URL("https://x/"))).toBe(false);
    expect(isHttpsUrl(undefined)).toBe(false);
  });
});

describe("isLoopbackHttpUrl", () => {
  it.each([
    "http://localhost",
    "http://localhost/",
    "http://localhost:3000",
    "http://localhost:3000/authorize?x=1",
    "http://127.0.0.1:8787/",
    "http://127.5.6.7/cb",
    "http://127.255.255.255",
    "http://[::1]:3000/",
    "HTTP://localhost:3000",
  ])("accepts an http URL on a loopback host: %s", (value) => {
    expect(isLoopbackHttpUrl(value)).toBe(true);
  });

  it.each([
    ["a host under localhost", "http://foo.localhost:3000"],
    ["a private address", "http://10.0.0.1"],
    ["a public host", "http://op.example"],
    ["the unspecified address", "http://0.0.0.0:3000"],
    ["an IPv4-mapped loopback", "http://[::ffff:127.0.0.1]"],
    ["an https URL", "https://localhost:3000"],
    ["another scheme", "ws://localhost:3000"],
    ["credentials", "http://user:pw@localhost:3000"],
    ["a username", "http://user@localhost"],
    ["a fragment", "http://localhost/#"],
    ["a backslash", "http://localhost\\evil.example"],
    ["a scheme without //", "http:localhost"],
    ["an extra slash", "http:///localhost"],
    ["a relative URL", "/authorize"],
  ])("refuses %s: %s", (_name, value) => {
    expect(isLoopbackHttpUrl(value)).toBe(false);
  });

  it.each([
    "http://LOCALHOST",
    "http://Localhost:3000",
    "http://localhost.",
    "http://localhost%2e",
    "http://l%6Fcalhost",
    "http://127.1",
    "http://127.0.0.1.",
    "http://0x7f.0.0.1",
    "http://2130706433",
    "http://127.000.000.001",
    "http://[0:0:0:0:0:0:0:1]",
    "http://localhost:80",
    "http://localhost:03000",
  ])("refuses a host the URL parser would rewrite, even to a loopback host: %s", (value) => {
    expect(isLoopbackHttpUrl(value)).toBe(false);
  });

  it("refuses non-strings", () => {
    expect(isLoopbackHttpUrl(new URL("http://localhost/"))).toBe(false);
    expect(isLoopbackHttpUrl(undefined)).toBe(false);
  });
});

describe("isRedirectUri", () => {
  it("refuses a non-ASCII host character the parser would map to a dot", () => {
    expect(isRedirectUri("https://app。example/cb")).toBe(false);
  });

  it("shouldAcceptHttpsRedirectUri", () => {
    expect(isRedirectUri("https://app.test/callback")).toBe(true);
  });

  it("shouldAcceptCustomSchemeForNativeApps", () => {
    expect(isRedirectUri("com.example.app:/oauth2redirect")).toBe(true);
  });

  it.each(["https:app.example/cb", "http:app.example/cb", "HTTPS:app.example/cb"])(
    "refusesSpecialSchemeWithoutDoubleSlash_%s, which the URL parser rewrites",
    (value) => {
      expect(isRedirectUri(value)).toBe(false);
    },
  );

  it("shouldAcceptCustomSchemeWithSingleSlashForNativeApps", () => {
    expect(isRedirectUri("com.example.app:/callback")).toBe(true);
  });

  it("shouldAcceptHttpLoopbackRedirectUri", () => {
    expect(isRedirectUri("http://127.0.0.1:8080/callback")).toBe(true);
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "vbscript:msgbox", "file:///etc/passwd"])(
    "shouldRejectDangerousScheme_%s",
    (value) => {
      expect(isRedirectUri(value)).toBe(false);
    },
  );

  it.each(["JavaScript:alert(1)", "DATA:text/html,hi", "VbScript:msgbox", "FILE:///etc/passwd"])(
    "shouldRejectMixedCaseDangerousScheme_%s",
    (value) => {
      expect(isRedirectUri(value)).toBe(false);
    },
  );

  it.each([
    "https:///cb",
    "https:////cb/x",
    "http:///127.0.0.1/cb",
    "ws:///app.test/cb",
    "wss:///app.test/cb",
    "ftp:///app.test/cb",
  ])("refusesExtraSlashAfterScheme_%s, which the URL parser reads as a host the string does not hold", (value) => {
    expect(isRedirectUri(value)).toBe(false);
  });

  it("refusesBackslashInRedirectUri", () => {
    expect(isRedirectUri("https://app.test\\evil.com/cb")).toBe(false);
  });

  it("shouldRejectUriWithFragment", () => {
    expect(isRedirectUri("https://app.test/cb#")).toBe(false);
  });

  it("shouldRejectUriWithCredentials", () => {
    expect(isRedirectUri("https://user:pw@app.test/cb")).toBe(false);
  });

  it("shouldRejectRelativeUri", () => {
    expect(isRedirectUri("/callback")).toBe(false);
  });

  it("shouldRejectNonStrings", () => {
    expect(isRedirectUri(42)).toBe(false);
  });
});

describe("whitespace and control characters", () => {
  it.each([
    " https://x/cb",
    "https://x/cb ",
    "https://x/\tcb",
    "https://x/c\nb",
    "https://x/c\x00b",
    "https://x/c\x7Fb",
  ])("shouldRejectHttpsUrlWithControlOrSpace_%j", (value) => {
    expect(isHttpsUrl(value)).toBe(false);
    expect(isRedirectUri(value)).toBe(false);
  });

  it("shouldAcceptHttpsUrlWithoutControlOrSpace", () => {
    expect(isHttpsUrl("https://x/cb")).toBe(true);
    expect(isRedirectUri("https://app.test/callback")).toBe(true);
  });
});

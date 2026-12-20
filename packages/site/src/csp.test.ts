import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { addContentSecurityPolicy, findBlockedInline, scriptHash } from "./csp.ts";

describe("scriptHash", () => {
  it("hashes the text as the browser does, as base64 SHA-256 of its UTF-8 bytes", () => {
    const code = 'document.title = "é";\n';

    expect(scriptHash(code)).toBe(`sha256-${createHash("sha256").update(Buffer.from(code, "utf8")).digest("base64")}`);
  });

  it("tells apart texts that differ only in whitespace, as the browser does", () => {
    expect(scriptHash("a();")).not.toBe(scriptHash("a(); "));
  });
});

describe("findBlockedInline", () => {
  const page = (policy: string, body: string) =>
    `<head><meta http-equiv="content-security-policy" content="${policy}"></head><body>${body}</body>`;

  it("passes inline scripts and styles the policy names by hash", () => {
    const script = "run();";
    const style = "p { color: red; }";
    const policy = `script-src 'self' '${scriptHash(script)}'; style-src 'self' '${scriptHash(style)}'`;

    expect(findBlockedInline(page(policy, `<script>${script}</script><style>${style}</style>`))).toEqual([]);
  });

  it("reports an inline script or style the policy does not name", () => {
    const blocked = findBlockedInline(page("script-src 'self'", "<script>steal();</script><style>p{}</style>"));

    expect(blocked).toEqual(["script: steal();", "style: p{}"]);
  });

  it("ignores external scripts and data blocks", () => {
    const body = '<script type="module" src="/_astro/a.js"></script><script type="application/ld+json">{}</script>';

    expect(findBlockedInline(page("script-src 'self'", body))).toEqual([]);
  });

  it("reports an event handler attribute, which no hash allows", () => {
    expect(findBlockedInline(page("script-src 'self'", '<button onclick="go()">Go</button>'))).toEqual([
      "an event handler attribute",
    ]);
  });

  it("reads an end tag with whitespace before its bracket as the end, as the browser does", () => {
    const blocked = findBlockedInline(page("script-src 'self'", "<script>steal();</script ><style>p{}</style\n>"));

    expect(blocked).toEqual(["script: steal();", "style: p{}"]);
  });

  it("scans a page of unclosed tags in linear time", () => {
    const started = performance.now();

    expect(findBlockedInline(page("script-src 'self'", "<a".repeat(50_000)))).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("reports a style attribute only when the policy does not apply them", () => {
    const body = '<p>text</p><span style="color: red">x</span>';

    expect(findBlockedInline(page("style-src 'self'", body))).toEqual(['a style attribute: <span style="color: red">']);
    expect(findBlockedInline(page("default-src 'self'", body))).toHaveLength(1);
    expect(findBlockedInline(page("style-src 'self' 'unsafe-inline' 'sha256-abc='", body))).toHaveLength(1);
    expect(findBlockedInline(page("style-src 'self'; style-src-attr 'unsafe-inline'", body))).toEqual([]);
    expect(findBlockedInline(page("style-src 'self' 'unsafe-inline'", body))).toEqual([]);
    expect(findBlockedInline(page("script-src 'self'", body))).toEqual([]);
  });

  it("reports a page with no policy", () => {
    expect(findBlockedInline("<script>run();</script>")).toEqual(["no content security policy"]);
  });
});

describe("addContentSecurityPolicy", () => {
  const built = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<script>boot()</script><script type="module" src="/a.js"></script>',
    '<script type="application/ld+json">{}</script><style>p{color:red}</style>',
    "</head><body><script>boot()</script></body></html>",
  ].join("");

  it("writes a policy the page's inline scripts and styles pass, first in its head", () => {
    const html = addContentSecurityPolicy(built);

    expect(html).toMatch(/^<!doctype html><html><head><meta http-equiv="content-security-policy" content="/);
    expect(findBlockedInline(html)).toEqual([]);
  });

  it("names each inline script once, and no external script or data block", () => {
    const html = addContentSecurityPolicy(built);

    expect(html).toContain(
      `content="script-src 'self' '${scriptHash("boot()")}'; style-src 'self' '${scriptHash("p{color:red}")}'"`,
    );
  });

  it("leaves event handler and style attributes blocked", () => {
    const html = addContentSecurityPolicy('<html><head></head><body><b style="x" onclick="y()"></b></body></html>');

    expect(findBlockedInline(html)).toEqual([
      "an event handler attribute",
      'a style attribute: <b style="x" onclick="y()">',
    ]);
  });

  it("refuses a page with no head or with a policy of its own", () => {
    expect(() => addContentSecurityPolicy("<p>bare</p>")).toThrow("no <head>");
    expect(() => addContentSecurityPolicy(addContentSecurityPolicy(built))).toThrow("already carries");
  });
});

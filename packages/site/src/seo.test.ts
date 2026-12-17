import { describe, expect, it } from "vitest";

import { buildRobotsTxt, buildSecurityTxt, buildSitemapXml } from "./seo.ts";

describe("buildRobotsTxt", () => {
  it("allows every crawler and points at the sitemap", () => {
    expect(buildRobotsTxt("https://codenhub.dev")).toBe(
      "User-agent: *\nAllow: /\n\nSitemap: https://codenhub.dev/sitemap.xml\n",
    );
  });
});

describe("buildSitemapXml", () => {
  it("lists every supplied route under the base URL", () => {
    const body = buildSitemapXml("https://codenhub.dev", ["/", "/about/"]);

    expect(body).toContain("<loc>https://codenhub.dev/</loc>");
    expect(body).toContain("<loc>https://codenhub.dev/about/</loc>");
  });

  it("emits a well-formed urlset when only the root is listed", () => {
    const body = buildSitemapXml("https://codenhub.dev", ["/"]);

    expect(body).toContain("<url><loc>https://codenhub.dev/</loc></url>");
    expect(body.match(/<url>/g)).toHaveLength(1);
    expect(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it("XML-escapes a route so an ampersand does not break the document", () => {
    const body = buildSitemapXml("https://codenhub.dev", ["/r&d/"]);

    expect(body).toContain("<loc>https://codenhub.dev/r&amp;d/</loc>");
    expect(body).not.toContain("/r&d/");
  });
});

describe("buildSitemapXml with alternates", () => {
  it("lists each page's addresses in every language, itself included", () => {
    const body = buildSitemapXml("https://codenhub.dev", [
      {
        path: "/",
        alternates: [
          { hreflang: "en", path: "/" },
          { hreflang: "pt-BR", path: "/pt-BR/" },
          { hreflang: "x-default", path: "/" },
        ],
      },
    ]);

    expect(body).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(body).toContain(
      '<url><loc>https://codenhub.dev/</loc><xhtml:link rel="alternate" hreflang="en" href="https://codenhub.dev/"/>' +
        '<xhtml:link rel="alternate" hreflang="pt-BR" href="https://codenhub.dev/pt-BR/"/>' +
        '<xhtml:link rel="alternate" hreflang="x-default" href="https://codenhub.dev/"/></url>',
    );
  });

  it("leaves the xhtml namespace out when no page has alternates", () => {
    expect(buildSitemapXml("https://codenhub.dev", ["/"])).not.toContain("xmlns:xhtml");
  });

  it("XML-escapes an alternate's address", () => {
    const body = buildSitemapXml("https://codenhub.dev", [
      { path: "/r&d/", alternates: [{ hreflang: "en", path: "/r&d/" }] },
    ]);

    expect(body).toContain('href="https://codenhub.dev/r&amp;d/"');
  });
});

describe("buildSecurityTxt", () => {
  const built = new Date("2026-12-17T10:00:00Z");

  it("names where to report and expires a year after the build", () => {
    expect(
      buildSecurityTxt({
        contact: "https://github.com/codenhub/codenhub/security/advisories/new",
        policy: "https://github.com/codenhub/codenhub/security/policy",
        canonical: "https://codenhub.dev/.well-known/security.txt",
        now: built,
      }),
    ).toBe(
      [
        "Contact: https://github.com/codenhub/codenhub/security/advisories/new",
        "Expires: 2027-12-17T10:00:00.000Z",
        "Preferred-Languages: en",
        "Canonical: https://codenhub.dev/.well-known/security.txt",
        "Policy: https://github.com/codenhub/codenhub/security/policy",
        "",
      ].join("\n"),
    );
  });
});

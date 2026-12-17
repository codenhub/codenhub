/**
 * Builds a `robots.txt` body that allows every crawler and points at the
 * sitemap for `baseUrl`.
 *
 * @param baseUrl - Canonical origin of the surface, without a trailing slash.
 * @returns The file body, newline-terminated.
 */
export function buildRobotsTxt(baseUrl: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`;
}

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Escapes the five predefined XML entities so a value is safe as element text. */
function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => XML_ENTITIES[character]);
}

/** One address of a page in another language, or `x-default`. */
export interface SitemapAlternate {
  /** A BCP 47 language tag, or `x-default`. */
  hreflang: string;
  /** Absolute path of the page in that language. */
  path: string;
}

/** A page with the addresses it has in every language, itself included. */
export interface SitemapPage {
  /** Absolute path of the page. */
  path: string;
  /** The page's address in each language, which search engines read as `hreflang` alternates. */
  alternates: readonly SitemapAlternate[];
}

/**
 * Builds a `sitemap.xml` body listing each supplied route under `baseUrl`.
 *
 * The caller passes every path it wants listed, root included, so the helper
 * stays agnostic about how a surface enumerates its own pages. Paths carry their
 * own leading slash; each `<loc>` is XML-escaped, so a route may contain `&`.
 * A page given with its alternates also lists its address in every language,
 * as search engines expect of a site with one address per language.
 *
 * @param baseUrl - Canonical origin of the surface, without a trailing slash.
 * @param routes - Absolute paths to list, such as `["/", "/about/"]`, or pages with their alternates.
 * @returns The XML body, newline-terminated.
 */
export function buildSitemapXml(baseUrl: string, routes: readonly (string | SitemapPage)[]): string {
  const pages = routes.map((route) => (typeof route === "string" ? { path: route, alternates: [] } : route));
  const address = (path: string) => escapeXml(`${baseUrl}${path}`);
  const urls = pages.map(
    ({ path, alternates }) =>
      `  <url><loc>${address(path)}</loc>${alternates
        .map(
          ({ hreflang, path: alternate }) =>
            `<xhtml:link rel="alternate" hreflang="${escapeXml(hreflang)}" href="${address(alternate)}"/>`,
        )
        .join("")}</url>`,
  );
  const namespaces = pages.some(({ alternates }) => alternates.length > 0)
    ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"'
    : "";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${namespaces}>`,
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/** What a `security.txt` says, as RFC 9116 defines it. */
export interface SecurityTxtOptions {
  /** Where to report a vulnerability, such as a private reporting form. */
  contact: string;
  /** The policy a reporter reads first, such as `SECURITY.md`. */
  policy: string;
  /** The file's own address, so a copy served elsewhere can be told apart. */
  canonical: string;
  /** The build time, from which the file expires a year later. Defaults to now. */
  now?: Date;
}

const YEAR_IN_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Builds a `/.well-known/security.txt` body (RFC 9116). It expires a year after
 * the build, so a site that stops being deployed stops vouching for an address
 * nobody reads, and each deployment renews it.
 *
 * @param options - Where to report, the policy, and the file's address.
 * @returns The file body, newline-terminated.
 */
export function buildSecurityTxt({ contact, policy, canonical, now = new Date() }: SecurityTxtOptions): string {
  return [
    `Contact: ${contact}`,
    `Expires: ${new Date(now.getTime() + YEAR_IN_MS).toISOString()}`,
    "Preferred-Languages: en",
    `Canonical: ${canonical}`,
    `Policy: ${policy}`,
    "",
  ].join("\n");
}

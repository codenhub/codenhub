/**
 * How a visitor's choice of language is remembered across every CodenHub site.
 *
 * The language menu's browser script imports this, so it stays apart from
 * `locales.ts`, whose locale list comes from the build tooling: importing that
 * there sent every visitor 3.6 MB of it (codenhub/codenhub#1204).
 */

/**
 * The cookie the language menu saves a visitor's choice in. A cookie rather
 * than `localStorage`, which each origin keeps to itself: scoped to the shared
 * parent domain, one choice reaches `codenhub.dev` and `docs.codenhub.dev`.
 */
export const LOCALE_COOKIE = "codenhub-locale";

/** The domain every CodenHub site is served under, which the locale cookie is scoped to. */
export const LOCALE_COOKIE_DOMAIN = "codenhub.dev";

/**
 * The `document.cookie` assignment that saves a locale choice for a year.
 * Scoped to `domain` when the page is served under it, and to the current host
 * otherwise (local builds, previews), where a foreign `Domain` would be rejected.
 * @param locale The chosen locale.
 * @param hostname This page's host name.
 * @param domain The shared parent domain.
 * @returns The cookie string.
 */
export function localeCookie(locale: string, hostname: string, domain: string): string {
  const scope = hostname === domain || hostname.endsWith(`.${domain}`) ? `; Domain=${domain}` : "";
  return `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax${scope}`;
}

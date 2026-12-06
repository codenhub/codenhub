import { prepareLocales } from "../locale/matching";
import type { LocaleRouting } from "./locale-routing";

/** Options for {@link createRedirectScript}. */
export interface RedirectScriptOptions {
  /**
   * Every page the script may run on, as canonical application pathnames, such as the page list a static build
   * renders. Each is written as the default locale's URL and as its URL in every other locale, with `localizeAll`.
   */
  pages: readonly string[];
  /** The key the browser binding saves the visitor's choice under, its `storageKey`. Defaults to `"i18n"`. */
  storageKey?: string | undefined;
  /**
   * Whether the script saves the language of the page it runs on under `storageKey`, as the binding does, for a site
   * that doesn't run the binding. Load it on every page then, prefixed ones included. It saves the locale of a page in
   * `pages` written in another locale, and the default locale only on an arrival from the same origin, so an arrival
   * from elsewhere is still redirected. Defaults to `false`.
   */
  persistLocale?: boolean | undefined;
}

// The script the browser runs, given the build's data as `c`: `k` the storage key, `l` a table from a lowercased tag,
// or a language and likely script such as `zh-hant`, to a locale, `p` each default-locale URL's URLs in the other
// locales, and, when it saves the page's locale, `d` the default locale. It matches as `matchLocale()` does for a site
// with one locale per language and script, which the build checks. Written as text rather than a function, so neither
// the build nor a coverage tool can change what it runs.
const RUNTIME = `(c) => {
  try {
    const path = location.pathname;
    let internal = false;
    try {
      internal = document.referrer !== "" && new URL(document.referrer).origin === location.origin;
    } catch {}
    if (c.d !== undefined) {
      // The default locale only from the same origin, so an arrival from elsewhere can still be redirected.
      let current = internal ? c.d : undefined;
      if (!Object.hasOwn(c.p, path)) {
        current = undefined;
        for (const targets of Object.values(c.p)) {
          current = Object.keys(targets).find((locale) => targets[locale] === path);
          if (current !== undefined) break;
        }
      }
      if (current !== undefined) {
        try {
          localStorage.setItem(c.k, JSON.stringify({ locale: current }));
        } catch {}
      }
    }
    if (!Object.hasOwn(c.p, path) || internal) return;
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(c.k) ?? "null")?.locale;
    } catch {}
    const browser = navigator.languages?.length > 0 ? navigator.languages : [navigator.language];
    for (const preference of [saved, ...browser]) {
      if (typeof preference !== "string" || preference.length > 255) continue;
      const tag = preference.replaceAll("_", "-").trim().toLowerCase();
      let key = tag;
      if (!Object.hasOwn(c.l, key)) {
        if (tag === "" || tag.split("-")[0] === "und") continue;
        try {
          const [language, script] = new Intl.Locale(tag).maximize().baseName.toLowerCase().split("-");
          key = (language === "no" ? "nb" : language) + (/^[a-z]{4}$/.test(script) ? "-" + script : "");
        } catch {
          continue;
        }
        if (!Object.hasOwn(c.l, key)) continue;
      }
      const targets = c.p[path];
      if (Object.hasOwn(targets, c.l[key])) location.replace(targets[c.l[key]] + location.search + location.hash);
      return;
    }
  } catch {}
}`;

/**
 * Builds the script that sends a visitor arriving at a default-locale page of a static site to the same page in their
 * language. It picks the language the visitor last read on the site, as the browser binding saved it, then the first of
 * `navigator.languages` that matches, as `matchLocale()` matches it, and stays when that is the default locale or none
 * matches. It never redirects a visitor arriving from a page of the same origin, a path missing from `pages`, such as a
 * prefixed URL, or when anything it reads throws. It keeps the query and fragment, and redirects with
 * `location.replace()`, so Back doesn't return to the page that redirected. With `persistLocale`, it also saves the
 * language of the page it runs on, for a site that doesn't run the binding.
 *
 * Load the result in `<head>` before anything renders: as a same-origin file without `defer` or `async`, which a content
 * security policy of `script-src 'self'` allows, or inline, where `<` is escaped so no path can close the element.
 *
 * @param routing - Routing whose default locale's paths are unprefixed: `localePrefix` `"except-default"` or
 * `"when-ambiguous"`.
 * @param options - The pages to redirect from, the binding's storage key, and whether to save the page's locale.
 * @returns The script's source.
 * @throws {TypeError} When `options` is not an object, `pages` is not an array of strings, `storageKey` is not a
 * string, or `persistLocale` is not a boolean, or as `localizeAll` throws for a page.
 * @throws {RangeError} When the default locale's paths are prefixed, when two locales share a language and likely script,
 * such as `es-419` and `es-ES`, which the script can't choose between, or as `localizeAll` throws for a page.
 */
export const createRedirectScript = <TLocale extends string>(
  routing: LocaleRouting<TLocale>,
  options: RedirectScriptOptions,
): string => {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("[I18n] createRedirectScript options must be an object");
  }
  const { pages, storageKey = "i18n", persistLocale = false } = options;
  if (!Array.isArray(pages) || !pages.every((page) => typeof page === "string")) {
    throw new TypeError("[I18n] createRedirectScript pages must be an array of strings");
  }
  if (typeof storageKey !== "string") {
    throw new TypeError("[I18n] createRedirectScript storageKey must be a string");
  }
  if (typeof persistLocale !== "boolean") {
    throw new TypeError("[I18n] createRedirectScript persistLocale must be a boolean");
  }

  const defaultLocale = routing.parse("/")?.locale;
  if (defaultLocale === undefined) {
    throw new RangeError(
      '[I18n] createRedirectScript needs unprefixed default-locale paths, localePrefix "except-default" or "when-ambiguous"',
    );
  }

  const locales = routing.localizeAll("/").map(({ locale }) => locale);
  const languages: Record<string, TLocale> = {};
  for (const { locale, likely } of prepareLocales(locales).entries) {
    // A private-use locale, such as `x-pirate`, has no language to match, and is chosen only by its exact tag.
    if (likely === undefined) {
      continue;
    }
    const other = languages[likely];
    if (other !== undefined) {
      throw new RangeError(
        `[I18n] createRedirectScript can't choose between "${other}" and "${locale}", which share the language and script "${likely}"`,
      );
    }
    languages[likely] = locale;
  }
  // The exact tag wins, as in `matchLocale()`.
  for (const locale of locales) {
    languages[locale.toLowerCase()] = locale;
  }

  const targets: Record<string, Partial<Record<TLocale, string>>> = {};
  for (const page of pages) {
    const localized = routing.localizeAll(page);
    const url = localized.find(({ locale }) => locale === defaultLocale)!.pathname;
    targets[url] = Object.fromEntries(
      localized.filter(({ locale }) => locale !== defaultLocale).map(({ locale, pathname }) => [locale, pathname]),
    ) as Partial<Record<TLocale, string>>;
  }

  // `<` written as `<`, so the script can be inlined without a path closing its element.
  const data = JSON.stringify({
    k: storageKey,
    l: languages,
    p: targets,
    ...(persistLocale ? { d: defaultLocale } : {}),
  }).replaceAll("<", "\\u003c");
  return `(${RUNTIME})(${data});\n`;
};

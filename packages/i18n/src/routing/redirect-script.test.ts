// @vitest-environment node
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { createI18n } from "../index";
import { createLocaleRouting, createRedirectScript, type LocaleRoutingConfig } from "../routing";

interface Visit {
  pathname?: string;
  search?: string;
  hash?: string;
  referrer?: string;
  languages?: readonly string[];
  stored?: string | null;
  storageThrows?: boolean;
}

/**
 * Runs the script as a browser would on `https://example.com`, returning where it redirected, if anywhere, and what
 * `localStorage` holds afterwards.
 */
const run = (script: string, options: Visit = {}): { target: string | undefined; storage: Map<string, string> } => {
  const { pathname = "/", search = "", hash = "", referrer = "", languages = [], stored = null } = options;
  let target: string | undefined;
  const storedValues = new Map<string, string>(stored === null ? [] : [["i18n", stored]]);
  runInNewContext(script, {
    URL,
    document: { referrer },
    location: {
      origin: "https://example.com",
      pathname,
      search,
      hash,
      replace: (url: string) => {
        target = url;
      },
    },
    navigator: { languages, language: languages[0] ?? "" },
    localStorage: {
      getItem: (key: string) => {
        if (options.storageThrows === true) {
          throw new Error("SecurityError");
        }
        return storedValues.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (options.storageThrows === true) {
          throw new Error("SecurityError");
        }
        storedValues.set(key, value);
      },
    },
  });
  return { target, storage: storedValues };
};

/** Runs the script as {@link run} does, returning where it redirected, if anywhere. */
const visit = (script: string, options: Visit = {}): string | undefined => run(script, options).target;

/** Runs the script as {@link run} does, returning the value saved under `"i18n"`, if any. */
const saved = (script: string, options: Visit = {}): string | undefined => run(script, options).storage.get("i18n");

const site = <const TLocale extends string>(
  config: Omit<LocaleRoutingConfig<TLocale>, "localePrefix"> &
    Partial<Pick<LocaleRoutingConfig<TLocale>, "localePrefix">>,
  pages: readonly string[] = ["/"],
  storageKey?: string,
): string =>
  createRedirectScript(createLocaleRouting({ localePrefix: "except-default", ...config }), { pages, storageKey });

describe("createRedirectScript", () => {
  const routing = createLocaleRouting({
    defaultLocale: "en",
    locales: ["en", "pt-BR", "es"],
    localePrefix: "except-default",
    pathnames: { "/about": { "pt-BR": "/sobre", es: "/acerca" } },
  });
  const script = createRedirectScript(routing, { pages: ["/", "/about", "/docs/"] });

  it("sends a visitor to the same page in their browser's language", () => {
    expect(visit(script, { languages: ["pt-PT", "en"] })).toBe("/pt-BR");
    expect(visit(script, { pathname: "/about", languages: ["es-MX"] })).toBe("/es/acerca");
    expect(visit(script, { pathname: "/docs/", languages: ["pt_BR"] })).toBe("/pt-BR/docs/");
  });

  it("keeps the query and fragment", () => {
    expect(visit(script, { pathname: "/about", search: "?a=1", hash: "#team", languages: ["pt"] })).toBe(
      "/pt-BR/sobre?a=1#team",
    );
  });

  it("stays when the first language that matches is the default locale, or none matches", () => {
    expect(visit(script, { languages: ["en-GB", "pt-BR"] })).toBeUndefined();
    expect(visit(script, { languages: ["fr", "de"] })).toBeUndefined();
    expect(visit(script, { languages: [] })).toBeUndefined();
  });

  it("skips a preference that names no language or isn't a tag", () => {
    expect(visit(script, { languages: ["und", "en-", "", "x".repeat(256), "es"] })).toBe("/es");
  });

  it("puts the saved choice before the browser's languages, as the binding does", () => {
    expect(visit(script, { stored: '{"locale":"en"}', languages: ["pt-BR"] })).toBeUndefined();
    expect(visit(script, { stored: '{"locale":"es"}', languages: ["pt-BR"] })).toBe("/es");
    // A saved locale the site no longer lists is matched like a language.
    expect(visit(script, { stored: '{"locale":"pt-PT"}', languages: ["es"] })).toBe("/pt-BR");
  });

  it("falls back to the browser's languages when the saved value is unreadable or storage is blocked", () => {
    expect(visit(script, { stored: "not json", languages: ["es"] })).toBe("/es");
    expect(visit(script, { stored: '{"locale":42}', languages: ["es"] })).toBe("/es");
    expect(visit(script, { storageThrows: true, languages: ["es"] })).toBe("/es");
  });

  it("reads the binding's storageKey", () => {
    const keyed = createRedirectScript(routing, { pages: ["/"], storageKey: "site-locale" });
    expect(visit(keyed, { stored: '{"locale":"es"}', languages: ["pt-BR"] })).toBe("/pt-BR");
  });

  it("never redirects an arrival from the same origin", () => {
    expect(visit(script, { referrer: "https://example.com/pt-BR", languages: ["pt-BR"] })).toBeUndefined();
    expect(visit(script, { referrer: "https://other.example/", languages: ["pt-BR"] })).toBe("/pt-BR");
    expect(visit(script, { referrer: "not a url", languages: ["pt-BR"] })).toBe("/pt-BR");
  });

  it("never redirects a page it doesn't list, such as a prefixed URL", () => {
    expect(visit(script, { pathname: "/pt-BR/sobre", languages: ["es"] })).toBeUndefined();
    expect(visit(script, { pathname: "/missing", languages: ["es"] })).toBeUndefined();
    expect(visit(script, { pathname: "/__proto__", languages: ["es"] })).toBeUndefined();
  });

  it("matches as matchLocale() does for a site with one locale per language and script", () => {
    const configs = [
      ["en", "pt-BR", "es", "zh-Hans", "zh-Hant"],
      ["en", "pt", "zh", "sr-Latn", "no", "he", "x-pirate"],
      ["fr", "en-GB", "sr", "nb", "nn", "ar"],
    ] as const;
    const preferences = [
      "pt-PT",
      "pt_BR",
      "PT-br",
      "es-MX",
      "es-419",
      "zh-TW",
      "zh-HK",
      "zh-CN",
      "zh",
      "sr-ME",
      "sr-Cyrl",
      "sr",
      "no-NO",
      "nb",
      "nn-NO",
      "iw-IL",
      "he",
      "x-pirate",
      "X-PIRATE",
      "en-US",
      "en",
      "fr-CA",
      "ar-EG",
      "und-Latn",
      "und",
      "en-",
      "  es  ",
      "de",
    ];
    for (const locales of configs) {
      const [defaultLocale] = locales;
      const i18n = createI18n({ defaultLocale, locales, loadLocale: () => ({}), isSilent: true });
      const sited = site({ defaultLocale, locales });
      for (const first of preferences) {
        for (const second of ["de", "en", "zh-TW"]) {
          const languages = [first, second];
          const expected = i18n.matchLocale(languages);
          const target = visit(sited, { languages });
          const reached = target === undefined ? defaultLocale : locales.find((locale) => target === `/${locale}`);
          expect({ languages, reached }).toEqual({ languages, reached: expected ?? defaultLocale });
        }
      }
    }
  });

  it("writes `<` escaped, so the script can be inlined", () => {
    const inlined = site({ defaultLocale: "en", locales: ["en", "pt"] }, ["/</script>"]);
    expect(inlined).not.toContain("<");
    expect(visit(inlined, { pathname: "/%3C/script%3E", languages: ["pt"] })).toBe("/pt/%3C/script%3E");
  });

  it("works with when-ambiguous routing and trailing slashes", () => {
    const sited = site(
      {
        defaultLocale: "en",
        locales: ["en", "pt"],
        localePrefix: "when-ambiguous",
        trailingSlash: "always",
        pathnames: { "/about": { pt: "/sobre" } },
      },
      ["/", "/about"],
    );
    expect(visit(sited, { pathname: "/about/", languages: ["pt"] })).toBe("/sobre/");
    expect(visit(sited, { languages: ["pt"] })).toBe("/pt/");
  });

  it("saves nothing without persistLocale", () => {
    expect(saved(script, { pathname: "/es/acerca", languages: ["pt-BR"] })).toBeUndefined();
    expect(saved(script, { referrer: "https://example.com/es", languages: ["pt-BR"] })).toBeUndefined();
  });

  describe("with persistLocale", () => {
    const persisting = createRedirectScript(routing, { pages: ["/", "/about", "/docs/"], persistLocale: true });

    it("saves the locale of a page written in another locale, wherever the visitor came from", () => {
      expect(saved(persisting, { pathname: "/es/acerca", languages: ["pt-BR"] })).toBe('{"locale":"es"}');
      expect(saved(persisting, { pathname: "/pt-BR/docs/", referrer: "https://example.com/" })).toBe(
        '{"locale":"pt-BR"}',
      );
      expect(saved(persisting, { pathname: "/es", stored: '{"locale":"pt-BR"}' })).toBe('{"locale":"es"}');
    });

    it("never redirects from the page it saves", () => {
      expect(visit(persisting, { pathname: "/es/acerca", languages: ["pt-BR"] })).toBeUndefined();
    });

    it("then sends the visitor to the language they last read, before their browser's", () => {
      const { storage } = run(persisting, { pathname: "/es/docs/", languages: ["pt-BR"] });
      expect(visit(persisting, { stored: storage.get("i18n") ?? null, languages: ["pt-BR"] })).toBe("/es");
    });

    it("saves the default locale only on an arrival from the same origin", () => {
      expect(saved(persisting, { pathname: "/about", referrer: "https://example.com/es/acerca" })).toBe(
        '{"locale":"en"}',
      );
      expect(saved(persisting, { pathname: "/about", languages: ["en"] })).toBeUndefined();
      expect(saved(persisting, { referrer: "https://other.example/", languages: ["en"] })).toBeUndefined();
      expect(
        saved(persisting, { referrer: "https://other.example/", stored: '{"locale":"es"}', languages: ["en"] }),
      ).toBe('{"locale":"es"}');
    });

    it("still redirects an arrival from elsewhere", () => {
      expect(visit(persisting, { pathname: "/about", languages: ["es"] })).toBe("/es/acerca");
    });

    it("saves nothing on a page it doesn't list", () => {
      expect(saved(persisting, { pathname: "/es/missing" })).toBeUndefined();
      expect(saved(persisting, { pathname: "/__proto__" })).toBeUndefined();
      expect(saved(persisting, { pathname: "/about", referrer: "https://example.com/" })).toBeDefined();
    });

    it("saves under the binding's storageKey", () => {
      const keyed = createRedirectScript(routing, { pages: ["/"], storageKey: "site-locale", persistLocale: true });
      expect(run(keyed, { pathname: "/es" }).storage.get("site-locale")).toBe('{"locale":"es"}');
    });

    it("still redirects when storage is blocked", () => {
      expect(visit(persisting, { pathname: "/es", storageThrows: true })).toBeUndefined();
      expect(visit(persisting, { storageThrows: true, languages: ["es"] })).toBe("/es");
    });

    it("reads the locale of an unprefixed page in another locale, with when-ambiguous routing", () => {
      const sited = createRedirectScript(
        createLocaleRouting({
          defaultLocale: "en",
          locales: ["en", "pt"],
          localePrefix: "when-ambiguous",
          pathnames: { "/about": { pt: "/sobre" } },
        }),
        { pages: ["/", "/about"], persistLocale: true },
      );
      expect(saved(sited, { pathname: "/sobre" })).toBe('{"locale":"pt"}');
    });
  });

  it("throws when the default locale's paths are prefixed", () => {
    expect(() => site({ defaultLocale: "en", locales: ["en", "pt"], localePrefix: "always" })).toThrow(RangeError);
  });

  it("throws when two locales share a language and script", () => {
    expect(() => site({ defaultLocale: "en", locales: ["en", "es-419", "es-ES"] })).toThrow(
      /can't choose between "es-419" and "es-ES"/,
    );
    expect(() => site({ defaultLocale: "en", locales: ["en", "no", "nb"] })).toThrow(RangeError);
  });

  it("throws for invalid options and pages", () => {
    expect(() => createRedirectScript(routing, null as never)).toThrow(TypeError);
    expect(() => createRedirectScript(routing, { pages: "/" as never })).toThrow(TypeError);
    expect(() => createRedirectScript(routing, { pages: [1 as never] })).toThrow(TypeError);
    expect(() => createRedirectScript(routing, { pages: [], storageKey: 1 as never })).toThrow(TypeError);
    expect(() => createRedirectScript(routing, { pages: [], persistLocale: "yes" as never })).toThrow(TypeError);
    expect(() => createRedirectScript(routing, { pages: ["about"] })).toThrow(TypeError);
  });
});

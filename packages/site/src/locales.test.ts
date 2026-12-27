import { describe, expect, it } from "vitest";

import { LOCALE_NAMES, localizePath, localizeUrl, pickArrivalLocale, SITE_LOCALES } from "./locales.ts";

describe("SITE_LOCALES", () => {
  it("lists English first, then every translation locale, each with a name", () => {
    expect(SITE_LOCALES).toEqual(["en", "pt-BR", "es"]);
    expect(Object.keys(LOCALE_NAMES).sort()).toEqual([...SITE_LOCALES].sort());
  });
});

describe("localizePath", () => {
  it("leaves English at the root and prefixes the rest", () => {
    expect(localizePath("en", "/packages/")).toBe("/packages/");
    expect(localizePath("pt-BR", "/packages/")).toBe("/pt-BR/packages/");
  });
});

describe("localizeUrl", () => {
  it("moves a URL under the locale's prefix, keeping its fragment", () => {
    expect(localizeUrl("https://docs.codenhub.dev/icons/changelog/#top", "pt-BR")).toBe(
      "https://docs.codenhub.dev/pt-BR/icons/changelog/#top",
    );
    expect(localizeUrl("https://docs.codenhub.dev/icons/", "en")).toBe("https://docs.codenhub.dev/icons/");
  });
});

describe("pickArrivalLocale", () => {
  it("prefers a saved choice the site has over the browser's languages", () => {
    expect(pickArrivalLocale("es", ["pt-BR"])).toBe("es");
    expect(pickArrivalLocale("en", ["pt-BR"])).toBe("en");
  });

  it("ignores a saved value the site does not have", () => {
    expect(pickArrivalLocale("fr", ["pt-PT"])).toBe("pt-BR");
  });

  it("matches the browser's languages by language alone", () => {
    expect(pickArrivalLocale(null, ["fr-FR", "ES-419", "en"])).toBe("es");
    expect(pickArrivalLocale(null, ["de"])).toBeUndefined();
  });
});

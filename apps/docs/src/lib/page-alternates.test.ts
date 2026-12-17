import { describe, expect, it } from "vitest";

import { pageAlternates, sitemapPage } from "./page-alternates";

describe("pageAlternates", () => {
  it("names every version and points x-default at the English page", () => {
    expect(
      pageAlternates({ route: "/error/setup/" }, [
        { lang: "pt-BR", route: "/pt-BR/error/setup/" },
        { lang: "es", route: "/es/error/setup/" },
      ]),
    ).toEqual([
      { lang: "en", route: "/error/setup/" },
      { lang: "pt-BR", route: "/pt-BR/error/setup/" },
      { lang: "es", route: "/es/error/setup/" },
      { lang: "x-default", route: "/error/setup/" },
    ]);
  });

  it("names no alternates for a page without a translation", () => {
    expect(pageAlternates({ route: "/error/setup/" }, [])).toEqual([]);
  });
});

describe("sitemapPage", () => {
  it("lists a translated page with the alternates its head names", () => {
    const route = "/error/setup/";
    const alternates = pageAlternates({ route }, [{ lang: "pt-BR", route: "/pt-BR/error/setup/" }]);

    expect(sitemapPage({ route, alternates })).toEqual({
      path: "/error/setup/",
      alternates: [
        { hreflang: "en", path: "/error/setup/" },
        { hreflang: "pt-BR", path: "/pt-BR/error/setup/" },
        { hreflang: "x-default", path: "/error/setup/" },
      ],
    });
  });

  it("lists a page without a translation alone", () => {
    expect(sitemapPage({ route: "/error/setup/", alternates: [] })).toEqual({ path: "/error/setup/", alternates: [] });
  });
});

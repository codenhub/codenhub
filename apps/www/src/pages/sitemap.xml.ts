import { buildSitemapXml } from "@codenhub/site/seo";
import type { APIRoute } from "astro";

import { defaultLocale, routing } from "../i18n";
import { catalogPackages } from "../lib/catalog";
import { siteConfig } from "../site-config";

// The landing page, the package list, and one page per listed package, in every
// locale, each with its address in every other locale, as its head names them.
// Documentation and demos live on other origins, so their URLs belong to their
// own sitemaps, not this one.
const pages = ["/", "/packages/", ...catalogPackages.map(({ slug }) => `/packages/${slug}/`)].flatMap((path) => {
  const localized = routing.localizeAll(path);
  const alternates = [
    ...localized.map(({ locale, pathname }) => ({ hreflang: locale, path: pathname })),
    { hreflang: "x-default", path: routing.localize(path, defaultLocale) },
  ];
  return localized.map(({ pathname }) => ({ path: pathname, alternates }));
});

export const GET: APIRoute = () =>
  new Response(buildSitemapXml(siteConfig.siteUrl, pages), {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });

import { buildSecurityTxt } from "@codenhub/site/seo";
import type { APIRoute } from "astro";

import { siteConfig } from "../../site-config";

// Where to report a vulnerability (RFC 9116), as `SECURITY.md` says. It expires
// a year after each build, so every deployment renews it.
export const GET: APIRoute = () =>
  new Response(
    buildSecurityTxt({
      contact: "https://github.com/codenhub/codenhub/security/advisories/new",
      policy: "https://github.com/codenhub/codenhub/security/policy",
      canonical: `${siteConfig.siteUrl}/.well-known/security.txt`,
    }),
    { headers: { "content-type": "text/plain; charset=utf-8" } },
  );

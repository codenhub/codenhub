import { buildSecurityTxt } from "@codenhub/site/seo";
import type { APIRoute } from "astro";

import { siteConfig } from "../../site-config";

// Where to report a vulnerability, as `SECURITY.md` says, for a researcher who
// looks on the site rather than in the repository (RFC 9116).
export const GET: APIRoute = () =>
  new Response(
    buildSecurityTxt({
      contact: `${siteConfig.githubUrl}/security/advisories/new`,
      policy: `${siteConfig.githubUrl}/security/policy`,
      canonical: `${siteConfig.siteUrl}/.well-known/security.txt`,
    }),
    { headers: { "content-type": "text/plain; charset=utf-8" } },
  );

import type { APIRoute } from "astro";

import { catalogPackages } from "../lib/catalog";
import { buildLlmsTxt } from "../lib/llms";
import { siteConfig } from "../site-config";

export const GET: APIRoute = () =>
  new Response(buildLlmsTxt(siteConfig, catalogPackages), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

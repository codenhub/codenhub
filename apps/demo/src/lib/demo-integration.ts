import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { addContentSecurityPolicy, findBlockedInline } from "@codenhub/site/csp";
import { buildSitemapXml } from "@codenhub/site/seo";
import type { AstroIntegration } from "astro";

interface BuiltDemo {
  distPath: string;
  slug: string;
}

interface IntegrationOptions {
  discoverBuiltDemos?: (packagesRoot: string) => BuiltDemo[];
  packagesRoot: string;
  /** Canonical origin of the site, without a trailing slash, for `sitemap.xml`. */
  siteUrl: string;
}

/**
 * Discovers every `packages/*\/demo/package.json`. This runs as plain Node during the `astro:build:done` hook rather than through
 * `import.meta.glob`, because `distPath` must stay an absolute filesystem
 * path that survives Vite bundling the rest of this module into `dist/`.
 */
export function discoverBuiltDemos(packagesRoot: string): BuiltDemo[] {
  return readdirSync(packagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((slug) => existsSync(path.join(packagesRoot, slug, "demo", "package.json")))
    .map((slug) => ({ distPath: path.join(packagesRoot, slug, "demo", "dist"), slug }))
    .sort((left, right) => left.slug.localeCompare(right.slug));
}

/** Every page a demo built: each `index.html`, as its file and its address. */
function demoPages(demoRoot: string, slug: string): { file: string; url: string }[] {
  return readdirSync(demoRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "index.html")
    .map((entry) => ({
      file: path.join(entry.parentPath, entry.name),
      url: `/${[slug, ...path.relative(demoRoot, entry.parentPath).split(path.sep).filter(Boolean)].join("/")}/`,
    }))
    .sort((left, right) => left.url.localeCompare(right.url));
}

/**
 * Writes into a demo page the policy Astro writes into the site's own pages,
 * and lists what it would still block, which no policy can allow by hash.
 */
function securePage(file: string, url: string): string[] {
  const html = addContentSecurityPolicy(readFileSync(file, "utf8"));
  writeFileSync(file, html);
  return findBlockedInline(html).map((item) => `${url} ${item}`);
}

/**
 * Mounts every discovered package demo under this app's build output. Astro
 * builds its own shell to `dist/`; this integration copies each demo's
 * already-built `dist/` beside it, at `dist/<slug>/`, once Astro's own
 * build finishes, then writes `sitemap.xml` from the pages the demos built,
 * which only exist once they are copied.
 *
 * Each copied page gets the `<meta>` content security policy the site's own
 * pages carry, naming its inline scripts and `<style>` elements by hash. A
 * page with an event handler or `style` attribute, which that policy blocks,
 * fails the build.
 *
 * A slug naming a file or directory the app wrote itself, such as `assets`,
 * `_astro`, or `robots.txt`, fails the build rather than merging a demo into it.
 */
export function createDemoIntegration(options: IntegrationOptions): AstroIntegration {
  const discover = options.discoverBuiltDemos ?? discoverBuiltDemos;
  return {
    name: "codenhub-package-demos",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const outputRoot = fileURLToPath(dir);
        const builtDemos = discover(options.packagesRoot);
        for (const builtDemo of builtDemos) {
          if (!existsSync(builtDemo.distPath)) {
            throw new Error(
              `${builtDemo.slug} demo has no built dist/ output. Build packages/${builtDemo.slug}/demo before building apps/demo.`,
            );
          }
          if (existsSync(path.join(outputRoot, builtDemo.slug))) {
            throw new Error(
              `The ${builtDemo.slug} demo would overwrite "${builtDemo.slug}" in apps/demo's own output. Rename the package or move the app's file.`,
            );
          }
        }
        const pages: string[] = [];
        const blocked: string[] = [];
        for (const builtDemo of builtDemos) {
          const target = path.join(outputRoot, builtDemo.slug);
          cpSync(builtDemo.distPath, target, { recursive: true });
          for (const page of demoPages(target, builtDemo.slug)) {
            pages.push(page.url);
            blocked.push(...securePage(page.file, page.url));
          }
        }
        if (blocked.length > 0) {
          throw new Error(
            `Package demo pages carry inline code their content security policy blocks:\n${blocked.join("\n")}`,
          );
        }
        writeFileSync(path.join(outputRoot, "sitemap.xml"), buildSitemapXml(options.siteUrl, pages));
      },
    },
  };
}

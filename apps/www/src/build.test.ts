import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { findBlockedInline } from "@codenhub/site/csp";
import { build } from "astro";
import { beforeAll, describe, expect, it } from "vitest";

import { siteConfig } from "./site-config";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
/* Not `dist`: this build shows the working tree, where `astro build` shows the
   released packages, so it would leave the wrong site in place of that one. */
const outputRoot = fileURLToPath(new URL("../test-results/site/", import.meta.url));

const ICON_CLASS = /\bic-(?:lucide|simple-icons|logos)-[a-z0-9-]+/;

async function listFiles(extension: string): Promise<string[]> {
  const entries = await readdir(outputRoot, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

async function readAll(extension: string): Promise<string[]> {
  return Promise.all((await listFiles(extension)).map((file) => readFile(file, "utf8")));
}

/** The built pages, by the address each is served at, such as `/pt-BR/packages/`. */
async function readPages(): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  for (const file of await listFiles(".html")) {
    const relative = path.relative(outputRoot, file).replaceAll("\\", "/");
    pages.set(`/${relative.replace(/(^|\/)index\.html$/, "$1")}`, readFileSync(file, "utf8"));
  }
  return pages;
}

/** Whether a site path, such as `/pt-BR/` or `/favicon.ico`, has a built file. */
function isBuilt(sitePath: string): boolean {
  const file = path.join(outputRoot, decodeURIComponent(sitePath));
  return existsSync(sitePath.endsWith("/") ? path.join(file, "index.html") : file);
}

beforeAll(async () => {
  await build({ logLevel: "silent", outDir: outputRoot, root: appRoot });
}, 180_000);

describe("icon delivery", () => {
  // Svg mode inlines only literal `<i class="ic-…">` tags and emits no
  // stylesheet, so an icon class that reaches the page on any other element,
  // such as an `<i>` whose class was built from data, renders nothing. The
  // plugin cannot see such a class at build time, so nothing else reports it.
  it("inlines every icon the pages use as an svg", async () => {
    const html = await readAll(".html");

    const icons: string[] = [];
    const missed: string[] = [];
    for (const page of html) {
      // Only real tags: a README's code sample spells icon classes as escaped text.
      for (const [tag, name] of page.matchAll(/<([a-z][a-z0-9-]*)\s[^>]*\bclass="[^"]*"[^>]*>/gi)) {
        const icon = tag.match(ICON_CLASS)?.[0];
        if (icon === undefined) {
          continue;
        }
        (name.toLowerCase() === "svg" ? icons : missed).push(`${name} ${icon}`);
      }
    }

    expect(icons.length).toBeGreaterThan(0);
    expect([...new Set(missed)]).toEqual([]);
  });
});

describe("content security policy", () => {
  // Astro writes each page's policy with the hashes of the scripts it bundles
  // and of those the shell registers (`@codenhub/site/csp`). An inline script
  // or style added any other way would be blocked in the browser, silently.
  it("allows every inline script and style a page runs", async () => {
    const blocked: string[] = [];
    for (const [page, html] of await readPages()) {
      blocked.push(...findBlockedInline(html).map((item) => `${page} ${item}`));
    }

    expect(blocked).toEqual([]);
  });
});

describe("built pages", () => {
  // A renamed page leaves links to its old address behind, and an address that
  // only redirects, such as `/pt-BR` for `/pt-BR/`, sends crawlers through a
  // hop. Every `href` and `src` on this site's origin must name a built file.
  // A `#fragment` is not checked: matching it to an `id` takes an HTML parser.
  it("links only to addresses that have a built file", async () => {
    const missing = new Set<string>();
    for (const [page, html] of await readPages()) {
      for (const [, target] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
        const url = new URL(target.replaceAll("&amp;", "&"), new URL(page, siteConfig.siteUrl));
        if (url.origin !== siteConfig.siteUrl || url.pathname === "/404.html") {
          continue;
        }
        if (!isBuilt(url.pathname)) {
          missing.add(`${page} -> ${url.pathname}`);
        }
      }
    }

    expect([...missing]).toEqual([]);
  });

  it("lists in the sitemap only addresses that have a built file", async () => {
    const sitemap = await readFile(path.join(outputRoot, "sitemap.xml"), "utf8");
    const addresses = [...sitemap.matchAll(/(?:<loc>|href=")([^<"]+)/g)].map(
      ([, address]) => new URL(address).pathname,
    );

    expect(addresses.length).toBeGreaterThan(0);
    const missing = [];
    for (const address of new Set(addresses)) {
      if (!isBuilt(address)) {
        missing.push(address);
      }
    }
    expect(missing).toEqual([]);
  });

  it("names each page's own address as canonical, and keeps not-found pages out of search", async () => {
    const wrong: string[] = [];
    for (const [page, html] of await readPages()) {
      const canonicals = [...html.matchAll(/<link href="([^"]+)" rel="canonical"/g)].map(([, href]) => href);
      const noindex = html.includes('<meta content="noindex" name="robots"');
      const notFound = /(^|\/)404\.html$/.test(page);
      const expected = notFound ? [] : [new URL(page, siteConfig.siteUrl).href];
      if (noindex !== notFound || canonicals.join() !== expected.join()) {
        wrong.push(`${page}: canonical ${canonicals.join(", ") || "none"}, noindex ${noindex}`);
      }
    }

    expect(wrong).toEqual([]);
  });

  it("serves a not-found page in each language", async () => {
    for (const [file, text] of [
      ["404.html", "Page not found"],
      ["pt-BR/404.html", "Página não encontrada"],
      ["es/404.html", "Página no encontrada"],
    ]) {
      expect(readFileSync(path.join(outputRoot, file), "utf8")).toContain(text);
    }
  });
});

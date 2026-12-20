import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { scriptHash } from "@codenhub/site/csp";
import { describe, expect, it, vi } from "vitest";

import { createDemoIntegration, discoverBuiltDemos } from "./demo-integration";

describe("discoverBuiltDemos", () => {
  it("finds only packages with a demo/package.json, sorted by slug", async () => {
    const packagesRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-discovery-"));
    await mkdir(path.join(packagesRoot, "icons", "demo"), { recursive: true });
    await writeFile(path.join(packagesRoot, "icons", "demo", "package.json"), "{}");
    await mkdir(path.join(packagesRoot, "error", "demo"), { recursive: true });
    await writeFile(path.join(packagesRoot, "error", "demo", "package.json"), "{}");
    await mkdir(path.join(packagesRoot, "store"), { recursive: true });

    expect(discoverBuiltDemos(packagesRoot)).toEqual([
      { distPath: path.join(packagesRoot, "error", "demo", "dist"), slug: "error" },
      { distPath: path.join(packagesRoot, "icons", "demo", "dist"), slug: "icons" },
    ]);
  });
});

describe("createDemoIntegration", () => {
  it("copies every discovered demo's dist/ into dist/<slug>/", async () => {
    const demoDist = await mkdtemp(path.join(tmpdir(), "codenhub-demo-source-"));
    await writeFile(path.join(demoDist, "index.html"), "<html><head></head><body>icons demo</body></html>");
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    const integration = createDemoIntegration({
      discoverBuiltDemos: () => [{ distPath: demoDist, slug: "icons" }],
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never);

    const copied = await readdir(path.join(outputRoot, "icons"));
    expect(copied).toEqual(["index.html"]);
  });

  it("fails the build when a discovered demo has no built dist/ output", async () => {
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    const integration = createDemoIntegration({
      discoverBuiltDemos: () => [{ distPath: "C:/repo/packages/icons/demo/dist", slug: "icons" }],
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await expect(
      integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never),
    ).rejects.toThrow("icons demo has no built dist/ output");
  });

  it("passes the configured packagesRoot to discovery", async () => {
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    const discoverBuiltDemos = vi.fn().mockReturnValue([]);
    const integration = createDemoIntegration({
      discoverBuiltDemos,
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never);

    expect(discoverBuiltDemos).toHaveBeenCalledWith("C:/repo/packages");
  });

  it("refuses a demo whose slug would overwrite a file the app itself writes", async () => {
    const demoDist = await mkdtemp(path.join(tmpdir(), "codenhub-demo-source-"));
    await writeFile(path.join(demoDist, "index.html"), "<html><head></head><body>demo</body></html>");
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    await mkdir(path.join(outputRoot, "assets"));
    await writeFile(path.join(outputRoot, "assets", "logo.svg"), "<svg/>");
    const integration = createDemoIntegration({
      discoverBuiltDemos: () => [{ distPath: demoDist, slug: "assets" }],
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await expect(
      integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never),
    ).rejects.toThrow('The assets demo would overwrite "assets" in apps/demo\'s own output');
    expect(await readdir(path.join(outputRoot, "assets"))).toEqual(["logo.svg"]);
  });

  it("writes a sitemap listing every page each demo builds", async () => {
    const demoDist = await mkdtemp(path.join(tmpdir(), "codenhub-demo-source-"));
    await writeFile(path.join(demoDist, "index.html"), "<html><head></head><body>styles</body></html>");
    await mkdir(path.join(demoDist, "forms"));
    await writeFile(path.join(demoDist, "forms", "index.html"), "<html><head></head><body>forms</body></html>");
    await mkdir(path.join(demoDist, "assets"));
    await writeFile(path.join(demoDist, "assets", "chrome-abc.js"), "");
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    const integration = createDemoIntegration({
      discoverBuiltDemos: () => [{ distPath: demoDist, slug: "styles" }],
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never);

    const sitemap = await readFile(path.join(outputRoot, "sitemap.xml"), "utf8");
    expect(sitemap.match(/<loc>[^<]*<\/loc>/g)).toEqual([
      "<loc>https://demo.example/styles/</loc>",
      "<loc>https://demo.example/styles/forms/</loc>",
    ]);
  });

  it("writes the site's policy into every demo page, naming its inline scripts by hash", async () => {
    const demoDist = await mkdtemp(path.join(tmpdir(), "codenhub-demo-source-"));
    await writeFile(path.join(demoDist, "index.html"), "<html><head><script>boot()</script></head></html>");
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    const integration = createDemoIntegration({
      discoverBuiltDemos: () => [{ distPath: demoDist, slug: "theme" }],
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never);

    const html = await readFile(path.join(outputRoot, "theme", "index.html"), "utf8");
    expect(html).toContain(`content="script-src 'self' '${scriptHash("boot()")}'; style-src 'self'"`);
  });

  it("fails the build on a demo page with inline code no hash allows, naming the page", async () => {
    const demoDist = await mkdtemp(path.join(tmpdir(), "codenhub-demo-source-"));
    await mkdir(path.join(demoDist, "forms"));
    await writeFile(
      path.join(demoDist, "forms", "index.html"),
      '<html><head></head><body style="margin: 0"></body></html>',
    );
    const outputRoot = await mkdtemp(path.join(tmpdir(), "codenhub-demo-output-"));
    const integration = createDemoIntegration({
      discoverBuiltDemos: () => [{ distPath: demoDist, slug: "styles" }],
      packagesRoot: "C:/repo/packages",
      siteUrl: "https://demo.example",
    });

    await expect(
      integration.hooks["astro:build:done"]!({ dir: pathToFileURL(`${outputRoot}/`) } as never),
    ).rejects.toThrow('/styles/forms/ a style attribute: <body style="margin: 0">');
  });
});

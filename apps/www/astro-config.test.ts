import { describe, expect, it } from "vitest";

import config from "./astro.config";
import { siteConfig } from "./src/site-config";

describe("Astro configuration", () => {
  it("sets the canonical site used by robots.txt and sitemap.xml", () => {
    expect(config.site).toBe(siteConfig.siteUrl);
  });

  it("delivers icons as inline SVG so the shared shell's markup resolves", () => {
    const iconsPlugin = (config.vite?.plugins as { name?: string }[] | undefined)?.find(
      (plugin) => plugin?.name === "codenhub-icons",
    );

    expect(iconsPlugin).toBeDefined();
  });

  it("builds its styles through frisket", () => {
    const frisketPlugin = (config.vite?.plugins as unknown[] | undefined)
      ?.flat(Infinity)
      .find((plugin) => (plugin as { name?: string } | null)?.name === "frisket");

    expect(frisketPlugin).toBeDefined();
  });
});

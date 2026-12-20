import { rehypeHeadingIds } from "@astrojs/markdown-remark";
import { remarkAlerts } from "@codenhub/site/remark-alerts";
import { describe, expect, it } from "vitest";

import config from "./astro.config";
import { rehypeMarkdownEnhancements } from "./src/lib/markdown/rehype-enhancements";
import { siteConfig } from "./src/site-config";

interface ConfiguredProcessor {
  options?: {
    rehypePlugins?: unknown[];
    remarkPlugins?: unknown[];
  };
}

describe("Astro Markdown configuration", () => {
  it("uses the AST processor, the code block transformer, and code colors without style attributes", () => {
    expect(config.markdown?.processor).toBeDefined();
    expect(config.markdown?.shikiConfig?.transformers).toEqual([
      expect.objectContaining({ name: "codenhub-code-block-label" }),
      expect.objectContaining({ name: "codenhub-code-style-classes" }),
    ]);
  });

  it("writes the published-docs snapshot before documentation validation and resource publication read it", () => {
    expect(config.integrations).toEqual([
      expect.objectContaining({ name: "codenhub-published-docs-snapshot" }),
      expect.objectContaining({ name: "codenhub-package-documentation" }),
      expect.objectContaining({ name: "codenhub-locale-not-found" }),
    ]);
  });

  it("sets the canonical site and delivers shell icons in CSS mode", () => {
    expect(config.site).toBe(siteConfig.siteUrl);

    const plugins = config.vite?.plugins as { name?: string }[] | undefined;
    expect(plugins?.some((plugin) => plugin?.name === "codenhub-icons")).toBe(true);
  });

  it("assigns heading ids before adding anchor controls", () => {
    const processor = config.markdown?.processor as ConfiguredProcessor | undefined;

    expect(processor?.options?.rehypePlugins).toEqual([rehypeHeadingIds, rehypeMarkdownEnhancements]);
    expect(processor?.options?.remarkPlugins).toEqual([remarkAlerts]);
  });

  it("runs heading ids before anchor enhancement", () => {
    const processor = config.markdown?.processor as ConfiguredProcessor;
    const [addHeadingIds, addEnhancements] = processor.options!.rehypePlugins! as Array<
      () => (tree: unknown, file?: unknown) => void
    >;
    const heading = {
      type: "element",
      tagName: "h2",
      properties: {},
      children: [{ type: "text", value: "Quick start" }],
    };
    const tree = { type: "root", children: [heading] };

    addHeadingIds!()(tree, { data: { astro: {} }, history: ["test.md"] });
    addEnhancements!()(tree);

    expect(heading.properties).toMatchObject({ id: "quick-start" });
    expect(heading.children.at(-1)).toMatchObject({
      properties: { href: "#quick-start" },
      tagName: "a",
    });
  });
});

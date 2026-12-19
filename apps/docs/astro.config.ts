import path from "node:path";
import { fileURLToPath } from "node:url";

import lucide from "@codenhub/icons/data/lucide";
import simpleIcons from "@codenhub/icons/data/simple-icons";
import { viteIcons } from "@codenhub/icons/vite";
import { contentSecurityPolicy } from "@codenhub/site/csp";
import { createLocaleNotFoundIntegration } from "@codenhub/site/locale-not-found";
import { TRANSLATION_LOCALES } from "@codenhub/tools/documentation";
import { snapshotPackagesRoot } from "@codenhub/tools/release";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

import { createDocumentationIntegration } from "./src/lib/documentation-integration";
import { markdownProcessor, shikiConfig } from "./src/lib/markdown/processor";
import { createPublishedDocsSnapshotIntegration } from "./src/lib/published-docs-snapshot-integration";
import { siteConfig } from "./src/site-config";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const packagesRoot = path.resolve(appRoot, "../../packages");
const repoRoot = path.resolve(packagesRoot, "..");
const publishedDocsSnapshotRoot = path.resolve(appRoot, ".codenhub-published-docs");

export default defineConfig({
  site: siteConfig.siteUrl,
  security: { csp: contentSecurityPolicy },
  // Order matters: setup hooks run in sequence, and the documentation
  // integration reads the snapshot the first one writes.
  integrations: [
    createPublishedDocsSnapshotIntegration({ repoRoot, snapshotRoot: publishedDocsSnapshotRoot }),
    createDocumentationIntegration({
      packagesRoot,
      publishedPackagesRoot: snapshotPackagesRoot(publishedDocsSnapshotRoot),
      publishedSnapshotRoot: publishedDocsSnapshotRoot,
    }),
    createLocaleNotFoundIntegration(TRANSLATION_LOCALES),
  ],
  markdown: {
    processor: markdownProcessor(),
    shikiConfig,
  },
  vite: {
    plugins: [
      tailwindcss(),
      /* Inline SVG mode: every literal `<i class="ic-…">` tag in this app and the
         shared shell becomes an `<svg>` at build time. CSS mode generated its
         stylesheet before Astro bundled the client scripts, so icons only those
         scripts named got no mask rule and rendered as solid squares. An icon
         chosen at runtime comes from a `virtual:@codenhub/icons/…` module. */
      viteIcons({
        mode: "svg",
        families: [lucide, simpleIcons],
        defaultPrefix: "lucide",
        // The page policy blocks `style` attributes, which `--ic-color` needs.
        colorOverride: false,
      }),
    ],
  },
});

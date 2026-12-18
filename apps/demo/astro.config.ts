import path from "node:path";
import { fileURLToPath } from "node:url";

import lucide from "@codenhub/icons/data/lucide";
import simpleIcons from "@codenhub/icons/data/simple-icons";
import { icons } from "@codenhub/icons/frisket";
import { contentSecurityPolicy } from "@codenhub/site/csp";
import { styles } from "@codenhub/styles/frisket";
import { defineConfig } from "astro/config";
import frisket from "frisket/vite";

import { createDemoIntegration } from "./src/lib/demo-integration";
import { createDemoDevProxyIntegration } from "./src/lib/dev-proxy-integration";
import { siteConfig } from "./src/site-config";

const packagesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../packages");

export default defineConfig({
  site: siteConfig.siteUrl,
  security: { csp: contentSecurityPolicy },
  integrations: [
    createDemoIntegration({ packagesRoot, siteUrl: siteConfig.siteUrl }),
    createDemoDevProxyIntegration({ packagesRoot }),
  ],
  vite: {
    plugins: [
      /* `@codenhub/styles/native` is replaced with the rules this app's
         classes use, and the icon rules arrive through `virtual:icons.css`,
         which the shared base layout imports. The shell's markup resolves
         under node_modules, which the plugin does not read, so `content`
         names its sources: the shell's markup and the shared stylesheet,
         whose text keeps rules alive. The aggregated package demos are
         built on their own and are unaffected. */
      frisket({
        sources: [styles(), icons({ families: [lucide, simpleIcons], defaultPrefix: "lucide" })],
        content: ["../../packages/site/src/**/*", "../../packages/style-system/src/site.css"],
      }),
    ],
  },
});

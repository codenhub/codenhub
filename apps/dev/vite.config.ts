import { fileURLToPath } from "node:url";

import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import { createTheme } from "@codenhub/theme";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import { themeOptions } from "./shared/theme-options.ts";

export default defineConfig({
  build: {
    emptyOutDir: true,
    outDir: fileURLToPath(new URL("dist", import.meta.url)),
  },
  plugins: [
    // Writes only the icon rules the page's sources name.
    frisket({ sources: [icons({ defaultPrefix: "lucide", families: [lucide] })] }),
    // Applies the saved theme before the first paint; the server allows this script by its hash.
    {
      name: "theme-pre-paint",
      transformIndexHtml: () => [
        { children: createTheme(themeOptions).getPrePaintScript(), injectTo: "head-prepend", tag: "script" },
      ],
    },
  ],
  root: fileURLToPath(new URL("client", import.meta.url)),
});

import { fileURLToPath } from "node:url";

import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    emptyOutDir: true,
    outDir: fileURLToPath(new URL("dist", import.meta.url)),
  },
  // Writes only the icon rules the page's sources name.
  plugins: [frisket({ sources: [icons({ defaultPrefix: "lucide", families: [lucide] })] })],
  root: fileURLToPath(new URL("client", import.meta.url)),
});

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import lucide from "@codenhub/icons/data/lucide";
import { icons } from "@codenhub/icons/frisket";
import tailwindcss from "@tailwindcss/vite";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const playgroundRoot = resolve(__dirname, "../playground");

export default defineConfig({
  root: playgroundRoot,
  plugins: [
    /* Draws the `ic-*` glyphs the forms fixtures use, as the
       `virtual:icons.css` stylesheet `frisket/vite` links from every page.
       Only Lucide is registered. */
    frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] }),
    tailwindcss(),
  ],
  server: {
    port: 5184,
  },
});

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import frisket from "frisket/vite";
import { defineConfig } from "vite";

import lucide from "../data/lucide/icons.json" with { type: "json" };
import { icons } from "../src/frisket.ts";
import type { IconFamilyData } from "../src/index.ts";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: resolve(__dirname, "../playground"),
  plugins: [frisket({ sources: [icons({ families: [lucide as IconFamilyData], defaultPrefix: "lucide" })] })],
  resolve: {
    alias: {
      "@codenhub/icons/data/lucide": resolve(__dirname, "../data/lucide/icons.json"),
      "@codenhub/icons/vite": resolve(__dirname, "../src/vite/index.ts"),
      "@codenhub/icons": resolve(__dirname, "../src/index.ts"),
      "@codenhub/styles/native": resolve(__dirname, "../../styles/dist/native.css"),
      "@codenhub/styles": resolve(__dirname, "../../styles/dist/index.css"),
    },
  },
  server: {
    port: 5197,
  },
});

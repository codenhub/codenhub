import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import frisket from "frisket/vite";
import { defineConfig } from "vite";

import lucide from "../dist/data/lucide.js";
import { icons } from "../dist/frisket.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: resolve(__dirname, "../playground"),
  plugins: [frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
  resolve: {
    alias: {
      "@codenhub/styles/native": resolve(__dirname, "../../styles/dist/native.css"),
      "@codenhub/styles": resolve(__dirname, "../../styles/dist/index.css"),
    },
  },
  server: {
    port: 5199,
  },
});

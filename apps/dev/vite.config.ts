import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("client", import.meta.url)),
  build: {
    emptyOutDir: true,
    outDir: fileURLToPath(new URL("dist", import.meta.url)),
  },
});

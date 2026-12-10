import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: resolve(__dirname, "../playground"),
  // The playground app lives under /app, so links outside it and the basePath are exercised.
  base: "/app/",
  plugins: [tailwindcss()],
  resolve: {
    alias: [
      { find: /^@codenhub\/router\/react$/, replacement: resolve(__dirname, "../src/react.ts") },
      { find: /^@codenhub\/router$/, replacement: resolve(__dirname, "../src/index.ts") },
    ],
  },
  server: {
    port: 5187,
  },
});

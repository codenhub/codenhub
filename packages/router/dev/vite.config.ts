import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { playgroundPages } from "./playground-pages";
import { redirectToBase } from "./redirect-to-base";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: resolve(__dirname, "../playground"),
  // The playground app lives under /app, so links outside it and the basePath are exercised.
  base: "/app/",
  plugins: [tailwindcss(), redirectToBase("/app/"), playgroundPages()],
  resolve: {
    alias: [
      { find: /^@codenhub\/router\/react$/, replacement: resolve(__dirname, "../src/react.ts") },
      { find: /^@codenhub\/router\/history$/, replacement: resolve(__dirname, "../src/history.ts") },
      { find: /^@codenhub\/router\/server$/, replacement: resolve(__dirname, "../src/server.ts") },
      { find: /^@codenhub\/router\/devtools$/, replacement: resolve(__dirname, "../src/devtools.ts") },
      { find: /^@codenhub\/router\/testing$/, replacement: resolve(__dirname, "../src/testing.ts") },
      { find: /^@codenhub\/router$/, replacement: resolve(__dirname, "../src/index.ts") },
    ],
  },
  server: {
    port: 5187,
    // The browser tests set this: a page that reloads because a source file changed fails the test it is in.
    ...(process.env.ROUTER_E2E === "1" ? { hmr: false } : {}),
  },
});

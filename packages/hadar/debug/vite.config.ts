import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { playgroundPages } from "../dev/playground-pages";
import { redirectToBase } from "../dev/redirect-to-base";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: resolve(__dirname, "../playground"),
  // The playground app lives under /app, so links outside it and the basePath are exercised.
  base: "/app/",
  plugins: [tailwindcss(), redirectToBase("/app/"), playgroundPages()],
  server: {
    port: 5188,
    // The browser tests set this: a page that reloads because a source file changed fails the test it is in.
    ...(process.env.ROUTER_E2E === "1" ? { hmr: false } : {}),
  },
});

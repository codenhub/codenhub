// Builds the hash-mode playground into one classic script and a page that loads it, for
// `tests/e2e/file-protocol.spec.ts`, as Playwright's global setup. It lives here, where `vite` resolves.
// Browsers refuse module scripts from `file://` (Chromium blocks them by CORS), so the bundle is one IIFE, which
// inlines the router's dynamic import. The output goes to the operating system's temporary directory, never into the
// repository.
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "vite";

/** Where the built page lives; the spec opens `index.html` in it. */
export const FILE_PAGE_DIR = join(tmpdir(), "codenhub-router-e2e-file");

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Router playground</title>
  </head>
  <body>
    <div id="root"></div>
    <script src="./hash.js"></script>
  </body>
</html>
`;

export default async function setup(): Promise<void> {
  const configFile = fileURLToPath(new URL("vite.config.ts", import.meta.url));
  const entry = fileURLToPath(new URL("../playground/hash.tsx", import.meta.url));
  await mkdir(FILE_PAGE_DIR, { recursive: true });
  await build({
    configFile,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: {
      outDir: FILE_PAGE_DIR,
      emptyOutDir: true,
      minify: false,
      lib: { entry, formats: ["iife"], name: "routerPlayground", fileName: () => "hash.js" },
    },
  });
  await writeFile(join(FILE_PAGE_DIR, "index.html"), PAGE);
}

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const distDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../..", "dist");

const IMPORT = /^(?:import|export)\b[^"';]*?["']([^"']+)["'];?$/gm;

// The packages `entry` imports, itself or through the built files it imports.
function packagesImportedBy(entry: string): string[] {
  const packages = new Set<string>();
  const files = new Set([resolve(distDirectory, entry)]);
  for (const file of files) {
    for (const [, request] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      if (request!.startsWith(".")) {
        files.add(resolve(dirname(file), request!));
      } else {
        packages.add(request!);
      }
    }
  }
  return [...packages];
}

// `pnpm verify` builds before it tests; a bare `pnpm test` need not, so the suite is skipped with no build.
describe.skipIf(!existsSync(resolve(distDirectory, "tw/plugin.js")))("what the built entries import", () => {
  // `frisket` is an optional peer, which npm does not install, so an entry that imports it fails to load.
  it.each(["index.js", "vite.js", "play.js", "tw/plugin.js"])("%s loads without frisket installed", (entry) => {
    expect(packagesImportedBy(entry).filter((name) => /^frisket(?:\/|$)/.test(name))).toEqual([]);
  });

  it("frisket.js uses the project's own frisket", () => {
    expect(packagesImportedBy("frisket.js")).toContain("frisket/preset");
  });
});

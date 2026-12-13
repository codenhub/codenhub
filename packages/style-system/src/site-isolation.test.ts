import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const packages = fileURLToPath(new URL("../../", import.meta.url));

/** Lists every file under `dir`, skipping build output and installed dependencies. */
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") {
      return [];
    }
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

describe("site stylesheet isolation", () => {
  // The site chrome is for CodenHub's own sites; a package a consumer installs
  // must never carry it. Demos are not shipped, so only the
  // sources and build scripts that make the published files are read.
  it.each(["styles", "icons"])("is never referenced by @codenhub/%s", (name) => {
    const offenders = ["src", "scripts"]
      .flatMap((dir) => files(join(packages, name, dir)))
      .filter((path) => readFileSync(path, "utf8").includes("style-system/site"));

    expect(offenders).toEqual([]);
  });
});

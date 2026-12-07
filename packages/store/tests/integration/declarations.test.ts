import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

const dist = new URL("../../dist/", import.meta.url);

// The package has no dependencies, so its published declarations may import only each other. A type
// imported from a dev dependency is either missing for consumers or copied by the build under
// `dist/node_modules/`, outside what the manifest declares.
describe("published declarations", () => {
  beforeAll(() => {
    if (!existsSync(new URL("index.d.ts", dist))) {
      throw new Error("run `pnpm build store` first: this test reads dist/");
    }
  });

  const files = (): string[] =>
    readdirSync(fileURLToPath(dist), { recursive: true, encoding: "utf8" }).map((file) => file.replaceAll("\\", "/"));

  it("holds no copy of another package", () => {
    expect(files().filter((file) => file.split("/").includes("node_modules"))).toEqual([]);
  });

  it("imports only other declarations of this package", () => {
    const outside: string[] = [];
    for (const file of files().filter((name) => name.endsWith(".d.ts"))) {
      // Comments are left out: TSDoc examples import the package by name.
      const text = readFileSync(new URL(file, dist), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
      for (const [, specifier] of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*)["']([^"']+)["']/g)) {
        if (specifier === undefined || !specifier.startsWith(".") || specifier.includes("node_modules")) {
          outside.push(`${file}: ${specifier}`);
        }
      }
    }
    expect(outside).toEqual([]);
  });
});

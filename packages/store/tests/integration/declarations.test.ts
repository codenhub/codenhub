import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import ts from "typescript";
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

  // A Cloudflare Worker project has neither the DOM library nor Node.js types, and checks declarations
  // when `skipLibCheck` is off, so a browser type such as `Storage` in them fails its build.
  it("compile without the DOM library or Node.js types", () => {
    const program = ts.createProgram(
      ["index.d.ts", "node.d.ts"].map((file) => fileURLToPath(new URL(file, dist))),
      { lib: ["lib.es2024.d.ts"], types: [], noEmit: true, skipLibCheck: false, strict: true },
    );
    const problems = ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
    expect(problems).toEqual([]);
  });
});

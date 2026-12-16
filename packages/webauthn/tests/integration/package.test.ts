import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// Invariants 5 and 11 (docs/internal/scope.md): the package makes no network request and has no runtime
// dependency. Both are properties of the source as a whole, so they are checked on the source.
const root = new URL("../../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as Record<string, unknown>;
const sources = readdirSync(new URL("src/", root), { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .map((file) => [file, readFileSync(new URL(`src/${file}`, root), "utf8")] as const);

describe("the package", () => {
  it("reads its sources", () => {
    expect(sources.map(([file]) => file)).toContain("index.ts");
  });

  it.each(["dependencies", "peerDependencies", "optionalDependencies"])("declares no %s", (field) => {
    expect(manifest[field]).toBeUndefined();
  });

  it("imports only its own modules", () => {
    const imports = sources.flatMap(([file, text]) =>
      // `from "x"`, `import "x"` and `import("x")`.
      [...text.matchAll(/\b(?:from|import)\s*\(?\s*"([^"]+)"/g)]
        .map((match) => match[1])
        .filter((specifier) => !specifier?.startsWith("./") && !specifier?.startsWith("../"))
        .map((specifier) => `${file}: ${specifier}`),
    );
    expect(imports).toStrictEqual([]);
  });

  it("makes no network request", () => {
    const network = sources.filter(([, text]) => /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\b/.test(text));
    expect(network.map(([file]) => file)).toStrictEqual([]);
  });
});

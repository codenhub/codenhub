// @vitest-environment node
// The History API fallback must stay out of the core's static import graph, so browsers with the Navigation API
// never download it. Checks the built output, since only the bundler can drop the dynamic import; skipped until
// `dist/` is built.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const built = existsSync(`${dist}index.js`) && existsSync(`${dist}router.js`);

const read = (file: string): string => readFileSync(`${dist}${file}`, "utf8");

// The relative modules a file imports or re-exports statically; `import("…")` is not matched.
const staticImports = (source: string): string[] =>
  [...source.matchAll(/(?:^|[\s;}])(?:import|export)\s*(?:[^"'()]*?\sfrom\s*)?["'](\.\/[^"']+)["']/gm)].map((match) =>
    match[1]!.slice(2),
  );

// Every module reachable from `entry` through static imports.
const staticGraph = (entry: string): Set<string> => {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (!seen.has(file)) {
      seen.add(file);
      queue.push(...staticImports(read(file)));
    }
  }
  return seen;
};

describe.skipIf(!built)("build output (skipped until dist/ is built)", () => {
  it("keeps the fallback's dynamic import in dist/router.js", () => {
    expect(read("router.js")).toMatch(/import\(\s*["']\.\/history-navigation\.js["']\s*\)/);
  });

  it("does not import the fallback statically from dist/index.js", () => {
    const graph = staticGraph("index.js");
    expect(graph).toContain("router.js");
    expect(graph).not.toContain("history-navigation.js");
    // The same walk finds the fallback where it is imported statically.
    expect(staticGraph("history.js")).toContain("history-navigation.js");
  });
});

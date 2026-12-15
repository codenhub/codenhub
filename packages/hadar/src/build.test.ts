// @vitest-environment node
// The History API fallback and `router.load`'s server render must stay out of the core's static import graph, so
// browsers with the Navigation API never download the first and no browser downloads the second. Checks the built
// output, since only the bundler can drop a dynamic import; skipped until `dist/` is built.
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

  it("loads router.load's server render with a dynamic import from dist/router.js", () => {
    expect(read("router.js")).toMatch(/import\(\s*["']\.\/server-load\.js["']\s*\)/);
  });

  it("keeps the server render out of every module dist/index.js and dist/react.js import statically", () => {
    const graph = new Set([...staticGraph("index.js"), ...staticGraph("react.js")]);
    expect(graph).not.toContain("server-load.js");
    // A message only the server render throws, so a copy inlined elsewhere is found too.
    const marker = "Cannot load a server render while handling navigations.";
    expect([...graph].filter((file) => read(file).includes(marker))).toEqual([]);
    expect(read("server-load.js")).toContain(marker);
  });
});

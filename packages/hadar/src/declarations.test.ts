// @vitest-environment node
// The published declarations, compiled as an app compiles them: from `dist/`, through the package's `exports`, under
// each module resolution an app may set. Skipped until `dist/` is built.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const built = existsSync(`${dist}index.d.ts`) && existsSync(`${dist}react.d.ts`);

// Every option `hadar/react` adds to a route, each on a route of its own, so each one is reported on its own.
const reactOptions: Record<string, string> = {
  component: "Page",
  errorComponent: "Page",
  pendingComponent: "Page",
  pendingMs: "0",
  pendingMinMs: "0",
  outlets: "{ aside: Page }",
};

const app = `import { createRouter, route } from "hadar";
// Brings in the route options \`hadar/react\` adds.
export { RouterProvider } from "hadar/react";

const Page = () => null;

export const router = createRouter({
  routes: [
${Object.entries(reactOptions)
  .map(([option, value]) => `    route("/${option}", { ${option}: ${value} }),`)
  .join("\n")}
    route("/typo", { componnet: Page }),
  ],
});
`;

const resolutions: Record<string, ts.CompilerOptions> = {
  nodenext: { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext },
  node16: { module: ts.ModuleKind.Node16, moduleResolution: ts.ModuleResolutionKind.Node16 },
  bundler: { module: ts.ModuleKind.Preserve, moduleResolution: ts.ModuleResolutionKind.Bundler },
};

describe.skipIf(!built)("published declarations (skipped until dist/ is built)", () => {
  // Inside the package, so `hadar` resolves to this package through its `exports`, as an app's dependency does.
  let directory = "";

  beforeAll(() => {
    const cache = fileURLToPath(new URL("../node_modules/.cache", import.meta.url));
    mkdirSync(cache, { recursive: true });
    directory = mkdtempSync(join(cache, "declarations-"));
    writeFileSync(join(directory, "app.ts"), app);
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(Object.entries(resolutions))(
    "takes every React route option, and rejects a misspelled one, under %s resolution",
    { timeout: 60_000 },
    (_, resolution) => {
      const program = ts.createProgram([join(directory, "app.ts")], {
        ...resolution,
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
        lib: ["lib.es2024.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
      });
      const errors = ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").split("\n")[0]);
      expect(errors).toEqual([expect.stringContaining("'componnet' does not exist")]);
    },
  );
});

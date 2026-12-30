import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build, type Rolldown } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const distEntry = fileURLToPath(new URL("../../dist/index.js", import.meta.url));

// A name only the variant table of `@codenhub/style-system` holds, inlined into the build.
const VARIANT_TABLE_MARKER = "group-hover";

describe.skipIf(!existsSync(distEntry))("what a bundler keeps of the built package", () => {
  let workspace: string;

  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), "icons-tree-shaking-"));
  });

  afterAll(() => {
    rmSync(workspace, { force: true, recursive: true });
  });

  /** Bundles a module that re-exports `name`, as an app's production build would. */
  const bundle = async (name: string): Promise<string> => {
    const entry = join(workspace, `${name}.js`);
    writeFileSync(entry, `export { ${name} } from ${JSON.stringify(distEntry)};`);
    const outputs = (await build({
      build: { lib: { entry, formats: ["es"] }, write: false },
      configFile: false,
      logLevel: "silent",
      root: workspace,
    })) as Rolldown.RolldownOutput[];
    return outputs.flatMap(({ output }) => output.map((file) => (file.type === "chunk" ? file.code : ""))).join("\n");
  };

  it.each(["getIconCssProps", "getIconMaskUrl"])("%s carries no variant table", async (name) => {
    expect(await bundle(name)).not.toContain(VARIANT_TABLE_MARKER);
  });

  it("the generator of a class set carries it", async () => {
    expect(await bundle("generateIconSetCss")).toContain(VARIANT_TABLE_MARKER);
  });
});

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "tsdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Forward slashes, because the path is pasted into source code, where a Windows backslash is an escape.
const providerEntry = fileURLToPath(new URL("../../dist/provider.js", import.meta.url)).replaceAll("\\", "/");

describe("what a bundler keeps of the built provider entry", { timeout: 30_000 }, () => {
  let workspace: string;

  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), "oidc-tree-shaking-"));
  });

  afterAll(() => {
    rmSync(workspace, { force: true, recursive: true });
  });

  /** Bundles a module that re-exports `name`, unminified, so what it keeps can be read. */
  const bundle = async (name: string): Promise<string> => {
    const entry = join(workspace, `${name}.js`);
    const outDir = join(workspace, name);
    writeFileSync(entry, `export { ${name} } from "${providerEntry}";`);
    await build({
      clean: false,
      config: false,
      dts: false,
      entry: [entry],
      format: "esm",
      logLevel: "silent",
      outDir,
      platform: "neutral",
    });
    return readFileSync(join(outDir, `${name}.js`), "utf8");
  };

  // A bundler that cannot prove a call pure drops the constant's name and keeps the call, so the calls are what to look for.
  it.each(["generateClientSecret", "hashClientSecret"])("%s carries no option or record constant", async (name) => {
    expect(await bundle(name)).not.toMatch(/\bObject\.(?:freeze|fromEntries)\(/);
  });

  it("the provider leaves out the field lists only the store conformance cases read", async () => {
    expect(await bundle("createProvider")).not.toContain("Object.keys(INTERACTION_OPTIONAL)");
  });
});

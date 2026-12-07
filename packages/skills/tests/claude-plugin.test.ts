import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

import { describe, expect, it } from "vitest";

/**
 * The Claude plugin is described twice: by its own manifest, which Claude reads
 * after install, and by the repository marketplace's entry, which is all a user
 * sees before it. docs/internal/claude-plugin.md owns the rules.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
const manifest = readJson(path.join(root, "package.json"));
const plugin = readJson(path.join(root, ".claude-plugin", "plugin.json"));
const marketplace = readJson(path.join(root, "..", "..", ".claude-plugin", "marketplace.json"));
const entry = (marketplace.plugins as Record<string, unknown>[]).find((candidate) => candidate.name === plugin.name);

describe("Claude plugin", () => {
  it("declares the package version, so a release reaches installed copies", () => {
    expect(plugin.version).toBe(manifest.version);
  });

  it("is listed in the repository marketplace under its own name", () => {
    expect(entry).toBeDefined();
  });

  it("is pinned to a release tag of this package", () => {
    const source = entry?.source as Record<string, unknown>;
    expect(source).toMatchObject({
      path: "packages/skills",
      source: "git-subdir",
      url: "https://github.com/codenhub/codenhub.git",
    });
    expect(source.ref).toMatch(/^@codenhub\/skills@\d+\.\d+\.\d+$/);
  });

  it("shows the same name and description before install as after", () => {
    expect(entry).toMatchObject({ description: plugin.description, displayName: plugin.displayName });
  });
});

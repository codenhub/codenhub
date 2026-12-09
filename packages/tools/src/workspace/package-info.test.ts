import { describe, expect, it } from "vitest";

import type { GitRunner } from "../release/published-tags.ts";
import type { WorkspacePackage } from "./discover.ts";
import { readPackageInfo, type PackageInfoSources } from "./package-info.ts";

function createPackage(overrides: Partial<WorkspacePackage> = {}): WorkspacePackage {
  return {
    directory: "/repo/packages/error",
    directoryName: "error",
    isPrivate: false,
    location: "packages/error",
    manifest: { codenhub: { label: "Error", status: "active" }, name: "@codenhub/error", version: "0.4.0" },
    name: "@codenhub/error",
    scripts: { build: "tsdown", demo: "pnpm -C demo dev", dev: "pnpm -C dev dev" },
    unscopedName: "error",
    workspaceDependencies: [],
    ...overrides,
  };
}

function fakeGit(tags: readonly string[], log: string): GitRunner {
  return async (args) =>
    args[0] === "tag" ? { isSuccess: true, stdout: tags.join("\n") } : { isSuccess: true, stdout: log };
}

const SIZE = JSON.stringify({
  bundler: "rolldown@1.4.0",
  entrypoints: { ".": { gzip: 100, minified: 300, sha256: "a".repeat(64) } },
});

function sources(overrides: Partial<PackageInfoSources> = {}): PackageInfoSources {
  return {
    git: fakeGit(["@codenhub/error@0.4.0"], "abc1234\tfix(error): one\ndef5678\tfix(error): two\n"),
    readSizeFile: async () => SIZE,
    readTranslations: async () => ({ stale: [], translationCount: 2, unsourced: [] }),
    root: "/repo",
    ...overrides,
  };
}

describe("readPackageInfo", () => {
  it("reports the release position, translations, size, and environments", async () => {
    const info = await readPackageInfo(createPackage(), sources());
    expect(info).toEqual({
      environments: ["dev", "demo"],
      errors: [],
      isDocumented: false,
      isPrivate: false,
      location: "packages/error",
      package: "@codenhub/error",
      release: { commitsSince: 2, isVersionRaised: false, tag: "@codenhub/error@0.4.0" },
      size: { bundler: "rolldown@1.4.0", entrypoints: { ".": { gzip: 100, minified: 300 } } },
      status: "active",
      translations: { count: 2, stale: [], unsourced: [] },
      version: "0.4.0",
    });
  });

  it("says the version is raised when the manifest is ahead of the last release", async () => {
    const workspacePackage = createPackage({ manifest: { name: "@codenhub/error", version: "0.5.0" } });
    const info = await readPackageInfo(workspacePackage, sources());
    expect(info.release).toMatchObject({ isVersionRaised: true });
  });

  it("treats a package without a release tag as never released", async () => {
    const info = await readPackageInfo(createPackage(), sources({ git: fakeGit([], "abc1234\tfeat: first\n") }));
    expect(info.release).toEqual({ commitsSince: 1, isVersionRaised: true, tag: null });
  });

  it("reports no release position for a private package, and does not ask the registry", async () => {
    let asked = false;
    const info = await readPackageInfo(
      createPackage({ isPrivate: true }),
      sources({
        readRegistry: async () => {
          asked = true;
          return { version: "1.0.0" };
        },
      }),
    );
    expect(info).toMatchObject({ errors: [], registry: null, release: null });
    expect(asked).toBe(false);
  });

  it("leaves registry out unless asked", async () => {
    const info = await readPackageInfo(createPackage(), sources());
    expect(info).not.toHaveProperty("registry");
  });

  it("reports what npm serves when asked", async () => {
    const info = await readPackageInfo(createPackage(), sources({ readRegistry: async () => ({ version: "0.4.0" }) }));
    expect(info.registry).toEqual({ version: "0.4.0" });
  });

  it("keeps the other facts when one cannot be read, and says which", async () => {
    const info = await readPackageInfo(
      createPackage(),
      sources({
        readRegistry: async () => {
          throw new Error("offline");
        },
        readTranslations: async () => {
          throw new Error("no git");
        },
      }),
    );
    expect(info).toMatchObject({ registry: null, size: { bundler: "rolldown@1.4.0" }, translations: null });
    expect(info.errors).toEqual(["translations: no git", "registry: offline"]);
  });

  it("reports no size for a package without size.json", async () => {
    const info = await readPackageInfo(createPackage(), sources({ readSizeFile: async () => undefined }));
    expect(info).toMatchObject({ errors: [], size: null });
  });
});

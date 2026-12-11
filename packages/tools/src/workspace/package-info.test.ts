import { describe, expect, it, vi } from "vitest";

import { execute } from "../process/execute.ts";
import type * as ProcessExecution from "../process/execute.ts";
import type { GitRunner } from "../release/published-tags.ts";
import type { WorkspacePackage } from "./discover.ts";
import { readPackageInfo, readRegistry, type PackageInfoSources } from "./package-info.ts";

vi.mock("../process/execute.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof ProcessExecution>()),
  execute: vi.fn(),
}));

function createPackage(overrides: Partial<WorkspacePackage> = {}): WorkspacePackage {
  return {
    directory: "/repo/packages/error",
    directoryName: "error",
    isPrivate: false,
    location: "packages/error",
    manifest: {
      codenhub: { demoUrl: "https://example.com/demo", label: "Error", status: "active" },
      description: "Errors with a cause.",
      homepage: "https://codenhub.dev/packages/error/",
      name: "@codenhub/error",
      version: "0.4.0",
    },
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
    git: fakeGit(
      ["@codenhub/error@0.4.0"],
      "abc1234\t2026-12-01T10:00:00-03:00\tfix(error): one\ndef5678\t2026-11-30T09:00:00-03:00\tfix(error): two\n",
    ),
    hasFile: async (_directory, path) => path !== "llms-full.txt",
    readSizeFile: async () => SIZE,
    readTranslations: async () => ({ stale: [], translationCount: 2, unsourced: [] }),
    root: "/repo",
    ...overrides,
  };
}

describe("readPackageInfo", () => {
  it("reports the release position, translations, size, documentation, metadata, and environments", async () => {
    const info = await readPackageInfo(createPackage(), sources());
    expect(info).toEqual({
      description: "Errors with a cause.",
      documentation: { missing: ["llms-full.txt"] },
      environments: ["dev", "demo"],
      errors: [],
      homepage: "https://codenhub.dev/packages/error/",
      isDocumented: false,
      isPrivate: false,
      location: "packages/error",
      metadata: {
        demoUrl: "https://example.com/demo",
        description: "Errors with a cause.",
        documented: false,
        label: "Error",
        listed: true,
        slug: "error",
        status: "active",
      },
      package: "@codenhub/error",
      release: {
        commits: [
          { date: "2026-12-01T10:00:00-03:00", hash: "abc1234", subject: "fix(error): one" },
          { date: "2026-11-30T09:00:00-03:00", hash: "def5678", subject: "fix(error): two" },
        ],
        commitsSince: 2,
        isVersionRaised: false,
        tag: "@codenhub/error@0.4.0",
      },
      size: { bundler: "rolldown@1.4.0", entrypoints: { ".": { gzip: 100, minified: 300, sha256: "a".repeat(64) } } },
      status: "active",
      translations: { count: 2, stale: [], staleSources: {}, unsourced: [] },
      version: "0.4.0",
    });
  });

  it("reports every environment a package defines, preview included", async () => {
    const info = await readPackageInfo(
      createPackage({ scripts: { debug: "vite", demo: "vite", dev: "astro dev", preview: "astro preview" } }),
      sources(),
    );
    expect(info.environments).toEqual(["dev", "debug", "demo", "preview"]);
  });

  it("names the English each stale translation follows", async () => {
    const stale = [
      { current: "b".repeat(40), englishPath: "README.md", packagePath: "README.es.md", source: "c".repeat(40) },
    ];
    const info = await readPackageInfo(
      createPackage(),
      sources({ readTranslations: async () => ({ stale, translationCount: 1, unsourced: [] }) }),
    );
    expect(info.translations).toEqual({
      count: 1,
      stale: ["README.es.md"],
      staleSources: { "README.es.md": "README.md" },
      unsourced: [],
    });
  });

  it("asks for no documentation files of a private package without codenhub.docs", async () => {
    const info = await readPackageInfo(createPackage({ isPrivate: true }), sources());
    expect(info).toMatchObject({ documentation: null, metadata: { documented: false } });
  });

  it("says the version is raised when the manifest is ahead of the last release", async () => {
    const workspacePackage = createPackage({ manifest: { name: "@codenhub/error", version: "0.5.0" } });
    const info = await readPackageInfo(workspacePackage, sources());
    expect(info.release).toMatchObject({ isVersionRaised: true });
  });

  it("treats a package without a release tag as never released", async () => {
    const info = await readPackageInfo(
      createPackage(),
      sources({ git: fakeGit([], "abc1234\t2026-12-01T10:00:00-03:00\tfeat: first\n") }),
    );
    expect(info.release).toEqual({
      commits: [{ date: "2026-12-01T10:00:00-03:00", hash: "abc1234", subject: "feat: first" }],
      commitsSince: 1,
      isVersionRaised: true,
      tag: null,
    });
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

describe("readRegistry", () => {
  it("gives npm a time limit, and says so when npm does not answer within it", async () => {
    vi.mocked(execute).mockResolvedValue({ didTimeOut: true, durationMs: 30_000, isSuccess: false, stdout: "" });
    await expect(readRegistry(createPackage())).rejects.toThrow("npm did not answer within 30 seconds");
    expect(vi.mocked(execute).mock.calls[0]?.[1]).toMatchObject({ timeoutMs: 30_000 });
  });
});

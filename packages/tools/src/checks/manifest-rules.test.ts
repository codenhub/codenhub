import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createMemoryBrand, type MemoryBrand } from "../assets/brand-source.test-support.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { createManifestRules } from "./manifest-rules.ts";
import type { Finding } from "./rule.ts";

const COMPLIANT_MANIFEST = {
  codenhub: { label: "Example", status: "active", docs: {} },
  description: "An example package.",
  exports: { ".": "./dist/index.js" },
  files: ["dist"],
  homepage: "https://codenhub.dev/packages/example/",
  keywords: ["example"],
  license: "Apache-2.0",
  main: "./dist/index.js",
  module: "./dist/index.js",
  name: "@fixture/example",
  private: false,
  publishConfig: { access: "public" },
  repository: "https://example.com/repo",
  type: "module",
  types: "./dist/index.d.ts",
  version: "1.0.0",
};

const COMPLIANT_SCRIPTS = {
  build: "tsc",
  prepublishOnly: "pnpm build && pnpm typecheck",
  "status:npm": "npm view @fixture/example",
  "status:pack": "npm pack --dry-run --ignore-scripts",
  test: "vitest run",
  "test:coverage": "vitest run --coverage",
  "test:watch": "vitest",
  typecheck: "tsc --noEmit",
};

/**
 * Creates a package directory on disk.
 *
 * Two rules read files rather than the manifest — the license file and the
 * Playwright config — so a fixture needs a real directory to be read from.
 * @param files Package-relative file names to create.
 * @returns Absolute package directory.
 */
async function createPackageDirectory(files: readonly string[] = ["LICENSE"]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "codenhub-manifest-"));
  await Promise.all(files.map(async (file) => writeFile(join(directory, file), "")));
  return directory;
}

function createPackage(overrides: Partial<WorkspacePackage> = {}): WorkspacePackage {
  const manifest = { ...COMPLIANT_MANIFEST, scripts: COMPLIANT_SCRIPTS, ...overrides.manifest };
  return {
    directory: "/repo/packages/example",
    directoryName: "example",
    isPrivate: false,
    location: "packages/example",
    manifest,
    name: "@fixture/example",
    scripts: (manifest.scripts ?? {}) as Record<string, string>,
    unscopedName: "example",
    workspaceDependencies: [],
    ...overrides,
  };
}

async function runRules(
  workspacePackage: WorkspacePackage,
  brand: MemoryBrand = createMemoryBrand({ "favicon/favicon.ico": "" }),
): Promise<Finding[]> {
  const applicable = createManifestRules(brand.source).filter((rule) => rule.appliesTo(workspacePackage));
  const findings = await Promise.all(
    applicable.map(async (rule) => rule.run({ includePack: false, package: workspacePackage })),
  );
  return findings.flat();
}

describe("manifest rules", () => {
  it("shouldAcceptACompliantPublishedPackage", async () => {
    const directory = await createPackageDirectory();

    await expect(runRules(createPackage({ directory }))).resolves.toEqual([]);
  });

  it("shouldReportEveryMissingRequiredMetadataField", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { name: "@fixture/example", scripts: COMPLIANT_SCRIPTS },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual([
      "metadata/version",
      "metadata/main",
      "metadata/module",
      "metadata/types",
      "metadata/private",
      "metadata/type",
      "metadata/files",
      "metadata/exports",
      "metadata/publish-config",
      "metadata/docs",
      "metadata/description",
      "metadata/license",
      "metadata/repository",
      "metadata/homepage",
      "metadata/keywords",
    ]);
  });

  it.each([[[]], [[null, " "]]])("shouldTreatKeywordsWithNoUsableEntryAsMissing %j", async (keywords) => {
    const manifest = { ...COMPLIANT_MANIFEST, keywords, scripts: COMPLIANT_SCRIPTS };
    const findings = await runRules(createPackage({ directory: await createPackageDirectory(), manifest }));

    expect(findings).toEqual([
      {
        code: "metadata/keywords",
        location: "package.json",
        message: `Should declare "keywords".`,
        severity: "warning",
      },
    ]);
  });

  it("shouldWarnWhenAListedPackageHomepageIsNotItsPackagePage", async () => {
    const manifest = {
      ...COMPLIANT_MANIFEST,
      homepage: "https://github.com/codenhub/codenhub/tree/main/packages/example",
      scripts: COMPLIANT_SCRIPTS,
    };
    const findings = await runRules(createPackage({ directory: await createPackageDirectory(), manifest }));

    expect(findings).toEqual([
      {
        code: "metadata/homepage-mismatch",
        location: "package.json",
        message: `"homepage" should be "https://codenhub.dev/packages/example/", the package page of a listed package.`,
        severity: "warning",
      },
    ]);
  });

  it("shouldExpectTheDeclaredSlugInAListedPackageHomepage", async () => {
    const manifest = {
      ...COMPLIANT_MANIFEST,
      codenhub: { ...COMPLIANT_MANIFEST.codenhub, slug: "sample" },
      homepage: "https://codenhub.dev/packages/sample/",
      scripts: COMPLIANT_SCRIPTS,
    };

    await expect(runRules(createPackage({ directory: await createPackageDirectory(), manifest }))).resolves.toEqual([]);
  });

  it("shouldExpectTheGitHubDirectoryAsAnUnlistedPackageHomepage", async () => {
    const codenhub = { ...COMPLIANT_MANIFEST.codenhub, listed: false };
    const directory = await createPackageDirectory();
    const mismatched = {
      ...COMPLIANT_MANIFEST,
      codenhub,
      scripts: COMPLIANT_SCRIPTS,
    };
    const matching = {
      ...mismatched,
      homepage: "https://github.com/codenhub/codenhub/tree/main/packages/example",
    };

    expect(await runRules(createPackage({ directory, manifest: mismatched }))).toEqual([
      {
        code: "metadata/homepage-mismatch",
        location: "package.json",
        message: `"homepage" should be "https://github.com/codenhub/codenhub/tree/main/packages/example", the GitHub directory of an unlisted package.`,
        severity: "warning",
      },
    ]);
    await expect(runRules(createPackage({ directory, manifest: matching }))).resolves.toEqual([]);
  });

  it("shouldLeaveTheHomepageValueUncheckedWithoutReadableDocumentationMetadata", async () => {
    const manifest = {
      ...COMPLIANT_MANIFEST,
      codenhub: { label: "Example", status: "bogus", docs: {} },
      homepage: "https://example.com/",
      scripts: COMPLIANT_SCRIPTS,
    };
    const findings = await runRules(createPackage({ directory: await createPackageDirectory(), manifest }));

    expect(findings.map(({ code }) => code)).not.toContain("metadata/homepage-mismatch");
  });

  it("shouldRejectAnEmptyExportsObject", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, exports: {}, scripts: COMPLIANT_SCRIPTS },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["metadata/exports"]);
  });

  it("shouldTreatRecommendedFieldsAsWarnings", async () => {
    const manifest = { ...COMPLIANT_MANIFEST, scripts: COMPLIANT_SCRIPTS, license: undefined };
    const findings = await runRules(createPackage({ directory: await createPackageDirectory(), manifest }));

    expect(findings).toEqual([
      { code: "metadata/license", location: "package.json", message: `Should declare "license".`, severity: "warning" },
    ]);
  });

  it("shouldReportAMissingLicenseFileAsAWarning", async () => {
    const findings = await runRules(createPackage({ directory: await createPackageDirectory([]) }));

    expect(findings).toEqual([
      {
        code: "metadata/license-file",
        location: "LICENSE",
        message: `Should ship a LICENSE file alongside the "license" field.`,
        severity: "warning",
      },
    ]);
  });

  it("shouldRequirePrivateToBeDeclaredAsFalse", async () => {
    const manifest = { ...COMPLIANT_MANIFEST, private: undefined, scripts: COMPLIANT_SCRIPTS };
    const findings = await runRules(createPackage({ directory: await createPackageDirectory(), manifest }));

    expect(findings.map(({ code }) => code)).toEqual(["metadata/private"]);
  });

  it("shouldRequireACoverageScript", async () => {
    const scripts = { ...COMPLIANT_SCRIPTS, "test:coverage": undefined };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["scripts/test:coverage"]);
  });

  it("shouldAcceptAPackageTimeoutAndRejectAMalformedOne", async () => {
    const withTimeout = async (timeout: unknown) =>
      (
        await runRules(
          createPackage({
            directory: await createPackageDirectory(),
            manifest: { ...COMPLIANT_MANIFEST, codenhub: { ...COMPLIANT_MANIFEST.codenhub, tools: { timeout } } },
          }),
        )
      ).map(({ code }) => code);

    expect(await withTimeout(1800)).toEqual([]);
    expect(await withTimeout("1800")).toEqual(["scripts/timeout"]);
  });

  it.each([
    ["inputs", ["packages/styles/src"], "packages/styles/src"],
    ["outputs", ["tw"], ["../tw"]],
  ])("shouldAcceptDeclared%sAndRejectMalformedOnes", async (field, valid, malformed) => {
    const withTools = async (value: unknown) =>
      (
        await runRules(
          createPackage({
            directory: await createPackageDirectory(),
            manifest: {
              ...COMPLIANT_MANIFEST,
              codenhub: { ...COMPLIANT_MANIFEST.codenhub, tools: { [field]: value } },
            },
          }),
        )
      ).map(({ code }) => code);

    expect(await withTools(valid)).toEqual([]);
    expect(await withTools(malformed)).toEqual([`scripts/${field}`]);
  });

  it("shouldRejectAScriptThatChainsABuild", async () => {
    const scripts = { ...COMPLIANT_SCRIPTS, test: "pnpm build && vitest run" };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["scripts/build-chain"]);
  });

  it("shouldCheckTheBuildChainRuleForPrivatePackagesToo", async () => {
    const scripts = { typecheck: "pnpm run build && tsc --noEmit" };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      isPrivate: true,
      manifest: { name: "@fixture/private", scripts },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["scripts/build-chain"]);
  });

  it("shouldNotReadANamespacedBuildScriptAsAChainedBuild", async () => {
    const scripts = { ...COMPLIANT_SCRIPTS, test: "pnpm build:fixtures && vitest run" };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    await expect(runRules(workspacePackage)).resolves.toEqual([]);
  });

  it("shouldRequirePrepublishOnlyToStaySelfContained", async () => {
    const scripts = { ...COMPLIANT_SCRIPTS, prepublishOnly: "pnpm typecheck" };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["scripts/prepublish-only"]);
  });

  it("shouldRejectAUnitScriptThatRunsBrowserTests", async () => {
    const scripts = { ...COMPLIANT_SCRIPTS, test: "vitest run && playwright test" };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["scripts/browser-chain"]);
  });

  it("shouldRejectAUnitScriptThatDelegatesToTheBrowserScript", async () => {
    const scripts = { ...COMPLIANT_SCRIPTS, test: "vitest run && pnpm test:browser" };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["scripts/browser-chain"]);
  });

  it("shouldRequireABrowserScriptWhenAPlaywrightConfigExists", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(["LICENSE", "playwright.config.ts"]),
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual([
      "scripts/test-browser",
      "scripts/test-browser-watch",
    ]);
  });

  it("shouldAcceptAPackageThatSplitsItsBrowserSuiteOut", async () => {
    const scripts = {
      ...COMPLIANT_SCRIPTS,
      "test:browser": "playwright test",
      "test:browser:watch": "playwright test --ui",
    };
    const workspacePackage = createPackage({
      directory: await createPackageDirectory(["LICENSE", "playwright.config.ts"]),
      manifest: { ...COMPLIANT_MANIFEST, scripts },
    });

    await expect(runRules(workspacePackage)).resolves.toEqual([]);
  });

  it("shouldNotRequirePublishedMetadataFromPrivatePackages", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory([]),
      isPrivate: true,
      manifest: { name: "@fixture/private" },
    });

    await expect(runRules(workspacePackage)).resolves.toEqual([]);
  });

  it("shouldAcceptAssetEntriesTheBrandPublishes", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory([]),
      isPrivate: true,
      manifest: {
        codenhub: { assets: [{ from: "favicon/favicon.ico", to: "public/favicon.ico" }] },
        name: "@fixture/private",
      },
    });

    await expect(runRules(workspacePackage)).resolves.toEqual([]);
  });

  it("shouldReportAnAssetEntryTheBrandDoesNotPublish", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory([]),
      isPrivate: true,
      manifest: {
        codenhub: { assets: [{ from: "favicon/favicon.ico", to: "public/favicon.ico" }] },
        name: "@fixture/private",
      },
    });

    expect((await runRules(workspacePackage, createMemoryBrand({}))).map(({ code }) => code)).toEqual([
      "assets/missing-source",
    ]);
  });

  it("shouldWarnRatherThanFailWhenTheBrandIsUnreachable", async () => {
    const brand = createMemoryBrand({ "favicon/favicon.ico": "" });
    brand.isOffline = true;
    const workspacePackage = createPackage({
      directory: await createPackageDirectory([]),
      isPrivate: true,
      manifest: {
        codenhub: { assets: [{ from: "favicon/favicon.ico", to: "public/favicon.ico" }] },
        name: "@fixture/private",
      },
    });

    expect((await runRules(workspacePackage, brand)).map(({ code, severity }) => ({ code, severity }))).toEqual([
      { code: "assets/brand-unreachable", severity: "warning" },
    ]);
  });

  it("shouldReportAMalformedAssetsField", async () => {
    const workspacePackage = createPackage({
      directory: await createPackageDirectory([]),
      isPrivate: true,
      manifest: { codenhub: { assets: [{ from: "favicon/favicon.ico" }] }, name: "@fixture/private" },
    });

    expect((await runRules(workspacePackage)).map(({ code }) => code)).toEqual(["assets/invalid"]);
  });
});

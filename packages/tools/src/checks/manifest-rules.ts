import { stat } from "node:fs/promises";
import { join } from "node:path";

import { BrandUnreachableError, type BrandSource } from "../assets/brand-source.ts";
import { parseAssetEntries } from "../assets/manifest.ts";
import { readInputPaths } from "../cache/fingerprint.ts";
import { readOutputFolders } from "../cache/output-files.ts";
import { parsePackageMetadata } from "../documentation/package-metadata.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { expectedHomepage, type ExpectedHomepage } from "../workspace/package-homepage.ts";
import { hasDocumentationMetadata } from "../workspace/package-policy.ts";
import { readPackageTimeoutMs } from "../workspace/package-timeout.ts";
import type { CheckRule, Finding } from "./rule.ts";

const MANIFEST_LOCATION = "package.json";
const LICENSE_LOCATION = "LICENSE";
const REQUIRED_STRING_FIELDS = ["name", "version", "main", "module", "types"];
const REQUIRED_SCRIPTS = [
  "build",
  "typecheck",
  "test",
  "test:coverage",
  "test:watch",
  "prepublishOnly",
  "status:npm",
  "status:pack",
];
const UNCHAINED_SCRIPTS = ["test", "test:coverage", "test:watch", "typecheck", "status:pack"];
const UNIT_TEST_SCRIPTS = ["test", "test:coverage", "test:watch"];
const BROWSER_TEST_SCRIPTS = ["test:browser", "test:browser:watch"];
const PLAYWRIGHT_CONFIGS = [
  "playwright.config.ts",
  "playwright.config.mts",
  "playwright.config.js",
  "playwright.config.mjs",
];
const RECOMMENDED_FIELDS = ["description", "license", "repository", "homepage", "keywords"];
// A browser suite reached from a unit script is what makes `pnpm test` slow, so
// both ways of reaching it are read: the runner directly and the script that owns it.
const PLAYWRIGHT_INVOCATION = /\bplaywright\b/;
const BROWSER_SCRIPT_INVOCATION = /\b(?:pnpm|npm|yarn)\s+(?:run\s+)?test:browser(?![\w:-])/;
// The negative lookahead keeps `pnpm build:styles` from reading as a chained
// `pnpm build`; only the umbrella script is the one root tooling already runs.
const BUILD_INVOCATION = /\b(?:pnpm|npm|yarn)\s+(?:run\s+)?build(?![\w:-])/;
const PACK_INVOCATION = /\bnpm\s+pack\b[^&|]*--dry-run\b/;
const PACK_IGNORES_SCRIPTS = /\bnpm\s+pack\b[^&|]*--ignore-scripts\b/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function hasFile(workspacePackage: WorkspacePackage, name: string): Promise<boolean> {
  return isFile(join(workspacePackage.directory, name));
}

/**
 * Reads the homepage a package is expected to declare from its documentation metadata.
 * @param workspacePackage Package to inspect.
 * @returns The expected homepage, or `undefined` when the metadata is absent or malformed,
 * which the documentation rule reports.
 */
function readExpectedHomepage(workspacePackage: WorkspacePackage): ExpectedHomepage | undefined {
  try {
    const metadata = parsePackageMetadata(workspacePackage.manifest, `${workspacePackage.location}/package.json`);
    return metadata === null
      ? undefined
      : expectedHomepage({ listed: metadata.listed, location: workspacePackage.location, slug: metadata.slug });
  } catch {
    return undefined;
  }
}

async function checkMetadata(workspacePackage: WorkspacePackage): Promise<Finding[]> {
  const manifest = workspacePackage.manifest;
  const findings: Finding[] = [];
  const fail = (code: string, message: string): void => {
    findings.push({ code: `metadata/${code}`, location: MANIFEST_LOCATION, message, severity: "error" });
  };

  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof manifest[field] !== "string" || (manifest[field] as string).trim() === "") {
      fail(field, `Missing "${field}".`);
    }
  }
  // A missing `private` publishes just as readily as `private: false`, so the
  // spec asks for the declaration rather than merely the absence of `true`.
  if (manifest.private !== false) {
    fail("private", `"private" must be declared as false.`);
  }
  if (manifest.type !== "module") {
    fail("type", `"type" must be "module".`);
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    fail("files", `"files" must list the publishable output.`);
  }
  if (!isRecord(manifest.exports) || Object.keys(manifest.exports).length === 0) {
    fail("exports", `"exports" must declare the public entrypoints.`);
  }
  const publishConfig = manifest.publishConfig;
  if (!isRecord(publishConfig) || publishConfig.access !== "public") {
    fail("publish-config", `"publishConfig.access" must be "public".`);
  }
  if (!hasDocumentationMetadata(workspacePackage)) {
    fail("docs", `"codenhub.docs" must opt the package into public documentation.`);
  }
  for (const field of RECOMMENDED_FIELDS) {
    const value = manifest[field];
    // A list with no usable keyword helps npm search no more than a missing one.
    const isUnusableList =
      Array.isArray(value) && !value.some((entry) => typeof entry === "string" && entry.trim() !== "");
    if (value === undefined || isUnusableList) {
      findings.push({
        code: `metadata/${field}`,
        location: MANIFEST_LOCATION,
        message: `Should declare "${field}".`,
        severity: "warning",
      });
    }
  }
  const homepage = readExpectedHomepage(workspacePackage);
  if (homepage !== undefined && manifest.homepage !== undefined && manifest.homepage !== homepage.url) {
    findings.push({
      code: "metadata/homepage-mismatch",
      location: MANIFEST_LOCATION,
      message: `"homepage" should be "${homepage.url}", the ${homepage.describes}.`,
      severity: "warning",
    });
  }
  // A `license` field names the terms; the file is what a consumer receives, and
  // npm packs it whether or not `files` lists it.
  if (!(await hasFile(workspacePackage, LICENSE_LOCATION))) {
    findings.push({
      code: "metadata/license-file",
      location: LICENSE_LOCATION,
      message: `Should ship a LICENSE file alongside the "license" field.`,
      severity: "warning",
    });
  }
  return findings;
}

function checkScripts(workspacePackage: WorkspacePackage): Finding[] {
  const scripts = workspacePackage.scripts;
  const findings: Finding[] = [];
  const fail = (code: string, message: string): void => {
    findings.push({ code: `scripts/${code}`, location: MANIFEST_LOCATION, message, severity: "error" });
  };

  if (!workspacePackage.isPrivate) {
    for (const name of REQUIRED_SCRIPTS) {
      if (scripts[name] === undefined) {
        fail(name, `Missing "${name}" script.`);
      }
    }
    const prepublish = scripts.prepublishOnly;
    if (prepublish !== undefined && !(BUILD_INVOCATION.test(prepublish) && /\btypecheck\b/.test(prepublish))) {
      fail(
        "prepublish-only",
        `"prepublishOnly" must run at least a build and a typecheck; npm runs it outside \`hub\`.`,
      );
    }
    const pack = scripts["status:pack"];
    if (pack !== undefined && !PACK_INVOCATION.test(pack)) {
      fail("status-pack", `"status:pack" must run \`npm pack --dry-run\`.`);
    } else if (pack !== undefined && !PACK_IGNORES_SCRIPTS.test(pack)) {
      fail(
        "status-pack-ignore-scripts",
        `"status:pack" must pass \`--ignore-scripts\`; without it the dry run triggers packaging scripts and builds twice.`,
      );
    }
  }

  for (const name of UNCHAINED_SCRIPTS) {
    const script = scripts[name];
    if (script !== undefined && BUILD_INVOCATION.test(script)) {
      fail("build-chain", `"${name}" must not chain a build; \`hub\` builds first and chaining it again builds twice.`);
    }
  }
  for (const [rule, read] of [
    ["timeout", readPackageTimeoutMs],
    ["inputs", readInputPaths],
    ["outputs", readOutputFolders],
  ] as const) {
    try {
      read(workspacePackage);
    } catch (cause) {
      fail(rule, (cause as Error).message);
    }
  }
  return findings;
}

async function hasPlaywrightConfig(workspacePackage: WorkspacePackage): Promise<boolean> {
  const found = await Promise.all(PLAYWRIGHT_CONFIGS.map(async (config) => hasFile(workspacePackage, config)));
  return found.includes(true);
}

/**
 * Checks that a browser suite is reachable on its own and only on its own.
 *
 * The split exists so `pnpm test` stays a fast unit loop that needs no browser,
 * which only holds while the browser suite has its own script and no unit script
 * reaches it.
 * @param workspacePackage Package to inspect.
 * @returns Findings for a missing or wrongly reached browser suite.
 */
async function checkBrowserScripts(workspacePackage: WorkspacePackage): Promise<Finding[]> {
  const scripts = workspacePackage.scripts;
  const findings: Finding[] = [];

  for (const name of UNIT_TEST_SCRIPTS) {
    const script = scripts[name];
    if (script !== undefined && (PLAYWRIGHT_INVOCATION.test(script) || BROWSER_SCRIPT_INVOCATION.test(script))) {
      findings.push({
        code: "scripts/browser-chain",
        location: MANIFEST_LOCATION,
        message: `"${name}" must not run browser tests; they belong in "test:browser" so a unit run needs no browser.`,
        severity: "error",
      });
    }
  }

  if (!(await hasPlaywrightConfig(workspacePackage))) {
    return findings;
  }
  for (const name of BROWSER_TEST_SCRIPTS) {
    if (scripts[name] === undefined) {
      findings.push({
        code: name === "test:browser" ? "scripts/test-browser" : "scripts/test-browser-watch",
        location: MANIFEST_LOCATION,
        message: `Declares a Playwright config, so it ${name === "test:browser" ? "must" : "should"} define "${name}".`,
        severity: name === "test:browser" ? "error" : "warning",
      });
    }
  }
  return findings;
}

function declaresAssetsField(workspacePackage: WorkspacePackage): boolean {
  const codenhub = workspacePackage.manifest.codenhub;
  return isRecord(codenhub) && codenhub.assets !== undefined;
}

/**
 * Checks that a package's `codenhub.assets` entries name files the brand publishes.
 *
 * A `from` the brand does not publish would otherwise fail at build time, deep
 * inside `hub assets`, on whichever machine happens to run it next. When the brand
 * cannot be reached the entries are reported unchecked, as a warning, the same
 * way `hub assets` keeps working from files it placed before.
 * @param workspacePackage Package to inspect.
 * @param brand Where the brand is read from.
 * @returns Findings for malformed entries, an unpublished source, or a brand that could not be read.
 */
async function checkAssets(workspacePackage: WorkspacePackage, brand: BrandSource): Promise<Finding[]> {
  const manifestPath = join(workspacePackage.directory, MANIFEST_LOCATION);
  let entries: ReturnType<typeof parseAssetEntries>;
  try {
    entries = parseAssetEntries(workspacePackage.manifest, manifestPath);
  } catch (cause) {
    return [
      { code: "assets/invalid", location: MANIFEST_LOCATION, message: (cause as Error).message, severity: "error" },
    ];
  }

  let lookups: { entry: (typeof entries)[number]; isPublished: boolean }[];
  try {
    lookups = await Promise.all(
      entries.map(async (entry) => ({ entry, isPublished: (await brand.lookup(entry.from)) !== undefined })),
    );
  } catch (cause) {
    const isUnreachable = cause instanceof BrandUnreachableError;
    return [
      {
        code: isUnreachable ? "assets/brand-unreachable" : "assets/brand-invalid",
        location: MANIFEST_LOCATION,
        message: isUnreachable
          ? `codenhub.assets could not be checked: ${(cause as Error).message}`
          : (cause as Error).message,
        severity: isUnreachable ? "warning" : "error",
      },
    ];
  }
  return lookups
    .filter(({ isPublished }) => !isPublished)
    .map(({ entry }) => ({
      code: "assets/missing-source",
      location: MANIFEST_LOCATION,
      message: `codenhub.assets references "${entry.from}", which coden.agency/brand does not publish.`,
      severity: "error" as const,
    }));
}

/**
 * Creates the rules that check package manifests against the lifecycle spec.
 * @param brand Where `codenhub.assets` sources are looked up.
 * @returns Manifest rules ready for registration.
 */
export function createManifestRules(brand: BrandSource): CheckRule[] {
  return [
    {
      appliesTo: (workspacePackage) => !workspacePackage.isPrivate,
      name: "metadata",
      run: async ({ package: workspacePackage }) => checkMetadata(workspacePackage),
      summary: "Published packages declare the required manifest metadata.",
    },
    {
      appliesTo: () => true,
      name: "scripts",
      run: async ({ package: workspacePackage }) => [
        ...checkScripts(workspacePackage),
        ...(await checkBrowserScripts(workspacePackage)),
      ],
      summary: "Package scripts exist, stay unchained, and keep browser tests out of the unit loop.",
    },
    {
      appliesTo: declaresAssetsField,
      name: "assets",
      run: async ({ package: workspacePackage }) => checkAssets(workspacePackage, brand),
      summary: "codenhub.assets entries name files coden.agency/brand publishes.",
    },
  ];
}

import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

import { REQUIRED_SURFACES } from "../documentation/document-graph.ts";
import { parsePackageMetadata, type PackageMetadata, type PackageStatus } from "../documentation/package-metadata.ts";
import { readTranslationDrift, type TranslationDriftReport } from "../documentation/translations.ts";
import { execute } from "../process/execute.ts";
import { parseReleaseTag } from "../release/publish.ts";
import { runGit, type GitRunner } from "../release/published-tags.ts";
import { compareVersions, REGISTRY_TIMEOUT_MS } from "../release/readiness.ts";
import { parseSizeReport, SIZE_FILE, type SizeReport } from "../release/size-report.ts";
import { readUnreleasedChanges, type UnreleasedChanges, type UnreleasedCommit } from "../release/unreleased.ts";
import type { WorkspacePackage } from "./discover.ts";
import { isDocumentedPackage } from "./package-policy.ts";

/**
 * Scripts that start one of a package's development environments, as `docs/specs/packages-development.md` names them,
 * and `preview`, which serves a site's production build, as `apps/dev/docs/internal/spec.md` asks the development app to start.
 */
const ENVIRONMENT_SCRIPTS = ["dev", "debug", "demo", "preview"] as const;

/** Where a package stands between its source and its last release. */
export interface ReleasePosition {
  /** Newest release tag, or `null` when the package was never released. */
  tag: string | null;
  /** Commits that touched the package's directory since `tag`, merges left out. */
  commitsSince: number;
  /** Those commits, newest first: what the next release would carry. */
  commits: UnreleasedCommit[];
  /** Whether the manifest version is newer than the version `tag` released; `true` when never released. */
  isVersionRaised: boolean;
}

/** A package's translated documents and whether they still match their English. */
export interface TranslationState {
  /** Translated READMEs and documents, in any locale. */
  count: number;
  /** Package-relative paths of translations whose English changed since they were made. */
  stale: string[];
  /** Package-relative paths of translations whose drift cannot be judged. */
  unsourced: string[];
  /** The English each stale translation follows, as package-relative paths keyed by the translation's path. */
  staleSources: Record<string, string>;
}

/** Whether a package carries the documentation files `hub check` requires of it. */
export interface DocumentationState {
  /** Package-relative paths of required files the package lacks, as `hub check` names them. */
  missing: string[];
}

/**
 * The release size `size.json` records, per `exports` subpath: minified and gzipped bytes, the bundle's
 * hash, and, for a release measured after they were added, each export's cost and the bytes per source file.
 */
export type RecordedSize = SizeReport;

/** What `npm` serves for a package. */
export interface RegistryState {
  /** Version the `latest` tag installs, or `null` when the name is unpublished. */
  version: string | null;
}

/** Everything `hub info` reports about one package. */
export interface PackageInfo {
  package: string;
  location: string;
  /** Manifest version, or `null` when the manifest declares none. */
  version: string | null;
  isPrivate: boolean;
  /** `codenhub.status`, or `null` when the package declares no metadata. */
  status: PackageStatus | null;
  /** Whether the package is on the documentation site. */
  isDocumented: boolean;
  /** The manifest's `description`, or `null` when it has none. */
  description: string | null;
  /** The manifest's `homepage`, or `null` when it has none. */
  homepage: string | null;
  /**
   * `codenhub` metadata with its defaults applied: label, slug, whether catalogs list it, logo, demo address,
   * documented versions, order. `null` when the package declares none, or it could not be read.
   */
  metadata: PackageMetadata | null;
  /** `null` for a package `hub check` does not hold to documentation rules: a private one without `codenhub.docs`. */
  documentation: DocumentationState | null;
  /** Development environments the package can start, among `dev`, `debug`, `demo`, and `preview`. */
  environments: string[];
  /** `null` for a private package, or when it could not be read; the reason is then in `errors`. */
  release: ReleasePosition | null;
  /** `null` when it could not be read; the reason is in `errors`. */
  translations: TranslationState | null;
  /** `null` when the package carries no `size.json`, or it could not be read. */
  size: RecordedSize | null;
  /** Present only when the registry was asked; `null` for a private package, or when it could not answer. */
  registry?: RegistryState | null;
  /** One line for each fact that could not be read. */
  errors: string[];
}

/** Reads `npm view <name> version --json`. Injected by tests. */
export type RegistryReader = (workspacePackage: WorkspacePackage) => Promise<RegistryState>;

/** What {@link readPackageInfo} reads from outside the manifest, replaceable in tests. */
export interface PackageInfoSources {
  /** Repository root, where release tags and history are read. */
  root: string;
  git?: GitRunner;
  readTranslations?: (directory: string) => Promise<TranslationDriftReport>;
  readSizeFile?: (directory: string) => Promise<string | undefined>;
  /** Whether a package-relative file exists. */
  hasFile?: (directory: string, path: string) => Promise<boolean>;
  /** The repository's tags, listed once for a run over several packages instead of once for each. */
  tags?: readonly string[];
  /** Asked only when given: the registry is slow, rate-limited, and may be offline. */
  readRegistry?: RegistryReader;
}

/**
 * Asks npm which version a package's `latest` tag serves.
 * @param workspacePackage Package to look up.
 * @returns The version, or `null` when npm answers that the name is unpublished.
 * @throws When npm fails for any other reason, such as being offline, or does not answer within
 * {@link REGISTRY_TIMEOUT_MS}.
 */
export const readRegistry: RegistryReader = async (workspacePackage) => {
  const outcome = await execute(
    { args: ["view", workspacePackage.name, "version", "--json"], command: "npm", cwd: workspacePackage.directory },
    { stdio: "pipe", timeoutMs: REGISTRY_TIMEOUT_MS },
  );
  const stdout = outcome.stdout ?? "";
  if (outcome.didTimeOut) {
    throw new Error(`npm did not answer within ${REGISTRY_TIMEOUT_MS / 1000} seconds`);
  }
  if (!outcome.isSuccess) {
    let code: unknown;
    try {
      code = (JSON.parse(stdout) as { error?: { code?: unknown } } | null)?.error?.code;
    } catch {
      code = undefined;
    }
    // Only npm's own "not found" answer means the name is unpublished.
    if (code === "E404") {
      return { version: null };
    }
    throw new Error("npm could not report the published version");
  }
  const version = JSON.parse(stdout || '""') as unknown;
  return { version: typeof version === "string" && version !== "" ? version : null };
};

async function readSizeFile(directory: string): Promise<string | undefined> {
  try {
    return await readFile(join(directory, SIZE_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function hasFile(directory: string, path: string): Promise<boolean> {
  try {
    await access(join(directory, path));
    return true;
  } catch {
    return false;
  }
}

function toReleasePosition(changes: UnreleasedChanges, version: string | null): ReleasePosition {
  const released = changes.tag === undefined ? undefined : parseReleaseTag(changes.tag)?.version;
  return {
    commits: changes.commits,
    commitsSince: changes.commits.length,
    isVersionRaised: released === undefined || (version !== null && compareVersions(version, released) > 0),
    tag: changes.tag ?? null,
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Gathers what a package is, from the same sources `hub check` and `hub release` judge it by.
 *
 * Each fact is read on its own, so one that cannot be read leaves the rest
 * reported, with the reason in `errors`.
 * @param workspacePackage Package to describe.
 * @param sources Where release history, translations, size, and the registry are read.
 * @returns The package's facts.
 */
export async function readPackageInfo(
  workspacePackage: WorkspacePackage,
  sources: PackageInfoSources,
): Promise<PackageInfo> {
  const errors: string[] = [];
  const version = typeof workspacePackage.manifest.version === "string" ? workspacePackage.manifest.version : null;
  let metadata;
  try {
    metadata = parsePackageMetadata(workspacePackage.manifest, `${workspacePackage.location}/package.json`);
  } catch (error) {
    errors.push(`metadata: ${describe(error)}`);
  }

  const exists = sources.hasFile ?? hasFile;
  const [release, translations, size, registry, missing] = await Promise.all([
    // A private package is never released, so it has no position to report.
    workspacePackage.isPrivate
      ? null
      : readUnreleasedChanges(
          workspacePackage.name,
          workspacePackage.location,
          sources.root,
          sources.git ?? runGit,
          sources.tags,
        ).then(
          (changes) => toReleasePosition(changes, version),
          (error: unknown) => {
            errors.push(`release: ${describe(error)}`);
            return null;
          },
        ),
    (sources.readTranslations ?? readTranslationDrift)(workspacePackage.directory).then(
      ({ stale, translationCount, unsourced }): TranslationState => ({
        count: translationCount,
        stale: stale.map(({ packagePath }) => packagePath),
        staleSources: Object.fromEntries(stale.map(({ englishPath, packagePath }) => [packagePath, englishPath])),
        unsourced,
      }),
      (error: unknown) => {
        errors.push(`translations: ${describe(error)}`);
        return null;
      },
    ),
    (sources.readSizeFile ?? readSizeFile)(workspacePackage.directory).then(
      (contents): RecordedSize | null => {
        if (contents === undefined) {
          return null;
        }
        return parseSizeReport(contents, `${workspacePackage.location}/${SIZE_FILE}`);
      },
      (error: unknown) => {
        errors.push(`size: ${describe(error)}`);
        return null;
      },
    ),
    workspacePackage.isPrivate
      ? null
      : sources.readRegistry?.(workspacePackage).catch((error: unknown) => {
          errors.push(`registry: ${describe(error)}`);
          return null;
        }),
    isDocumentedPackage(workspacePackage)
      ? Promise.all(
          REQUIRED_SURFACES.map(async (path) => ((await exists(workspacePackage.directory, path)) ? null : path)),
        )
      : null,
  ]);
  const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

  const info: PackageInfo = {
    description: text(workspacePackage.manifest.description),
    documentation: missing === null ? null : { missing: missing.filter((path) => path !== null) },
    environments: ENVIRONMENT_SCRIPTS.filter((script) => workspacePackage.scripts[script] !== undefined),
    errors,
    homepage: text(workspacePackage.manifest.homepage),
    isDocumented: metadata?.documented ?? false,
    isPrivate: workspacePackage.isPrivate,
    location: workspacePackage.location,
    metadata: metadata ?? null,
    package: workspacePackage.name,
    release,
    size,
    status: metadata?.status ?? null,
    translations,
    version,
  };
  if (sources.readRegistry !== undefined) {
    info.registry = registry ?? null;
  }
  return info;
}

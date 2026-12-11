import type { TranslationDriftReport } from "../documentation/translations.ts";
import { execute } from "../process/execute.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { SIZE_FILE, type SizeReport } from "./size-report.ts";

/** How many uncommitted paths the `worktree` block names before it only counts the rest. */
const MAX_LISTED_CHANGES = 5;

/** Whether one publish precondition is met. */
export type ReadinessStatus = "ready" | "blocked" | "unknown";

/** One publish precondition and what was found. */
export interface ReadinessCheck {
  /** Stable identifier, such as `version`. */
  name: string;
  /** Whether the package may be published as far as this check can tell. */
  status: ReadinessStatus;
  /** What was found, in one line. */
  detail: string;
}

/** Runs a command, killed after `timeoutMs` when given, and returns its outcome. Injected by tests. */
export type ReleaseRunner = (
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs?: number,
) => Promise<{ isSuccess: boolean; stdout: string; didTimeOut?: boolean }>;

const runCommand: ReleaseRunner = async (command, args, cwd, timeoutMs) => {
  const outcome = await execute({ args, command, cwd }, { stdio: "pipe", timeoutMs });
  return { didTimeOut: outcome.didTimeOut, isSuccess: outcome.isSuccess, stdout: outcome.stdout ?? "" };
};

/**
 * How long one question to the npm registry may take. It is a single small request, so a
 * stalled network fails it rather than holding a run for npm's own retries, which last minutes.
 */
export const REGISTRY_TIMEOUT_MS = 30_000;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function comparePreRelease(left: readonly string[], right: readonly string[]): number {
  // A version with a pre-release tag sorts below the same version without one.
  if (left.length === 0 || right.length === 0) {
    return left.length === right.length ? 0 : left.length === 0 ? 1 : -1;
  }
  for (const [index, leftPart] of left.entries()) {
    const rightPart = right[index];
    if (rightPart === undefined) {
      return 1;
    }
    if (leftPart !== rightPart) {
      const asNumbers = [Number(leftPart), Number(rightPart)];
      const numeric = asNumbers.every((value) => Number.isInteger(value));
      return numeric ? ((asNumbers[0] as number) < (asNumbers[1] as number) ? -1 : 1) : leftPart < rightPart ? -1 : 1;
    }
  }
  return left.length === right.length ? 0 : -1;
}

/**
 * Orders two semantic versions.
 *
 * Only the ordering a release gate needs is implemented: numeric release parts,
 * then dot-separated pre-release identifiers, with build metadata ignored.
 * @param left Version to compare.
 * @param right Version to compare against.
 * @returns Negative when `left` is older, positive when newer, zero when equal.
 */
export function compareVersions(left: string, right: string): number {
  const parse = (version: string): { release: number[]; pre: string[] } => {
    const [core = ""] = version.split("+");
    const [release = "", ...pre] = core.split("-");
    return { pre: pre.join("-") === "" ? [] : pre.join("-").split("."), release: release.split(".").map(Number) };
  };
  const [first, second] = [parse(left), parse(right)];
  for (let index = 0; index < Math.max(first.release.length, second.release.length); index += 1) {
    const [leftPart, rightPart] = [first.release[index] ?? 0, second.release[index] ?? 0];
    if (leftPart !== rightPart) {
      return leftPart < rightPart ? -1 : 1;
    }
  }
  return comparePreRelease(first.pre, second.pre);
}

/**
 * Lists the published targets a package's entry points point at.
 *
 * A target is normally a package-relative POSIX path. It may also be an
 * `exports` subpath pattern carrying a single `*`, which {@link checkTarball}
 * matches against the tarball rather than looking up literally.
 * @param manifest Parsed package manifest.
 * @returns Targets as written in the manifest, without duplicates.
 */
export function listEntryTargets(manifest: Readonly<Record<string, unknown>>): string[] {
  const found: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === "string" && value.startsWith("./")) {
      found.push(value.slice(2));
    } else if (Array.isArray(value)) {
      for (const item of value) {
        collect(item);
      }
    } else if (typeof value === "object" && value !== null) {
      for (const item of Object.values(value)) {
        collect(item);
      }
    }
  };
  collect(manifest.exports);
  collect(manifest.main);
  collect(manifest.module);
  collect(manifest.types);
  return [...new Set(found)];
}

/**
 * Whether `npm view --json` output is npm's own "not found" error.
 * @param stdout Standard output of the failed `npm view` run.
 * @returns True only when the output parses as JSON with the `E404` error code.
 */
function isNotFoundOutput(stdout: string): boolean {
  try {
    const parsed = JSON.parse(stdout) as { error?: { code?: unknown } } | null;
    return parsed?.error?.code === "E404";
  } catch {
    return false;
  }
}

async function checkVersion(workspacePackage: WorkspacePackage, run: ReleaseRunner): Promise<ReadinessCheck> {
  const local = workspacePackage.manifest.version;
  if (typeof local !== "string") {
    return { detail: `no "version" in the manifest`, name: "version", status: "blocked" };
  }
  const result = await run(
    "npm",
    ["view", workspacePackage.name, "version", "--json"],
    workspacePackage.directory,
    REGISTRY_TIMEOUT_MS,
  );
  if (result.didTimeOut === true) {
    return {
      detail: `npm did not answer within ${REGISTRY_TIMEOUT_MS / 1000} seconds`,
      name: "version",
      status: "unknown",
    };
  }
  if (!result.isSuccess) {
    // Only npm's own "not found" answer means the name is unpublished, and then
    // the first release has nothing to be newer than. Any other failure, such as
    // offline or a registry error, is no evidence that nothing is published.
    return isNotFoundOutput(result.stdout)
      ? { detail: `${local} would be the first published version`, name: "version", status: "ready" }
      : { detail: "npm could not report the published version", name: "version", status: "unknown" };
  }
  const published = (JSON.parse(result.stdout || '""') as string) || "";
  if (published === "") {
    return { detail: `${local} would be the first published version`, name: "version", status: "ready" };
  }
  if (compareVersions(local, published) > 0) {
    return { detail: `${local} is newer than the published ${published}`, name: "version", status: "ready" };
  }
  return {
    detail: `${local} is not newer than the published ${published}`,
    name: "version",
    status: "blocked",
  };
}

async function checkWorkingTree(workspacePackage: WorkspacePackage, run: ReleaseRunner): Promise<ReadinessCheck> {
  // The pathspec is resolved against the command's working directory, which is
  // the package directory itself, so it must be `.` — passing the repo-relative
  // location here would look for it nested under the package and silently match
  // nothing, reporting every tree as clean.
  const result = await run("git", ["status", "--porcelain", "--", "."], workspacePackage.directory);
  if (!result.isSuccess) {
    return { detail: "git could not report the working tree", name: "worktree", status: "unknown" };
  }
  const changed = result.stdout.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (changed.length === 0) {
    return { detail: "no uncommitted changes", name: "worktree", status: "ready" };
  }
  // Naming the paths lets a reader find a change that is gone by the time they
  // look, such as a file another process wrote and then removed. A porcelain
  // line is two status letters and a space before the repository-relative path.
  const shown = changed.slice(0, MAX_LISTED_CHANGES).map((line) => line.slice(3));
  const more = changed.length > shown.length ? `, and ${changed.length - shown.length} more` : "";
  return {
    detail: `${changed.length} uncommitted change(s) (${shown.join(", ")}${more}); the tarball would not match any commit`,
    name: "worktree",
    status: "blocked",
  };
}

/** Lists the files npm would publish for a package. Injected by tests. */
export type PackReader = (packageRoot: string, timeoutMs?: number) => Promise<Set<string>>;

const readPack: PackReader = async (packageRoot, timeoutMs) => {
  // npm pack is the slowest part of a preflight, and every other check can run
  // without the Markdown-aware module this shares with the documentation checks.
  const { readNpmPackInventory } = await import("../documentation/pack-inventory.ts");
  return readNpmPackInventory({ packageRoot, timeoutMs });
};

/**
 * Whether the tarball carries a file for one entry target.
 *
 * A plain target has to be present by name. A wildcard target — an `exports`
 * subpath pattern such as `dist/data/*.js` — is met when at least one packed
 * file matches the pattern, because that is all a consumer resolving the
 * subpath can rely on.
 * @param target Entry target from {@link listEntryTargets}.
 * @param packed Package-relative POSIX paths in the tarball.
 * @returns True when the target resolves to a packed file.
 */
function isEntryTargetPacked(target: string, packed: ReadonlySet<string>): boolean {
  if (!target.includes("*")) {
    return packed.has(target);
  }
  const pattern = new RegExp(`^${target.split("*").map(escapeRegExp).join(".+")}$`);
  return [...packed].some((file) => pattern.test(file));
}

async function checkTarball(
  workspacePackage: WorkspacePackage,
  read: PackReader,
  timeoutMs?: number,
): Promise<ReadinessCheck> {
  let packed: Set<string>;
  try {
    packed = await read(workspacePackage.directory, timeoutMs);
  } catch (cause) {
    return { detail: (cause as Error).message, name: "tarball", status: "unknown" };
  }
  if (packed.has(SIZE_FILE)) {
    // It describes the published code rather than being part of it
    // (`docs/specs/packages-lifecycle.md`, "Bundle size").
    return { detail: `${SIZE_FILE} would be packed; leave it out of "files"`, name: "tarball", status: "blocked" };
  }
  const missing = listEntryTargets(workspacePackage.manifest).filter((target) => !isEntryTargetPacked(target, packed));
  return missing.length === 0
    ? { detail: `${packed.size} file(s), every entry point included`, name: "tarball", status: "ready" }
    : { detail: `missing from the tarball: ${missing.join(", ")}`, name: "tarball", status: "blocked" };
}

/** Reports a package's stale and unverifiable translations. Injected by tests. */
export type TranslationReader = (workspacePackage: WorkspacePackage) => Promise<TranslationDriftReport>;

const readTranslations: TranslationReader = async (workspacePackage) => {
  // Loaded on demand for the same reason as the pack inventory: it pulls in the Markdown parser.
  const { readTranslationDrift } = await import("../documentation/translations.ts");
  return readTranslationDrift(workspacePackage.directory);
};

/**
 * Blocks a release that would publish a stale translation.
 *
 * `hub check` only warns about one, so that a change to an English page can
 * merge before its translation follows; a release is where a translation
 * reaches readers, so it is where staleness stops
 * (`docs/specs/packages-translations.md`, "Drift"). A translation whose
 * `source` cannot be read blocks too, because it cannot be shown current.
 * @param workspacePackage Package to inspect.
 * @param read Translation reader.
 * @returns The `translation` precondition.
 */
async function checkTranslations(workspacePackage: WorkspacePackage, read: TranslationReader): Promise<ReadinessCheck> {
  let report: TranslationDriftReport;
  try {
    report = await read(workspacePackage);
  } catch (cause) {
    return { detail: (cause as Error).message, name: "translation", status: "unknown" };
  }
  if (report.translationCount === 0) {
    return { detail: "no translations", name: "translation", status: "ready" };
  }
  const problems = [
    ...report.stale.map(({ englishPath, packagePath }) => `${packagePath} is stale (${englishPath} changed)`),
    ...report.unsourced.map((packagePath) => `${packagePath} has no valid source`),
  ];
  return problems.length === 0
    ? { detail: `${report.translationCount} translation(s), all current`, name: "translation", status: "ready" }
    : { detail: problems.join("; "), name: "translation", status: "blocked" };
}

/** The `size` precondition, with what the package measured when its build succeeded. */
export interface SizeCheck extends ReadinessCheck {
  /** What the build measured now. Absent when the package did not build or could not be measured. */
  measured?: SizeReport;
}

/** The `size` precondition: re-measures a package and compares it with its `size.json`. */
export type SizeChecker = (workspacePackage: WorkspacePackage, timeoutMs?: number) => Promise<SizeCheck>;

/**
 * The `size` precondition, loaded on first use so that every other `hub`
 * command starts without rolldown. It builds the package, emptying its `dist/`
 * while it runs, so callers run it apart from anything that reads the build.
 * @param workspacePackage Package to measure.
 * @param timeoutMs Milliseconds before the build is killed.
 * @returns The precondition's outcome.
 */
export const checkSize: SizeChecker = async (workspacePackage, timeoutMs) =>
  (await import("./bundle-size.ts")).checkBundleSize(workspacePackage, { timeoutMs });

/** Everything a preflight learned about one package. */
export interface PackageReadiness {
  /** Package that was inspected. */
  workspacePackage: WorkspacePackage;
  /** Every precondition, in reporting order. */
  checks: ReadinessCheck[];
}

/** How a preflight should gather its evidence. */
export interface ReadinessOptions {
  /** Command runner, defaulting to real child processes. */
  run?: ReleaseRunner;
  /** Tarball reader, defaulting to `npm pack --dry-run`. */
  readPack?: PackReader;
  /** Milliseconds before npm is killed, or `undefined` to wait indefinitely. */
  timeoutMs?: number;
  /** Translation reader, defaulting to reading the package and hashing with git. */
  readTranslations?: TranslationReader;
}

/**
 * Reports whether one package could be published as it stands.
 *
 * Nothing here writes, tags, or publishes. The preconditions are the ones a
 * build and a test run cannot answer: what the registry already has, whether the
 * tarball carries what the manifest promises, whether the source on disk is
 * the source in a commit, and whether every translation is current.
 * @param workspacePackage Package to inspect.
 * @param options Runners and timeout, injected by tests.
 * @returns Preconditions and their outcomes.
 */
export async function readPackageReadiness(
  workspacePackage: WorkspacePackage,
  options: ReadinessOptions = {},
): Promise<PackageReadiness> {
  const run = options.run ?? runCommand;
  const checks = await Promise.all([
    checkVersion(workspacePackage, run),
    checkWorkingTree(workspacePackage, run),
    checkTarball(workspacePackage, options.readPack ?? readPack, options.timeoutMs),
    checkTranslations(workspacePackage, options.readTranslations ?? readTranslations),
  ]);
  return { checks, workspacePackage };
}

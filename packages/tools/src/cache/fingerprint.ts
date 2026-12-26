import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseAssetEntries } from "../assets/manifest.ts";
import type { Workspace, WorkspacePackage } from "../workspace/discover.ts";
import { isApplication } from "../workspace/package-role.ts";
import { WORKSPACE_WIDE_PATHS } from "../workspace/select-packages.ts";
import { readToolSettings } from "../workspace/tool-settings.ts";
import {
  readInstallSettings,
  readInstalledDependencies,
  type InstalledDependencies,
} from "./installed-dependencies.ts";
import { listImportedModules, listRunnerModules } from "./runner-modules.ts";
import { RELEASE_TAGS, rememberList, type SourceState } from "./source-state.ts";

/** Raised when what a fingerprint covers changes, which turns every earlier entry into a miss. */
const FINGERPRINT_VERSION = 2;

/** What pnpm records of the dependencies it installed, which can differ from the lockfile beside it. */
const INSTALLED_LOCKFILE = "node_modules/.pnpm/lock.yaml";

const TOOLS_LOCATION = "packages/tools";

const WORKSPACE_FILE = "pnpm-workspace.yaml";

/**
 * Files whose changes reach a package through the installed dependencies, which the key covers for
 * the packages it rests on alone.
 */
const DEPENDENCY_RECORDS: ReadonlySet<string> = new Set(["pnpm-lock.yaml", WORKSPACE_FILE]);

/** Names the results `hub` computes itself, such as `check:reference`, rather than by a package script. */
const COMPUTED_BY_HUB = /^check:/;

/**
 * A build that is one `tsdown` run reads the modules its entries import, and so none of the
 * package's tests, documentation, or environments. Any other build is taken to read the whole
 * folder, as Tailwind CSS does when it looks for class names.
 */
const BUNDLED_BUILD = /^tsdown\b[^&|;]*$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const UNBUILT_DIRECTORIES: readonly string[] = ["docs/", "tests/"];

/**
 * Variables that change what a compiler, a bundler, or a test prints or writes. A worker count is
 * left out: it changes how long a run takes, not what it finds.
 */
const RELEVANT_VARIABLE =
  /^(?:NODE_(?:ENV|OPTIONS|PATH)$|LC_|LANG|TZ$|BROWSERSLIST|VITE_|VITEST_|ROLLDOWN_|TSDOWN_|TAILWIND)/;
const IGNORED_VARIABLES: ReadonlySet<string> = new Set(["VITEST_MAX_WORKERS"]);

/** Local settings git ignores, such as `.env.local`, which can change a build and may hold secrets. */
const LOCAL_SETTINGS = /^\.env(?!\.example$)(?:\.|$)/;

const INPUT_PATH = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^/\\]+(?:\/[^/\\]+)*$/;

/**
 * Reads the paths a package declares in `codenhub.tools.inputs`.
 * @param workspacePackage Package to inspect.
 * @returns Repository-relative paths, empty when none are declared.
 * @throws When `inputs` is not a list of such paths.
 */
export function readInputPaths(workspacePackage: WorkspacePackage): readonly string[] {
  const declared = readToolSettings(workspacePackage)?.inputs;
  if (declared === undefined) {
    return [];
  }
  if (!Array.isArray(declared) || !declared.every((entry) => typeof entry === "string" && INPUT_PATH.test(entry))) {
    throw new Error(
      `Invalid codenhub.tools.inputs in ${workspacePackage.name}: expected a list of file or folder paths from the repository root, such as "packages/styles/src", received ${JSON.stringify(declared)}.`,
    );
  }
  return declared as string[];
}

/** What a fingerprint is taken of, besides the package. */
export interface FingerprintContext {
  workspace: Workspace;
  state: SourceState;
  /** Defaults to this process's environment. */
  env?: NodeJS.ProcessEnv;
}

/** Lists every workspace package a package depends on, directly or through another, without the package itself. */
function collectDependencies(
  workspacePackage: WorkspacePackage,
  byName: ReadonlyMap<string, WorkspacePackage>,
): WorkspacePackage[] {
  const collected = new Map<string, WorkspacePackage>();
  const collect = ({ workspaceDependencies }: WorkspacePackage): void => {
    for (const name of workspaceDependencies) {
      const dependency = byName.get(name);
      if (dependency !== undefined && dependency !== workspacePackage && !collected.has(name)) {
        collected.set(name, dependency);
        collect(dependency);
      }
    }
  };
  collect(workspacePackage);
  return [...collected.values()];
}

/**
 * Lists the files a package reads beyond its folder, its dependencies, and the repository's
 * configuration, which its manifest declares as `codenhub.tools.inputs`: paths of files or folders
 * from the repository root.
 */
function declaredInputs(workspacePackage: WorkspacePackage, { state }: FingerprintContext): string[] {
  return readInputPaths(workspacePackage).flatMap((input) => {
    const found = [...state.keys()].filter((path) => path === input || path.startsWith(`${input}/`));
    if (found.length === 0) {
      throw new Error(
        `Invalid codenhub.tools.inputs in ${workspacePackage.name}: no file is at ${JSON.stringify(input)}.`,
      );
    }
    return found;
  });
}

/**
 * Lists the workspace packages the result of a script rests on, besides the package itself: its
 * dependencies, and for a result `hub` computes, `hub` and what it depends on.
 * @param workspacePackage Package the script belongs to.
 * @param script Script name.
 * @param workspace Discovered workspace.
 * @returns The packages, each listed once.
 */
export function listFoundations(
  workspacePackage: WorkspacePackage,
  script: string,
  workspace: Workspace,
): WorkspacePackage[] {
  const byName = new Map(workspace.packages.map((candidate) => [candidate.name, candidate]));
  const tools = COMPUTED_BY_HUB.test(script)
    ? workspace.packages.filter(({ location }) => location === TOOLS_LOCATION)
    : [];
  const found = [workspacePackage, ...tools].flatMap((root) => collectDependencies(root, byName));
  return [...new Set([...found, ...tools])].filter((candidate) => candidate !== workspacePackage);
}

/** Lists the files of a dependency that the result of a script in `dependents` rests on. */
function dependencyInputs(
  dependency: WorkspacePackage,
  dependents: readonly WorkspacePackage[],
  context: FingerprintContext,
): readonly string[] {
  if (dependency.location !== TOOLS_LOCATION) {
    return buildInputs(dependency, context);
  }
  // `hub` has no build: its source is what a package imports, and what runs the script is listed apart.
  return [
    ...[...context.state.keys()].filter((path) => path === `${TOOLS_LOCATION}/package.json`),
    ...dependents
      .filter(({ workspaceDependencies }) => workspaceDependencies.includes(dependency.name))
      .flatMap((dependent) => listImportedModules(dependent, dependency, context.workspace.root, context.state)),
  ];
}

/** Lists the packages nested in a package's folder, which are built and changed on their own. */
function nestedLocations({ location }: WorkspacePackage, workspace: Workspace): string[] {
  return workspace.packages
    .filter((candidate) => candidate.location.startsWith(`${location}/`))
    .map((candidate) => `${candidate.location}/`);
}

/** Lists the files of a package that its build reads, which are what a dependent's own result rests on. */
function buildInputs(workspacePackage: WorkspacePackage, context: FingerprintContext): readonly string[] {
  return rememberList(context.state, `build ${workspacePackage.location}`, () =>
    listBuildInputs(workspacePackage, context),
  );
}

function listBuildInputs(workspacePackage: WorkspacePackage, { state, workspace }: FingerprintContext): string[] {
  const prefix = `${workspacePackage.location}/`;
  const build = workspacePackage.scripts.build;
  if (build !== undefined && !BUNDLED_BUILD.test(build)) {
    return [...state.keys()].filter((path) => path.startsWith(prefix));
  }
  const excluded = [
    ...UNBUILT_DIRECTORIES.map((directory) => `${prefix}${directory}`),
    ...nestedLocations(workspacePackage, workspace),
  ];
  return [...state.keys()].filter(
    (path) =>
      path.startsWith(prefix) && !TEST_FILE.test(path) && !excluded.some((directory) => path.startsWith(directory)),
  );
}

/** Lists what every script reads: the repository's configuration and the part of `hub` that runs it. */
function sharedInputs(script: string, { state, workspace }: FingerprintContext): string[] {
  const configuration = rememberList(state, "configuration", () =>
    [...state.keys()].filter(
      (path) =>
        (WORKSPACE_WIDE_PATHS.includes(path) && !DEPENDENCY_RECORDS.has(path)) ||
        // Tests and builds that scan files skip what it names.
        path === ".gitignore",
    ),
  );
  return [...configuration, ...listRunnerModules(script, workspace.root, state)];
}

/**
 * Reads what pnpm installed, parsed once for as long as the file stays the same.
 * @returns The installed dependencies, or `undefined` when nothing is installed.
 */
function readInstalled(root: string): InstalledDependencies | undefined {
  const file = join(root, INSTALLED_LOCKFILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  if (lastInstalled?.text !== text) {
    lastInstalled = { dependencies: readInstalledDependencies(text), text };
  }
  return lastInstalled.dependencies;
}

let lastInstalled: { text: string; dependencies: InstalledDependencies } | undefined;

/**
 * Describes what an application or an environment reads that no package does.
 *
 * Its build copies brand files that `hub assets` fetched and git ignores, so they are read from disk.
 * A site under `apps/` publishes what the release tags hold. An environment serves its package's
 * playground and imports its files by path.
 */
function applicationInputs(
  { directory, location, manifest }: WorkspacePackage,
  { state, workspace }: FingerprintContext,
): string[] {
  const placed = parseAssetEntries(manifest, `${location}/package.json`).map(({ to }) => {
    try {
      return `${to} ${createHash("sha256")
        .update(readFileSync(join(directory, to)))
        .digest("hex")}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return `${to} missing`;
      }
      throw error;
    }
  });
  const parent = workspace.packages.find((candidate) => location.startsWith(`${candidate.location}/`));
  const read = parent === undefined ? RELEASE_TAGS : `${parent.location}/`;
  return [
    ...placed,
    ...[...state].filter(([path]) => path.startsWith(read)).map(([path, description]) => `${path} ${description}`),
  ];
}

function hasLocalSettings(packages: readonly WorkspacePackage[], root: string): boolean {
  return [root, ...packages.map(({ directory }) => directory)].some((directory) =>
    readdirSync(directory).some((name) => LOCAL_SETTINGS.test(name)),
  );
}

/** Lists the variables, naming the repository root the same in every worktree, as in the `NODE_PATH` pnpm sets. */
function relevantVariables(env: NodeJS.ProcessEnv, root: string): string[] {
  return Object.keys(env)
    .filter((name) => RELEVANT_VARIABLE.test(name) && !IGNORED_VARIABLES.has(name) && env[name] !== undefined)
    .sort()
    .map((name) => `${name}=${env[name]?.replaceAll(root, "<root>")}`);
}

/**
 * Identifies everything one package script reads, so equal fingerprints mean the script would do
 * the same thing again, in this worktree or in another.
 *
 * It covers the package's files, the files its workspace dependencies are built from, the
 * repository-wide configuration, the tooling that runs the script, the dependencies installed for
 * those packages, the runtime, the variables compilers read, and what the manifest declares in
 * `codenhub.tools.inputs`. For an application or an environment it adds {@link applicationInputs}.
 * @param workspacePackage Package the script belongs to.
 * @param script Script name.
 * @param context Workspace, file contents, and environment.
 * @returns A hexadecimal ID, or `undefined` when the result must not be reused.
 */
export function fingerprint(
  workspacePackage: WorkspacePackage,
  script: string,
  context: FingerprintContext,
): string | undefined {
  const { state, workspace } = context;
  const dependencies = listFoundations(workspacePackage, script, workspace);
  const installed = readInstalled(workspace.root);
  if (installed === undefined || hasLocalSettings([workspacePackage, ...dependencies], workspace.root)) {
    return undefined;
  }
  const own =
    script === "build"
      ? buildInputs(workspacePackage, context)
      : [...state.keys()].filter((path) => path.startsWith(`${workspacePackage.location}/`));
  const inputs = new Set([
    ...own,
    ...declaredInputs(workspacePackage, context),
    ...dependencies.flatMap((dependency) => [
      ...dependencyInputs(dependency, [workspacePackage, ...dependencies], context),
      // Without a build, what the dependency declares is read by its own checks alone.
      ...(dependency.scripts.build === undefined ? [] : declaredInputs(dependency, context)),
    ]),
    ...sharedInputs(script, context),
  ]);
  const hash = createHash("sha256");
  const add = (value: string): void => {
    hash.update(`${value}\0`);
  };
  add(`codenhub ${FINGERPRINT_VERSION}`);
  add(`${process.version} ${process.platform} ${process.arch}`);
  add(`${workspacePackage.location} ${script} ${workspacePackage.scripts[script] ?? ""}`);
  add(readInstallSettings(readFileSync(join(workspace.root, WORKSPACE_FILE), "utf8")));
  // `hub` brings the compiler that checks types.
  add(
    installed.identify([
      ".",
      ...(script === "typecheck" ? [TOOLS_LOCATION] : []),
      ...[workspacePackage, ...dependencies].map(({ location }) => location),
    ]),
  );
  if (isApplication(workspacePackage)) {
    applicationInputs(workspacePackage, context).forEach(add);
  }
  relevantVariables(context.env ?? process.env, workspace.root).forEach(add);
  for (const path of [...inputs].sort()) {
    add(`${path} ${state.get(path)}`);
  }
  return hash.digest("hex");
}

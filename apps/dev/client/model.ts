import { isStartedAs } from "../shared/servers.ts";
import type {
  AppState,
  AttentionItem,
  Issue,
  PackageInfo,
  PullRequest,
  ReleaseReadiness,
  Run,
  RunStep,
  Server,
  StartedServer,
  UnreleasedCommit,
  Worktree,
} from "../shared/types.ts";
import { RELEASE_COMMAND } from "../shared/types.ts";
import { describeWorktree, serverStateOf, shortName } from "./describe.ts";
import type { PackageTab } from "./route.ts";

/** Packages a set of labels names with `pkg:<short name>`. */
function fromLabels(labels: readonly string[], byShortName: ReadonlyMap<string, string>): string[] {
  return labels.flatMap((label) => {
    const name = label.startsWith("pkg:") ? byShortName.get(label.slice(4)) : undefined;
    return name === undefined ? [] : [name];
  });
}

const index = (names: readonly string[]): Map<string, string> => new Map(names.map((name) => [shortName(name), name]));

/**
 * The packages an issue concerns: those its `pkg:` labels name, or, when it has none, the one
 * its title names before the colon, as in `styles: …`.
 * @param names Full names of the packages to match against.
 */
export function packagesOfIssue(issue: Pick<Issue, "labels" | "title">, names: readonly string[]): string[] {
  const byShortName = index(names);
  const labelled = fromLabels(issue.labels, byShortName);
  if (labelled.length > 0) {
    return labelled;
  }
  const prefix = /^([\w.-]+):/.exec(issue.title)?.[1];
  const named = prefix === undefined ? undefined : byShortName.get(prefix);
  return named === undefined ? [] : [named];
}

/**
 * The packages a pull request concerns: those its `pkg:` labels name and those its title's scope
 * names, as in `fix(icons, styles): …`.
 * @param names Full names of the packages to match against.
 */
export function packagesOfPullRequest(pull: Pick<PullRequest, "labels" | "title">, names: readonly string[]): string[] {
  const byShortName = index(names);
  const scope = /^\w+\(([^)]+)\)!?:/.exec(pull.title)?.[1] ?? "";
  const scoped = scope.split(",").flatMap((part) => {
    const name = byShortName.get(part.trim());
    return name === undefined ? [] : [name];
  });
  return [...new Set([...fromLabels(pull.labels, byShortName), ...scoped])].sort(
    (a, b) => names.indexOf(a) - names.indexOf(b),
  );
}

/** Everything going on around one package. */
export interface PackageWork {
  /** Worktrees, other than the main checkout, whose branch changes the package. */
  branches: Worktree[];
  pullRequests: PullRequest[];
  issues: Issue[];
}

/**
 * Gathers, for each package, the branches changing it and the open pull requests and issues
 * about it. A pull request counts for a package when it names it or when its branch is checked
 * out in a worktree that changes it.
 */
export function workByPackage(
  state: Pick<AppState, "worktrees" | "github">,
  names: readonly string[],
): Map<string, PackageWork> {
  const work = new Map<string, PackageWork>(
    names.map((name) => [name, { branches: [], issues: [], pullRequests: [] }]),
  );
  for (const worktree of state.worktrees) {
    if (!worktree.isMain) {
      for (const name of worktree.touched ?? []) {
        work.get(name)?.branches.push(worktree);
      }
    }
  }
  for (const pull of state.github.pullRequests) {
    for (const name of packagesChangedBy(pull, state.worktrees, names)) {
      work.get(name)?.pullRequests.push(pull);
    }
  }
  for (const issue of state.github.issues) {
    for (const name of packagesOfIssue(issue, names)) {
      work.get(name)?.issues.push(issue);
    }
  }
  return work;
}

/**
 * The packages a pull request concerns: those it names, and those its branch changes when that
 * branch is checked out in a worktree other than the main checkout.
 */
export function packagesChangedBy(
  pull: PullRequest,
  worktrees: readonly Worktree[],
  names: readonly string[],
): string[] {
  const local = worktrees.find(({ branch, isMain }) => !isMain && branch === pull.branch);
  const concerned = new Set([...packagesOfPullRequest(pull, names), ...(local?.touched ?? [])]);
  return names.filter((name) => concerned.has(name));
}

/** The open pull request opened from a worktree's branch, if any. */
export function pullRequestOf(
  worktree: Pick<Worktree, "branch">,
  pulls: readonly PullRequest[],
): PullRequest | undefined {
  return worktree.branch === null ? undefined : pulls.find(({ branch }) => branch === worktree.branch);
}

/**
 * Names to match issues, pull requests, and branches against: the worktree's own packages, or,
 * while it cannot report them, the main checkout's. Only names: a branch's versions and facts are
 * never shown from another checkout.
 */
export function knownPackageNames(worktree: Worktree, worktrees: readonly Worktree[]): string[] {
  const packages = worktree.packages ?? worktrees.find(({ isMain }) => isMain)?.packages ?? [];
  return packages.map(({ package: name }) => name);
}

/** The worktree a view is seen from, with the package names to match work against and the work on each. */
export interface Selection {
  worktree: Worktree;
  /** Package names to match branches, pull requests, and issues against. */
  names: string[];
  work: Map<string, PackageWork>;
}

/**
 * The worktree an address selects, by its path, or the main checkout when it names none; `undefined`
 * when no worktree has that path.
 */
export function selectWorktree(
  state: Pick<AppState, "worktrees" | "github">,
  path: string | null,
): Selection | undefined {
  const worktree =
    path === null
      ? state.worktrees.find(({ isMain }) => isMain)
      : state.worktrees.find(({ path: candidate }) => candidate === path);
  if (worktree === undefined) {
    return undefined;
  }
  const names = knownPackageNames(worktree, state.worktrees);
  return { names, work: workByPackage(state, names), worktree };
}

/** Sorted the way the list should hold still: main checkout first, then by name. */
export function sortWorktrees(worktrees: readonly Worktree[]): Worktree[] {
  return [...worktrees].sort(
    (a, b) => Number(b.isMain) - Number(a.isMain) || describeWorktree(a).localeCompare(describeWorktree(b)),
  );
}

/** Whether an address from a manifest is a web page, so a link never runs a `javascript:` address. */
export function isWebAddress(value: string | null | undefined): value is string {
  try {
    return typeof value === "string" && ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** The package as every worktree other than the one seen from reports it, main checkout first. */
export function otherReports(
  worktrees: readonly Worktree[],
  seenFrom: string,
  name: string,
): { info: PackageInfo; worktree: Worktree }[] {
  return sortWorktrees(worktrees).flatMap((worktree) => {
    const info =
      worktree.path === seenFrom ? undefined : worktree.packages?.find((candidate) => candidate.package === name);
    return info === undefined ? [] : [{ info, worktree }];
  });
}

/** A server as one row shows it: listed, started by the app, or both. */
export interface ServerRow {
  server: Server | null;
  started: StartedServer | null;
}

/** Every listed server, with the app's start it came from, then the app's starts the list does not show. */
export function serverRowsOf(state: Pick<AppState, "servers" | "started">): ServerRow[] {
  const rows: ServerRow[] = state.servers.servers.map((server) => ({
    server,
    started: state.started.find((started) => isStartedAs(server, started)) ?? null,
  }));
  for (const started of state.started) {
    if (!rows.some((row) => row.started === started)) {
      rows.push({ server: null, started });
    }
  }
  return rows;
}

/**
 * Server rows grouped by the worktree they run in, in the order of the rows, each named by the worktree's
 * name, or its path when the app does not list it. Two worktrees with the same name, such as two detached
 * at one commit, are each named with their path as well.
 */
export function serverGroups(rows: readonly ServerRow[], worktrees: readonly Worktree[]): [string, ServerRow[]][] {
  const byPath = new Map(worktrees.map((worktree) => [worktree.path, worktree]));
  const groups = new Map<string | null, ServerRow[]>();
  for (const row of rows) {
    const path = row.server?.worktree ?? row.started?.worktree ?? null;
    groups.set(path, [...(groups.get(path) ?? []), row]);
  }
  const nameOf = (path: string | null): string => {
    const worktree = path === null ? undefined : byPath.get(path);
    return worktree === undefined ? (path ?? "Worktree unknown") : describeWorktree(worktree);
  };
  const names = [...groups.keys()].map(nameOf);
  return [...groups].map(([path, list], index) => {
    const name = names[index]!;
    const isShared = names.indexOf(name) !== names.lastIndexOf(name);
    return [isShared && path !== null ? `${name} (${path})` : name, list];
  });
}

/** The row of a package's environment in a worktree: listed by `hub`, or started by the app. */
export function environmentRow(
  rows: readonly ServerRow[],
  { worktree, package: name, script }: { worktree: string; package: string; script: string },
): ServerRow | undefined {
  return rows.find(
    ({ server, started }) =>
      (server !== null &&
        server.isRegistered &&
        server.worktree === worktree &&
        server.package === name &&
        server.script === script) ||
      (started !== null && started.worktree === worktree && started.package === name && started.script === script),
  );
}

/** Whether a row's server runs: listed, or started by the app and not yet ended. */
export function isRunning(row: ServerRow): boolean {
  return row.server !== null || row.started?.exitedAt === null;
}

/**
 * Whether the app can stop a listed server. `hub stop` refuses a process found listening outside every
 * worktree, since it may belong to another project, and the app answers with that refusal.
 */
export function canStop(server: Pick<Server, "isRegistered" | "worktree">): boolean {
  return server.isRegistered || server.worktree !== null;
}

/** Whether a server row offers Stop: `hub stop` takes its server, and the app was not asked to stop it already. */
export function canStopRow(row: ServerRow): boolean {
  return row.server !== null && canStop(row.server) && serverStateOf(row) !== "stopping";
}

/** Whether a run can be stopped: it is under way, and was not asked to stop already. */
export function canStopRun(run: Pick<Run, "exitedAt" | "isStopped">): boolean {
  return run.exitedAt === null && !run.isStopped;
}

/**
 * Whether a run covers a package, alone or in a selection, or is for the whole worktree when `name` is `null`.
 * A run over the whole worktree is not counted for each package, since its page would list every check.
 */
export function isRunFor(run: Pick<Run, "packages">, name: string | null): boolean {
  return name === null ? run.packages.length === 0 : run.packages.includes(name);
}

/** The runs in a worktree that cover a package, or for the whole worktree when `name` is `null`, newest first. */
export function runsFor(runs: readonly Run[], worktree: string, name: string | null): Run[] {
  return runs.filter((run) => run.worktree === worktree && isRunFor(run, name)).toReversed();
}

/** The last release readiness report of a package in a worktree. */
export function releaseOf(
  releases: readonly ReleaseReadiness[],
  worktree: string,
  name: string,
): ReleaseReadiness | undefined {
  return releases.find((candidate) => candidate.worktree === worktree && candidate.package === name);
}

/** The release readiness check running for a package in a worktree, if any. */
export function runningReleaseOf(runs: readonly Run[], worktree: string, name: string): Run | undefined {
  return runs.find(
    (run) =>
      run.worktree === worktree && isRunFor(run, name) && run.command === RELEASE_COMMAND && run.exitedAt === null,
  );
}

/** The worktrees, by path, that have something needing attention, which the worktree menu flags. */
export function flaggedWorktrees(attention: readonly AttentionItem[]): Set<string> {
  return new Set(attention.map(({ worktree }) => worktree));
}

/** Whether to say no development server runs: listed, none listed, and none started by the app. */
export function hasNoServers(state: Pick<AppState, "servers" | "started">): boolean {
  return state.servers.readAt !== null && state.servers.unavailable === null && serverRowsOf(state).length === 0;
}

/** The tabs a package's page offers: a size tab only for a package that records its size. */
export function packageTabs(info: PackageInfo): PackageTab[] {
  return info.size === null ? ["overview", "checks", "work"] : ["overview", "checks", "size", "work"];
}

/** A kind of change, as a conventional commit's type names it, in the order a release note lists them. */
export type CommitKind = "breaking" | "feature" | "fix" | "performance" | "docs" | "other";

/** A commit read as a conventional commit: its kind, its scope when it names one, and its subject without either. */
export interface ReadCommit extends UnreleasedCommit {
  kind: CommitKind;
  scope: string | null;
  summary: string;
}

const COMMIT_KINDS: Record<string, CommitKind> = { docs: "docs", feat: "feature", fix: "fix", perf: "performance" };
const COMMIT_ORDER: readonly CommitKind[] = ["breaking", "feature", "fix", "performance", "docs", "other"];

/** Reads a commit subject such as `feat(styles)!: add a dialog`; one that follows no convention is `other`. */
export function readCommit(commit: UnreleasedCommit): ReadCommit {
  const match = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/.exec(commit.subject);
  if (match === null) {
    return { ...commit, kind: "other", scope: null, summary: commit.subject };
  }
  const [, type = "", scope, bang, summary = ""] = match;
  return {
    ...commit,
    kind:
      bang === "!"
        ? "breaking"
        : Object.hasOwn(COMMIT_KINDS, type.toLowerCase())
          ? COMMIT_KINDS[type.toLowerCase()]!
          : "other",
    scope: scope || null,
    summary,
  };
}

/** Commits grouped by kind, breaking changes first, each group keeping the commits' order; empty kinds left out. */
export function groupCommits(commits: readonly UnreleasedCommit[]): { kind: CommitKind; commits: ReadCommit[] }[] {
  const read = commits.map(readCommit);
  return COMMIT_ORDER.map((kind) => ({ kind, commits: read.filter((commit) => commit.kind === kind) })).filter(
    (group) => group.commits.length > 0,
  );
}

/** How one check last ended for a package: on its own, or as a step of a full `verify` run, whichever is newer. */
export interface CheckResult {
  command: string;
  /** The run it came from, or `null` when it never ran here. */
  run: Run | null;
  /** The step of a `verify` run it came from, or `null` when it ran on its own. */
  step: RunStep | null;
  /** Milliseconds it took, or `null` while it runs or when unknown. */
  durationMs: number | null;
}

/**
 * The last result of each check but `verify` for one package, newest first among the check's own runs and the steps
 * of `verify` runs, which run every check in turn and report each one.
 * @param runs Its runs in a worktree, newest first, as `runsFor` gives them.
 */
export function checkResults(runs: readonly Run[], name: string, commands: readonly string[]): CheckResult[] {
  return commands.map((command) => {
    for (const run of runs) {
      if (run.command === command) {
        const durationMs = run.exitedAt === null ? null : Date.parse(run.exitedAt) - Date.parse(run.startedAt);
        return { command, durationMs, run, step: null };
      }
      const step =
        run.command === "verify" ? run.steps.find((s) => s.package === name && s.script === command) : undefined;
      if (step !== undefined) {
        return { command, durationMs: step.durationMs, run, step };
      }
    }
    return { command, durationMs: null, run: null, step: null };
  });
}

/** Whether an attention item says a package has changes its version does not carry, which the overview folds together. */
export function isUnreleasedItem(item: Pick<AttentionItem, "id" | "target">): boolean {
  return item.target?.kind === "package" && item.id.endsWith(":unreleased");
}

/** What a package is to the repository: published to npm, kept private, or a site under `apps/`. */
export type PackageType = "public" | "private" | "app";

export function packageType(info: Pick<PackageInfo, "isPrivate" | "location">): PackageType {
  // Sites are private packages too; where they live is what sets them apart.
  if (/^apps[\\/]/.test(info.location)) {
    return "app";
  }
  return info.isPrivate ? "private" : "public";
}

/** Which packages the package list keeps: every one, or those of one type. */
export type PackageFilter = "all" | PackageType;

/** Open pull requests, issues, and branches on a package, together. */
export function openWork(work: PackageWork | undefined): number {
  return (work?.branches.length ?? 0) + (work?.pullRequests.length ?? 0) + (work?.issues.length ?? 0);
}

/** The gzipped size of every entrypoint together, or `null` for a package that records none. */
export function gzipTotal(info: PackageInfo): number | null {
  return info.size === null
    ? null
    : Object.values(info.size.entrypoints).reduce((total, entry) => total + entry.gzip, 0);
}

/**
 * The packages a search and a type leave, by name: a search keeps those whose name or description holds every word of
 * it, ignoring case.
 */
export function selectPackages(
  packages: readonly PackageInfo[],
  { filter, query }: { filter: PackageFilter; query: string },
): PackageInfo[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  return packages
    .filter((info) => {
      const text = `${info.package} ${info.description ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word)) && (filter === "all" || packageType(info) === filter);
    })
    .toSorted((a, b) => a.package.localeCompare(b.package));
}

/** What a table orders a column by; `null` is a row with nothing in that column. */
export type SortValue = string | number | null;

/**
 * Rows in the order of one column's values: numbers by size, text as people read it, so `0.10.0` follows `0.9.2`.
 * Rows with nothing in the column come last either way, and rows that tie keep the order they came in.
 */
export function orderBy<T>(rows: readonly T[], value: (row: T) => SortValue, descending: boolean): T[] {
  return rows.toSorted((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) {
      return x === y ? 0 : x === null ? 1 : -1;
    }
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
    return descending ? -order : order;
  });
}

import { isStartedAs } from "../shared/servers.ts";
import type {
  AppState,
  AttentionItem,
  Issue,
  PackageInfo,
  PullRequest,
  ReleaseReadiness,
  Run,
  Server,
  StartedServer,
  Worktree,
} from "../shared/types.ts";
import { RELEASE_COMMAND } from "../shared/types.ts";
import { describeRelease, describeReleaseStatus, describeWorktree, serverStateOf, shortName } from "./describe.ts";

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

/** What the overview of a worktree counts; `null` where it was not read. */
export interface OverviewCounts {
  packages: { total: number; published: number } | null;
  /** Public packages with commits their version does not carry yet. */
  unreleased: number;
  /** Whether one of them is something to act on, which only the main checkout says. */
  isUnreleasedWarning: boolean;
  /** Packages a branch changes. */
  workedOn: number;
  /** Branches, other than the main checkout, changing a package. */
  branches: number;
  github: { pullRequests: number; drafts: number; issues: number } | null;
}

/** Counts what the overview of the selected worktree shows. */
export function overviewCounts(selection: Selection, state: Pick<AppState, "github">): OverviewCounts {
  const { worktree, work } = selection;
  const packages = worktree.packages;
  const published = packages?.filter(({ isPrivate }) => !isPrivate) ?? [];
  const active = [...work.values()].filter(({ branches }) => branches.length > 0);
  const { github } = state;
  return {
    branches: new Set(active.flatMap(({ branches }) => branches.map(({ path }) => path))).size,
    github:
      github.readAt === null
        ? null
        : {
            drafts: github.pullRequests.filter(({ isDraft }) => isDraft).length,
            issues: github.issues.length,
            pullRequests: github.pullRequests.length,
          },
    isUnreleasedWarning: published.some((info) => describeReleaseStatus(info, worktree.isMain).kind === "warning"),
    packages: packages === null ? null : { published: published.length, total: packages.length },
    unreleased: published.filter((info) => describeRelease(info).isPending).length,
    workedOn: active.length,
  };
}

/** The packages in progress: those a branch or a pull request changes. An open issue alone does not count. */
export function inProgress(work: ReadonlyMap<string, PackageWork>): [string, PackageWork][] {
  return [...work].filter(([, { branches, pullRequests }]) => branches.length > 0 || pullRequests.length > 0);
}

/** What runs in a worktree: the servers that run there, and the runs under way there, newest first. */
export interface WorktreeWork {
  servers: ServerRow[];
  runs: Run[];
}

/** What runs in a worktree, such as to say what removing or switching it would stop. */
export function workInWorktree(state: Pick<AppState, "runs" | "servers" | "started">, path: string): WorktreeWork {
  return {
    runs: state.runs.filter((run) => run.worktree === path && run.exitedAt === null).toReversed(),
    servers: serverRowsOf(state).filter(
      (row) => (row.server?.worktree ?? row.started?.worktree) === path && isRunning(row),
    ),
  };
}

/** Whether to say no development server runs: listed, none listed, and none started by the app. */
export function hasNoServers(state: Pick<AppState, "servers" | "started">): boolean {
  return state.servers.readAt !== null && state.servers.unavailable === null && serverRowsOf(state).length === 0;
}

/** A part of a package's page. */
export type PackageSection =
  | "packages notice"
  | "errors"
  | "environments"
  | "checks"
  | "release"
  | "commits"
  | "documentation"
  | "size"
  | "other worktrees"
  | "branches"
  | "pull requests"
  | "issues";

/**
 * The parts a package's page shows, in order, from what the worktree's hub reports of it, or `undefined`
 * when it reports nothing: then only why the packages are not read, and the work on the package.
 */
export function packageSections(info: PackageInfo | undefined): PackageSection[] {
  const work: PackageSection[] = ["branches", "pull requests", "issues"];
  if (info === undefined) {
    return ["packages notice", ...work];
  }
  const sections: PackageSection[] = [];
  if (info.errors.length > 0) {
    sections.push("errors");
  }
  if (info.environments.length > 0) {
    sections.push("environments");
  }
  sections.push("checks");
  // Release readiness asks npm and builds a tarball, which a private package never has.
  if (!info.isPrivate) {
    sections.push("release");
  }
  // Without a release, a worktree's hub lists no commits since one.
  if (info.release !== null) {
    sections.push("commits");
  }
  sections.push("documentation");
  if (info.size !== null) {
    sections.push("size");
  }
  return [...sections, "other worktrees", ...work];
}

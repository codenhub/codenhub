import type { AppState, Issue, PullRequest, Worktree } from "../shared/types.ts";

/** A package's name without its scope, as labels and commit scopes write it: `@codenhub/styles` is `styles`. */
export function shortName(name: string): string {
  return name.slice(name.indexOf("/") + 1);
}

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

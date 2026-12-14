import {
  RELEASE_COMMAND,
  type AppState,
  type AttentionItem,
  type Run,
  type Server,
  type Worktree,
} from "../shared/types.ts";

function worktreeName(worktree: Worktree): string {
  return worktree.branch ?? `detached at ${worktree.head.slice(0, 7)}`;
}

function released(tag: string): string {
  return tag.slice(tag.lastIndexOf("@") + 1);
}

/**
 * Names a check: a command, for a selection of packages or the whole worktree, in one worktree. The
 * same packages asked in another order are the same check.
 */
export function checkKey(run: Pick<Run, "worktree" | "command" | "packages">): string {
  return `${run.worktree}:run:${run.command}:${[...run.packages].sort().join(",")}`;
}

/**
 * Whether a run's end says how its check stands: a stopped run says nothing about the code, and a release
 * report's failure is its readiness, which its own page shows.
 */
export function isCheckOutcome(run: Run): boolean {
  return run.command !== RELEASE_COMMAND && run.exitedAt !== null && !run.isStopped;
}

/** Whether a run checks everything `other` checked: the same command in the same worktree, over its packages. */
function covers(run: Run, other: Run): boolean {
  if (run.command !== other.command || run.worktree !== other.worktree) {
    return false;
  }
  // The whole worktree covers every selection; a selection never covers the whole worktree.
  return (
    run.packages.length === 0 ||
    (other.packages.length > 0 && other.packages.every((name) => run.packages.includes(name)))
  );
}

/**
 * Records a run's outcome among the last outcomes of each check, by `checkKey`. A run that passed also
 * clears the outcomes of the checks it covers, since it checked their packages again.
 */
export function recordOutcome(outcomes: Map<string, Run>, run: Run): void {
  if (run.exitCode === 0) {
    for (const [key, other] of outcomes) {
      if (covers(run, other)) {
        outcomes.delete(key);
      }
    }
  }
  outcomes.delete(checkKey(run));
  outcomes.set(checkKey(run), run);
}

/**
 * The last outcome of each check among `runs`, oldest first; for a list that holds every run, such as the
 * fake app's. The app keeps them apart from its runs, which it drops past a limit.
 */
export function lastOutcomes(runs: readonly Run[]): Run[] {
  const last = new Map<string, Run>();
  for (const run of runs.filter(isCheckOutcome)) {
    recordOutcome(last, run);
  }
  return [...last.values()];
}

/**
 * Picks out what the maintainer should look at, from facts `hub` and git reported.
 *
 * It judges nothing itself: each item restates a fact a tool reported and says
 * what it means. Release position is read from the main checkout only, because
 * every branch carries commits since the last release by design; it is `main`
 * that is ready or not.
 * @param state Everything the page shows but this list, the main checkout first among the worktrees.
 * @param outcomes The last run of each check that ended with an outcome, as `isCheckOutcome` judges.
 * @returns Items, errors first, then packages in worktree order, then checks, then servers.
 */
export function findAttention(state: Omit<AppState, "attention">, outcomes: readonly Run[]): AttentionItem[] {
  const { worktrees } = state;
  const items: AttentionItem[] = [];
  for (const worktree of worktrees) {
    const where = worktreeName(worktree);
    if (worktree.packagesError !== null) {
      items.push({
        detail: worktree.packagesError,
        id: `${worktree.path}:packages`,
        severity: "error",
        target: null,
        title: `Packages in ${where} could not be read`,
        worktree: worktree.path,
      });
    }
    for (const info of worktree.packages ?? []) {
      for (const error of info.errors) {
        items.push({
          detail: error,
          id: `${worktree.path}:${info.package}:error:${error}`,
          severity: "error",
          target: { kind: "package", package: info.package },
          title: `${info.package} in ${where}: a fact could not be read`,
          worktree: worktree.path,
        });
      }
      const behind = (info.translations?.stale.length ?? 0) + (info.translations?.unsourced.length ?? 0);
      if (behind > 0) {
        const total = info.translations?.count ?? behind;
        const unit = total === 1 ? "translation" : "translations";
        const verb = behind === 1 ? "no longer matches" : "no longer match";
        items.push({
          detail: `${behind} of ${total} ${unit} ${verb} English, blocking the next release until updated.`,
          id: `${worktree.path}:${info.package}:translations`,
          severity: "warning",
          target: { kind: "package", package: info.package },
          title: `${info.package} in ${where}: translations behind`,
          worktree: worktree.path,
        });
      }
      const release = info.release;
      if (
        worktree.isMain &&
        release !== null &&
        release.tag !== null &&
        release.commitsSince > 0 &&
        !release.isVersionRaised
      ) {
        const commits = `${release.commitsSince} ${release.commitsSince === 1 ? "commit" : "commits"}`;
        items.push({
          detail: `${commits} since ${released(release.tag)}, version not raised. Release it, or leave it if the changes don't reach consumers.`,
          id: `${worktree.path}:${info.package}:unreleased`,
          severity: "warning",
          target: { kind: "package", package: info.package },
          title: `${info.package} has unreleased changes on main`,
          worktree: worktree.path,
        });
      }
    }
  }
  items.push(...failedChecks(outcomes, worktrees), ...leftoverServers(state.servers.servers, worktrees));
  return [
    ...items.filter(({ severity }) => severity === "error"),
    ...items.filter(({ severity }) => severity !== "error"),
  ];
}

/**
 * The checks whose last outcome is a failure. Running a check again leaves the item until it, or a run
 * that covers it, passes, since only an outcome says how the check stands.
 */
function failedChecks(outcomes: readonly Run[], worktrees: readonly Worktree[]): AttentionItem[] {
  return outcomes
    .filter((run) => run.exitCode !== 0)
    .flatMap((run) => {
      const worktree = worktrees.find(({ path }) => path === run.worktree);
      if (worktree === undefined) {
        return [];
      }
      const check = ["hub", run.command, ...run.packages].join(" ");
      return [
        {
          detail:
            "Its output on the Checks page says what failed. Fix it and run the check again; the item clears once it passes.",
          id: checkKey(run),
          severity: "error",
          target: { kind: "run", run: run.id },
          title: `${check} failed in ${worktreeName(worktree)}`,
          worktree: run.worktree,
        } satisfies AttentionItem,
      ];
    });
}

/**
 * Servers left running from a worktree that no longer exists, so no branch can be using them. A server
 * that cannot be placed in a worktree is left out: whether anyone uses it cannot be told.
 */
function leftoverServers(servers: readonly Server[], worktrees: readonly Worktree[]): AttentionItem[] {
  // The tracker names a server's worktree as the worktree list does, so paths compare as they are.
  const paths = new Set(worktrees.map(({ path }) => path));
  return servers.flatMap((server) => {
    if (server.worktree === null || paths.has(server.worktree)) {
      return [];
    }
    const name =
      server.package !== null && server.script !== null ? `${server.package} › ${server.script}` : server.command;
    const port =
      server.ports.length === 0
        ? ""
        : ` to free ${server.ports.length === 1 ? "port" : "ports"} ${server.ports.join(", ")}`;
    return [
      {
        detail: `Running from ${server.worktree}, which is no longer a worktree here. Stop it${port}.`,
        id: `server:${server.pid}`,
        severity: "warning",
        target: { kind: "server", pid: server.pid },
        title: `${name} is left running from a removed worktree`,
        worktree: server.worktree,
      } satisfies AttentionItem,
    ];
  });
}

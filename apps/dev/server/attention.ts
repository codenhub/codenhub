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
 * Picks out what the maintainer should look at, from facts `hub` and git reported.
 *
 * It judges nothing itself: each item restates a fact a tool reported and says
 * what it means. Release position is read from the main checkout only, because
 * every branch carries commits since the last release by design; it is `main`
 * that is ready or not.
 * @param state Everything the page shows but this list, the main checkout first among the worktrees.
 * @returns Items, errors first, then packages in worktree order, then checks, then servers.
 */
export function findAttention(state: Omit<AppState, "attention">): AttentionItem[] {
  const { worktrees } = state;
  const items: AttentionItem[] = [];
  for (const worktree of worktrees) {
    const where = worktreeName(worktree);
    if (worktree.packagesError !== null) {
      items.push({
        detail: worktree.packagesError,
        id: `${worktree.path}:packages`,
        severity: "error",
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
          title: `${info.package} in ${where}: a fact could not be read`,
          worktree: worktree.path,
        });
      }
      const behind = (info.translations?.stale.length ?? 0) + (info.translations?.unsourced.length ?? 0);
      if (behind > 0) {
        items.push({
          detail: `${behind} of ${info.translations?.count} translation(s) no longer match their English, and block its next release until updated.`,
          id: `${worktree.path}:${info.package}:translations`,
          severity: "warning",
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
        items.push({
          detail: `${release.commitsSince} commit(s) since ${released(release.tag)}, version not raised. Release it, or leave it if the changes don't reach consumers.`,
          id: `${worktree.path}:${info.package}:unreleased`,
          severity: "warning",
          title: `${info.package} has unreleased changes on main`,
          worktree: worktree.path,
        });
      }
    }
  }
  items.push(...failedChecks(state.runs, worktrees), ...leftoverServers(state.servers.servers, worktrees));
  return [
    ...items.filter(({ severity }) => severity === "error"),
    ...items.filter(({ severity }) => severity !== "error"),
  ];
}

/**
 * The checks whose last run failed. A check is a command for a package, or for the whole worktree, in one
 * worktree, and its last run decides: running it again clears the item, and its result says whether it
 * returns. A stopped run says nothing about the code, and a release report's failure is its readiness,
 * which its own page shows.
 */
function failedChecks(runs: readonly Run[], worktrees: readonly Worktree[]): AttentionItem[] {
  const last = new Map<string, Run>();
  for (const run of runs) {
    last.set(`${run.worktree}:run:${run.command}:${run.package ?? ""}`, run);
  }
  return [...last]
    .filter(
      ([, run]) => run.command !== RELEASE_COMMAND && run.exitedAt !== null && !run.isStopped && run.exitCode !== 0,
    )
    .flatMap(([id, run]) => {
      const worktree = worktrees.find(({ path }) => path === run.worktree);
      if (worktree === undefined) {
        return [];
      }
      const check = run.package === null ? `hub ${run.command}` : `hub ${run.command} ${run.package}`;
      return [
        {
          detail:
            "Its output on the Checks page says what failed. Fix it and run the check again; the item clears once it passes.",
          id,
          severity: "error",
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
    const port = server.ports.length === 0 ? "" : ` to free port ${server.ports.join(", ")}`;
    return [
      {
        detail: `It runs from ${server.worktree}, which is no longer a worktree here, so no branch is using it. Stop it from the Servers page${port}.`,
        id: `server:${server.pid}`,
        severity: "warning",
        title: `${name} is left running from a removed worktree`,
        worktree: server.worktree,
      } satisfies AttentionItem,
    ];
  });
}

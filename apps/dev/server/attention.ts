import type { AttentionItem, Worktree } from "../shared/types.ts";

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
 * @param worktrees Every worktree, the main checkout first.
 * @returns Items, errors first, then in worktree order.
 */
export function findAttention(worktrees: readonly Worktree[]): AttentionItem[] {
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
  return [
    ...items.filter(({ severity }) => severity === "error"),
    ...items.filter(({ severity }) => severity !== "error"),
  ];
}

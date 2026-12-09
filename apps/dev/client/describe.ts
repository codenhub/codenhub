import type { PackageInfo, Worktree } from "../shared/types.ts";

/** Says how a worktree stands against `main`, in words. */
export function describeDivergence(worktree: Pick<Worktree, "ahead" | "behind">): string {
  const { ahead, behind } = worktree;
  if (ahead === null || behind === null) {
    return "not compared with main";
  }
  if (ahead === 0 && behind === 0) {
    return "same as main";
  }
  const parts: string[] = [];
  if (ahead > 0) {
    parts.push(`${ahead} commit${ahead === 1 ? "" : "s"} ahead`);
  }
  if (behind > 0) {
    parts.push(`${behind} behind`);
  }
  return `${parts.join(", ")} of main`;
}

/** Says how many uncommitted changes a worktree has. */
export function describeChanges(changes: number): string {
  if (changes === 0) {
    return "nothing uncommitted";
  }
  return `${changes} uncommitted file${changes === 1 ? "" : "s"}`;
}

/** Says how long ago an ISO timestamp was, coarsely: the page only needs to show whether a value is fresh. */
export function describeAge(iso: string | null, now: Date): string {
  if (iso === null) {
    return "not read yet";
  }
  const seconds = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (seconds < 10) {
    return "just now";
  }
  if (seconds < 60) {
    return `${seconds} s ago`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  return `${Math.floor(minutes / 60)} h ago`;
}

/** Says what a package has waiting for release. */
export function describeRelease(info: Pick<PackageInfo, "isPrivate" | "release">): string {
  if (info.isPrivate) {
    return "not published";
  }
  const { release } = info;
  if (release === null) {
    return "unknown";
  }
  if (release.tag === null) {
    return "never released";
  }
  if (release.commitsSince === 0) {
    return `nothing since ${release.tag}`;
  }
  const commits = `${release.commitsSince} commit${release.commitsSince === 1 ? "" : "s"} since ${release.tag}`;
  return release.isVersionRaised ? `${commits}, version raised` : `${commits}, version not raised`;
}

/** Says how a package's translations stand. */
export function describeTranslations(info: Pick<PackageInfo, "translations">): string {
  const { translations } = info;
  if (translations === null || translations.count === 0) {
    return "none";
  }
  const problems: string[] = [];
  if (translations.stale.length > 0) {
    problems.push(`${translations.stale.length} out of date`);
  }
  if (translations.unsourced.length > 0) {
    problems.push(`${translations.unsourced.length} without a source`);
  }
  return problems.length === 0 ? `${translations.count}, current` : `${translations.count}: ${problems.join(", ")}`;
}

/** Says the compressed size of a package's entry points, summed, as `size.json` records it. */
export function describeSize(info: Pick<PackageInfo, "size">): string {
  if (info.size === null) {
    return "not measured";
  }
  const gzip = Object.values(info.size.entrypoints).reduce((total, entry) => total + entry.gzip, 0);
  return gzip < 1024 ? `${gzip} B gzipped` : `${(gzip / 1024).toFixed(1)} kB gzipped`;
}

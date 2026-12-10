import type { PackageInfo, Worktree } from "../shared/types.ts";

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Says how a worktree stands against `main`, for a column headed "Against main". */
export function describeDivergence(worktree: Pick<Worktree, "ahead" | "behind">): string {
  const { ahead, behind } = worktree;
  if (ahead === null || behind === null) {
    return "Not compared";
  }
  if (ahead === 0 && behind === 0) {
    return "Up to date";
  }
  const parts: string[] = [];
  if (ahead > 0) {
    parts.push(`${ahead} ahead`);
  }
  if (behind > 0) {
    parts.push(`${behind} behind`);
  }
  return parts.join(", ");
}

/** Says how many files a worktree has uncommitted, for a column headed "Uncommitted". */
export function describeChanges(changes: number): string {
  return changes === 0 ? "None" : plural(changes, "file");
}

/** Says how long ago an ISO timestamp was, coarsely: the page only needs to show whether a value is fresh or an issue is old. */
export function describeAge(iso: string | null, now: Date): string {
  if (iso === null) {
    return "Not read yet";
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
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours} h ago`;
  }
  return `${Math.floor(hours / 24)} d ago`;
}

/** A package's release position: what to show, and whether it has changes its version does not yet carry. */
export interface ReleaseDescription {
  text: string;
  isPending: boolean;
}

/** Says what a package has waiting for release, for a column headed "Since release". */
export function describeRelease(info: Pick<PackageInfo, "isPrivate" | "release">): ReleaseDescription {
  const { release } = info;
  if (info.isPrivate) {
    return { isPending: false, text: "Not published" };
  }
  if (release === null) {
    return { isPending: false, text: "Unknown" };
  }
  if (release.tag === null) {
    return { isPending: false, text: "Never released" };
  }
  if (release.commitsSince === 0) {
    return { isPending: false, text: "Nothing new" };
  }
  const version = release.tag.slice(release.tag.lastIndexOf("@") + 1);
  const commits = `${plural(release.commitsSince, "commit")} since ${version}`;
  return release.isVersionRaised
    ? { isPending: false, text: `${commits}, version raised` }
    : { isPending: true, text: `${commits}, version not raised` };
}

/** Says how a package's translations stand, for a column headed "Translations". */
export function describeTranslations(info: Pick<PackageInfo, "translations">): string {
  const { translations } = info;
  if (translations === null || translations.count === 0) {
    return "None";
  }
  const behind = translations.stale.length + translations.unsourced.length;
  return behind === 0 ? String(translations.count) : `${behind} of ${translations.count} behind`;
}

/**
 * Says which version npm serves for a public package, for a column headed "On npm"; `null` for a private one.
 * @param info The package.
 * @param versions What npm last answered, by package name.
 */
export function describeRegistry(
  info: Pick<PackageInfo, "isPrivate" | "package">,
  versions: Readonly<Record<string, string | null>>,
): string | null {
  if (info.isPrivate) {
    return null;
  }
  if (!(info.package in versions)) {
    return "Unknown";
  }
  return versions[info.package] ?? "Not published";
}

/** Formats a byte count the way size reports do. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} kB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Says how a size changed since the last release, such as `+100 B (+10.0%)`.
 * @param now Bytes now, or `null` when the entrypoint is gone or the package did not build.
 * @param released Bytes at the last release, or `null` when that release recorded none.
 */
export function describeSizeChange(now: number | null, released: number | null): string {
  if (now === null) {
    return released === null ? "" : "Not measured now";
  }
  if (released === null) {
    return "Not recorded at release";
  }
  const change = now - released;
  if (change === 0) {
    return "No change";
  }
  const sign = change > 0 ? "+" : "−";
  // A share that rounds to nothing is left out rather than shown as 0.0%.
  const share = released === 0 ? 0 : (Math.abs(change) / released) * 100;
  const percent = share < 0.05 ? "" : ` (${sign}${share.toFixed(1)}%)`;
  return `${sign}${formatBytes(Math.abs(change))}${percent}`;
}

/** Says the gzipped size of a package's entry points, summed, as `size.json` records it; `null` when not measured. */
export function describeSize(info: Pick<PackageInfo, "size">): string | null {
  if (info.size === null) {
    return null;
  }
  return formatBytes(Object.values(info.size.entrypoints).reduce((total, entry) => total + entry.gzip, 0));
}

/**
 * A duration as the page shows it, such as `850 ms`, `2.1 s`, or `3 min 5 s`.
 * @param ms Milliseconds.
 */
export function describeDuration(ms: number): string {
  if (ms < 1_000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1_000).toFixed(1)} s`;
  }
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

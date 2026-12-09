/**
 * What the server sends the page. Shared by both, and nothing else: the facts
 * inside come from each worktree's own `hub`, never from code here.
 */

/** One package as `hub info --json` reports it, reduced to the fields the app reads. */
export interface PackageInfo {
  package: string;
  location: string;
  version: string | null;
  isPrivate: boolean;
  status: string | null;
  isDocumented: boolean;
  environments: string[];
  release: { tag: string | null; commitsSince: number; isVersionRaised: boolean } | null;
  translations: { count: number; stale: string[]; unsourced: string[] } | null;
  size: { bundler: string; entrypoints: Record<string, { minified: number; gzip: number }> } | null;
  errors: string[];
}

/** One git worktree and what is known about it. */
export interface Worktree {
  /** Absolute path, with forward slashes, as git prints it. */
  path: string;
  /** Branch name without `refs/heads/`, or `null` when the worktree is detached. */
  branch: string | null;
  /** Commit checked out. */
  head: string;
  /** Whether this is the repository's main checkout rather than an added worktree. */
  isMain: boolean;
  /** Commits on this worktree's HEAD that `main` lacks, or `null` when it could not be compared. */
  ahead: number | null;
  /** Commits on `main` that this worktree's HEAD lacks. */
  behind: number | null;
  /** Paths with uncommitted changes, untracked included. */
  changes: number;
  /** Packages as this worktree's `hub` reports them; `null` until read, or when they could not be. */
  packages: PackageInfo[] | null;
  /** Why reading `packages` failed: something to look at. */
  packagesError: string | null;
  /** Why `packages` cannot be read in this worktree as it stands, such as a branch older than `hub info`. Expected, not a fault. */
  packagesUnavailable: string | null;
  /** When `packages` was last read, as an ISO timestamp. */
  packagesReadAt: string | null;
  /** Whether `packages` is being read again right now. */
  isReading: boolean;
}

/** Something the maintainer should look at, with what it means. */
export interface AttentionItem {
  /** Stable identity across refreshes, so the page can keep what it shows steady. */
  id: string;
  severity: "warning" | "error";
  /** Worktree path it concerns. */
  worktree: string;
  /** What is wrong, in one line. */
  title: string;
  /** What it means or what can be done about it. */
  detail: string;
}

/** Everything the page shows. */
export interface AppState {
  worktrees: Worktree[];
  attention: AttentionItem[];
  /** When the worktree list was last read, as an ISO timestamp. */
  updatedAt: string;
}

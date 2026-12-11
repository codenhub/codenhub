import type { PackageInfo, SizeRecord, UnreleasedCommit, Worktree } from "../shared/types.ts";

// What the page fetches on demand, beside the state, kept between renders. Each cache calls
// `onChange` when what it would show changes, so the view renders again.

/** A size record as the page has it: loading, read, or why it could not be. */
export type SizeRecordState = SizeRecord | "loading" | string;

/** Whole size records the page asked for, by worktree, package, and bundle hash, so a new build is asked for again. */
export function createSizeRecords(
  fetchRecord: (worktree: string, name: string) => Promise<SizeRecord | string>,
  onChange: () => void,
): {
  get: (worktree: Worktree, info: PackageInfo) => SizeRecordState | undefined;
  load: (worktree: Worktree, info: PackageInfo) => Promise<void>;
} {
  const records = new Map<string, SizeRecordState>();
  const keyOf = (worktree: Worktree, info: PackageInfo): string => {
    const hashes = Object.values(info.size?.entrypoints ?? {}).map(({ sha256 }) => sha256 ?? "");
    return JSON.stringify([worktree.path, info.package, hashes]);
  };
  return {
    get: (worktree, info) => records.get(keyOf(worktree, info)),
    load: async (worktree, info) => {
      const key = keyOf(worktree, info);
      records.set(key, "loading");
      onChange();
      records.set(key, await fetchRecord(worktree.path, info.package));
      onChange();
    },
  };
}

/**
 * Commit lists the page asked for, by worktree and package, with when that worktree's packages were read.
 * `get` asks again once the packages were read since, keeping the last list while the next loads; a list is
 * `null` when the worktree's hub does not list them. When the app cannot be reached, it keeps what it had
 * and asks with the next read of the packages.
 */
export function createCommitLists(
  fetchCommits: (worktree: string, name: string) => Promise<UnreleasedCommit[] | null>,
  onChange: () => void,
): { get: (worktree: Worktree, info: PackageInfo) => UnreleasedCommit[] | null } {
  const lists = new Map<string, { readAt: string | null; commits: UnreleasedCommit[] | null }>();

  async function load(worktree: Worktree, info: PackageInfo, key: string): Promise<void> {
    const readAt = worktree.packagesReadAt;
    lists.set(key, { commits: lists.get(key)?.commits ?? null, readAt });
    try {
      const commits = await fetchCommits(worktree.path, info.package);
      if (lists.get(key)?.readAt === readAt) {
        lists.set(key, { commits, readAt });
        onChange();
      }
    } catch {
      // Kept as it was; the next read of the packages asks again.
    }
  }

  return {
    get: (worktree, info) => {
      const key = JSON.stringify([worktree.path, info.package]);
      const loaded = lists.get(key);
      if (loaded?.readAt !== worktree.packagesReadAt) {
        void load(worktree, info, key);
      }
      return loaded?.commits ?? null;
    },
  };
}

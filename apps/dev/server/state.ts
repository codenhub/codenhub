import type { AppState, Worktree } from "../shared/types.ts";
import { findAttention } from "./attention.ts";
import { listWorktrees, readWorktreeStatus } from "./git.ts";
import { readPackages, type PackagesResult } from "./hub.ts";
import type { Runner } from "./run.ts";

/** What the tracker reads, replaceable in tests. */
export interface TrackerSources {
  root: string;
  run: Runner;
  readPackages?: (worktree: string, run: Runner) => Promise<PackagesResult>;
  now?: () => Date;
}

/** Keeps the state of every worktree current, and says when it changed. */
export interface Tracker {
  /** The latest state. */
  current(): AppState;
  /** Reads git state for every worktree, and queues a package read where it changed. */
  refresh(options?: { force?: boolean }): Promise<void>;
  /** Calls `listener` after every change; returns a function that stops it. */
  subscribe(listener: (state: AppState) => void): () => void;
  /** Resolves once no package read is queued or running. Used by tests. */
  idle(): Promise<void>;
}

/**
 * Creates the tracker.
 *
 * Git state is cheap and read on every refresh. `hub info` is not, so it runs
 * again only for a worktree whose HEAD or uncommitted changes moved since it
 * last ran, one worktree at a time, so a refresh never starts a dozen `hub`
 * processes at once on a machine that is also running agents.
 */
export function createTracker(sources: TrackerSources): Tracker {
  const read = sources.readPackages ?? readPackages;
  const now = sources.now ?? (() => new Date());
  const worktrees = new Map<string, Worktree>();
  /** What each worktree looked like when its packages were last read. */
  const fingerprints = new Map<string, string>();
  const listeners = new Set<(state: AppState) => void>();
  const queue: string[] = [];
  let updatedAt = now().toISOString();
  let draining: Promise<void> | undefined;

  const current = (): AppState => {
    const list = [...worktrees.values()];
    return { attention: findAttention(list), updatedAt, worktrees: list };
  };
  const emit = (): void => {
    const state = current();
    for (const listener of listeners) {
      listener(state);
    }
  };

  const drain = async (): Promise<void> => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const worktree = worktrees.get(path);
      if (worktree === undefined) {
        continue;
      }
      worktrees.set(path, { ...worktree, isReading: true });
      emit();
      // oxlint-disable-next-line no-await-in-loop -- one worktree at a time, so hub processes never pile up
      const result = await read(path, sources.run);
      const latest = worktrees.get(path);
      if (latest === undefined) {
        continue;
      }
      worktrees.set(path, {
        ...latest,
        isReading: false,
        // A failed read keeps the last packages it had; a worktree that cannot be read at all has none.
        packages: "packages" in result ? result.packages : "unavailable" in result ? null : latest.packages,
        packagesError: "error" in result ? result.error : null,
        packagesUnavailable: "unavailable" in result ? result.unavailable : null,
        packagesReadAt: now().toISOString(),
      });
      emit();
    }
    draining = undefined;
  };
  const enqueue = (path: string): void => {
    if (!queue.includes(path)) {
      queue.push(path);
    }
    draining ??= drain();
  };

  return {
    current,
    idle: async () => {
      while (draining !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- a drain can end while another refresh queues the next
        await draining;
      }
    },
    refresh: async ({ force = false } = {}) => {
      const listed = await listWorktrees(sources.root, sources.run);
      const statuses = await Promise.all(listed.map(({ path }) => readWorktreeStatus(path, sources.run)));
      const seen = new Set<string>();
      let changed = false;
      listed.forEach((entry, index) => {
        const status = statuses[index]!;
        seen.add(entry.path);
        const previous = worktrees.get(entry.path);
        const next: Worktree = {
          ahead: status.ahead,
          behind: status.behind,
          branch: entry.branch,
          changes: status.changes,
          head: entry.head,
          isMain: entry.isMain,
          isReading: previous?.isReading ?? false,
          packages: previous?.packages ?? null,
          packagesError: previous?.packagesError ?? null,
          packagesUnavailable: previous?.packagesUnavailable ?? null,
          packagesReadAt: previous?.packagesReadAt ?? null,
          path: entry.path,
        };
        if (JSON.stringify(previous) !== JSON.stringify(next)) {
          changed = true;
        }
        worktrees.set(entry.path, next);
        const fingerprint = `${entry.head}\n${status.status}`;
        if (force || fingerprints.get(entry.path) !== fingerprint) {
          fingerprints.set(entry.path, fingerprint);
          enqueue(entry.path);
        }
      });
      for (const path of worktrees.keys()) {
        if (!seen.has(path)) {
          worktrees.delete(path);
          fingerprints.delete(path);
          changed = true;
        }
      }
      updatedAt = now().toISOString();
      if (changed) {
        emit();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

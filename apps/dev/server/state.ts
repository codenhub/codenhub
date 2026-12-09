import type { AppState, GitHubState, PackageInfo, Worktree } from "../shared/types.ts";
import { findAttention } from "./attention.ts";
import { listWorktrees, readChangedFiles, readWorktreeStatus, touchedPackages } from "./git.ts";
import { readGitHub, type GitHubResult } from "./github.ts";
import { readPackages, type PackagesResult } from "./hub.ts";
import type { Runner } from "./run.ts";

/** What the tracker reads, replaceable in tests. */
export interface TrackerSources {
  root: string;
  run: Runner;
  readPackages?: (worktree: string, run: Runner) => Promise<PackagesResult>;
  readGitHub?: (root: string, run: Runner) => Promise<GitHubResult>;
  now?: () => Date;
}

/** How long issues and pull requests are kept before a refresh reads them again; a forced refresh always does. */
export const GITHUB_MAX_AGE_MS = 3 * 60_000;

/**
 * Which packages each worktree's changes touch, by the folders packages live in. A worktree's own
 * packages say where a package it adds lives; the main checkout's say it for a branch whose `hub`
 * cannot report packages, so an old branch still shows what it works on.
 */
function withTouched(worktrees: readonly Worktree[], changedFiles: ReadonlyMap<string, string[] | null>): Worktree[] {
  const mainPackages = worktrees.find(({ isMain }) => isMain)?.packages ?? null;
  return worktrees.map((worktree) => {
    const files = changedFiles.get(worktree.path) ?? null;
    if (files === null || (mainPackages === null && worktree.packages === null)) {
      return { ...worktree, touched: null };
    }
    const folders = new Map<string, Pick<PackageInfo, "package" | "location">>();
    for (const info of [...(mainPackages ?? []), ...(worktree.packages ?? [])]) {
      folders.set(info.package, info);
    }
    return { ...worktree, touched: touchedPackages(files, [...folders.values()]) };
  });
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
  const readIssues = sources.readGitHub ?? readGitHub;
  const now = sources.now ?? (() => new Date());
  const worktrees = new Map<string, Worktree>();
  /** Files each worktree changed, read again only when its fingerprint moves. */
  const changedFiles = new Map<string, string[] | null>();
  let github: GitHubState = { error: null, isReading: false, issues: [], pullRequests: [], readAt: null };
  /** What each worktree looked like when its packages were last read. */
  const fingerprints = new Map<string, string>();
  const listeners = new Set<(state: AppState) => void>();
  const queue: string[] = [];
  let updatedAt = now().toISOString();
  let draining: Promise<void> | undefined;

  const current = (): AppState => {
    const list = withTouched([...worktrees.values()], changedFiles);
    return { attention: findAttention(list), github, updatedAt, worktrees: list };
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
  let readingGitHub: Promise<void> | undefined;
  const refreshGitHub = async (): Promise<void> => {
    github = { ...github, isReading: true };
    emit();
    try {
      const result = await readIssues(sources.root, sources.run);
      github =
        "error" in result
          ? { ...github, error: result.error, isReading: false, readAt: now().toISOString() }
          : { ...result, error: null, isReading: false, readAt: now().toISOString() };
      emit();
    } finally {
      readingGitHub = undefined;
    }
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
      await readingGitHub;
    },
    refresh: async ({ force = false } = {}) => {
      const githubAge = github.readAt === null ? Infinity : now().getTime() - Date.parse(github.readAt);
      if (readingGitHub === undefined && (force || githubAge >= GITHUB_MAX_AGE_MS)) {
        readingGitHub = refreshGitHub();
      }
      const listed = await listWorktrees(sources.root, sources.run);
      const statuses = await Promise.all(listed.map(({ path }) => readWorktreeStatus(path, sources.run)));
      const seen = new Set<string>();
      const moved: { path: string; status: string }[] = [];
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
          touched: null,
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
          moved.push({ path: entry.path, status: status.status });
          enqueue(entry.path);
        }
      });
      const files = await Promise.all(moved.map(({ path, status }) => readChangedFiles(path, status, sources.run)));
      moved.forEach(({ path }, index) => {
        changedFiles.set(path, files[index]!);
        changed = true;
      });
      for (const path of worktrees.keys()) {
        if (!seen.has(path)) {
          worktrees.delete(path);
          fingerprints.delete(path);
          changedFiles.delete(path);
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

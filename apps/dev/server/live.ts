import { watch as watchFolder } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { AppState } from "../shared/types.ts";
import type { Tracker } from "./state.ts";

/** How long the app waits after a change on disk before reading, so a burst of writes is read once. */
export const SETTLE_MS = 250;

/** How often the app lists worktrees, and reads git state where it cannot watch. */
export const POLL_MS = 5_000;

/** How often the app reads every worktree even while watching, for a change a watcher missed. */
export const SAFETY_MS = 60_000;

/**
 * Folders whose files never change what the app reads: what git leaves out and builds rewrite, and the
 * main checkout's git folder, which the shared git folder's watcher covers.
 */
const IGNORED = new Set([
  "node_modules",
  "dist",
  "coverage",
  "test-results",
  "playwright-report",
  ".astro",
  ".wrangler",
]);

/** A path in one spelling, since git writes forward slashes on Windows and a drive letter's case varies. */
function samePath(path: string): string {
  const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? slashed.toLowerCase() : slashed;
}

function segments(file: string): string[] {
  return file.split(/[\\/]/).filter((part) => part !== "");
}

/**
 * Whether a change to a file in a worktree can change what the app reads from it.
 * @param file The file, from the worktree's root, or `null` when the watcher did not say.
 */
export function isWorktreeChange(file: string | null): boolean {
  if (file === null) {
    return true;
  }
  const parts = segments(file);
  return parts[0] !== ".git" && !parts.some((part) => IGNORED.has(part));
}

/** What a change in the shared git folder touches. */
export type CommonChange =
  /** The registry of servers `hub` started. */
  | { kind: "servers" }
  /** One linked worktree's own git state, such as its HEAD or index, by its folder's name under `worktrees`. */
  | { kind: "worktree"; name: string }
  /** The main checkout's own HEAD or index. */
  | { kind: "main" }
  /** Refs every worktree is compared with, such as `origin/main`. */
  | { kind: "all" };

/**
 * Says what a change in the shared git folder touches, or `null` for one that touches nothing the app shows,
 * such as a new object or a lock file.
 * @param file The file, from the shared git folder, or `null` when the watcher did not say.
 */
export function readCommonChange(file: string | null): CommonChange | null {
  if (file === null) {
    return { kind: "all" };
  }
  const parts = segments(file);
  const [first, second] = parts;
  if (first === undefined || first === "objects" || first === "logs" || parts.at(-1)!.endsWith(".lock")) {
    return null;
  }
  if (first === "codenhub") {
    return second === "servers" ? { kind: "servers" } : null;
  }
  if (first === "worktrees") {
    return second === undefined ? null : { kind: "worktree", name: second };
  }
  return first === "HEAD" || first === "index" ? { kind: "main" } : { kind: "all" };
}

/** Starts watching a folder and every folder in it; replaced in tests. */
export type FolderWatcher = (
  path: string,
  onChange: (file: string | null) => void,
  onError: (error: Error) => void,
) => { close(): void };

const watchTree: FolderWatcher = (path, onChange, onError) => {
  const watcher = watchFolder(path, { recursive: true }, (_event, file) => {
    onChange(file === null ? null : String(file));
  });
  watcher.on("error", onError);
  return watcher;
};

/** Keeps the tracker current from changes on disk. */
export interface Live {
  /** Stops watching and polling. */
  close(): void;
}

export interface LiveOptions {
  tracker: Pick<Tracker, "current" | "refresh" | "refreshServers" | "subscribe">;
  /** The folder every worktree shares, or `null` when git could not say. */
  commonDir: string | null;
  watch?: FolderWatcher;
  /** Reads a linked worktree's `gitdir` file, which names its folder; replaced in tests. */
  readGitDir?: (file: string) => Promise<string>;
  /** Where to say that a folder could not be watched. */
  log?: (message: string) => void;
  now?: () => number;
}

/**
 * Watches every worktree and the folder they share, and reads a worktree again shortly after its files
 * change. Lists worktrees every five seconds, which finds new and removed ones and keeps GitHub, npm, and
 * servers on their own schedules; reads every worktree once a minute, and every five seconds any worktree
 * it could not watch.
 */
export function startLive(options: LiveOptions): Live {
  const { tracker, commonDir } = options;
  const watch = options.watch ?? watchTree;
  const readGitDir = options.readGitDir ?? ((file: string) => readFile(file, "utf8"));
  const log = options.log ?? ((message: string) => console.error(message));
  const now = options.now ?? Date.now;
  const watchers = new Map<string, { close(): void }>();
  /** Worktrees read on every poll, since watching them failed. */
  const unwatched = new Set<string>();
  let isCommonWatched = false;
  let lastFull = now();

  const pending = new Set<string>();
  let isAllPending = false;
  let isPollPending = false;
  let isServersPending = false;
  let isRunning = false;
  let settle: ReturnType<typeof setTimeout> | undefined;

  // One read at a time; what changes meanwhile is merged into the next.
  const pump = async (): Promise<void> => {
    if (isRunning) {
      return;
    }
    isRunning = true;
    try {
      while (isAllPending || isPollPending || isServersPending || pending.size > 0) {
        const isAll = isAllPending;
        const only = new Set([...pending, ...(isPollPending ? unwatched : [])]);
        const isRead = isAll || isPollPending || pending.size > 0;
        const isServers = isServersPending;
        isAllPending = false;
        isPollPending = false;
        isServersPending = false;
        pending.clear();
        try {
          if (isAll) {
            lastFull = now();
          }
          // oxlint-disable-next-line no-await-in-loop -- reads run one after another by design
          await (isRead ? tracker.refresh(isAll ? {} : { only }) : undefined);
          // oxlint-disable-next-line no-await-in-loop -- reads run one after another by design
          await (isServers ? tracker.refreshServers() : undefined);
        } catch (error) {
          log(error instanceof Error ? error.message : String(error));
        }
      }
    } finally {
      isRunning = false;
    }
  };

  const soon = (): void => {
    settle ??= setTimeout(() => {
      settle = undefined;
      void pump();
    }, SETTLE_MS);
  };

  const forget = (path: string): void => {
    watchers.get(path)?.close();
    watchers.delete(path);
    unwatched.add(path);
  };

  const watchWorktree = (path: string): void => {
    try {
      watchers.set(
        path,
        watch(
          path,
          (file) => {
            if (isWorktreeChange(file)) {
              pending.add(path);
              soon();
            }
          },
          (error) => {
            log(`Stopped watching ${path} (${error.message}); reading it every five seconds instead.`);
            forget(path);
          },
        ),
      );
    } catch (error) {
      log(
        `Could not watch ${path} (${error instanceof Error ? error.message : String(error)}); reading it every five seconds instead.`,
      );
      unwatched.add(path);
    }
  };

  // A linked worktree's `gitdir` file names its `.git` file, in the worktree's own folder.
  const onCommonChange = async (change: CommonChange): Promise<void> => {
    if (change.kind === "servers") {
      isServersPending = true;
    } else if (change.kind === "all") {
      isAllPending = true;
    } else if (change.kind === "main") {
      const main = tracker.current().worktrees.find(({ isMain }) => isMain);
      if (main !== undefined) {
        pending.add(main.path);
      }
    } else {
      try {
        const gitFile = (await readGitDir(join(commonDir!, "worktrees", change.name, "gitdir"))).trim();
        const folder = samePath(dirname(gitFile));
        const listed = tracker.current().worktrees.find(({ path }) => samePath(path) === folder);
        if (listed === undefined) {
          isAllPending = true;
        } else {
          pending.add(listed.path);
        }
      } catch {
        isAllPending = true;
      }
    }
    soon();
  };

  let common: { close(): void } | undefined;
  if (commonDir !== null) {
    try {
      common = watch(
        commonDir,
        (file) => {
          const change = readCommonChange(file);
          if (change !== null) {
            void onCommonChange(change);
          }
        },
        (error) => {
          log(`Stopped watching ${commonDir} (${error.message}); reading every worktree every five seconds instead.`);
          common?.close();
          isCommonWatched = false;
        },
      );
      isCommonWatched = true;
    } catch (error) {
      log(
        `Could not watch ${commonDir} (${error instanceof Error ? error.message : String(error)}); reading every worktree every five seconds instead.`,
      );
    }
  }

  // Watches what the tracker lists, as worktrees come and go.
  const sync = (state: AppState): void => {
    const paths = new Set(state.worktrees.map(({ path }) => path));
    for (const path of paths) {
      if (!watchers.has(path) && !unwatched.has(path)) {
        watchWorktree(path);
      }
    }
    for (const path of [...watchers.keys(), ...unwatched]) {
      if (!paths.has(path)) {
        watchers.get(path)?.close();
        watchers.delete(path);
        unwatched.delete(path);
      }
    }
  };
  const unsubscribe = tracker.subscribe(sync);
  sync(tracker.current());

  const poll = setInterval(() => {
    if (!isCommonWatched || now() - lastFull >= SAFETY_MS) {
      isAllPending = true;
    } else {
      isPollPending = true;
    }
    void pump();
  }, POLL_MS);
  poll.unref();

  return {
    close: () => {
      clearInterval(poll);
      clearTimeout(settle);
      unsubscribe();
      common?.close();
      for (const watcher of watchers.values()) {
        watcher.close();
      }
      watchers.clear();
    },
  };
}

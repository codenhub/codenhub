import { existsSync, watch as watchFolder } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, posix, win32 } from "node:path";

import type { AppState } from "../shared/types.ts";
import { samePath } from "./git.ts";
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
  /** A local branch's ref, which moves the worktrees on that branch. */
  | { kind: "branch"; name: string }
  /** Refs every worktree is compared with, such as `origin/main`, and the tags every release position counts from. */
  | { kind: "all" };

/** The branches every worktree is compared with: `origin/main`, or `main` in a clone without it. */
const COMPARED_REFS = new Set(["refs/remotes/origin/main", "refs/heads/main"]);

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
  if (first === "HEAD" || first === "index") {
    return parts.length === 1 ? { kind: "main" } : null;
  }
  if (first === "packed-refs" || COMPARED_REFS.has(parts.join("/")) || (first === "refs" && second === "tags")) {
    return { kind: "all" };
  }
  if (first === "refs" && second === "heads" && parts.length > 2) {
    return { kind: "branch", name: parts.slice(2).join("/") };
  }
  // The rest moves no worktree: FETCH_HEAD, which every fetch rewrites, other remotes' branches, the stash,
  // the config, hooks, and what a rebase or a commit keeps while it runs.
  return null;
}

/**
 * Whether a change says its watcher has ended: on Windows, a recursively watched folder that is deleted floods
 * its watcher with the folder's own absolute path, such as `\\?\C:\wt`, and never reports an error.
 */
function isWatcherEnded(file: string | null, root: string, exists: (path: string) => boolean): boolean {
  return (file !== null && (win32.isAbsolute(file) || posix.isAbsolute(file))) || !exists(root);
}

/** Folders of the shared git folder whose changes `readCommonChange` leaves out, and which are never watched. */
const IGNORED_COMMON = new Set(["objects", "logs"]);

/**
 * Starts watching a folder and every folder in it but those `ignore` names, by their path from the folder;
 * replaced in tests.
 */
export type FolderWatcher = (
  path: string,
  onChange: (file: string | null) => void,
  onError: (error: Error) => void,
  ignore: (file: string) => boolean,
) => { close(): void };

/**
 * Creates the watcher of a folder and every folder in it, through Node's own recursive watch. Folders it
 * ignores are left out before they are watched: on Linux, Node adds a watch for each folder, so filtering
 * changes afterwards would still walk every folder of `node_modules`.
 */
export function createTreeWatcher(watch: typeof watchFolder = watchFolder): FolderWatcher {
  return (path, onChange, onError, ignore) => {
    const watcher = watch(path, { ignore, recursive: true }, (_event, file) => {
      onChange(file === null ? null : String(file));
    });
    watcher.on("error", onError);
    return watcher;
  };
}

/** Keeps the tracker current from changes on disk. */
export interface Live {
  /**
   * Reads everything again, forced, once the read under way ends, so it never races a read the watchers queued.
   * @throws What the read threw.
   */
  refresh(): Promise<void>;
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
  /** Whether a watched folder is still there; replaced in tests. */
  exists?: (path: string) => boolean;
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
  const watch = options.watch ?? createTreeWatcher();
  const readGitDir = options.readGitDir ?? ((file: string) => readFile(file, "utf8"));
  const exists = options.exists ?? existsSync;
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
  /** Manual refreshes waiting for the next forced read, which settles each of them. */
  let forced: { resolve(): void; reject(error: unknown): void }[] = [];
  let isRunning = false;
  let settle: ReturnType<typeof setTimeout> | undefined;

  // One read at a time; what changes meanwhile is merged into the next.
  const pump = async (): Promise<void> => {
    if (isRunning) {
      return;
    }
    isRunning = true;
    try {
      while (forced.length > 0 || isAllPending || isPollPending || isServersPending || pending.size > 0) {
        const waiting = forced;
        forced = [];
        const isForced = waiting.length > 0;
        const isAll = isAllPending || isForced;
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
          await (isForced
            ? tracker.refresh({ force: true })
            : isRead
              ? tracker.refresh(isAll ? {} : { only })
              : undefined);
          // A forced read lists servers again itself.
          // oxlint-disable-next-line no-await-in-loop -- reads run one after another by design
          await (isServers && !isForced ? tracker.refreshServers() : undefined);
          for (const waiter of waiting) {
            waiter.resolve();
          }
        } catch (error) {
          if (isForced) {
            for (const waiter of waiting) {
              waiter.reject(error);
            }
          } else {
            log(error instanceof Error ? error.message : String(error));
          }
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

  /** Every listed worktree's folder, as `samePath` spells it, so a worktree nested in another's is told apart. */
  let listedFolders: string[] = [];
  // A worktree nested in another's folder, such as an agent's under `.claude/worktrees`, has its own watcher.
  const isInNested = (path: string, file: string): boolean => {
    const folder = `${samePath(join(path, file))}/`;
    const root = samePath(path);
    return listedFolders.some((other) => other.startsWith(`${root}/`) && folder.startsWith(`${other}/`));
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
            if (isWatcherEnded(file, path, exists)) {
              // Watched again on the next poll while the worktree is listed, and read then.
              watchers.get(path)?.close();
              watchers.delete(path);
              pending.add(path);
            } else if (isWorktreeChange(file) && (file === null || !isInNested(path, file))) {
              pending.add(path);
              soon();
            }
          },
          (error) => {
            log(`Stopped watching ${path} (${error.message}); reading it every five seconds instead.`);
            forget(path);
          },
          (file) => !isWorktreeChange(file) || isInNested(path, file),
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
    } else if (change.kind === "branch") {
      for (const listed of tracker.current().worktrees) {
        if (listed.branch === change.name) {
          pending.add(listed.path);
        }
      }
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
          if (isCommonWatched && isWatcherEnded(file, commonDir, exists)) {
            log(`Stopped watching ${commonDir}, which is gone; reading every worktree every five seconds instead.`);
            common?.close();
            isCommonWatched = false;
            return;
          }
          const change = isCommonWatched ? readCommonChange(file) : null;
          if (change !== null) {
            void onCommonChange(change);
          }
        },
        (error) => {
          log(`Stopped watching ${commonDir} (${error.message}); reading every worktree every five seconds instead.`);
          common?.close();
          isCommonWatched = false;
        },
        (file) => IGNORED_COMMON.has(segments(file)[0] ?? ""),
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
    listedFolders = [...paths].map(samePath);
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
    sync(tracker.current());
    if (!isCommonWatched || now() - lastFull >= SAFETY_MS) {
      isAllPending = true;
    } else {
      isPollPending = true;
    }
    void pump();
  }, POLL_MS);
  poll.unref();

  return {
    refresh: () =>
      new Promise<void>((resolve, reject) => {
        forced.push({ reject, resolve });
        void pump();
      }),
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

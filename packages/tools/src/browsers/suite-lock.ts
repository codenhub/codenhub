import { tmpdir } from "node:os";
import { join } from "node:path";

import { withLock, type LockKind, type LockOptions } from "../process/lock.ts";

/** Names the holder of the browser suite lock to the processes it starts, as `<pid>@<startedAt>`. */
export const BROWSER_LOCK_VARIABLE = "CODENHUB_BROWSER_LOCK";

const BROWSER_LOCK: LockKind = {
  holder: "browser tests another run started on this machine",
  variable: BROWSER_LOCK_VARIABLE,
};

/** How {@link withBrowserLock} finds and waits for the lock. Replaced in tests. */
export interface BrowserLockOptions extends LockOptions {
  /** Lock file; defaults to `codenhub/browser-lock.json` in the system's temporary folder. */
  file?: string;
}

/**
 * Runs browser suites while holding a lock for the whole machine, so two runs, from two worktrees
 * or clones, never run their suites at once, as {@link withLock} describes; the second waits.
 *
 * Each suite's test server listens on a fixed port, which a run in another checkout would take,
 * or whose server Playwright would reuse and test. And the browser worker budget is sized for one
 * run on the machine: two at once starve each other's first tests into timeouts
 * (codenhub/codenhub#1134). The lock is in the temporary folder rather than in Git's, because
 * ports and processors are shared by every checkout on the machine, not only by worktrees.
 * @param root The worktree root, named to whoever waits.
 * @param work The browser suites.
 * @param options Lock file, environment, and waiting, replaced in tests.
 * @returns What the suites return.
 */
export async function withBrowserLock<T>(
  root: string,
  work: () => Promise<T>,
  options: BrowserLockOptions = {},
): Promise<T> {
  return withLock(options.file ?? join(tmpdir(), "codenhub", "browser-lock.json"), BROWSER_LOCK, work, {
    command: `hub ${process.argv.slice(2).join(" ")} in ${root}`,
    ...options,
  });
}

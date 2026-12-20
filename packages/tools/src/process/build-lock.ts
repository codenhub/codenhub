import { execFileSync } from "node:child_process";
import { join } from "node:path";

import type { CommandSpec } from "./execute.ts";
import { withHeldLock, withLock, type LockKind, type LockOptions } from "./lock.ts";

/**
 * Names the holder of the build lock to the processes it starts, as `<pid>@<startedAt>`, so a `hub`
 * a build runs, such as one a package script calls, builds under that lock instead of waiting on it.
 */
export const BUILD_LOCK_VARIABLE = "CODENHUB_BUILD_LOCK";

const BUILD_LOCK: LockKind = { holder: "another build in this worktree", variable: BUILD_LOCK_VARIABLE };

/** How {@link withBuildLock} finds and waits for the lock. Replaced in tests. */
export interface BuildLockOptions extends LockOptions {
  /** Lock file; defaults to `codenhub/build-lock.json` in the worktree's own Git directory. */
  file?: string;
}

function findLockFile(cwd: string): string | undefined {
  try {
    // The worktree's own Git directory, not the shared one: other worktrees build their own files.
    const gitDirectory = execFileSync("git", ["rev-parse", "--absolute-git-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
    return join(gitDirectory, "codenhub", "build-lock.json");
  } catch {
    return undefined;
  }
}

/**
 * Gives a command the holder of the build lock this process holds now, for a command whose
 * environment was put together before the lock was taken.
 * @param spec Command to run.
 * @returns The command, with {@link BUILD_LOCK_VARIABLE} as this process has it now.
 */
export function withHeldBuildLock(spec: CommandSpec): CommandSpec {
  return withHeldLock(spec, BUILD_LOCK_VARIABLE);
}

/**
 * Runs a build while holding the worktree's build lock, so two builds in one worktree, from two
 * terminals, agents, or the development app, never write the same files at once, as
 * {@link withLock} describes. Outside a Git repository there is no lock.
 * @param cwd A folder in the worktree.
 * @param work The build.
 * @param options Lock file, environment, and waiting, replaced in tests.
 * @returns What the build returns.
 */
export async function withBuildLock<T>(
  cwd: string,
  work: () => Promise<T>,
  options: BuildLockOptions = {},
): Promise<T> {
  const file = options.file ?? findLockFile(cwd);
  return file === undefined ? work() : withLock(file, BUILD_LOCK, work, options);
}

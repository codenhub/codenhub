import { execFileSync } from "node:child_process";

/**
 * Finds a worktree's own Git directory, not the one it shares with other worktrees.
 * @param cwd A folder in the worktree.
 * @returns Absolute path, or `undefined` outside a Git repository.
 */
export function findGitDirectory(cwd: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "--absolute-git-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  } catch {
    return undefined;
  }
}

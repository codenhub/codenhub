import type { Runner } from "./run.ts";

/** A worktree as `git worktree list --porcelain` lists it. */
export interface ListedWorktree {
  path: string;
  head: string;
  branch: string | null;
  isMain: boolean;
}

/**
 * Parses `git worktree list --porcelain`.
 *
 * The first entry is always the main checkout. A bare repository entry has no
 * checkout to show and is left out, and so is one git marks prunable, whose
 * folder no longer exists.
 * @param output Standard output of the command.
 * @returns Worktrees in the order git lists them.
 */
export function parseWorktreeList(output: string): ListedWorktree[] {
  const worktrees: ListedWorktree[] = [];
  for (const [index, block] of output.replace(/\r\n/g, "\n").split(/\n\n+/).entries()) {
    const lines = block.split("\n").filter((line) => line !== "");
    const field = (name: string): string | undefined =>
      lines.find((line) => line === name || line.startsWith(`${name} `))?.slice(name.length + 1);
    const path = field("worktree");
    if (path === undefined || field("bare") !== undefined || field("prunable") !== undefined) {
      continue;
    }
    const branch = field("branch");
    worktrees.push({
      branch: branch === undefined ? null : branch.replace(/^refs\/heads\//, ""),
      head: field("HEAD") ?? "",
      isMain: index === 0,
      path,
    });
  }
  return worktrees;
}

/**
 * Parses `git rev-list --left-right --count <base>...HEAD`.
 * @param output Standard output, two counts separated by whitespace.
 * @returns Commits only on the base, and only on HEAD, or `null` when the output is not two counts.
 */
export function parseAheadBehind(output: string): { ahead: number; behind: number } | null {
  const match = /^(\d+)\s+(\d+)$/.exec(output.trim());
  return match === null ? null : { ahead: Number(match[2]), behind: Number(match[1]) };
}

/**
 * Lists the worktrees of the repository at `root`.
 * @throws When git cannot list them.
 */
export async function listWorktrees(root: string, run: Runner): Promise<ListedWorktree[]> {
  const result = await run("git", ["worktree", "list", "--porcelain"], root);
  if (!result.isSuccess) {
    throw new Error(`git could not list the worktrees of ${root}: ${result.stderr.trim()}`);
  }
  return parseWorktreeList(result.stdout);
}

/** Cheap state of one worktree, read on every refresh. */
export interface WorktreeStatus {
  /** `git status --porcelain` output; a change in it means the worktree changed. */
  status: string;
  changes: number;
  ahead: number | null;
  behind: number | null;
}

/**
 * Reads a worktree's uncommitted changes and its distance from `main`.
 *
 * It compares with `origin/main` when the clone has it, since agents branch
 * from it and a local `main` is often behind, and falls back to `main`.
 */
export async function readWorktreeStatus(path: string, run: Runner): Promise<WorktreeStatus> {
  const [status, remote] = await Promise.all([
    run("git", ["status", "--porcelain"], path),
    run("git", ["rev-list", "--left-right", "--count", "origin/main...HEAD"], path),
  ]);
  const counts = remote.isSuccess
    ? parseAheadBehind(remote.stdout)
    : parseAheadBehind((await run("git", ["rev-list", "--left-right", "--count", "main...HEAD"], path)).stdout);
  const text = status.isSuccess ? status.stdout : "";
  return {
    ahead: counts?.ahead ?? null,
    behind: counts?.behind ?? null,
    changes: text.split("\n").filter((line) => line.trim() !== "").length,
    status: text,
  };
}

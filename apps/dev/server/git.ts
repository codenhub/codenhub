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
    // Without optional locks, so reading status never rewrites the index, which the app watches.
    run("git", ["--no-optional-locks", "status", "--porcelain"], path),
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

/**
 * Reads the paths `git status --porcelain` lists, the new path for a rename.
 * @param status Output of `git status --porcelain`.
 * @returns Paths from the worktree's root, with forward slashes.
 */
export function parseStatusPaths(status: string): string[] {
  return status
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => line.length > 3)
    .map((line) => {
      const entry = line.slice(3);
      const path = entry.includes(" -> ") ? entry.slice(entry.lastIndexOf(" -> ") + 4) : entry;
      return path.replace(/^"(.*)"$/, "$1");
    });
}

/**
 * Lists the files a worktree's branch changed since it left `main`, from the merge base so that
 * commits landing on `main` afterwards do not count, plus its uncommitted files.
 * @param status The worktree's `git status --porcelain` output, already read.
 * @returns The paths, or `null` when the branch could not be compared with `main`.
 */
export async function readChangedFiles(path: string, status: string, run: Runner): Promise<string[] | null> {
  let diff = await run("git", ["diff", "--name-only", "origin/main...HEAD"], path);
  if (!diff.isSuccess) {
    diff = await run("git", ["diff", "--name-only", "main...HEAD"], path);
  }
  if (!diff.isSuccess) {
    return null;
  }
  const committed = diff.stdout.split("\n").map((line) => line.trim());
  return [...new Set([...committed, ...parseStatusPaths(status)])].filter((line) => line !== "");
}

/**
 * Assigns changed files to the packages whose folders hold them. A file in a nested package
 * belongs to the innermost one, and a file outside every package to none.
 * @param files Paths from the worktree's root.
 * @param packages Each package's name and folder, as `hub info` reports them.
 * @returns Names of the packages touched, in the order `packages` lists them.
 */
export function touchedPackages(
  files: readonly string[],
  packages: readonly { package: string; location: string }[],
): string[] {
  const byDepth = [...packages].sort((a, b) => b.location.length - a.location.length);
  const touched = new Set<string>();
  for (const file of files) {
    const owner = byDepth.find(({ location }) => file === location || file.startsWith(`${location}/`));
    if (owner !== undefined) {
      touched.add(owner.package);
    }
  }
  return packages.map(({ package: name }) => name).filter((name) => touched.has(name));
}

/**
 * Finds the folder every worktree of a clone shares: refs, the linked worktrees' own git folders,
 * and the registry of servers `hub` started.
 * @returns Its absolute path, or `null` when git cannot say.
 */
export async function readCommonDir(root: string, run: Runner): Promise<string | null> {
  const result = await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  const path = result.stdout.trim();
  return result.isSuccess && path !== "" ? path : null;
}

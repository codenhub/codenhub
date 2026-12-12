import { createHash } from "node:crypto";

import type { Runner } from "./run.ts";

/** A path in one spelling, since git writes forward slashes on Windows and a drive letter's case varies. */
export function samePath(path: string): string {
  const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? slashed.toLowerCase() : slashed;
}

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
  /** `git status --porcelain=v1 -z --untracked-files=all` output; a change in it means the worktree changed. */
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
    // Without optional locks, so reading status never rewrites the index, which the app watches. Every
    // untracked file rather than its folder, so an edit inside a new folder changes the status; and
    // NUL-separated, so a path is never quoted.
    run("git", ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"], path),
    run("git", ["rev-list", "--left-right", "--count", "origin/main...HEAD"], path),
  ]);
  const counts = remote.isSuccess
    ? parseAheadBehind(remote.stdout)
    : parseAheadBehind((await run("git", ["rev-list", "--left-right", "--count", "main...HEAD"], path)).stdout);
  const text = status.isSuccess ? status.stdout : "";
  return {
    ahead: counts?.ahead ?? null,
    behind: counts?.behind ?? null,
    changes: parseStatusPaths(text).length,
    status: text,
  };
}

/**
 * Reads the paths `git status --porcelain=v1 -z` lists: one per entry, the new path for a rename or a copy.
 * @param status The command's output.
 * @param options `withSources` also reads the path a rename came from, which the change removed from its
 * folder; a copy's source is left as it was, so it is never read.
 * @returns Paths from the worktree's root, with forward slashes.
 */
export function parseStatusPaths(status: string, { withSources = false } = {}): string[] {
  const fields = status.split("\0");
  const paths: string[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const entry = fields[index]!;
    if (entry.length <= 3) {
      continue;
    }
    paths.push(entry.slice(3));
    // A rename or a copy is followed by the path it came from, in a field of its own.
    if (entry[0] === "R" || entry[0] === "C" || entry[1] === "R" || entry[1] === "C") {
      index += 1;
      const source = fields[index];
      if (withSources && (entry[0] === "R" || entry[1] === "R") && source !== undefined && source !== "") {
        paths.push(source);
      }
    }
  }
  return paths;
}

/**
 * Lists the files a worktree's branch changed since it left `main`, from the merge base so that
 * commits landing on `main` afterwards do not count, plus its uncommitted files. A file moved lists
 * both its paths, since the change takes it out of one folder and into another, which may be another
 * package's; and every path is read NUL-separated, so a name outside ASCII is never quoted.
 * @param status The worktree's `git status --porcelain=v1 -z` output, already read.
 * @returns The paths, or `null` when the branch could not be compared with `main`.
 */
export async function readChangedFiles(path: string, status: string, run: Runner): Promise<string[] | null> {
  const diffWith = (base: string) => run("git", ["diff", "--name-only", "--no-renames", "-z", base], path);
  let diff = await diffWith("origin/main...HEAD");
  if (!diff.isSuccess) {
    diff = await diffWith("main...HEAD");
  }
  if (!diff.isSuccess) {
    return null;
  }
  const committed = diff.stdout.split("\0");
  return [...new Set([...committed, ...parseStatusPaths(status, { withSources: true })])].filter((file) => file !== "");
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
 * Identifies the repository's tags, which every worktree shares and `hub info` reads a release position from.
 * @returns A hash of every tag's name and target, or `""` when git cannot list them.
 */
export async function readTagsStamp(root: string, run: Runner): Promise<string> {
  const result = await run("git", ["for-each-ref", "--format=%(objectname) %(refname)", "refs/tags"], root);
  return result.isSuccess ? createHash("sha256").update(result.stdout).digest("hex") : "";
}

/**
 * Identifies the branches every worktree is compared with, `origin/main` and `main`, whose moves change which
 * files a branch changed though nothing in the worktree moved, such as once the branch is merged and fetched.
 * @returns Each one's name and target, or `""` when git cannot list them.
 */
export async function readComparedStamp(root: string, run: Runner): Promise<string> {
  const result = await run(
    "git",
    ["for-each-ref", "--format=%(objectname) %(refname)", "refs/remotes/origin/main", "refs/heads/main"],
    root,
  );
  return result.isSuccess ? result.stdout : "";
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

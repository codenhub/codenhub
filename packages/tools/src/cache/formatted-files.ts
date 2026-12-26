import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { mapConcurrent } from "../process/concurrency.ts";
import { findGitDirectory } from "../process/git-directory.ts";
import { findCacheDirectory } from "./cache-directory.ts";
import { openPassStore } from "./pass-store.ts";
import type { ReuseOptions } from "./reuse.ts";
import { readSourceState, type SourceState } from "./source-state.ts";

/** Raised when what a file's key covers changes. */
const KEY_VERSION = 1;
const CHECKED_AT_ONCE = 32;
const SYMLINK = "120000 ";

/** What Prettier reads besides the file: its own configuration, at any depth, and what it ignores. */
const FORMATTER_CONFIGURATION = /(?:^|\/)(?:\.prettierrc[^/]*|prettier\.config\.[^/]+|\.editorconfig)$/;
const IGNORE_FILES: ReadonlySet<string> = new Set([".prettierignore", ".gitignore"]);

/** The Markdown files of a run, by whether Prettier already found them formatted. */
export interface MarkdownSplit {
  /** Files that passed with the same content before. */
  formatted: number;
  /** Files left to look at. */
  pending: readonly string[];
  /** Records that the run over the files left passed. A file that changed during it is left out. */
  record(): Promise<void>;
}

/** Whether a path is one Prettier was asked for: a file as typed, or anything under a selected folder. */
function isSelected(path: string, selected: readonly string[]): boolean {
  return selected.some((entry) => {
    const folder = entry.replace(/[/\\]$/, "");
    return folder === "." || path === folder || path.startsWith(`${folder}/`);
  });
}

async function describeFormatter(root: string, state: SourceState): Promise<string> {
  const { version } = JSON.parse(await readFile(join(root, "node_modules/prettier/package.json"), "utf8")) as {
    version: string;
  };
  const configuration = [...state].filter(([path]) => FORMATTER_CONFIGURATION.test(path) || IGNORE_FILES.has(path));
  return JSON.stringify([KEY_VERSION, version, configuration.sort(([a], [b]) => (a < b ? -1 : 1))]);
}

/**
 * Finds the Markdown files Prettier has not yet passed with their present content, name, and
 * configuration, in this worktree or another, so a check of the whole repository reads only what
 * changed. As with the package scripts, continuous integration always looks at every file.
 * @param root Absolute repository root.
 * @param paths Repository-relative files and folders the run was asked for, `.` for all.
 * @param options Whether to ignore earlier results, and the environment.
 * @returns The split, or `undefined` when no earlier result may be used.
 * @throws When Git cannot list the files, or Prettier is not installed.
 */
export async function splitMarkdown(
  root: string,
  paths: readonly string[],
  { env = process.env, isFresh }: Omit<ReuseOptions, "warn">,
): Promise<MarkdownSplit | undefined> {
  if ((env.CI !== undefined && env.CI !== "") || findGitDirectory(root) === undefined) {
    return undefined;
  }
  const store = openPassStore(join(findCacheDirectory(env), "formatted"));
  const state = await readSourceState(root);
  const formatter = await describeFormatter(root, state);
  // Prettier refuses a symbolic link named to it, and finds its target on its own.
  const files = [...state.keys()]
    .filter(
      (path) => path.endsWith(".md") && !(state.get(path) as string).startsWith(SYMLINK) && isSelected(path, paths),
    )
    .sort();
  const keyOf = (path: string): string =>
    createHash("sha256")
      .update(JSON.stringify([formatter, path, state.get(path)]))
      .digest("hex");
  const passed = await mapConcurrent(
    files,
    CHECKED_AT_ONCE,
    async (path) => isFresh !== true && store.has(keyOf(path)),
  );
  const pending = files.filter((_, index) => passed[index] === false);
  // A file typed by name that git does not list, such as an ignored one, is still Prettier's to judge.
  const unlisted = paths.filter((path) => path.endsWith(".md") && !files.includes(path));
  return {
    formatted: files.length - pending.length,
    pending: [...pending, ...unlisted],
    record: async () => {
      const after = await readSourceState(root);
      const unchanged = pending.filter((path) => after.get(path) === state.get(path));
      if ((await describeFormatter(root, after)) === formatter) {
        await mapConcurrent(unchanged, CHECKED_AT_ONCE, async (path) => store.add(keyOf(path)));
      }
    },
  };
}

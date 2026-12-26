import { createHash } from "node:crypto";
import { lstat, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";

import { mapConcurrent } from "../process/concurrency.ts";
import { execute } from "../process/execute.ts";

const HASHED_AT_ONCE = 32;
const EXECUTABLE_BIT = 0o100;
const SYMLINK_MODE = "120000";
const SUBMODULE_MODE = "160000";

/** Prefix of the release tags in a {@link SourceState}. The space keeps it apart from any file's path. */
export const RELEASE_TAGS = "tag ";

/**
 * Every file git tracks or would track, by repository-relative POSIX path, with its mode and blob ID,
 * and every tag, by {@link RELEASE_TAGS} and its name, with the ID it points at.
 */
export type SourceState = ReadonlyMap<string, string>;

const listsByState = new WeakMap<SourceState, Map<string, readonly string[]>>();

/**
 * Remembers a list of paths taken from a state, since the keys of a run's packages repeat most of them.
 * @param state State the list is taken from.
 * @param name What the list holds, unique among the lists of a state.
 * @param list Takes the list, called once per state.
 * @returns The list.
 */
export function rememberList(state: SourceState, name: string, list: () => readonly string[]): readonly string[] {
  let lists = listsByState.get(state);
  if (lists === undefined) {
    lists = new Map();
    listsByState.set(state, lists);
  }
  let known = lists.get(name);
  if (known === undefined) {
    known = list();
    lists.set(name, known);
  }
  return known;
}

/**
 * Runs a git command that prints entries ended by a null character, as `-z` asks for.
 * @param root Absolute repository root.
 * @param args Arguments, `-z` included.
 * @returns The entries.
 * @throws When git fails.
 */
export async function readGit(root: string, args: readonly string[]): Promise<string[]> {
  const outcome = await execute({ args, command: "git", cwd: root }, { stdio: "pipe" });
  if (!outcome.isSuccess) {
    throw new Error(`\`git ${args[0]}\` failed in ${root}: ${(outcome.output ?? "").trim()}`);
  }
  return (outcome.stdout ?? "").split("\0").filter((entry) => entry !== "");
}

function blobId(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

/**
 * Describes one file on disk as git would once it is added, so committing a file changes nothing.
 * @returns The description, or `undefined` when nothing git tracks as a file is there.
 */
async function describeFile(path: string): Promise<string | undefined> {
  try {
    const stats = await lstat(path);
    if (stats.isSymbolicLink()) {
      return `${SYMLINK_MODE} ${blobId(Buffer.from(await readlink(path)))}`;
    }
    if (!stats.isFile()) {
      return undefined;
    }
    const isExecutable = process.platform !== "win32" && (stats.mode & EXECUTABLE_BIT) !== 0;
    return `${isExecutable ? "100755" : "100644"} ${blobId(await readFile(path))}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Reads the content of every file in the working tree that git does not ignore.
 *
 * Git's index already holds the ID of every unchanged file, so only the files it reports as
 * modified or untracked are read, and the whole repository takes a few dozen milliseconds.
 * @param root Absolute repository root.
 * @returns Mode and blob ID by path.
 * @throws When git cannot list the files.
 */
export async function readSourceState(root: string): Promise<SourceState> {
  const [staged, changed, tags] = await Promise.all([
    readGit(root, ["ls-files", "--stage", "-z"]),
    readGit(root, ["ls-files", "--modified", "--others", "--exclude-standard", "-z"]),
    readGit(root, ["for-each-ref", "--format=%(refname:strip=2) %(objectname)%00", "refs/tags"]),
  ]);
  const state = new Map<string, string>();
  for (const entry of staged) {
    // `<mode> <id> <stage>\t<path>`; a path in conflict has several stages, and is always reported as modified too.
    const tab = entry.indexOf("\t");
    const [mode, id] = entry.slice(0, tab).split(" ") as [string, string];
    state.set(entry.slice(tab + 1), `${mode} ${id}`);
  }
  await mapConcurrent([...new Set(changed)], HASHED_AT_ONCE, async (path) => {
    if (state.get(path)?.startsWith(SUBMODULE_MODE) === true) {
      return;
    }
    const description = await describeFile(join(root, path));
    if (description === undefined) {
      state.delete(path);
    } else {
      state.set(path, description);
    }
  });
  for (const tag of tags.map((entry) => entry.trim()).filter((entry) => entry !== "")) {
    const [name, id] = tag.split(" ") as [string, string];
    state.set(`${RELEASE_TAGS}${name}`, id);
  }
  return state;
}

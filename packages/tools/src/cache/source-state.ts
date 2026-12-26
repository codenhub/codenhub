import { createHash } from "node:crypto";
import { lstat, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";

import { mapConcurrent } from "../process/concurrency.ts";
import { execute } from "../process/execute.ts";

const HASHED_AT_ONCE = 32;
const EXECUTABLE_BIT = 0o100;
const SYMLINK_MODE = "120000";
const SUBMODULE_MODE = "160000";

/** Every file git tracks or would track, by repository-relative POSIX path, with its mode and blob ID. */
export type SourceState = ReadonlyMap<string, string>;

async function readGit(root: string, args: readonly string[]): Promise<string[]> {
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
  const [staged, changed] = await Promise.all([
    readGit(root, ["ls-files", "--stage", "-z"]),
    readGit(root, ["ls-files", "--modified", "--others", "--exclude-standard", "-z"]),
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
  return state;
}

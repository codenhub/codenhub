import { randomUUID } from "node:crypto";
import { constants, type Dirent } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describeOutput, type OutputFile } from "./output-files.ts";

const ENTRY_FILE = "entry.json";
const FILES_FOLDER = "files";
const DRAFT_PREFIX = ".draft-";
const DRAFT_LIFETIME_MS = 24 * 60 * 60 * 1000;
const BYTES_PER_MIB = 1024 ** 2;
const BYTES_PER_GIB = 1024 ** 3;
const USER_ONLY = 0o700;

/** Stored builds are dropped, the longest unused first, once they take more than this. */
export const MAX_STORE_BYTES = 2 * BYTES_PER_GIB;

/**
 * A build that takes more than this is not copied: the documentation site's would push the builds of
 * every package out, for content that hardly two worktrees share.
 */
export const MAX_BUILD_BYTES = 64 * BYTES_PER_MIB;

/** What {@link ENTRY_FILE} records of a stored build. */
interface StoredBuild {
  bytes: number;
  files: [path: string, size: number][];
}

/** Where a build's output goes and comes from. */
export interface BuildOutput {
  /** Absolute package folder. */
  directory: string;
  /** Output folders in it. */
  folders: readonly string[];
}

/** Built output by fingerprint, shared by every worktree of this user. */
export interface BuildStore {
  /**
   * Puts a stored build's output in place of what the output folders hold.
   * @returns Whether the build was stored and is now in place. The folders may be missing when not.
   */
  restore(key: string, output: BuildOutput): Promise<boolean>;
  /**
   * Stores a build's output, described by `files`, then drops the builds unused for longest. One
   * over {@link MAX_BUILD_BYTES} is left out.
   */
  save(key: string, output: BuildOutput, files: readonly OutputFile[]): Promise<void>;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function readEntry(directory: string): Promise<StoredBuild | undefined> {
  try {
    const value = JSON.parse(await readFile(join(directory, ENTRY_FILE), "utf8")) as Partial<StoredBuild>;
    return typeof value.bytes === "number" && Array.isArray(value.files) ? (value as StoredBuild) : undefined;
  } catch (error) {
    if (isMissing(error) || error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

async function listFolders(directory: string): Promise<Dirent[]> {
  try {
    return (await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
}

async function readModifiedMs(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mtimeMs;
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

/** Drops the builds unused for longest until the rest fit, and what an interrupted save left behind. */
async function prune(directory: string, maxBytes: number): Promise<void> {
  const builds = await Promise.all(
    (await listFolders(directory)).map(async ({ name }) => {
      const path = join(directory, name);
      if (name.startsWith(DRAFT_PREFIX)) {
        const modifiedMs = await readModifiedMs(path);
        if (modifiedMs !== undefined && Date.now() - modifiedMs > DRAFT_LIFETIME_MS) {
          await rm(path, { force: true, recursive: true });
        }
        return undefined;
      }
      const entry = await readEntry(path);
      return { bytes: entry?.bytes ?? 0, name, path, usedMs: (await readModifiedMs(join(path, ENTRY_FILE))) ?? 0 };
    }),
  );
  const newestFirst = builds
    .filter((build) => build !== undefined)
    .sort((left, right) => right.usedMs - left.usedMs || left.name.localeCompare(right.name, "en"));
  let kept = 0;
  const dropped = newestFirst.filter(({ bytes }) => {
    kept += bytes;
    return kept > maxBytes;
  });
  await Promise.all(dropped.map(async ({ path }) => rm(path, { force: true, recursive: true })));
}

/**
 * Opens the store of built output.
 * @param directory Absolute folder of the store, created when a build is first saved.
 * @param limits Size the store is kept under, and that of its largest build, replaced in tests.
 * @returns The store.
 */
export function openBuildStore(
  directory: string,
  limits: { storeBytes?: number; buildBytes?: number } = {},
): BuildStore {
  const { buildBytes = MAX_BUILD_BYTES, storeBytes = MAX_STORE_BYTES } = limits;
  return {
    restore: async (key, output) => {
      const stored = join(directory, key);
      const entry = await readEntry(stored);
      if (entry === undefined) {
        return false;
      }
      await Promise.all(
        output.folders.map(async (folder) => rm(join(output.directory, folder), { force: true, recursive: true })),
      );
      try {
        const now = new Date();
        await utimes(join(stored, ENTRY_FILE), now, now);
        await cp(join(stored, FILES_FOLDER), output.directory, {
          mode: constants.COPYFILE_FICLONE,
          recursive: true,
          verbatimSymlinks: true,
        });
      } catch (error) {
        // Another run dropped the build meanwhile.
        if (isMissing(error)) {
          return false;
        }
        throw error;
      }
      const restored = await describeOutput(output.directory, output.folders);
      return (
        restored.length === entry.files.length &&
        restored.every(([path, size], index) => path === entry.files[index]?.[0] && size === entry.files[index]?.[1])
      );
    },
    save: async (key, output, files) => {
      const bytes = files.reduce((total, [, size]) => total + size, 0);
      if (bytes > buildBytes) {
        return;
      }
      const draft = join(directory, `${DRAFT_PREFIX}${randomUUID()}`);
      const folders = output.folders.filter((folder) => files.some(([path]) => path.startsWith(`${folder}/`)));
      const entry: StoredBuild = {
        bytes,
        files: files.map(([path, size]) => [path, size]),
      };
      await mkdir(join(draft, FILES_FOLDER), { mode: USER_ONLY, recursive: true });
      try {
        await Promise.all(
          folders.map(async (folder) =>
            cp(join(output.directory, folder), join(draft, FILES_FOLDER, folder), {
              mode: constants.COPYFILE_FICLONE,
              recursive: true,
              verbatimSymlinks: true,
            }),
          ),
        );
        await writeFile(join(draft, ENTRY_FILE), JSON.stringify(entry));
        await rm(join(directory, key), { force: true, recursive: true });
        await rename(draft, join(directory, key));
      } finally {
        await rm(draft, { force: true, recursive: true });
      }
      await prune(directory, storeBytes);
    },
  };
}

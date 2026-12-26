import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import { mapConcurrent } from "../process/concurrency.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { readToolSettings } from "../workspace/tool-settings.ts";

const READ_AT_ONCE = 32;
const DEFAULT_OUTPUTS: readonly string[] = ["dist"];
const FOLDER_NAME = /^(?!\.{1,2}$)[\w.-]+$/;

/** What other scripts keep in a package folder while it builds, none of which a build produces. */
const TRANSIENT_FOLDERS: ReadonlySet<string> = new Set([".astro", ".git", "coverage", "node_modules", "test-results"]);
const TRANSIENT_FILE = /\.tsbuildinfo$/;

/**
 * Lists the folders a package's build writes: `dist`, and what its manifest adds as
 * `codenhub.tools.outputs`.
 * @param workspacePackage Package to inspect.
 * @returns Folder names in the package's own folder.
 * @throws When `outputs` is not a list of folder names.
 */
export function readOutputFolders(workspacePackage: WorkspacePackage): readonly string[] {
  const declared = readToolSettings(workspacePackage)?.outputs;
  if (declared === undefined) {
    return DEFAULT_OUTPUTS;
  }
  if (!Array.isArray(declared) || !declared.every((entry) => typeof entry === "string" && FOLDER_NAME.test(entry))) {
    throw new Error(
      `Invalid codenhub.tools.outputs in ${workspacePackage.name}: expected a list of folder names in the package's own folder, received ${JSON.stringify(declared)}.`,
    );
  }
  return [...new Set([...DEFAULT_OUTPUTS, ...(declared as string[])])];
}

async function listFiles(directory: string, prefix: string, skipped: ReadonlySet<string>): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
  const found = await Promise.all(
    entries.map(async (entry) => {
      const path = `${prefix}${entry.name}`;
      if (!entry.isDirectory()) {
        return [path];
      }
      return skipped.has(entry.name) ? [] : listFiles(join(directory, entry.name), `${path}/`, skipped);
    }),
  );
  return found.flat();
}

/** One output file as it was left: its path in the package, size, and when it was last written or replaced. */
export type OutputFile = readonly [path: string, size: number, modifiedMs: number, changedMs: number];

/**
 * Describes the files in a build's output folders, without reading them.
 * @param directory Absolute package folder.
 * @param folders Output folders in it.
 * @returns Every file, sorted by path.
 */
export async function describeOutput(directory: string, folders: readonly string[]): Promise<OutputFile[]> {
  const nested = await Promise.all(
    folders.map(async (folder) => listFiles(join(directory, folder), `${folder}/`, new Set())),
  );
  return mapConcurrent(nested.flat().sort(), READ_AT_ONCE, async (path) => {
    const stats = await lstat(join(directory, path));
    return [path, stats.size, stats.mtimeMs, stats.ctimeMs] as const;
  });
}

/**
 * Finds files a build wrote in its package but outside its output folders, which a later restore
 * would leave missing.
 * @param directory Absolute package folder.
 * @param folders Output folders in it.
 * @param sinceMs When the build started, in milliseconds since the epoch.
 * @returns Package-relative paths, sorted.
 */
export async function findStrayOutput(
  directory: string,
  folders: readonly string[],
  sinceMs: number,
): Promise<string[]> {
  const paths = await listFiles(directory, "", TRANSIENT_FOLDERS);
  const candidates = paths.filter(
    (path) => !TRANSIENT_FILE.test(path) && !folders.some((folder) => path.startsWith(`${folder}/`)),
  );
  const written = await mapConcurrent(candidates.sort(), READ_AT_ONCE, async (path) => {
    const stats = await lstat(join(directory, path));
    return Math.max(stats.mtimeMs, stats.ctimeMs) >= sinceMs ? path : undefined;
  });
  return written.filter((path) => path !== undefined);
}

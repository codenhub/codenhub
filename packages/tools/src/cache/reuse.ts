import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { findGitDirectory } from "../process/git-directory.ts";
import type { Workspace, WorkspacePackage } from "../workspace/discover.ts";
import { isApplication } from "../workspace/package-role.ts";
import { openBuildStore } from "./build-store.ts";
import { findCacheDirectory } from "./cache-directory.ts";
import { fingerprint, listFoundations } from "./fingerprint.ts";
import { describeOutput, findStrayOutput, readOutputFolders, type OutputFile } from "./output-files.ts";
import { openPassStore } from "./pass-store.ts";
import { readSourceState, type SourceState } from "./source-state.ts";

const BUILD_SCRIPT = "build";

/** How long one reading of the working tree serves the packages a run looks at together. */
const STATE_LIFETIME_MS = 1000;

/** Results of earlier runs, by what they were computed from. */
export interface Reuse {
  /**
   * Looks for a run of the script on the same input, in this worktree or another, and for `build`
   * puts its output in place.
   * @returns Whether the script has nothing left to do.
   */
  find(workspacePackage: WorkspacePackage, script: string): Promise<boolean>;
  /**
   * Prepares to record a run about to start.
   * @returns Records the run once it has passed, unless its input changed meanwhile.
   */
  begin(workspacePackage: WorkspacePackage, script: string): Promise<() => Promise<void>>;
}

/** How {@link openReuse} looks for earlier results. */
export interface ReuseOptions {
  /** Whether earlier results are ignored; this run's are still recorded. */
  isFresh?: boolean;
  /** Told what could not be reused or recorded; the script then runs as it would have without. */
  warn(message: string): void;
  /** Environment, replaced in tests. */
  env?: NodeJS.ProcessEnv;
}

/** What the output folders of a package held when a build of theirs was last recorded or restored. */
interface Stamp {
  key: string;
  files: readonly OutputFile[];
}

async function readStamp(file: string): Promise<Stamp | undefined> {
  try {
    const value = JSON.parse(await readFile(file, "utf8")) as Partial<Stamp>;
    return typeof value.key === "string" && Array.isArray(value.files) ? (value as Stamp) : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Opens the results of earlier runs. Continuous integration gets none, so what it reports is
 * always what it ran, and neither does a workspace outside Git.
 * @param workspace Discovered workspace.
 * @param options What to ignore, and where to warn.
 * @returns The results, or `undefined` when none may be reused.
 */
export function openReuse(workspace: Workspace, options: ReuseOptions): Reuse | undefined {
  const env = options.env ?? process.env;
  const gitDirectory = env.CI === undefined || env.CI === "" ? findGitDirectory(workspace.root) : undefined;
  if (gitDirectory === undefined) {
    return undefined;
  }
  const cacheDirectory = findCacheDirectory(env);
  const builds = openBuildStore(join(cacheDirectory, "builds"));
  const passes = openPassStore(join(cacheDirectory, "passes"));

  const identify = (workspacePackage: WorkspacePackage, script: string, state: SourceState): string | undefined =>
    fingerprint(workspacePackage, script, { env, state, workspace });
  const stampFile = ({ location }: WorkspacePackage): string =>
    join(gitDirectory, "codenhub", "outputs", `${location.replaceAll("/", "__")}.json`);

  const isBuilt = async (workspacePackage: WorkspacePackage, key: string): Promise<boolean> => {
    const stamp = await readStamp(stampFile(workspacePackage));
    if (stamp?.key !== key) {
      return false;
    }
    const files = await describeOutput(workspacePackage.directory, readOutputFolders(workspacePackage));
    return JSON.stringify(files) === JSON.stringify(stamp.files);
  };

  const writeStamp = async (
    workspacePackage: WorkspacePackage,
    key: string,
    files: readonly OutputFile[],
  ): Promise<void> => {
    const file = stampFile(workspacePackage);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ files, key } satisfies Stamp));
  };

  const restoreBuild = async (workspacePackage: WorkspacePackage, key: string): Promise<boolean> => {
    if (await isBuilt(workspacePackage, key)) {
      return true;
    }
    const folders = readOutputFolders(workspacePackage);
    if (!(await builds.restore(key, { directory: workspacePackage.directory, folders }))) {
      return false;
    }
    await writeStamp(workspacePackage, key, await describeOutput(workspacePackage.directory, folders));
    return true;
  };

  const saveBuild = async (workspacePackage: WorkspacePackage, key: string, startedMs: number): Promise<void> => {
    const { directory, name } = workspacePackage;
    const folders = readOutputFolders(workspacePackage);
    const [files, stray] = await Promise.all([
      describeOutput(directory, folders),
      // What a site's build writes beside its output, such as a snapshot, that build alone reads.
      isApplication(workspacePackage) ? [] : findStrayOutput(directory, folders, startedMs),
    ]);
    if (stray.length > 0) {
      options.warn(
        `The build of ${name} is not reused: files outside ${folders.map((folder) => `${folder}/`).join(" and ")} changed while it ran, such as ${stray[0]}.`,
      );
      return;
    }
    // A build that wrote nothing says its output is elsewhere, where a restore would not put it.
    if (files.length > 0) {
      await builds.save(key, { directory, folders }, files);
      await writeStamp(workspacePackage, key, files);
    }
  };

  /** Whether everything a script ran against holds the output of the sources as they are, not of older ones. */
  const runsAgainstCurrentBuilds = async (
    workspacePackage: WorkspacePackage,
    script: string,
    state: SourceState,
  ): Promise<boolean> => {
    const buildable = [workspacePackage, ...listFoundations(workspacePackage, script, workspace)].filter(
      ({ scripts }) => scripts[BUILD_SCRIPT] !== undefined,
    );
    const current = await Promise.all(
      buildable.map(async (candidate) => {
        const key = identify(candidate, BUILD_SCRIPT, state);
        return key !== undefined && (await isBuilt(candidate, key));
      }),
    );
    return !current.includes(false);
  };

  let recent: { readMs: number; state: Promise<SourceState> } | undefined;
  const readRecentState = async (): Promise<SourceState> => {
    const nowMs = Date.now();
    if (recent === undefined || nowMs - recent.readMs > STATE_LIFETIME_MS) {
      recent = { readMs: nowMs, state: readSourceState(workspace.root) };
    }
    return recent.state;
  };

  let next: Promise<SourceState> | undefined;
  /** Reads the working tree as it is now; packages that ask before the reading starts share it. */
  const readCurrentState = async (): Promise<SourceState> => {
    next ??= (async () => {
      await Promise.resolve();
      next = undefined;
      const state = readSourceState(workspace.root);
      recent = { readMs: Date.now(), state };
      return state;
    })();
    return next;
  };

  /** Runs a step of the bookkeeping. A result that cannot be reused or recorded never fails the run. */
  const attempt = async <T>(step: string, fallback: T, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      options.warn(`${step}: ${(error as Error).message}`);
      return fallback;
    }
  };

  return {
    begin: async (workspacePackage, script) => {
      const { name } = workspacePackage;
      const startedMs = Date.now();
      const key = await attempt(`Could not identify what ${name} › ${script} reads`, undefined, async () => {
        if (script === BUILD_SCRIPT) {
          await rm(stampFile(workspacePackage), { force: true });
        }
        return identify(workspacePackage, script, await readRecentState());
      });
      if (key === undefined) {
        return async () => {};
      }
      return async () =>
        attempt(`Could not record that ${name} › ${script} passed`, undefined, async () => {
          // What matters is whether anything changed during the run, so an earlier reading does not do.
          const state = await readCurrentState();
          if (identify(workspacePackage, script, state) !== key) {
            return;
          }
          if (script === BUILD_SCRIPT) {
            await saveBuild(workspacePackage, key, startedMs);
          } else if (await runsAgainstCurrentBuilds(workspacePackage, script, state)) {
            await passes.add(key);
          }
        });
    },
    find: async (workspacePackage, script) => {
      if (options.isFresh === true) {
        return false;
      }
      return attempt(`Could not reuse an earlier ${workspacePackage.name} › ${script}`, false, async () => {
        const key = identify(workspacePackage, script, await readRecentState());
        if (key === undefined) {
          return false;
        }
        return script === BUILD_SCRIPT ? restoreBuild(workspacePackage, key) : passes.has(key);
      });
    },
  };
}

import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Version of {@link ServerEntry}. Every branch's `hub` reads and writes these files,
 * so it is raised when a field is removed or changes meaning, never when one is added.
 */
export const SERVER_ENTRY_VERSION = 1;

/** Package scripts that start a server, which `hub` records while they run. */
export const SERVER_SCRIPTS: ReadonlySet<string> = new Set(["dev", "debug", "demo", "preview"]);

/** A server started through `hub`, as recorded while it runs. */
export interface ServerEntry {
  version: number;
  /** The process `hub` started: the root of the server's process tree. */
  pid: number;
  /** Worktree root it was started in, with forward slashes. */
  worktree: string;
  package: string;
  /** Package script it runs, one of {@link SERVER_SCRIPTS}. */
  script: string;
  /** Command line as `hub` ran it. */
  command: string;
  /** ISO timestamp. */
  startedAt: string;
}

/**
 * Finds the folder entries live in, shared by every worktree of the repository.
 * @param root A worktree root.
 * @returns The folder, or `undefined` when `root` is not in a Git repository.
 */
export function findServersDirectory(root: string): string | undefined {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
    return join(resolve(root, common), "codenhub", "servers");
  } catch {
    return undefined;
  }
}

/**
 * Records a server, one file per process, so two writers never edit the same file.
 * @param directory From {@link findServersDirectory}.
 * @param entry What to record.
 * @returns The file written, to remove when the server stops.
 */
export function writeServerEntry(directory: string, entry: ServerEntry): string {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${entry.pid}.json`);
  writeFileSync(file, `${JSON.stringify(entry, undefined, 2)}\n`);
  return file;
}

/**
 * Removes a recorded server; a file already gone is the outcome asked for.
 * @param file From {@link writeServerEntry}.
 */
export function removeServerEntry(file: string): void {
  rmSync(file, { force: true });
}

function parseEntry(text: string): ServerEntry | undefined {
  try {
    const value = JSON.parse(text) as Partial<ServerEntry>;
    const isValid =
      value.version === SERVER_ENTRY_VERSION &&
      Number.isInteger(value.pid) &&
      [value.worktree, value.package, value.script, value.command, value.startedAt].every(
        (field) => typeof field === "string",
      );
    return isValid ? (value as ServerEntry) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the recorded servers and removes those whose process has exited.
 *
 * An entry another version of `hub` wrote, or one that does not parse, is skipped
 * and left in place: a newer `hub` on another branch may read it.
 * @param directory From {@link findServersDirectory}.
 * @param isRunning Whether a process ID is still running.
 * @returns Entries of running servers.
 */
export function readServerEntries(directory: string, isRunning: (pid: number) => boolean): ServerEntry[] {
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const entries: ServerEntry[] = [];
  for (const name of names) {
    const file = join(directory, name);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const entry = parseEntry(text);
    if (entry === undefined) {
      continue;
    }
    if (isRunning(entry.pid)) {
      entries.push(entry);
    } else {
      removeServerEntry(file);
    }
  }
  return entries;
}

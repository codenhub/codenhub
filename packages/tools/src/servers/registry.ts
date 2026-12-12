import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join, resolve } from "node:path";

import type { ProcessInfo } from "./processes.ts";

/**
 * Version of {@link ServerEntry}. Every branch's `hub` reads and writes these files,
 * so it is raised when a field is removed or changes meaning, never when one is added.
 */
export const SERVER_ENTRY_VERSION = 1;

/**
 * Package scripts that start a server, which `hub` runs attached to the terminal, without a time limit,
 * after building what the package imports, and records while they run. `dev:ui` serves the development
 * app's page over fake data.
 */
export const SERVER_SCRIPTS: ReadonlySet<string> = new Set(["dev", "debug", "demo", "preview", "dev:ui"]);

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
  /**
   * ISO timestamp, taken once the process had started, so the process it names started no later.
   * It is also what tells that process from a later one that reused its ID.
   */
  startedAt: string;
  /**
   * Set by `hub stop` before it stops the server, so the run that started it reports the
   * server as stopped rather than failed. Absent otherwise, and from an older `hub`'s records.
   */
  stopping?: boolean;
}

/** An entry and the file it was read from. */
export interface RecordedServer {
  entry: ServerEntry;
  file: string;
}

/**
 * How much later than its entry's `startedAt` a process may seem to have started and still be the
 * one recorded: the system's process start and the clock `hub` reads can differ by a clock tick.
 */
const START_TOLERANCE_MS = 1000;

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

/**
 * Marks a recorded server as being stopped by `hub stop`, or clears the mark.
 * @param file From {@link writeServerEntry}.
 * @param isStopping The mark to record.
 * @throws When the record cannot be read or written.
 */
export function setServerStopping(file: string, isStopping: boolean): void {
  const entry = parseEntry(readFileSync(file, "utf8"));
  if (entry === undefined) {
    throw new Error(`${file} is not a server record this version of \`hub\` reads.`);
  }
  const next: ServerEntry = { ...entry, stopping: true };
  if (!isStopping) {
    delete next.stopping;
  }
  writeFileSync(file, `${JSON.stringify(next, undefined, 2)}\n`);
}

/**
 * Whether `hub stop` marked a recorded server as stopping.
 * @param file From {@link writeServerEntry}.
 * @returns `false` too when the record is gone or does not parse.
 */
export function isServerStopping(file: string): boolean {
  try {
    return parseEntry(readFileSync(file, "utf8"))?.stopping === true;
  } catch {
    return false;
  }
}

/** What ends `hub` from outside: Ctrl+C, `kill`, a closed terminal, and Ctrl+Break on Windows. */
const INTERRUPTIONS: readonly NodeJS.Signals[] =
  process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] : ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * Removes a recorded server if `hub` is interrupted while it runs, which would otherwise
 * end `hub` before it removes the entry, and leave one whose process ID a later process
 * may take.
 *
 * Listening replaces Node's own exit on those signals, so `hub` then exits as it would
 * have, with 128 plus the signal's number. Elsewhere than on Windows, the server is
 * stopped first: a signal sent to `hub` alone, such as `kill <pid>`, does not reach it,
 * and it would keep running without its entry. On Windows each of these signals is a
 * console event the server receives itself, as it receives the terminal's Ctrl+C.
 * @param file From {@link writeServerEntry}.
 * @param stopServer Stops the server's process tree, resolving once it is done.
 * @param platform The system `hub` runs on, replaced in tests.
 * @returns Stops listening, once the server has exited.
 */
export function removeServerEntryOnInterrupt(
  file: string,
  stopServer: () => Promise<unknown>,
  platform: NodeJS.Platform = process.platform,
): () => void {
  let isStopping = false;
  const onSignal = async (signal: NodeJS.Signals): Promise<void> => {
    // A second Ctrl+C while the server stops changes nothing: the stop has its own time limit.
    if (isStopping) {
      return;
    }
    isStopping = true;
    try {
      if (platform !== "win32") {
        await stopServer().catch(() => undefined);
      }
      removeServerEntry(file);
    } finally {
      process.exit(128 + (constants.signals[signal] ?? 0));
    }
  };
  const listener = (signal: NodeJS.Signals): void => void onSignal(signal);
  for (const signal of INTERRUPTIONS) {
    process.on(signal, listener);
  }
  return () => {
    for (const signal of INTERRUPTIONS) {
      process.off(signal, listener);
    }
  };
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
 * Reads the recorded servers, without judging whether they still run.
 *
 * An entry another version of `hub` wrote, or one that does not parse, is skipped
 * and left in place: a newer `hub` on another branch may read it.
 * @param directory From {@link findServersDirectory}.
 * @returns Every entry this version reads, with its file.
 */
export function readServerEntries(directory: string): RecordedServer[] {
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const recorded: RecordedServer[] = [];
  for (const name of names) {
    const file = join(directory, name);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const entry = parseEntry(text);
    if (entry !== undefined) {
      recorded.push({ entry, file });
    }
  }
  return recorded;
}

/**
 * Whether a running process is the one an entry recorded, rather than a later one that
 * reused its process ID after the recorded one exited without removing its entry.
 *
 * The process must have started by the time the entry was written. A process whose start
 * the system does not show is not taken for it: a server `hub` started belongs to the
 * same user, whose processes always show it.
 * @param entry A recorded server.
 * @param running The process now holding the entry's process ID, if any.
 * @returns Whether the entry's server is still running.
 */
export function isRecordedProcess(entry: ServerEntry, running: ProcessInfo | undefined): boolean {
  const recordedAt = Date.parse(entry.startedAt);
  return (
    running !== undefined &&
    running.startedAt !== undefined &&
    Number.isFinite(recordedAt) &&
    running.startedAt <= recordedAt + START_TOLERANCE_MS
  );
}

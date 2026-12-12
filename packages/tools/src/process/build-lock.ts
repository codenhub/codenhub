import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readSystem, type ProcessInfo } from "../servers/processes.ts";
import { isRecordedProcess } from "../servers/registry.ts";
import type { CommandSpec } from "./execute.ts";
import { onInterruption } from "./interruptions.ts";

/**
 * Names the holder of the build lock to the processes it starts, as `<pid>@<startedAt>`, so a `hub`
 * a build runs, such as one a package script calls, builds under that lock instead of waiting on it.
 */
export const BUILD_LOCK_VARIABLE = "CODENHUB_BUILD_LOCK";

const LOCK_VERSION = 1;
const POLL_MS = 500;

/** The lock file's contents. */
interface LockRecord {
  version: number;
  pid: number;
  /** ISO timestamp, taken once the holder runs, which tells it from a later process that took its ID. */
  startedAt: string;
  /** Command line of the holder, named to whoever waits. */
  command: string;
}

/** How {@link withBuildLock} finds and waits for the lock. Replaced in tests. */
export interface BuildLockOptions {
  /** Named to whoever waits; defaults to this `hub` command line. */
  command?: string;
  /** Lock file; defaults to `codenhub/build-lock.json` in the worktree's own Git directory. */
  file?: string;
  /** Environment that carries {@link BUILD_LOCK_VARIABLE} to the processes started; defaults to this process's. */
  env?: NodeJS.ProcessEnv;
  /** Says that a build is waiting, and for what; defaults to standard error, which keeps standard output machine-readable. */
  notify?: (message: string) => void;
  /** Reads a running process; defaults to a system listing. */
  findProcess?: (pid: number) => Promise<ProcessInfo | undefined>;
  pollMs?: number;
}

function findLockFile(cwd: string): string | undefined {
  try {
    // The worktree's own Git directory, not the shared one: other worktrees build their own files.
    const gitDirectory = execFileSync("git", ["rev-parse", "--absolute-git-dir"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
    return join(gitDirectory, "codenhub", "build-lock.json");
  } catch {
    return undefined;
  }
}

function tokenOf(record: Pick<LockRecord, "pid" | "startedAt">): string {
  return `${record.pid}@${record.startedAt}`;
}

/** Reads the lock: `undefined` when it is free, `null` when its contents do not parse. */
function readLock(file: string): LockRecord | null | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  try {
    // Any version is read by the fields every version has, so a lock another `hub` wrote is waited on too.
    const value = JSON.parse(text) as Partial<LockRecord>;
    return Number.isInteger(value.pid) && typeof value.startedAt === "string"
      ? {
          command: "hub",
          ...value,
          pid: value.pid!,
          startedAt: value.startedAt,
          version: value.version ?? LOCK_VERSION,
        }
      : null;
  } catch {
    return null;
  }
}

/** Creates the lock with its whole contents at once, failing when it exists. */
function tryCreate(file: string, record: LockRecord): boolean {
  mkdirSync(join(file, ".."), { recursive: true });
  const draft = `${file}.${record.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(record, undefined, 2)}\n`);
  try {
    // A link is created whole or not at all, so a reader never sees a half-written lock.
    linkSync(draft, file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw error;
  } finally {
    rmSync(draft, { force: true });
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function findListedProcess(pid: number): Promise<ProcessInfo | undefined> {
  return (await readSystem()).processes.find((info) => info.pid === pid);
}

/**
 * Removes a lock judged stale, unless another process replaced it meanwhile: it is moved aside
 * first, which only one process can do, and put back when it is not the one judged.
 */
function removeStale(file: string, stale: LockRecord | null): void {
  const aside = `${file}.${process.pid}.stale`;
  try {
    renameSync(file, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }
  const moved = readLock(aside);
  const isJudged =
    stale === null ? moved === null : moved !== null && moved !== undefined && tokenOf(moved) === tokenOf(stale);
  if (!isJudged) {
    try {
      linkSync(aside, file);
    } catch {
      // Taken again meanwhile; the newer holder keeps it.
    }
  }
  rmSync(aside, { force: true });
}

async function acquire(file: string, own: LockRecord, options: BuildLockOptions): Promise<void> {
  const notify = options.notify ?? ((message: string) => process.stderr.write(`${message}\n`));
  const findProcess = options.findProcess ?? findListedProcess;
  let announced: string | undefined;
  let checked: string | undefined;
  while (!tryCreate(file, own)) {
    const holder = readLock(file);
    if (holder === undefined) {
      continue;
    }
    if (holder === null) {
      removeStale(file, null);
      continue;
    }
    const token = tokenOf(holder);
    // A dead holder is told on every poll; a reused ID only by the process list, read once per holder.
    let isHeld = isAlive(holder.pid);
    if (isHeld && checked !== token) {
      // oxlint-disable-next-line no-await-in-loop -- each check decides whether to wait again
      isHeld = isRecordedProcess(holder, await findProcess(holder.pid));
    }
    if (!isHeld) {
      removeStale(file, holder);
      continue;
    }
    checked = token;
    if (announced !== token) {
      announced = token;
      notify(`Waiting for another build in this worktree to finish: pid ${holder.pid}, \`${holder.command}\`.`);
    }
    // oxlint-disable-next-line no-await-in-loop -- each poll waits on the one before
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? POLL_MS));
  }
}

function release(file: string, own: LockRecord): void {
  const holder = readLock(file);
  if (holder !== undefined && holder !== null && tokenOf(holder) === tokenOf(own)) {
    rmSync(file, { force: true });
  }
}

/**
 * Gives a command the holder of the build lock this process holds now, for a command whose
 * environment was put together before the lock was taken.
 * @param spec Command to run.
 * @returns The command, with {@link BUILD_LOCK_VARIABLE} as this process has it now.
 */
export function withHeldBuildLock(spec: CommandSpec): CommandSpec {
  if (spec.env === undefined) {
    return spec;
  }
  const env = { ...spec.env };
  delete env[BUILD_LOCK_VARIABLE];
  const holder = process.env[BUILD_LOCK_VARIABLE];
  return { ...spec, env: holder === undefined ? env : { ...env, [BUILD_LOCK_VARIABLE]: holder } };
}

/**
 * Runs a build while holding the worktree's build lock, so two builds in one worktree, from two
 * terminals, agents, or the development app, never write the same files at once. A second
 * `hub` waits, saying so on standard error, until the first ends; a lock whose holder exited, or
 * whose process ID a later process took, is taken over.
 *
 * A process the holder started, named by {@link BUILD_LOCK_VARIABLE}, builds under the
 * holder's lock, as does a nested call in the holder itself. The lock is released when the
 * build ends or throws, and when `hub` is interrupted, which then exits as the signal would have.
 * Outside a Git repository there is no lock.
 * @param cwd A folder in the worktree.
 * @param work The build.
 * @param options Lock file, environment, and waiting, replaced in tests.
 * @returns What the build returns.
 */
export async function withBuildLock<T>(
  cwd: string,
  work: () => Promise<T>,
  options: BuildLockOptions = {},
): Promise<T> {
  const file = options.file ?? findLockFile(cwd);
  const env = options.env ?? process.env;
  if (file === undefined) {
    return work();
  }
  const holder = readLock(file);
  const inherited = env[BUILD_LOCK_VARIABLE];
  if (holder !== undefined && holder !== null && inherited !== undefined && inherited === tokenOf(holder)) {
    return work();
  }
  const own: LockRecord = {
    command: options.command ?? `hub ${process.argv.slice(2).join(" ")}`,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    version: LOCK_VERSION,
  };
  await acquire(file, own, options);
  const stopListening = onInterruption(() => release(file, own));
  env[BUILD_LOCK_VARIABLE] = tokenOf(own);
  try {
    return await work();
  } finally {
    if (inherited === undefined) {
      delete env[BUILD_LOCK_VARIABLE];
    } else {
      env[BUILD_LOCK_VARIABLE] = inherited;
    }
    stopListening();
    release(file, own);
  }
}

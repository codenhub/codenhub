import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readSystem, type ProcessInfo } from "../servers/processes.ts";
import { isRecordedProcess } from "../servers/registry.ts";
import type { CommandSpec } from "./execute.ts";
import { onInterruption } from "./interruptions.ts";

/** What a lock guards, as {@link withLock} names it. */
export interface LockKind {
  /**
   * Names the holder to the processes it starts, as `<pid>@<startedAt>`, so a `hub` the holder runs
   * works under its lock instead of waiting on it.
   */
  variable: string;
  /** The holder, as whoever waits is told, such as "another build in this worktree". */
  holder: string;
}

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

/** How {@link withLock} waits for a lock. Replaced in tests. */
export interface LockOptions {
  /** Named to whoever waits; defaults to this `hub` command line. */
  command?: string;
  /** Environment that carries the lock's variable to the processes started; defaults to this process's. */
  env?: NodeJS.ProcessEnv;
  /** Says that a run is waiting, and for what; defaults to standard error, which keeps standard output machine-readable. */
  notify?: (message: string) => void;
  /** Reads a running process; defaults to a system listing. */
  findProcess?: (pid: number) => Promise<ProcessInfo | undefined>;
  pollMs?: number;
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

/** Whether a process with this ID runs, of any user. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Reads one running process from the system listing. */
export async function findListedProcess(pid: number): Promise<ProcessInfo | undefined> {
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

async function acquire(file: string, own: LockRecord, kind: LockKind, options: LockOptions): Promise<void> {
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
      notify(`Waiting for ${kind.holder} to finish: pid ${holder.pid}, \`${holder.command}\`.`);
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
 * Gives a command the holder of the lock this process holds now, for a command whose environment
 * was put together before the lock was taken.
 * @param spec Command to run.
 * @param variable The lock's {@link LockKind.variable}.
 * @returns The command, with the variable as this process has it now.
 */
export function withHeldLock(spec: CommandSpec, variable: string): CommandSpec {
  if (spec.env === undefined) {
    return spec;
  }
  const env = { ...spec.env };
  delete env[variable];
  const holder = process.env[variable];
  return { ...spec, env: holder === undefined ? env : { ...env, [variable]: holder } };
}

/**
 * Runs work while holding a lock file, so two `hub` processes never do it at once. A second one
 * waits, saying so on standard error, until the first ends; a lock whose holder exited, or whose
 * process ID a later process took, is taken over.
 *
 * A process the holder started, named by the lock's variable, works under the holder's lock, as
 * does a nested call in the holder itself. The lock is released when the work ends or throws,
 * and when `hub` is interrupted, which then exits as the signal would have.
 * @param file Lock file.
 * @param kind What the lock guards.
 * @param work The work.
 * @param options Environment and waiting, replaced in tests.
 * @returns What the work returns.
 */
export async function withLock<T>(
  file: string,
  kind: LockKind,
  work: () => Promise<T>,
  options: LockOptions = {},
): Promise<T> {
  const env = options.env ?? process.env;
  const holder = readLock(file);
  const inherited = env[kind.variable];
  if (holder !== undefined && holder !== null && inherited !== undefined && inherited === tokenOf(holder)) {
    return work();
  }
  const own: LockRecord = {
    command: options.command ?? `hub ${process.argv.slice(2).join(" ")}`,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    version: LOCK_VERSION,
  };
  await acquire(file, own, kind, options);
  const stopListening = onInterruption(() => release(file, own));
  env[kind.variable] = tokenOf(own);
  try {
    return await work();
  } finally {
    if (inherited === undefined) {
      delete env[kind.variable];
    } else {
      env[kind.variable] = inherited;
    }
    stopListening();
    release(file, own);
  }
}

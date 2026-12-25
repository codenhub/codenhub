import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CommandSpec } from "./execute.ts";
import { withHeldLock, withLock, type LockKind } from "./lock.ts";

const MACHINE_LOCK: LockKind = {
  holder: "tests, type checking, or compliance checks another run started on this machine",
  variable: "CODENHUB_MACHINE_LOCK",
};

/**
 * Gives a command the holder of the machine lock this process holds now, so a `hub` it runs, such
 * as one a test starts, works under that lock instead of waiting on its own parent.
 * @param spec Command to run.
 * @returns The command, with the lock's variable as this process has it now.
 */
export function withHeldMachineLock(spec: CommandSpec): CommandSpec {
  return withHeldLock(spec, MACHINE_LOCK.variable);
}

/**
 * Runs tests, type checking, or compliance checks while holding a lock for the whole machine, so
 * runs from two worktrees or clones, such as two agents', take turns, as {@link withLock}
 * describes. Each run sizes its width and workers from the whole machine, unaware of the others.
 *
 * Browser suites have a lock of their own: they can hold it for an hour, too long for a type check
 * to wait.
 * @param root The worktree root, named to whoever waits.
 * @param work The run, without the builds before it.
 * @returns What the run returns.
 */
export async function withMachineLock<T>(root: string, work: () => Promise<T>): Promise<T> {
  return withLock(join(tmpdir(), "codenhub", "machine-lock.json"), MACHINE_LOCK, work, {
    command: `hub ${process.argv.slice(2).join(" ")} in ${root}`,
  });
}

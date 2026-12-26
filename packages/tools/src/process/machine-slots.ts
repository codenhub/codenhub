import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { ProcessInfo } from "../servers/processes.ts";
import { isRecordedProcess } from "../servers/registry.ts";
import type { CommandSpec } from "./execute.ts";
import { findListedProcess, isAlive, withLock, type LockKind } from "./lock.ts";
import { currentMachine, TEST_WORKER_POOL } from "./worker-budget.ts";

const HOLDER_VARIABLE = "CODENHUB_MACHINE_SLOTS";
const CLAIMS_VERSION = 1;
const POLL_MS = 250;
const GUARD_POLL_MS = 20;

/** Slots a type check or a compliance check takes: one busy thread, and the runtime's own beside it. */
export const CHECKER_SLOTS = 2;

/** Guards the claims file for the moment it takes to read and rewrite it. */
const CLAIMS_GUARD: LockKind = {
  holder: "another run claiming its share of this machine",
  variable: "CODENHUB_MACHINE_CLAIMS_GUARD",
};

/** One piece of a run's work, such as one package's suite, waiting for slots or holding them. */
export interface SlotClaim {
  /** Tells a claim from the others of its run. */
  id: number;
  /** The run: the `hub` process that made the claim. */
  pid: number;
  /** ISO timestamp, taken once that process runs, which tells it from a later one that took its ID. */
  startedAt: string;
  /** Command line and checkout of the run, named to whoever waits. */
  command: string;
  /** Slots asked for. */
  wanted: number;
  /** Slots held, or 0 while the claim waits. */
  held: number;
}

/** What a piece of work needs of the machine. */
export interface SlotRequest {
  /** The worktree root, named to whoever waits. */
  root: string;
  /** Slots the work would use with the machine to itself. */
  wanted: number;
}

/** Runs work while holding slots, as {@link withMachineSlots} does. */
export type SlotHolder = <T>(request: SlotRequest, work: (slots: number) => Promise<T>) => Promise<T>;

/** How {@link withMachineSlots} waits. Replaced in tests. */
export interface SlotOptions {
  /** Slots of the machine; defaults to the unit test worker pool of this one. */
  capacity?: number;
  /** Claims file; defaults to one in the system's temporary folder, which every checkout shares. */
  file?: string;
  /** Says that a run is waiting, and for what; defaults to standard error, which keeps standard output machine-readable. */
  notify?: (message: string) => void;
  /** Reads a running process; defaults to a system listing. */
  findProcess?: (pid: number) => Promise<ProcessInfo | undefined>;
  /** The run the claim belongs to; defaults to this process. */
  run?: Pick<SlotClaim, "command" | "pid" | "startedAt">;
  pollMs?: number;
}

function tokenOf({ pid, startedAt }: Pick<SlotClaim, "pid" | "startedAt">): string {
  return `${pid}@${startedAt}`;
}

/**
 * Decides how many slots a waiting claim gets now.
 *
 * A run that is alone gets what it asks for, so sharing costs it nothing. Runs that compete are
 * served by who holds least, then by who asked first, and none asks for more than its equal part
 * of the machine. A claim that does not fit yet keeps the ones behind it waiting too, or a large
 * suite would never start among small ones.
 * @param claims Every claim on the machine, in the order made.
 * @param claim The waiting claim, one of `claims`.
 * @param capacity Slots of the machine.
 * @returns Slots granted, or 0 to keep waiting.
 */
export function grantSlots(claims: readonly SlotClaim[], claim: SlotClaim, capacity: number): number {
  const heldByRun = new Map<string, number>();
  for (const other of claims) {
    heldByRun.set(tokenOf(other), (heldByRun.get(tokenOf(other)) ?? 0) + other.held);
  }
  if (heldByRun.size === 1) {
    return claim.wanted;
  }
  const part = Math.max(1, Math.floor(capacity / heldByRun.size));
  const heldBy = (waiting: SlotClaim): number => heldByRun.get(tokenOf(waiting)) as number;
  let free = capacity - [...heldByRun.values()].reduce((total, held) => total + held, 0);
  // `sort` is stable, so claims of runs that hold the same amount keep the order they were made in.
  for (const waiting of claims.filter(({ held }) => held === 0).sort((a, b) => heldBy(a) - heldBy(b))) {
    const share = Math.min(waiting.wanted, part);
    if (share > free) {
      return 0;
    }
    if (waiting === claim) {
      return share;
    }
    free -= share;
  }
  return 0;
}

function isClaim(value: unknown): value is SlotClaim {
  const claim = value as Partial<SlotClaim> | null;
  return (
    typeof claim === "object" &&
    claim !== null &&
    Number.isInteger(claim.id) &&
    Number.isInteger(claim.pid) &&
    typeof claim.startedAt === "string" &&
    typeof claim.command === "string" &&
    Number.isInteger(claim.wanted) &&
    Number.isInteger(claim.held)
  );
}

/** Reads the claims. Contents that do not parse hold nobody back: the next write replaces them. */
function readClaims(file: string): SlotClaim[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
  try {
    const { claims } = JSON.parse(text) as { claims?: unknown };
    return Array.isArray(claims) ? claims.filter(isClaim) : [];
  } catch {
    return [];
  }
}

function writeClaims(file: string, claims: readonly SlotClaim[]): void {
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ claims, version: CLAIMS_VERSION }, undefined, 2)}\n`);
  renameSync(draft, file);
}

const THIS_RUN = { pid: process.pid, startedAt: new Date().toISOString() };
let lastId = 0;
/** The updates of this process take turns here, so the guard only ever waits on another process. */
let lastUpdate: Promise<void> = Promise.resolve();

/** Replaces the claims with what `change` makes of those whose run is still there. */
async function updateClaims(
  file: string,
  isPresent: (claim: SlotClaim) => boolean,
  change: (claims: readonly SlotClaim[]) => readonly SlotClaim[],
): Promise<void> {
  const previous = lastUpdate;
  const { promise, resolve: finish } = Promise.withResolvers<void>();
  lastUpdate = promise;
  await previous;
  try {
    await withLock(
      `${file}.lock`,
      CLAIMS_GUARD,
      async () => writeClaims(file, change(readClaims(file).filter(isPresent))),
      { env: {}, notify: () => {}, pollMs: GUARD_POLL_MS },
    );
  } finally {
    finish();
  }
}

/**
 * Names the run that holds the slots to a command it starts, so a `hub` that command runs, such as
 * one a test starts, works within them instead of waiting on its own parent.
 * @param spec Command to run.
 * @returns The command, with the holder's variable in its environment.
 */
export function withSlotHolder(spec: CommandSpec): CommandSpec {
  const env = spec.env ?? process.env;
  return { ...spec, env: { ...env, [HOLDER_VARIABLE]: env[HOLDER_VARIABLE] ?? tokenOf(THIS_RUN) } };
}

/**
 * Runs one piece of work, such as one package's suite, while holding slots of the whole machine, so
 * the runs of several worktrees or clones, such as those of several agents, share it instead of each
 * sizing itself from all of it. The slots are given out as {@link grantSlots} describes.
 *
 * Work started by a run that holds slots, named by `CODENHUB_MACHINE_SLOTS`, is part of what that
 * run holds and never waits. The claims of a run that exited, or whose process ID a later process
 * took, are dropped by the next one to look, so nothing has to be released on a signal.
 * @param request What the work needs.
 * @param work The work, given the slots it got.
 * @param options Machine and waiting, replaced in tests.
 * @returns What the work returns.
 */
export async function withMachineSlots<T>(
  { root, wanted }: SlotRequest,
  work: (slots: number) => Promise<T>,
  options: SlotOptions = {},
): Promise<T> {
  if (process.env[HOLDER_VARIABLE] !== undefined) {
    return work(wanted);
  }
  const file = options.file ?? join(tmpdir(), "codenhub", "machine-slots.json");
  const capacity = options.capacity ?? TEST_WORKER_POOL.capacity(currentMachine());
  const findProcess = options.findProcess ?? findListedProcess;
  const notify = options.notify ?? ((message: string) => process.stderr.write(`${message}\n`));
  const run = options.run ?? { ...THIS_RUN, command: `hub ${process.argv.slice(2).join(" ")} in ${root}` };
  const own = tokenOf(run);
  lastId += 1;
  const id = lastId;
  const isOwn = (claim: SlotClaim): boolean => claim.id === id && tokenOf(claim) === own;
  const gone = new Set<string>();
  const checked = new Set<string>([own]);
  const announced = new Set<string>();
  const isPresent = (claim: SlotClaim): boolean =>
    tokenOf(claim) === own || (isAlive(claim.pid) && !gone.has(tokenOf(claim)));

  // Every step looks at the claims as they are, so one lost to a damaged file is made again.
  const step = async (): Promise<{ claims: readonly SlotClaim[]; slots: number }> => {
    let result: { claims: readonly SlotClaim[]; slots: number } = { claims: [], slots: 0 };
    await updateClaims(file, isPresent, (current) => {
      const claims = current.some(isOwn) ? current : [...current, { ...run, held: 0, id, wanted }];
      const claim = claims.find(isOwn) as SlotClaim;
      const slots = grantSlots(claims, claim, capacity);
      result = { claims, slots };
      return claims.map((other) => (other === claim ? { ...claim, held: slots } : other));
    });
    return result;
  };

  try {
    let { claims, slots } = await step();
    /* oxlint-disable no-await-in-loop -- each look at the claims decides whether to wait again */
    while (slots === 0) {
      const goneBefore = gone.size;
      for (const claim of claims) {
        // A dead run is told on every look; a reused ID only by the process list, read once per run.
        const token = tokenOf(claim);
        if (!checked.has(token)) {
          checked.add(token);
          if (!isRecordedProcess(claim, await findProcess(claim.pid))) {
            gone.add(token);
          }
        }
      }
      // A run already at work on something says nothing: it is not stuck behind anyone.
      const isStuck = !claims.some((claim) => tokenOf(claim) === own && claim.held > 0);
      for (const claim of isStuck ? claims : []) {
        const token = tokenOf(claim);
        if (claim.held > 0 && !gone.has(token) && !announced.has(token)) {
          announced.add(token);
          notify(`Waiting for a share of this machine, in use by pid ${claim.pid}, \`${claim.command}\`.`);
        }
      }
      if (gone.size === goneBefore) {
        await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? POLL_MS));
      }
      ({ claims, slots } = await step());
    }
    /* oxlint-enable no-await-in-loop */
    return await work(slots);
  } finally {
    await updateClaims(file, isPresent, (current) => current.filter((claim) => !isOwn(claim)));
  }
}

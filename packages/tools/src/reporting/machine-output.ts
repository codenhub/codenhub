import type { Reporter } from "./reporter.ts";

/**
 * Version of the shape {@link MachineResult} describes.
 *
 * Raised when a field is removed or changes meaning, never when one is added, so a
 * consumer reading an older or newer `hub` on another branch can tell which fields
 * to expect.
 */
export const MACHINE_SCHEMA_VERSION = 1;

/** How a command ended, as a consumer reads it. */
export type MachineOutcome = "passed" | "failed";

/** What every command prints with `--json`: one object, the same shape for every command. */
export interface MachineResult<Result> {
  /** {@link MACHINE_SCHEMA_VERSION} when this was written. */
  schemaVersion: number;
  /** Command name as typed, such as `list`. */
  command: string;
  /** Package names the selection resolved to, in the order the command used them. Empty for a command that selects none. */
  selection: string[];
  /** Whether the command passed: the same answer as its exit code. */
  outcome: MachineOutcome;
  /** Why the command failed before producing results. Absent when it produced them. */
  error?: string;
  /** One entry per package, or per item for a command that selects no package. */
  results: Result[];
}

/** Fields a command fills in; the rest of {@link MachineResult} is common to every command. */
export interface MachineReport<Result> {
  command: string;
  selection: readonly string[];
  outcome: MachineOutcome;
  error?: string;
  results: readonly Result[];
}

/**
 * Prints a command's result as one JSON document on standard output.
 *
 * Every command goes through here, so the envelope cannot drift between them.
 * @param reporter Output surface; `info` writes to standard output.
 * @param report What the command found.
 */
export function writeMachineResult<Result>(reporter: Reporter, report: MachineReport<Result>): void {
  const result: MachineResult<Result> = {
    command: report.command,
    outcome: report.outcome,
    results: [...report.results],
    schemaVersion: MACHINE_SCHEMA_VERSION,
    selection: [...report.selection],
  };
  if (report.error !== undefined) {
    result.error = report.error;
  }
  reporter.info(JSON.stringify(result, undefined, 2));
}

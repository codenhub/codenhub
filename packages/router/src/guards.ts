// Runs the guards of a branch, parents first, asking only those whose read inputs changed unless the navigation
// forces every one, and returns the records of those that passed.
import type { GuardOutcome, RunGuardsInput } from "./internal";

/**
 * Asks the guards of a branch, parents first. A guard whose record in `book` or `passed` still holds for its
 * inputs is reused without being called, unless `force` is set.
 *
 * @returns How they answered; never rejects.
 */
export function runGuards(input: RunGuardsInput): Promise<GuardOutcome> {
  void input;
  throw new Error("not implemented");
}

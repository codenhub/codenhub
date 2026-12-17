// Runs the guards of a branch, parents first, asking only those whose read inputs changed unless the navigation
// forces every one, and returns the records of those that passed.
import type { GuardOutcome, GuardRecord, RunGuardsInput } from "./internal";
import { isNotFound, Redirect } from "./route";
import { changeOf, track } from "./tracking";
import type { HookContext, RouteHooks } from "./types";

// Settles as `task` does, or rejects with the signal's reason once it aborts, so a guard that ignores its signal, such as
// one awaiting a request that never answers, does not hold a navigation the user left, nor the reloads waiting on it.
const unlessAborted = async <T>(task: T | Promise<T>, signal: AbortSignal): Promise<T> => {
  const aborted = Promise.withResolvers<never>();
  const abort = (): void => aborted.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([task, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
};

/**
 * Asks the guards of a branch, parents first. A guard whose record in `book` or `passed` still holds for its
 * inputs is reused without being called, unless `force` is set.
 *
 * @returns How they answered; never rejects.
 */
export async function runGuards(input: RunGuardsInput): Promise<GuardOutcome> {
  const { levels, passed, book, force, forced, inspector, navigation, signal } = input;
  const records: GuardRecord[] = [];
  for (const [index, level] of levels.entries()) {
    const { guard } = level.route.options as RouteHooks;
    if (guard === undefined) {
      continue;
    }
    const { id, pattern } = level;
    try {
      signal.throwIfAborted();
      const inputs = input.inputsOf(index);
      // A forced navigation still asks an ancestor only once across fall-throughs. Its inputs can
      // change on rematch (e.g. the child parsed a param the parent read).
      const answered = passed?.records.find((record) => record.level === id);
      const reason = force ?? (forced?.has(id) === true ? "invalidate" : null);
      const previous = answered ?? (reason === null ? book?.records.find((record) => record.level === id) : undefined);
      const change = previous && changeOf(previous.reads, previous.inputs, inputs);
      if (previous !== undefined && change === null) {
        records.push({ level: id, inputs, reads: previous.reads });
        if (inspector.has()) {
          inspector.emit({ type: "guard-reuse", level: id, pattern, navigation });
        }
        continue;
      }
      if (inspector.has()) {
        inspector.emit({
          type: "guard-start",
          level: id,
          pattern,
          navigation,
          reason: change?.reason ?? reason ?? "first",
          ...(change?.keys.length ? { keys: change.keys } : {}),
        });
      }
      const tracked = track<HookContext>({
        context: input.context as HookContext["context"],
        signal,
        params: inputs.params,
        location: inputs.location,
        get search() {
          return inputs.search();
        },
      });
      signal.throwIfAborted();
      // oxlint-disable-next-line no-await-in-loop -- Parents must allow entry before their children run.
      await unlessAborted(guard(tracked.context), signal);
      signal.throwIfAborted();
      records.push({ level: id, inputs, reads: tracked.reads() });
      if (inspector.has()) {
        inspector.emit({ type: "guard-end", level: id, pattern, navigation, outcome: "pass" });
      }
    } catch (error) {
      const result: GuardOutcome =
        error instanceof Redirect
          ? { type: "redirect", redirect: error }
          : isNotFound(error)
            ? { type: "notFound", levelId: id, passed: { records } }
            : { type: "error", levelId: id, error, passed: { records } };
      if (inspector.has()) {
        inspector.emit({
          type: "guard-end",
          level: id,
          pattern,
          navigation,
          outcome: result.type,
          ...(result.type === "error" ? { error } : {}),
        });
      }
      return result;
    }
  }
  return { type: "pass", book: { records } };
}

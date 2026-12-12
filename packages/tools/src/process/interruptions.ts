import { constants } from "node:os";

/** What ends `hub` from outside: Ctrl+C, `kill`, a closed terminal, and Ctrl+Break on Windows. */
const INTERRUPTIONS: readonly NodeJS.Signals[] =
  process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] : ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * Runs a cleanup when `hub` is interrupted, then exits as it would have without it, with 128 plus
 * the signal's number: listening replaces Node's own exit on those signals.
 * @param cleanup What to undo before `hub` exits; a second signal while it runs changes nothing.
 * @returns Stops listening.
 */
export function onInterruption(cleanup: () => Promise<void> | void): () => void {
  let isCleaning = false;
  const onSignal = async (signal: NodeJS.Signals): Promise<void> => {
    if (isCleaning) {
      return;
    }
    isCleaning = true;
    try {
      await cleanup();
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

import { execFile } from "node:child_process";

/** What a finished command printed. */
export interface RunResult {
  isSuccess: boolean;
  stdout: string;
  stderr: string;
}

/** Runs a program with arguments, never through a shell. Replaced in tests. */
export type Runner = (command: string, args: readonly string[], cwd: string, timeoutMs?: number) => Promise<RunResult>;

const MAX_OUTPUT = 32 * 1024 * 1024;

/**
 * Runs a program and collects its output.
 *
 * Arguments are passed as a list, never as a command line, so nothing a worktree
 * path holds can be read as shell syntax.
 */
export const run: Runner = (command, args, cwd, timeoutMs = 60_000) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, encoding: "utf8", maxBuffer: MAX_OUTPUT, timeout: timeoutMs, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({ isSuccess: error === null, stderr, stdout });
      },
    );
  });

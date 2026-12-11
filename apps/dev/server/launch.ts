import { spawn } from "node:child_process";

/** Lines of output kept for each server the app started, so a page opened later shows what came before. */
export const MAX_LINES = 5_000;

/** A process the app started: what it prints, and when it ends. */
export interface Child {
  /** Process ID, or `undefined` when it could not start. */
  pid: number | undefined;
  onText(listener: (text: string, stream: "stdout" | "stderr") => void): void;
  /** Called once, when it ends or could not start, after the reason it could not start is passed to `onText`. */
  onExit(listener: (code: number | null) => void): void;
}

/** Starts a program with arguments, never through a shell. Replaced in tests. */
export type Spawner = (command: string, args: readonly string[], cwd: string) => Child;

/**
 * Starts a program as a child of the app, its output piped back.
 *
 * It is not detached, so it stops with the app. On Linux and macOS it shares the app's process
 * group, so Ctrl+C in the app's terminal reaches it too. On Windows it gets its own hidden console,
 * which Ctrl+C does not reach; it stops because Node puts every child that is not detached in a job
 * object that ends them when the app exits. Stopping the app's process tree stops it everywhere.
 * Color is turned off, since the page shows plain text.
 */
export const spawnChild: Spawner = (command, args, cwd) => {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  const textListeners: ((text: string, stream: "stdout" | "stderr") => void)[] = [];
  const exitListeners: ((code: number | null) => void)[] = [];
  let hasExited = false;
  const exit = (code: number | null): void => {
    if (hasExited) {
      return;
    }
    hasExited = true;
    exitListeners.forEach((listener) => listener(code));
  };
  // A program that cannot start, such as in a folder since removed, reports an error and then closes:
  // it ends once, its reason written first as what it printed, since nothing else will say why.
  child.on("error", (error) => {
    if (!hasExited) {
      textListeners.forEach((listener) => listener(`${error.message}\n`, "stderr"));
    }
    exit(null);
  });
  child.on("close", exit);
  child.stdout.on("data", (text: string) => textListeners.forEach((listener) => listener(text, "stdout")));
  child.stderr.on("data", (text: string) => textListeners.forEach((listener) => listener(text, "stderr")));
  return {
    pid: child.pid,
    onExit: (listener) => {
      exitListeners.push(listener);
    },
    onText: (listener) => {
      textListeners.push(listener);
    },
  };
};

// oxlint-disable-next-line no-control-regex -- terminal escape sequences are what it removes
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;

/** The last lines a process printed, with what a listener needs to follow it. */
export interface OutputLog {
  /** Lines kept so far, oldest first. */
  lines(): string[];
  /** Adds printed text; a line is kept once it ends. */
  append(text: string): void;
  /** Keeps a last line that never ended, once the process has. */
  end(): void;
  /** Calls `listener` with each batch of new lines; returns a function that stops it. */
  subscribe(listener: (lines: string[]) => void): () => void;
}

/**
 * Creates an output log that keeps the last `limit` lines.
 *
 * Escape sequences are removed, since they color a terminal and mean nothing on the page. A lone
 * carriage return, which a terminal uses to redraw a line, ends the line here.
 */
export function createOutputLog(limit = MAX_LINES): OutputLog {
  let kept: string[] = [];
  let partial = "";
  const listeners = new Set<(lines: string[]) => void>();
  const add = (lines: string[]): void => {
    if (lines.length === 0) {
      return;
    }
    kept = [...kept, ...lines].slice(-limit);
    for (const listener of listeners) {
      listener(lines);
    }
  };
  return {
    append: (text) => {
      const pieces = (partial + text.replace(ESCAPES, "")).split(/\r\n|\r|\n/);
      partial = pieces.pop() ?? "";
      add(pieces);
    },
    end: () => {
      if (partial !== "") {
        const last = partial;
        partial = "";
        add([last]);
      }
    },
    lines: () => kept,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

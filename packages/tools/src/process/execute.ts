import { spawn, spawnSync } from "node:child_process";

const WINDOWS_QUOTE_ESCAPE = /(?<!\\)(\\*)"/g;
const WINDOWS_TRAILING_BACKSLASHES = /(?<!\\)(\\+)$/g;
const CMD_ESCAPE = /[\s"&()<>^|%]/g;
const WINDOWS_COMMAND_QUOTING_REQUIRED = /[\s"&()<>^|%]/;
const WINDOWS_INVOCATION_VARIABLE = "CODENHUB_INVOCATION";
const FORCE_KILL_GRACE_MS = 5000;
const PROCESS_TABLE_TIMEOUT_MS = 2000;
const PROCESS_TABLE_MAX_BYTES = 16 * 1024 * 1024;
const STOPPED_CONFIRM_MS = 3000;
const EXIT_POLL_MS = 100;

/** A resolved child process invocation. */
export interface CommandSpec {
  /**
   * Executable name resolved through `PATH`, such as `pnpm` or `oxlint`.
   *
   * When {@link CommandSpec.shell} is set, this holds the shell command line;
   * {@link CommandSpec.args} are appended without reparsing their values.
   */
  command: string;
  /** Arguments passed to the executable or appended to the shell command line. */
  args: readonly string[];
  /** Absolute working directory for the child process. */
  cwd: string;
  /**
   * Whether {@link CommandSpec.command} is a shell command line rather than an
   * executable.
   *
   * Package scripts are shell lines: they chain with `&&`, quote their own
   * arguments, and are written against a shell rather than against `spawn`.
   * Running one without a shell would need the tooling to reimplement that
   * parsing, so the platform interpreter is handed the line as written.
   */
  shell?: boolean;
  /** Environment for the child process. Defaults to this process's environment. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** How a child process should be started and observed. */
export interface ExecuteOptions {
  /**
   * `inherit` streams child output straight to the terminal, which is required
   * for interactive commands. `pipe` captures output so it can be replayed after
   * concurrent runs finish.
   */
  stdio: "inherit" | "pipe";
  /** Milliseconds before the child process tree is killed, or `undefined` to wait indefinitely. */
  timeoutMs?: number;
  /** Called once the child has started, with its process ID. */
  onSpawn?: (processId: number) => void;
  /** Called with each chunk the child prints, as it prints it, when `stdio` is `pipe`. */
  onOutput?: (stream: "stdout" | "stderr", text: string) => void;
}

/** Observed result of a finished child process. */
export interface CommandOutcome {
  /** Whether the process exited successfully. */
  isSuccess: boolean;
  /** Process exit code, or `undefined` when the process was terminated by a signal. */
  exitCode?: number;
  /** Whether the process was killed because it exceeded its timeout. */
  didTimeOut: boolean;
  /** Wall-clock duration in milliseconds. */
  durationMs: number;
  /** Combined stdout and stderr, present only when `stdio` was `pipe`. */
  output?: string;
  /**
   * Standard output alone, present only when `stdio` was `pipe`.
   *
   * Commands that emit machine-readable output on stdout and progress on stderr
   * cannot use {@link CommandOutcome.output}, which interleaves both.
   */
  stdout?: string;
}

/**
 * Wraps an argument in double quotes the way the Windows C runtime unwraps them.
 *
 * Backslashes are literal unless they precede a quote or close the argument,
 * which is the escaping the runtime applies when it parses a command line.
 * @param argument Argument to quote.
 * @returns Argument wrapped in quotes, with its backslashes and quotes escaped.
 */
export function quoteForWindows(argument: string): string {
  const escaped = argument.replaceAll(WINDOWS_QUOTE_ESCAPE, '$1$1\\"').replaceAll(WINDOWS_TRAILING_BACKSLASHES, "$1$1");
  return `"${escaped}"`;
}

function quoteForCmd(argument: string): string {
  const escaped = argument
    .replaceAll(WINDOWS_QUOTE_ESCAPE, '$1$1\\"')
    .replaceAll(WINDOWS_TRAILING_BACKSLASHES, "$1$1")
    .replaceAll(CMD_ESCAPE, "^$&");
  return `^"${escaped}^"`;
}

/**
 * Places command parts in the child environment so `cmd.exe` expands each part
 * once without interpreting percent sequences introduced by its value.
 * @param parts Command and arguments to transport.
 * @param baseEnvironment Environment inherited by the invocation.
 * @returns Environment and references safe to place in a `/c` command string.
 */
function transportWindowsCommandParts(
  parts: readonly string[],
  baseEnvironment: Readonly<Record<string, string | undefined>> | undefined,
): { env: NodeJS.ProcessEnv; references: string[] } {
  const env = { ...(baseEnvironment ?? process.env) } as NodeJS.ProcessEnv;
  const usedNames = new Set(Object.keys(env).map((name) => name.toUpperCase()));
  const references = parts.map((part, index) => {
    let name = `${WINDOWS_INVOCATION_VARIABLE}_${index}`;
    while (usedNames.has(name)) {
      name = `_${name}`;
    }
    usedNames.add(name);
    env[name] = quoteForCmd(part);
    return `%${name}%`;
  });
  return { env, references };
}

function quoteWindowsCommand(command: string): string {
  return WINDOWS_COMMAND_QUOTING_REQUIRED.test(command) ? quoteForWindows(command) : command;
}

/**
 * Builds the platform-specific invocation for a command.
 *
 * Node refuses to spawn Windows `.cmd` shims directly, so commands installed by
 * package managers must be routed through the command interpreter.
 * @param spec Command to invoke.
 * @returns Executable, arguments, and whether Windows verbatim argument handling applies.
 */
export function resolveInvocation(spec: CommandSpec): {
  file: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  useWindowsVerbatimArguments: boolean;
} {
  if (spec.shell === true) {
    // `/s` makes the interpreter strip only the outermost quotes and take the
    // rest verbatim, which is what lets a script body keep its own quoting.
    if (process.platform === "win32") {
      const transported = transportWindowsCommandParts(spec.args, spec.env);
      const commandLine = [spec.command, ...transported.references].join(" ");
      return {
        args: ["/d", "/s", "/c", `"${commandLine}"`],
        env: transported.env,
        file: process.env.ComSpec ?? "cmd.exe",
        useWindowsVerbatimArguments: true,
      };
    }
    return {
      args: ["-c", `${spec.command} "$@"`, "--", ...spec.args],
      env: spec.env as NodeJS.ProcessEnv | undefined,
      file: "/bin/sh",
      useWindowsVerbatimArguments: false,
    };
  }
  if (process.platform !== "win32") {
    return {
      args: [...spec.args],
      env: spec.env as NodeJS.ProcessEnv | undefined,
      file: spec.command,
      useWindowsVerbatimArguments: false,
    };
  }

  // The interpreter strips the outermost quotes, so the whole command line is
  // wrapped to survive an executable path that contains spaces.
  const transported = transportWindowsCommandParts(spec.args, spec.env);
  const commandLine = [quoteWindowsCommand(spec.command), ...transported.references].join(" ");
  return {
    args: ["/d", "/s", "/c", `"${commandLine}"`],
    env: transported.env,
    file: process.env.ComSpec ?? "cmd.exe",
    useWindowsVerbatimArguments: true,
  };
}

/**
 * Renders a command as a copyable shell line for diagnostics and dry runs.
 * @param spec Command to render.
 * @returns Human-readable command line.
 */
export function formatCommand(spec: CommandSpec): string {
  if (spec.shell === true) {
    return [
      spec.command,
      ...spec.args.map((argument) => (/[\s"]/u.test(argument) ? quoteForWindows(argument) : argument)),
    ].join(" ");
  }
  return [spec.command, ...spec.args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ");
}

/**
 * Lists every process descended from one, read from a `ps` snapshot.
 *
 * A package script runs under a shell, and the shell's children are what hold
 * the output pipes open: signalling the shell alone leaves them running, and the
 * run waits on them as if nothing had been killed.
 * @param processId Root of the tree.
 * @param table `pid ppid` lines, one process per line.
 * @returns Descendant process ids, excluding the root itself.
 */
export function listDescendants(processId: number, table: string): number[] {
  const childrenByParent = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid === undefined || ppid === undefined || !Number.isInteger(pid) || !Number.isInteger(ppid)) {
      continue;
    }
    childrenByParent.set(ppid, [...(childrenByParent.get(ppid) ?? []), pid]);
  }
  const descendants: number[] = [];
  const pending = [processId];
  while (pending.length > 0) {
    const children = childrenByParent.get(pending.pop() as number) ?? [];
    descendants.push(...children);
    pending.push(...children);
  }
  return descendants;
}

function signalAll(processIds: readonly number[], signal: NodeJS.Signals): void {
  for (const processId of processIds) {
    try {
      process.kill(processId, signal);
    } catch {
      // Already gone, which is the outcome being asked for.
    }
  }
}

function killProcessTree(processId: number, kill: (signal: NodeJS.Signals) => void): void {
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(processId), "/t", "/f"], { stdio: "ignore" }).unref();
    return;
  }
  signalTree(processId, kill);
}

function readDescendants(processId: number): number[] {
  // The tree is read before anything is signalled: once the root dies its
  // children are re-parented and no longer traceable to it. A child spawned in
  // its own process group would be simpler to kill, but would also stop
  // receiving the terminal's Ctrl+C, so an interrupted run would leave it behind.
  // Bounded because it runs synchronously: a `ps` that stalled would stall every
  // other run with it. A failed or truncated snapshot falls back to the root alone.
  const snapshot = spawnSync("ps", ["-A", "-o", "pid=,ppid="], {
    encoding: "utf8",
    maxBuffer: PROCESS_TABLE_MAX_BYTES,
    timeout: PROCESS_TABLE_TIMEOUT_MS,
  });
  return snapshot.status === 0 ? listDescendants(processId, snapshot.stdout) : [];
}

function signalTree(processId: number, kill: (signal: NodeJS.Signals) => void): void {
  const descendants = readDescendants(processId);
  kill("SIGTERM");
  signalAll(descendants, "SIGTERM");
  setTimeout(() => {
    kill("SIGKILL");
    signalAll(descendants, "SIGKILL");
  }, FORCE_KILL_GRACE_MS).unref();
}

/**
 * Stops a process and every process it started, as a timed-out run is stopped.
 *
 * Used for a process this run did not start, such as a server another `hub` left
 * running, so it is reached by its ID rather than through a child handle.
 * @param processId Root of the tree.
 * @returns Resolves once the stop was requested; on Windows, once `taskkill` finished.
 */
export async function stopProcessTree(processId: number): Promise<void> {
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      spawn("taskkill", ["/pid", String(processId), "/t", "/f"], { stdio: "ignore" })
        .on("error", () => resolve())
        .on("close", () => resolve());
    });
    return;
  }
  signalTree(processId, (signal) => signalAll([processId], signal));
}

function isRunning(processId: number): boolean {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    // Refused means it exists and belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function waitForExit(processIds: readonly number[], timeoutMs: number): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (processIds.some(isRunning)) {
    if (performance.now() >= deadline) {
      return false;
    }
    // oxlint-disable-next-line no-await-in-loop -- each poll waits on the one before
    await new Promise((resolve) => setTimeout(resolve, EXIT_POLL_MS));
  }
  return true;
}

/**
 * Stops a process and every process it started, as {@link stopProcessTree} does, and waits
 * for the process to exit, for a caller that ends as soon as it returns.
 *
 * Elsewhere than on Windows, what is still running after the grace period is killed
 * before this returns, rather than by a timer the caller's exit would cancel.
 * @param processId Root of the tree.
 * @returns Whether the root process is gone, within a few seconds of being killed.
 */
export async function stopProcessTreeAndWait(processId: number): Promise<boolean> {
  if (process.platform === "win32") {
    await stopProcessTree(processId);
    return waitForExit([processId], STOPPED_CONFIRM_MS);
  }
  const tree = [processId, ...readDescendants(processId)];
  signalAll(tree, "SIGTERM");
  if (!(await waitForExit(tree, FORCE_KILL_GRACE_MS))) {
    signalAll(tree, "SIGKILL");
  }
  return waitForExit([processId], STOPPED_CONFIRM_MS);
}

/**
 * Stops exactly the processes named, each by its ID, without asking the system to find their
 * children, and waits for them to exit, for a caller that has already read which processes a
 * tree holds. On Windows each is ended at once; elsewhere each is asked to stop, and what is
 * still running after the grace period is killed.
 * @param processIds Processes to stop, in the order to stop them, such as children first.
 * @returns Whether every one of them is gone, within a few seconds of being killed.
 */
export async function stopProcessesAndWait(processIds: readonly number[]): Promise<boolean> {
  // On Windows a signal ends the process outright, so there is no grace period to wait out.
  signalAll(processIds, "SIGTERM");
  if (process.platform !== "win32" && !(await waitForExit(processIds, FORCE_KILL_GRACE_MS))) {
    signalAll(processIds, "SIGKILL");
  }
  return waitForExit(processIds, STOPPED_CONFIRM_MS);
}

/**
 * Runs a command to completion.
 *
 * The process tree is killed when `timeoutMs` elapses, which prevents a hanging
 * package from blocking a whole workspace run. Failure is reported through the
 * returned outcome rather than by throwing; only a failure to spawn rejects.
 * @param spec Command to run.
 * @param options Streaming and timeout behavior.
 * @returns Outcome describing exit status, duration, and captured output.
 */
export async function execute(spec: CommandSpec, options: ExecuteOptions): Promise<CommandOutcome> {
  const startedAt = performance.now();
  const invocation = resolveInvocation(spec);

  return new Promise<CommandOutcome>((resolve, reject) => {
    const child = spawn(invocation.file, invocation.args, {
      cwd: spec.cwd,
      env: invocation.env,
      stdio: options.stdio === "inherit" ? "inherit" : ["ignore", "pipe", "pipe"],
      windowsVerbatimArguments: invocation.useWindowsVerbatimArguments,
    });
    if (child.pid !== undefined) {
      options.onSpawn?.(child.pid);
    }

    const chunks: string[] = [];
    const stdoutChunks: string[] = [];
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      chunks.push(chunk);
      stdoutChunks.push(chunk);
      options.onOutput?.("stdout", chunk);
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      chunks.push(chunk);
      options.onOutput?.("stderr", chunk);
    });

    // Set once the script itself has exited. `close` can wait longer on a process
    // the script left behind that still holds its output pipes.
    let hasExited = false;
    child.on("exit", () => {
      hasExited = true;
    });

    let didTimeOut = false;
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            if (hasExited) {
              // The script finished, so there is no tree to kill: the leftover
              // process is out of reach. Releasing our ends of the pipes lets `close` fire.
              child.stdout?.destroy();
              child.stderr?.destroy();
              return;
            }
            didTimeOut = true;
            if (child.pid !== undefined) {
              killProcessTree(child.pid, (signal) => child.kill(signal));
            }
          }, options.timeoutMs);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Failed to run \`${formatCommand(spec)}\` in ${spec.cwd}: ${error.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        didTimeOut,
        durationMs: performance.now() - startedAt,
        exitCode: code ?? undefined,
        isSuccess: code === 0 && !didTimeOut,
        output: options.stdio === "pipe" ? chunks.join("") : undefined,
        stdout: options.stdio === "pipe" ? stdoutChunks.join("") : undefined,
      });
    });
  });
}

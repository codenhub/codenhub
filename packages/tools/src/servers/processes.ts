import { execFile } from "node:child_process";

const LISTING_TIMEOUT_MS = 15_000;
const LISTING_MAX_BYTES = 32 * 1024 * 1024;

/** One running process. */
export interface ProcessInfo {
  pid: number;
  ppid: number;
  /** Full command line, or an empty string when the system does not show it. */
  command: string;
  /**
   * When it started, in milliseconds since the epoch, absent when the system does not show it.
   * A process ID is reused once its process exits; the start tells the two apart.
   */
  startedAt?: number;
}

/** A process listening for TCP connections on a port. */
export interface ListeningSocket {
  pid: number;
  port: number;
}

/** What the system reports about its processes, read once per listing. */
export interface SystemSnapshot {
  processes: ProcessInfo[];
  listening: ListeningSocket[];
}

function toInteger(value: string | undefined): number | undefined {
  const number = Number(value);
  return value !== undefined && value !== "" && Number.isInteger(number) ? number : undefined;
}

function portOf(address: string): number | undefined {
  return toInteger(address.slice(address.lastIndexOf(":") + 1));
}

/**
 * Parses `netstat -ano` (Windows). `-p TCP` would leave out IPv6, where a server on
 * `localhost` often listens. A socket is listening when it has no remote end, which
 * holds in every language, unlike the state column, which Windows translates.
 * @param output What it printed.
 * @returns Listening sockets.
 */
export function parseNetstat(output: string): ListeningSocket[] {
  const sockets: ListeningSocket[] = [];
  for (const line of output.split(/\r?\n/)) {
    const [protocol, local, remote, , pid] = line.trim().split(/\s+/);
    const port = local === undefined ? undefined : portOf(local);
    const processId = toInteger(pid);
    const isListening = remote === "0.0.0.0:0" || remote === "[::]:0";
    if (protocol === "TCP" && isListening && port !== undefined && processId !== undefined) {
      sockets.push({ pid: processId, port });
    }
  }
  return sockets;
}

/**
 * Parses `ss -ltnpH` (Linux).
 * @param output What it printed.
 * @returns Listening sockets; one per process when several share a socket.
 */
export function parseSs(output: string): ListeningSocket[] {
  const sockets: ListeningSocket[] = [];
  for (const line of output.split("\n")) {
    const local = line.trim().split(/\s+/)[3];
    const port = local === undefined ? undefined : portOf(local);
    if (port === undefined) {
      continue;
    }
    for (const [, pid] of line.matchAll(/pid=(\d+)/g)) {
      sockets.push({ pid: Number(pid), port });
    }
  }
  return sockets;
}

/**
 * Parses `lsof -nP -iTCP -sTCP:LISTEN -Fpn` (macOS), which prints a `p<pid>` line
 * followed by an `n<address>` line for each socket that process holds.
 * @param output What it printed.
 * @returns Listening sockets.
 */
export function parseLsof(output: string): ListeningSocket[] {
  const sockets: ListeningSocket[] = [];
  let pid: number | undefined;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) {
      pid = toInteger(line.slice(1));
    } else if (line.startsWith("n") && pid !== undefined) {
      const port = portOf(line.slice(1));
      if (port !== undefined) {
        sockets.push({ pid, port });
      }
    }
  }
  return sockets;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Parses `ps -A -ww -o pid=,ppid=,lstart=,args=` (macOS and Linux), run with
 * {@link psEnvironment}, whose start reads as `Wed Dec  9 10:00:00 2026` in local time.
 * @param output What it printed.
 * @returns Processes; one whose start does not read as a date has none.
 */
export function parsePs(output: string): ProcessInfo[] {
  const processes: ProcessInfo[] = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+\S+\s+(\S+)\s+(\d+)\s+(\d+):(\d+):(\d+)\s+(\d+)\s?(.*)$/.exec(line);
    if (match === null) {
      continue;
    }
    const [, pid, ppid, month, day, hours, minutes, seconds, year, command] = match;
    const monthIndex = MONTHS.indexOf(month!);
    const startedAt =
      monthIndex === -1
        ? undefined
        : new Date(Number(year), monthIndex, Number(day), Number(hours), Number(minutes), Number(seconds)).getTime();
    processes.push({
      command: command!.trim(),
      pid: Number(pid),
      ppid: Number(ppid),
      ...(startedAt === undefined || Number.isNaN(startedAt) ? {} : { startedAt }),
    });
  }
  return processes;
}

/**
 * Parses the JSON PowerShell prints for `Win32_Process` (Windows), whose `StartedAt` is
 * the process's creation in milliseconds since the epoch.
 * @param output What it printed: one object, or a list of them.
 * @returns Processes.
 * @throws When the output is not JSON.
 */
export function parseWindowsProcesses(output: string): ProcessInfo[] {
  const parsed: unknown = JSON.parse(output);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items.flatMap((item: Record<string, unknown>) => {
    const pid = item.ProcessId;
    const ppid = item.ParentProcessId;
    const startedAt = item.StartedAt;
    return typeof pid === "number" && typeof ppid === "number"
      ? [
          {
            command: typeof item.CommandLine === "string" ? item.CommandLine : "",
            pid,
            ppid,
            ...(typeof startedAt === "number" && Number.isFinite(startedAt) ? { startedAt } : {}),
          },
        ]
      : [];
  });
}

const UTF8 = /utf-?8/i;

/**
 * The environment `ps` runs in: times in the C locale, which prints the start in the English
 * form {@link parsePs} reads, and characters in UTF-8, so a path outside ASCII prints as typed.
 * `LC_ALL` is dropped because it overrides both.
 * @param env The environment to start from.
 * @param platform The system `ps` runs on; macOS names its UTF-8 locale `UTF-8`, Linux `C.UTF-8`.
 * @returns A new environment; `env` is not changed.
 */
export function psEnvironment(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): NodeJS.ProcessEnv {
  const { LC_ALL, ...rest } = env;
  const ctype = LC_ALL || env.LC_CTYPE || env.LANG || "";
  return {
    ...rest,
    LC_CTYPE: UTF8.test(ctype) ? ctype : platform === "darwin" ? "UTF-8" : "C.UTF-8",
    LC_TIME: "C",
  };
}

/** Runs a listing command. `lsof` exits with 1 when nothing listens, which is an empty listing, not a failure. */
async function read(
  command: string,
  args: readonly string[],
  { emptyExitCode, env }: { emptyExitCode?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { encoding: "utf8", env, maxBuffer: LISTING_MAX_BYTES, timeout: LISTING_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        if (error === null || (error.code === emptyExitCode && stdout === "")) {
          resolve(stdout);
        } else {
          reject(new Error(`\`${command}\` failed: ${error.message}`));
        }
      },
    );
  });
}

// PowerShell 5.1 writes in the console's code page, which turns a path outside ASCII into
// one no worktree matches, unless told to write UTF-8, which Node reads.
const WINDOWS_PROCESSES =
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;" +
  " Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine,CreationDate" +
  " | Select-Object ProcessId,ParentProcessId,CommandLine," +
  "@{n='StartedAt';e={if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }}}" +
  " | ConvertTo-Json -Compress";

/**
 * Reads every process and every listening TCP socket on this machine.
 *
 * Windows has no `ps`, and `wmic` is gone from current releases, so its process list
 * comes from PowerShell, which takes a second or two; a listing is read on request,
 * never on a timer.
 * @returns What the system reports.
 * @throws When a listing command is missing or fails.
 */
export async function readSystem(): Promise<SystemSnapshot> {
  if (process.platform === "win32") {
    const [sockets, processes] = await Promise.all([
      read("netstat", ["-ano"]),
      read("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PROCESSES]),
    ]);
    return { listening: parseNetstat(sockets), processes: parseWindowsProcesses(processes) };
  }
  const isMac = process.platform === "darwin";
  const [sockets, processes] = await Promise.all([
    isMac ? read("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"], { emptyExitCode: 1 }) : read("ss", ["-ltnpH"]),
    read("ps", ["-A", "-ww", "-o", "pid=,ppid=,lstart=,args="], { env: psEnvironment(process.env, process.platform) }),
  ]);
  return { listening: isMac ? parseLsof(sockets) : parseSs(sockets), processes: parsePs(processes) };
}

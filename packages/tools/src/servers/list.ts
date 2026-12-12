import type { ProcessInfo, SystemSnapshot } from "./processes.ts";
import { SERVER_SCRIPTS, type ServerEntry } from "./registry.ts";

/** One server, as `hub servers` reports it. */
export interface Server {
  /** Process to stop: the root `hub` started, or the process found listening. */
  pid: number;
  /** Whether `hub` recorded it, rather than it being found listening. */
  isRegistered: boolean;
  /** Worktree root, with forward slashes, or `null` when it cannot be told. */
  worktree: string | null;
  /** Package name, known only for a registered server. */
  package: string | null;
  /** Package script, known only for a registered server. */
  script: string | null;
  command: string;
  /** ISO timestamp, known only for a registered server. */
  startedAt: string | null;
  /** Ports its process tree listens on, ascending; empty while it is starting. */
  ports: number[];
}

/**
 * Whether a process can be the child of the one now holding its listed parent's ID. Windows never
 * re-parents a process whose parent exited, so its parent ID can name a later process that took the
 * ID; a child never starts before its parent. When either start is unknown, the link is trusted.
 */
function isChildOf(child: ProcessInfo, parent: ProcessInfo | undefined): boolean {
  return parent?.startedAt === undefined || child.startedAt === undefined || child.startedAt >= parent.startedAt;
}

/**
 * Lists a process and every process it started, by the parent links {@link isChildOf} trusts.
 * @param pid Root of the tree.
 * @param processes Every process on the machine.
 * @param isOutside Whether a descendant, and every process under it, is left out of the tree.
 * @returns The root first, then its descendants, each after its parent.
 */
export function descendantsOf(
  pid: number,
  processes: readonly ProcessInfo[],
  isOutside: (info: ProcessInfo) => boolean = () => false,
): Set<number> {
  const byPid = new Map(processes.map((info) => [info.pid, info]));
  const children = new Map<number, number[]>();
  for (const info of processes) {
    const { pid: child, ppid } = info;
    if (child !== ppid && isChildOf(info, byPid.get(ppid))) {
      children.set(ppid, [...(children.get(ppid) ?? []), child]);
    }
  }
  const tree = new Set([pid]);
  const pending = [pid];
  while (pending.length > 0) {
    for (const child of children.get(pending.pop()!) ?? []) {
      if (!tree.has(child) && !isOutside(byPid.get(child)!)) {
        tree.add(child);
        pending.push(child);
      }
    }
  }
  return tree;
}

// The entry `hub` runs, whether through the pnpm shims in `node_modules/.bin` or by its path in the worktree.
const HUB_ENTRY = /(?:^|[\s"'/])tools\/src\/cli\.ts["']?(?:\s+(.*))?$/;

/**
 * Whether a command line is a `hub` run of something other than a server script, such as tests,
 * whose servers belong to that run and are not development servers.
 * @param command Full command line.
 * @param hubCommands Names of `hub` commands, which tell `hub test theme` from `hub theme dev`.
 */
function isNonServerHubRun(command: string, hubCommands: ReadonlySet<string>): boolean {
  const match = HUB_ENTRY.exec(command.replaceAll("\\", "/"));
  if (match === null) {
    return false;
  }
  const [first, second] = (match[1] ?? "")
    .split(/\s+/)
    .map((token) => token.replace(/^["']|["']$/g, ""))
    .filter((token) => token !== "" && !token.startsWith("-"));
  // A first word that is no command is a package, followed by its script.
  const script = first === undefined || SERVER_SCRIPTS.has(first) || hubCommands.has(first) ? first : second;
  return script === undefined || !SERVER_SCRIPTS.has(script);
}

function isStartedByNonServerHubRun(
  info: ProcessInfo,
  byPid: ReadonlyMap<number, ProcessInfo>,
  hubCommands: ReadonlySet<string>,
): boolean {
  const seen = new Set([info.pid]);
  let child = info;
  let parent = byPid.get(child.ppid);
  while (parent !== undefined && !seen.has(parent.pid) && isChildOf(child, parent)) {
    if (isNonServerHubRun(parent.command, hubCommands)) {
      return true;
    }
    seen.add(parent.pid);
    child = parent;
    parent = byPid.get(child.ppid);
  }
  return false;
}

/**
 * Whether a command line runs Node itself, the only processes offered for stopping,
 * so a database or another application listening locally is never listed.
 * @param command Full command line.
 * @returns Whether its executable is `node`.
 */
export function isNodeCommand(command: string): boolean {
  const trimmed = command.trim();
  const executable = trimmed.startsWith('"') ? trimmed.slice(1, trimmed.indexOf('"', 1)) : trimmed.split(/\s/)[0]!;
  return /^node(\.exe)?$/i.test(executable.split(/[\\/]/).at(-1) ?? "");
}

/**
 * Picks the worktree a command line belongs to: the longest worktree path it contains.
 * @param command Full command line.
 * @param worktrees Worktree roots, with forward slashes.
 * @returns The worktree, or `null`.
 */
export function attributeWorktree(command: string, worktrees: readonly string[]): string | null {
  // Windows paths compare without case and with either slash.
  const normalized = command.replaceAll("\\", "/").toLowerCase();
  const matches = worktrees.filter((worktree) => {
    const path = worktree.replace(/\/$/, "").toLowerCase();
    const at = normalized.indexOf(path);
    return at !== -1 && /^($|[/\s"'])/.test(normalized.slice(at + path.length));
  });
  return matches.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * Merges recorded servers with the Node processes found listening.
 *
 * A recorded server's ports are those its process tree listens on now, so they are
 * right even when its configured port was taken and the server moved to another. The tree
 * stops at a `hub` run of anything but a server script, such as a check the development app
 * runs, whose servers are that run's and not the recorded server's.
 * A listening process inside a recorded tree belongs to that entry, not to the list
 * of servers found. A process a `hub` run of anything but a server script started, such as
 * the server a browser test run starts, is left out: it belongs to that run, which stopping it
 * would break.
 * @param entries Recorded servers still running.
 * @param system Processes and listening sockets.
 * @param worktrees Worktree roots, with forward slashes, to attribute found servers.
 * @param hubCommands Names of `hub` commands, to read a `hub` command line.
 * @returns Recorded servers first, oldest first, then found ones by port.
 */
export function listServers(
  entries: readonly ServerEntry[],
  system: SystemSnapshot,
  worktrees: readonly string[],
  hubCommands: ReadonlySet<string>,
): Server[] {
  const portsByPid = new Map<number, Set<number>>();
  for (const { pid, port } of system.listening) {
    portsByPid.set(pid, (portsByPid.get(pid) ?? new Set()).add(port));
  }
  const claimed = new Set<number>();
  const isNonServerRun = ({ command }: ProcessInfo) => isNonServerHubRun(command, hubCommands);
  const registered = [...entries]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((entry): Server => {
      const ports = new Set<number>();
      for (const pid of descendantsOf(entry.pid, system.processes, isNonServerRun)) {
        claimed.add(pid);
        for (const port of portsByPid.get(pid) ?? []) {
          ports.add(port);
        }
      }
      return {
        command: entry.command,
        isRegistered: true,
        package: entry.package,
        pid: entry.pid,
        ports: [...ports].sort((a, b) => a - b),
        script: entry.script,
        startedAt: entry.startedAt,
        worktree: entry.worktree,
      };
    });
  const byPid = new Map(system.processes.map((info) => [info.pid, info]));
  const found = [...portsByPid]
    .filter(([pid]) => {
      const info = byPid.get(pid);
      return (
        !claimed.has(pid) &&
        info !== undefined &&
        isNodeCommand(info.command) &&
        !isStartedByNonServerHubRun(info, byPid, hubCommands)
      );
    })
    .map(([pid, ports]): Server => {
      const { command } = byPid.get(pid)!;
      return {
        command,
        isRegistered: false,
        package: null,
        pid,
        ports: [...ports].sort((a, b) => a - b),
        script: null,
        startedAt: null,
        worktree: attributeWorktree(command, worktrees),
      };
    })
    .sort((a, b) => a.ports[0]! - b.ports[0]!);
  return [...registered, ...found];
}

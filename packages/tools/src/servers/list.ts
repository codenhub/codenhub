import type { ProcessInfo, SystemSnapshot } from "./processes.ts";
import type { ServerEntry } from "./registry.ts";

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

function descendantsOf(pid: number, processes: readonly ProcessInfo[]): Set<number> {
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
      if (!tree.has(child)) {
        tree.add(child);
        pending.push(child);
      }
    }
  }
  return tree;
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
 * right even when its configured port was taken and the server moved to another.
 * A listening process inside a recorded tree belongs to that entry, not to the list
 * of servers found.
 * @param entries Recorded servers still running.
 * @param system Processes and listening sockets.
 * @param worktrees Worktree roots, with forward slashes, to attribute found servers.
 * @returns Recorded servers first, oldest first, then found ones by port.
 */
export function listServers(
  entries: readonly ServerEntry[],
  system: SystemSnapshot,
  worktrees: readonly string[],
): Server[] {
  const portsByPid = new Map<number, Set<number>>();
  for (const { pid, port } of system.listening) {
    portsByPid.set(pid, (portsByPid.get(pid) ?? new Set()).add(port));
  }
  const claimed = new Set<number>();
  const registered = [...entries]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((entry): Server => {
      const ports = new Set<number>();
      for (const pid of descendantsOf(entry.pid, system.processes)) {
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
  const commands = new Map(system.processes.map(({ command, pid }) => [pid, command]));
  const found = [...portsByPid]
    .filter(([pid]) => !claimed.has(pid) && isNodeCommand(commands.get(pid) ?? ""))
    .map(([pid, ports]): Server => {
      const command = commands.get(pid)!;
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

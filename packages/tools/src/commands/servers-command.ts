import { execFile } from "node:child_process";

import { stopProcessesAndWait } from "../process/execute.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import { descendantsOf, listServers, type Server } from "../servers/list.ts";
import { readSystem, type SystemSnapshot } from "../servers/processes.ts";
import {
  findServersDirectory,
  isRecordedProcess,
  readServerEntries,
  removeServerEntry,
  type ServerEntry,
  setServerStopping,
} from "../servers/registry.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";
import { listCommands } from "./registry.ts";

/** Where the server list comes from, replaced in tests. */
export interface ServerSources {
  readSystem: () => Promise<SystemSnapshot>;
  /** Worktree roots of the repository, with forward slashes. */
  readWorktrees: (root: string) => Promise<string[]>;
  /** Folder of recorded servers, or `undefined` outside a Git repository. */
  findServersDirectory: (root: string) => string | undefined;
  /** Stops these processes, in this order; resolves to whether they are all gone. */
  stopProcesses: (pids: readonly number[]) => Promise<boolean>;
}

async function readWorktrees(root: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile("git", ["worktree", "list", "--porcelain"], { cwd: root, windowsHide: true }, (error, stdout) => {
      // Without the list, found servers are shown without a worktree rather than not at all.
      resolve(
        error === null
          ? stdout
              .split(/\r?\n/)
              .filter((line) => line.startsWith("worktree "))
              .map((line) => line.slice("worktree ".length))
          : [],
      );
    });
  });
}

const DEFAULT_SOURCES: ServerSources = {
  findServersDirectory,
  readSystem,
  readWorktrees,
  stopProcesses: stopProcessesAndWait,
};

async function gatherServers(
  root: string,
  sources: ServerSources,
): Promise<{ servers: Server[]; system: SystemSnapshot }> {
  const directory = sources.findServersDirectory(root);
  // Read before the snapshot: an entry written while it is taken can name a process it
  // does not show, and would be removed while its server runs.
  const recorded = directory === undefined ? [] : readServerEntries(directory);
  const [system, worktrees] = await Promise.all([sources.readSystem(), sources.readWorktrees(root)]);
  const byPid = new Map(system.processes.map((info) => [info.pid, info]));
  const entries: ServerEntry[] = [];
  for (const { entry, file } of recorded) {
    if (isRecordedProcess(entry, byPid.get(entry.pid))) {
      entries.push(entry);
    } else {
      removeServerEntry(file);
    }
  }
  const servers = listServers(entries, system, worktrees, new Set(listCommands().map(({ name }) => name)));
  return { servers, system };
}

function describe(server: Server): string {
  const ports = server.ports.length === 0 ? "starting" : server.ports.map((port) => `:${port}`).join(" ");
  const what = server.isRegistered ? `${server.package} › ${server.script}` : server.command;
  return `${ports}  ${what}  (pid ${server.pid})`;
}

function report(context: CommandContext, servers: readonly Server[]): void {
  if (servers.length === 0) {
    context.reporter.info("No development servers are running.");
    return;
  }
  const byWorktree = Map.groupBy(servers, ({ worktree }) => worktree ?? "worktree unknown");
  for (const [worktree, group] of byWorktree) {
    context.reporter.blank();
    context.reporter.step(worktree);
    for (const server of group) {
      context.reporter.info(`  ${describe(server)}`);
    }
  }
}

// A record that cannot be marked, such as one its run removed meanwhile, leaves the server to be
// stopped all the same, reported by its run as it would be without the mark.
function markStopping(record: string, isStopping: boolean): boolean {
  try {
    setServerStopping(record, isStopping);
    return true;
  } catch {
    return false;
  }
}

async function fail(context: CommandContext, command: string, error: string): Promise<number> {
  if (context.options.wantsJson) {
    writeMachineResult(context.reporter, { command, error, outcome: "failed", results: [], selection: [] });
  } else {
    context.reporter.error(error);
  }
  return EXIT_FAILURE;
}

/**
 * Creates the command that lists development servers on this machine: those started
 * through `hub` in any worktree, and Node processes listening on a port, which
 * catches servers started any other way.
 * @param sources Readers, replaced in tests.
 * @returns Command definition ready for registration.
 */
export function createServersCommand(sources: Partial<ServerSources> = {}): CommandDefinition {
  const resolved = { ...DEFAULT_SOURCES, ...sources };
  return {
    name: "servers",
    run: async (context) => {
      let servers: Server[];
      try {
        ({ servers } = await gatherServers(context.workspace.root, resolved));
      } catch (error) {
        return fail(context, "servers", `Could not list servers: ${(error as Error).message}`);
      }
      if (context.options.wantsJson) {
        writeMachineResult(context.reporter, {
          command: "servers",
          outcome: "passed",
          results: servers,
          selection: [],
        });
      } else {
        report(context, servers);
      }
      return EXIT_SUCCESS;
    },
    selectsPackages: false,
    summary: "List the development servers running on this machine, in every worktree.",
    supportsJson: true,
    usage: "hub servers [--json]",
  };
}

/**
 * Creates the command that stops a server `hub servers` lists, with every process it
 * started. It refuses any other process ID, so it never stops what it did not list, and a
 * server found listening outside every worktree, which may belong to another project.
 * @param sources Readers and the stopper, replaced in tests.
 * @returns Command definition ready for registration.
 */
export function createStopCommand(sources: Partial<ServerSources> = {}): CommandDefinition {
  const resolved = { ...DEFAULT_SOURCES, ...sources };
  return {
    name: "stop",
    run: async (context) => {
      const [token, ...rest] = context.tokens;
      const pid = Number(token);
      if (token === undefined || rest.length > 0 || !Number.isInteger(pid) || pid <= 0) {
        return fail(context, "stop", "Name one process ID, as `hub servers` lists it: hub stop <pid>");
      }
      let listing: Awaited<ReturnType<typeof gatherServers>>;
      try {
        listing = await gatherServers(context.workspace.root, resolved);
      } catch (error) {
        return fail(context, "stop", `Could not list servers: ${(error as Error).message}`);
      }
      const server = listing.servers.find((candidate) => candidate.pid === pid);
      if (server === undefined) {
        return fail(
          context,
          "stop",
          `No server has process ID ${pid}; \`hub servers\` lists the ones that can be stopped.`,
        );
      }
      // A Node process found listening outside every worktree may be another project's server or a
      // program the maintainer runs for something else; it is listed, so it can be seen, but not stopped.
      if (!server.isRegistered && server.worktree === null) {
        return fail(
          context,
          "stop",
          `Process ${pid} belongs to no worktree of this repository, so \`hub stop\` leaves it running; stop it from the terminal that started it, or with the system's task manager.`,
        );
      }
      // The tree as this listing read it, children first, so a process that took the ID of a
      // parent that exited is never reached by walking the tree again.
      const tree = [...descendantsOf(pid, listing.system.processes)].reverse();
      const directory = server.isRegistered ? resolved.findServersDirectory(context.workspace.root) : undefined;
      const record = directory === undefined ? undefined : `${directory}/${pid}.json`;
      // Marked first, so the run that started it, which sees its server exit, reports it as
      // stopped rather than failed, and removes the record itself.
      const isMarked = record !== undefined && markStopping(record, true);
      if (!(await resolved.stopProcesses(tree))) {
        if (isMarked) {
          markStopping(record, false);
        }
        return fail(
          context,
          "stop",
          `Process ${pid} is still running after \`hub stop\` tried to stop it; stop it from the terminal that started it, or with the system's task manager.`,
        );
      }
      if (record !== undefined && !isMarked) {
        // Without the mark, the run that recorded it may never remove it, or be gone already.
        removeServerEntry(record);
      }
      if (context.options.wantsJson) {
        writeMachineResult(context.reporter, { command: "stop", outcome: "passed", results: [server], selection: [] });
      } else {
        context.reporter.info(`Stopped ${describe(server)}`);
      }
      return EXIT_SUCCESS;
    },
    selectsPackages: false,
    summary: "Stop a server `hub servers` lists, with every process it started.",
    supportsJson: true,
    usage: "hub stop <pid> [--json]",
  };
}

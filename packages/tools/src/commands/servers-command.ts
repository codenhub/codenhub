import { execFile } from "node:child_process";

import { stopProcessTree } from "../process/execute.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import { listServers, type Server } from "../servers/list.ts";
import { readSystem, type SystemSnapshot } from "../servers/processes.ts";
import { findServersDirectory, readServerEntries, removeServerEntry } from "../servers/registry.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";

/** Where the server list comes from, replaced in tests. */
export interface ServerSources {
  readSystem: () => Promise<SystemSnapshot>;
  /** Worktree roots of the repository, with forward slashes. */
  readWorktrees: (root: string) => Promise<string[]>;
  /** Folder of recorded servers, or `undefined` outside a Git repository. */
  findServersDirectory: (root: string) => string | undefined;
  stopProcessTree: (pid: number) => Promise<void>;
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

const DEFAULT_SOURCES: ServerSources = { findServersDirectory, readSystem, readWorktrees, stopProcessTree };

async function gatherServers(root: string, sources: ServerSources): Promise<Server[]> {
  const [system, worktrees] = await Promise.all([sources.readSystem(), sources.readWorktrees(root)]);
  const running = new Set(system.processes.map(({ pid }) => pid));
  const directory = sources.findServersDirectory(root);
  const entries = directory === undefined ? [] : readServerEntries(directory, (pid) => running.has(pid));
  return listServers(entries, system, worktrees);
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
        servers = await gatherServers(context.workspace.root, resolved);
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
    usage: "hub servers [--json]",
  };
}

/**
 * Creates the command that stops a server `hub servers` lists, with every process it
 * started. It refuses any other process ID, so it never stops what it did not list.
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
      let servers: Server[];
      try {
        servers = await gatherServers(context.workspace.root, resolved);
      } catch (error) {
        return fail(context, "stop", `Could not list servers: ${(error as Error).message}`);
      }
      const server = servers.find((candidate) => candidate.pid === pid);
      if (server === undefined) {
        return fail(
          context,
          "stop",
          `No server has process ID ${pid}; \`hub servers\` lists the ones that can be stopped.`,
        );
      }
      await resolved.stopProcessTree(pid);
      const directory = resolved.findServersDirectory(context.workspace.root);
      if (server.isRegistered && directory !== undefined) {
        // The run that recorded it removes it too when it notices, but it may be gone already.
        removeServerEntry(`${directory}/${pid}.json`);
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
    usage: "hub stop <pid> [--json]",
  };
}

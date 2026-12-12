import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { SystemSnapshot } from "../servers/processes.ts";
import { isServerStopping, SERVER_ENTRY_VERSION, writeServerEntry, type ServerEntry } from "../servers/registry.ts";
import type { CommandDefinition } from "./definition.ts";
import { EXIT_FAILURE, EXIT_SUCCESS } from "./definition.ts";
import { createServersCommand, createStopCommand, type ServerSources } from "./servers-command.ts";

const system: SystemSnapshot = {
  listening: [
    { pid: 200, port: 4321 },
    { pid: 300, port: 5432 },
  ],
  processes: [
    { command: "node /repo/node_modules/astro/astro.js dev", pid: 200, ppid: 1 },
    { command: "postgres", pid: 300, ppid: 1 },
  ],
};

function sources(stopped: number[] = []): Partial<ServerSources> {
  return {
    // No registry, so these tests touch no files.
    findServersDirectory: () => undefined,
    readSystem: async () => system,
    readWorktrees: async () => ["/repo"],
    stopProcesses: async (pids) => {
      stopped.push(...pids);
      return true;
    },
  };
}

async function run(command: CommandDefinition, argv: readonly string[]) {
  const output: string[] = [];
  const parsed = parseArguments([command.name, ...argv]);
  const exitCode = await command.run({
    options: parsed.options,
    passthrough: parsed.passthrough,
    reporter: createReporter({
      useColor: false,
      write: (line) => output.push(line),
      writeError: (line) => output.push(line),
    }),
    selection: { isImplicit: true, targets: [], unownedPaths: [] },
    tokens: parsed.tokens,
    workspace: { packages: [], root: "/repo" },
  });
  return { exitCode, output: output.join("\n") };
}

describe("hub servers", () => {
  it("lists Node servers by worktree and leaves out other listeners", async () => {
    const result = await run(createServersCommand(sources()), []);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).toContain("/repo");
    expect(result.output).toContain(":4321");
    expect(result.output).not.toContain("5432");
  });

  it("prints the shared envelope with --json", async () => {
    const result = await run(createServersCommand(sources()), ["--json"]);
    expect(JSON.parse(result.output)).toMatchObject({
      command: "servers",
      outcome: "passed",
      results: [{ isRegistered: false, pid: 200, ports: [4321], worktree: "/repo" }],
      selection: [],
    });
  });

  it("leaves out a server a `hub` test run started, reading the package-first form by the command names", async () => {
    const underTests: SystemSnapshot = {
      listening: [{ pid: 202, port: 5185 }],
      processes: [
        // `dev` is the selector of a package here, not the script.
        { command: "node /repo/node_modules/@codenhub/tools/src/cli.ts test:browser dev", pid: 201, ppid: 1 },
        { command: "node /repo/node_modules/vite/bin/vite.js", pid: 202, ppid: 201 },
      ],
    };
    const result = await run(createServersCommand({ ...sources(), readSystem: async () => underTests }), ["--json"]);
    expect(JSON.parse(result.output)).toMatchObject({ outcome: "passed", results: [] });
  });

  it("fails with the reason when the system cannot be listed", async () => {
    const result = await run(
      createServersCommand({
        ...sources(),
        readSystem: async () => {
          throw new Error("`netstat` failed");
        },
      }),
      ["--json"],
    );
    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(JSON.parse(result.output)).toMatchObject({ error: "Could not list servers: `netstat` failed" });
  });
});

describe("hub stop", () => {
  it("stops a listed server", async () => {
    const stopped: number[] = [];
    const result = await run(createStopCommand(sources(stopped)), ["200"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(stopped).toEqual([200]);
  });

  it("stops exactly the processes the listing put in the server's tree, children first", async () => {
    const tree: SystemSnapshot = {
      listening: [{ pid: 202, port: 4321 }],
      processes: [
        { command: "cmd.exe /d /s /c pnpm run dev", pid: 200, ppid: 1, startedAt: 1000 },
        { command: "pnpm run dev", pid: 201, ppid: 200, startedAt: 1100 },
        { command: "node /repo/node_modules/vite/bin/vite.js", pid: 202, ppid: 201, startedAt: 1200 },
        // Started before 200, by an earlier process that held its ID: not part of the tree.
        { command: "node /repo/agent.js", pid: 203, ppid: 200, startedAt: 500 },
        { command: "node /repo/agent-helper.js", pid: 204, ppid: 203, startedAt: 600 },
      ],
    };
    const stopped: number[] = [];
    const result = await run(createStopCommand({ ...sources(stopped), readSystem: async () => tree }), ["202"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(stopped).toEqual([202]);

    const recorded: number[] = [];
    const root: SystemSnapshot = {
      listening: [{ pid: 200, port: 4321 }],
      processes: tree.processes.map((info) => (info.pid === 200 ? { ...info, command: "node /repo/serve.js" } : info)),
    };
    await run(createStopCommand({ ...sources(recorded), readSystem: async () => root }), ["200"]);
    expect(recorded).toEqual([202, 201, 200]);
  });

  it("refuses a process the list does not show, such as a database", async () => {
    const stopped: number[] = [];
    const result = await run(createStopCommand(sources(stopped)), ["300"]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(result.output).toContain("No server has process ID 300");
    expect(stopped).toEqual([]);
  });

  it("lists a found Node server outside every worktree, but refuses to stop it", async () => {
    const elsewhere: SystemSnapshot = {
      listening: [{ pid: 400, port: 3000 }],
      processes: [{ command: "node C:/Users/someone/other-project/server.js", pid: 400, ppid: 1 }],
    };
    const stopped: number[] = [];
    const listed = await run(createServersCommand({ ...sources(), readSystem: async () => elsewhere }), ["--json"]);
    expect(JSON.parse(listed.output).results).toMatchObject([{ isRegistered: false, pid: 400, worktree: null }]);

    const stop = createStopCommand({ ...sources(stopped), readSystem: async () => elsewhere });
    const text = await run(stop, ["400"]);
    expect(text.exitCode).toBe(EXIT_FAILURE);
    expect(text.output).toContain("belongs to no worktree");
    const json = await run(stop, ["400", "--json"]);
    expect(json.exitCode).toBe(EXIT_FAILURE);
    expect(JSON.parse(json.output)).toMatchObject({
      error: expect.stringContaining("belongs to no worktree"),
      outcome: "failed",
      results: [],
    });
    expect(stopped).toEqual([]);
  });

  it("asks for one process ID", async () => {
    expect((await run(createStopCommand(sources()), [])).exitCode).toBe(EXIT_FAILURE);
    expect((await run(createStopCommand(sources()), ["abc"])).exitCode).toBe(EXIT_FAILURE);
  });
});

const RECORDED_AT = "2026-12-09T10:00:00.000Z";

function recordedEntry(pid: number): ServerEntry {
  return {
    command: "pnpm run dev",
    package: "@codenhub/theme",
    pid,
    script: "dev",
    startedAt: RECORDED_AT,
    version: SERVER_ENTRY_VERSION,
    worktree: "/repo",
  };
}

/** A snapshot showing one process, started `offsetMs` after the entry for it was recorded. */
function snapshotOf(pid: number, offsetMs: number | undefined): SystemSnapshot {
  return {
    listening: [],
    processes: [
      {
        command: 'cmd.exe /d /s /c "vite"',
        pid,
        ppid: 1,
        ...(offsetMs === undefined ? {} : { startedAt: Date.parse(RECORDED_AT) + offsetMs }),
      },
    ],
  };
}

describe("recorded servers", () => {
  let directory: string;

  beforeEach(() => {
    directory = join(mkdtempSync(join(tmpdir(), "hub-servers-command-")), "servers");
  });

  afterEach(() => {
    rmSync(join(directory, ".."), { force: true, recursive: true });
  });

  function recordedSources(readSystem: () => Promise<SystemSnapshot>, stopped: boolean[] = [true]) {
    return {
      ...sources(),
      findServersDirectory: () => directory,
      readSystem,
      stopProcesses: async () => stopped.shift() ?? true,
    };
  }

  it("lists an entry whose process started when it was recorded", async () => {
    writeServerEntry(directory, recordedEntry(700));
    const result = await run(createServersCommand(recordedSources(async () => snapshotOf(700, -20))), ["--json"]);
    expect(JSON.parse(result.output).results).toMatchObject([{ isRegistered: true, pid: 700 }]);
  });

  it("removes the entry of a process that exited", async () => {
    const file = writeServerEntry(directory, recordedEntry(700));
    const result = await run(createServersCommand(recordedSources(async () => snapshotOf(701, -20))), ["--json"]);
    expect(JSON.parse(result.output).results).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("removes an entry whose process ID now belongs to a process started after it", async () => {
    const file = writeServerEntry(directory, recordedEntry(700));
    const stopped: number[] = [];
    const command = createStopCommand({
      ...recordedSources(async () => snapshotOf(700, 60_000)),
      stopProcesses: async (pids) => {
        stopped.push(...pids);
        return true;
      },
    });
    const result = await run(command, ["700"]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(stopped).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("removes an entry whose process start the system does not show", async () => {
    const file = writeServerEntry(directory, recordedEntry(700));
    const result = await run(createServersCommand(recordedSources(async () => snapshotOf(700, undefined))), ["--json"]);
    expect(JSON.parse(result.output).results).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("keeps an entry recorded while the process list was being read", async () => {
    let file = "";
    // The server starts, and records itself, after the snapshot was taken.
    const readSystem = async () => {
      const snapshot = snapshotOf(1, -20);
      file = writeServerEntry(directory, recordedEntry(800));
      return snapshot;
    };
    await run(createServersCommand(recordedSources(readSystem)), ["--json"]);
    expect(existsSync(file)).toBe(true);
  });

  it("marks a recorded server as stopping before it stops it, and leaves the record to the run that started it", async () => {
    const file = writeServerEntry(directory, recordedEntry(700));
    const markedWhenStopped: boolean[] = [];
    const command = createStopCommand({
      ...recordedSources(async () => snapshotOf(700, -20)),
      stopProcesses: async () => {
        markedWhenStopped.push(isServerStopping(file));
        return true;
      },
    });
    const result = await run(command, ["700", "--json"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(result.output)).toMatchObject({ outcome: "passed", results: [{ pid: 700 }] });
    expect(markedWhenStopped).toEqual([true]);
    expect(isServerStopping(file)).toBe(true);
  });

  it("fails, and keeps the entry without its stopping mark, when the server survives being stopped", async () => {
    const file = writeServerEntry(directory, recordedEntry(700));
    const result = await run(createStopCommand(recordedSources(async () => snapshotOf(700, -20), [false])), [
      "700",
      "--json",
    ]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(JSON.parse(result.output)).toMatchObject({
      error: expect.stringContaining("still running"),
      outcome: "failed",
    });
    expect(existsSync(file)).toBe(true);
    expect(isServerStopping(file)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { SystemSnapshot } from "../servers/processes.ts";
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
    stopProcessTree: async (pid) => {
      stopped.push(pid);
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

  it("refuses a process the list does not show, such as a database", async () => {
    const stopped: number[] = [];
    const result = await run(createStopCommand(sources(stopped)), ["300"]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(result.output).toContain("No server has process ID 300");
    expect(stopped).toEqual([]);
  });

  it("asks for one process ID", async () => {
    expect((await run(createStopCommand(sources()), [])).exitCode).toBe(EXIT_FAILURE);
    expect((await run(createStopCommand(sources()), ["abc"])).exitCode).toBe(EXIT_FAILURE);
  });
});

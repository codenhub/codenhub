import { describe, expect, it } from "vitest";

import { attributeWorktree, isNodeCommand, listServers } from "./list.ts";
import type { SystemSnapshot } from "./processes.ts";
import { SERVER_ENTRY_VERSION, type ServerEntry } from "./registry.ts";

const entry: ServerEntry = {
  command: "pnpm run dev",
  package: "@codenhub/theme",
  pid: 100,
  script: "dev",
  startedAt: "2026-12-09T10:00:00.000Z",
  version: SERVER_ENTRY_VERSION,
  worktree: "C:/repo",
};

describe("isNodeCommand", () => {
  it("accepts node by name or path, quoted or not", () => {
    expect(isNodeCommand('"C:\\Program Files\\nodejs\\node.exe" vite.js')).toBe(true);
    expect(isNodeCommand("/usr/bin/node /repo/vite.js")).toBe(true);
    expect(isNodeCommand("node.exe")).toBe(true);
  });

  it("refuses anything else, including a path that merely mentions node", () => {
    expect(isNodeCommand("postgres -D /data")).toBe(false);
    expect(isNodeCommand("/opt/node_modules/bin/esbuild")).toBe(false);
    expect(isNodeCommand("")).toBe(false);
  });
});

describe("attributeWorktree", () => {
  const worktrees = ["C:/repo", "C:/repo/.worktrees/feature"];

  it("picks the longest worktree the command names, whatever its slashes and case", () => {
    expect(attributeWorktree("node C:\\Repo\\.worktrees\\feature\\node_modules\\vite.js", worktrees)).toBe(
      "C:/repo/.worktrees/feature",
    );
    expect(attributeWorktree('node "C:/repo/node_modules/vite.js"', worktrees)).toBe("C:/repo");
  });

  it("does not match a path that only starts like a worktree", () => {
    expect(attributeWorktree("node C:/repo-old/vite.js", worktrees)).toBeNull();
  });
});

describe("listServers", () => {
  it("gives a recorded server the ports its tree listens on, and lists the other Node listeners as found", () => {
    const system: SystemSnapshot = {
      listening: [
        { pid: 102, port: 5186 },
        { pid: 200, port: 4321 },
        { pid: 300, port: 5432 },
      ],
      processes: [
        { command: "cmd /c pnpm run dev", pid: 100, ppid: 1 },
        { command: "pnpm run dev", pid: 101, ppid: 100 },
        { command: "node C:/repo/node_modules/vite/bin/vite.js", pid: 102, ppid: 101 },
        { command: "node C:/elsewhere/astro.js dev", pid: 200, ppid: 1 },
        { command: "postgres", pid: 300, ppid: 1 },
      ],
    };
    expect(listServers([entry], system, ["C:/repo"], new Set())).toEqual([
      {
        command: "pnpm run dev",
        isRegistered: true,
        package: "@codenhub/theme",
        pid: 100,
        ports: [5186],
        script: "dev",
        startedAt: entry.startedAt,
        worktree: "C:/repo",
      },
      {
        command: "node C:/elsewhere/astro.js dev",
        isRegistered: false,
        package: null,
        pid: 200,
        ports: [4321],
        script: null,
        startedAt: null,
        worktree: null,
      },
    ]);
  });

  it("does not count a process older than the one now holding its parent's ID, as Windows never re-parents", () => {
    const started = Date.parse(entry.startedAt);
    const system: SystemSnapshot = {
      listening: [
        { pid: 102, port: 5186 },
        { pid: 400, port: 9000 },
      ],
      processes: [
        { command: "cmd /c pnpm run dev", pid: 100, ppid: 1, startedAt: started - 50 },
        { command: "node C:/repo/node_modules/vite/bin/vite.js", pid: 102, ppid: 100, startedAt: started + 500 },
        // Started hours before 100, by an earlier process that held ID 100 and has exited.
        { command: "node C:/tools/agent.js", pid: 400, ppid: 100, startedAt: started - 3_600_000 },
      ],
    };
    const [registered, ...found] = listServers([entry], system, ["C:/repo"], new Set());
    expect(registered?.ports).toEqual([5186]);
    expect(found).toMatchObject([{ isRegistered: false, pid: 400, ports: [9000] }]);
  });

  describe("servers a `hub` run starts for something other than serving", () => {
    const HUB_COMMANDS = new Set(["dev", "preview", "test", "test:browser", "build"]);
    const vite = "node C:/repo/node_modules/vite/bin/vite.js";
    // The process table of a run started with `hubCommand`, whose test runner started a Vite server.
    const systemUnder = (hubCommand: string): SystemSnapshot => ({
      listening: [{ pid: 13, port: 5185 }],
      processes: [
        { command: "cmd.exe /d /s /c pnpm hub test:browser", pid: 10, ppid: 1, startedAt: 1000 },
        { command: hubCommand, pid: 11, ppid: 10, startedAt: 1100 },
        { command: "node C:/repo/node_modules/@playwright/test/cli.js test", pid: 12, ppid: 11, startedAt: 1200 },
        { command: vite, pid: 13, ppid: 12, startedAt: 1300 },
      ],
    });
    const found = (hubCommand: string): number[] =>
      listServers([], systemUnder(hubCommand), ["C:/repo"], HUB_COMMANDS).map(({ pid }) => pid);

    it.each([
      // The pnpm shim on Windows, through `node_modules/.bin`.
      'node  "C:\\repo\\node_modules\\.bin\\..\\@codenhub\\tools\\src\\cli.ts" test:browser @codenhub/theme',
      // The POSIX shim, from Git Bash or elsewhere.
      "node /repo/node_modules/@codenhub/tools/src/cli.ts test @codenhub/theme",
      // The development app, which runs the entry by its path in the worktree.
      "C:\\nodejs\\node.exe C:\\repo\\packages\\tools\\src\\cli.ts build @codenhub/theme --events",
      // Flags before the command, and the package before its script.
      "node C:/repo/packages/tools/src/cli.ts --verbose theme test",
    ])("leaves out a server under `%s`", (hubCommand) => {
      expect(found(hubCommand)).toEqual([]);
    });

    it.each([
      "node C:/repo/node_modules/@codenhub/tools/src/cli.ts dev @codenhub/theme",
      "node C:/repo/node_modules/@codenhub/tools/src/cli.ts dev:ui apps/dev",
      // The package before its script.
      "node C:/repo/node_modules/@codenhub/tools/src/cli.ts theme preview",
      // A process that only mentions a file of the same name.
      "node C:/repo/other/src/cli.ts test",
    ])("keeps a server under `%s`", (hubCommand) => {
      expect(found(hubCommand)).toEqual([13]);
    });

    it("does not credit a recorded server with the ports of a `hub` test run it started", () => {
      // The development app, recorded as a server, runs a browser check as its child.
      const devApp: ServerEntry = { ...entry, command: "hub dev apps/dev", package: "dev", pid: 20 };
      const system: SystemSnapshot = {
        listening: [
          { pid: 21, port: 5173 },
          { pid: 24, port: 5185 },
        ],
        processes: [
          { command: "node C:/repo/node_modules/@codenhub/tools/src/cli.ts dev apps/dev", pid: 20, ppid: 1 },
          { command: vite, pid: 21, ppid: 20 },
          { command: "node C:\\repo\\packages\\tools\\src\\cli.ts test:browser @codenhub/theme", pid: 22, ppid: 20 },
          { command: "node C:/repo/node_modules/@playwright/test/cli.js test", pid: 23, ppid: 22 },
          { command: vite, pid: 24, ppid: 23 },
        ],
      };
      expect(listServers([devApp], system, ["C:/repo"], HUB_COMMANDS)).toMatchObject([
        { isRegistered: true, pid: 20, ports: [5173] },
      ]);
    });

    it("keeps a server whose recorded parent ID a `hub` run took only after it started", () => {
      const system = systemUnder("node C:/repo/node_modules/@codenhub/tools/src/cli.ts test");
      const reused = system.processes.map((info) => (info.pid === 11 ? { ...info, startedAt: 1250 } : info));
      expect(listServers([], { ...system, processes: reused }, ["C:/repo"], HUB_COMMANDS)).toHaveLength(1);
    });
  });

  it("shows a recorded server with no ports while it is starting", () => {
    const system: SystemSnapshot = { listening: [], processes: [{ command: "pnpm run dev", pid: 100, ppid: 1 }] };
    expect(listServers([entry], system, [], new Set())[0]?.ports).toEqual([]);
  });
});

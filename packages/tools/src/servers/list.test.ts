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
    expect(listServers([entry], system, ["C:/repo"])).toEqual([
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
    const [registered, ...found] = listServers([entry], system, ["C:/repo"]);
    expect(registered?.ports).toEqual([5186]);
    expect(found).toMatchObject([{ isRegistered: false, pid: 400, ports: [9000] }]);
  });

  it("shows a recorded server with no ports while it is starting", () => {
    const system: SystemSnapshot = { listening: [], processes: [{ command: "pnpm run dev", pid: 100, ppid: 1 }] };
    expect(listServers([entry], system, [])[0]?.ports).toEqual([]);
  });
});

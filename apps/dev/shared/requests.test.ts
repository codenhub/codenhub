import { describe, expect, it } from "vitest";

import { readActionRequest } from "./requests.ts";

describe("readActionRequest", () => {
  it("reads each action's body as the type it names", () => {
    expect(readActionRequest("/api/servers", { package: "a", script: "dev", worktree: "/repo" })).toEqual({
      package: "a",
      script: "dev",
      worktree: "/repo",
    });
    expect(readActionRequest("/api/servers/stop", { pid: 42 })).toEqual({ pid: 42 });
    expect(readActionRequest("/api/runs", { command: "test", worktree: "/repo" })).toEqual({
      command: "test",
      packages: [],
      worktree: "/repo",
    });
    expect(readActionRequest("/api/runs", { command: "test", packages: ["a", "b"], worktree: "/repo" })).toEqual({
      command: "test",
      packages: ["a", "b"],
      worktree: "/repo",
    });
    expect(readActionRequest("/api/runs/stop", { id: "1" })).toEqual({ id: "1" });
    expect(readActionRequest("/api/open", { worktree: "/repo" })).toEqual({ worktree: "/repo" });
  });

  it("keeps only the fields the action names", () => {
    expect(readActionRequest("/api/open", { padding: "x", worktree: "/repo" })).toEqual({ worktree: "/repo" });
  });

  it.each([
    ["/api/servers", { package: "a", worktree: "/repo" }],
    ["/api/servers/stop", { id: "42" }],
    ["/api/servers/stop", { pid: "42" }],
    ["/api/servers/stop", { pid: 0 }],
    ["/api/servers/stop", { pid: 1.5 }],
    ["/api/runs", { command: "test" }],
    ["/api/runs", { command: "test", packages: "a", worktree: "/repo" }],
    ["/api/runs", { command: "test", packages: ["a", 3], worktree: "/repo" }],
    ["/api/runs/stop", { id: 1 }],
    ["/api/open", null],
    ["/api/open", []],
    ["/api/open", "/repo"],
  ] as const)("refuses %s with %j", (path, body) => {
    expect(readActionRequest(path, body)).toBeNull();
  });
});

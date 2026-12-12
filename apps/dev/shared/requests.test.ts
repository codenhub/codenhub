import { describe, expect, it } from "vitest";

import { MAX_FOLLOWED_OUTPUTS, readActionRequest, readFollowRequest } from "./requests.ts";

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

describe("readFollowRequest", () => {
  it("reads the stream and the outputs it follows, with only the fields they name", () => {
    expect(
      readFollowRequest({
        outputs: [
          { id: "1", kind: "runs", x: 1 },
          { id: "s2", kind: "servers" },
        ],
        stream: "abc",
      }),
    ).toEqual({
      outputs: [
        { id: "1", kind: "runs" },
        { id: "s2", kind: "servers" },
      ],
      stream: "abc",
    });
    expect(readFollowRequest({ outputs: [], stream: "abc" })).toEqual({ outputs: [], stream: "abc" });
  });

  it("reads as many outputs as it allows", () => {
    const outputs = Array.from({ length: MAX_FOLLOWED_OUTPUTS }, (_, index) => ({ id: String(index), kind: "runs" }));
    expect(readFollowRequest({ outputs, stream: "abc" })?.outputs).toHaveLength(MAX_FOLLOWED_OUTPUTS);
  });

  it.each([
    null,
    [],
    { outputs: [] },
    { outputs: [], stream: 1 },
    { stream: "abc" },
    { outputs: {}, stream: "abc" },
    { outputs: [null], stream: "abc" },
    { outputs: [{ id: "1" }], stream: "abc" },
    { outputs: [{ id: "1", kind: "logs" }], stream: "abc" },
    { outputs: [{ id: 1, kind: "runs" }], stream: "abc" },
    {
      outputs: Array.from({ length: MAX_FOLLOWED_OUTPUTS + 1 }, (_, index) => ({ id: String(index), kind: "runs" })),
      stream: "abc",
    },
  ])("refuses %j", (body) => {
    expect(readFollowRequest(body)).toBeNull();
  });
});

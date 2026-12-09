import { describe, expect, it } from "vitest";

import { parseAheadBehind, parseWorktreeList } from "./git.ts";

describe("parseWorktreeList", () => {
  it("lists the main checkout first and strips refs/heads/", () => {
    const output = [
      "worktree C:/repo",
      "HEAD aaa",
      "branch refs/heads/main",
      "",
      "worktree C:/repo-wt/feature",
      "HEAD bbb",
      "branch refs/heads/feat/x",
      "",
    ].join("\n");

    expect(parseWorktreeList(output)).toEqual([
      { branch: "main", head: "aaa", isMain: true, path: "C:/repo" },
      { branch: "feat/x", head: "bbb", isMain: false, path: "C:/repo-wt/feature" },
    ]);
  });

  it("reads CRLF output and a detached worktree", () => {
    const output =
      "worktree /repo\r\nHEAD aaa\r\nbranch refs/heads/main\r\n\r\nworktree /wt\r\nHEAD ccc\r\ndetached\r\n";

    expect(parseWorktreeList(output)[1]).toEqual({ branch: null, head: "ccc", isMain: false, path: "/wt" });
  });

  it("leaves out bare and prunable entries", () => {
    const output = [
      "worktree /repo.git",
      "bare",
      "",
      "worktree /gone",
      "HEAD ddd",
      "branch refs/heads/old",
      "prunable gitdir file points to non-existent location",
      "",
      "worktree /kept",
      "HEAD eee",
      "branch refs/heads/kept",
    ].join("\n");

    expect(parseWorktreeList(output).map(({ path }) => path)).toEqual(["/kept"]);
  });
});

describe("parseAheadBehind", () => {
  it("reads the base count first and the HEAD count second", () => {
    expect(parseAheadBehind("4\t2\n")).toEqual({ ahead: 2, behind: 4 });
  });

  it("returns null for anything else", () => {
    expect(parseAheadBehind("")).toBeNull();
    expect(parseAheadBehind("fatal: bad revision")).toBeNull();
  });
});

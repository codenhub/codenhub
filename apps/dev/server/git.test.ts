import { describe, expect, it } from "vitest";

import {
  parseAheadBehind,
  parseStatusPaths,
  parseWorktreeList,
  readChangedFiles,
  readCommonDir,
  readWorktreeStatus,
  touchedPackages,
} from "./git.ts";
import type { Runner } from "./run.ts";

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

describe("parseStatusPaths", () => {
  it("reads plain, renamed, copied, untracked, and non-ASCII entries, the new path of a rename", () => {
    const status = [
      " M packages/a/x.ts",
      "R  packages/b/y.ts",
      "old.ts",
      "C  packages/b/z.ts",
      "packages/b/y.ts",
      "?? packages/c/with space.ts",
      "?? packages/d/é.txt",
      "?? packages/e/ -> f.ts",
      "",
    ].join("\0");

    expect(parseStatusPaths(status)).toEqual([
      "packages/a/x.ts",
      "packages/b/y.ts",
      "packages/b/z.ts",
      "packages/c/with space.ts",
      "packages/d/é.txt",
      "packages/e/ -> f.ts",
    ]);
  });

  it("reads nothing from a clean worktree", () => {
    expect(parseStatusPaths("")).toEqual([]);
  });
});

describe("readChangedFiles", () => {
  it("joins the branch's committed files with its uncommitted ones, once each", async () => {
    const run: Runner = async (_command, args) => ({
      isSuccess: true,
      stderr: "",
      stdout: args.includes("origin/main...HEAD") ? "packages/a/x.ts\npackages/b/y.ts\n" : "",
    });

    expect(await readChangedFiles("/wt", " M packages/a/x.ts\0?? notes.md\0", run)).toEqual([
      "packages/a/x.ts",
      "packages/b/y.ts",
      "notes.md",
    ]);
  });

  it("falls back to the local main, and gives up when neither compares", async () => {
    const calls: string[] = [];
    const run: Runner = async (_command, args) => {
      calls.push(args.at(-1)!);
      return { isSuccess: false, stderr: "unknown revision", stdout: "" };
    };

    expect(await readChangedFiles("/wt", "", run)).toBeNull();
    expect(calls).toEqual(["origin/main...HEAD", "main...HEAD"]);
  });
});

describe("readWorktreeStatus", () => {
  it("reads status without optional locks, so reading never rewrites the watched index", async () => {
    const calls: (readonly string[])[] = [];
    const run: Runner = async (_command, args) => {
      calls.push(args);
      return {
        isSuccess: true,
        stderr: "",
        stdout: args.includes("status") ? " M a.ts\0R  b.ts\0a b.ts\0?? new/c.ts\0?? new/d.ts\0" : "1\t2\n",
      };
    };
    expect(await readWorktreeStatus("/repo", run)).toMatchObject({ ahead: 2, behind: 1, changes: 4 });
    // Every untracked file, not only its folder, so an edit inside a new folder changes the status.
    expect(calls[0]).toEqual(["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  });
});

describe("readCommonDir", () => {
  it("reads the shared git folder's absolute path, or null when git cannot say", async () => {
    const answer =
      (isSuccess: boolean, stdout: string): Runner =>
      async () => ({ isSuccess, stderr: "", stdout });
    expect(await readCommonDir("/repo", answer(true, "C:/repo/.git\n"))).toBe("C:/repo/.git");
    expect(await readCommonDir("/repo", answer(false, ""))).toBeNull();
  });
});

describe("touchedPackages", () => {
  const packages = [
    { location: "packages/plugins", package: "plugins" },
    { location: "packages/plugins/vite/add-loader", package: "add-loader" },
    { location: "packages/styles", package: "styles" },
    { location: "packages/style", package: "style" },
  ];

  it("gives a file to the innermost package whose folder holds it", () => {
    expect(touchedPackages(["packages/plugins/vite/add-loader/src/a.ts"], packages)).toEqual(["add-loader"]);
  });

  it("does not take a folder for a prefix of another's name", () => {
    expect(touchedPackages(["packages/styles/a.css"], packages)).toEqual(["styles"]);
  });

  it("ignores files outside every package, and lists each package once in their order", () => {
    expect(
      touchedPackages(
        ["README.md", "packages/styles/b.css", "packages/plugins/x.ts", "packages/styles/a.css"],
        packages,
      ),
    ).toEqual(["plugins", "styles"]);
  });
});

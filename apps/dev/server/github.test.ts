import { describe, expect, it } from "vitest";

import { parseIssues, parsePullRequests, readGitHub } from "./github.ts";
import type { Runner } from "./run.ts";

const issue = {
  labels: [{ color: "fff", name: "pkg:styles" }, { name: "type:bug" }],
  number: 863,
  title: "styles: a button inside an input group ignores the group's size step",
  updatedAt: "2026-12-08T10:00:00Z",
  url: "https://github.com/o/r/issues/863",
};
const pull = {
  headRefName: "feat/dev-app",
  isDraft: false,
  labels: [],
  number: 891,
  reviewDecision: "",
  title: "feat(tools): add hub info",
  updatedAt: "2026-12-09T10:00:00Z",
  url: "https://github.com/o/r/pull/891",
};

describe("parseIssues", () => {
  it("keeps label names only", () => {
    expect(parseIssues(JSON.stringify([issue]))).toEqual([{ ...issue, labels: ["pkg:styles", "type:bug"] }]);
  });

  it("throws on output that is not a list", () => {
    expect(() => parseIssues("{}")).toThrow(TypeError);
  });
});

describe("parsePullRequests", () => {
  it("names the branch and reads an empty review decision as none required", () => {
    expect(parsePullRequests(JSON.stringify([pull]))).toEqual([
      {
        branch: "feat/dev-app",
        isDraft: false,
        labels: [],
        number: 891,
        reviewDecision: null,
        title: "feat(tools): add hub info",
        updatedAt: "2026-12-09T10:00:00Z",
        url: "https://github.com/o/r/pull/891",
      },
    ]);
  });
});

describe("readGitHub", () => {
  it("returns both lists", async () => {
    const run: Runner = async (_command, args) => ({
      isSuccess: true,
      stderr: "",
      stdout: JSON.stringify(args[0] === "issue" ? [issue] : [pull]),
    });

    const result = await readGitHub("/repo", run);

    expect("issues" in result && result.issues.map(({ number }) => number)).toEqual([863]);
    expect("pullRequests" in result && result.pullRequests.map(({ number }) => number)).toEqual([891]);
  });

  it("says to sign in when gh is signed out", async () => {
    const run: Runner = async () => ({
      isSuccess: false,
      stderr: "To get started with GitHub CLI, please run:  gh auth login\n",
      stdout: "",
    });

    expect(await readGitHub("/repo", run)).toEqual({ error: "The GitHub CLI is not signed in. Run gh auth login." });
  });

  it("says to install gh when it did not run at all", async () => {
    const run: Runner = async () => ({ isSuccess: false, stderr: "", stdout: "" });

    expect(await readGitHub("/repo", run)).toEqual({
      error: "The GitHub CLI did not run. Install gh and sign in with gh auth login.",
    });
  });
});

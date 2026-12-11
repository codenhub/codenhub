import { describe, expect, it } from "vitest";

import { packageInfo, worktree } from "../server/fixtures.ts";
import type { GitHubState, Issue, PullRequest } from "../shared/types.ts";
import {
  knownPackageNames,
  packagesChangedBy,
  packagesOfIssue,
  packagesOfPullRequest,
  pullRequestOf,
  shortName,
  workByPackage,
} from "./model.ts";

const names = ["@codenhub/styles", "@codenhub/icons", "frisket", "@codenhub/vite-plugin-add-loader"];

const issue = (fields: Partial<Issue>): Issue => ({
  labels: [],
  number: 1,
  title: "",
  updatedAt: "2026-12-09T00:00:00Z",
  url: "https://example.test/1",
  ...fields,
});
const pull = (fields: Partial<PullRequest>): PullRequest => ({
  branch: "feat/x",
  isDraft: false,
  labels: [],
  number: 2,
  reviewDecision: null,
  title: "",
  updatedAt: "2026-12-09T00:00:00Z",
  url: "https://example.test/2",
  ...fields,
});
const github = (fields: Partial<GitHubState>): GitHubState => ({
  error: null,
  isReading: false,
  issues: [],
  pullRequests: [],
  readAt: null,
  ...fields,
});

describe("shortName", () => {
  it("drops the scope, and leaves an unscoped name alone", () => {
    expect([shortName("@codenhub/styles"), shortName("frisket")]).toEqual(["styles", "frisket"]);
  });
});

describe("packagesOfIssue", () => {
  it("takes the packages its pkg: labels name", () => {
    expect(packagesOfIssue(issue({ labels: ["type:bug", "pkg:styles", "pkg:frisket"] }), names)).toEqual([
      "@codenhub/styles",
      "frisket",
    ]);
  });

  it("falls back to the package its title names before the colon", () => {
    expect(packagesOfIssue(issue({ title: "styles: .compact does not apply" }), names)).toEqual(["@codenhub/styles"]);
  });

  it("matches nothing for a label or title naming no known package", () => {
    expect(packagesOfIssue(issue({ labels: ["pkg:gone"], title: "docs: alerts render as quotes" }), names)).toEqual([]);
  });
});

describe("packagesOfPullRequest", () => {
  it("joins its labels with every package its title's scope names, once each, in package order", () => {
    const found = packagesOfPullRequest(
      pull({ labels: ["pkg:icons"], title: "chore(deps, frisket, icons): take frisket 0.5.0" }),
      names,
    );

    expect(found).toEqual(["@codenhub/icons", "frisket"]);
  });

  it("reads a breaking-change mark after the scope", () => {
    expect(packagesOfPullRequest(pull({ title: "feat(styles)!: drop .panel" }), names)).toEqual(["@codenhub/styles"]);
  });
});

describe("workByPackage", () => {
  it("counts a branch and its pull request for the packages the branch changes, but not the main checkout", () => {
    const branch = worktree({ branch: "feat/x", isMain: false, path: "/wt", touched: ["@codenhub/styles"] });
    const main = worktree({ touched: ["@codenhub/icons"] });
    const state = {
      github: github({
        issues: [issue({ labels: ["pkg:styles"] })],
        pullRequests: [pull({ branch: "feat/x", title: "fix: tidy" })],
      }),
      worktrees: [main, branch],
    };

    const work = workByPackage(state, names);

    expect(work.get("@codenhub/styles")).toEqual({
      branches: [branch],
      issues: [state.github.issues[0]],
      pullRequests: [state.github.pullRequests[0]],
    });
    expect(work.get("@codenhub/icons")).toEqual({ branches: [], issues: [], pullRequests: [] });
  });
});

describe("pullRequestOf", () => {
  it("finds the pull request opened from the worktree's branch, and none for a detached one", () => {
    const pulls = [pull({ branch: "feat/x", number: 7 })];

    expect(pullRequestOf({ branch: "feat/x" }, pulls)?.number).toBe(7);
    expect(pullRequestOf({ branch: null }, pulls)).toBeUndefined();
  });
});

describe("packagesChangedBy", () => {
  it("joins the packages a pull request names with those its branch changes in a worktree, in package order", () => {
    const branch = worktree({ branch: "feat/x", isMain: false, path: "/wt", touched: ["frisket", "@codenhub/styles"] });

    const found = packagesChangedBy(pull({ branch: "feat/x", title: "fix(icons): tidy" }), [branch], names);

    expect(found).toEqual(["@codenhub/styles", "@codenhub/icons", "frisket"]);
  });

  it("ignores what the main checkout changes, even on the pull request's branch", () => {
    const main = worktree({ branch: "feat/x", touched: ["@codenhub/styles"] });

    expect(packagesChangedBy(pull({ branch: "feat/x", title: "fix: tidy" }), [main], names)).toEqual([]);
  });

  it("leaves out a changed folder that is no known package", () => {
    const branch = worktree({ branch: "feat/x", isMain: false, path: "/wt", touched: ["@codenhub/gone"] });

    expect(packagesChangedBy(pull({ branch: "feat/x", title: "fix: tidy" }), [branch], names)).toEqual([]);
  });
});

describe("knownPackageNames", () => {
  const main = worktree({
    packages: [packageInfo({ package: "@codenhub/styles" }), packageInfo({ package: "frisket" })],
  });

  it("takes the worktree's own packages", () => {
    const branch = worktree({ isMain: false, packages: [packageInfo({ package: "@codenhub/icons" })], path: "/wt" });

    expect(knownPackageNames(branch, [main, branch])).toEqual(["@codenhub/icons"]);
  });

  it("falls back to the main checkout's names while the worktree cannot report its own", () => {
    const branch = worktree({
      isMain: false,
      packages: null,
      packagesUnavailable: "Its hub predates hub info.",
      path: "/wt",
    });

    expect(knownPackageNames(branch, [branch, main])).toEqual(["@codenhub/styles", "frisket"]);
  });

  it("keeps a worktree's empty list rather than borrowing the main checkout's", () => {
    const branch = worktree({ isMain: false, packages: [], path: "/wt" });

    expect(knownPackageNames(branch, [main, branch])).toEqual([]);
  });

  it("has no names when neither the worktree nor the main checkout reports packages", () => {
    const branch = worktree({ isMain: false, packages: null, path: "/wt" });

    expect(knownPackageNames(branch, [branch, worktree({ packages: null })])).toEqual([]);
    expect(knownPackageNames(branch, [branch])).toEqual([]);
  });
});

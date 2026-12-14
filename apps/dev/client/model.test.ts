import { describe, expect, it } from "vitest";

import { appState, packageInfo, run, server, worktree } from "../server/fixtures.ts";
import type { GitHubState, Issue, PullRequest, ReleaseReadiness, StartedServer } from "../shared/types.ts";
import type { AttentionItem } from "../shared/types.ts";
import { describeWorktree } from "./describe.ts";
import {
  canStop,
  canStopRow,
  canStopRun,
  environmentRow,
  flaggedWorktrees,
  isUnreleasedItem,
  hasNoServers,
  checkResults,
  groupCommits,
  packageTabs,
  isRunFor,
  isRunning,
  isWebAddress,
  knownPackageNames,
  otherReports,
  packagesChangedBy,
  packagesOfIssue,
  packagesOfPullRequest,
  pullRequestOf,
  readCommit,
  releaseOf,
  runningReleaseOf,
  runsFor,
  selectPackages,
  selectWorktree,
  serverGroups,
  serverRowsOf,
  sortWorktrees,
  workByPackage,
  workInWorktree,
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

const started = (fields: Partial<StartedServer> = {}): StartedServer => ({
  exitCode: null,
  exitedAt: null,
  id: "s1",
  isStopped: false,
  package: "@codenhub/error",
  script: "dev",
  startedAt: "2026-12-09T12:00:00.000Z",
  worktree: "/repo",
  ...fields,
});

describe("selectWorktree", () => {
  const main = worktree({ packages: [packageInfo({ package: "@codenhub/styles" })] });
  const branch = worktree({
    branch: "feat/x",
    isMain: false,
    packages: [packageInfo({ package: "@codenhub/icons" })],
    path: "/wt",
    touched: ["@codenhub/icons"],
  });
  const state = { github: github({}), worktrees: [branch, main] };

  it("selects the main checkout when the address names no worktree", () => {
    expect(selectWorktree(state, null)?.worktree).toBe(main);
  });

  it("selects the worktree the address names, with its package names and the work on each", () => {
    const selection = selectWorktree(state, "/wt");
    expect(selection?.worktree).toBe(branch);
    expect(selection?.names).toEqual(["@codenhub/icons"]);
    expect(selection?.work.get("@codenhub/icons")?.branches).toEqual([branch]);
  });

  it("selects nothing when no worktree has that path", () => {
    expect(selectWorktree(state, "/gone")).toBeUndefined();
  });
});

describe("sortWorktrees", () => {
  it("puts the main checkout first, then the others by name, detached ones by their commit", () => {
    const main = worktree({ branch: "main" });
    const b = worktree({ branch: "feat/b", isMain: false, path: "/b" });
    const a = worktree({ branch: "feat/a", isMain: false, path: "/a" });
    const detached = worktree({ branch: null, head: "1234567890", isMain: false, path: "/d" });
    expect(sortWorktrees([b, detached, a, main])).toEqual([main, detached, a, b]);
  });
});

describe("isWebAddress", () => {
  it("takes only http and https addresses", () => {
    expect(["https://coden.agency", "http://localhost:4321/"].map(isWebAddress)).toEqual([true, true]);
    expect(["javascript:alert(1)", "data:text/html,x", "not a url", null, undefined].map(isWebAddress)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("otherReports", () => {
  it("lists the package as every other worktree reports it, main checkout first, skipping those without it", () => {
    const info = packageInfo({ version: "1.0.0" });
    const main = worktree({ packages: [info] });
    const seen = worktree({ branch: "feat/a", isMain: false, packages: [info], path: "/a" });
    const other = worktree({
      branch: "feat/b",
      isMain: false,
      packages: [packageInfo({ version: "1.1.0" })],
      path: "/b",
    });
    const without = worktree({ branch: "feat/c", isMain: false, packages: null, path: "/c" });
    expect(otherReports([other, without, seen, main], "/a", "@codenhub/error")).toEqual([
      { info, worktree: main },
      { info: other.packages![0], worktree: other },
    ]);
  });
});

describe("serverRowsOf", () => {
  it("joins each listed server with the app's running start of it, then adds starts the list lacks", () => {
    const listed = server();
    const found = server({ isRegistered: false, package: null, pid: 9, script: null, worktree: null });
    const running = started();
    const ended = started({ exitCode: 1, exitedAt: "2026-12-09T12:05:00.000Z", id: "s2", script: "preview" });
    const state = appState({
      servers: { error: null, isReading: false, readAt: null, servers: [listed, found], unavailable: null },
      started: [ended, running],
    });
    expect(serverRowsOf(state)).toEqual([
      { server: listed, started: running },
      { server: found, started: null },
      { server: null, started: ended },
    ]);
  });

  it("leaves a start that ended apart from a server listed for the same environment", () => {
    const listed = server();
    const ended = started({ exitCode: 0, exitedAt: "2026-12-09T12:05:00.000Z" });
    const state = appState({
      servers: { error: null, isReading: false, readAt: null, servers: [listed], unavailable: null },
      started: [ended],
    });
    expect(serverRowsOf(state)).toEqual([
      { server: listed, started: null },
      { server: null, started: ended },
    ]);
  });
});

describe("serverGroups", () => {
  it("groups rows by their worktree's name, its path when not listed, or as unknown", () => {
    const branch = worktree({ branch: "feat/a", isMain: false, path: "/a" });
    const inMain = { server: server(), started: null };
    const inBranch = { server: null, started: started({ worktree: "/a" }) };
    const removed = { server: server({ pid: 2, worktree: "/gone" }), started: null };
    const unknown = { server: server({ isRegistered: false, pid: 3, worktree: null }), started: null };
    const again = { server: server({ pid: 4 }), started: null };
    expect(serverGroups([inMain, inBranch, removed, unknown, again], [worktree(), branch])).toEqual([
      ["main", [inMain, again]],
      ["feat/a", [inBranch]],
      ["/gone", [removed]],
      ["Outside the repository", [unknown]],
    ]);
  });

  it("keeps two worktrees that read the same apart, naming each by its path too", () => {
    const first = worktree({ branch: null, head: "abc1234", isMain: false, path: "/one" });
    const second = worktree({ branch: null, head: "abc1234", isMain: false, path: "/two" });
    const inFirst = { server: server({ pid: 2, worktree: "/one" }), started: null };
    const inSecond = { server: server({ pid: 3, worktree: "/two" }), started: null };
    const name = describeWorktree(first);
    expect(serverGroups([inFirst, inSecond], [first, second])).toEqual([
      [`${name} (/one)`, [inFirst]],
      [`${name} (/two)`, [inSecond]],
    ]);
  });
});

describe("environmentRow", () => {
  const where = { package: "@codenhub/error", script: "dev", worktree: "/repo" };

  it("finds the environment's registered server, or the app's start of it", () => {
    const listed = { server: server(), started: null };
    const start = { server: null, started: started() };
    expect(environmentRow([listed], where)).toBe(listed);
    expect(environmentRow([start], where)).toBe(start);
  });

  it("does not take a found server, another script, or another worktree", () => {
    const rows = [
      { server: server({ isRegistered: false }), started: null },
      { server: server({ script: "preview" }), started: null },
      { server: null, started: started({ worktree: "/a" }) },
    ];
    expect(environmentRow(rows, where)).toBeUndefined();
  });
});

describe("isRunning", () => {
  it("counts a listed server and a start that has not ended", () => {
    expect(isRunning({ server: server(), started: null })).toBe(true);
    expect(isRunning({ server: null, started: started() })).toBe(true);
    expect(isRunning({ server: null, started: started({ exitedAt: "2026-12-09T12:05:00.000Z" }) })).toBe(false);
  });
});

describe("canStop", () => {
  it("lets the app stop what hub stop takes: a recorded server, or one found in a worktree", () => {
    expect(canStop(server())).toBe(true);
    expect(canStop(server({ isRegistered: false }))).toBe(true);
    expect(canStop(server({ worktree: null }))).toBe(true);
  });

  it("refuses a server found running outside every worktree, which hub stop leaves running", () => {
    expect(canStop(server({ isRegistered: false, worktree: null }))).toBe(false);
  });
});

describe("canStopRow", () => {
  it("offers to stop a server hub stop takes, until it was asked to stop", () => {
    expect(canStopRow({ server: server(), started: null })).toBe(true);
    expect(canStopRow({ server: server(), started: started() })).toBe(true);
    expect(canStopRow({ server: server(), started: started({ isStopped: true }) })).toBe(false);
    expect(canStopRow({ server: server({ isRegistered: false, worktree: null }), started: null })).toBe(false);
    expect(canStopRow({ server: null, started: started() })).toBe(false);
  });
});

describe("canStopRun", () => {
  it("offers to stop a run under way, but not one stopping or ended", () => {
    expect(canStopRun(run({ exitCode: null, exitedAt: null }))).toBe(true);
    expect(canStopRun(run({ exitCode: null, exitedAt: null, isStopped: true }))).toBe(false);
    expect(canStopRun(run())).toBe(false);
  });
});

describe("runs of a package", () => {
  const whole = run({ id: "1" });
  const alone = run({ id: "2", packages: ["@codenhub/error"] });
  const several = run({ id: "3", packages: ["@codenhub/error", "@codenhub/icons"] });
  const elsewhere = run({ id: "4", packages: ["@codenhub/error"], worktree: "/a" });

  it("takes a run that covers a package, or one for the whole worktree", () => {
    expect([whole, alone, several].map((candidate) => isRunFor(candidate, "@codenhub/error"))).toEqual([
      false,
      true,
      true,
    ]);
    expect([whole, alone, several].map((candidate) => isRunFor(candidate, null))).toEqual([true, false, false]);
  });

  it("lists a worktree's runs for it, newest first", () => {
    const later = run({ id: "5", packages: ["@codenhub/error"] });
    expect(runsFor([whole, alone, several, elsewhere, later], "/repo", "@codenhub/error")).toEqual([
      later,
      several,
      alone,
    ]);
  });

  it("finds the release readiness check running for a package in a worktree", () => {
    const check = run({ command: "release", exitCode: null, exitedAt: null, id: "6", packages: ["@codenhub/error"] });
    const done = run({ command: "release", id: "7", packages: ["@codenhub/error"] });
    const test = run({ exitCode: null, exitedAt: null, id: "8", packages: ["@codenhub/error"] });
    expect(runningReleaseOf([done, test, check], "/repo", "@codenhub/error")).toBe(check);
    expect(runningReleaseOf([done, test], "/repo", "@codenhub/error")).toBeUndefined();
  });

  it("finds a package's last release readiness report in a worktree", () => {
    const report = (worktreePath: string, name: string): ReleaseReadiness => ({
      error: null,
      package: name,
      readAt: "2026-12-09T12:00:00.000Z",
      report: null,
      runId: "1",
      worktree: worktreePath,
    });
    const mine = report("/repo", "@codenhub/error");
    expect(releaseOf([report("/a", "@codenhub/error"), report("/repo", "x"), mine], "/repo", "@codenhub/error")).toBe(
      mine,
    );
  });
});

describe("flaggedWorktrees", () => {
  it("flags each worktree that has something needing attention", () => {
    const item = (worktreePath: string): AttentionItem => ({
      detail: "",
      id: worktreePath,
      severity: "warning",
      target: null,
      title: "",
      worktree: worktreePath,
    });
    expect(flaggedWorktrees([item("/a"), item("/b"), item("/a")])).toEqual(new Set(["/a", "/b"]));
  });
});

describe("isUnreleasedItem", () => {
  it("knows a package's unreleased changes from its other items", () => {
    const package_ = { kind: "package", package: "@codenhub/styles" } as const;
    expect(isUnreleasedItem({ id: "/repo:@codenhub/styles:unreleased", target: package_ })).toBe(true);
    expect(isUnreleasedItem({ id: "/repo:@codenhub/styles:translations", target: package_ })).toBe(false);
    expect(isUnreleasedItem({ id: "/repo:unreleased", target: null })).toBe(false);
  });
});

describe("hasNoServers", () => {
  const listed = { readAt: "2026-12-09T12:00:00.000Z" };
  const servers = (fields: object) => ({
    error: null,
    isReading: false,
    readAt: null,
    servers: [],
    unavailable: null,
    ...fields,
  });

  it("says no server runs once the list was read and holds none, and the app started none", () => {
    expect(hasNoServers(appState({ servers: servers(listed) }))).toBe(true);
  });

  it("says nothing before the first listing, when servers cannot be listed, or while one shows", () => {
    expect(hasNoServers(appState({ servers: servers({}) }))).toBe(false);
    expect(hasNoServers(appState({ servers: servers({ ...listed, unavailable: "Too old." }) }))).toBe(false);
    expect(hasNoServers(appState({ servers: servers({ ...listed, servers: [server()] }) }))).toBe(false);
    expect(hasNoServers(appState({ servers: servers(listed), started: [started()] }))).toBe(false);
  });
});

describe("workInWorktree", () => {
  const listed = (servers: ReturnType<typeof server>[]) => ({
    error: null,
    isReading: false,
    readAt: "2026-12-09T12:00:00.000Z",
    servers,
    unavailable: null,
  });

  it("lists the servers that run in a worktree and its runs under way, newest run first", () => {
    const state = appState({
      runs: [
        run({ exitedAt: null, id: "1" }),
        run({ id: "2" }),
        run({ exitedAt: null, id: "3", worktree: "/wt" }),
        run({ exitedAt: null, id: "4" }),
      ],
      servers: listed([server({ pid: 1 }), server({ pid: 2, worktree: "/wt" }), server({ pid: 3, worktree: null })]),
      started: [
        started({ exitedAt: "2026-12-09T12:05:00.000Z", id: "s1", script: "debug" }),
        started({ id: "s2", script: "demo" }),
        started({ id: "s3", worktree: "/wt" }),
      ],
    });

    const work = workInWorktree(state, "/repo");

    expect(work.servers.map(({ server: listedServer, started: start }) => listedServer?.pid ?? start?.id)).toEqual([
      1,
      "s2",
    ]);
    expect(work.runs.map(({ id }) => id)).toEqual(["4", "1"]);
  });

  it("finds nothing in a worktree where nothing runs", () => {
    expect(workInWorktree(appState({ runs: [run()] }), "/repo")).toEqual({ runs: [], servers: [] });
  });
});

describe("packageTabs", () => {
  it("offers a size tab only for a package that records its size", () => {
    expect(packageTabs(packageInfo({ size: { bundler: "rolldown", entrypoints: {} } }))).toEqual([
      "overview",
      "checks",
      "size",
      "work",
    ]);
    expect(packageTabs(packageInfo({ size: null }))).toEqual(["overview", "checks", "work"]);
  });
});

describe("groupCommits", () => {
  const commit = (subject: string) => ({ date: "2026-12-09T12:00:00.000Z", hash: subject, subject });

  it("groups conventional commits by kind, breaking changes first, keeping their order", () => {
    const groups = groupCommits([
      commit("fix(styles): keep the focus ring"),
      commit("feat: add a dialog"),
      commit("chore: bump"),
      commit("feat(styles)!: rename the tokens"),
      commit("fix: wrap long names"),
    ]);
    expect(groups.map(({ commits, kind }) => [kind, commits.map((read) => read.summary)])).toEqual([
      ["breaking", ["rename the tokens"]],
      ["feature", ["add a dialog"]],
      ["fix", ["keep the focus ring", "wrap long names"]],
      ["other", ["bump"]],
    ]);
  });

  it("reads the scope, and keeps a subject that follows no convention whole", () => {
    expect(readCommit(commit("perf(store): skip a copy"))).toMatchObject({ kind: "performance", scope: "store" });
    expect(readCommit(commit("Merge pull request #12"))).toMatchObject({
      kind: "other",
      scope: null,
      summary: "Merge pull request #12",
    });
  });
});

describe("checkResults", () => {
  it("takes each check's newest result, from its own run or a step of a verify run", () => {
    const verify = run({
      command: "verify",
      id: "verify",
      steps: [
        { durationMs: 1200, package: "@codenhub/styles", script: "format", status: "passed" },
        { durationMs: 900, package: "@codenhub/icons", script: "lint", status: "failed" },
      ],
    });
    const format = run({ command: "format", id: "old-format" });
    const lint = run({ command: "lint", id: "lint" });
    const results = checkResults([verify, format, lint], "@codenhub/styles", ["format", "lint", "test"]);
    expect(results.map(({ run: from, step }) => [from?.id ?? null, step?.script ?? null])).toEqual([
      ["verify", "format"],
      ["lint", null],
      [null, null],
    ]);
    expect(results[0]!.durationMs).toBe(1200);
    expect(results[1]!.durationMs).toBe(60_000);
  });
});

describe("selectPackages", () => {
  const sized = (gzip: number) => ({ bundler: "rolldown", entrypoints: { ".": { gzip, minified: gzip * 3 } } });
  const styles = packageInfo({
    description: "Class names on plain HTML",
    package: "@codenhub/styles",
    release: { commitsSince: 8, isVersionRaised: false, tag: "@codenhub/styles@0.16.1" },
    size: sized(9_600),
  });
  const icons = packageInfo({
    description: "SVG icons",
    package: "@codenhub/icons",
    release: { commitsSince: 0, isVersionRaised: false, tag: "@codenhub/icons@0.7.0" },
    size: sized(400),
  });
  const tools = packageInfo({
    description: "The hub CLI",
    isPrivate: true,
    package: "@codenhub/tools",
    release: null,
    size: null,
  });
  const all = [styles, icons, tools];
  const work = new Map([["@codenhub/icons", { branches: [], issues: [issue({})], pullRequests: [] }]]);
  const names = (packages: readonly { package: string }[]) => packages.map(({ package: name }) => name);

  it("keeps every package by name when nothing is asked", () => {
    expect(names(selectPackages(all, work, { filter: "all", query: "", sort: "name" }))).toEqual([
      "@codenhub/icons",
      "@codenhub/styles",
      "@codenhub/tools",
    ]);
  });

  it("searches names and descriptions for every word, ignoring case", () => {
    expect(names(selectPackages(all, work, { filter: "all", query: "PLAIN html", sort: "name" }))).toEqual([
      "@codenhub/styles",
    ]);
    expect(names(selectPackages(all, work, { filter: "all", query: "tools", sort: "name" }))).toEqual([
      "@codenhub/tools",
    ]);
    expect(selectPackages(all, work, { filter: "all", query: "styles svg", sort: "name" })).toEqual([]);
  });

  it("filters to unreleased changes or to open work", () => {
    expect(names(selectPackages(all, work, { filter: "unreleased", query: "", sort: "name" }))).toEqual([
      "@codenhub/styles",
    ]);
    expect(names(selectPackages(all, work, { filter: "work", query: "", sort: "name" }))).toEqual(["@codenhub/icons"]);
  });

  it("orders by the most commits, size, or work first, with what has none last", () => {
    expect(names(selectPackages(all, work, { filter: "all", query: "", sort: "commits" }))).toEqual([
      "@codenhub/styles",
      "@codenhub/icons",
      "@codenhub/tools",
    ]);
    expect(names(selectPackages(all, work, { filter: "all", query: "", sort: "size" }))).toEqual([
      "@codenhub/styles",
      "@codenhub/icons",
      "@codenhub/tools",
    ]);
    expect(names(selectPackages(all, work, { filter: "all", query: "", sort: "work" }))).toEqual([
      "@codenhub/icons",
      "@codenhub/styles",
      "@codenhub/tools",
    ]);
  });
});

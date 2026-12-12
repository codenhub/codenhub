import { describe, expect, it } from "vitest";

import type { Worktree } from "../shared/types.ts";
import { findAttention, lastOutcomes } from "./attention.ts";
import { appState, packageInfo, run, server, worktree } from "./fixtures.ts";

const findIn = (worktrees: Worktree[]) => findAttention(appState({ worktrees }), []);

const unreleased = packageInfo({ release: { commitsSince: 3, isVersionRaised: false, tag: "@codenhub/error@0.4.0" } });

describe("findAttention", () => {
  it("finds nothing in a clean workspace", () => {
    expect(findIn([worktree({ packages: [packageInfo()] })])).toEqual([]);
  });

  it("reports unreleased changes on the main checkout only", () => {
    const items = findIn([
      worktree({ packages: [unreleased] }),
      worktree({ branch: "feat/x", isMain: false, packages: [unreleased], path: "/wt" }),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      severity: "warning",
      target: { kind: "package", package: "@codenhub/error" },
      worktree: "/repo",
    });
    expect(items[0]?.detail).toContain("3 commit(s) since 0.4.0, version not raised");
  });

  it("leaves out a package whose version was already raised", () => {
    const raised = packageInfo({ release: { commitsSince: 3, isVersionRaised: true, tag: "@codenhub/error@0.4.0" } });

    expect(findIn([worktree({ packages: [raised] })])).toEqual([]);
  });

  it("puts errors before warnings, whatever their worktree", () => {
    const items = findIn([
      worktree({ packages: [unreleased] }),
      worktree({ isMain: false, packages: null, packagesError: "no hub", path: "/wt" }),
      worktree({ isMain: false, packages: [packageInfo({ errors: ["size: unreadable"] })], path: "/wt2" }),
    ]);

    expect(items.map(({ severity, worktree: path }) => `${severity} ${path}`)).toEqual([
      "error /wt",
      "error /wt2",
      "warning /repo",
    ]);
  });

  it("points a package's item at the package, and an unreadable worktree's at nothing", () => {
    const items = findIn([
      worktree({ isMain: false, packages: null, packagesError: "no hub", path: "/wt" }),
      worktree({ isMain: false, packages: [packageInfo({ errors: ["size: unreadable"] })], path: "/wt2" }),
    ]);

    expect(items.map(({ target }) => target)).toEqual([null, { kind: "package", package: "@codenhub/error" }]);
  });

  it("leaves out a worktree whose packages cannot be read as it stands", () => {
    const old = worktree({ isMain: false, packages: null, packagesUnavailable: "predates hub info", path: "/wt" });

    expect(findIn([old])).toEqual([]);
  });

  it("warns about translations behind their English", () => {
    const behind = packageInfo({ translations: { count: 2, stale: ["README.es.md"], unsourced: [] } });

    expect(findIn([worktree({ isMain: false, packages: [behind] })])).toEqual([
      expect.objectContaining({ detail: expect.stringContaining("1 of 2 translation(s)"), severity: "warning" }),
    ]);
  });
});

describe("findAttention on checks", () => {
  const feature = worktree({ branch: "feat/x", isMain: false, path: "/wt" });
  const failed = run({ exitCode: 1, id: "1", packages: ["@codenhub/error"], worktree: "/wt" });

  it("reports the last run of a check that failed, with where and what to do", () => {
    expect(findAttention(appState({ worktrees: [worktree(), feature] }), lastOutcomes([failed]))).toEqual([
      {
        detail:
          "Its output on the Checks page says what failed. Fix it and run the check again; the item clears once it passes.",
        id: "/wt:run:test:@codenhub/error",
        severity: "error",
        target: { kind: "run", run: "1" },
        title: "hub test @codenhub/error failed in feat/x",
        worktree: "/wt",
      },
    ]);
  });

  it("names a check of the whole worktree, and one that ended without an exit code", () => {
    const whole = run({ command: "lint", exitCode: null, worktree: "/wt" });

    expect(findAttention(appState({ worktrees: [feature] }), lastOutcomes([whole]))).toEqual([
      expect.objectContaining({ id: "/wt:run:lint:", title: "hub lint failed in feat/x" }),
    ]);
  });

  it("names a selection of packages, and takes the same packages in another order for the same check", () => {
    const selection = run({ exitCode: 1, id: "1", packages: ["@codenhub/kbd", "@codenhub/error"], worktree: "/wt" });
    const reordered = run({ ...selection, exitCode: 0, id: "2", packages: ["@codenhub/error", "@codenhub/kbd"] });

    expect(findAttention(appState({ worktrees: [feature] }), lastOutcomes([selection]))).toEqual([
      expect.objectContaining({
        id: "/wt:run:test:@codenhub/error,@codenhub/kbd",
        title: "hub test @codenhub/kbd @codenhub/error failed in feat/x",
      }),
    ]);
    expect(findAttention(appState({ worktrees: [feature] }), lastOutcomes([selection, reordered]))).toEqual([]);
  });

  it("clears once the same check passes, and not while it runs again or when another one passes", () => {
    const worktrees = [feature];
    const passed = run({ ...failed, exitCode: 0, id: "2" });
    const again = run({ ...failed, exitCode: null, exitedAt: null, id: "2" });
    const otherPackage = run({ id: "2", packages: ["@codenhub/kbd"], worktree: "/wt" });
    const otherCommand = run({ command: "lint", id: "2", packages: ["@codenhub/error"], worktree: "/wt" });
    const otherWorktree = run({ id: "2", worktree: "/repo" });

    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, passed]))).toEqual([]);
    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, again]))).toHaveLength(1);
    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, otherPackage]))).toHaveLength(1);
    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, otherCommand]))).toHaveLength(1);
    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, otherWorktree]))).toHaveLength(1);
  });

  it("clears a failure once a run of the same command that covers its packages passes", () => {
    const worktrees = [feature];
    const wider = run({ id: "2", packages: ["@codenhub/kbd", "@codenhub/error"], worktree: "/wt" });
    const whole = run({ id: "2", worktree: "/wt" });
    const pair = run({ ...failed, packages: ["@codenhub/error", "@codenhub/kbd"] });
    const part = run({ id: "2", packages: ["@codenhub/kbd"], worktree: "/wt" });

    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, wider]))).toEqual([]);
    expect(findAttention(appState({ worktrees }), lastOutcomes([failed, whole]))).toEqual([]);
    expect(findAttention(appState({ worktrees }), lastOutcomes([pair, part]))).toHaveLength(1);
    // A failure after the covering pass is the newer outcome.
    expect(findAttention(appState({ worktrees }), lastOutcomes([whole, { ...failed, id: "3" }]))).toHaveLength(1);
  });

  it("keeps a failed check of the whole worktree until the whole worktree passes", () => {
    const worktrees = [feature];
    const whole = run({ exitCode: 1, worktree: "/wt" });
    const selection = run({ id: "2", packages: ["@codenhub/error"], worktree: "/wt" });

    expect(findAttention(appState({ worktrees }), lastOutcomes([whole, selection]))).toHaveLength(1);
    expect(findAttention(appState({ worktrees }), lastOutcomes([whole, run({ id: "3", worktree: "/wt" })]))).toEqual(
      [],
    );
  });

  it("leaves out a stopped run, a release report, and a run in a worktree that is gone", () => {
    const runs = [
      run({ exitCode: 1, isStopped: true, worktree: "/wt" }),
      run({ command: "release", exitCode: 1, id: "2", packages: ["@codenhub/error"], worktree: "/wt" }),
      run({ exitCode: 1, id: "3", worktree: "/gone" }),
    ];

    expect(findAttention(appState({ worktrees: [feature] }), lastOutcomes(runs))).toEqual([]);
    expect(
      findAttention(
        appState({ worktrees: [feature] }),
        lastOutcomes([failed, run({ ...failed, id: "4", isStopped: true })]),
      ),
    ).toHaveLength(1);
  });
});

describe("findAttention on servers", () => {
  const findAttentionIn = (state: ReturnType<typeof appState>) => findAttention(state, []);
  const listed = (servers: ReturnType<typeof server>[]) =>
    appState({ servers: { error: null, isReading: false, readAt: null, servers, unavailable: null } });

  it("warns about a server running from a worktree that no longer exists", () => {
    expect(findAttentionIn(listed([server({ pid: 77, ports: [5185, 5186], worktree: "/gone" })]))).toEqual([
      {
        detail:
          "It runs from /gone, which is no longer a worktree here, so no branch is using it. Stop it from the Servers page to free port 5185, 5186.",
        id: "server:77",
        severity: "warning",
        target: { kind: "server", pid: 77 },
        title: "@codenhub/error › dev is left running from a removed worktree",
        worktree: "/gone",
      },
    ]);
  });

  it("names a server found listening by its command, and one with no port yet", () => {
    const found = server({
      command: "node astro.js dev",
      isRegistered: false,
      package: null,
      ports: [],
      script: null,
      worktree: "/gone",
    });

    expect(findAttentionIn(listed([found]))).toEqual([
      expect.objectContaining({
        detail:
          "It runs from /gone, which is no longer a worktree here, so no branch is using it. Stop it from the Servers page.",
        title: "node astro.js dev is left running from a removed worktree",
      }),
    ]);
  });

  it("leaves out a server in a worktree it lists, and one it cannot place", () => {
    const servers = [server({ worktree: "/repo" }), server({ pid: 3, worktree: null })];

    expect(findAttentionIn(listed(servers))).toEqual([]);
  });
});

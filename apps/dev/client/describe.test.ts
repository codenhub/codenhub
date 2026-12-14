import { describe, expect, it } from "vitest";

import { appState, packageInfo, run, server, worktree } from "../server/fixtures.ts";
import { RUN_COMMANDS } from "../shared/types.ts";
import type { AttentionItem, GitHubState, ServersState, SizeRecord, StartedServer } from "../shared/types.ts";
import {
  describeActionBlock,
  describeGitHubNotice,
  describePackagesNotice,
  describeRefresh,
  describeRunSteps,
  describeServersNotice,
  describeSidebar,
  describeSizeRecord,
  describeStopRun,
  describeStopServer,
  describeTitle,
  NO_TOKEN,
  describeAge,
  describeChanges,
  describeCheck,
  describeDivergence,
  describeDuration,
  describePackageStatus,
  describeRegistry,
  describeRelease,
  describeReleaseCheck,
  describeReleaseStage,
  describeReleaseStep,
  describeReview,
  describeRun,
  describeRunState,
  describeServer,
  describeServerRow,
  describeServerState,
  describeSize,
  describeStepStatus,
  describeSizeChange,
  describeWorktree,
  formatBytes,
  shortName,
} from "./describe.ts";

describe("describeDivergence", () => {
  it("says how a worktree stands against main", () => {
    expect(describeDivergence({ ahead: 0, behind: 0 })).toBe("Up to date");
    expect(describeDivergence({ ahead: 1, behind: 0 })).toBe("1 ahead");
    expect(describeDivergence({ ahead: 0, behind: 4 })).toBe("4 behind");
    expect(describeDivergence({ ahead: 2, behind: 5 })).toBe("2 ahead, 5 behind");
    expect(describeDivergence({ ahead: null, behind: null })).toBe("Not compared");
  });
});

describe("describeChanges", () => {
  it("counts uncommitted files", () => {
    expect(describeChanges(0)).toBe("None");
    expect(describeChanges(1)).toBe("1 file");
    expect(describeChanges(3)).toBe("3 files");
  });
});

describe("describeAge", () => {
  const now = new Date("2026-12-09T12:00:00Z");

  it("says how long ago, coarsely", () => {
    expect(describeAge(null, now)).toBe("Not read yet");
    expect(describeAge("2026-12-09T11:59:55Z", now)).toBe("just now");
    expect(describeAge("2026-12-09T11:59:30Z", now)).toBe("30 s ago");
    expect(describeAge("2026-12-09T11:55:00Z", now)).toBe("5 min ago");
    expect(describeAge("2026-12-09T09:00:00Z", now)).toBe("3 h ago");
    expect(describeAge("2026-12-07T13:00:00Z", now)).toBe("47 h ago");
    expect(describeAge("2026-11-20T12:00:00Z", now)).toBe("19 d ago");
  });
});

describe("describeRelease", () => {
  const tag = "@codenhub/error@0.4.0";

  it("says what waits for release, and flags changes the version does not carry", () => {
    expect(describeRelease(packageInfo({ isPrivate: true }))).toEqual({ isPending: false, text: "Not published" });
    expect(describeRelease(packageInfo({ release: null }))).toEqual({ isPending: false, text: "Unknown" });
    expect(describeRelease(packageInfo())).toEqual({ isPending: false, text: "Nothing new" });
    expect(describeRelease(packageInfo({ release: { commitsSince: 2, isVersionRaised: false, tag: null } }))).toEqual({
      isPending: false,
      text: "Never released",
    });
    expect(describeRelease(packageInfo({ release: { commitsSince: 1, isVersionRaised: true, tag } }))).toEqual({
      isPending: false,
      text: "1 commit since 0.4.0, version raised",
    });
    expect(describeRelease(packageInfo({ release: { commitsSince: 12, isVersionRaised: false, tag } }))).toEqual({
      isPending: true,
      text: "12 commits since 0.4.0, version not raised",
    });
  });
});

describe("describeSize", () => {
  it("sums the gzipped size of every entry point", () => {
    expect(describeSize(packageInfo())).toBeNull();
    const entrypoints = { ".": { gzip: 1500, minified: 4000 }, "./x": { gzip: 548, minified: 900 } };
    expect(describeSize(packageInfo({ size: { bundler: "rolldown", entrypoints } }))).toBe("2.0 kB");
  });

  it("formats bytes in the largest unit under 1024", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(8_777_638)).toBe("8.4 MB");
  });
});

describe("describeDuration", () => {
  it("reads in the largest unit that keeps it short", () => {
    expect(describeDuration(850)).toBe("850 ms");
    expect(describeDuration(2_140)).toBe("2.1 s");
    expect(describeDuration(185_000)).toBe("3 min 5 s");
  });
});

describe("describeRegistry", () => {
  const versions = { "@codenhub/error": "0.4.0", "@codenhub/new": null };

  it("names the version npm serves, or says it is unpublished or unknown", () => {
    expect(describeRegistry({ isPrivate: false, package: "@codenhub/error" }, versions)).toBe("0.4.0");
    expect(describeRegistry({ isPrivate: false, package: "@codenhub/new" }, versions)).toBe("Not published");
    expect(describeRegistry({ isPrivate: false, package: "@codenhub/kbd" }, versions)).toBe("Unknown");
  });

  it("says nothing for a private package", () => {
    expect(describeRegistry({ isPrivate: true, package: "@codenhub/tools" }, versions)).toBeNull();
  });
});

describe("describeSizeChange", () => {
  it("says how much a size grew or shrank since the release, and by what share", () => {
    expect(describeSizeChange(1100, 1000)).toBe("+100 B (+10.0%)");
    expect(describeSizeChange(900, 1000)).toBe("−100 B (−10.0%)");
    expect(describeSizeChange(14_923, 14_929)).toBe("−6 B");
    expect(describeSizeChange(1000, 1000)).toBe("No change");
  });

  it("says when either side has no size", () => {
    expect(describeSizeChange(null, 1000)).toBe("Not measured now");
    expect(describeSizeChange(1000, null)).toBe("Not recorded at release");
    expect(describeSizeChange(null, null)).toBe("");
  });
});

describe("shortName", () => {
  it("drops the scope, and leaves an unscoped name alone", () => {
    expect([shortName("@codenhub/styles"), shortName("frisket")]).toEqual(["styles", "frisket"]);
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
const EXITED = "2026-12-09T12:05:00.000Z";

describe("describeWorktree", () => {
  it("names a worktree by its branch, or the commit it is detached at", () => {
    expect(describeWorktree({ branch: "feat/x", head: "1234567890" })).toBe("feat/x");
    expect(describeWorktree({ branch: null, head: "1234567890" })).toBe("Detached at 1234567");
  });
});

describe("describeReview", () => {
  it("says a draft is a draft, whatever its review", () => {
    expect(describeReview({ isDraft: true, reviewDecision: "APPROVED" })).toEqual({ kind: "muted", text: "Draft" });
  });

  it("words each review decision, and says nothing when no review is required", () => {
    const review = (reviewDecision: string | null) => describeReview({ isDraft: false, reviewDecision });
    expect(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", null].map(review)).toEqual([
      { kind: "success", text: "Approved" },
      { kind: "warning", text: "Changes requested" },
      { kind: "muted", text: "Review required" },
      { kind: "faint", text: "" },
    ]);
  });
});

describe("describePackageStatus", () => {
  it("says a fact could not be read, before the status", () => {
    expect(describePackageStatus({ errors: ["size.json is not JSON"], status: "active" })).toEqual({
      kind: "danger",
      text: "Fact unreadable",
    });
  });

  it("capitalizes the status, and leaves an unknown one empty", () => {
    expect(describePackageStatus({ errors: [], status: "experimental" })).toEqual({
      kind: "muted",
      text: "Experimental",
    });
    expect(describePackageStatus({ errors: [], status: null })).toEqual({ kind: "muted", text: "" });
  });
});

describe("describeServer", () => {
  it("names a recorded server by package and script, and a found one by its command", () => {
    expect(describeServer(server())).toBe("@codenhub/error › dev");
    expect(describeServer(server({ isRegistered: false, package: null, script: null }))).toBe("node vite.js");
  });

  it("cuts the paths of a found server's command to their file names", () => {
    const command = String.raw`"C:\Program Files\nodejs\node.exe" C:\repo\node_modules\vite\bin\vite.js --port 3417`;
    expect(describeServer(server({ command, isRegistered: false, package: null, script: null }))).toBe(
      "node vite.js --port 3417",
    );
  });

  it("keeps whole a path with no file name, such as a base folder", () => {
    const command = "node node_modules/vite/bin/vite.js --base /demo/";
    expect(describeServer(server({ command, isRegistered: false, package: null, script: null }))).toBe(
      "node vite.js --base /demo/",
    );
  });

  it("names a row the list lacks by what the app started", () => {
    expect(describeServerRow({ server: null, started: started({ script: "preview" }) })).toBe(
      "@codenhub/error › preview",
    );
    expect(describeServerRow({ server: server(), started: started() })).toBe("@codenhub/error › dev");
  });
});

describe("describeServerState", () => {
  it("names the ports a server listens on", () => {
    expect(describeServerState({ server: server({ ports: [5185, 5186] }), started: null })).toEqual({
      kind: "live",
      text: ":5185, :5186",
    });
  });

  it("says a server without ports is starting", () => {
    expect(describeServerState({ server: server({ ports: [] }), started: started() })).toEqual({
      kind: "pending",
      text: "Starting",
    });
    expect(describeServerState({ server: null, started: started() })).toEqual({ kind: "pending", text: "Starting" });
  });

  it("says a server asked to stop is stopping until its process ends, whether it still listens or not", () => {
    const stopping = started({ isStopped: true });
    expect(describeServerState({ server: server({ ports: [5185] }), started: stopping })).toEqual({
      kind: "pending",
      text: "Stopping",
    });
    expect(describeServerState({ server: null, started: stopping })).toEqual({ kind: "pending", text: "Stopping" });
  });

  it("says how a start ended", () => {
    const ended = (fields: Partial<StartedServer>) =>
      describeServerState({ server: null, started: started({ exitedAt: EXITED, ...fields }) });
    expect([
      ended({ exitCode: 1, isStopped: true }),
      ended({ exitCode: 0 }),
      ended({ exitCode: null }),
      ended({ exitCode: 1 }),
    ]).toEqual([
      { kind: "muted", text: "Stopped" },
      { kind: "muted", text: "Ended" },
      { kind: "danger", text: "Ended without an exit code" },
      { kind: "danger", text: "Ended with code 1" },
    ]);
  });
});

describe("describeCheck", () => {
  it("says what each check looks at, and that verify runs the others", () => {
    for (const command of RUN_COMMANDS) {
      expect(describeCheck(command)).not.toBe("");
    }
    expect(describeCheck("verify")).toBe("Every check above, in order, stopping at the first failure");
  });
});

describe("describeRun", () => {
  it("writes a run as the command it is, by short names", () => {
    expect(describeRun({ command: "test", packages: [] })).toBe("hub test (all packages)");
    expect(describeRun({ command: "lint", packages: ["@codenhub/styles", "frisket"] })).toBe("hub lint styles frisket");
  });
});

describe("describeRunState", () => {
  it("says a run is under way, with how many of its steps are done", () => {
    expect(describeRunState(run({ exitCode: null, exitedAt: null }))).toEqual({ kind: "pending", text: "Running" });
    const steps = [
      { durationMs: 10, package: "a", script: "test", status: "passed" as const },
      { durationMs: null, package: "b", script: "test", status: "running" as const },
    ];
    expect(describeRunState(run({ exitCode: null, exitedAt: null, steps }))).toEqual({
      kind: "pending",
      text: "Running, 1 of 2 done",
    });
  });

  it("says a run asked to stop is stopping until its process exits", () => {
    const steps = [{ durationMs: null, package: "a", script: "test", status: "running" as const }];
    expect(describeRunState(run({ exitCode: null, exitedAt: null, isStopped: true, steps }))).toEqual({
      kind: "pending",
      text: "Stopping",
    });
  });

  it("says how a run ended", () => {
    expect([
      describeRunState(run({ exitCode: 1, isStopped: true })),
      describeRunState(run()),
      describeRunState(run({ exitCode: 2 })),
      describeRunState(run({ exitCode: null })),
    ]).toEqual([
      { kind: "muted", text: "Stopped" },
      { kind: "success", text: "Passed" },
      { kind: "danger", text: "Failed with code 2" },
      { kind: "danger", text: "Failed" },
    ]);
  });
});

describe("describeStepStatus", () => {
  it("words every step state", () => {
    const statuses = ["running", "passed", "skipped", "warned", "failed", "timed-out"] as const;
    expect(statuses.map((status) => describeStepStatus({ status }))).toEqual([
      { kind: "pending", text: "Running" },
      { kind: "success", text: "Passed" },
      { kind: "muted", text: "Skipped" },
      { kind: "warning", text: "Warned" },
      { kind: "danger", text: "Failed" },
      { kind: "danger", text: "Timed out" },
    ]);
  });
});

describe("release readiness", () => {
  it("words every check state", () => {
    const statuses = ["ready", "blocked", "unknown"] as const;
    expect(statuses.map((status) => describeReleaseCheck({ status }))).toEqual([
      { kind: "success", text: "Ready" },
      { kind: "danger", text: "Blocked" },
      { kind: "warning", text: "Unresolved" },
    ]);
  });

  it("introduces the steps of every stage", () => {
    expect((["cut", "fix", "tag", "unknown"] as const).map(describeReleaseStage)).toEqual([
      "Released — raise the version to start the next release",
      "Not ready to publish — fix these first",
      "Ready to publish",
      "Next step could not be determined",
    ]);
  });

  it("splits out a pnpm or git command after a step's colon, to copy", () => {
    expect(describeReleaseStep("Tag the merge: git tag @codenhub/error@0.5.0")).toEqual({
      command: "git tag @codenhub/error@0.5.0",
      text: "Tag the merge:",
    });
    expect(describeReleaseStep("Raise the version: pnpm hub version error minor")).toEqual({
      command: "pnpm hub version error minor",
      text: "Raise the version:",
    });
  });

  it("leaves a step whole when no command follows its colon", () => {
    expect(describeReleaseStep("Note: merge first")).toEqual({ command: null, text: "Note: merge first" });
    expect(describeReleaseStep("Merge the pull request")).toEqual({ command: null, text: "Merge the pull request" });
  });
});

describe("notices", () => {
  const LAST_READ = " What shows is what was last read.";

  it("says why packages are unavailable, offering the main checkout from another worktree", () => {
    const unavailable = { packagesUnavailable: "This branch's hub predates hub info." };
    const branch = worktree({ ...unavailable, isMain: false, packages: null, path: "/b" });
    expect(describePackagesNotice(branch, [worktree(), branch])).toEqual({
      offersMainCheckout: true,
      text: "This branch's hub predates hub info.",
      title: null,
      tone: "info",
    });
    expect(describePackagesNotice(branch, [branch])?.offersMainCheckout).toBe(false);
    const main = worktree({ ...unavailable, packages: null });
    expect(describePackagesNotice(main, [main])?.offersMainCheckout).toBe(false);
  });

  it("puts unavailable packages before an error, and an error before reading", () => {
    const all = { isReading: true, packages: null, packagesError: "hub info failed.", packagesUnavailable: "Old." };
    expect(describePackagesNotice(worktree(all), [])?.text).toBe("Old.");
    expect(describePackagesNotice(worktree({ ...all, packagesUnavailable: null }), [])).toMatchObject({
      text: "hub info failed.",
      title: "Packages could not be read.",
      tone: "danger",
    });
    expect(describePackagesNotice(worktree({ isReading: true, packages: null }), [])).toMatchObject({
      text: "Reading packages",
      title: null,
      tone: "pending",
    });
  });

  it("says the packages shown are the last read only when some are kept, and nothing when they read fine", () => {
    const failed = { packagesError: "hub info failed." };
    expect(describePackagesNotice(worktree({ ...failed, packages: [] }), [])?.text).toBe(
      `hub info failed.${LAST_READ}`,
    );
    expect(describePackagesNotice(worktree({ ...failed, packages: null }), [])?.text).toBe("hub info failed.");
    expect(describePackagesNotice(worktree({ isReading: true, packages: [] }), [])).toBeNull();
  });

  it("puts a GitHub error before the first read", () => {
    const github = (fields: Partial<GitHubState>): GitHubState => ({
      error: null,
      isReading: false,
      issues: [],
      pullRequests: [],
      readAt: null,
      ...fields,
    });
    expect(describeGitHubNotice(github({ error: "gh is not signed in." }))).toEqual({
      text: "gh is not signed in.",
      title: "GitHub could not be read.",
      tone: "danger",
    });
    const kept = github({
      error: "gh failed.",
      issues: [{ labels: [], number: 1, title: "", updatedAt: "", url: "" }],
    });
    expect(describeGitHubNotice(kept)?.text).toBe(`gh failed.${LAST_READ}`);
    expect(describeGitHubNotice(github({}))).toEqual({ text: "Reading GitHub", title: null, tone: "pending" });
    expect(describeGitHubNotice(github({ readAt: "2026-12-09T12:00:00.000Z" }))).toBeNull();
  });

  it("puts servers unavailable before an error, and an error before the first listing", () => {
    const servers = (fields: Partial<ServersState>): ServersState => ({
      error: null,
      isReading: false,
      readAt: null,
      servers: [],
      unavailable: null,
      ...fields,
    });
    expect(describeServersNotice(servers({ error: "EPERM.", unavailable: "Too old." }))).toEqual({
      text: "Too old.",
      title: null,
      tone: "info",
    });
    expect(describeServersNotice(servers({ error: "EPERM." }))).toEqual({
      text: "EPERM.",
      title: "Servers could not be listed.",
      tone: "danger",
    });
    expect(describeServersNotice(servers({ error: "EPERM.", servers: [server()] }))?.text).toBe(
      "EPERM. What shows is what was last listed.",
    );
    expect(describeServersNotice(servers({}))).toEqual({ text: "Listing servers", title: null, tone: "pending" });
    expect(describeServersNotice(servers({ readAt: "2026-12-09T12:00:00.000Z" }))).toBeNull();
  });
});

describe("describeSidebar", () => {
  const item = (severity: AttentionItem["severity"]): AttentionItem => ({
    detail: "",
    id: severity,
    severity,
    target: null,
    title: "",
    worktree: "/repo",
  });

  it("counts what needs attention, in danger when any item is an error", () => {
    const state = { ...appState(), attention: [item("warning"), item("warning")] };
    expect(describeSidebar(state, worktree()).overview).toEqual({
      count: 2,
      title: "2 items need attention",
      tone: "warning",
    });
    expect(describeSidebar({ ...state, attention: [item("warning"), item("error")] }, worktree()).overview.tone).toBe(
      "danger",
    );
  });

  it("counts the worktree's packages, open pull requests and issues, servers, and runs under way", () => {
    const state = {
      ...appState({
        github: { error: null, isReading: false, issues: [], pullRequests: [], readAt: null },
        runs: [run(), run({ exitCode: null, exitedAt: null, id: "2" })],
        servers: { error: null, isReading: false, readAt: null, servers: [server(), server()], unavailable: null },
      }),
      attention: [],
    };
    state.github.issues.push({ labels: [], number: 1, title: "", updatedAt: "", url: "" });
    const counts = describeSidebar(state, worktree({ packages: [packageInfo()] }));
    expect(counts.packages).toEqual({ count: 1, title: "Packages this worktree's hub reports", tone: null });
    expect(counts.github).toEqual({ count: 1, title: "0 pull requests and 1 issue open", tone: null });
    expect(counts.servers).toEqual({ count: 2, title: "Development servers running on this machine", tone: null });
    expect(counts.runs).toEqual({ count: 1, title: "1 check running", tone: null });
    expect(describeSidebar(state, worktree({ packages: null })).packages.count).toBe(0);
  });
});

describe("stop confirmations", () => {
  it("names a server's command, ports, worktree, and process, and that its children stop too", () => {
    expect(describeStopServer(server({ pid: 9101, ports: [5183, 5184] }), "main")).toBe(
      "Stop @codenhub/error › dev on :5183, :5184 in main?\n\nThis ends process 9101 and every process it started.",
    );
    expect(describeStopServer(server({ pid: 9102, ports: [] }), "feat/x")).toBe(
      "Stop @codenhub/error › dev in feat/x?\n\nThis ends process 9102 and every process it started.",
    );
  });

  it("names a run's command", () => {
    expect(describeStopRun(run({ command: "lint", packages: ["@codenhub/styles"] }))).toBe(
      "Stop hub lint styles?\n\nThis ends the run and every process it started.",
    );
  });
});

describe("describeSizeRecord", () => {
  it("orders exports by gzipped size and sources by bytes, each with its three largest parts", () => {
    const record: SizeRecord = {
      bundler: "rolldown",
      entrypoints: {
        ".": {
          exports: {
            small: { gzip: 10, minified: 20 },
            large: {
              files: { "a.ts": { bytes: 1 }, "b.ts": { bytes: 4 }, "c.ts": { bytes: 3 }, "d.ts": { bytes: 2 } },
              gzip: 30,
              minified: 60,
            },
          },
          files: {
            "x.ts": { bytes: 100 },
            "y.ts": { bytes: 300, declarations: { a: 1, b: 2, c: 3, d: 4 } },
          },
          gzip: 40,
          minified: 80,
        },
      },
    };
    expect(describeSizeRecord(record)).toEqual([
      {
        exports: [
          { gzip: 30, minified: 60, name: "large", sources: "b.ts 4 B, c.ts 3 B, d.ts 2 B" },
          { gzip: 10, minified: 20, name: "small", sources: "" },
        ],
        sources: [
          { bytes: 300, declarations: "a 1 B, b 2 B, c 3 B", file: "y.ts" },
          { bytes: 100, declarations: "", file: "x.ts" },
        ],
        subpath: ".",
      },
    ]);
  });
});

describe("describeRunSteps", () => {
  const step = { durationMs: null, package: "a", script: "test", status: "running" as const };

  it("says a run from a hub without step events shows only its output", () => {
    expect(describeRunSteps(run({ hasSteps: false }))).toEqual({
      notice: "This worktree's hub predates --events, so the run shows its output without each package's progress.",
      showsSteps: false,
    });
  });

  it("shows steps once there are some, and nothing for a run that reports none, such as a release check", () => {
    expect(describeRunSteps(run({ steps: [step] }))).toEqual({ notice: null, showsSteps: true });
    expect(describeRunSteps(run({ command: "release", hasSteps: null }))).toEqual({ notice: null, showsSteps: false });
    expect(describeRunSteps(run({ command: "release", hasSteps: false }))).toEqual({ notice: null, showsSteps: false });
  });
});

describe("describeRefresh", () => {
  it("says why a refresh did not happen, and nothing when it did", () => {
    expect(["accepted", "origin", "failed", "unreachable"].map((outcome) => describeRefresh(outcome as never))).toEqual(
      [null, "Refresh refused", "Refresh failed", "App unreachable"],
    );
  });
});

describe("describeActionBlock", () => {
  it("says why actions are off without a token", () => {
    expect(describeActionBlock(null)).toBe(NO_TOKEN);
    expect(describeActionBlock("abc")).toBeNull();
  });
});

describe("describeTitle", () => {
  const branch = worktree({ branch: "feat/x", isMain: false });

  it("names the view, then the worktree when it is not the main checkout", () => {
    expect(describeTitle({ name: "overview" }, worktree())).toBe("Overview, CodenHub dev");
    expect(describeTitle({ name: "github" }, branch)).toBe("Issues & PRs, feat/x, CodenHub dev");
    expect(describeTitle({ name: "package", package: "@codenhub/styles" }, branch)).toBe(
      "@codenhub/styles, feat/x, CodenHub dev",
    );
    expect(describeTitle({ id: "1", name: "run" }, undefined)).toBe("Check, CodenHub dev");
    expect(describeTitle({ id: "s1", name: "output" }, worktree())).toBe("Output, CodenHub dev");
  });
});

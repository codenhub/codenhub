import { describe, expect, it } from "vitest";

import { packageInfo, run, server } from "../server/fixtures.ts";
import type { StartedServer } from "../shared/types.ts";
import {
  describeAge,
  describeChanges,
  describeDivergence,
  describeDocumentation,
  describeDuration,
  describePackageStatus,
  describeRegistry,
  describeRelease,
  describeReleaseCheck,
  describeReleaseStage,
  describeReleaseStatus,
  describeReleaseStep,
  describeReview,
  describeRun,
  describeRunState,
  describeServer,
  describeServerRow,
  describeServerState,
  describeSize,
  describeStepStatus,
  describeTranslations,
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

describe("describeTranslations", () => {
  it("says whether translations are current", () => {
    expect(describeTranslations(packageInfo())).toBe("None");
    expect(describeTranslations(packageInfo({ translations: { count: 14, stale: [], unsourced: [] } }))).toBe("14");
    expect(describeTranslations(packageInfo({ translations: { count: 14, stale: ["a"], unsourced: ["b"] } }))).toBe(
      "2 of 14 behind",
    );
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

describe("describeReleaseStatus", () => {
  const pending = packageInfo({ release: { commitsSince: 2, isVersionRaised: false, tag: "@codenhub/error@0.4.0" } });

  it("warns of changes waiting for release only in the main checkout", () => {
    const text = "2 commits since 0.4.0, version not raised";
    expect(describeReleaseStatus(pending, true)).toEqual({ kind: "warning", text });
    expect(describeReleaseStatus(pending, false)).toEqual({ kind: "plain", text });
  });

  it("fades a package with nothing new", () => {
    expect(describeReleaseStatus(packageInfo(), true)).toEqual({ kind: "faint", text: "Nothing new" });
  });
});

describe("describeServer", () => {
  it("names a recorded server by package and script, and a found one by its command", () => {
    expect(describeServer(server())).toBe("@codenhub/error › dev");
    expect(describeServer(server({ isRegistered: false, package: null, script: null }))).toBe("node vite.js");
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
      "This version is released. The next release starts with a new version:",
      "Not ready to publish. Fix each of these first:",
      "Ready. To publish it:",
      "The next step cannot be told:",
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

describe("describeDocumentation", () => {
  it("lists missing files, translations behind with the English they follow, and those with no source", () => {
    const info = {
      documentation: { missing: ["README.md"] },
      translations: {
        count: 3,
        stale: ["README.pt.md"],
        staleSources: { "README.pt.md": "README.md" },
        unsourced: ["README.es.md"],
      },
    };
    expect(describeDocumentation(info).rows).toEqual([
      { file: "README.md", follows: "", state: "Missing; hub check requires it" },
      { file: "README.pt.md", follows: "README.md", state: "Behind its English" },
      { file: "README.es.md", follows: "", state: "Records no English source, so its drift cannot be judged" },
    ]);
  });

  it("says why there is nothing to list", () => {
    const summary = (documentation: { missing: string[] } | null | undefined) =>
      describeDocumentation({ documentation, translations: null }).summary;
    expect([summary(undefined), summary(null), summary({ missing: [] })]).toEqual([
      "This worktree's hub does not report missing documentation files.",
      "No rule asks this package for documentation files.",
      "Every required file is present, and every translation follows its English.",
    ]);
  });
});

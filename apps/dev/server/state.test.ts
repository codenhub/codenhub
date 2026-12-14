import { describe, expect, it, vi } from "vitest";

import type { AppState, Server } from "../shared/types.ts";
import { packageInfo } from "./fixtures.ts";
import { touchedPackages } from "./git.ts";
import type { GitHubResult } from "./github.ts";
import { DEPENDENCIES_MISSING, type EnvelopeResult, type PackagesResult, type RegistryResult } from "./hub.ts";
import type { Child } from "./launch.ts";
import type { RunResult } from "./run.ts";
import { MAX_RUNS } from "./runs.ts";
import {
  createTracker,
  GIT_READS_AT_ONCE,
  GITHUB_MAX_AGE_MS,
  REGISTRY_MAX_AGE_MS,
  SERVERS_MAX_AGE_MS,
  STARTING_SERVERS_MAX_AGE_MS,
} from "./state.ts";

// The real assignment, counted, so a test can tell when the tracker assigns files to packages again.
vi.mock(import("./git.ts"), async (actual) => {
  const git = await actual();
  return { ...git, touchedPackages: vi.fn(git.touchedPackages) };
});

const ok = (stdout: string): RunResult => ({ isSuccess: true, stderr: "", stdout });

const server = (pid: number, ports: number[]): Server => ({
  command: "node vite.js",
  isRegistered: false,
  package: null,
  pid,
  ports,
  script: null,
  startedAt: null,
  worktree: "/repo",
});

/** A fake git whose worktree list, HEADs and statuses a test changes between refreshes. */
function fakeGit() {
  const git = {
    diffs: new Map<string, string>(),
    heads: new Map([["/repo", "aaa"]]),
    statuses: new Map([["/repo", ""]]),
    tags: "1111 refs/tags/@codenhub/error@0.4.0\n",
    compared: "3333 refs/remotes/origin/main\n",
  };
  const run = vi.fn(async (_command: string, args: readonly string[], cwd: string) => {
    if (args[0] === "worktree") {
      return ok(
        [...git.heads].map(([path, head]) => `worktree ${path}\nHEAD ${head}\nbranch refs/heads/b\n`).join("\n"),
      );
    }
    if (args.includes("status")) {
      return ok(git.statuses.get(cwd) ?? "");
    }
    if (args[0] === "diff") {
      return ok(git.diffs.get(cwd) ?? "");
    }
    if (args[0] === "for-each-ref") {
      return ok(args.includes("refs/tags") ? git.tags : git.compared);
    }
    return ok("0\t1\n");
  });
  return { git, run };
}

function setup() {
  const { git, run } = fakeGit();
  const readPackages = vi.fn(async (_path?: string): Promise<PackagesResult> => ({ packages: [packageInfo()] }));
  const readGitHub = vi.fn(async (): Promise<GitHubResult> => ({ issues: [], pullRequests: [] }));
  const readRegistry = vi.fn(async (): Promise<RegistryResult> => ({
    error: null,
    versions: { "@codenhub/error": "0.4.0" },
  }));
  const listed = { servers: [server(10, [5185]), server(11, [4300])] };
  const readServers = vi.fn(async (): Promise<EnvelopeResult<Server>> => ({ results: listed.servers }));
  const stopServer = vi.fn(async (_root: string, pid: number): Promise<string | null> => {
    listed.servers = listed.servers.filter((candidate) => candidate.pid !== pid);
    return null;
  });
  /** Each process started, with what lets a test make it print and end. */
  const children: {
    args: readonly string[];
    cwd: string;
    print: (text: string, stream?: "stdout" | "stderr") => void;
    exit: (code: number) => void;
  }[] = [];
  const spawn = vi.fn((_command: string, args: readonly string[], cwd: string): Child => {
    const printers: ((text: string, stream: "stdout" | "stderr") => void)[] = [];
    const exits: ((code: number | null) => void)[] = [];
    children.push({
      args,
      cwd,
      exit: (code) => exits.forEach((listener) => listener(code)),
      print: (text, stream = "stdout") => printers.forEach((listener) => listener(text, stream)),
    });
    return {
      onExit: (listener) => exits.push(listener),
      onText: (listener) => printers.push(listener),
      pid: 500 + children.length,
    };
  });
  const readsEvents = vi.fn(async () => true);
  const stopTree = vi.fn(async (_pid: number) => {});
  const stopTreeAndWait = vi.fn(async (_pid: number) => true);
  const openFolder = vi.fn(async (_folder: string): Promise<string | null> => null);
  const clock = { now: new Date("2026-12-09T12:00:00Z") };
  /** When each file was last written, by its path; a file left out is gone. */
  const stamps = new Map<string, string>();
  const stampFile = vi.fn(async (path: string) => stamps.get(path.replace(/\\/g, "/")) ?? null);
  const tracker = createTracker({
    now: () => clock.now,
    openFolder,
    ownPort: 4300,
    readGitHub,
    readPackages,
    readRegistry,
    readServers,
    root: "/repo",
    readsEvents,
    run,
    spawn,
    stampFile,
    stopServer,
    stopTree,
    stopTreeAndWait,
  });
  const states: AppState[] = [];
  tracker.subscribe((state) => states.push(state));
  return {
    children,
    clock,
    git,
    listed,
    openFolder,
    readGitHub,
    readPackages,
    readRegistry,
    readServers,
    readsEvents,
    run,
    spawn,
    stamps,
    states,
    stopServer,
    stopTree,
    stopTreeAndWait,
    tracker,
  };
}

describe("createTracker running checks", () => {
  async function ready() {
    const context = setup();
    await context.tracker.refresh();
    await context.tracker.idle();
    return context;
  }
  const event = (fields: Record<string, unknown>): string => `${JSON.stringify({ schemaVersion: 1, ...fields })}\n`;

  it("runs a check through the worktree's own hub, and follows each package and its output", async () => {
    const { children, tracker } = await ready();
    expect(await tracker.startRun({ command: "test", packages: ["@codenhub/error"], worktree: "/repo" })).toBeNull();

    expect(children[0]!.args.slice(1)).toEqual(["test", "@codenhub/error", "--events"]);
    children[0]!.print(event({ event: "package-start", package: "@codenhub/error", script: "test" }));
    children[0]!.print(event({ event: "output", package: "@codenhub/error", stream: "stdout", text: "ok 1\nok" }));
    children[0]!.print(event({ event: "output", package: "@codenhub/kbd", stream: "stdout", text: "built\n" }));
    children[0]!.print(event({ event: "output", package: "@codenhub/error", stream: "stdout", text: " 2\n" }));
    children[0]!.print(
      event({ durationMs: 120, event: "package-end", package: "@codenhub/error", script: "test", status: "passed" }),
    );
    children[0]!.print("(node) a warning\n", "stderr");
    children[0]!.exit(0);

    const [run] = tracker.current().runs;
    expect(run).toEqual(
      expect.objectContaining({
        exitCode: 0,
        hasSteps: true,
        steps: [{ durationMs: 120, package: "@codenhub/error", script: "test", status: "passed" }],
      }),
    );
    expect(tracker.output(run!.id)?.lines()).toEqual(["ok 1", "@codenhub/kbd │ built", "ok 2", "(node) a warning"]);
  });

  it("runs a check over a selection of packages, each named once, marking every package's output", async () => {
    const { children, readPackages, tracker } = setup();
    readPackages.mockResolvedValue({
      packages: [packageInfo(), packageInfo({ location: "packages/kbd", package: "@codenhub/kbd" })],
    });
    await tracker.refresh();
    await tracker.idle();

    expect(
      await tracker.startRun({
        command: "test",
        packages: ["@codenhub/kbd", "@codenhub/error", "@codenhub/kbd"],
        worktree: "/repo",
      }),
    ).toBeNull();
    expect(children[0]!.args.slice(1)).toEqual(["test", "@codenhub/kbd", "@codenhub/error", "--events"]);
    expect(tracker.current().runs[0]!.packages).toEqual(["@codenhub/kbd", "@codenhub/error"]);
    children[0]!.print(event({ event: "output", package: "@codenhub/error", stream: "stdout", text: "ok\n" }));
    children[0]!.exit(0);
    expect(tracker.output(tracker.current().runs[0]!.id)?.lines()).toEqual(["@codenhub/error │ ok"]);
  });

  it("tracks non-script verify steps for every package on a whole-worktree verify run", async () => {
    const { children, readPackages, tracker } = setup();
    readPackages.mockResolvedValue({
      packages: [packageInfo(), packageInfo({ location: "packages/kbd", package: "@codenhub/kbd" })],
    });
    await tracker.refresh();
    await tracker.idle();

    expect(await tracker.startRun({ command: "verify", packages: [], worktree: "/repo" })).toBeNull();
    expect(children[0]!.args.slice(1)).toEqual(["verify", "--events"]);
    children[0]!.print(event({ event: "log", level: "step", text: "verify › format" }));
    children[0]!.print(event({ event: "log", level: "step", text: "verify › lint" }));
    children[0]!.print(event({ event: "log", level: "step", text: "verify" }));
    children[0]!.print(
      event({
        event: "summary",
        rows: [
          { detail: "1.2s", label: "format", status: "passed" },
          { detail: "400ms", label: "lint", status: "passed" },
          { detail: "120ms", label: "check", status: "passed" },
        ],
      }),
    );
    children[0]!.exit(0);

    const [run] = tracker.current().runs;
    expect(run!.steps).toEqual([
      { durationMs: 1200, package: "@codenhub/error", script: "format", status: "passed" },
      { durationMs: 1200, package: "@codenhub/kbd", script: "format", status: "passed" },
      { durationMs: 400, package: "@codenhub/error", script: "lint", status: "passed" },
      { durationMs: 400, package: "@codenhub/kbd", script: "lint", status: "passed" },
      { durationMs: 120, package: "@codenhub/error", script: "check", status: "passed" },
      { durationMs: 120, package: "@codenhub/kbd", script: "check", status: "passed" },
    ]);
  });

  it("refuses a selection naming a package the worktree's hub does not report, and names it", async () => {
    const { children, tracker } = await ready();

    expect(
      await tracker.startRun({ command: "test", packages: ["@codenhub/error", "@codenhub/nope"], worktree: "/repo" }),
    ).toBe("This worktree's hub does not report @codenhub/nope.");
    expect(children).toEqual([]);
  });

  it("runs plainly, as output alone, in a worktree whose hub predates --events", async () => {
    const { children, readsEvents, tracker } = await ready();
    readsEvents.mockResolvedValue(false);
    await tracker.startRun({ command: "lint", packages: [], worktree: "/repo" });

    expect(children[0]!.args.slice(1)).toEqual(["lint"]);
    children[0]!.print('{"not":"an event"}\n');
    children[0]!.exit(1);
    const [run] = tracker.current().runs;
    expect(run).toEqual(expect.objectContaining({ exitCode: 1, hasSteps: false, steps: [] }));
    expect(tracker.output(run!.id)?.lines()).toEqual(['{"not":"an event"}']);
  });

  it("runs plainly when reading the worktree's help throws, rather than holding the worktree", async () => {
    const { children, readsEvents, tracker } = await ready();
    readsEvents.mockRejectedValueOnce(new Error("spawn EMFILE"));

    expect(await tracker.startRun({ command: "lint", packages: [], worktree: "/repo" })).toBeNull();
    expect(children[0]!.args.slice(1)).toEqual(["lint"]);
    children[0]!.exit(0);
    expect(tracker.current().runs[0]).toEqual(expect.objectContaining({ exitCode: 0, hasSteps: false }));
  });

  it("refuses a command off its list, an unknown package or worktree, and a second run in a worktree", async () => {
    const { children, tracker } = await ready();

    expect(await tracker.startRun({ command: "publish", packages: [], worktree: "/repo" })).toMatch(/does not run/);
    expect(await tracker.startRun({ command: "test", packages: ["@codenhub/nope"], worktree: "/repo" })).toMatch(
      /does not report/,
    );
    expect(await tracker.startRun({ command: "test", packages: [], worktree: "/elsewhere" })).toMatch(/No worktree/);
    expect(await tracker.startRun({ command: "test", packages: [], worktree: "/repo" })).toBeNull();
    expect(await tracker.startRun({ command: "lint", packages: [], worktree: "/repo" })).toMatch(/still running/);
    children[0]!.exit(0);
    expect(await tracker.startRun({ command: "lint", packages: [], worktree: "/repo" })).toBeNull();
  });

  it("drops the oldest ended runs past the cap, never one still running", async () => {
    const { children, git, stopTree, tracker } = await ready();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    await tracker.startRun({ command: "test", packages: [], worktree: "/repo" });
    const [running] = tracker.current().runs;
    const ended: string[] = [];
    for (let index = 0; index < MAX_RUNS + 2; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time in a worktree
      await tracker.startRun({ command: "lint", packages: [], worktree: "/wt" });
      ended.push(tracker.current().runs.at(-1)!.id);
      children.at(-1)!.exit(0);
    }

    const { runs } = tracker.current();
    expect(runs).toHaveLength(MAX_RUNS);
    expect(runs[0]).toEqual(running);
    expect(runs.slice(1).map(({ id }) => id)).toEqual(ended.slice(-(MAX_RUNS - 1)));
    expect(tracker.output(running!.id)).toBeDefined();
    expect(await tracker.startRun({ command: "lint", packages: [], worktree: "/repo" })).toMatch(/still running/);
    expect(await tracker.stopRun(running!.id)).toBeNull();
    expect(stopTree).toHaveBeenCalledWith(501);
  });

  it("keeps a failed check needing attention until it passes, however many other runs follow", async () => {
    const { children, git, tracker } = await ready();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    const failedChecks = () => tracker.current().attention.map(({ id }) => id);
    await tracker.startRun({ command: "lint", packages: [], worktree: "/wt" });
    children.at(-1)!.exit(1);
    for (let index = 0; index < MAX_RUNS + 2; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time in a worktree
      await tracker.startRun({ command: "test", packages: [], worktree: "/wt" });
      children.at(-1)!.exit(0);
    }
    expect(failedChecks()).toEqual(["/wt:run:lint:"]);

    // A run stopped, or still going, says nothing about the code.
    await tracker.startRun({ command: "lint", packages: [], worktree: "/wt" });
    expect(failedChecks()).toEqual(["/wt:run:lint:"]);
    await tracker.stopRun(tracker.current().runs.at(-1)!.id);
    children.at(-1)!.exit(1);
    expect(failedChecks()).toEqual(["/wt:run:lint:"]);

    await tracker.startRun({ command: "lint", packages: [], worktree: "/wt" });
    children.at(-1)!.exit(0);
    expect(failedChecks()).toEqual([]);
  });

  it("clears a failed check once a run of the whole worktree passes, and not the reverse", async () => {
    const { children, tracker } = await ready();
    const failedChecks = () => tracker.current().attention.map(({ id }) => id);
    await tracker.startRun({ command: "test", packages: ["@codenhub/error"], worktree: "/repo" });
    children.at(-1)!.exit(1);
    await tracker.startRun({ command: "test", packages: [], worktree: "/repo" });
    children.at(-1)!.exit(0);
    expect(failedChecks()).toEqual([]);

    await tracker.startRun({ command: "test", packages: [], worktree: "/repo" });
    children.at(-1)!.exit(1);
    await tracker.startRun({ command: "test", packages: ["@codenhub/error"], worktree: "/repo" });
    children.at(-1)!.exit(0);
    expect(failedChecks()).toEqual(["/repo:run:test:"]);
  });

  it("forgets a failed check once its worktree is removed", async () => {
    const { children, git, tracker } = await ready();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    await tracker.startRun({ command: "lint", packages: [], worktree: "/wt" });
    children.at(-1)!.exit(1);

    git.heads.delete("/wt");
    await tracker.refresh();
    await tracker.idle();
    git.heads.set("/wt", "ccc");
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().attention).toEqual([]);
  });

  it("stops a run's whole process tree and marks it stopped", async () => {
    const { children, stopTree, tracker } = await ready();
    await tracker.startRun({ command: "test", packages: [], worktree: "/repo" });
    const [run] = tracker.current().runs;

    expect(await tracker.stopRun(run!.id)).toBeNull();
    expect(stopTree).toHaveBeenCalledWith(501);
    children[0]!.exit(1);
    expect(tracker.current().runs[0]).toEqual(expect.objectContaining({ exitCode: 1, isStopped: true }));
    expect(await tracker.stopRun(run!.id)).toMatch(/already ended/);
    expect(await tracker.stopRun("nope")).toMatch(/no run/);
  });
});

describe("createTracker release readiness", () => {
  async function ready() {
    const context = setup();
    context.readPackages.mockResolvedValue({
      packages: [
        packageInfo(),
        packageInfo({ isPrivate: true, location: "packages/tools", package: "@codenhub/tools" }),
      ],
    });
    await context.tracker.refresh();
    await context.tracker.idle();
    return context;
  }
  const measured = {
    bundler: "rolldown@1.4.0",
    entrypoints: {
      ".": { exports: { attempt: { gzip: 900, minified: 2000 } }, gzip: 450, minified: 1100, sha256: "b" },
    },
  };
  const released = { bundler: "rolldown@1.2.16", entrypoints: { ".": { gzip: 400, minified: 1000, sha256: "a" } } };
  const report = {
    checks: [{ detail: "0.4.0 is not newer than the published 0.4.0", name: "version", status: "blocked" }],
    location: "packages/error",
    next: { stage: "cut", steps: ["cut the next version"] },
    package: "@codenhub/error",
    size: { measured, released, releasedTag: "@codenhub/error@0.4.0" },
    version: "0.4.0",
  };
  const envelope = JSON.stringify({
    command: "release",
    outcome: "failed",
    results: [report],
    schemaVersion: 1,
    selection: [],
  });

  it("runs hub release for a public package, and keeps the report apart from what hub prints besides", async () => {
    const { children, readsEvents, tracker } = await ready();
    readsEvents.mockClear();

    expect(await tracker.startRun({ command: "release", packages: ["@codenhub/error"], worktree: "/repo" })).toBeNull();
    expect(children[0]!.args.slice(1)).toEqual(["release", "@codenhub/error", "--skip-verify", "--json"]);
    expect(readsEvents).not.toHaveBeenCalled();
    children[0]!.print(envelope.slice(0, 40));
    children[0]!.print("Could not fetch release tags from origin\n", "stderr");
    children[0]!.print(envelope.slice(40));
    children[0]!.exit(1);

    const [run] = tracker.current().runs;
    expect(tracker.output(run!.id)?.lines()).toEqual([
      "Could not fetch release tags from origin",
      "The report is on the package's page.",
    ]);
    expect(tracker.current().releases).toEqual([
      {
        error: null,
        package: "@codenhub/error",
        readAt: "2026-12-09T12:00:00.000Z",
        report: {
          checks: report.checks,
          next: report.next,
          releasedTag: "@codenhub/error@0.4.0",
          sizes: {
            ".": {
              now: { gzip: 450, minified: 1100, sha256: "b" },
              released: { gzip: 400, minified: 1000, sha256: "a" },
            },
          },
          version: "0.4.0",
        },
        runId: run!.id,
        worktree: "/repo",
      },
    ]);
    expect(tracker.releaseReport("/repo", "@codenhub/error")).toEqual(report);
  });

  it("records why there is no report, and keeps the last one when a run is stopped", async () => {
    const { children, tracker } = await ready();
    await tracker.startRun({ command: "release", packages: ["@codenhub/error"], worktree: "/repo" });
    children[0]!.print("ok   version\n");
    children[0]!.exit(0);
    expect(tracker.current().releases[0]).toEqual(
      expect.objectContaining({ error: expect.stringMatching(/predates hub release --json/), report: null }),
    );

    await tracker.startRun({ command: "release", packages: ["@codenhub/error"], worktree: "/repo" });
    await tracker.stopRun(tracker.current().runs[1]!.id);
    children[1]!.exit(1);
    expect(tracker.current().releases).toHaveLength(1);
    expect(tracker.current().releases[0]!.runId).toBe(tracker.current().runs[0]!.id);
  });

  it("refuses a private package, the whole worktree, and a second run in the worktree", async () => {
    const { tracker } = await ready();

    expect(await tracker.startRun({ command: "release", packages: ["@codenhub/tools"], worktree: "/repo" })).toMatch(
      /one public package/,
    );
    expect(await tracker.startRun({ command: "release", packages: [], worktree: "/repo" })).toMatch(
      /one public package/,
    );
    expect(
      await tracker.startRun({
        command: "release",
        packages: ["@codenhub/error", "@codenhub/tools"],
        worktree: "/repo",
      }),
    ).toMatch(/one public package/);
    expect(await tracker.startRun({ command: "test", packages: [], worktree: "/repo" })).toBeNull();
    expect(await tracker.startRun({ command: "release", packages: ["@codenhub/error"], worktree: "/repo" })).toMatch(
      /still running/,
    );
  });
});

describe("createTracker opening the editor", () => {
  it("opens a worktree it lists, and refuses any other folder", async () => {
    const { openFolder, tracker } = setup();
    await tracker.refresh();

    expect(await tracker.openInEditor("/repo")).toBeNull();
    expect(await tracker.openInEditor("/elsewhere")).toBe("No worktree here has that path.");
    expect(openFolder.mock.calls).toEqual([["/repo"]]);
  });

  it("passes on why the editor did not start", async () => {
    const { openFolder, tracker } = setup();
    await tracker.refresh();
    openFolder.mockResolvedValueOnce("Zed is not installed here.");

    expect(await tracker.openInEditor("/repo")).toBe("Zed is not installed here.");
  });
});

describe("createTracker starting servers", () => {
  async function ready() {
    const context = setup();
    context.readPackages.mockResolvedValue({ packages: [packageInfo({ environments: ["dev", "debug"] })] });
    await context.tracker.refresh();
    await context.tracker.idle();
    return context;
  }
  const request = { package: "@codenhub/error", script: "dev", worktree: "/repo" };

  it("gives runs and servers IDs no earlier start of the app gave, so an address kept open never names another", async () => {
    const before = (await ready()).tracker;
    const after = (await ready()).tracker;
    await before.startRun({ command: "test", packages: [], worktree: "/repo" });
    await after.startRun({ command: "test", packages: [], worktree: "/repo" });
    expect(after.startServer(request)).toBeNull();

    const [first] = before.current().runs;
    const [second] = after.current().runs;
    expect(first!.id).not.toBe(second!.id);
    // Still fit for an address as they are.
    expect(encodeURIComponent(second!.id)).toBe(second!.id);
    expect(after.current().started[0]!.id).not.toBe(second!.id);
  });

  it("starts an environment through the worktree's own hub, and keeps what it prints", async () => {
    const { children, tracker } = await ready();
    expect(tracker.startServer(request)).toBeNull();

    expect(children).toHaveLength(1);
    expect(children[0]!.cwd).toBe("/repo");
    expect(children[0]!.args.slice(1)).toEqual(["dev", "@codenhub/error"]);
    expect(children[0]!.args[0]).toMatch(/packages[\\/]tools[\\/]src[\\/]cli\.ts$/);
    const [entry] = tracker.current().started;
    expect(entry).toMatchObject({ ...request, exitCode: null, exitedAt: null, isStopped: false });

    children[0]!.print("VITE ready\n");
    expect(tracker.output(entry!.id)?.lines()).toEqual(["VITE ready"]);
  });

  it("records that a server it started was stopped, rather than failed", async () => {
    const { children, listed, tracker } = await ready();
    tracker.startServer(request);
    listed.servers = [
      { ...server(30, [5185]), isRegistered: true, package: "@codenhub/error", script: "dev", worktree: "/repo" },
    ];
    await tracker.refresh({ force: true });
    await tracker.idle();

    expect(await tracker.stopServer(30)).toBeNull();
    children[0]!.exit(1);
    expect(tracker.current().started[0]).toMatchObject({ exitCode: 1, isStopped: true });
  });

  it("offers to stop a server it started again once hub stop fails, rather than showing it stopping", async () => {
    const { listed, stopServer, tracker } = await ready();
    tracker.startServer(request);
    listed.servers = [
      { ...server(30, [5185]), isRegistered: true, package: "@codenhub/error", script: "dev", worktree: "/repo" },
    ];
    await tracker.refresh({ force: true });
    await tracker.idle();
    stopServer.mockResolvedValueOnce("Access is denied.");

    expect(await tracker.stopServer(30)).toBe("Access is denied.");
    expect(tracker.current().started[0]).toMatchObject({ exitedAt: null, isStopped: false });
  });

  it("refuses what the worktree does not hold, and an environment already running", async () => {
    const { listed, spawn, tracker } = await ready();
    expect(tracker.startServer({ ...request, worktree: "/elsewhere" })).toBe("No worktree here has that path.");
    expect(tracker.startServer({ ...request, package: "@codenhub/nope" })).toBe(
      "This worktree's hub does not report @codenhub/nope.",
    );
    expect(tracker.startServer({ ...request, script: "test" })).toBe(
      "@codenhub/error has no test environment in this worktree.",
    );

    listed.servers = [
      { ...server(20, [5185]), isRegistered: true, package: "@codenhub/error", script: "debug", worktree: "/repo/" },
    ];
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(tracker.startServer({ ...request, script: "debug" })).toBe(
      "@codenhub/error › debug already runs in this worktree, as process 20.",
    );

    expect(tracker.startServer(request)).toBeNull();
    expect(tracker.startServer(request)).toBe("@codenhub/error › dev is already starting or running from here.");
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("records how it ended, lists servers again, and lets it start once more", async () => {
    const { children, readServers, tracker } = await ready();
    tracker.startServer(request);
    const calls = readServers.mock.calls.length;
    children[0]!.print("Error: no config");
    children[0]!.exit(1);
    await tracker.idle();

    const [ended] = tracker.current().started;
    expect(ended).toMatchObject({ exitCode: 1, exitedAt: "2026-12-09T12:00:00.000Z" });
    expect(tracker.output(ended!.id)?.lines()).toEqual(["Error: no config"]);
    expect(readServers.mock.calls.length).toBe(calls + 1);

    expect(tracker.startServer(request)).toBeNull();
    expect(tracker.current().started).toHaveLength(1);
    expect(tracker.output(ended!.id)).toBeUndefined();
  });

  it("forgets the servers of a removed worktree and their output, each once it has exited", async () => {
    const { children, git, tracker } = await ready();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    tracker.startServer({ ...request, worktree: "/wt" });
    tracker.startServer({ ...request, script: "debug", worktree: "/wt" });
    tracker.startServer(request);
    const [ended, running, kept] = tracker.current().started;
    children[0]!.exit(0);

    git.heads.delete("/wt");
    await tracker.refresh();
    await tracker.idle();
    expect(tracker.current().started.map(({ id }) => id)).toEqual([running!.id, kept!.id]);
    expect(tracker.output(ended!.id)).toBeUndefined();

    children[1]!.exit(0);
    await tracker.idle();
    expect(tracker.current().started.map(({ id }) => id)).toEqual([kept!.id]);
    expect(tracker.output(running!.id)).toBeUndefined();
    expect(tracker.output(kept!.id)).toBeDefined();
  });

  it("stops every run and server it started that still runs, each with its whole tree, when the app stops", async () => {
    const { children, git, stopTree, stopTreeAndWait, tracker } = await ready();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    tracker.startServer(request);
    tracker.startServer({ ...request, script: "debug" });
    await tracker.startRun({ command: "test", packages: [], worktree: "/repo" });
    await tracker.startRun({ command: "lint", packages: [], worktree: "/wt" });
    children[1]!.exit(0);
    children[3]!.exit(1);
    stopTree.mockClear();

    await tracker.stopAll();

    // Waiting, since the app exits once this resolves, and a kill left on a timer would never be sent.
    expect(stopTreeAndWait.mock.calls.map(([pid]) => pid).sort()).toEqual([501, 503]);
    expect(stopTree).not.toHaveBeenCalled();
  });

  it("starts nothing once the app is stopping, though stopping waits on a process", async () => {
    const { children, git, readsEvents, stopTreeAndWait, tracker } = await ready();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    tracker.startServer(request);
    const help = Promise.withResolvers<boolean>();
    readsEvents.mockReturnValueOnce(help.promise);
    const starting = tracker.startRun({ command: "test", packages: [], worktree: "/wt" });
    const exited = Promise.withResolvers<boolean>();
    stopTreeAndWait.mockReturnValueOnce(exited.promise);

    const stopping = tracker.stopAll();
    expect(tracker.startServer({ ...request, script: "debug" })).toBe("The app is stopping.");
    expect(await tracker.startRun({ command: "lint", packages: [], worktree: "/repo" })).toBe("The app is stopping.");
    help.resolve(true);
    await starting;
    exited.resolve(true);
    await stopping;

    expect(children).toHaveLength(1);
  });

  it("says which process is still running after the app tried to stop it", async () => {
    const { stopTreeAndWait, tracker } = await ready();
    tracker.startServer(request);
    stopTreeAndWait.mockResolvedValueOnce(false);
    const printed = vi.spyOn(console, "error").mockImplementation(() => {});

    await tracker.stopAll();

    expect(printed).toHaveBeenCalledWith("Process 501 is still running; stop it by hand.");
    printed.mockRestore();
  });

  it("stops the rest when one tree cannot be stopped", async () => {
    const { stopTreeAndWait, tracker } = await ready();
    tracker.startServer(request);
    await tracker.startRun({ command: "test", packages: [], worktree: "/repo" });
    stopTreeAndWait.mockRejectedValueOnce(new Error("taskkill failed"));
    const printed = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(tracker.stopAll()).resolves.toBeUndefined();
    expect(stopTreeAndWait).toHaveBeenCalledTimes(2);
    expect(printed).toHaveBeenCalledWith("Could not stop process 502: taskkill failed");
    printed.mockRestore();
  });

  it("lists servers sooner while one it started has no port yet", async () => {
    const { clock, listed, readServers, tracker } = await ready();
    tracker.startServer(request);
    const calls = readServers.mock.calls.length;
    clock.now = new Date(clock.now.getTime() + STARTING_SERVERS_MAX_AGE_MS);
    await tracker.refresh();
    await tracker.idle();
    expect(readServers.mock.calls.length).toBe(calls + 1);

    listed.servers = [
      { ...server(30, [5185]), isRegistered: true, package: "@codenhub/error", script: "dev", worktree: "/repo" },
    ];
    clock.now = new Date(clock.now.getTime() + STARTING_SERVERS_MAX_AGE_MS);
    await tracker.refresh();
    await tracker.idle();
    clock.now = new Date(clock.now.getTime() + STARTING_SERVERS_MAX_AGE_MS);
    await tracker.refresh();
    await tracker.idle();
    expect(readServers.mock.calls.length).toBe(calls + 2);
  });
});

describe("createTracker servers", () => {
  it("lists servers again on request, whatever the list's age", async () => {
    const { readServers, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    await tracker.refreshServers();
    expect(readServers).toHaveBeenCalledTimes(2);
  });

  it("lists servers once at a time, and once more for every request made meanwhile", async () => {
    const { readServers, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    readServers.mockClear();
    let running = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    readServers.mockImplementation(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => releases.push(resolve));
      running -= 1;
      return { results: [] };
    });

    let settled = 0;
    const requests = [tracker.refreshServers(), tracker.refreshServers(), tracker.refreshServers()].map(
      async (request) => {
        await request;
        settled += 1;
      },
    );
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    releases.shift()!();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    // The requests made during the first listing wait for one that started after it.
    await vi.waitFor(() => expect(settled).toBe(1));
    releases.shift()!();
    await Promise.all(requests);
    await tracker.idle();

    expect(readServers).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
  });

  it("lists servers, leaving out the app's own", async () => {
    const { tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    expect(tracker.current().servers).toMatchObject({ error: null, servers: [{ pid: 10 }], unavailable: null });
  });

  it("lists servers again only once the list is old, or when forced", async () => {
    const { clock, readServers, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    await tracker.refresh();
    await tracker.idle();
    expect(readServers).toHaveBeenCalledTimes(1);

    clock.now = new Date(clock.now.getTime() + SERVERS_MAX_AGE_MS);
    await tracker.refresh();
    await tracker.idle();
    expect(readServers).toHaveBeenCalledTimes(2);

    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(readServers).toHaveBeenCalledTimes(3);
  });

  it("names a server's worktree as the worktree list does, however hub spelled it", async () => {
    const { git, listed, tracker } = setup();
    git.heads.set("C:/wt", "bbb");
    // hub may write a drive letter in another case, or backslashes, than git prints.
    const spelled = process.platform === "win32" ? "c:\\WT\\" : "C:\\wt\\";
    listed.servers = [
      { ...server(20, [5185]), worktree: spelled },
      { ...server(21, [5186]), worktree: "/gone" },
    ];
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().servers.servers.map(({ worktree }) => worktree)).toEqual(["C:/wt", "/gone"]);
    expect(tracker.current().attention.map(({ worktree }) => worktree)).toEqual(["/gone"]);
  });

  it("names a server's worktree as the list does once that worktree is listed after the server", async () => {
    const { git, listed, tracker } = setup();
    listed.servers = [{ ...server(20, [5185]), worktree: "/wt/" }];
    await tracker.refresh();
    await tracker.idle();

    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().servers.servers[0]?.worktree).toBe("/wt");
  });

  it("keeps a case it cannot tell apart on Linux and macOS, where paths differ by case", async () => {
    const { listed, tracker } = setup();
    listed.servers = [{ ...server(20, [5185]), worktree: "/REPO" }];
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().servers.servers[0]?.worktree).toBe(process.platform === "win32" ? "/repo" : "/REPO");
  });

  it("stops a listed server and lists again, and refuses one it does not list", async () => {
    const { stopServer, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    expect(await tracker.stopServer(11)).toBe("No server listed here has process ID 11.");
    expect(await tracker.stopServer(10)).toBeNull();
    expect(stopServer).toHaveBeenCalledTimes(1);
    expect(tracker.current().servers.servers).toEqual([]);
  });

  it("says when this hub cannot list servers, and keeps the last list when a listing fails", async () => {
    const { readServers, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    readServers.mockResolvedValueOnce({ error: "`netstat` failed" });
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(tracker.current().servers).toMatchObject({ error: "`netstat` failed", servers: [{ pid: 10 }] });

    readServers.mockResolvedValueOnce({ unavailable: "This hub predates hub servers." });
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(tracker.current().servers).toMatchObject({ servers: [], unavailable: "This hub predates hub servers." });
  });
});

describe("createTracker", () => {
  it("reads git state and then the packages of each worktree", async () => {
    const { readPackages, tracker } = setup();

    await tracker.refresh();
    await tracker.idle();

    expect(readPackages).toHaveBeenCalledTimes(1);
    expect(tracker.current().worktrees).toEqual([
      expect.objectContaining({
        ahead: 1,
        behind: 0,
        isReading: false,
        packages: [packageInfo()],
        packagesReadAt: "2026-12-09T12:00:00.000Z",
        path: "/repo",
      }),
    ]);
  });

  it("reads packages again only where HEAD or the status changed, or when forced", async () => {
    const { git, readPackages, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(1);

    git.statuses.set("/repo", " M README.md\0");
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(2);
    expect(tracker.current().worktrees[0]?.changes).toBe(1);

    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(3);
  });

  it("reads packages again when a file that already has changes is written again", async () => {
    const { git, readPackages, stamps, tracker } = setup();
    git.statuses.set("/repo", " M packages/error/package.json\0");
    stamps.set("/repo/packages/error/package.json", "1000:200");
    await tracker.refresh();
    await tracker.idle();
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(1);

    stamps.set("/repo/packages/error/package.json", "2000:201");
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(2);

    stamps.delete("/repo/packages/error/package.json");
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(3);
  });

  it("reads packages again on the next refresh after a read failed or found dependencies missing", async () => {
    const { readPackages, tracker } = setup();
    readPackages.mockResolvedValueOnce({ unavailable: DEPENDENCIES_MISSING });
    readPackages.mockResolvedValueOnce({ error: "hub info timed out" });
    readPackages.mockResolvedValueOnce({ unavailable: "This worktree has no hub." });
    for (let refresh = 0; refresh < 4; refresh += 1) {
      // oxlint-disable-next-line no-await-in-loop -- refreshes follow one another
      await tracker.refresh();
      // oxlint-disable-next-line no-await-in-loop -- refreshes follow one another
      await tracker.idle();
    }

    // A worktree without hub stays so until its files change, so it is not read again for nothing.
    expect(readPackages).toHaveBeenCalledTimes(3);
  });

  it("reads packages again once an install finishes, which changes nothing git or the watcher sees", async () => {
    const { readPackages, stamps, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    stamps.set("/repo/node_modules/.modules.yaml", "3000:512");
    await tracker.refresh();
    await tracker.idle();

    expect(readPackages).toHaveBeenCalledTimes(2);
  });

  it("reads packages again in every worktree when a release tag is added, listing tags once per refresh", async () => {
    const { git, readPackages, run, tracker } = setup();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(2);

    git.tags += "2222 refs/tags/@codenhub/error@0.4.1\n";
    await tracker.refresh();
    await tracker.idle();

    expect(readPackages).toHaveBeenCalledTimes(4);
    const tagReads = run.mock.calls.filter(([, args]) => args[0] === "for-each-ref" && args.includes("refs/tags"));
    expect(tagReads.map(([, args, cwd]) => [cwd, ...args])).toEqual([
      ["/repo", "for-each-ref", "--format=%(objectname) %(refname)", "refs/tags"],
      ["/repo", "for-each-ref", "--format=%(objectname) %(refname)", "refs/tags"],
    ]);
  });

  it("reads packages where files changed before those queued only because a release tag was added", async () => {
    const { git, readPackages, tracker } = setup();
    for (const path of ["/wt1", "/wt2", "/wt3"]) {
      git.heads.set(path, "bbb");
    }
    await tracker.refresh();
    await tracker.idle();
    readPackages.mockClear();
    let release = (): void => {};
    readPackages.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ packages: [packageInfo()] }))),
    );

    git.tags += "2222 refs/tags/@codenhub/error@0.4.1\n";
    await tracker.refresh();
    git.statuses.set("/wt3", " M a.ts\0");
    await tracker.refresh({ only: new Set(["/wt3"]) });
    git.statuses.set("/wt2", " M a.ts\0");
    git.tags += "3333 refs/tags/@codenhub/error@0.4.2\n";
    await tracker.refresh();
    release();
    await tracker.idle();

    expect(readPackages.mock.calls.map(([path]) => path)).toEqual(["/repo", "/wt3", "/wt2", "/wt1", "/repo"]);
  });

  it("reads git state in a few worktrees at a time, so a full refresh never starts dozens of git processes", async () => {
    const { git, run, tracker } = setup();
    for (let index = 0; index < 12; index += 1) {
      git.heads.set(`/wt${index}`, `head${index}`);
      git.statuses.set(`/wt${index}`, " M a.ts\0");
    }
    const fake = run.getMockImplementation()!;
    const busy = new Map<string, number>();
    let peak = 0;
    run.mockImplementation(async (command, args, cwd) => {
      if (args[0] === "worktree" || args[0] === "for-each-ref") {
        return fake(command, args, cwd);
      }
      busy.set(cwd, (busy.get(cwd) ?? 0) + 1);
      peak = Math.max(peak, busy.size);
      await new Promise((resolve) => setTimeout(resolve, 2));
      const count = busy.get(cwd)! - 1;
      if (count === 0) {
        busy.delete(cwd);
      } else {
        busy.set(cwd, count);
      }
      return fake(command, args, cwd);
    });

    await tracker.refresh();
    await tracker.idle();

    expect(peak).toBe(GIT_READS_AT_ONCE);
    expect(tracker.current().worktrees.filter(({ changes }) => changes === 1)).toHaveLength(12);
  });

  it("reads git state only for the worktrees named, a new one, and one whose HEAD moved", async () => {
    const { git, readPackages, run, tracker } = setup();
    git.heads.set("/wt", "bbb");
    await tracker.refresh();
    await tracker.idle();
    const statusReads = (): string[] =>
      run.mock.calls.filter(([, args]) => args.includes("status")).map(([, , cwd]) => cwd);
    expect(statusReads()).toEqual(["/repo", "/wt"]);

    git.statuses.set("/wt", " M a.ts\0");
    git.statuses.set("/repo", " M b.ts\0");
    await tracker.refresh({ only: new Set(["/wt"]) });
    await tracker.idle();
    expect(statusReads().slice(2)).toEqual(["/wt"]);
    expect(tracker.current().worktrees.map(({ changes }) => changes)).toEqual([0, 1]);

    git.heads.set("/repo", "ccc");
    git.heads.set("/new", "ddd");
    await tracker.refresh({ only: new Set() });
    await tracker.idle();
    expect(statusReads().slice(3)).toEqual(["/repo", "/new"]);
    expect(tracker.current().worktrees.map(({ changes }) => changes)).toEqual([1, 1, 0]);
    expect(readPackages).toHaveBeenCalledTimes(5);
  });

  it("keeps the last packages and records the error when a read fails", async () => {
    const { git, readPackages, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    readPackages.mockResolvedValueOnce({ error: "hub info failed: boom" });
    git.heads.set("/repo", "bbb");
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees[0]).toMatchObject({
      packages: [packageInfo()],
      packagesError: "hub info failed: boom",
    });
    expect(tracker.current().attention[0]).toMatchObject({ severity: "error" });
  });

  it("clears the packages of a worktree that can no longer be read, without an error", async () => {
    const { git, readPackages, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    readPackages.mockResolvedValueOnce({ unavailable: "no hub" });
    git.heads.set("/repo", "bbb");
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees[0]).toMatchObject({
      packages: null,
      packagesError: null,
      packagesUnavailable: "no hub",
    });
    expect(tracker.current().attention).toEqual([]);
  });

  it("drops a worktree that was removed, and tells listeners", async () => {
    const { git, states, tracker } = setup();
    git.heads.set("/wt", "ccc");
    await tracker.refresh();
    await tracker.idle();
    const before = states.length;

    git.heads.delete("/wt");
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees.map(({ path }) => path)).toEqual(["/repo"]);
    expect(states.length).toBeGreaterThan(before);
  });

  it("stays silent when nothing changed", async () => {
    const { states, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    const before = states.length;

    await tracker.refresh();
    await tracker.idle();

    expect(states).toHaveLength(before);
  });

  // An idle app sent its whole state to every tab each time it listed servers, twice.
  it("stays silent when a scheduled read of servers, GitHub, npm, or packages finds nothing new", async () => {
    const { clock, git, readGitHub, readPackages, readRegistry, readServers, states, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    const before = states.length;

    clock.now = new Date(clock.now.getTime() + REGISTRY_MAX_AGE_MS);
    git.tags += "2222 refs/tags/@codenhub/other@1.0.0\n";
    await tracker.refresh();
    await tracker.idle();
    await tracker.refreshServers();

    expect([readServers, readGitHub, readRegistry, readPackages].map((read) => read.mock.calls.length)).toEqual([
      3, 2, 2, 2,
    ]);
    expect(states).toHaveLength(before);
  });

  it("sends what a scheduled read found once it changed, and a read the page asked for as it starts", async () => {
    const { clock, listed, readGitHub, states, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    let before = states.length;
    listed.servers = [server(12, [5190])];
    clock.now = new Date(clock.now.getTime() + SERVERS_MAX_AGE_MS);
    await tracker.refresh();
    await tracker.idle();
    expect(states.slice(before).map(({ servers }) => [servers.isReading, servers.servers.length])).toEqual([
      [false, 1],
    ]);

    before = states.length;
    readGitHub.mockResolvedValueOnce({ issues: [], pullRequests: [] });
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(states.slice(before).some(({ github, servers }) => github.isReading && servers.isReading)).toBe(true);
    expect(states.at(-1)).toMatchObject({ github: { isReading: false }, servers: { isReading: false } });
    expect(states.at(-1)!.worktrees.every(({ isReading }) => !isReading)).toBe(true);
  });

  it("tells listeners when a worktree's distance from main moves, though nothing else did", async () => {
    const { run, states, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();
    const before = states.length;

    const fake = run.getMockImplementation()!;
    run.mockImplementation(async (command, args, cwd) =>
      args[0] === "rev-list" ? ok("2\t1\n") : fake(command, args, cwd),
    );
    await tracker.refresh();
    await tracker.idle();

    expect(states.length).toBeGreaterThan(before);
    expect(tracker.current().worktrees[0]).toMatchObject({ ahead: 1, behind: 2 });
  });

  it("names the packages a branch changes, by the main checkout's folders when its own hub cannot say", async () => {
    const { git, readPackages, tracker } = setup();
    git.heads.set("/wt", "bbb");
    git.diffs.set("/wt", "packages/error/src/index.ts\0README.md\0");
    git.statuses.set("/wt", "?? packages/new/a.ts\0");
    readPackages.mockImplementation(async (path?: unknown) =>
      path === "/wt" ? { unavailable: "This worktree's hub predates hub info." } : { packages: [packageInfo()] },
    );

    await tracker.refresh();
    await tracker.idle();

    const touched = Object.fromEntries(tracker.current().worktrees.map(({ path, touched: names }) => [path, names]));
    expect(touched).toEqual({ "/repo": [], "/wt": ["@codenhub/error"] });
  });

  it("names the packages a branch changes again once main moves, as when the branch is merged and fetched", async () => {
    const { git, readPackages, run, tracker } = setup();
    git.heads.set("/wt", "bbb");
    git.diffs.set("/wt", "packages/error/src/index.ts\0");
    await tracker.refresh();
    await tracker.idle();
    expect(tracker.current().worktrees[1]?.touched).toEqual(["@codenhub/error"]);
    const comparedReads = (): number =>
      run.mock.calls.filter(([, args]) => args[0] === "for-each-ref" && !args.includes("refs/tags")).length;
    expect(comparedReads()).toBe(1);

    // The merge base is now the branch's HEAD: nothing on it differs from main.
    git.diffs.set("/wt", "");
    git.compared = "4444 refs/remotes/origin/main\n";
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees[1]?.touched).toEqual([]);
    expect(comparedReads()).toBe(2);
    // Which files changed moved, not what hub info reads.
    expect(readPackages).toHaveBeenCalledTimes(2);
  });

  it("assigns a branch's files to packages again only when its files or the folders packages live in change", async () => {
    const { git, readPackages, tracker } = setup();
    git.heads.set("/wt", "bbb");
    git.diffs.set("/wt", "packages/error/src/index.ts\0");
    // The branch's own hub cannot say, so the main checkout's folders decide.
    let mainLocation = "packages/error";
    readPackages.mockImplementation(async (path?: unknown) =>
      path === "/wt" ? { unavailable: "no hub" } : { packages: [packageInfo({ location: mainLocation })] },
    );
    await tracker.refresh();
    await tracker.idle();
    vi.mocked(touchedPackages).mockClear();

    // States sent for other reasons, and a refresh where nothing changed, reuse what was assigned.
    tracker.current();
    await tracker.refreshServers();
    await tracker.refresh({ force: false });
    await tracker.idle();
    expect(touchedPackages).not.toHaveBeenCalled();
    expect(tracker.current().worktrees.map(({ touched }) => touched)).toEqual([[], ["@codenhub/error"]]);

    git.statuses.set("/wt", "?? packages/error/b.ts\0");
    await tracker.refresh({ only: new Set(["/wt"]) });
    await tracker.idle();
    expect(vi.mocked(touchedPackages).mock.calls.length).toBeGreaterThan(0);

    vi.mocked(touchedPackages).mockClear();
    mainLocation = "libs/error";
    git.heads.set("/repo", "ccc");
    await tracker.refresh({ only: new Set() });
    await tracker.idle();
    expect(tracker.current().worktrees.map(({ touched }) => touched)).toEqual([[], []]);
  });

  it("reads GitHub on the first refresh, again once it is old, and whenever forced", async () => {
    const { clock, readGitHub, tracker } = setup();

    await tracker.refresh();
    await tracker.idle();
    await tracker.refresh();
    await tracker.idle();
    expect(readGitHub).toHaveBeenCalledTimes(1);

    clock.now = new Date(clock.now.getTime() + GITHUB_MAX_AGE_MS);
    await tracker.refresh();
    await tracker.idle();
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(readGitHub).toHaveBeenCalledTimes(3);
  });

  it("asks npm on the first refresh, again once ten minutes pass, and whenever forced", async () => {
    const { clock, readRegistry, tracker } = setup();

    await tracker.refresh();
    await tracker.idle();
    expect(tracker.current().registry).toMatchObject({ error: null, versions: { "@codenhub/error": "0.4.0" } });
    clock.now = new Date(clock.now.getTime() + REGISTRY_MAX_AGE_MS - 1);
    await tracker.refresh();
    await tracker.idle();
    expect(readRegistry).toHaveBeenCalledTimes(1);

    clock.now = new Date(clock.now.getTime() + 1);
    await tracker.refresh();
    await tracker.idle();
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(readRegistry).toHaveBeenCalledTimes(3);
  });

  it("keeps a version npm did not answer for this time, and says why", async () => {
    const { readRegistry, tracker } = setup();
    await tracker.refresh();
    await tracker.idle();

    readRegistry.mockResolvedValueOnce({ error: "npm did not answer for @codenhub/error.", versions: {} });
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(tracker.current().registry).toMatchObject({
      error: "npm did not answer for @codenhub/error.",
      versions: { "@codenhub/error": "0.4.0" },
    });

    readRegistry.mockResolvedValueOnce({ error: "hub info failed: offline" });
    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(tracker.current().registry).toMatchObject({
      error: "hub info failed: offline",
      versions: { "@codenhub/error": "0.4.0" },
    });
  });

  it("sends each entrypoint's totals to the page, and keeps the whole size record apart", async () => {
    const { readPackages, tracker } = setup();
    const record = {
      bundler: "rolldown@1.4.0",
      entrypoints: { ".": { exports: { fail: { gzip: 40 } }, files: {}, gzip: 100, minified: 300, sha256: "a" } },
    };
    readPackages.mockResolvedValue({ packages: [packageInfo({ size: record })] });
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees[0]!.packages![0]!.size).toEqual({
      bundler: "rolldown@1.4.0",
      entrypoints: { ".": { gzip: 100, minified: 300, sha256: "a" } },
    });
    expect(tracker.sizeRecord("/repo", "@codenhub/error")).toEqual(record);
    expect(tracker.sizeRecord("/repo", "@codenhub/kbd")).toBeUndefined();
  });

  it("keeps each package's unreleased commits apart, and sends the page only their count", async () => {
    const { readPackages, tracker } = setup();
    const commits = [{ date: "2026-12-01T10:00:00+01:00", hash: "abc1234", subject: "fix: x" }];
    const release = { commitsSince: 1, isVersionRaised: false, tag: "@codenhub/error@0.4.0" };
    readPackages.mockResolvedValue({
      packages: [{ ...packageInfo(), release: { ...release, commits } }, packageInfo({ package: "@codenhub/kbd" })],
    });
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees[0]!.packages![0]!.release).toEqual(release);
    expect(tracker.unreleasedCommits("/repo", "@codenhub/error")).toEqual(commits);
    expect(tracker.unreleasedCommits("/repo", "@codenhub/kbd")).toBeUndefined();
    expect(tracker.unreleasedCommits("/elsewhere", "@codenhub/error")).toBeUndefined();
  });

  it("records a package read that throws as an error, and goes on reading", async () => {
    const { git, readPackages, tracker } = setup();
    readPackages.mockRejectedValueOnce(new Error("spawn EMFILE"));
    await tracker.refresh();
    await tracker.idle();

    expect(tracker.current().worktrees[0]).toMatchObject({
      isReading: false,
      packages: null,
      packagesError: "Reading packages failed: spawn EMFILE",
    });

    git.heads.set("/repo", "bbb");
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(2);
    expect(tracker.current().worktrees[0]).toMatchObject({ packages: [packageInfo()], packagesError: null });
  });

  it("records a GitHub, npm, or server read that throws, without failing the refresh", async () => {
    const { readGitHub, readRegistry, readServers, tracker } = setup();
    readGitHub.mockRejectedValueOnce(new Error("gh crashed"));
    readRegistry.mockRejectedValueOnce(new Error("hub crashed"));
    readServers.mockRejectedValueOnce(new Error("netstat crashed"));

    await tracker.refresh();
    await tracker.idle();

    const { github, registry, servers } = tracker.current();
    expect([github, registry, servers]).toEqual([
      expect.objectContaining({ error: "Reading GitHub failed: gh crashed", isReading: false }),
      expect.objectContaining({ error: "Asking npm failed: hub crashed", isReading: false }),
      expect.objectContaining({ error: "Listing servers failed: netstat crashed", isReading: false }),
    ]);
  });

  it("keeps the last issues when a GitHub read fails, and says why", async () => {
    const { readGitHub, tracker } = setup();
    readGitHub.mockResolvedValueOnce({ issues: [], pullRequests: [] });
    readGitHub.mockResolvedValueOnce({ error: "The GitHub CLI is not signed in. Run gh auth login." });

    await tracker.refresh();
    await tracker.idle();
    await tracker.refresh({ force: true });
    await tracker.idle();

    expect(tracker.current().github).toEqual(
      expect.objectContaining({
        error: "The GitHub CLI is not signed in. Run gh auth login.",
        isReading: false,
        issues: [],
      }),
    );
  });
});

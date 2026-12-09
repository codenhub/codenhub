import { describe, expect, it, vi } from "vitest";

import type { AppState, Server } from "../shared/types.ts";
import { packageInfo } from "./fixtures.ts";
import type { GitHubResult } from "./github.ts";
import type { EnvelopeResult, PackagesResult } from "./hub.ts";
import type { RunResult } from "./run.ts";
import { createTracker, GITHUB_MAX_AGE_MS, SERVERS_MAX_AGE_MS } from "./state.ts";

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
  };
  const run = vi.fn(async (_command: string, args: readonly string[], cwd: string) => {
    if (args[0] === "worktree") {
      return ok(
        [...git.heads].map(([path, head]) => `worktree ${path}\nHEAD ${head}\nbranch refs/heads/b\n`).join("\n"),
      );
    }
    if (args[0] === "status") {
      return ok(git.statuses.get(cwd) ?? "");
    }
    if (args[0] === "diff") {
      return ok(git.diffs.get(cwd) ?? "");
    }
    return ok("0\t1\n");
  });
  return { git, run };
}

function setup() {
  const { git, run } = fakeGit();
  const readPackages = vi.fn(async (): Promise<PackagesResult> => ({ packages: [packageInfo()] }));
  const readGitHub = vi.fn(async (): Promise<GitHubResult> => ({ issues: [], pullRequests: [] }));
  const listed = { servers: [server(10, [5185]), server(11, [4300])] };
  const readServers = vi.fn(async (): Promise<EnvelopeResult<Server>> => ({ results: listed.servers }));
  const stopServer = vi.fn(async (_root: string, pid: number): Promise<string | null> => {
    listed.servers = listed.servers.filter((candidate) => candidate.pid !== pid);
    return null;
  });
  const clock = { now: new Date("2026-12-09T12:00:00Z") };
  const tracker = createTracker({
    now: () => clock.now,
    ownPort: 4300,
    readGitHub,
    readPackages,
    readServers,
    root: "/repo",
    run,
    stopServer,
  });
  const states: AppState[] = [];
  tracker.subscribe((state) => states.push(state));
  return { clock, git, readGitHub, readPackages, readServers, states, stopServer, tracker };
}

describe("createTracker servers", () => {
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

    git.statuses.set("/repo", " M README.md\n");
    await tracker.refresh();
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(2);
    expect(tracker.current().worktrees[0]?.changes).toBe(1);

    await tracker.refresh({ force: true });
    await tracker.idle();
    expect(readPackages).toHaveBeenCalledTimes(3);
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

  it("names the packages a branch changes, by the main checkout's folders when its own hub cannot say", async () => {
    const { git, readPackages, tracker } = setup();
    git.heads.set("/wt", "bbb");
    git.diffs.set("/wt", "packages/error/src/index.ts\nREADME.md\n");
    git.statuses.set("/wt", "?? packages/new/a.ts\n");
    readPackages.mockImplementation(async (path?: unknown) =>
      path === "/wt" ? { unavailable: "This worktree's hub predates hub info." } : { packages: [packageInfo()] },
    );

    await tracker.refresh();
    await tracker.idle();

    const touched = Object.fromEntries(tracker.current().worktrees.map(({ path, touched: names }) => [path, names]));
    expect(touched).toEqual({ "/repo": [], "/wt": ["@codenhub/error"] });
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

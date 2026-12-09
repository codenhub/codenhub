import { describe, expect, it, vi } from "vitest";

import type { AppState } from "../shared/types.ts";
import { packageInfo } from "./fixtures.ts";
import type { PackagesResult } from "./hub.ts";
import type { RunResult } from "./run.ts";
import { createTracker } from "./state.ts";

const ok = (stdout: string): RunResult => ({ isSuccess: true, stderr: "", stdout });

/** A fake git whose worktree list, HEADs and statuses a test changes between refreshes. */
function fakeGit() {
  const git = {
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
    return ok("0\t1\n");
  });
  return { git, run };
}

function setup() {
  const { git, run } = fakeGit();
  const readPackages = vi.fn(async (): Promise<PackagesResult> => ({ packages: [packageInfo()] }));
  const tracker = createTracker({ now: () => new Date("2026-12-09T12:00:00Z"), readPackages, root: "/repo", run });
  const states: AppState[] = [];
  tracker.subscribe((state) => states.push(state));
  return { git, readPackages, states, tracker };
}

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
});

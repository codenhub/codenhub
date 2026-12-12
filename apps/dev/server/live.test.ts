import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppState } from "../shared/types.ts";
import { worktree } from "./fixtures.ts";
import {
  createTreeWatcher,
  isWorktreeChange,
  POLL_MS,
  readCommonChange,
  SAFETY_MS,
  SETTLE_MS,
  startLive,
  type FolderWatcher,
} from "./live.ts";

describe("isWorktreeChange", () => {
  it("counts a source file, and a change the watcher did not name", () => {
    expect(isWorktreeChange("packages/error/package.json")).toBe(true);
    expect(isWorktreeChange("README.md")).toBe(true);
    expect(isWorktreeChange(null)).toBe(true);
  });

  it("leaves out dependencies, build output, and the git folder, with either slash", () => {
    expect(isWorktreeChange("node_modules/.pnpm/x/index.js")).toBe(false);
    expect(isWorktreeChange("packages\\error\\dist\\index.js")).toBe(false);
    expect(isWorktreeChange("apps/docs/.astro/types.d.ts")).toBe(false);
    expect(isWorktreeChange(".git")).toBe(false);
    expect(isWorktreeChange(".git/index")).toBe(false);
  });
});

describe("readCommonChange", () => {
  it("tells the servers registry, one linked worktree, the main checkout, and shared refs apart", () => {
    expect(readCommonChange("codenhub/servers/123.json")).toEqual({ kind: "servers" });
    expect(readCommonChange("worktrees\\feature\\HEAD")).toEqual({ kind: "worktree", name: "feature" });
    expect(readCommonChange("HEAD")).toEqual({ kind: "main" });
    expect(readCommonChange("index")).toEqual({ kind: "main" });
    expect(readCommonChange("refs/remotes/origin/main")).toEqual({ kind: "all" });
    expect(readCommonChange("refs/heads/main")).toEqual({ kind: "all" });
    expect(readCommonChange("refs/tags/@codenhub/error@0.4.1")).toEqual({ kind: "all" });
    expect(readCommonChange("packed-refs")).toEqual({ kind: "all" });
    expect(readCommonChange(null)).toEqual({ kind: "all" });
  });

  it("names the branch a change to a branch's ref moves, with either slash", () => {
    expect(readCommonChange("refs/heads/feature")).toEqual({ kind: "branch", name: "feature" });
    expect(readCommonChange("refs\\heads\\feat\\x")).toEqual({ kind: "branch", name: "feat/x" });
  });

  it("leaves out another remote branch, which no worktree is compared with", () => {
    expect(readCommonChange("refs/remotes/origin/feature")).toBeNull();
    expect(readCommonChange("refs/remotes/origin/HEAD")).toBeNull();
  });

  it("leaves out objects, logs, locks, and the rest of the app's own folder", () => {
    expect(readCommonChange("objects/ab/cdef")).toBeNull();
    expect(readCommonChange("logs/HEAD")).toBeNull();
    expect(readCommonChange("index.lock")).toBeNull();
    expect(readCommonChange("worktrees/feature/index.lock")).toBeNull();
    expect(readCommonChange("codenhub/other.json")).toBeNull();
  });

  // A no-op `git fetch` rewrites FETCH_HEAD; reading every worktree for it started dozens of git processes.
  it.each([
    "FETCH_HEAD",
    "ORIG_HEAD",
    "COMMIT_EDITMSG",
    "config",
    "description",
    "hooks/pre-commit",
    "info/exclude",
    "rebase-merge/done",
    "refs/stash",
    "refs/notes/commits",
    "refs",
    "refs/heads",
    "refs/remotes/origin",
    "worktrees",
  ])("leaves out %s, which moves no worktree", (file) => {
    expect(readCommonChange(file)).toBeNull();
  });

  it.each(["refs/tags", "refs/tags/v1", "refs\\tags\\@codenhub\\error@0.4.1"])(
    "reads every worktree for the tag change %s",
    (file) => {
      expect(readCommonChange(file)).toEqual({ kind: "all" });
    },
  );
});

describe("createTreeWatcher", () => {
  it("watches the folder and every folder in it, but those ignored, through Node's own watch", () => {
    const watchFolder = vi.fn(() => ({ on: vi.fn(), close: vi.fn() }));
    const ignore = (file: string): boolean => file === "node_modules";

    createTreeWatcher(watchFolder as never)(
      "/wt",
      () => {},
      () => {},
      ignore,
    );

    expect(watchFolder).toHaveBeenCalledWith("/wt", { ignore, recursive: true }, expect.any(Function));
  });
});

describe("startLive", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup({ failing = [] as string[], commonDir = "/repo/.git" as string | null } = {}) {
    let state = {
      worktrees: [worktree({ path: "/repo" }), worktree({ branch: "feature", isMain: false, path: "/wt/feature" })],
    } as AppState;
    const listeners = new Set<(state: AppState) => void>();
    const tracker = {
      current: () => state,
      refresh: vi.fn(async (_options?: { force?: boolean; only?: ReadonlySet<string> }) => {}),
      refreshServers: vi.fn(async () => {}),
      subscribe: (listener: (state: AppState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const watched = new Map<
      string,
      { change: (file: string | null) => void; fail: (error: Error) => void; ignore: (file: string) => boolean }
    >();
    const closed: string[] = [];
    const watch: FolderWatcher = (path, onChange, onError, ignore) => {
      if (failing.includes(path)) {
        throw new Error("too many watchers");
      }
      watched.set(path, { change: onChange, fail: onError, ignore });
      return { close: () => closed.push(path) };
    };
    const log = vi.fn();
    const exists = vi.fn((_path: string) => true);
    const live = startLive({
      commonDir,
      exists,
      log,
      readGitDir: async (file) => {
        expect(file.replace(/\\/g, "/")).toBe("/repo/.git/worktrees/feature/gitdir");
        return "/wt/feature/.git\n";
      },
      tracker,
      watch,
    });
    return {
      closed,
      exists,
      live,
      log,
      setState: (next: AppState) => {
        state = next;
        listeners.forEach((listener) => listener(next));
      },
      tick: (ms: number) => vi.advanceTimersByTimeAsync(ms),
      tracker,
      watched,
    };
  }

  const only = (call: unknown[] | undefined): string[] | undefined => {
    const options = call?.[0] as { only?: ReadonlySet<string> } | undefined;
    return options?.only === undefined ? undefined : [...options.only];
  };

  it("watches no folder whose changes it leaves out, so Linux never adds a watch for each one", () => {
    const { watched } = setup();
    const worktreeIgnores = watched.get("/wt/feature")!.ignore;
    const commonIgnores = watched.get("/repo/.git")!.ignore;

    expect(
      ["node_modules", "packages/error/node_modules", "packages\\error\\dist", ".git"].map(worktreeIgnores),
    ).toEqual([true, true, true, true]);
    expect(["packages", "packages/error/src", "apps/docs"].map(worktreeIgnores)).toEqual([false, false, false]);
    expect(["objects", "objects/ab", "logs"].map(commonIgnores)).toEqual([true, true, true]);
    expect(["refs", "refs/remotes", "worktrees", "worktrees/feature", "codenhub"].map(commonIgnores)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("reads a worktree once shortly after a burst of changes to its files", async () => {
    const { tick, tracker, watched } = setup();
    watched.get("/wt/feature")!.change("src/a.ts");
    watched.get("/wt/feature")!.change("src/b.ts");
    watched.get("/wt/feature")!.change("node_modules/x.js");
    await tick(SETTLE_MS - 1);
    expect(tracker.refresh).not.toHaveBeenCalled();
    await tick(1);
    expect(tracker.refresh).toHaveBeenCalledTimes(1);
    expect(only(tracker.refresh.mock.calls[0])).toEqual(["/wt/feature"]);
  });

  it("leaves a worktree nested in another's folder to its own watcher", async () => {
    const { setState, tick, tracker, watched } = setup();
    setState({
      worktrees: [
        worktree({ path: "/repo" }),
        worktree({ isMain: false, path: "/repo/.claude/worktrees/agent" }),
        worktree({ isMain: false, path: "/wt/feature" }),
      ],
    } as AppState);
    const main = watched.get("/repo")!;

    expect(
      [".claude/worktrees/agent", ".claude\\worktrees\\agent\\src", ".claude/worktrees/agent/node_modules"].map(
        main.ignore,
      ),
    ).toEqual([true, true, true]);
    expect([".claude", ".claude/worktrees", ".claude/worktrees/agent-2", "src"].map(main.ignore)).toEqual([
      false,
      false,
      false,
      false,
    ]);

    main.change(".claude/worktrees/agent/src/a.ts");
    main.change(".claude\\worktrees\\agent\\src\\b.ts");
    watched.get("/repo/.claude/worktrees/agent")!.change("src/a.ts");
    await tick(SETTLE_MS);
    expect(tracker.refresh.mock.calls.map(only)).toEqual([["/repo/.claude/worktrees/agent"]]);
  });

  it("does not read for a change only to dependencies or build output", async () => {
    const { tick, tracker, watched } = setup();
    watched.get("/repo")!.change("node_modules/x.js");
    watched.get("/repo")!.change("packages/error/dist/index.js");
    await tick(SETTLE_MS);
    expect(tracker.refresh).not.toHaveBeenCalled();
  });

  it("lists servers when hub's registry changes, and reads the worktree git state belongs to", async () => {
    const { tick, tracker, watched } = setup();
    const common = watched.get("/repo/.git")!;
    common.change("codenhub/servers/123.json");
    common.change("worktrees/feature/HEAD");
    common.change("objects/ab/cdef");
    await tick(SETTLE_MS);
    expect(tracker.refreshServers).toHaveBeenCalledTimes(1);
    expect(only(tracker.refresh.mock.calls[0])).toEqual(["/wt/feature"]);

    common.change("HEAD");
    await tick(SETTLE_MS);
    expect(only(tracker.refresh.mock.calls[1])).toEqual(["/repo"]);

    common.change("refs/remotes/origin/main");
    await tick(SETTLE_MS);
    expect(tracker.refresh.mock.calls[2]).toEqual([{}]);
  });

  it("reads only the worktree on a branch whose ref moved, and nothing for a branch no worktree has", async () => {
    const { tick, tracker, watched } = setup();
    const common = watched.get("/repo/.git")!;
    common.change("refs/heads/feature");
    await tick(SETTLE_MS);
    expect(tracker.refresh.mock.calls).toEqual([[{ only: new Set(["/wt/feature"]) }]]);

    common.change("refs/heads/elsewhere");
    await tick(SETTLE_MS);
    expect(tracker.refresh).toHaveBeenCalledTimes(1);
  });

  it("runs a manual refresh after the read under way, forced, and settles once it ran", async () => {
    const { live, tick, tracker, watched } = setup();
    let finishFirst = (): void => {};
    tracker.refresh.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));
    watched.get("/repo")!.change("a.ts");
    await tick(SETTLE_MS);
    expect(tracker.refresh).toHaveBeenCalledTimes(1);

    let isSettled = false;
    const manual = (async () => {
      await live.refresh();
      isSettled = true;
    })();
    await tick(0);
    expect(tracker.refresh).toHaveBeenCalledTimes(1);
    expect(isSettled).toBe(false);

    finishFirst();
    await manual;
    expect(tracker.refresh.mock.calls.at(-1)).toEqual([{ force: true }]);
    expect(tracker.refresh).toHaveBeenCalledTimes(2);
  });

  it("rejects a manual refresh whose read failed", async () => {
    const { live, tracker } = setup();
    tracker.refresh.mockRejectedValueOnce(new Error("git is gone"));

    await expect(live.refresh()).rejects.toThrow("git is gone");
  });

  it("lists worktrees every five seconds, and reads every one each minute", async () => {
    const { tick, tracker } = setup();
    await tick(POLL_MS);
    expect(only(tracker.refresh.mock.calls[0])).toEqual([]);
    await tick(SAFETY_MS - POLL_MS);
    expect(tracker.refresh.mock.calls.at(-1)).toEqual([{}]);
    expect(tracker.refresh).toHaveBeenCalledTimes(SAFETY_MS / POLL_MS);
  });

  it("reads a worktree it cannot watch on every poll, and says so", async () => {
    const { log, tick, tracker, watched } = setup({ failing: ["/wt/feature"] });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Could not watch /wt/feature"));
    await tick(POLL_MS);
    expect(only(tracker.refresh.mock.calls[0])).toEqual(["/wt/feature"]);

    watched.get("/repo")!.fail(new Error("watcher died"));
    await tick(POLL_MS);
    expect(only(tracker.refresh.mock.calls[1])?.sort()).toEqual(["/repo", "/wt/feature"]);
  });

  it("reads every worktree on every poll when it cannot watch the shared git folder", async () => {
    const { tick, tracker } = setup({ commonDir: null });
    await tick(POLL_MS);
    expect(tracker.refresh.mock.calls[0]).toEqual([{}]);
  });

  // On Windows, a recursively watched folder that is deleted floods its watcher with its own absolute path and
  // never errors; kept, it burned a core and missed every change once the folder was added again.
  it.each(["\\\\?\\C:\\wt\\feature", "/wt/feature"])(
    "ends a worktree's watcher that names an absolute path, %s, and watches the folder again while it is listed",
    async (file) => {
      const { closed, tick, tracker, watched } = setup();
      const dead = watched.get("/wt/feature")!;
      watched.delete("/wt/feature");
      dead.change(file);
      dead.change(file);
      expect(closed).toEqual(["/wt/feature"]);

      await tick(POLL_MS);
      expect(watched.has("/wt/feature")).toBe(true);
      expect(only(tracker.refresh.mock.calls[0])).toEqual(["/wt/feature"]);
      watched.get("/wt/feature")!.change("src/a.ts");
      await tick(SETTLE_MS);
      expect(only(tracker.refresh.mock.calls[1])).toEqual(["/wt/feature"]);
    },
  );

  it("ends a worktree's watcher once its folder is gone, though the change it names looks ordinary", async () => {
    const { closed, exists, watched } = setup();
    exists.mockImplementation((path: string) => path !== "/wt/feature");
    watched.get("/wt/feature")!.change("feature");
    expect(closed).toEqual(["/wt/feature"]);
  });

  it("ends the shared git folder's watcher that names an absolute path, and reads every worktree instead", async () => {
    const { closed, log, tick, tracker, watched } = setup();
    watched.get("/repo/.git")!.change("C:\\repo\\.git");
    expect(closed).toEqual(["/repo/.git"]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Stopped watching /repo/.git"));
    await tick(POLL_MS);
    expect(tracker.refresh.mock.calls.at(-1)).toEqual([{}]);
  });

  it("watches worktrees as they come, stops as they go, and stops everything on close", async () => {
    const { closed, live, setState, watched } = setup();
    setState({ worktrees: [worktree({ path: "/repo" }), worktree({ isMain: false, path: "/wt/other" })] } as AppState);
    expect(watched.has("/wt/other")).toBe(true);
    expect(closed).toEqual(["/wt/feature"]);
    live.close();
    expect(closed.sort()).toEqual(["/repo", "/repo/.git", "/wt/feature", "/wt/other"]);
  });
});

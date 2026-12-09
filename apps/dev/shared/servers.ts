import type { Server, StartedServer } from "./types.ts";

/** Compares worktree paths, which git and `hub` may print with a different drive letter case on Windows. */
function isSamePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Whether a listed server is the one the app started: `hub` recorded it for the same worktree,
 * package, and script, and the app's start is still running.
 */
export function isStartedAs(server: Server, started: StartedServer): boolean {
  return (
    started.exitedAt === null &&
    server.isRegistered &&
    server.worktree !== null &&
    isSamePath(server.worktree, started.worktree) &&
    server.package === started.package &&
    server.script === started.script
  );
}

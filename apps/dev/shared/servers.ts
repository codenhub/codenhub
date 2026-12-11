import type { Server, StartedServer } from "./types.ts";

/**
 * Whether a listed server is the one the app started: `hub` recorded it for the same worktree,
 * package, and script, and the app's start is still running. The server tracker names a listed
 * server's worktree as the worktree list does, so the paths compare as they are.
 */
export function isStartedAs(server: Server, started: StartedServer): boolean {
  return (
    started.exitedAt === null &&
    server.isRegistered &&
    server.worktree !== null &&
    server.worktree === started.worktree &&
    server.package === started.package &&
    server.script === started.script
  );
}

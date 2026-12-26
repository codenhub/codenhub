import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Finds the folder where `hub` keeps results every worktree and clone of this user can reuse.
 * @param env Environment, replaced in tests.
 * @returns `codenhub` in the platform's own cache folder.
 */
export function findCacheDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const named = process.platform === "win32" ? env.LOCALAPPDATA : env.XDG_CACHE_HOME;
  if (named !== undefined && named !== "") {
    return join(named, "codenhub");
  }
  return process.platform === "darwin"
    ? join(homedir(), "Library", "Caches", "codenhub")
    : join(homedir(), ".cache", "codenhub");
}

import type { AppState, Worktree } from "./types.ts";

// What changed between two states, for the app, the fake app, and the page, so a small change sends a
// small update rather than the whole state, most of which is every worktree's packages.

/**
 * The parts of the state that changed. `worktrees`, when present, lists every worktree's path in order,
 * and carries whole only the worktrees new or changed; the others are kept from the state it applies to.
 */
export type StatePatch = Partial<Omit<AppState, "worktrees">> & {
  worktrees?: { paths: string[]; changed: Worktree[] };
};

const isSame = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function diffWorktrees(previous: Worktree[], next: Worktree[]): StatePatch["worktrees"] | undefined {
  if (previous === next) {
    return undefined;
  }
  const before = new Map(previous.map((each) => [each.path, each]));
  const changed = next.filter((each) => !isSame(before.get(each.path), each));
  const paths = next.map(({ path }) => path);
  const isReordered = paths.length !== previous.length || paths.some((path, index) => previous[index]!.path !== path);
  return changed.length === 0 && !isReordered ? undefined : { changed, paths };
}

/**
 * What changed from `previous` to `next`: each part whose content differs, and each worktree that does.
 * @returns The patch, or `null` when nothing changed.
 */
export function diffState(previous: AppState, next: AppState): StatePatch | null {
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof AppState)[]) {
    if (key !== "worktrees" && !isSame(previous[key], next[key])) {
      patch[key] = next[key];
    }
  }
  const worktrees = diffWorktrees(previous.worktrees, next.worktrees);
  if (worktrees !== undefined) {
    patch.worktrees = worktrees;
  }
  return Object.keys(patch).length === 0 ? null : (patch as StatePatch);
}

/**
 * The state a patch taken from `state` leads to.
 * @throws When the patch names a worktree it does not carry and the state does not have: it was taken
 *   from another state.
 */
export function applyPatch(state: AppState, patch: StatePatch): AppState {
  const { worktrees, ...parts } = patch;
  if (worktrees === undefined) {
    return { ...state, ...parts };
  }
  const known = new Map(state.worktrees.map((each) => [each.path, each]));
  for (const each of worktrees.changed) {
    known.set(each.path, each);
  }
  const list = worktrees.paths.map((path) => {
    const found = known.get(path);
    if (found === undefined) {
      throw new Error(`The state patch names the worktree ${path}, which it neither carries nor follows.`);
    }
    return found;
  });
  return { ...state, ...parts, worktrees: list };
}

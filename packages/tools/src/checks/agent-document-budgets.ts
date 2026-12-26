import { stat } from "node:fs/promises";
import { resolve } from "node:path";

import { readGit } from "../cache/source-state.ts";

const KIB = 1024;
const ROOT_AGENTS = "AGENTS.md";
const SCOPED_AGENTS_BUDGET = 4 * KIB;

/**
 * Size budgets, in bytes on disk, of the documents every agent reads or is told to read.
 *
 * Paths are repository-relative. Every `AGENTS.md` below the root not named here gets
 * {@link SCOPED_AGENTS_BUDGET}.
 */
export const AGENT_DOCUMENT_BUDGETS: Readonly<Record<string, number>> = {
  [ROOT_AGENTS]: 12 * KIB,
  "CONTRIBUTING.md": 24 * KIB,
  "docs/specs/packages-lifecycle.md": 36 * KIB,
};

/** An agent document larger than its budget. */
export interface OverBudgetDocument {
  /** Repository-relative POSIX path. */
  path: string;
  /** Size of the file on disk, in bytes. */
  size: number;
  /** Budget the size exceeds, in bytes. */
  budget: number;
}

async function sizeOf(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).size;
  } catch {
    return undefined;
  }
}

/**
 * Lists the agent documents larger than their budget.
 *
 * Growth past a budget is for review to notice, not a reason to fail a run, so a
 * missing document is skipped rather than reported, and so are the scoped ones of a
 * workspace outside git.
 * @param root Absolute repository root.
 * @returns Documents over budget, ordered by path.
 */
export async function findOverBudgetAgentDocuments(root: string): Promise<OverBudgetDocument[]> {
  // Git lists them without a walk through the built sites and installed packages of the worktree.
  const scoped = await readGit(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    "**/AGENTS.md",
    // A workspace git does not track, such as an unpacked archive, still has the named ones measured.
  ]).catch(() => []);
  const budgets = new Map<string, number>(scoped.map((path) => [path, SCOPED_AGENTS_BUDGET] as const));
  for (const [path, budget] of Object.entries(AGENT_DOCUMENT_BUDGETS)) {
    budgets.set(path, budget);
  }

  const measured = await Promise.all(
    [...budgets].map(async ([path, budget]) => ({ budget, path, size: await sizeOf(resolve(root, path)) })),
  );
  return measured
    .filter((entry): entry is OverBudgetDocument => entry.size !== undefined && entry.size > entry.budget)
    .toSorted((first, second) => first.path.localeCompare(second.path));
}

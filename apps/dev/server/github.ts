import type { Issue, PullRequest } from "../shared/types.ts";
import type { Runner } from "./run.ts";

/** What one read of GitHub gave: both lists, or why they could not be read. */
export type GitHubResult = { issues: Issue[]; pullRequests: PullRequest[] } | { error: string };

/** How many open items one read asks for. Far above what the repository has open, so nothing is cut off. */
const LIMIT = "500";

const labelNames = (labels: unknown): string[] =>
  Array.isArray(labels)
    ? labels.flatMap((label: unknown) =>
        typeof label === "object" && label !== null && typeof (label as { name?: unknown }).name === "string"
          ? [(label as { name: string }).name]
          : [],
      )
    : [];

/**
 * Parses `gh issue list --json number,title,url,labels,updatedAt`.
 * @throws When the output is not the list `gh` prints.
 */
export function parseIssues(output: string): Issue[] {
  const items = JSON.parse(output) as Record<string, unknown>[];
  if (!Array.isArray(items)) {
    throw new TypeError("gh did not print a list of issues.");
  }
  return items.map((item) => ({
    labels: labelNames(item.labels),
    number: Number(item.number),
    title: String(item.title),
    updatedAt: String(item.updatedAt),
    url: String(item.url),
  }));
}

/**
 * Parses `gh pr list --json number,title,url,labels,headRefName,isDraft,reviewDecision,updatedAt`.
 * @throws When the output is not the list `gh` prints.
 */
export function parsePullRequests(output: string): PullRequest[] {
  const items = JSON.parse(output) as Record<string, unknown>[];
  if (!Array.isArray(items)) {
    throw new TypeError("gh did not print a list of pull requests.");
  }
  return items.map((item) => ({
    branch: String(item.headRefName),
    isDraft: item.isDraft === true,
    labels: labelNames(item.labels),
    number: Number(item.number),
    // gh prints an empty string when the repository requires no review.
    reviewDecision: typeof item.reviewDecision === "string" && item.reviewDecision !== "" ? item.reviewDecision : null,
    title: String(item.title),
    updatedAt: String(item.updatedAt),
    url: String(item.url),
  }));
}

/** Turns a failed `gh` run into one line the page can show. */
function describeFailure(stderr: string): string {
  const first = stderr.trim().split("\n")[0]?.trim() ?? "";
  if (first === "") {
    return "The GitHub CLI did not run. Install gh and sign in with gh auth login.";
  }
  if (/auth login|not logged in/i.test(stderr)) {
    return "The GitHub CLI is not signed in. Run gh auth login.";
  }
  return `The GitHub CLI failed: ${first}`;
}

/**
 * Reads the repository's open issues and pull requests with the GitHub CLI, in `root`, so they
 * come from the repository that checkout tracks and use the maintainer's own sign-in.
 */
export async function readGitHub(root: string, run: Runner): Promise<GitHubResult> {
  const [issues, pulls] = await Promise.all([
    run(
      "gh",
      ["issue", "list", "--state", "open", "--limit", LIMIT, "--json", "number,title,url,labels,updatedAt"],
      root,
    ),
    run(
      "gh",
      [
        "pr",
        "list",
        "--state",
        "open",
        "--limit",
        LIMIT,
        "--json",
        "number,title,url,labels,headRefName,isDraft,reviewDecision,updatedAt",
      ],
      root,
    ),
  ]);
  const failed = [issues, pulls].find(({ isSuccess }) => !isSuccess);
  if (failed !== undefined) {
    return { error: describeFailure(failed.stderr) };
  }
  try {
    return { issues: parseIssues(issues.stdout), pullRequests: parsePullRequests(pulls.stdout) };
  } catch (error) {
    return { error: `The GitHub CLI printed something unexpected: ${(error as Error).message}` };
  }
}

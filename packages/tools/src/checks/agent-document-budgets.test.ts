import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { findOverBudgetAgentDocuments } from "./agent-document-budgets.ts";

const ROOT_BUDGET = 12 * 1024;
const SCOPED_BUDGET = 4 * 1024;

async function createRepository(files: Record<string, number>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "codenhub-agent-budgets-"));
  await Promise.all(
    Object.entries(files).map(async ([path, size]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), "a".repeat(size), "utf8");
    }),
  );
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  await writeFile(join(root, ".gitignore"), "node_modules\n");
  return root;
}

describe("findOverBudgetAgentDocuments", () => {
  it("reports nothing for a document under its budget", async () => {
    const root = await createRepository({ "AGENTS.md": ROOT_BUDGET - 1 });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([]);
  });

  it("reports nothing for a document exactly at its budget", async () => {
    const root = await createRepository({ "AGENTS.md": ROOT_BUDGET });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([]);
  });

  it("reports a document one byte over its budget with its size and budget", async () => {
    const root = await createRepository({ "AGENTS.md": ROOT_BUDGET + 1 });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([
      { budget: ROOT_BUDGET, path: "AGENTS.md", size: ROOT_BUDGET + 1 },
    ]);
  });

  it("holds a scoped AGENTS.md at any depth to the scoped budget", async () => {
    const root = await createRepository({
      ".githooks/AGENTS.md": SCOPED_BUDGET,
      "AGENTS.md": SCOPED_BUDGET + 1,
      "packages/error/AGENTS.md": SCOPED_BUDGET + 1,
    });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([
      { budget: SCOPED_BUDGET, path: "packages/error/AGENTS.md", size: SCOPED_BUDGET + 1 },
    ]);
  });

  it("measures one in a hidden folder", async () => {
    const root = await createRepository({ ".githooks/AGENTS.md": SCOPED_BUDGET + 1 });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([
      { budget: SCOPED_BUDGET, path: ".githooks/AGENTS.md", size: SCOPED_BUDGET + 1 },
    ]);
  });

  it("ignores an AGENTS.md an installed dependency ships", async () => {
    const root = await createRepository({ "node_modules/some-tool/AGENTS.md": SCOPED_BUDGET + 1 });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([]);
  });

  it("holds CONTRIBUTING.md and the lifecycle spec to their own budgets", async () => {
    const root = await createRepository({
      "CONTRIBUTING.md": 24 * 1024 + 1,
      "docs/specs/packages-lifecycle.md": 36 * 1024,
    });

    await expect(findOverBudgetAgentDocuments(root)).resolves.toEqual([
      { budget: 24 * 1024, path: "CONTRIBUTING.md", size: 24 * 1024 + 1 },
    ]);
  });
});

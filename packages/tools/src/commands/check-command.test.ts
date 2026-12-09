import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { buildLlmsFull, listLlmsFullSources } from "../documentation/llms-full.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { createCheckCommand } from "./check-command.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext } from "./definition.ts";

const REGISTER_DIRECTORY = "docs/specs";
const REGISTER_FILE = "docs/specs/packages-exceptions.md";

// Fixtures default to private without documentation metadata; documentation tests opt in explicitly.
function createPackage(name: string, manifest: Record<string, unknown> = {}): WorkspacePackage {
  const unscopedName = name.slice(name.lastIndexOf("/") + 1);
  const location = `packages/${unscopedName}`;
  return {
    directory: join("/repo", location),
    directoryName: unscopedName,
    isPrivate: true,
    location,
    manifest: { ...manifest, private: true },
    name,
    scripts: (manifest.scripts as Record<string, string>) ?? {},
    unscopedName,
    workspaceDependencies: [],
  };
}

/** Chaining a build into `test` is an error finding on any package. */
function createChainedBuildPackage(name: string): WorkspacePackage {
  return createPackage(name, { scripts: { test: "pnpm build && vitest run" } });
}

/** A non-workspace range on a workspace package is a warning finding. */
function createLooseDependencyPackage(name: string, dependency: string): WorkspacePackage {
  return createPackage(name, { dependencies: { [dependency]: "^1.0.0" } });
}

interface RunResult {
  exitCode: number;
  output: string;
}

async function runCheck(
  packages: readonly WorkspacePackage[],
  register?: string,
  flags: readonly string[] = [],
  files: Readonly<Record<string, string>> = {},
): Promise<RunResult> {
  const root = await mkdtemp(join(tmpdir(), "codenhub-check-"));
  if (register !== undefined) {
    await mkdir(join(root, REGISTER_DIRECTORY), { recursive: true });
    await writeFile(join(root, REGISTER_FILE), register, "utf8");
  }
  await Promise.all(
    Object.entries(files).map(async ([path, contents]) => writeFile(join(root, path), contents, "utf8")),
  );

  const lines: string[] = [];
  const context: CommandContext = {
    options: parseArguments(["check", ...flags]).options,
    passthrough: [],
    reporter: createReporter({ useColor: false, write: (line) => lines.push(line), writeError: () => {} }),
    selection: {
      isImplicit: true,
      targets: packages.map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
      unownedPaths: [],
    },
    tokens: [],
    workspace: { packages, root },
  };

  return { exitCode: await createCheckCommand().run(context), output: lines.join("\n") };
}

function createWaiver(name: string, codes: readonly string[]): string {
  const bypassed = codes.map((code) => `\`${code}\``).join(", ");
  return [`## \`${name}\`: documented reason`, "", `- **Checks bypassed:** ${bypassed}.`].join("\n");
}

/**
 * Runs the report a check prints when its selection matched no package.
 * @param files Repository files to create, by repository-relative path.
 * @param flags Extra arguments passed to the command line.
 * @returns Captured output.
 */
async function reportUnselected(
  files: Readonly<Record<string, string>>,
  flags: readonly string[] = [],
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "codenhub-check-"));
  await Promise.all(
    Object.entries(files).map(async ([path, contents]) => writeFile(join(root, path), contents, "utf8")),
  );
  const lines: string[] = [];
  await createCheckCommand().reportUnselected?.({
    options: parseArguments(["check", ...flags]).options,
    passthrough: [],
    reporter: createReporter({ useColor: false, write: (line) => lines.push(line), writeError: () => {} }),
    selection: { isImplicit: true, targets: [], unownedPaths: [] },
    tokens: [],
    workspace: { packages: [], root },
  });
  return lines.join("\n");
}

describe("hub check", () => {
  it("passes a compliant package", async () => {
    const result = await runCheck([createPackage("@codenhub/tools")], undefined, ["--verbose"]);

    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).toContain("PASS");
  });

  it("reports a compliant package as a count rather than a table", async () => {
    const result = await runCheck([createPackage("@codenhub/tools")]);

    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).toContain("1 passed");
    expect(result.output).not.toContain("PASS");
  });

  it("fails the run when a package has an error finding", async () => {
    const result = await runCheck([createChainedBuildPackage("@codenhub/error")]);

    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(result.output).toContain("scripts/build-chain");
  });

  it("keeps the run passing when only warnings are found", async () => {
    const result = await runCheck([
      createLooseDependencyPackage("@codenhub/error", "@codenhub/theme"),
      createPackage("@codenhub/theme"),
    ]);

    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).toContain("dependencies/workspace-range");
    expect(result.output).toContain("WARN");
  });

  it("inspects every package rather than stopping at the first failure", async () => {
    const result = await runCheck([
      createChainedBuildPackage("@codenhub/error"),
      createChainedBuildPackage("@codenhub/kbd"),
    ]);

    expect(result.output).toContain("@codenhub/error");
    expect(result.output).toContain("@codenhub/kbd");
  });

  it("suppresses a finding waived by the exception register", async () => {
    const result = await runCheck(
      [createChainedBuildPackage("@codenhub/error")],
      createWaiver("@codenhub/error", ["scripts/build-chain"]),
      ["--verbose"],
    );

    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).not.toContain("scripts/build-chain:");
    expect(result.output).toContain("1 waived");
  });

  it("waives a finding only for the package the register names", async () => {
    const result = await runCheck(
      [createChainedBuildPackage("@codenhub/error"), createChainedBuildPackage("@codenhub/kbd")],
      createWaiver("@codenhub/error", ["scripts/build-chain"]),
    );

    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(result.output).toContain("scripts/build-chain");
  });

  it("waives the registered undocumented-export rule through the exception register", async () => {
    const pkg = createPackage("@codenhub/example", {
      name: "@codenhub/example",
      // Experimental, so the fixture owes no translations.
      codenhub: { label: "Example", status: "experimental", docs: {} },
      exports: { ".": { types: "./dist/index.d.ts" } },
    });
    pkg.directory = await mkdtemp(join(tmpdir(), "codenhub-check-export-"));
    await mkdir(join(pkg.directory, "dist"));
    await writeFile(join(pkg.directory, "dist/index.d.ts"), "export declare const value: string;");
    await mkdir(join(pkg.directory, "docs"));
    await Promise.all(
      Object.entries({
        "README.md": "# @codenhub/example\n\n> **Experimental:** the API may change.\n\n[Docs](docs/index.md)\n",
        "docs/index.md": "---\ntitle: Example\n---\n\n# Example\n",
        "llms.txt": "# @codenhub/example\n\n> Example package.\n\n## Docs\n\n- [Index](docs/index.md): Entrypoint.\n",
      }).map(([path, contents]) => writeFile(join(pkg.directory, path), contents)),
    );
    await writeFile(
      join(pkg.directory, "llms-full.txt"),
      await buildLlmsFull(pkg.directory, await listLlmsFullSources(pkg.directory)),
    );
    const before = await runCheck([pkg], undefined, ["--json"]);
    expect(before.exitCode).toBe(EXIT_FAILURE);
    expect(JSON.parse(before.output).results[0].findings).toEqual([
      expect.objectContaining({ code: "undocumented-export/missing-jsdoc", severity: "error" }),
    ]);
    const after = await runCheck([pkg], createWaiver(pkg.name, ["undocumented-export/missing-jsdoc"]), ["--json"]);
    const report = JSON.parse(after.output).results[0];
    expect(after.exitCode).toBe(EXIT_SUCCESS);
    expect(
      report.findings.some((finding: { code: string }) => finding.code === "undocumented-export/missing-jsdoc"),
    ).toBe(false);
    expect(report.waived).toBe(1);
    expect(report.unusedWaivers).toEqual([]);
    await writeFile(
      join(pkg.directory, "dist/index.d.ts"),
      "/** Default value. */\nexport declare const value: string;",
    );
    const documented = await runCheck([pkg], undefined, ["--json"]);
    expect(documented.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(documented.output).results[0].findings).toEqual([]);
  });

  it("reports a waived code that suppresses nothing", async () => {
    const result = await runCheck(
      [createChainedBuildPackage("@codenhub/error")],
      createWaiver("@codenhub/error", ["scripts/build-chain", "scripts/buld-chain"]),
    );

    expect(result.output).toContain("Exception register");
    expect(result.output).toContain("waives nothing: scripts/buld-chain");
  });

  it("reports a register entry naming a package outside the workspace", async () => {
    const result = await runCheck(
      [createPackage("@codenhub/error")],
      createWaiver("@codenhub/gone", ["scripts/build-chain"]),
    );

    expect(result.output).toContain("@codenhub/gone");
    expect(result.output).toContain("no workspace package has this name");
  });

  it("reports a bypass under an unbackticked heading instead of waiving the previous package", async () => {
    const register = [
      createWaiver("@codenhub/error", ["metadata/license"]),
      "",
      "## Store package",
      "",
      "- **Checks bypassed:** `readme/status`.",
    ].join("\n");
    const result = await runCheck([createPackage("@codenhub/error")], register);

    expect(result.output).not.toContain("readme/status");
    expect(result.output).toContain("Store package");
    expect(result.output).toContain("no workspace package has this name");
  });

  it("keeps a dead waiver from failing the run", async () => {
    const result = await runCheck(
      [createPackage("@codenhub/error")],
      createWaiver("@codenhub/error", ["scripts/buld-chain"]),
    );

    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("stays quiet about the register when every waiver is used", async () => {
    const result = await runCheck(
      [createChainedBuildPackage("@codenhub/error")],
      createWaiver("@codenhub/error", ["scripts/build-chain"]),
    );

    expect(result.output).not.toContain("Exception register");
  });

  it("warns about an agent document over its budget without failing the run", async () => {
    const result = await runCheck([createPackage("@codenhub/error")], undefined, [], {
      "AGENTS.md": "a".repeat(12 * 1024 + 1),
    });

    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).toContain("Agent document budgets");
    expect(result.output).toContain("AGENTS.md");
    expect(result.output).toContain("12289 bytes (12 KiB), over its 12 KiB budget (12288 bytes)");
  });

  it("keeps an over-budget agent document out of the JSON report", async () => {
    const result = await runCheck([createPackage("@codenhub/error")], undefined, ["--json"], {
      "AGENTS.md": "a".repeat(12 * 1024 + 1),
    });

    expect(JSON.parse(result.output).results).toEqual([
      { findings: [], package: "@codenhub/error", unusedWaivers: [], waived: 0 },
    ]);
  });

  it("warns about an agent document over its budget when the selection matched no package", async () => {
    const result = await reportUnselected({ "AGENTS.md": "a".repeat(12 * 1024 + 1) });

    expect(result).toContain("Agent document budgets");
    expect(result).toContain("12289 bytes (12 KiB), over its 12 KiB budget (12288 bytes)");
  });

  it("prints nothing for a selection that matched no package when every agent document is within budget", async () => {
    await expect(reportUnselected({ "AGENTS.md": "a".repeat(12 * 1024) })).resolves.toBe("");
  });

  it("keeps the budget warning out of JSON output when the selection matched no package", async () => {
    await expect(reportUnselected({ "AGENTS.md": "a".repeat(12 * 1024 + 1) }, ["--json"])).resolves.toBe("");
  });

  it("emits findings and waivers as JSON on request", async () => {
    const root = await mkdtemp(join(tmpdir(), "codenhub-check-"));
    const packages = [createChainedBuildPackage("@codenhub/error")];
    const lines: string[] = [];
    const context: CommandContext = {
      options: parseArguments(["check", "--json"]).options,
      passthrough: [],
      reporter: createReporter({ useColor: false, write: (line) => lines.push(line), writeError: () => {} }),
      selection: {
        isImplicit: true,
        targets: packages.map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
        unownedPaths: [],
      },
      tokens: [],
      workspace: { packages, root },
    };

    await createCheckCommand().run(context);

    expect(JSON.parse(lines.join("\n")).results).toEqual([
      {
        findings: [
          {
            code: "scripts/build-chain",
            location: "package.json",
            message: expect.stringContaining("must not chain a build"),
            severity: "error",
          },
        ],
        package: "@codenhub/error",
        unusedWaivers: [],
        waived: 0,
      },
    ]);
  });
});

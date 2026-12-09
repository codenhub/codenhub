import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { PackageInfoSources } from "../workspace/package-info.ts";
import { EXIT_FAILURE, EXIT_SUCCESS } from "./definition.ts";
import { createInfoCommand } from "./info-command.ts";

const workspacePackage: WorkspacePackage = {
  directory: "/repo/packages/error",
  directoryName: "error",
  isPrivate: false,
  location: "packages/error",
  manifest: { name: "@codenhub/error", version: "0.4.0" },
  name: "@codenhub/error",
  scripts: {},
  unscopedName: "error",
  workspaceDependencies: [],
};

const sources: Partial<Omit<PackageInfoSources, "root">> = {
  git: async (args) =>
    args[0] === "tag"
      ? { isSuccess: true, stdout: "@codenhub/error@0.4.0\n" }
      : { isSuccess: true, stdout: "abc1234\tfix(error): one\n" },
  readSizeFile: async () => undefined,
  readTranslations: async () => ({ stale: [], translationCount: 0, unsourced: [] }),
};

async function run(argv: readonly string[], overrides: typeof sources = {}) {
  const output: string[] = [];
  const parsed = parseArguments(["info", ...argv]);
  const exitCode = await createInfoCommand({ ...sources, ...overrides }).run({
    options: parsed.options,
    passthrough: parsed.passthrough,
    reporter: createReporter({
      useColor: false,
      write: (line) => output.push(line),
      writeError: (line) => output.push(line),
    }),
    selection: { isImplicit: false, targets: [{ package: workspacePackage, paths: [] }], unownedPaths: [] },
    tokens: parsed.tokens,
    workspace: { packages: [workspacePackage], root: "/repo" },
  });
  return { exitCode, output: output.join("\n") };
}

describe("hub info", () => {
  it("says where a package stands in words", async () => {
    const result = await run([]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
    expect(result.output).toContain("1 commit(s) since @codenhub/error@0.4.0, version not raised");
  });

  it("prints the shared envelope with --json", async () => {
    const result = await run(["--json"]);
    expect(JSON.parse(result.output)).toMatchObject({
      command: "info",
      outcome: "passed",
      results: [{ package: "@codenhub/error", release: { commitsSince: 1 } }],
      schemaVersion: 1,
      selection: ["@codenhub/error"],
    });
  });

  it("asks the registry only with --registry", async () => {
    let asked = 0;
    const readRegistry = async () => {
      asked += 1;
      return { version: "0.4.0" };
    };
    await run(["--json"], { readRegistry });
    expect(asked).toBe(0);
    const result = await run(["--json", "--registry"], { readRegistry });
    expect(asked).toBe(1);
    expect(JSON.parse(result.output).results[0].registry).toEqual({ version: "0.4.0" });
  });

  it("fails when a fact could not be read, while still reporting the rest", async () => {
    const result = await run(["--json"], {
      readTranslations: async () => {
        throw new Error("no git");
      },
    });
    expect(result.exitCode).toBe(EXIT_FAILURE);
    expect(JSON.parse(result.output)).toMatchObject({
      outcome: "failed",
      results: [{ errors: ["translations: no git"], release: { commitsSince: 1 } }],
    });
  });
});

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import type * as executeModule from "../process/execute.ts";
import type { CommandSpec, CommandOutcome } from "../process/execute.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { Selection } from "../workspace/select-packages.ts";
import type { CommandContext } from "./definition.ts";
import { createFormatCommand, resolveMarkdownTargets } from "./format-command.ts";

function createPackage(name: string, location: string): WorkspacePackage {
  return {
    directory: `/repo/${location}`,
    directoryName: location.slice(location.lastIndexOf("/") + 1),
    isPrivate: false,
    manifest: {},
    location,
    name,
    scripts: {},
    unscopedName: name,
    workspaceDependencies: [],
  };
}

const formatters = vi.hoisted(() => ({ exitsZero: true, runs: [] as string[] }));

// Stands in for both formatters; everything else, such as Git, runs.
vi.mock("../process/execute.ts", async (importOriginal) => {
  const original = await importOriginal<typeof executeModule>();
  return {
    ...original,
    execute: async (spec: CommandSpec, options: Parameters<typeof original.execute>[1]): Promise<CommandOutcome> => {
      if (spec.command !== "oxfmt" && spec.command !== "prettier") {
        return original.execute(spec, options);
      }
      formatters.runs.push([spec.command, ...spec.args].join(" "));
      const isSuccess = formatters.exitsZero;
      return { didTimeOut: false, durationMs: 1, exitCode: isSuccess ? 0 : 1, isSuccess, output: "" };
    },
  };
});

const error = createPackage("error", "packages/error");

function createContext(selection: Selection, argv: readonly string[], lines: string[]): CommandContext {
  return {
    options: parseArguments(["format", ...argv]).options,
    passthrough: [],
    reporter: createReporter({
      useColor: false,
      write: (line) => lines.push(line),
      writeError: (line) => lines.push(line),
    }),
    selection,
    tokens: [],
    workspace: { packages: [error], root: "/repo" },
  };
}

describe("resolveMarkdownTargets", () => {
  it("shouldCollapseTheWholeRepositoryToOneRecursiveGlob", () => {
    expect(resolveMarkdownTargets(["."])).toEqual(["**/*.md"]);
  });

  it("shouldTurnADirectoryIntoItsMarkdownSubtree", () => {
    expect(resolveMarkdownTargets(["packages/error", "docs"])).toEqual(["packages/error/**/*.md", "docs/**/*.md"]);
  });

  it("shouldKeepAMarkdownFileAsTyped", () => {
    expect(resolveMarkdownTargets(["docs/tooling.md"])).toEqual(["docs/tooling.md"]);
  });

  it("shouldDropAFileThatIsNotMarkdown", () => {
    expect(resolveMarkdownTargets(["packages/error/src/index.ts", "notes.txt"])).toEqual([]);
  });

  it("shouldStripATrailingSlashAndDeDuplicate", () => {
    expect(resolveMarkdownTargets(["docs/", "docs", "docs/index.md"])).toEqual(["docs/**/*.md", "docs/index.md"]);
  });
});

describe("createFormatCommand", () => {
  const implicit: Selection = { isImplicit: true, targets: [{ package: error, paths: [] }], unownedPaths: [] };

  it("shouldCheckWithBothFormattersByDefault", async () => {
    const lines: string[] = [];
    const context = createContext(implicit, ["--dry-run"], lines);

    await expect(createFormatCommand().run(context)).resolves.toBe(0);

    const output = lines.join("\n");
    expect(output).toContain("oxfmt --check --no-error-on-unmatched-pattern .");
    expect(output).toContain("prettier --check --no-error-on-unmatched-pattern --log-level warn **/*.md");
  });

  it("shouldWriteWithBothFormattersUnderFix", async () => {
    const lines: string[] = [];
    const context = createContext(implicit, ["--fix", "--dry-run"], lines);

    await expect(createFormatCommand().run(context)).resolves.toBe(0);

    const output = lines.join("\n");
    expect(output).toContain("oxfmt --no-error-on-unmatched-pattern .");
    expect(output).not.toContain("oxfmt --check");
    expect(output).toContain("prettier --write --no-error-on-unmatched-pattern --log-level warn **/*.md");
  });

  it("shouldRunOxfmtAloneWhenTheSelectionHoldsNoMarkdown", async () => {
    const lines: string[] = [];
    const selection: Selection = {
      isImplicit: false,
      targets: [{ package: error, paths: ["src/index.ts"] }],
      unownedPaths: [],
    };
    const context = createContext(selection, ["--dry-run"], lines);

    await expect(createFormatCommand().run(context)).resolves.toBe(0);

    const output = lines.join("\n");
    expect(output).toContain("oxfmt --check --no-error-on-unmatched-pattern packages/error/src/index.ts");
    expect(output).not.toContain("prettier");
  });
});

describe("Markdown an earlier run found formatted", () => {
  const implicit: Selection = { isImplicit: true, targets: [], unownedPaths: [] };
  let root: string;
  let lines: string[];

  function write(path: string, content: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  /** Runs the command on the repository, and returns the arguments Prettier got, if it ran. */
  async function format(...argv: string[]): Promise<string | undefined> {
    formatters.runs = [];
    lines = [];
    const context = createContext(implicit, argv, lines);
    const exitCode = await createFormatCommand().run({ ...context, workspace: { packages: [], root } });
    expect(exitCode).toBe(formatters.exitsZero ? 0 : 1);
    expect(formatters.runs[0]).toMatch(/^oxfmt /);
    return formatters.runs[1]?.replace(/^prettier (\S+) --no-error-on-unmatched-pattern --log-level warn /, "$1 ");
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "hub-format-"));
    formatters.exitsZero = true;
    vi.stubEnv("CI", undefined);
    for (const variable of ["XDG_CACHE_HOME", "LOCALAPPDATA", "HOME"]) {
      vi.stubEnv(variable, join(root, ".cache-home"));
    }
    write(".gitignore", "node_modules\n.cache-home\n");
    write("node_modules/prettier/package.json", '{"version":"3.0.0"}');
    write("README.md", "readme");
    write("docs/guide.md", "guide");
    execFileSync("git", ["init", "--quiet"], { cwd: root });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { force: true, recursive: true });
  });

  it("shouldHandPrettierOnlyWhatChanged", async () => {
    await expect(format()).resolves.toBe("--check README.md docs/guide.md");
    await expect(format()).resolves.toBeUndefined();
    expect(lines.join("\n")).toContain("2 Markdown file(s) unchanged since they were found formatted");
    write("docs/guide.md", "changed");

    await expect(format("--fix")).resolves.toBe("--write docs/guide.md");
    await expect(format()).resolves.toBeUndefined();
  });

  it("shouldCheckEveryFileAgainAfterAFailureAndWithFresh", async () => {
    formatters.exitsZero = false;
    await format();
    await expect(format()).resolves.toBe("--check README.md docs/guide.md");
    formatters.exitsZero = true;
    await format();

    await expect(format("--fresh")).resolves.toBe("--check README.md docs/guide.md");
  });

  it("shouldNameTheGlobsWhenTheFilesDoNotFitACommandLine", async () => {
    for (let index = 0; index < 120; index += 1) {
      write(`docs/${String(index).padStart(200, "0")}.md`, "long");
    }

    await expect(format()).resolves.toBe("--check **/*.md");
    await expect(format()).resolves.toBeUndefined();
  });

  it("shouldCheckEveryFileWhenItCannotTellWhatChanged", async () => {
    rmSync(join(root, "node_modules"), { recursive: true });

    await expect(format()).resolves.toBe("--check **/*.md");
    expect(lines.join("\n")).toContain("Could not tell which Markdown files changed");
  });
});

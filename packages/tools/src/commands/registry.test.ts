import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { CommandContext, CommandDefinition } from "./definition.ts";
import { listCommands, loadCommand, resolveCommand } from "./registry.ts";

function fixturePackage(name: string, scripts: Record<string, string>): WorkspacePackage {
  return {
    directory: process.cwd(),
    directoryName: name,
    isPrivate: true,
    location: `packages/${name}`,
    manifest: {},
    name: `@fixture/${name}`,
    scripts,
    unscopedName: name,
    workspaceDependencies: [],
  };
}

function fixtureContext(
  packages: WorkspacePackage[],
  selected: WorkspacePackage[],
): { context: CommandContext; stderr: string[] } {
  const stderr: string[] = [];
  const context: CommandContext = {
    options: parseArguments([]).options,
    passthrough: [],
    reporter: createReporter({
      useColor: false,
      write: () => undefined,
      writeError: (message) => stderr.push(message),
    }),
    selection: {
      isImplicit: false,
      targets: selected.map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
      unownedPaths: [],
    },
    tokens: [],
    workspace: { packages, root: process.cwd() },
  };
  return { context, stderr };
}

describe("resolveCommand", () => {
  it("shouldRunLongRunningFallbackScriptsWithoutTheDefaultTimeout", async () => {
    const workspacePackage: WorkspacePackage = {
      directory: process.cwd(),
      directoryName: "example",
      isPrivate: true,
      location: "packages/example",
      manifest: {},
      name: "@fixture/example",
      scripts: { dev: `"${process.execPath}" -e "setTimeout(() => {}, 50)"` },
      unscopedName: "example",
      workspaceDependencies: [],
    };
    const context: CommandContext = {
      options: parseArguments(["dev", "--timeout=0.001"]).options,
      passthrough: [],
      reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
      selection: { isImplicit: false, targets: [{ package: workspacePackage, paths: [] }], unownedPaths: [] },
      tokens: [],
      workspace: { packages: [workspacePackage], root: process.cwd() },
    };

    await expect(resolveCommand("dev").run(context)).resolves.toBe(0);
  });

  it("shouldServeDevUiLikeDevBuildingOnlyWhatItImportsWithoutTheDefaultTimeout", async () => {
    const library = fixturePackage("library", { build: "echo library-build" });
    const app: WorkspacePackage = {
      ...fixturePackage("app", {
        build: "echo app-build",
        "dev:ui": `"${process.execPath}" -e "setTimeout(() => {}, 50)"`,
      }),
      workspaceDependencies: [library.name],
    };
    const output: string[] = [];
    const dryRun = fixtureContext([library, app], [app]).context;
    dryRun.options = parseArguments(["dev:ui", "--dry-run"]).options;
    dryRun.reporter = createReporter({
      useColor: false,
      write: (line) => output.push(line),
      writeError: () => undefined,
    });

    await expect(resolveCommand("dev:ui").run(dryRun)).resolves.toBe(0);
    expect(output.join("\n")).toContain("library-build");
    expect(output.join("\n")).not.toContain("app-build");

    const run = fixtureContext([library, app], [app]).context;
    run.options = parseArguments(["dev:ui", "--timeout=0.001", "--no-build"]).options;
    await expect(resolveCommand("dev:ui").run(run)).resolves.toBe(0);
  });

  it.each(["dev:ui", "debug", "demo", "preview"])("shouldSyncBrandAssetsBefore%sAsDevDoes", async (script) => {
    const root = await mkdtemp(join(tmpdir(), "codenhub-registry-"));
    try {
      await mkdir(join(root, "node_modules", ".bin"), { recursive: true });
      await writeFile(join(root, "node_modules", ".bin", process.platform === "win32" ? "hub.CMD" : "hub"), "");
      const app: WorkspacePackage = {
        ...fixturePackage("app", { [script]: "serve" }),
        directory: root,
        manifest: { codenhub: { assets: [{ from: "favicon/favicon.ico", to: "public/favicon.ico" }] } },
      };
      const output: string[] = [];
      const { context } = fixtureContext([app], [app]);
      context.workspace = { packages: [app], root };
      context.options = parseArguments([script, "--dry-run"]).options;
      context.reporter = createReporter({
        useColor: false,
        write: (line) => output.push(line),
        writeError: () => undefined,
      });

      await expect(resolveCommand(script).run(context)).resolves.toBe(0);
      expect(output.join("\n")).toMatch(/hub(\.CMD)?"? assets/);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("shouldFailAnUnknownNameThatNoWorkspacePackageDefines", async () => {
    const built = fixturePackage("built", { build: "tsc" });
    const { context, stderr } = fixtureContext([built], [built]);

    await expect(resolveCommand("verfiy").run(context)).resolves.toBe(1);
    expect(stderr.join("\n")).toMatch(/error Unknown command "verfiy": no workspace package defines a "verfiy" script/);
  });

  it("shouldStillWarnWhenOnlyUnselectedPackagesDefineTheScript", async () => {
    const debuggable = fixturePackage("debuggable", { debug: "tsx watch" });
    const plain = fixturePackage("plain", { build: "tsc" });
    const { context, stderr } = fixtureContext([debuggable, plain], [plain]);

    await expect(resolveCommand("debug").run(context)).resolves.toBe(0);
    expect(stderr.join("\n")).toMatch(/warn No selected package defines a "debug" script/);
  });

  it("shouldKeepTheWarningForDedicatedCommandsBuiltFromScripts", async () => {
    const built = fixturePackage("built", { build: "tsc" });
    const { context, stderr } = fixtureContext([built], [built]);

    await expect(resolveCommand("status:npm").run(context)).resolves.toBe(0);
    expect(stderr.join("\n")).toMatch(/warn No selected package defines a "status:npm" script/);
  });
});

describe("listCommands", () => {
  it.each(listCommands().map(({ name }) => name))("shouldDescribe%sAsItsModuleDoes", async (name) => {
    const listed = listCommands().find((command) => command.name === name)!;
    const loaded = await loadCommand(name);
    const describe = ({ name, selectsPackages, summary, supportsEvents, supportsJson, usage }: CommandDefinition) => ({
      name,
      selectsPackages,
      summary,
      supportsEvents,
      supportsJson,
      usage,
    });

    expect(loaded).toBeDefined();
    expect(describe(listed)).toEqual(describe(loaded!));
  });
});

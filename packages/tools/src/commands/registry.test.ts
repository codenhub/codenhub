import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

describe("the machine lock", () => {
  let root: string;
  let lock: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "hub-machine-lock-"));
    lock = join(root, "codenhub", "machine-lock.json");
    await mkdir(join(root, "codenhub"));
    // The lock is in the system's temporary folder, and this suite may itself run under a held one.
    for (const variable of ["TMPDIR", "TEMP", "TMP"]) {
      vi.stubEnv(variable, root);
    }
    vi.stubEnv("CODENHUB_MACHINE_LOCK", undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  });

  // A package whose scripts each write down the lock and the holder `hub` names to them.
  async function probePackage(scripts: readonly string[]): Promise<WorkspacePackage> {
    const probe = join(root, "probe.mjs");
    await writeFile(
      probe,
      [
        'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
        `const lock = ${JSON.stringify(lock)};`,
        "const seen = {",
        "  env: process.env.CODENHUB_MACHINE_LOCK ?? null,",
        '  lock: existsSync(lock) ? JSON.parse(readFileSync(lock, "utf8")) : null,',
        "};",
        `writeFileSync(${JSON.stringify(root)} + "/seen-" + process.argv[2], JSON.stringify(seen));`,
      ].join("\n"),
    );
    return {
      ...fixturePackage(
        "example",
        Object.fromEntries(
          scripts.map((script) => [script, `"${process.execPath}" "${probe}" ${script.replaceAll(":", "-")}`]),
        ),
      ),
      directory: root,
    };
  }

  async function readSeen(
    script: string,
  ): Promise<{ env: string | null; lock: { command: string; pid: number; startedAt: string } }> {
    return JSON.parse(await readFile(join(root, `seen-${script.replaceAll(":", "-")}`), "utf8"));
  }

  function rootedContext(workspacePackage: WorkspacePackage): CommandContext {
    const { context } = fixtureContext([workspacePackage], [workspacePackage]);
    context.workspace = { packages: [workspacePackage], root };
    return context;
  }

  it.each(["test", "test:coverage", "typecheck", "check"])(
    "makes %s wait for a run in another checkout, saying which",
    async (name) => {
      const holder = {
        command: "hub test in /other",
        pid: process.pid,
        startedAt: new Date().toISOString(),
        version: 1,
      };
      await writeFile(lock, JSON.stringify(holder));
      const notices: string[] = [];
      vi.spyOn(process.stderr, "write").mockImplementation((chunk) => notices.push(String(chunk)) > 0);
      let hasEnded = false;
      const context = rootedContext(await probePackage([name]));
      const run = (async () => {
        const exitCode = await resolveCommand(name).run(context);
        hasEnded = true;
        return exitCode;
      })();

      await vi.waitFor(() => expect(notices).not.toEqual([]), { timeout: 10_000 });
      expect(notices).toEqual([
        `Waiting for tests, type checking, or compliance checks another run started on this machine to finish: pid ${process.pid}, \`hub test in /other\`.\n`,
      ]);
      expect(hasEnded).toBe(false);
      expect(existsSync(join(root, `seen-${name.replaceAll(":", "-")}`))).toBe(false);

      await rm(lock);
      await expect(run).resolves.toBe(0);
      expect(existsSync(lock)).toBe(false);
    },
  );

  it.each(["test", "test:coverage", "typecheck"])(
    "names the holder to what %s starts, so a hub it runs does not wait on its own parent",
    async (name) => {
      await expect(resolveCommand(name).run(rootedContext(await probePackage([name])))).resolves.toBe(0);

      const { env, lock: held } = await readSeen(name);
      expect(held.pid).toBe(process.pid);
      expect(env).toBe(`${held.pid}@${held.startedAt}`);
      expect(existsSync(lock)).toBe(false);
    },
  );

  it.each(["test", "typecheck"])("builds before %s without holding the lock", async (name) => {
    await expect(resolveCommand(name).run(rootedContext(await probePackage(["build", name])))).resolves.toBe(0);

    await expect(readSeen("build")).resolves.toEqual({ env: null, lock: null });
  });

  it.each(["build", "test:browser", "test:watch"])("lets %s run beside the run that holds it", async (name) => {
    const holder = { command: "hub test in /other", pid: process.pid, startedAt: new Date().toISOString(), version: 1 };
    await writeFile(lock, JSON.stringify(holder));

    await expect(resolveCommand(name).run(rootedContext(await probePackage([name])))).resolves.toBe(0);
    expect(JSON.parse(await readFile(lock, "utf8"))).toEqual(holder);
  });

  it("names the checkout that holds it", async () => {
    await expect(resolveCommand("test").run(rootedContext(await probePackage(["test"])))).resolves.toBe(0);

    expect((await readSeen("test")).lock.command).toMatch(/^hub /);
    expect((await readSeen("test")).lock.command.endsWith(` in ${root}`)).toBe(true);
  });
});

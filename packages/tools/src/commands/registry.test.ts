import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { currentMachine, TEST_WORKER_POOL } from "../process/worker-budget.ts";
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

describe("the share of the machine", () => {
  let root: string;
  let file: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "hub-machine-slots-"));
    file = join(root, "codenhub", "machine-slots.json");
    await mkdir(join(root, "codenhub"));
    // The claims are in the system's temporary folder, and this suite may itself run under a run that holds some.
    for (const variable of ["TMPDIR", "TEMP", "TMP"]) {
      vi.stubEnv(variable, root);
    }
    vi.stubEnv("CODENHUB_MACHINE_SLOTS", undefined);
    vi.stubEnv("VITEST_MAX_WORKERS", undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  });

  interface Seen {
    claims: { command: string; held: number; pid: number; startedAt: string }[];
    holder: string | null;
    workers: string | null;
  }

  // A package whose scripts each write down the claims and what `hub` hands them.
  async function probePackage(scripts: readonly string[]): Promise<WorkspacePackage> {
    const probe = join(root, "probe.mjs");
    await writeFile(
      probe,
      [
        'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
        `const file = ${JSON.stringify(file)};`,
        "const seen = {",
        '  claims: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).claims : [],',
        "  holder: process.env.CODENHUB_MACHINE_SLOTS ?? null,",
        "  workers: process.env.VITEST_MAX_WORKERS ?? null,",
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

  async function readSeen(script: string): Promise<Seen> {
    return JSON.parse(await readFile(join(root, `seen-${script.replaceAll(":", "-")}`), "utf8"));
  }

  function rootedContext(workspacePackage: WorkspacePackage): CommandContext {
    const { context } = fixtureContext([workspacePackage], [workspacePackage]);
    context.workspace = { packages: [workspacePackage], root };
    return context;
  }

  // The parent of this process stands in for another run: it is alive, and not this one.
  async function occupy(held: number): Promise<void> {
    const claim = {
      command: "hub test in /other",
      held,
      id: 1,
      pid: process.ppid,
      startedAt: new Date().toISOString(),
      wanted: held,
    };
    await writeFile(file, JSON.stringify({ claims: [claim], version: 1 }));
  }

  it.each(["test", "test:coverage", "typecheck", "check"])(
    "makes %s wait for a run in another checkout, saying which",
    async (name) => {
      await occupy(1000);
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
        `Waiting for a share of this machine, in use by pid ${process.ppid}, \`hub test in /other\`.\n`,
      ]);
      expect(hasEnded).toBe(false);
      expect(existsSync(join(root, `seen-${name.replaceAll(":", "-")}`))).toBe(false);

      await rm(file);
      await expect(run).resolves.toBe(0);
      expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ claims: [] });
    },
  );

  it.each(["test", "test:coverage", "typecheck"])(
    "names the holder to what %s starts, so a hub it runs does not wait on its own parent",
    async (name) => {
      await expect(resolveCommand(name).run(rootedContext(await probePackage([name])))).resolves.toBe(0);

      const { claims, holder } = await readSeen(name);
      expect(claims).toHaveLength(1);
      expect(claims[0]?.pid).toBe(process.pid);
      expect(claims[0]?.command.endsWith(` in ${root}`)).toBe(true);
      expect(holder).toBe(`${claims[0]?.pid}@${claims[0]?.startedAt}`);
    },
  );

  it("tells a suite to start as many workers as the slots it got", async () => {
    const { capacity } = TEST_WORKER_POOL;
    const slots = capacity(currentMachine());
    const context = rootedContext(await probePackage(["test"]));
    await expect(resolveCommand("test").run(context)).resolves.toBe(0);
    await expect(readSeen("test")).resolves.toMatchObject({ claims: [{ held: slots }], workers: String(slots) });

    // Beside another run, it gets half.
    await occupy(1);
    await expect(resolveCommand("test").run(context)).resolves.toBe(0);
    const half = Math.max(1, Math.floor(slots / 2));
    const { claims, workers } = await readSeen("test");
    expect(claims.find(({ pid }) => pid === process.pid)?.held).toBe(half);
    expect(workers).toBe(String(half));
  });

  it("leaves a worker count the environment sets alone", async () => {
    vi.stubEnv("VITEST_MAX_WORKERS", "3");
    await expect(resolveCommand("test").run(rootedContext(await probePackage(["test"])))).resolves.toBe(0);

    await expect(readSeen("test")).resolves.toMatchObject({ claims: [{ held: 3 }], workers: "3" });

    // Beside another run it holds less, and still starts what it was told to.
    await occupy(1);
    vi.stubEnv("VITEST_MAX_WORKERS", "1000");
    await expect(resolveCommand("test").run(rootedContext(await probePackage(["test"])))).resolves.toBe(0);
    await expect(readSeen("test")).resolves.toMatchObject({ workers: "1000" });
  });

  it.each(["test", "typecheck"])("builds before %s without a share", async (name) => {
    await expect(resolveCommand(name).run(rootedContext(await probePackage(["build", name])))).resolves.toBe(0);

    await expect(readSeen("build")).resolves.toMatchObject({ claims: [], holder: null });
  });

  it.each(["build", "test:browser", "test:watch"])("lets %s run beside a run that holds it all", async (name) => {
    await occupy(1000);
    const before = await readFile(file, "utf8");

    await expect(resolveCommand(name).run(rootedContext(await probePackage([name])))).resolves.toBe(0);
    await expect(readFile(file, "utf8")).resolves.toBe(before);
  });
});

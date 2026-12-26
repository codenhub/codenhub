import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BROWSER_LOCK_VARIABLE, withBrowserLock } from "../browsers/suite-lock.ts";
import { parseArguments } from "../cli/parse-arguments.ts";
import { createEventOutput } from "../reporting/events.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { PackageSelection } from "../workspace/select-packages.ts";
import type { CommandContext } from "./definition.ts";
import { createScriptCommand } from "./script-command.ts";

function createPackage(name: string, location: string, workspaceDependencies: readonly string[]): WorkspacePackage {
  return {
    directory: `/repo/${location}`,
    directoryName: location.slice(location.lastIndexOf("/") + 1),
    isPrivate: false,
    location,
    manifest: {},
    name,
    scripts: { build: "vite build" },
    unscopedName: name,
    workspaceDependencies,
  };
}

const styles = createPackage("styles", "packages/styles", []);
const kbd = createPackage("kbd", "packages/kbd", []);
const docs = createPackage("docs", "apps/docs", ["styles", "kbd"]);

interface RunOptions {
  targets: readonly PackageSelection[];
  flags?: readonly string[];
  includesDependencies?: boolean;
}

/**
 * Plans a `build` run and returns the package locations it would build, in order.
 *
 * `--dry-run` reports the plan without spawning package managers, which is the
 * whole of what dependency ordering decides.
 */
async function planBuild({ flags = [], includesDependencies = true, targets }: RunOptions): Promise<string[]> {
  const lines: string[] = [];
  const context: CommandContext = {
    options: parseArguments(["build", "--dry-run", ...flags]).options,
    passthrough: [],
    reporter: createReporter({
      useColor: false,
      write: (message) => lines.push(message),
      writeError: (message) => lines.push(message),
    }),
    selection: { isImplicit: false, targets, unownedPaths: [] },
    tokens: [],
    // Discovery orders packages by location, which lists the dependent first.
    workspace: { packages: [docs, kbd, styles], root: "/repo" },
  };
  await createScriptCommand({ includesDependencies, name: "build", summary: "Build the selected packages." }).run(
    context,
  );

  return lines
    .filter((line) => line.includes("vite build"))
    .map((line) => line.trim().split(":")[0] as string)
    .map((directory) => directory.replace("/repo/", ""));
}

describe("createScriptCommand", () => {
  it("shouldBuildWorkspaceDependenciesBeforeTheSelectedPackage", async () => {
    expect(await planBuild({ targets: [{ package: docs, paths: [] }] })).toEqual([
      "packages/styles",
      "packages/kbd",
      "apps/docs",
    ]);
  });

  it("shouldOrderTheSelectionDependencyFirstWithoutExpandingIt", async () => {
    const locations = await planBuild({
      flags: ["--no-deps"],
      targets: [
        { package: docs, paths: [] },
        { package: kbd, paths: [] },
        { package: styles, paths: [] },
      ],
    });

    expect(locations).toEqual(["packages/styles", "packages/kbd", "apps/docs"]);
  });

  it("shouldNarrowToTheSelectedPackagesWithNoDeps", async () => {
    expect(await planBuild({ flags: ["--no-deps"], targets: [{ package: docs, paths: [] }] })).toEqual(["apps/docs"]);
  });

  it("shouldLeaveTheSelectionAloneForCommandsThatDoNotOwnBuildOrder", async () => {
    const locations = await planBuild({
      includesDependencies: false,
      targets: [
        { package: docs, paths: [] },
        { package: styles, paths: [] },
      ],
    });

    expect(locations).toEqual(["apps/docs", "packages/styles"]);
  });

  describe("a server script that builds its dependencies", () => {
    const plugin = createPackage("plugin", "packages/plugin", []);
    const site = {
      ...createPackage("site", "apps/site", ["styles", "kbd"]),
      scripts: { build: "vite build", debug: "vite --mode debug", demo: "vite --mode demo", dev: "vite" },
    };
    const environment = createPackage("site-dev", "apps/site/dev", ["site", "plugin"]);
    const stylesDemo = createPackage("styles-demo", "packages/styles/demo", ["styles"]);

    /** Plans a server script for the site and returns each command it would run, as `location: command`. */
    async function planDev(flags: readonly string[] = [], script = "dev"): Promise<string[]> {
      const lines: string[] = [];
      await createScriptCommand({
        buildsDependencies: true,
        isInteractive: true,
        name: script,
        summary: `Run ${script}.`,
      }).run({
        options: parseArguments([script, "--dry-run", ...flags]).options,
        passthrough: [],
        reporter: createReporter({
          useColor: false,
          write: (message) => lines.push(message),
          writeError: (message) => lines.push(message),
        }),
        selection: { isImplicit: false, targets: [{ package: site, paths: [] }], unownedPaths: [] },
        tokens: [],
        workspace: { packages: [environment, site, kbd, plugin, styles, stylesDemo], root: "/repo" },
      });
      return lines
        .filter((line) => line.includes("/repo/"))
        .map((line) => {
          const [directory] = line.trim().split(":");
          return `${directory!.replace("/repo/", "")}: ${line.includes("vite build") ? "build" : script}`;
        });
    }

    it("shouldBuildWhatThePackageAndItsEnvironmentsImportButNotThePackageItselfOrADependencysDemo", async () => {
      expect(await planDev()).toEqual([
        "packages/styles: build",
        "packages/kbd: build",
        "packages/plugin: build",
        "apps/site: dev",
      ]);
    });

    it("shouldBuildNothingFirstWithNoBuildOrNoDeps", async () => {
      expect(await planDev(["--no-build"])).toEqual(["apps/site: dev"]);
      expect(await planDev(["--no-deps"])).toEqual(["apps/site: dev"]);
    });

    // `debug` and `demo` run against the package's built output, so `hub` builds it, under the
    // build lock, rather than the script building it outside the lock.
    it.each(["debug", "demo"])("shouldBuildThePackageItselfLastBefore%s", async (script) => {
      expect(await planDev([], script)).toEqual([
        "packages/styles: build",
        "packages/kbd: build",
        "packages/plugin: build",
        "apps/site: build",
        `apps/site: ${script}`,
      ]);
    });

    it.each(["debug", "demo"])("shouldBuildOnlyThePackageItselfBefore%sWithNoDeps", async (script) => {
      expect(await planDev(["--no-deps"], script)).toEqual(["apps/site: build", `apps/site: ${script}`]);
      expect(await planDev(["--no-build"], script)).toEqual([`apps/site: ${script}`]);
    });
  });

  it("shouldNotTimeOutPreparationForAnInteractiveCommand", async () => {
    const interactivePackage: WorkspacePackage = {
      ...styles,
      directory: process.cwd(),
      scripts: { debug: `"${process.execPath}" -e ""` },
    };
    const context: CommandContext = {
      options: parseArguments(["debug", "--timeout=0.001"]).options,
      passthrough: [],
      reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
      selection: { isImplicit: false, targets: [{ package: interactivePackage, paths: [] }], unownedPaths: [] },
      tokens: [],
      workspace: { packages: [interactivePackage], root: process.cwd() },
    };
    const command = createScriptCommand({
      isInteractive: true,
      name: "debug",
      prepare: async () => [
        { args: ["-e", "setTimeout(() => {}, 50)"], command: process.execPath, cwd: process.cwd() },
      ],
      summary: "Debug the selected package.",
    });

    await expect(command.run(context)).resolves.toBe(0);
  });

  it("shouldGiveEachConcurrentPackageItsShareOfTheWorkerPool", async () => {
    const lines: string[] = [];
    const script = `"${process.execPath}" -e "console.log('workers=' + process.env.HUB_TEST_WORKERS)"`;
    const packages = ["one", "two"].map<WorkspacePackage>((name) => ({
      ...createPackage(name, `packages/${name}`, []),
      directory: process.cwd(),
      scripts: { test: script },
    }));
    const context: CommandContext = {
      options: parseArguments(["test", "--parallel=2", "--verbose", "--no-build"]).options,
      passthrough: [],
      reporter: createReporter({
        useColor: false,
        write: (message) => lines.push(message),
        writeError: (message) => lines.push(message),
      }),
      selection: {
        isImplicit: false,
        targets: packages.map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
        unownedPaths: [],
      },
      tokens: [],
      workspace: { packages, root: process.cwd() },
    };
    const command = createScriptCommand({
      name: "test",
      summary: "Run tests.",
      workerPool: { capacity: () => 4, variable: "HUB_TEST_WORKERS" },
    });

    await expect(command.run(context)).resolves.toBe(0);
    expect(lines.join("\n").match(/workers=\d+/g)).toEqual(["workers=2", "workers=2"]);
  });

  it("shouldGiveTheWholeWorkerPoolToTheOnlyPackageThatRuns", async () => {
    const lines: string[] = [];
    const only: WorkspacePackage = {
      ...createPackage("only", "packages/only", []),
      directory: process.cwd(),
      scripts: { test: `"${process.execPath}" -e "console.log('workers=' + process.env.HUB_TEST_WORKERS)"` },
    };
    const context: CommandContext = {
      options: parseArguments(["test", "--parallel=6", "--verbose", "--no-build"]).options,
      passthrough: [],
      reporter: createReporter({
        useColor: false,
        write: (message) => lines.push(message),
        writeError: (message) => lines.push(message),
      }),
      selection: { isImplicit: false, targets: [{ package: only, paths: [] }], unownedPaths: [] },
      tokens: [],
      workspace: { packages: [only], root: process.cwd() },
    };
    const command = createScriptCommand({
      name: "test",
      summary: "Run tests.",
      workerPool: { capacity: () => 4, variable: "HUB_TEST_WORKERS" },
    });

    await expect(command.run(context)).resolves.toBe(0);
    expect(lines.join("\n").match(/workers=\d+/g)).toEqual(["workers=4"]);
  });

  it("shouldReportEachPackageAndItsOutputAsEventsInAnEventsRun", async () => {
    const lines: string[] = [];
    const { events, reporter } = createEventOutput((line) => lines.push(line));
    const packages = [
      { name: "one", script: `"${process.execPath}" -e "console.log('from one')"` },
      { name: "two", script: `"${process.execPath}" -e "process.exit(2)"` },
    ].map<WorkspacePackage>(({ name, script }) => ({
      ...createPackage(name, `packages/${name}`, []),
      directory: process.cwd(),
      scripts: { test: script },
    }));
    const context: CommandContext = {
      events,
      options: parseArguments(["test", "--parallel=1", "--no-build", "--events"]).options,
      passthrough: [],
      reporter,
      selection: {
        isImplicit: false,
        targets: packages.map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
        unownedPaths: [],
      },
      tokens: [],
      workspace: { packages, root: process.cwd() },
    };

    await expect(createScriptCommand({ name: "test", summary: "Run tests." }).run(context)).resolves.toBe(1);

    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const packageEvents = parsed
      .filter(({ event }) => event === "package-start" || event === "package-end")
      .map(
        ({ event, package: name, status }) =>
          `${String(event)} ${String(name)}${status === undefined ? "" : ` ${String(status)}`}`,
      );
    expect(packageEvents).toEqual([
      "package-start one",
      "package-end one passed",
      "package-start two",
      "package-end two failed",
    ]);
    expect(parsed).toContainEqual(
      expect.objectContaining({
        event: "output",
        package: "one",
        stream: "stdout",
        text: expect.stringContaining("from one"),
      }),
    );
    expect(parsed).toContainEqual(expect.objectContaining({ event: "summary" }));
  });

  describe("a package's own time limit", () => {
    /* The script outlives the declared 0.1 seconds by a wide margin, so a run
       that honours the declaration is killed and one that does not finishes. */
    async function runSlowPackage(flags: readonly string[], declared: unknown): Promise<number> {
      const slow: WorkspacePackage = {
        ...createPackage("slow", "packages/slow", []),
        directory: process.cwd(),
        manifest: { codenhub: { tools: { timeout: declared } } },
        scripts: { test: `"${process.execPath}" -e "setTimeout(() => {}, 1500)"` },
      };
      const context: CommandContext = {
        options: parseArguments(["test", "--no-build", ...flags]).options,
        passthrough: [],
        reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
        selection: { isImplicit: false, targets: [{ package: slow, paths: [] }], unownedPaths: [] },
        tokens: [],
        workspace: { packages: [slow], root: process.cwd() },
      };

      return createScriptCommand({ name: "test", summary: "Run tests." }).run(context);
    }

    it("shouldApplyTheLimitAPackageDeclaresInPlaceOfTheDefault", async () => {
      await expect(runSlowPackage([], 0.1)).resolves.toBe(1);
    });

    it("shouldLetTheCallerSetTheLimitOverWhatThePackageDeclares", async () => {
      await expect(runSlowPackage(["--timeout=30"], 0.1)).resolves.toBe(0);
    });

    it("shouldLetTheCallerRemoveTheLimitOverWhatThePackageDeclares", async () => {
      await expect(runSlowPackage(["--no-timeout"], 0.1)).resolves.toBe(0);
    });

    it("shouldApplyTheCallerLimitEvenWhenThePackageDeclaresALongerOne", async () => {
      await expect(runSlowPackage(["--timeout=0.1"], 30)).resolves.toBe(1);
    });

    it.each([0, -1, "1800"])("shouldRejectAMalformedDeclarationOf%s", async (declared) => {
      await expect(runSlowPackage([], declared)).rejects.toThrow(/Invalid codenhub\.tools\.timeout in slow/);
    });
  });

  describe("a server's dependency builds", () => {
    /**
     * Runs `hub dev` for a site in a fresh Git repository whose two dependencies each
     * build by waiting up to three seconds for the other to start, and returns
     * whether each saw the other start, with what hub printed.
     */
    async function runDevBuilds(flags: readonly string[]): Promise<{ lines: string[]; met: Record<string, boolean> }> {
      const root = mkdtempSync(join(tmpdir(), "hub-builds-"));
      try {
        execFileSync("git", ["init", "--quiet"], { cwd: root });
        const build = join(root, "build.mjs");
        writeFileSync(
          build,
          [
            'import { existsSync, writeFileSync } from "node:fs";',
            "const [name, other, folder] = process.argv.slice(2);",
            'const at = (file) => folder + "/" + file;',
            'writeFileSync(at(name + ".start"), "");',
            "const deadline = Date.now() + 3000;",
            'while (!existsSync(at(other + ".start")) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));',
            'writeFileSync(at(name + ".met"), String(existsSync(at(other + ".start"))));',
          ].join("\n"),
        );
        const library = (name: string, other: string): WorkspacePackage => ({
          ...createPackage(name, `packages/${name}`, []),
          directory: join(root, "packages", name),
          scripts: { build: `"${process.execPath}" "${build}" ${name} ${other} "${root}"` },
        });
        const first = library("first", "second");
        const second = library("second", "first");
        const site: WorkspacePackage = {
          ...createPackage("site", "apps/site", ["first", "second"]),
          directory: join(root, "apps", "site"),
          scripts: { dev: `"${process.execPath}" -e ""` },
        };
        for (const { directory } of [first, second, site]) {
          mkdirSync(directory, { recursive: true });
        }
        const lines: string[] = [];
        const exitCode = await createScriptCommand({
          buildsDependencies: true,
          isInteractive: true,
          name: "dev",
          summary: "Run dev.",
        }).run({
          options: parseArguments(["dev", ...flags]).options,
          passthrough: [],
          reporter: createReporter({
            useColor: false,
            write: (message) => lines.push(message),
            writeError: (message) => lines.push(message),
          }),
          selection: { isImplicit: false, targets: [{ package: site, paths: [] }], unownedPaths: [] },
          tokens: [],
          workspace: { packages: [first, second, site], root },
        });
        expect(exitCode).toBe(0);
        return {
          lines,
          met: Object.fromEntries(
            ["first", "second"].map((name) => [name, readFileSync(join(root, `${name}.met`), "utf8") === "true"]),
          ),
        };
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    }

    it("shouldBuildTheDependenciesInParallelAndCaptureTheirOutput", async () => {
      const { lines, met } = await runDevBuilds(["--parallel=2"]);

      expect(met).toEqual({ first: true, second: true });
      expect(lines.join("\n")).toContain("build › 2 package(s)");
    });

    it("shouldBuildTheDependenciesOneAtATimeAndStreamThemWithVerbose", async () => {
      const { lines, met } = await runDevBuilds(["--parallel=2", "--verbose"]);

      expect(Object.values(met).sort()).toEqual([false, true]);
      expect(lines.join("\n")).not.toContain("build › 2 package(s)");
    });
  });

  describe("earlier results", () => {
    let root: string;
    let lines: string[];

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), "hub-earlier-results-"));
      lines = [];
      vi.stubEnv("CI", undefined);
      for (const variable of ["XDG_CACHE_HOME", "LOCALAPPDATA", "HOME"]) {
        vi.stubEnv(variable, join(root, ".cache-home"));
      }
      write(".gitignore", "node_modules\ndist\n.cache-home\nran.log\n");
      write("pnpm-workspace.yaml", "packages:\n  - packages/*\n");
      write("node_modules/.pnpm/lock.yaml", "installed");
      // Writes what ran where, and the output of a build.
      write(
        "script.mjs",
        `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
        const [name, ...rest] = process.argv.slice(2);
        appendFileSync(${JSON.stringify(join(root, "ran.log"))}, [name, ...rest].join(" ") + "\\n");
        if (name.endsWith(":build")) { mkdirSync("dist", { recursive: true }); writeFileSync("dist/index.js", name); }
        if (name === "broken:test") { process.exit(1); }`,
      );
      execFileSync("git", ["init", "--quiet"], { cwd: root });
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      rmSync(root, { force: true, recursive: true });
    });

    function write(path: string, content: string): void {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }

    function addPackage(name: string, location: string, workspaceDependencies: string[] = []): WorkspacePackage {
      write(`${location}/src/index.ts`, name);
      const run = (script: string): string => `"${process.execPath}" "${join(root, "script.mjs")}" ${name}:${script}`;
      return {
        ...createPackage(name, location, workspaceDependencies),
        directory: join(root, location),
        scripts: { build: run("build"), test: run("test") },
      };
    }

    /** Runs a command on the first packages, and returns what ran, in the order it did. */
    async function runTest(
      targets: readonly WorkspacePackage[],
      {
        args = [],
        command = {},
        paths = [],
        rest = [],
      }: {
        args?: string[];
        command?: Partial<Parameters<typeof createScriptCommand>[0]>;
        paths?: string[];
        rest?: WorkspacePackage[];
      } = {},
    ): Promise<{ exitCode: number; ran: string[] }> {
      rmSync(join(root, "ran.log"), { force: true });
      lines = [];
      const parsed = parseArguments(["test", "--parallel=1", ...args]);
      const exitCode = await createScriptCommand({
        forwardsPaths: true,
        name: "test",
        prerequisite: "build",
        reusesPasses: true,
        summary: "Test.",
        ...command,
      }).run({
        options: parsed.options,
        passthrough: parsed.passthrough,
        reporter: createReporter({
          useColor: false,
          write: (line) => void lines.push(line),
          writeError: (line) => void lines.push(line),
        }),
        selection: {
          isImplicit: false,
          targets: targets.map((target) => ({ package: target, paths })),
          unownedPaths: [],
        },
        tokens: [],
        workspace: { packages: [...targets, ...rest], root },
      });
      const log = join(root, "ran.log");
      return { exitCode, ran: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
    }

    it("shouldNeitherRunNorBuildForAScriptThatPassedOnTheSameFiles", async () => {
      const library = addPackage("library", "packages/library");
      const kit = addPackage("kit", "packages/kit", ["library"]);
      await expect(runTest([kit], { rest: [library] })).resolves.toEqual({
        exitCode: 0,
        ran: ["library:build", "kit:build", "kit:test"],
      });
      rmSync(join(root, "packages/library/dist"), { recursive: true });

      await expect(runTest([kit], { rest: [library] })).resolves.toEqual({ exitCode: 0, ran: [] });
      expect(lines.join("\n")).toContain("1 unchanged since an earlier run passed; `--fresh` runs them again.");
    });

    it("shouldRunOnlyThePackagesWhoseFilesChanged", async () => {
      const first = addPackage("first", "packages/first");
      const second = addPackage("second", "packages/second");
      await runTest([first, second]);
      write("packages/second/src/index.ts", "changed");

      await expect(runTest([first, second])).resolves.toEqual({ exitCode: 0, ran: ["second:build", "second:test"] });
      expect(lines.join("\n")).toContain("2 passed");
    });

    it("shouldRunAgainAfterAFailure", async () => {
      const broken = addPackage("broken", "packages/broken");
      await expect(runTest([broken])).resolves.toMatchObject({ exitCode: 1 });

      await expect(runTest([broken])).resolves.toEqual({ exitCode: 1, ran: ["broken:test"] });
    });

    it("shouldRunEverythingAgainWithFresh", async () => {
      const kit = addPackage("kit", "packages/kit");
      await runTest([kit]);

      await expect(runTest([kit], { args: ["--fresh"] })).resolves.toEqual({
        exitCode: 0,
        ran: ["kit:build", "kit:test"],
      });
    });

    it.each([
      ["a path", { paths: ["src/index.test.ts"] }, "src/index.test.ts"],
      ["a tool argument", { args: ["--", "--bail=1"] }, "--bail=1"],
    ])("shouldNeitherReuseNorRecordARunNarrowedBy: %s", async (_, narrowing, forwarded) => {
      const kit = addPackage("kit", "packages/kit");
      const narrowed = [`kit:test ${forwarded}`];
      await expect(runTest([kit], narrowing)).resolves.toMatchObject({ ran: ["kit:build", ...narrowed] });
      await expect(runTest([kit])).resolves.toMatchObject({ ran: ["kit:test"] });

      await expect(runTest([kit], narrowing)).resolves.toMatchObject({ ran: narrowed });
    });

    it("shouldRunAScriptThatDoesNotReusePasses", async () => {
      const kit = addPackage("kit", "packages/kit");
      await runTest([kit], { command: { reusesPasses: false } });

      await expect(runTest([kit], { command: { reusesPasses: false } })).resolves.toMatchObject({ ran: ["kit:test"] });
    });

    it("shouldBuildAnApplicationOnlyForAScriptThatStartsIt", async () => {
      const kit = addPackage("kit", "packages/kit");
      const demo = addPackage("demo", "packages/kit/demo", ["kit"]);
      const site = addPackage("site", "apps/site", ["kit"]);

      await expect(runTest([site], { rest: [kit, demo] })).resolves.toMatchObject({ ran: ["kit:build", "site:test"] });
      const { ran } = await runTest([site], { command: { preparesApplications: true }, rest: [kit, demo] });
      expect(ran).toEqual(["site:build", "site:test"]);
    });

    it("shouldBuildAnApplicationThatAnotherPackageImports", async () => {
      const site = addPackage("site", "apps/site");
      const environment = addPackage("site-dev", "apps/site/dev", ["site"]);

      await expect(runTest([environment], { rest: [site] })).resolves.toMatchObject({
        ran: ["site:build", "site-dev:test"],
      });
    });
  });

  describe("the build lock", () => {
    /**
     * Runs a command in a fresh Git repository whose scripts each write down whether the worktree's
     * build lock is held while they run, and the holder `hub` names to them.
     */
    async function runRecordingLock(
      command: Parameters<typeof createScriptCommand>[0],
      scripts: { library: Record<string, string>; site: Record<string, string> },
    ): Promise<{
      exitCode: number;
      seen: Record<string, { lock: { pid: number; startedAt: string } | null; env: string | null }>;
      remains: boolean;
    }> {
      const root = mkdtempSync(join(tmpdir(), "hub-build-lock-"));
      try {
        execFileSync("git", ["init", "--quiet"], { cwd: root });
        const lock = join(root, ".git", "codenhub", "build-lock.json");
        const probe = join(root, "probe.mjs");
        writeFileSync(
          probe,
          [
            'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
            `const lock = ${JSON.stringify(lock)};`,
            'const seen = { env: process.env.CODENHUB_BUILD_LOCK ?? null, lock: existsSync(lock) ? JSON.parse(readFileSync(lock, "utf8")) : null };',
            `writeFileSync(${JSON.stringify(root)} + "/" + process.argv[2] + ".json", JSON.stringify(seen));`,
          ].join("\n"),
        );
        const run = (name: string): string => `"${process.execPath}" "${probe}" ${name}`;
        const withProbes = (names: Record<string, string>) =>
          Object.fromEntries(Object.entries(names).map(([script, name]) => [script, run(name)]));
        const library: WorkspacePackage = {
          ...createPackage("library", "packages/library", []),
          directory: join(root, "packages", "library"),
          scripts: withProbes(scripts.library),
        };
        const site: WorkspacePackage = {
          ...createPackage("site", "apps/site", ["library"]),
          directory: join(root, "apps", "site"),
          scripts: withProbes(scripts.site),
        };
        for (const { directory } of [library, site]) {
          mkdirSync(directory, { recursive: true });
        }
        const exitCode = await createScriptCommand(command).run({
          options: parseArguments([command.name]).options,
          passthrough: [],
          reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
          selection: { isImplicit: false, targets: [{ package: site, paths: [] }], unownedPaths: [] },
          tokens: [],
          workspace: { packages: [library, site], root },
        });
        const names = [...Object.values(scripts.library), ...Object.values(scripts.site)];
        return {
          exitCode,
          remains: existsSync(lock),
          seen: Object.fromEntries(
            names.map((name) => [name, JSON.parse(readFileSync(join(root, `${name}.json`), "utf8"))]),
          ),
        };
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    }

    it("shouldHoldTheLockWhileBuildingAndNameItsHolderToTheBuilds", async () => {
      const { exitCode, remains, seen } = await runRecordingLock(
        { includesDependencies: true, name: "build", summary: "Build." },
        { library: { build: "library-build" }, site: { build: "site-build" } },
      );

      expect(exitCode).toBe(0);
      for (const name of ["library-build", "site-build"]) {
        expect(seen[name]?.lock?.pid).toBe(process.pid);
        expect(seen[name]?.env).toBe(`${seen[name]?.lock?.pid}@${seen[name]?.lock?.startedAt}`);
      }
      expect(remains).toBe(false);
    });

    it("shouldHoldTheLockForAServersDependencyBuildsButNotForTheServer", async () => {
      const { seen } = await runRecordingLock(
        { buildsDependencies: true, isInteractive: true, name: "dev", summary: "Run dev." },
        { library: { build: "library-build" }, site: { dev: "site-dev" } },
      );

      expect(seen["library-build"]?.lock?.pid).toBe(process.pid);
      expect(seen["site-dev"]).toEqual({ env: null, lock: null });
    });

    it("shouldHoldTheLockForATestRunsBuildsButNotForTheTests", async () => {
      const { seen } = await runRecordingLock(
        { name: "test", prerequisite: "build", summary: "Test." },
        { library: { build: "library-build" }, site: { test: "site-test" } },
      );

      expect(seen["library-build"]?.lock?.pid).toBe(process.pid);
      expect(seen["site-test"]).toEqual({ env: null, lock: null });
    });

    it("shouldRunAnExclusiveScriptUnderItsLockButNotTheBuildsBeforeIt", async () => {
      const lockDirectory = mkdtempSync(join(tmpdir(), "hub-browser-lock-"));
      const browserLock = join(lockDirectory, "browser-lock.json");
      const held: (string | undefined)[] = [];
      const { exitCode, seen } = await runRecordingLock(
        {
          exclusive: async (root, work) =>
            withBrowserLock(
              root,
              async () => {
                held.push(process.env[BROWSER_LOCK_VARIABLE]);
                return work();
              },
              { file: browserLock },
            ),
          name: "test:browser",
          preparesApplications: true,
          prerequisite: "build",
          summary: "Test in browsers.",
        },
        { library: { build: "library-build" }, site: { build: "site-build", "test:browser": "site-browser" } },
      );

      expect(exitCode).toBe(0);
      expect(held).toEqual([expect.stringMatching(new RegExp(`^${process.pid}@`))]);
      expect(seen["site-build"]?.lock?.pid).toBe(process.pid);
      expect(seen["site-browser"]).toEqual({ env: null, lock: null });
      expect(existsSync(browserLock)).toBe(false);
      expect(process.env[BROWSER_LOCK_VARIABLE]).toBeUndefined();
      rmSync(lockDirectory, { force: true, recursive: true });
    });
  });

  describe("server records", () => {
    /**
     * Runs `hub dev` for a site in a fresh Git repository, whose build of a dependency and
     * dev script each write down the server entries recorded while they run.
     */
    async function runDev(): Promise<{ seen: Record<string, unknown[]>; remaining: string[] }> {
      const root = mkdtempSync(join(tmpdir(), "hub-records-"));
      try {
        execFileSync("git", ["init", "--quiet"], { cwd: root });
        const servers = join(root, ".git", "codenhub", "servers");
        const probe = join(root, "probe.mjs");
        writeFileSync(
          probe,
          [
            'import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";',
            `const servers = ${JSON.stringify(servers)};`,
            "const names = existsSync(servers) ? readdirSync(servers) : [];",
            'const entries = names.map((name) => JSON.parse(readFileSync(`${servers}/${name}`, "utf8")));',
            `writeFileSync(${JSON.stringify(root)} + "/" + process.argv[2] + ".json", JSON.stringify(entries));`,
          ].join("\n"),
        );
        const run = (name: string): string => `"${process.execPath}" "${probe}" ${name}`;
        const library: WorkspacePackage = {
          ...createPackage("library", "packages/library", []),
          directory: join(root, "packages", "library"),
          scripts: { build: run("build") },
        };
        const site: WorkspacePackage = {
          ...createPackage("site", "apps/site", ["library"]),
          directory: join(root, "apps", "site"),
          scripts: { dev: run("dev") },
        };
        for (const { directory } of [library, site]) {
          mkdirSync(directory, { recursive: true });
        }
        const exitCode = await createScriptCommand({
          buildsDependencies: true,
          isInteractive: true,
          name: "dev",
          summary: "Run dev.",
        }).run({
          options: parseArguments(["dev"]).options,
          passthrough: [],
          reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
          selection: { isImplicit: false, targets: [{ package: site, paths: [] }], unownedPaths: [] },
          tokens: [],
          workspace: { packages: [library, site], root },
        });
        expect(exitCode).toBe(0);
        return {
          remaining: readdirSync(servers),
          seen: {
            build: JSON.parse(readFileSync(join(root, "build.json"), "utf8")),
            dev: JSON.parse(readFileSync(join(root, "dev.json"), "utf8")),
          },
        };
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    }

    it("shouldRecordTheServerButNotTheBuildOfItsDependencies", async () => {
      const { seen } = await runDev();

      expect(seen.build).toEqual([]);
      expect(seen.dev).toMatchObject([{ package: "site", script: "dev" }]);
    });

    it("shouldRemoveTheRecordWhenTheServerExits", async () => {
      expect((await runDev()).remaining).toEqual([]);
    });

    it("shouldReportAServerStoppedByHubStopAsStoppedRatherThanFailed", async () => {
      const root = mkdtempSync(join(tmpdir(), "hub-records-"));
      try {
        execFileSync("git", ["init", "--quiet"], { cwd: root });
        const servers = join(root, ".git", "codenhub", "servers");
        // Stands in for `hub stop`: marks its own record as stopping, then ends as a stopped process does.
        const server = join(root, "server.mjs");
        writeFileSync(
          server,
          [
            'import { readdirSync, readFileSync, writeFileSync } from "node:fs";',
            `const servers = ${JSON.stringify(servers)};`,
            "for (const name of readdirSync(servers)) {",
            "  const file = `${servers}/${name}`;",
            '  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), stopping: true }));',
            "}",
            "process.exit(1);",
          ].join("\n"),
        );
        const site: WorkspacePackage = {
          ...createPackage("site", "apps/site", []),
          directory: root,
          scripts: { dev: `"${process.execPath}" "${server}"` },
        };
        const lines: string[] = [];
        const ended: unknown[] = [];
        const exitCode = await createScriptCommand({ isInteractive: true, name: "dev", summary: "Run dev." }).run({
          events: { ...createEventOutput(() => undefined).events!, packageEnd: (event) => ended.push(event) },
          options: parseArguments(["dev"]).options,
          passthrough: [],
          reporter: createReporter({
            useColor: false,
            write: (line) => lines.push(line),
            writeError: (line) => lines.push(line),
          }),
          selection: { isImplicit: false, targets: [{ package: site, paths: [] }], unownedPaths: [] },
          tokens: [],
          workspace: { packages: [site], root },
        });

        expect(exitCode).toBe(0);
        expect(lines.join("\n")).toContain("site › dev was stopped by `hub stop`.");
        expect(lines.join("\n")).not.toMatch(/FAIL|failed/);
        expect(ended).toMatchObject([{ package: "site", status: "passed" }]);
        expect(readdirSync(servers)).toEqual([]);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    });

    it("shouldRemoveTheRecordWhenHubIsInterrupted", async () => {
      const root = mkdtempSync(join(tmpdir(), "hub-records-"));
      const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as typeof process.exit);
      const listeners = process.listenerCount("SIGTERM");
      let running: Promise<number> | undefined;
      try {
        execFileSync("git", ["init", "--quiet"], { cwd: root });
        const servers = join(root, ".git", "codenhub", "servers");
        const server = join(root, "server.mjs");
        writeFileSync(server, "setTimeout(() => {}, 2000);");
        const site: WorkspacePackage = {
          ...createPackage("site", "apps/site", []),
          directory: root,
          scripts: { dev: `"${process.execPath}" "${server}"` },
        };
        running = createScriptCommand({ isInteractive: true, name: "dev", summary: "Run dev." }).run({
          options: parseArguments(["dev"]).options,
          passthrough: [],
          reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
          selection: { isImplicit: false, targets: [{ package: site, paths: [] }], unownedPaths: [] },
          tokens: [],
          workspace: { packages: [site], root },
        });
        await vi.waitFor(() => expect(existsSync(servers) && readdirSync(servers).length).toBe(1));

        process.emit("SIGTERM", "SIGTERM");

        // Elsewhere than on Windows, the server's tree is stopped before the entry goes.
        await vi.waitFor(
          () => {
            expect(readdirSync(servers)).toEqual([]);
            expect(exit).toHaveBeenCalledWith(143);
          },
          { timeout: 10_000 },
        );
        await running;
        expect(process.listenerCount("SIGTERM")).toBe(listeners);
      } finally {
        // The server holds its folder open on Windows until it exits.
        await running?.catch(() => undefined);
        exit.mockRestore();
        rmSync(root, { force: true, recursive: true });
      }
    });
  });
});

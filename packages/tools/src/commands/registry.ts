import { SERVER_SCRIPTS } from "../servers/registry.ts";
import { EXIT_FAILURE, type CommandDefinition } from "./definition.ts";
import type { ScriptCommandOptions } from "./script-command.ts";

const CLOC_EXCLUDED_DIRECTORIES = "node_modules,dist,coverage,test-results,.git";
const CLOC_EXCLUDED_EXTENSIONS = "md,yaml,json";

/**
 * What help, argument resolution, and the checks before a run read about a command,
 * kept here so a run imports only the module of the command it runs: importing every
 * command costs about a second on each call.
 */
type CommandSummary = Omit<CommandDefinition, "run" | "reportUnselected">;

interface LazyCommand extends CommandSummary {
  load: () => Promise<CommandDefinition>;
}

type ScriptSettings = Omit<ScriptCommandOptions, "name" | "summary">;

function scriptCommand(
  name: string,
  summary: string,
  settings: () => Promise<ScriptSettings> = async () => ({}),
): LazyCommand {
  return {
    load: async () => {
      const { createScriptCommand } = await import("./script-command.ts");
      return createScriptCommand({ name, summary, ...(await settings()) });
    },
    name,
    summary,
    supportsEvents: true,
    usage: `hub ${name} [targets...] [options] [-- tool arguments]`,
  };
}

const syncAssets = async (): Promise<Pick<ScriptSettings, "prepare">> => {
  const { planAssetSyncs } = await import("../assets/prepare.ts");
  return { prepare: async (context, packages) => planAssetSyncs(context.workspace.root, packages) };
};

const installBrowsers = async (): Promise<Pick<ScriptSettings, "prepare">> => {
  const { planBrowserInstalls } = await import("../browsers/playwright.ts");
  return { prepare: async (context, packages) => planBrowserInstalls(context.workspace.root, packages) };
};

const browserLock = async (): Promise<Pick<ScriptSettings, "exclusive">> => {
  const { withBrowserLock } = await import("../browsers/suite-lock.ts");
  return { exclusive: async (root, work) => withBrowserLock(root, work) };
};

const machineSlots = async (): Promise<Pick<ScriptSettings, "withSlots">> => {
  const { withMachineSlots } = await import("../process/machine-slots.ts");
  return { withSlots: withMachineSlots };
};

const workerPool = async (pool: "test" | "browser"): Promise<Pick<ScriptSettings, "workerPool">> => {
  const { BROWSER_WORKER_POOL, TEST_WORKER_POOL } = await import("../process/worker-budget.ts");
  return { workerPool: pool === "test" ? TEST_WORKER_POOL : BROWSER_WORKER_POOL };
};

const COMMANDS: readonly LazyCommand[] = [
  scriptCommand("build", "Build the selected packages.", async () => ({
    includesDependencies: true,
    ...(await syncAssets()),
  })),
  scriptCommand("dev", `Run the "dev" package script.`, async () => ({
    buildsDependencies: true,
    isInteractive: true,
    ...(await syncAssets()),
  })),
  scriptCommand("test", "Run tests, optionally narrowed to files or directories.", async () => ({
    forwardsPaths: true,
    prerequisite: "build",
    reusesPasses: true,
    ...(await workerPool("test")),
    ...(await machineSlots()),
  })),
  scriptCommand("test:browser", "Run browser tests, installing their browsers first.", async () => ({
    forwardsPaths: true,
    preparesApplications: true,
    prerequisite: "build",
    ...(await installBrowsers()),
    ...(await workerPool("browser")),
    ...(await browserLock()),
  })),
  scriptCommand("test:browser:watch", "Run browser tests in Playwright's UI mode for one package.", async () => ({
    forwardsPaths: true,
    isInteractive: true,
    preparesApplications: true,
    prerequisite: "build",
    ...(await installBrowsers()),
  })),
  scriptCommand("test:coverage", "Run tests with a coverage report.", async () => ({
    forwardsPaths: true,
    prerequisite: "build",
    ...(await workerPool("test")),
    ...(await machineSlots()),
  })),
  scriptCommand("test:watch", "Run tests in watch mode for one package.", async () => ({
    forwardsPaths: true,
    isInteractive: true,
    prerequisite: "build",
  })),
  {
    load: async () => (await import("./typecheck-command.ts")).createTypecheckCommand(await machineSlots()),
    name: "typecheck",
    summary: "Type-check the selected packages.",
    supportsEvents: true,
    usage: "hub typecheck [targets...] [options] [-- compiler arguments]",
  },
  scriptCommand("status:npm", "Report published registry metadata."),
  scriptCommand("status:pack", "Report publishable package contents.", async () => ({ prerequisite: "build" })),
  scriptCommand("preview:deploy", "Upload a package as a preview version and print its URL.", async () => ({
    preparesApplications: true,
    prerequisite: "build",
  })),
  {
    load: async () =>
      (await import("./root-tool-command.ts")).createRootToolCommand({
        checkArgs: ["--deny-warnings"],
        command: "oxlint",
        fixArgs: ["--fix"],
        name: "lint",
        summary: "Lint the selected paths, or the whole repository.",
      }),
    name: "lint",
    summary: "Lint the selected paths, or the whole repository.",
    supportsEvents: true,
    usage: "hub lint [targets...] [--fix] [-- tool arguments]",
  },
  {
    load: async () => (await import("./format-command.ts")).createFormatCommand(),
    name: "format",
    summary: "Check formatting of the selected paths, or fix it with --fix.",
    supportsEvents: true,
    usage: "hub format [targets...] [--fix] [-- oxfmt arguments]",
  },
  {
    load: async () =>
      (await import("./root-tool-command.ts")).createRootToolCommand({
        baseArgs: [`--exclude-dir=${CLOC_EXCLUDED_DIRECTORIES}`, `--exclude-ext=${CLOC_EXCLUDED_EXTENSIONS}`],
        command: "cloc",
        name: "cloc",
        summary: "Count lines of code in the selected paths, or the whole repository.",
      }),
    name: "cloc",
    summary: "Count lines of code in the selected paths, or the whole repository.",
    supportsEvents: true,
    usage: "hub cloc [targets...] [--fix] [-- tool arguments]",
  },
  {
    load: async () => (await import("./verify-command.ts")).createVerifyCommand(),
    name: "verify",
    summary: "Run formatting, linting, building, type checking, tests, browser tests, and compliance checks.",
    supportsEvents: true,
    usage: "hub verify [targets...] [--skip=<step>] [options]",
  },
  {
    load: async () => (await import("./deploy-affected-command.ts")).createDeployAffectedCommand(),
    name: "deploy:affected",
    selectsPackages: false,
    summary: "Name the deployed sites changed since a commit.",
    supportsJson: true,
    usage: "hub deploy:affected --changed=<ref> [--json]",
  },
  {
    load: async () => (await import("./release-command.ts")).createReleaseCommand(),
    name: "release",
    summary: "Report whether the selected packages could be published, or what each would release next.",
    supportsJson: true,
    usage: "hub release [targets...] [--cut=<version|major|minor|patch> | --unreleased] [--skip-verify] [--json]",
  },
  {
    load: async () => (await import("./publish-command.ts")).createPublishCommand(),
    name: "publish",
    summary: "Publish the selected packages to npm.",
    usage: "hub publish [targets...] [--from-tag=<tag>] [--dry-run] [--skip-verify]",
  },
  {
    load: async () => (await import("./check-command.ts")).createCheckCommand(await machineSlots()),
    name: "check",
    summary: "Check packages against the lifecycle and documentation specs.",
    supportsEvents: true,
    supportsJson: true,
    usage: "hub check [targets...] [--pack] [--json]",
  },
  {
    load: async () => (await import("./generate-command.ts")).createGenerateCommand(),
    name: "generate",
    summary: "Regenerate derived files such as llms-full.txt and the README package list.",
    usage: "hub generate [targets...] [--dry-run]",
  },
  {
    load: async () => (await import("./translations-stamp-command.ts")).createTranslationsStampCommand(),
    name: "translations:stamp",
    summary: "Record the English's current blob ID as the source of each translation you have brought up to date.",
    supportsJson: true,
    usage: "hub translations:stamp [targets...] [--dry-run] [--json]",
  },
  {
    load: async () => (await import("./clean-command.ts")).createCleanCommand(),
    name: "clean",
    summary: "Remove build and test artifacts from the selected packages.",
    usage: "hub clean [targets...] [--dry-run]",
  },
  {
    load: async () => (await import("./browsers-command.ts")).createBrowsersCommand(),
    name: "browsers",
    summary: "Install the Playwright browsers the selected packages test against.",
    usage: "hub browsers [targets...] [options] [-- playwright arguments]",
  },
  {
    load: async () => (await import("./assets-command.ts")).createAssetsCommand(),
    name: "assets",
    summary: "Sync the selected packages' codenhub.assets from coden.agency/brand.",
    usage: "hub assets [targets...] [options]",
  },
  {
    load: async () => (await import("./new-command.ts")).createNewCommand(),
    name: "new",
    selectsPackages: false,
    summary: "Scaffold a new public package.",
    usage: "hub new <name> [--description=<text>] [--label=<text>] [--dry-run]",
  },
  {
    load: async () => (await import("./labels-command.ts")).createLabelsCommand(),
    name: "labels",
    selectsPackages: false,
    summary: "Create or update the repository's GitHub labels.",
    usage: "hub labels [--dry-run]",
  },
  {
    load: async () => (await import("./list-command.ts")).createListCommand(),
    name: "list",
    summary: "List the packages a selection resolves to.",
    supportsJson: true,
    usage: "hub list [targets...] [--json]",
  },
  {
    load: async () => (await import("./optimize-command.ts")).createOptimizeCommand(),
    name: "optimize",
    summary: "Compare consumer and application bundles with isolated optimizations.",
    supportsJson: true,
    usage: "hub optimize [targets...] [--base=<ref>] [--app=<entry>] [--browser | --size-only] [--json]",
  },
  {
    load: async () => (await import("./info-command.ts")).createInfoCommand(),
    name: "info",
    summary: "Report what each selected package is: version, release position, translations, size, environments.",
    supportsJson: true,
    usage: "hub info [targets...] [--registry] [--json]",
  },
  {
    load: async () => (await import("./servers-command.ts")).createServersCommand(),
    name: "servers",
    selectsPackages: false,
    summary: "List the development servers running on this machine, in every worktree.",
    supportsJson: true,
    usage: "hub servers [--json]",
  },
  {
    load: async () => (await import("./servers-command.ts")).createStopCommand(),
    name: "stop",
    selectsPackages: false,
    summary: "Stop a server `hub servers` lists, with every process it started.",
    supportsJson: true,
    usage: "hub stop <pid> [--json]",
  },
];

/** A command whose module is imported when it first runs. */
function toDefinition({ load, ...summary }: LazyCommand): CommandDefinition {
  return {
    ...summary,
    run: async (context) => (await load()).run(context),
    reportUnselected: async (context) => (await load()).reportUnselected?.(context),
  };
}

const DEFINITIONS: readonly CommandDefinition[] = COMMANDS.map(toDefinition);

/**
 * Every command with a dedicated definition.
 * @returns Registered commands in help order.
 */
export function listCommands(): readonly CommandDefinition[] {
  return DEFINITIONS;
}

/**
 * Imports a registered command's module and builds its definition, as running it does.
 * @param name A name {@link listCommands} lists.
 * @returns The definition, or `undefined` for a name it does not list.
 */
export async function loadCommand(name: string): Promise<CommandDefinition | undefined> {
  return COMMANDS.find((command) => command.name === name)?.load();
}

/**
 * Resolves a command name to its definition.
 *
 * Names without a dedicated definition fall back to running a package script of
 * the same name, so package-specific scripts such as `debug` work without being
 * registered. A fallback name that no workspace package defines is an error,
 * so a misspelled command does not report success having done nothing.
 * @param name Command or package script name.
 * @returns Command definition to run.
 */
export function resolveCommand(name: string): CommandDefinition {
  const dedicated = DEFINITIONS.find((command) => command.name === name);
  if (dedicated !== undefined) {
    return dedicated;
  }

  const fallback = scriptCommand(name, `Run the "${name}" package script.`, async () =>
    SERVER_SCRIPTS.has(name) ? { buildsDependencies: true, isInteractive: true, ...(await syncAssets()) } : {},
  );
  const definition = toDefinition(fallback);
  return {
    ...definition,
    run: async (context) => {
      if (!context.workspace.packages.some((workspacePackage) => workspacePackage.scripts[name] !== undefined)) {
        context.reporter.error(`Unknown command "${name}": no workspace package defines a "${name}" script.`);
        return EXIT_FAILURE;
      }
      return definition.run(context);
    },
  };
}

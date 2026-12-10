import { planAssetSyncs } from "../assets/prepare.ts";
import { planBrowserInstalls } from "../browsers/playwright.ts";
import { BROWSER_WORKER_POOL, TEST_WORKER_POOL } from "../process/worker-budget.ts";
import { SERVER_SCRIPTS } from "../servers/registry.ts";
import { createAssetsCommand } from "./assets-command.ts";
import { createBrowsersCommand } from "./browsers-command.ts";
import { createCheckCommand } from "./check-command.ts";
import { createCleanCommand } from "./clean-command.ts";
import { EXIT_FAILURE, type CommandDefinition } from "./definition.ts";
import { createDeployAffectedCommand } from "./deploy-affected-command.ts";
import { createFormatCommand } from "./format-command.ts";
import { createGenerateCommand } from "./generate-command.ts";
import { createInfoCommand } from "./info-command.ts";
import { createLabelsCommand } from "./labels-command.ts";
import { createListCommand } from "./list-command.ts";
import { createNewCommand } from "./new-command.ts";
import { createPublishCommand } from "./publish-command.ts";
import { createReleaseCommand } from "./release-command.ts";
import { createRootToolCommand } from "./root-tool-command.ts";
import { createScriptCommand } from "./script-command.ts";
import { createServersCommand, createStopCommand } from "./servers-command.ts";
import { createTypecheckCommand } from "./typecheck-command.ts";
import { createVerifyCommand } from "./verify-command.ts";

const CLOC_EXCLUDED_DIRECTORIES = "node_modules,dist,coverage,test-results,.git";
const CLOC_EXCLUDED_EXTENSIONS = "md,yaml,json";
const INTERACTIVE_PACKAGE_SCRIPTS = new Set(["debug", "demo", "preview"]);

const COMMANDS: readonly CommandDefinition[] = [
  createScriptCommand({
    includesDependencies: true,
    name: "build",
    prepare: async (context, packages) => planAssetSyncs(context.workspace.root, packages),
    summary: "Build the selected packages.",
  }),
  createScriptCommand({
    buildsDependencies: true,
    isInteractive: true,
    name: "dev",
    prepare: async (context, packages) => planAssetSyncs(context.workspace.root, packages),
    summary: `Run the "dev" package script.`,
  }),
  createScriptCommand({
    forwardsPaths: true,
    name: "test",
    prerequisite: "build",
    summary: "Run tests, optionally narrowed to files or directories.",
    workerPool: TEST_WORKER_POOL,
  }),
  createScriptCommand({
    forwardsPaths: true,
    name: "test:browser",
    prepare: async (context, packages) => planBrowserInstalls(context.workspace.root, packages),
    prerequisite: "build",
    summary: "Run browser tests, installing their browsers first.",
    workerPool: BROWSER_WORKER_POOL,
  }),
  createScriptCommand({
    forwardsPaths: true,
    isInteractive: true,
    name: "test:browser:watch",
    prepare: async (context, packages) => planBrowserInstalls(context.workspace.root, packages),
    prerequisite: "build",
    summary: "Run browser tests in Playwright's UI mode for one package.",
  }),
  createScriptCommand({
    forwardsPaths: true,
    name: "test:coverage",
    prerequisite: "build",
    summary: "Run tests with a coverage report.",
    workerPool: TEST_WORKER_POOL,
  }),
  createScriptCommand({
    forwardsPaths: true,
    isInteractive: true,
    name: "test:watch",
    prerequisite: "build",
    summary: "Run tests in watch mode for one package.",
  }),
  createTypecheckCommand(),
  createScriptCommand({ name: "status:npm", summary: "Report published registry metadata." }),
  createScriptCommand({
    name: "status:pack",
    prerequisite: "build",
    summary: "Report publishable package contents.",
  }),
  createScriptCommand({
    name: "preview:deploy",
    prerequisite: "build",
    summary: "Upload a package as a preview version and print its URL.",
  }),
  createRootToolCommand({
    checkArgs: ["--deny-warnings"],
    command: "oxlint",
    fixArgs: ["--fix"],
    name: "lint",
    summary: "Lint the selected paths, or the whole repository.",
  }),
  createFormatCommand(),
  createRootToolCommand({
    baseArgs: [`--exclude-dir=${CLOC_EXCLUDED_DIRECTORIES}`, `--exclude-ext=${CLOC_EXCLUDED_EXTENSIONS}`],
    command: "cloc",
    name: "cloc",
    summary: "Count lines of code in the selected paths, or the whole repository.",
  }),
  createVerifyCommand(),
  createDeployAffectedCommand(),
  createReleaseCommand(),
  createPublishCommand(),
  createCheckCommand(),
  createGenerateCommand(),
  createCleanCommand(),
  createBrowsersCommand(),
  createAssetsCommand(),
  createNewCommand(),
  createLabelsCommand(),
  createListCommand(),
  createInfoCommand(),
  createServersCommand(),
  createStopCommand(),
];

/**
 * Every command with a dedicated definition.
 * @returns Registered commands in help order.
 */
export function listCommands(): readonly CommandDefinition[] {
  return COMMANDS;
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
  const dedicated = COMMANDS.find((command) => command.name === name);
  if (dedicated !== undefined) {
    return dedicated;
  }

  const fallback = createScriptCommand({
    buildsDependencies: SERVER_SCRIPTS.has(name),
    isInteractive: INTERACTIVE_PACKAGE_SCRIPTS.has(name),
    name,
    summary: `Run the "${name}" package script.`,
  });
  return {
    ...fallback,
    run: async (context) => {
      if (!context.workspace.packages.some((workspacePackage) => workspacePackage.scripts[name] !== undefined)) {
        context.reporter.error(`Unknown command "${name}": no workspace package defines a "${name}" script.`);
        return EXIT_FAILURE;
      }
      return fallback.run(context);
    },
  };
}

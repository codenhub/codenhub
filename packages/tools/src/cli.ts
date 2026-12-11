#!/usr/bin/env node
import { renderCommandHelp, renderHelp } from "./cli/help.ts";
import { parseArguments } from "./cli/parse-arguments.ts";
import { resolveCommandLine } from "./cli/resolve-command-line.ts";
import { readToolVersion } from "./cli/version.ts";
import { EXIT_FAILURE, EXIT_SUCCESS } from "./commands/definition.ts";
import { listCommands, resolveCommand } from "./commands/registry.ts";
import { createEventOutput, type EventSink } from "./reporting/events.ts";
import { writeMachineResult } from "./reporting/machine-output.ts";
import { createReporter, type Reporter } from "./reporting/reporter.ts";
import { findChangedPaths } from "./workspace/changed-packages.ts";
import { discoverWorkspace } from "./workspace/discover.ts";
import { findWorkspaceRoot } from "./workspace/find-root.ts";
import { selectPackages } from "./workspace/select-packages.ts";

const argv = process.argv.slice(2);
// Read before the arguments are parsed, so a failure to parse them is reported in the
// format asked for too. Arguments after `--` belong to the tool, so flags there are not these.
const ownArguments = argv.slice(0, argv.includes("--") ? argv.indexOf("--") : undefined);
const wantsEvents = ownArguments.includes("--events");
const wantsJson = !wantsEvents && ownArguments.includes("--json");
/** In an `--events` run every report is an event, failures included, so standard output stays one JSON object per line. */
const output: { reporter: Reporter; events?: EventSink } = wantsEvents
  ? createEventOutput()
  : { reporter: createReporter() };
let commandName = "";
// What a `--json` run that fails without printing its result reports in the failure envelope instead.
const errors: string[] = [];
let hasPrinted = false;
const { reporter: terminal } = output;
output.reporter = {
  ...terminal,
  error: (message) => {
    errors.push(message);
    terminal.error(message);
  },
  info: (message) => {
    hasPrinted = true;
    terminal.info(message);
  },
};

async function main(): Promise<number> {
  const { events, reporter } = output;
  const initial = parseArguments(argv);
  commandName = initial.commandName;
  if (initial.options.wantsEvents && initial.options.wantsJson) {
    reporter.error("Use --json or --events, not both: each makes standard output its own format.");
    return EXIT_FAILURE;
  }

  if (initial.options.wantsVersion || initial.commandName === "version") {
    reporter.info(await readToolVersion());
    return EXIT_SUCCESS;
  }
  if (initial.commandName === "" || initial.commandName === "help") {
    reporter.info(renderHelp());
    return EXIT_SUCCESS;
  }
  const registeredCommand = listCommands().find(({ name }) => name === initial.commandName);
  if (initial.options.wantsHelp && registeredCommand !== undefined) {
    reporter.info(renderCommandHelp(registeredCommand));
    return EXIT_SUCCESS;
  }
  let root: string;
  try {
    root = await findWorkspaceRoot(process.cwd());
  } catch (error) {
    if (initial.options.wantsHelp) {
      reporter.info(renderCommandHelp(resolveCommand(initial.commandName)));
      return EXIT_SUCCESS;
    }
    throw error;
  }
  const workspace = await discoverWorkspace(root);
  const parsed = resolveCommandLine(initial, workspace);
  const command = resolveCommand(parsed.commandName);
  commandName = command.name;
  if (parsed.options.wantsHelp) {
    reporter.info(renderCommandHelp(command));
    return EXIT_SUCCESS;
  }
  if (events !== undefined && command.supportsEvents !== true) {
    reporter.error(`\`hub ${command.name}\` does not support --events.`);
    return EXIT_FAILURE;
  }

  if (command.selectsPackages === false) {
    const selection = { isImplicit: false, targets: [], unownedPaths: [] };
    return command.run({
      events,
      options: parsed.options,
      passthrough: parsed.passthrough,
      reporter,
      selection,
      tokens: parsed.tokens,
      workspace,
    });
  }

  const changedPaths = parsed.options.useChangedFilter
    ? await findChangedPaths(root, parsed.options.baseRef)
    : undefined;
  const selection = await selectPackages({ changedPaths, cwd: process.cwd(), tokens: parsed.tokens, workspace });

  const context = {
    events,
    options: parsed.options,
    passthrough: parsed.passthrough,
    reporter,
    selection,
    tokens: parsed.tokens,
    workspace,
  };
  if (selection.targets.length === 0 && selection.unownedPaths.length === 0) {
    reporter.warn("No packages matched the selection.");
    if (parsed.options.wantsJson) {
      // An empty result rather than no output, so a consumer parses every run the same way.
      writeMachineResult(reporter, { command: command.name, outcome: "passed", results: [], selection: [] });
      return EXIT_SUCCESS;
    }
    await command.reportUnselected?.(context);
    return EXIT_SUCCESS;
  }

  return command.run(context);
}

try {
  process.exitCode = await main();
} catch (error) {
  output.reporter.error(error instanceof Error ? error.message : String(error));
  process.exitCode = EXIT_FAILURE;
}
// The command as typed, even when the command line could not be read past it.
const jsonCommand = commandName || (ownArguments.find((argument) => !argument.startsWith("-")) ?? "");
if (
  wantsJson &&
  process.exitCode !== EXIT_SUCCESS &&
  !hasPrinted &&
  listCommands().some(({ name, supportsJson }) => name === jsonCommand && supportsJson === true)
) {
  writeMachineResult(terminal, {
    command: jsonCommand,
    error: errors.join("\n"),
    outcome: "failed",
    results: [],
    selection: [],
  });
}
output.events?.end({ command: commandName, outcome: process.exitCode === EXIT_SUCCESS ? "passed" : "failed" });

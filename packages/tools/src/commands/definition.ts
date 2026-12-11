import type { CliOptions } from "../cli/parse-arguments.ts";
import type { EventSink } from "../reporting/events.ts";
import type { Reporter } from "../reporting/reporter.ts";
import type { Workspace } from "../workspace/discover.ts";
import type { Selection } from "../workspace/select-packages.ts";

/** Everything a command needs to run one invocation. */
export interface CommandContext {
  /** Discovered workspace. */
  workspace: Workspace;
  /** Packages the command should act on. */
  selection: Selection;
  /** Selectors as typed, before they were resolved to packages. */
  tokens: readonly string[];
  /** Global options parsed from the command line. */
  options: CliOptions;
  /** Arguments forwarded to the underlying tool. */
  passthrough: readonly string[];
  /** Terminal output surface. */
  reporter: Reporter;
  /** Where an `--events` run sends what only the command can tell; absent otherwise. */
  events?: EventSink;
}

/** A command exposed by the `hub` executable. */
export interface CommandDefinition {
  /** Name typed to invoke the command. */
  name: string;
  /** One-line description shown in help output. */
  summary: string;
  /** Usage line shown in help output. */
  usage: string;
  /**
   * Whether selectors are resolved to workspace packages before the command runs.
   *
   * Defaults to `true`. A command that names something the workspace does not
   * contain yet sets this to `false` and reads {@link CommandContext.tokens},
   * because resolution fails on a name it cannot find.
   */
  selectsPackages?: boolean;
  /**
   * Whether the command can report with `--events`: none of its children write to the
   * terminal, which is the event stream in that mode. Defaults to `false`.
   */
  supportsEvents?: boolean;
  /**
   * Whether `--json` prints the shared machine-readable result, so a run that fails
   * without printing one prints the failure envelope instead. Defaults to `false`.
   */
  supportsJson?: boolean;
  /** Runs the command. Resolves to the process exit code. */
  run(context: CommandContext): Promise<number>;
  /**
   * Reports what the command checks outside every package when its selection matched none.
   *
   * The run still ends without running {@link CommandDefinition.run} and passes, so
   * this only adds output: a docs-only change selects no package under `--changed`,
   * and would otherwise show nothing a reviewer should see.
   */
  reportUnselected?(context: CommandContext): Promise<void>;
}

/** Exit code used when a command completes without failures. */
export const EXIT_SUCCESS = 0;

/** Exit code used when a command reports at least one failure. */
export const EXIT_FAILURE = 1;

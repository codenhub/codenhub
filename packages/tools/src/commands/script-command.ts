import { openReuse, type Reuse } from "../cache/reuse.ts";
import { withBuildLock, withHeldBuildLock } from "../process/build-lock.ts";
import { mapConcurrent, mapSeries } from "../process/concurrency.ts";
import { formatCommand, type CommandSpec, execute, stopProcessTreeAndWait } from "../process/execute.ts";
import { type SlotHolder, withSlotHolder } from "../process/machine-slots.ts";
import { buildScriptSpec } from "../process/script-runner.ts";
import { shareWorkers, type WorkerPool } from "../process/worker-budget.ts";
import { prepareCapturedOutput } from "../reporting/captured-output.ts";
import { childOutput } from "../reporting/events.ts";
import { formatDuration, type SummaryRow } from "../reporting/reporter.ts";
import {
  findServersDirectory,
  isServerStopping,
  removeServerEntry,
  removeServerEntryOnInterrupt,
  SERVER_ENTRY_VERSION,
  SERVER_SCRIPTS,
  type ServerEntry,
  writeServerEntry,
} from "../servers/registry.ts";
import {
  groupByDependencyLevel,
  orderByDependencies,
  withWorkspaceDependencies,
} from "../workspace/dependency-order.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { isApplication } from "../workspace/package-role.ts";
import { readPackageTimeoutMs } from "../workspace/package-timeout.ts";
import type { PackageSelection } from "../workspace/select-packages.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";

/** The script whose runs hold the worktree's build lock, as a prerequisite or as the command itself. */
const BUILD_SCRIPT = "build";

/** How a package script is exposed as a command. */
export interface ScriptCommandOptions {
  /** Name typed to invoke the command. */
  name: string;
  /** One-line description shown in help output. */
  summary: string;
  /** Package script to run. Defaults to the command name. */
  script?: string;
  /** Script that must succeed for each package before the main script runs. */
  prerequisite?: string;
  /**
   * Whether the prerequisite also runs for the applications and environments among the packages it
   * covers. A browser run starts them; a unit test or a type check only reads what is imported, and
   * nothing imports an application.
   */
  preparesApplications?: boolean;
  /**
   * Whether the selection expands to workspace dependencies and runs
   * dependency-first.
   *
   * It is what `prerequisite` does for every other command, applied to the script
   * itself: `build` cannot build its own dependencies as a prerequisite without
   * building each selected package twice.
   */
  includesDependencies?: boolean;
  /**
   * Whether the workspace dependencies of the selected package are built before the script runs,
   * leaving out the package itself and the environments nested in it.
   *
   * A server needs what it imports built, but builds or serves its own package from source,
   * so building that too would only delay the start.
   */
  buildsDependencies?: boolean;
  /** Whether the command keeps a terminal attached and refuses multiple packages. */
  isInteractive?: boolean;
  /** Whether selected paths are forwarded to the script. */
  forwardsPaths?: boolean;
  /**
   * Builds commands that must succeed before the script runs.
   *
   * It covers what the script needs but must not do itself, such as installing
   * the managed browsers a browser test run depends on. Specs are returned rather
   * than executed so `--dry-run` can print them and one runner reports them all.
   */
  prepare?(context: CommandContext, packages: readonly WorkspacePackage[]): Promise<readonly CommandSpec[]>;
  /**
   * Worker pool the script's test runner sizes from the machine.
   *
   * The run shares it out among the packages it starts at once, and starts no more
   * of them than the pool has workers.
   */
  workerPool?: WorkerPool;
  /**
   * Whether a package whose script passed on the same input before, in this worktree or another, is
   * reported as passed without running. Never applies to a run narrowed to paths or given tool
   * arguments, which says nothing about the whole script.
   */
  reusesPasses?: boolean;
  /**
   * Runs the package scripts, but not the builds before them, under a lock, such as the one that
   * keeps browser suites to one run per machine.
   */
  exclusive?<T>(root: string, work: () => Promise<T>): Promise<T>;
  /**
   * Shares the machine with the other runs on it, one package at a time: each package's script, but
   * not the builds before it, runs once it holds as many slots as workers, or as many as other runs
   * leave it.
   */
  withSlots?: SlotHolder;
}

/** Workers the environment tells the runner to start, or 1 when it says so in a form `hub` does not read. */
function givenWorkers(pool: WorkerPool | undefined): number {
  const given = Number(pool === undefined ? undefined : process.env[pool.variable]);
  return Number.isInteger(given) && given > 0 ? given : 1;
}

function withWorkerCount(spec: CommandSpec, variable: string, count: number): CommandSpec {
  return { ...spec, env: { ...(spec.env ?? process.env), [variable]: String(count) } };
}

function collectScriptPackages(
  context: CommandContext,
  targets: readonly PackageSelection[],
  script: string,
): WorkspacePackage[] {
  const packages = targets.map(({ package: workspacePackage }) => workspacePackage);
  const expanded = context.options.shouldBuildDependencies
    ? withWorkspaceDependencies(packages, context.workspace.packages)
    : orderByDependencies(packages);
  return expanded.filter((workspacePackage) => workspacePackage.scripts[script] !== undefined);
}

/** One package and the command that runs its script. */
export interface PackageRun {
  workspacePackage: WorkspacePackage;
  spec: CommandSpec;
  /** Whether the run was given paths or tool arguments, so its result says nothing about the whole script. */
  isNarrowed?: boolean;
}

/** How a batch of package runs should be started and reported. */
export interface RunSettings {
  /** Packages started at the same time. */
  concurrency: number;
  /** Whether dependents wait for their dependencies rather than only for a free slot. */
  respectsDependencies: boolean;
  /** Whether a failure skips the runs that have not started. */
  bails: boolean;
  /** Whether child output reaches the terminal as it is produced. */
  streams: boolean;
  /** Whether captured output is printed for a run that succeeded. */
  showsPassing: boolean;
  /** Milliseconds before a run is killed, or `undefined` to wait indefinitely. */
  timeoutMs?: number;
  /** Whether each run is recorded as a server while it runs, so `hub servers` lists it. */
  registersServers?: boolean;
  /** What each run holds of the machine while its script runs. */
  slots?: {
    hold: SlotHolder;
    wanted: number;
    /** Variable that tells the script how many workers its slots allow, unless the environment already sets it. */
    variable?: string;
  };
  /** Results of earlier runs. A run they already answer is reported as passed without starting. */
  reuse?: Reuse;
}

/** Row detail of a script that did not run because an earlier run on the same input passed. */
export const UNCHANGED_DETAIL = "unchanged";

/**
 * Opens the results of earlier runs for a command.
 * @param context Command invocation.
 * @returns The results, or `undefined` when none may be reused.
 */
export function openCommandReuse(context: CommandContext): Reuse | undefined {
  return openReuse(context.workspace, {
    isFresh: context.options.isFresh,
    warn: (message) => context.reporter.warn(message),
  });
}

/** Packages of a run whose script an earlier run already answers, and the others. */
export interface PassedSplit {
  /** Rows of the packages that do not need to run. */
  passed: ReadonlyMap<string, SummaryRow>;
  /** Packages left to run. */
  pending: readonly PackageSelection[];
}

/**
 * Finds the packages whose script passed on the same input before. It is asked ahead of the builds
 * the script needs, so a package with nothing to run needs no build either.
 * @param context Command invocation.
 * @param script Script being run.
 * @param targets Packages the command was asked to act on.
 * @param reuse Results of earlier runs, or `undefined` to run every package.
 * @returns The packages split by whether they still have to run.
 */
export async function splitPassed(
  context: CommandContext,
  script: string,
  targets: readonly PackageSelection[],
  reuse: Reuse | undefined,
): Promise<PassedSplit> {
  if (reuse === undefined || context.passthrough.length > 0) {
    return { passed: new Map(), pending: targets };
  }
  const answered = await mapConcurrent(
    targets,
    context.options.concurrency,
    async ({ package: workspacePackage, paths }) => paths.length === 0 && reuse.find(workspacePackage, script),
  );
  const passed = new Map<string, SummaryRow>();
  for (const { package: workspacePackage } of targets.filter((_, index) => answered[index])) {
    const { name } = workspacePackage;
    passed.set(name, { detail: UNCHANGED_DETAIL, label: name, status: "passed" });
    context.events?.packageStart({ package: name, script });
    context.events?.packageEnd({ durationMs: 0, package: name, reused: true, script, status: "passed" });
  }
  return { passed, pending: targets.filter(({ package: { name } }) => !passed.has(name)) };
}

/**
 * Says how many scripts did not run, since a count of passes alone reads as if they all had.
 * @param context Command invocation.
 * @param rows Rows of the run.
 */
export function reportUnchanged(context: CommandContext, rows: readonly SummaryRow[]): void {
  const count = rows.filter(({ detail }) => detail === UNCHANGED_DETAIL).length;
  if (count > 0) {
    context.reporter.detail(`  ${count} unchanged since an earlier run passed; \`--fresh\` runs them again.`);
  }
}

/**
 * Records a running server. A server that cannot be recorded still runs: it is only
 * missing from `hub servers`, which still finds it by its port.
 */
function recordServer(context: CommandContext, directory: string, entry: ServerEntry): string | undefined {
  try {
    return writeServerEntry(directory, entry);
  } catch (error) {
    context.reporter.warn(`Could not record the server for \`hub servers\`: ${(error as Error).message}`);
    return undefined;
  }
}

/**
 * Picks the limit a package's run is killed at.
 *
 * A limit the caller set, or the absence of one, applies as given. Only the
 * built-in default yields to the limit a package declares for itself.
 * @param context Command invocation.
 * @param workspacePackage Package being run.
 * @param settings Settings of the batch, whose limit is the one requested for this run.
 * @returns Milliseconds before the run is killed, or `undefined` to wait indefinitely.
 */
function resolveTimeoutMs(
  context: CommandContext,
  workspacePackage: WorkspacePackage,
  settings: RunSettings,
): number | undefined {
  if (settings.timeoutMs === undefined || !context.options.isDefaultTimeout) {
    return settings.timeoutMs;
  }
  return readPackageTimeoutMs(workspacePackage) ?? settings.timeoutMs;
}

function toSummaryRow(workspacePackage: WorkspacePackage, outcome: Awaited<ReturnType<typeof execute>>): SummaryRow {
  if (outcome.didTimeOut) {
    return { detail: formatDuration(outcome.durationMs), label: workspacePackage.name, status: "timed-out" };
  }
  return {
    detail: formatDuration(outcome.durationMs),
    label: workspacePackage.name,
    status: outcome.isSuccess ? "passed" : "failed",
  };
}

/**
 * Runs one script across a batch of packages and reports each outcome.
 *
 * Output is captured rather than streamed unless it was asked for, and a captured
 * run is printed only when it failed. A passing package has nothing to say that
 * its summary row does not, and printing it anyway buries the one package that
 * does.
 * @param context Command invocation.
 * @param script Script being run, used in headings.
 * @param runs Packages and the commands to run for them.
 * @param settings Concurrency, ordering, and output behavior.
 * @returns One summary row per run, in input order.
 */
export async function runPackageBatch(
  context: CommandContext,
  script: string,
  runs: readonly PackageRun[],
  settings: RunSettings,
): Promise<SummaryRow[]> {
  const { reporter } = context;
  const rows = new Map<string, SummaryRow>();
  let hasFailure = false;
  // Resolved before anything starts: a malformed declaration throws, and from
  // inside a run it would reject while the pool kept starting queued packages.
  const timeouts = new Map(
    runs.map(({ workspacePackage }) => [workspacePackage.name, resolveTimeoutMs(context, workspacePackage, settings)]),
  );
  const serversDirectory =
    settings.registersServers === true ? findServersDirectory(context.workspace.root) : undefined;

  const runOne = async ({ isNarrowed, spec, workspacePackage }: PackageRun): Promise<void> => {
    if (hasFailure && settings.bails) {
      rows.set(workspacePackage.name, {
        detail: "not reached",
        label: workspacePackage.name,
        status: "skipped",
      });
      context.events?.packageEnd({ durationMs: 0, package: workspacePackage.name, script, status: "skipped" });
      return;
    }
    context.events?.packageStart({ package: workspacePackage.name, script });
    const reuse = isNarrowed === true ? undefined : settings.reuse;
    if ((await reuse?.find(workspacePackage, script)) === true) {
      rows.set(workspacePackage.name, { detail: UNCHANGED_DETAIL, label: workspacePackage.name, status: "passed" });
      context.events?.packageEnd({
        durationMs: 0,
        package: workspacePackage.name,
        reused: true,
        script,
        status: "passed",
      });
      return;
    }
    const recordPass = await reuse?.begin(workspacePackage, script);
    if (settings.streams) {
      reporter.blank();
      reporter.step(`${workspacePackage.name} › ${script}`);
    }
    let entryFile: string | undefined;
    let stopWatching: (() => void) | undefined;
    let wasStopped = false;
    let outcome: Awaited<ReturnType<typeof execute>>;
    try {
      const start = async (command: CommandSpec): ReturnType<typeof execute> =>
        execute(withHeldBuildLock(command), {
          onSpawn:
            serversDirectory === undefined
              ? undefined
              : (pid) => {
                  entryFile = recordServer(context, serversDirectory, {
                    command: formatCommand(spec),
                    package: workspacePackage.name,
                    pid,
                    script,
                    startedAt: new Date().toISOString(),
                    version: SERVER_ENTRY_VERSION,
                    worktree: context.workspace.root.replaceAll("\\", "/"),
                  });
                  stopWatching =
                    entryFile === undefined
                      ? undefined
                      : removeServerEntryOnInterrupt(entryFile, async () => stopProcessTreeAndWait(pid));
                },
          ...childOutput(context, settings.streams, workspacePackage.name),
          timeoutMs: timeouts.get(workspacePackage.name),
        });
      const { slots } = settings;
      outcome =
        slots === undefined
          ? await start(spec)
          : await slots.hold({ root: context.workspace.root, wanted: slots.wanted }, async (held) =>
              start(withSlotHolder(slots.variable === undefined ? spec : withWorkerCount(spec, slots.variable, held))),
            );
    } finally {
      stopWatching?.();
      if (entryFile !== undefined) {
        // A server `hub stop` ended exits as a failure would, by its exit code or a signal.
        wasStopped = isServerStopping(entryFile);
        removeServerEntry(entryFile);
      }
    }
    if (wasStopped) {
      reporter.info(`${workspacePackage.name} › ${script} was stopped by \`hub stop\`.`);
      outcome = { ...outcome, didTimeOut: false, isSuccess: true };
    }
    if (outcome.isSuccess) {
      await recordPass?.();
    } else {
      hasFailure = true;
    }
    if (!settings.streams && (settings.showsPassing || !outcome.isSuccess)) {
      const output = await prepareCapturedOutput(context, outcome.output ?? "");
      reporter.blank();
      reporter.step(`${workspacePackage.name} › ${script}`);
      reporter.info(output);
    }
    const row = toSummaryRow(workspacePackage, outcome);
    rows.set(workspacePackage.name, row);
    context.events?.packageEnd({
      durationMs: Math.round(outcome.durationMs),
      package: workspacePackage.name,
      script,
      status: row.status,
    });
  };

  if (settings.respectsDependencies) {
    const byName = new Map(runs.map((run) => [run.workspacePackage.name, run]));
    // Only a dependent has to wait for a dependency; everything in one level is
    // independent of everything else in it, so the level runs at full width.
    const levels = groupByDependencyLevel(runs.map(({ workspacePackage }) => workspacePackage));
    await mapSeries(levels, async (level) => {
      const levelRuns = level.map((workspacePackage) => byName.get(workspacePackage.name) as PackageRun);
      await mapConcurrent(levelRuns, Math.max(1, Math.min(settings.concurrency, levelRuns.length)), runOne);
    });
  } else {
    await mapConcurrent(runs, Math.max(1, Math.min(settings.concurrency, runs.length)), runOne);
  }

  return runs.map(({ workspacePackage }) => rows.get(workspacePackage.name) as SummaryRow);
}

/**
 * Builds the runs that produce what a command's script needs before it starts.
 *
 * The selection is expanded to the workspace dependencies of the packages that
 * were asked for, because a package cannot type-check or test against a
 * dependency that has not been built. An application or environment that no package in the run
 * depends on is left out unless the script starts it.
 * @param context Command invocation.
 * @param prerequisite Script that must succeed first, normally `build`.
 * @param targets Packages the command was asked to act on.
 * @param preparesApplications Whether the script starts applications and environments.
 * @returns Runs in dependency order, empty when `--no-build` was passed.
 */
export function buildPrerequisiteRuns(
  context: CommandContext,
  prerequisite: string,
  targets: readonly PackageSelection[],
  preparesApplications = false,
): PackageRun[] {
  if (!context.options.shouldBuild) {
    return [];
  }
  const collected = collectScriptPackages(context, targets, prerequisite);
  const imported = new Set(collected.flatMap(({ workspaceDependencies }) => workspaceDependencies));
  return collected
    .filter(
      (workspacePackage) =>
        preparesApplications || !isApplication(workspacePackage) || imported.has(workspacePackage.name),
    )
    .map<PackageRun>((workspacePackage) => ({
      spec: buildScriptSpec(workspacePackage, prerequisite, [], context.workspace.root),
      workspacePackage,
    }));
}

/**
 * Server scripts that run against the selected package's built output rather than its source, as
 * `docs/specs/packages-development.md` requires of `debug` and `demo`.
 */
const BUILT_OUTPUT_SCRIPTS: ReadonlySet<string> = new Set(["debug", "demo"]);

/**
 * Builds the runs that build what the packages asked for import, and what the environments nested in
 * them import, without those environments. The packages themselves are built last, and only for a
 * script that runs against their built output, such as `debug`. A dependency's own nested
 * environments, such as its demo site, are left out: nothing the server runs imports them.
 * @param context Command invocation.
 * @param targets Packages the command was asked to act on.
 * @param script Server script the builds run for.
 * @param root Absolute repository root.
 * @returns Runs in dependency order, empty when `--no-build` was passed; with `--no-deps`, only the
 * packages themselves when the script runs against their built output.
 */
export function buildDependencyRuns(
  context: CommandContext,
  targets: readonly PackageSelection[],
  script: string,
  root: string,
): PackageRun[] {
  if (!context.options.shouldBuild) {
    return [];
  }
  const ownBuilds = BUILT_OUTPUT_SCRIPTS.has(script)
    ? targets
        .map(({ package: workspacePackage }) => workspacePackage)
        .filter((workspacePackage) => workspacePackage.scripts.build !== undefined)
        .map<PackageRun>((workspacePackage) => ({
          spec: buildScriptSpec(workspacePackage, "build", [], root),
          workspacePackage,
        }))
    : [];
  if (!context.options.shouldBuildDependencies) {
    return ownBuilds;
  }
  const workspace = context.workspace.packages;
  const byName = new Map(workspace.map((workspacePackage) => [workspacePackage.name, workspacePackage]));
  const locations = targets.map(({ package: workspacePackage }) => workspacePackage.location);
  const isOwn = ({ location }: WorkspacePackage): boolean =>
    locations.some((own) => location === own || location.startsWith(`${own}/`));
  const collected = new Map<string, WorkspacePackage>();
  const collect = (workspacePackage: WorkspacePackage): void => {
    for (const name of workspacePackage.workspaceDependencies) {
      const dependency = byName.get(name);
      if (dependency !== undefined && !collected.has(name)) {
        collected.set(name, dependency);
        collect(dependency);
      }
    }
  };
  workspace.filter(isOwn).forEach(collect);
  return [
    ...orderByDependencies([...collected.values()])
      .filter((workspacePackage) => !isOwn(workspacePackage) && workspacePackage.scripts.build !== undefined)
      .map<PackageRun>((workspacePackage) => ({
        spec: buildScriptSpec(workspacePackage, "build", [], root),
        workspacePackage,
      })),
    ...ownBuilds,
  ];
}

/**
 * Runs a prerequisite batch and reports it when it fails.
 *
 * A failure ends the command: the script the prerequisite feeds would run
 * against missing or stale output, and reporting that as a second failure only
 * hides the first one.
 * @param context Command invocation.
 * @param prerequisite Script being run, used in headings and messages.
 * @param script Script the prerequisite was run for, named in the failure message.
 * @param runs Prerequisite runs, normally from {@link buildPrerequisiteRuns}.
 * @param settings Concurrency and output behavior of the surrounding command.
 * @returns `true` when every run passed or there was nothing to run.
 */
export async function runPrerequisiteRuns(
  context: CommandContext,
  prerequisite: string,
  script: string,
  runs: readonly PackageRun[],
  settings: RunSettings,
): Promise<boolean> {
  const { reporter } = context;

  if (runs.length === 0) {
    return true;
  }
  // A captured build says nothing until it ends, and a workspace build is the
  // longest silence in a run. Naming the step keeps it legible while it lasts.
  if (!settings.streams) {
    reporter.blank();
    reporter.step(`${prerequisite} › ${runs.length} package(s)`);
  }
  const rows = await withBuildLock(context.workspace.root, async () =>
    runPackageBatch(context, prerequisite, runs, {
      ...settings,
      // A build feeds every run after it, so there is nothing to gain from
      // starting the rest once one has failed.
      bails: true,
      // A build is not a server, whatever the script it runs for.
      registersServers: false,
      respectsDependencies: true,
    }),
  );
  if (!rows.some(({ status }) => status !== "passed" && status !== "skipped")) {
    return true;
  }

  reporter.blank();
  // Only what broke is named. The packages the failure stopped are counted
  // rather than listed: there is one line per package and none of them says
  // anything the count does not.
  reporter.summarize(
    context.options.isVerbose ? rows : rows.filter(({ status }) => status !== "passed" && status !== "skipped"),
  );
  reporter.tally(rows);
  reporter.blank();
  reporter.error(`\`${prerequisite}\` failed; \`${script}\` did not run.`);
  return false;
}

/**
 * Creates a command that runs one package script across the selected packages.
 *
 * Prerequisite scripts run first so package manifests no longer need to chain
 * `build` into `test` or `typecheck` themselves. Packages without the script are
 * skipped rather than failing, matching `--if-present` behavior.
 * @param options Script name, prerequisites, and forwarding behavior.
 * @returns Command definition ready for registration.
 */
export function createScriptCommand(options: ScriptCommandOptions): CommandDefinition {
  const script = options.script ?? options.name;

  return {
    name: options.name,
    run: async (context) => runScriptCommand(context, options, script),
    summary: options.summary,
    supportsEvents: true,
    usage: `hub ${options.name} [targets...] [options] [-- tool arguments]`,
  };
}

async function runScriptCommand(
  context: CommandContext,
  options: ScriptCommandOptions,
  script: string,
): Promise<number> {
  const { reporter, selection } = context;
  const root = context.workspace.root;
  const runnable = selection.targets.filter(
    ({ package: workspacePackage }) => workspacePackage.scripts[script] !== undefined,
  );
  const skipped = selection.targets.length - runnable.length;

  if (selection.unownedPaths.length > 0) {
    reporter.warn(
      `\`hub ${options.name}\` runs package scripts and ignored ${selection.unownedPaths.length} path(s) outside every package.`,
    );
  }
  if (runnable.length === 0) {
    reporter.warn(`No selected package defines a "${script}" script.`);
    return EXIT_SUCCESS;
  }
  if (options.isInteractive === true && runnable.length > 1) {
    const names = runnable.map(({ package: workspacePackage }) => workspacePackage.name).join(", ");
    reporter.error(`\`hub ${options.name}\` runs one package at a time, but ${runnable.length} matched: ${names}.`);
    return EXIT_FAILURE;
  }

  const reuse = context.options.isDryRun ? undefined : openCommandReuse(context);
  const { passed, pending } = await splitPassed(
    context,
    script,
    runnable,
    options.reusesPasses === true ? reuse : undefined,
  );
  const pathsByName = new Map(runnable.map(({ package: workspacePackage, paths }) => [workspacePackage.name, paths]));
  const runPackages =
    options.includesDependencies === true
      ? collectScriptPackages(context, pending, script)
      : pending.map(({ package: workspacePackage }) => workspacePackage);
  const isInteractive = options.isInteractive === true;
  const concurrency = isInteractive ? 1 : context.options.concurrency;
  // Shared among the packages that will run, not the width asked for: one package
  // selected out of a run allowed six gets the whole pool.
  const share =
    options.workerPool === undefined
      ? { concurrency }
      : shareWorkers(options.workerPool, Math.max(1, Math.min(concurrency, runPackages.length)));
  const runs = runPackages.map<PackageRun>((workspacePackage) => {
    const spec = buildScriptSpec(
      workspacePackage,
      script,
      [
        ...(options.forwardsPaths === true ? (pathsByName.get(workspacePackage.name) ?? []) : []),
        ...context.passthrough,
      ],
      root,
    );
    return {
      isNarrowed: context.passthrough.length > 0 || (pathsByName.get(workspacePackage.name) ?? []).length > 0,
      spec:
        options.workerPool === undefined || share.workersPerPackage === undefined
          ? spec
          : withWorkerCount(spec, options.workerPool.variable, share.workersPerPackage),
      workspacePackage,
    };
  });

  const prerequisite = options.buildsDependencies === true ? "build" : options.prerequisite;
  const prerequisiteRuns =
    options.buildsDependencies === true
      ? buildDependencyRuns(context, pending, script, root)
      : prerequisite === undefined
        ? []
        : buildPrerequisiteRuns(context, prerequisite, pending, options.preparesApplications);
  // Preparation runs ahead of the builds: it is the cheaper of the two, and a
  // missing browser should not be reported only after a build has finished.
  const prepareSpecs =
    options.prepare === undefined
      ? []
      : await options.prepare(
          context,
          runnable.map(({ package: workspacePackage }) => workspacePackage),
        );

  if (context.options.isDryRun) {
    reporter.step(`Would run \`${script}\` in ${runs.length} package(s)`);
    for (const spec of [
      ...prepareSpecs,
      ...prerequisiteRuns.map(({ spec }) => spec),
      ...runs.map(({ spec }) => spec),
    ]) {
      reporter.detail(`  ${spec.cwd}: ${formatCommand(spec)}`);
    }
    return EXIT_SUCCESS;
  }

  const isVerbose = context.options.isVerbose;
  const timeoutMs = isInteractive ? undefined : context.options.timeoutMs;
  const settings: RunSettings = {
    bails: context.options.shouldBail,
    concurrency,
    respectsDependencies: options.includesDependencies === true,
    // Streaming interleaves two packages into one unreadable transcript, so it is
    // only ever done when a single package holds the terminal.
    showsPassing: isInteractive || isVerbose,
    // An `--events` run sends every package's output as it comes, each line naming its package.
    streams: context.events !== undefined || isInteractive || (isVerbose && concurrency === 1),
    timeoutMs,
    registersServers: isInteractive && SERVER_SCRIPTS.has(script),
  };

  if (prepareSpecs.length > 0 && !settings.streams) {
    // Installing a browser is the one supporting step that can run for minutes,
    // and it says nothing while it does. Naming it keeps the wait explained.
    reporter.blank();
    reporter.step(`preparing › ${prepareSpecs.length} step(s)`);
  }
  const prepareFailure = await runSupportingCommands(context, prepareSpecs, settings);
  if (prepareFailure !== undefined) {
    reporter.error(prepareFailure);
    return EXIT_FAILURE;
  }

  // A server holds the terminal one package at a time, but the builds before it
  // do not need to: they run at the requested width and report as `hub build`
  // does, saying nothing unless one fails. `--verbose` keeps them streaming, one
  // at a time, since streaming two at once interleaves their output.
  const buildSettings: RunSettings = {
    ...settings,
    reuse,
    ...(isInteractive && !isVerbose && context.events === undefined
      ? { concurrency: context.options.concurrency, showsPassing: false, streams: false }
      : {}),
  };
  if (!(await runPrerequisiteRuns(context, prerequisite ?? "", script, prerequisiteRuns, buildSettings))) {
    return EXIT_FAILURE;
  }

  if (!settings.streams) {
    reporter.blank();
    reporter.step(`${script} › ${runs.length + passed.size} package(s)`);
  }
  const startedAt = performance.now();
  // Builds run at the requested width; only the script itself draws on the pool.
  const runBatch = async (): Promise<SummaryRow[]> =>
    runPackageBatch(context, script, runs, {
      ...settings,
      slots:
        options.withSlots === undefined
          ? undefined
          : {
              hold: options.withSlots,
              variable: share.workersPerPackage === undefined ? undefined : options.workerPool?.variable,
              wanted: share.workersPerPackage ?? givenWorkers(options.workerPool),
            },
      concurrency: share.concurrency,
      reuse: script === BUILD_SCRIPT || options.reusesPasses === true ? reuse : undefined,
    });
  const ran =
    runs.length === 0
      ? []
      : script === BUILD_SCRIPT
        ? await withBuildLock(root, runBatch)
        : options.exclusive === undefined
          ? await runBatch()
          : await options.exclusive(root, runBatch);
  const rows = [...passed.values(), ...ran];
  const hasFailure = rows.some(({ status }) => status === "failed" || status === "timed-out");

  reporter.blank();
  // A passing run is reported by its tally; the table is what a failure needs, so
  // it lists only the packages that did not pass.
  if (hasFailure || isVerbose) {
    reporter.summarize(isVerbose ? rows : rows.filter(({ status }) => status !== "passed"));
  }
  reporter.tally(rows, performance.now() - startedAt);
  reportUnchanged(context, rows);
  if (skipped > 0) {
    reporter.detail(`  ${skipped} package(s) without a "${script}" script were skipped.`);
  }
  return hasFailure ? EXIT_FAILURE : EXIT_SUCCESS;
}

/**
 * Runs the commands a script depends on, stopping at the first failure.
 *
 * Later commands are abandoned rather than run: the script they support is not
 * going to run either way, so continuing only delays the message that explains
 * why.
 * @param context Command invocation.
 * @param specs Commands to run in order.
 * @returns Message describing the first failure, or `undefined` when all succeeded.
 */
async function runSupportingCommands(
  context: CommandContext,
  specs: readonly CommandSpec[],
  settings: RunSettings,
): Promise<string | undefined> {
  let failure: string | undefined;

  await mapSeries(specs, async (spec) => {
    if (failure !== undefined) {
      return;
    }
    const outcome = await execute(spec, {
      ...childOutput(context, settings.streams),
      timeoutMs: settings.timeoutMs,
    });
    // A supporting step is reported on the same terms as the packages it runs
    // for: silent when it worked and nobody asked, printed when it did not.
    if (!settings.streams && (settings.showsPassing || !outcome.isSuccess)) {
      context.reporter.blank();
      context.reporter.info(await prepareCapturedOutput(context, outcome.output ?? ""));
    }
    if (!outcome.isSuccess) {
      failure = `Required step \`${formatCommand(spec)}\` failed in ${spec.cwd}.`;
    }
  });
  return failure;
}

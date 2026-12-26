import type { OverBudgetDocument } from "../checks/agent-document-budgets.ts";
import type { CheckExceptions } from "../checks/exceptions.ts";
import { runCheckRules, type Finding } from "../checks/rule.ts";
import { mapConcurrent } from "../process/concurrency.ts";
import { CHECKER_SLOTS } from "../process/machine-slots.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import type { SummaryRow } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";
import { openCommandReuse, type ScriptCommandOptions } from "./script-command.ts";

interface PackageReport {
  workspacePackage: WorkspacePackage;
  findings: Finding[];
  /** Waived codes that actually suppressed a finding. */
  waivedCodes: string[];
  /** Waived codes that suppressed nothing, meaning the register entry is dead. */
  unusedWaivers: string[];
  appliedRules: number;
}

interface CheckReport {
  packages: PackageReport[];
  /** Register entries naming a package that is not in the workspace. */
  unknownPackages: string[];
  /** Agent documents larger than their size budget. */
  overBudgetDocuments: OverBudgetDocument[];
}

function inspectPackage(
  workspacePackage: WorkspacePackage,
  waived: ReadonlySet<string>,
  results: readonly Finding[][],
  appliedRules: number,
): PackageReport {
  const reported = results.flat();
  const findings = reported.filter(({ code }) => !waived.has(code));
  const suppressed = new Set(reported.filter(({ code }) => waived.has(code)).map(({ code }) => code));
  return {
    appliedRules,
    findings,
    unusedWaivers: [...waived].filter((code) => !suppressed.has(code)).sort(),
    waivedCodes: [...suppressed].sort(),
    workspacePackage,
  };
}

/**
 * Lists register entries that name a package outside the current selection scope.
 *
 * Only a whole-workspace run can tell a stale package name apart from one that
 * simply was not selected, so a narrowed run reports nothing.
 * @param context Command invocation.
 * @param exceptions Parsed exception register.
 * @returns Register package names with no workspace package, or an empty list.
 */
function findUnknownRegisterPackages(context: CommandContext, exceptions: CheckExceptions): string[] {
  if (context.selection.targets.length !== context.workspace.packages.length) {
    return [];
  }
  const names = new Set(context.workspace.packages.map(({ name }) => name));
  return [...exceptions.keys()].filter((name) => !names.has(name)).sort();
}

async function inspectPackages(context: CommandContext): Promise<CheckReport> {
  // The rules pull in a Markdown parser, which every other command can do without.
  const { loadCheckExceptions } = await import("../checks/exceptions.ts");
  const { createCheckRules } = await import("../checks/registry.ts");
  const { findOverBudgetAgentDocuments } = await import("../checks/agent-document-budgets.ts");
  const [exceptions, rules] = [
    await loadCheckExceptions(context.workspace.root),
    createCheckRules(context.workspace, openCommandReuse(context)),
  ];
  const packages = context.selection.targets.map(({ package: workspacePackage }) => workspacePackage);

  const reports = await mapConcurrent(packages, context.options.concurrency, async (workspacePackage) => {
    const applicable = rules.filter((rule) => rule.appliesTo(workspacePackage));
    const results = await runCheckRules(applicable, {
      includePack: context.options.includePack,
      package: workspacePackage,
      timeoutMs: context.options.timeoutMs,
    });
    return inspectPackage(
      workspacePackage,
      exceptions.get(workspacePackage.name) ?? new Set(),
      results,
      applicable.length,
    );
  });

  return {
    overBudgetDocuments: await findOverBudgetAgentDocuments(context.workspace.root),
    packages: reports,
    unknownPackages: findUnknownRegisterPackages(context, exceptions),
  };
}

function describeStatus(report: PackageReport): SummaryRow {
  const { appliedRules, findings, waivedCodes, workspacePackage } = report;
  const waived = waivedCodes.length === 0 ? "" : `, ${waivedCodes.length} waived`;
  if (appliedRules === 0) {
    return { detail: "no rules apply", label: workspacePackage.name, status: "skipped" };
  }
  const errors = findings.filter(({ severity }) => severity === "error").length;
  if (findings.length === 0) {
    return { detail: `${appliedRules} rule(s)${waived}`, label: workspacePackage.name, status: "passed" };
  }
  return {
    detail: `${errors} error(s), ${findings.length - errors} warning(s)${waived}`,
    label: workspacePackage.name,
    status: errors > 0 ? "failed" : "warned",
  };
}

/**
 * Prints one package's findings.
 *
 * Findings go to stdout rather than to `reporter.warn` and `reporter.error`,
 * which carry operational diagnostics. A compliance report is what the command
 * produces, not a complaint about running it, and splitting the block across two
 * streams would let the terminal interleave it out of order.
 * @param context Command invocation.
 * @param packageReport Inspection results for one package.
 */
function reportFindings(context: CommandContext, packageReport: PackageReport): void {
  if (packageReport.findings.length === 0) {
    return;
  }
  context.reporter.blank();
  context.reporter.step(packageReport.workspacePackage.name);
  for (const finding of packageReport.findings) {
    const location =
      finding.location === undefined
        ? packageReport.workspacePackage.location
        : `${packageReport.workspacePackage.location}/${finding.location}`;
    context.reporter.info(`  ${finding.severity === "error" ? "error" : "warn "}  ${location}`);
    context.reporter.detail(`         ${finding.code}: ${finding.message}`);
  }
}

/**
 * Reports exception register entries that no longer waive anything.
 *
 * A waiver that suppresses nothing is indistinguishable from a typo, so it is
 * surfaced rather than left to look effective.
 * @param context Command invocation.
 * @param report Inspection results for the whole run.
 */
function reportDeadWaivers(context: CommandContext, report: CheckReport): void {
  const unused = report.packages.filter(({ unusedWaivers }) => unusedWaivers.length > 0);
  if (unused.length === 0 && report.unknownPackages.length === 0) {
    return;
  }
  context.reporter.blank();
  context.reporter.step("Exception register");
  for (const { unusedWaivers, workspacePackage } of unused) {
    context.reporter.info(`  warn   ${workspacePackage.name}`);
    context.reporter.detail(`         waives nothing: ${unusedWaivers.join(", ")}`);
  }
  for (const name of report.unknownPackages) {
    context.reporter.info(`  warn   ${name}`);
    context.reporter.detail(`         no workspace package has this name`);
  }
}

function formatKib(bytes: number): string {
  return `${Number((bytes / 1024).toFixed(1))} KiB`;
}

/**
 * Reports the documents agents read that have grown past their size budget.
 *
 * They belong to no package, so they are measured on every run whatever it selects.
 * Growth is for review to notice, so this never changes the exit code.
 * @param context Command invocation.
 * @param documents Agent documents over their budget.
 */
function reportOverBudgetDocuments(context: CommandContext, documents: readonly OverBudgetDocument[]): void {
  if (documents.length === 0) {
    return;
  }
  context.reporter.blank();
  context.reporter.step("Agent document budgets");
  for (const { budget, path, size } of documents) {
    context.reporter.info(`  warn   ${path}`);
    context.reporter.detail(
      `         ${size} bytes (${formatKib(size)}), over its ${formatKib(budget)} budget (${budget} bytes)`,
    );
  }
}

function reportRun(context: CommandContext, report: CheckReport): void {
  for (const packageReport of report.packages) {
    reportFindings(context, packageReport);
  }
  reportDeadWaivers(context, report);
  reportOverBudgetDocuments(context, report.overBudgetDocuments);
  const rows = report.packages.map(describeStatus);
  context.reporter.blank();
  // The findings above are the report; a table repeating that everything else
  // complied is the part nobody reads.
  if (context.options.isVerbose) {
    context.reporter.summarize(rows);
  } else {
    context.reporter.summarize(rows.filter(({ status }) => status === "failed" || status === "warned"));
  }
  context.reporter.tally(rows);
}

/**
 * Creates the command that checks packages against the repository specs.
 *
 * Every selected package is inspected before anything is printed, so one
 * non-compliant package cannot hide the rest. Only errors fail the run;
 * SHOULD-level rules report as warnings, and the exception register waives
 * individual check codes.
 * @param options How the inspection shares the machine with other runs.
 * @returns Command definition ready for registration.
 */
export function createCheckCommand({ withSlots }: Pick<ScriptCommandOptions, "withSlots"> = {}): CommandDefinition {
  return {
    name: "check",
    run: async (context) => {
      const inspect = async (): Promise<CheckReport> => inspectPackages(context);
      const checkReport =
        withSlots === undefined
          ? await inspect()
          : await withSlots({ root: context.workspace.root, wanted: CHECKER_SLOTS }, inspect);
      const hasError = checkReport.packages.some(({ findings }) =>
        findings.some(({ severity }) => severity === "error"),
      );
      if (context.options.wantsJson) {
        writeMachineResult(context.reporter, {
          command: "check",
          outcome: hasError ? "failed" : "passed",
          results: checkReport.packages.map(({ findings, unusedWaivers, waivedCodes, workspacePackage }) => ({
            findings,
            package: workspacePackage.name,
            unusedWaivers,
            waived: waivedCodes.length,
          })),
          selection: checkReport.packages.map(({ workspacePackage }) => workspacePackage.name),
        });
      } else {
        reportRun(context, checkReport);
      }
      return hasError ? EXIT_FAILURE : EXIT_SUCCESS;
    },
    // The budgeted documents belong to no package, so a change to nothing else
    // selects no package and is exactly the change most likely to grow them.
    reportUnselected: async (context) => {
      if (context.options.wantsJson) {
        return;
      }
      const { findOverBudgetAgentDocuments } = await import("../checks/agent-document-budgets.ts");
      reportOverBudgetDocuments(context, await findOverBudgetAgentDocuments(context.workspace.root));
    },
    summary: "Check packages against the lifecycle and documentation specs.",
    supportsEvents: true,
    supportsJson: true,
    usage: "hub check [targets...] [--pack] [--json]",
  };
}

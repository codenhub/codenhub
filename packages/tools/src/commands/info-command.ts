import { mapConcurrent } from "../process/concurrency.ts";
import { listTags, runGit } from "../release/published-tags.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import { readPackageInfo, readRegistry, type PackageInfo, type PackageInfoSources } from "../workspace/package-info.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";

const REGISTRY_FLAG = "--registry";

function describeRelease(info: PackageInfo): string {
  if (info.release === null) {
    return info.isPrivate ? "private, never released" : "release position unavailable";
  }
  const { commitsSince, isVersionRaised, tag } = info.release;
  if (tag === null) {
    return `never released; ${info.version ?? "no version"} would be the first`;
  }
  if (commitsSince === 0) {
    return `nothing since ${tag}`;
  }
  const raised = isVersionRaised ? `version raised to ${info.version}` : "version not raised";
  return `${commitsSince} commit(s) since ${tag}, ${raised}`;
}

function describeTranslations(info: PackageInfo): string | undefined {
  const { translations } = info;
  if (translations === null || translations.count === 0) {
    return undefined;
  }
  const behind = translations.stale.length + translations.unsourced.length;
  return behind === 0
    ? `${translations.count} translation(s), all current`
    : `${translations.count} translation(s), ${behind} behind their English`;
}

function report(context: CommandContext, results: readonly PackageInfo[]): void {
  for (const info of results) {
    context.reporter.blank();
    context.reporter.step(`${info.package}${info.version === null ? "" : ` ${info.version}`}`);
    const visibility = info.isPrivate ? "private" : "public";
    context.reporter.info(`  ${visibility}${info.status === null ? "" : ` · ${info.status}`} · ${info.location}`);
    context.reporter.info(`  ${describeRelease(info)}`);
    if (info.registry !== undefined) {
      context.reporter.info(
        info.registry === null ? "  npm: unavailable" : `  npm: ${info.registry.version ?? "not published"}`,
      );
    }
    const translations = describeTranslations(info);
    if (translations !== undefined) {
      context.reporter.info(`  ${translations}`);
    }
    if (info.documentation !== null && info.documentation.missing.length > 0) {
      context.reporter.info(`  documentation lacks ${info.documentation.missing.join(", ")}`);
    }
    if (info.environments.length > 0) {
      context.reporter.detail(`  environments: ${info.environments.join(", ")}`);
    }
    for (const error of info.errors) {
      context.reporter.warn(`  ${error}`);
    }
  }
}

/**
 * Creates the command that reports what each selected package is.
 *
 * It gathers facts other commands each own a part of, so a person or a program
 * reads them in one place, judged by this branch's own rules. It reads local
 * release tags without fetching, and asks npm only with `--registry`, since the
 * registry is slow, rate-limited, and unavailable offline.
 * @param sources Readers for history, translations, size, and the registry, replaced in tests.
 * @returns Command definition ready for registration.
 */
export function createInfoCommand(sources: Partial<Omit<PackageInfoSources, "root">> = {}): CommandDefinition {
  return {
    name: "info",
    run: async (context) => {
      const wantsRegistry = context.passthrough.includes(REGISTRY_FLAG);
      const packages = context.selection.targets.map(({ package: workspacePackage }) => workspacePackage);
      // Listed once for the run rather than once per package. When it fails, each package lists them
      // again and reports the failure as its own.
      const tags = packages.some(({ isPrivate }) => !isPrivate)
        ? await listTags(context.workspace.root, sources.git ?? runGit).catch(() => undefined)
        : undefined;
      const results = await mapConcurrent(packages, context.options.concurrency, async (workspacePackage) =>
        readPackageInfo(workspacePackage, {
          ...sources,
          readRegistry: wantsRegistry ? (sources.readRegistry ?? readRegistry) : undefined,
          root: context.workspace.root,
          tags,
        }),
      );
      // A fact that could not be read is reported, not hidden; the run still fails so a script notices.
      const outcome = results.some(({ errors }) => errors.length > 0) ? "failed" : "passed";
      if (context.options.wantsJson) {
        writeMachineResult(context.reporter, {
          command: "info",
          outcome,
          results,
          selection: results.map(({ package: name }) => name),
        });
      } else {
        report(context, results);
      }
      return outcome === "passed" ? EXIT_SUCCESS : EXIT_FAILURE;
    },
    summary: "Report what each selected package is: version, release position, translations, size, environments.",
    supportsJson: true,
    usage: `hub info [targets...] [${REGISTRY_FLAG}] [--json]`,
  };
}

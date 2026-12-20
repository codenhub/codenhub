import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { listPackageFiles } from "../documentation/package-documentation.ts";
import { parseTranslationPath } from "../documentation/translation-paths.ts";
import {
  findStaleTranslations,
  hashBlobs,
  listSourcedTranslations,
  readTranslationSurfaces,
  replaceTranslationSource,
  validateTranslations,
  type BlobHasher,
} from "../documentation/translations.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import type { SummaryRow } from "../reporting/reporter.ts";
import type { PackageSelection } from "../workspace/select-packages.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandDefinition } from "./definition.ts";

const NAME = "translations:stamp";

/** What the command did, or on a dry run would do, with one translation. */
type StampOutcome = "stamped" | "would-stamp" | "current" | "skipped";

/** One translation's entry in the command's result. */
interface StampResult {
  /** Package name. */
  package: string;
  /** Package-relative path of the translation. */
  translation: string;
  /** Package-relative path of the English it translates. */
  english: string;
  outcome: StampOutcome;
  /** Blob ID recorded, or that would be, for a stamped translation. */
  source?: string;
  /** Why a skipped translation was left as it was. */
  reason?: string;
}

/** Whether a path selector, if any, names the translation or the English it translates. */
function isSelected(paths: readonly string[], translation: string, english: string): boolean {
  return (
    paths.length === 0 ||
    paths.some((path) => [translation, english].some((file) => file === path || file.startsWith(`${path}/`)))
  );
}

/**
 * Decides what to do with each translation in one package, without writing.
 *
 * Only a translation the translation check would accept as current, once its
 * `source` named the English as it stands, is stamped: its headings, `order`,
 * and `curated` must already match the English, so a translation nobody
 * brought up to date after a structural change is left stale.
 */
async function planPackage(
  { package: workspacePackage, paths }: PackageSelection,
  hash: BlobHasher,
): Promise<StampResult[]> {
  const files = await listPackageFiles(workspacePackage.directory);
  const { graph, sources } = await readTranslationSurfaces(workspacePackage.directory, files);
  const issues = validateTranslations(graph, sources);
  const blockers = new Map<string, string[]>();
  for (const issue of issues.filter(({ severity }) => severity === "error")) {
    blockers.set(issue.sourcePath, [...(blockers.get(issue.sourcePath) ?? []), issue.message]);
  }
  const base = { package: workspacePackage.name };
  const sourced = listSourcedTranslations(graph.files, sources).filter(({ packagePath, englishPath }) =>
    isSelected(paths, packagePath, englishPath),
  );
  const stale = new Map(
    (await findStaleTranslations(workspacePackage.directory, sourced, hash)).map((entry) => [entry.packagePath, entry]),
  );
  // A translation with no valid source has nothing to rewrite: adding one is a
  // claim about which English it was made from, which only its author can make.
  const unsourced = issues.flatMap(({ code, message, sourcePath }): StampResult[] => {
    const english = parseTranslationPath(sourcePath)?.englishPath;
    return code !== "invalid-source" || english === undefined || !isSelected(paths, sourcePath, english)
      ? []
      : [{ ...base, english, outcome: "skipped", reason: message, translation: sourcePath }];
  });
  const planned = sourced.map(({ englishPath, packagePath }): StampResult => {
    const entry = { ...base, english: englishPath, translation: packagePath };
    const current = stale.get(packagePath)?.current;
    if (current === undefined) {
      return { ...entry, outcome: "current" };
    }
    const reasons = blockers.get(packagePath);
    return reasons === undefined
      ? { ...entry, outcome: "stamped", source: current }
      : { ...entry, outcome: "skipped", reason: reasons.join(" ") };
  });
  return [...planned, ...unsourced].sort((left, right) => (left.translation < right.translation ? -1 : 1));
}

async function stampFile(directory: string, result: StampResult): Promise<StampResult> {
  const path = join(directory, result.translation);
  const translation = parseTranslationPath(result.translation)!;
  const replaced = replaceTranslationSource(translation, await readFile(path, "utf8"), result.source!);
  if (replaced === undefined) {
    const reason = "its source is written in a form this command cannot rewrite; record it as `source: <blob ID>`.";
    return { ...result, outcome: "skipped", reason, source: undefined };
  }
  await writeFile(path, replaced, "utf8");
  return result;
}

function toRow(location: string, result: StampResult): SummaryRow {
  const label = `${location}/${result.translation}`;
  switch (result.outcome) {
    case "stamped":
      return { detail: "stamped", label, status: "passed" };
    case "would-stamp":
      return { detail: "would stamp", label, status: "passed" };
    case "current":
      return { detail: "current", label, status: "passed" };
    case "skipped":
      return { detail: `not stamped: ${result.reason}`, label, status: "failed" };
  }
}

/**
 * Creates the command that records, in each translation the selection names,
 * the blob ID of the English as it stands.
 *
 * It records a translation someone has brought up to date; it does not
 * translate. A translation whose structure no longer matches the English is
 * left stale and fails the run, as is one with no `source` to rewrite.
 * @param hash Blob hasher, defaulting to `git hash-object`. Injected by tests.
 * @returns Command definition ready for registration.
 */
export function createTranslationsStampCommand(hash: BlobHasher = hashBlobs): CommandDefinition {
  return {
    name: NAME,
    run: async (context) => {
      const results = await Promise.all(
        context.selection.targets.map(async (target) => {
          const planned = await planPackage(target, hash);
          if (context.options.isDryRun) {
            return planned.map((result) =>
              result.outcome === "stamped" ? { ...result, outcome: "would-stamp" as const } : result,
            );
          }
          return Promise.all(
            planned.map(async (result) =>
              result.outcome === "stamped" ? stampFile(target.package.directory, result) : result,
            ),
          );
        }),
      );
      const isPassed = results.flat().every(({ outcome }) => outcome !== "skipped");
      if (context.options.wantsJson) {
        writeMachineResult(context.reporter, {
          command: NAME,
          outcome: isPassed ? "passed" : "failed",
          results: results.flat(),
          selection: context.selection.targets.map(({ package: workspacePackage }) => workspacePackage.name),
        });
      } else {
        const rows = context.selection.targets.flatMap(({ package: workspacePackage }, index) =>
          results[index]!.map((result) => toRow(workspacePackage.location, result)),
        );
        if (rows.length === 0) {
          context.reporter.detail("  No translations to stamp.");
        }
        context.reporter.summarize(rows);
        context.reporter.blank();
        context.reporter.tally(rows);
      }
      return isPassed ? EXIT_SUCCESS : EXIT_FAILURE;
    },
    summary: "Record the English's current blob ID as the source of each translation you have brought up to date.",
    supportsJson: true,
    usage: "hub translations:stamp [targets...] [--dry-run] [--json]",
  };
}

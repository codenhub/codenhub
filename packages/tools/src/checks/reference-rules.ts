import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import type { Reuse } from "../cache/reuse.ts";
import { parseReferenceConfig } from "../documentation/reference-config.ts";
import { findEmptySections } from "../documentation/reference-model.ts";
import { hasContentDrift } from "../generators/generator.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { CheckRule, Finding } from "./rule.ts";

const REFERENCE_DIR = "docs/reference";
const MANIFEST = "package.json";
/** Names the rule among the results of earlier runs, where package scripts have their own names. */
const REMEMBERED_AS = "check:reference";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hasReferenceConfig(workspacePackage: WorkspacePackage): boolean {
  try {
    return parseReferenceConfig(workspacePackage.manifest, `${workspacePackage.location}/${MANIFEST}`) !== null;
  } catch {
    // A malformed config still opts the package in; `run` reports the problem.
    return true;
  }
}

async function listFiles(root: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        return listFiles(root, relative);
      }
      return [relative];
    }),
  );
  return nested.flat();
}

async function run(workspacePackage: WorkspacePackage): Promise<Finding[]> {
  let config;
  try {
    config = parseReferenceConfig(workspacePackage.manifest, `${workspacePackage.location}/${MANIFEST}`);
  } catch (error) {
    return [{ code: "reference/entrypoint", location: MANIFEST, message: errorMessage(error), severity: "error" }];
  }
  if (config === null) {
    return [];
  }

  // TypeDoc takes most of a second to load, which a reference already found clean does not need.
  const { analyzeReference, referencePagePath } = await import("../generators/reference-generator.ts");
  let analysis;
  try {
    analysis = await analyzeReference(workspacePackage, config);
  } catch (error) {
    return [{ code: "reference/entrypoint", location: REFERENCE_DIR, message: errorMessage(error), severity: "error" }];
  }

  const findings: Finding[] = [];
  const onDisk = (await listFiles(join(workspacePackage.directory, REFERENCE_DIR))).map(
    (relative) => `${REFERENCE_DIR}/${relative}`,
  );
  const expected = new Map(
    analysis.files.map((file) => [file.path.slice(workspacePackage.location.length + 1), file.contents]),
  );

  if (onDisk.length === 0) {
    findings.push({
      code: "reference/missing",
      location: REFERENCE_DIR,
      message: "Opted into codenhub.docs.reference, but docs/reference/ is absent. Run `pnpm generate`.",
      severity: "error",
    });
  } else {
    const drift = await Promise.all(
      [...expected].map(async ([relative, contents]): Promise<Finding | undefined> => {
        const authored = await readFile(join(workspacePackage.directory, relative), "utf8").catch(() => undefined);
        return authored === undefined || hasContentDrift(contents, authored)
          ? {
              code: "reference/drift",
              location: relative,
              message: "Generated reference page is out of date. Run `pnpm generate`.",
              severity: "error",
            }
          : undefined;
      }),
    );
    findings.push(...drift.filter((finding): finding is Finding => finding !== undefined));
  }

  const hasSibling = await stat(join(workspacePackage.directory, `${REFERENCE_DIR}.md`)).then(
    (info) => info.isFile(),
    () => false,
  );
  for (const relative of [...onDisk, ...(hasSibling ? [`${REFERENCE_DIR}.md`] : [])]) {
    if (!expected.has(relative)) {
      findings.push({
        code: "reference/unexpected-file",
        location: relative,
        message: "Not produced by the reference generator; delete it or fix the entrypoint that should produce it.",
        severity: "error",
      });
    }
  }

  for (const unsupported of analysis.model.unsupported) {
    findings.push({
      code: "reference/unsupported-export",
      location: `${MANIFEST} (${unsupported.subpath})`,
      message: `Export "${unsupported.name}" has a declaration kind the reference page model does not cover.`,
      severity: "error",
    });
  }

  const pageOf = (entry: { page?: string; subpath: string }) =>
    `${REFERENCE_DIR}/${referencePagePath(entry, analysis.model.entrypoints)}`;

  for (const reference of analysis.model.unresolved) {
    const origin = reference.declaredIn === undefined ? "" : ` (declared in ${reference.declaredIn})`;
    findings.push({
      code: "reference/unresolved-type",
      location: pageOf(reference),
      message: `The public signature of "${reference.symbol}" names "${reference.name}"${origin}, which no reference page documents.`,
      severity: "error",
    });
  }

  for (const empty of findEmptySections(analysis.model)) {
    const detail = empty.reason === "no members" ? "a namespace with no members" : "no declaration signature";
    findings.push({
      code: "reference/empty-section",
      location: pageOf(empty),
      message: `Section "${empty.section}" renders ${detail}.`,
      severity: "error",
    });
  }

  // A warning, not an error: the page still documents every symbol, but without a
  // summary the site and search have nothing to say about it.
  for (const entrypoint of analysis.model.entrypoints) {
    if (entrypoint.page === undefined && entrypoint.description === undefined) {
      findings.push({
        code: "reference/missing-description",
        location: pageOf(entrypoint),
        message: `Entrypoint "${entrypoint.subpath}" has no summary for its page description; add a \`@packageDocumentation\` comment to its entry module.`,
        severity: "warning",
      });
    }
  }

  return findings;
}

/**
 * Builds the rule that enforces `docs/specs/packages-reference.md`.
 *
 * It applies to a package whose `codenhub.docs.reference` is an object, and
 * regenerates that package's reference to compare it against what is committed:
 * a missing area, a stale or unexpected page, an unresolved or colliding
 * entrypoint, an unsupported export kind, a public signature naming a type the
 * reference documents nowhere, and a section that renders empty, as errors; an
 * entrypoint page with no `@packageDocumentation` summary, as a warning. Source documentation coverage is
 * owned by the `undocumented-export` rule.
 * @param reuse Results of earlier runs. A package without findings is not analyzed again until what
 * its reference is generated from changes, since the analysis takes seconds.
 * @returns The `reference` rule, ready for registration.
 */
export function createReferenceRules(reuse?: Reuse): CheckRule[] {
  return [
    {
      appliesTo: hasReferenceConfig,
      name: "reference",
      run: async ({ package: workspacePackage }) => {
        if ((await reuse?.find(workspacePackage, REMEMBERED_AS)) === true) {
          return [];
        }
        const record = await reuse?.begin(workspacePackage, REMEMBERED_AS);
        const findings = await run(workspacePackage);
        if (findings.length === 0) {
          await record?.();
        }
        return findings;
      },
      summary: "Generated docs/reference/ is present, current, and complete for opted-in packages.",
    },
  ];
}

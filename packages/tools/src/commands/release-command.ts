import { mapConcurrent, mapSeries } from "../process/concurrency.ts";
import { cutRelease } from "../release/cut.ts";
import { fetchReleaseTags, listTags, runGit, type GitRunner } from "../release/published-tags.ts";
import {
  checkSize,
  readPackageReadiness,
  type PackageReadiness,
  type ReadinessCheck,
  type ReadinessOptions,
  type SizeChecker,
} from "../release/readiness.ts";
import { parseSizeReport, SIZE_FILE, type SizeReport } from "../release/size-report.ts";
import { readUnreleasedChanges, resolveLatestReleaseTag } from "../release/unreleased.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import type { SummaryRow } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";
import type { CommandResolver } from "./verify-command.ts";

const SKIP_VERIFY_FLAG = "--skip-verify";
const CUT_FLAG = "--cut";
const UNRELEASED_FLAG = "--unreleased";

function toSummaryRow(readiness: PackageReadiness): SummaryRow {
  const blocked = readiness.checks.filter(({ status }) => status === "blocked").length;
  const unknown = readiness.checks.filter(({ status }) => status === "unknown").length;
  if (blocked > 0) {
    return {
      detail: `${blocked} blocker(s)`,
      label: readiness.workspacePackage.name,
      status: "failed",
    };
  }
  return unknown > 0
    ? { detail: `${unknown} unresolved`, label: readiness.workspacePackage.name, status: "warned" }
    : { detail: "ready to publish", label: readiness.workspacePackage.name, status: "passed" };
}

/**
 * Where a package stands on the way to npm, and what to run next.
 *
 * - `cut`: the manifest's version already has its release tag, so the next release starts by cutting a new version.
 * - `fix`: a precondition blocks; `steps` names each blocker.
 * - `tag`: nothing blocks, so the merge that carries this version is tagged, which publishes it.
 * - `unknown`: git could not list the release tags, so the stage cannot be told.
 */
export type ReleaseStage = "cut" | "fix" | "tag" | "unknown";

/** The next step towards publishing one package. */
export interface ReleaseNextStep {
  stage: ReleaseStage;
  /** What to do, in order, with the exact commands. */
  steps: string[];
}

/** What a package costs now and what it cost at its last release, entrypoint by entrypoint. */
export interface ReleaseSize {
  /** What the build measured now, or `null` when the package did not build. */
  measured: SizeReport | null;
  /** The newest release tag, pre-releases included, or `null` for a package never released. */
  releasedTag: string | null;
  /** The `size.json` that tag carries, or `null` when it carries none or there is no tag. */
  released: SizeReport | null;
}

/** One package in `hub release --json`. */
export interface ReleaseReadinessResult {
  package: string;
  /** Manifest version, or `null` when the manifest declares none. */
  version: string | null;
  /** Package directory relative to the repository root. */
  location: string;
  /** Every precondition, in reporting order. */
  checks: ReadinessCheck[];
  size: ReleaseSize;
  next: ReleaseNextStep;
}

/**
 * The steps that publish a cut version once it is merged. A first release is
 * published by hand: npm cannot configure a trusted publisher for a name it
 * does not have yet, so the workflow cannot publish it, and the tag is pushed
 * once npm has it.
 * @param name Package name.
 * @param tag Release tag for the version, such as `@codenhub/error@0.4.0`.
 * @param isFirstRelease Whether the package has no release tag yet.
 * @returns The steps, each with its command.
 */
function tagSteps(name: string, tag: string, isFirstRelease: boolean): string[] {
  return isFirstRelease
    ? [
        `On the merge, tag it and publish it from your machine, since this is the package's first release: git tag "${tag}" && pnpm hub publish ${name}`,
        `Once npm has it, push the tag: git push origin "${tag}"`,
      ]
    : [`Tag the merge: git tag "${tag}" && git push origin "${tag}"`];
}

function planNext(
  workspacePackage: WorkspacePackage,
  checks: readonly ReadinessCheck[],
  tags: readonly string[] | undefined,
): ReleaseNextStep {
  if (tags === undefined) {
    return { stage: "unknown", steps: ["git could not list the release tags; run `git tag --list` to see why"] };
  }
  const { name } = workspacePackage;
  const { version } = workspacePackage.manifest;
  const tag = typeof version === "string" ? `${name}@${version}` : undefined;
  if (tag !== undefined && tags.includes(tag)) {
    return {
      stage: "cut",
      steps: [`${tag} is released; cut the next version: pnpm hub release ${name} --cut=<major|minor|patch|version>`],
    };
  }
  const blockers = checks.filter(({ status }) => status === "blocked");
  if (tag === undefined || blockers.length > 0) {
    return { stage: "fix", steps: blockers.map((check) => `${check.name}: ${check.detail}`) };
  }
  return {
    stage: "tag",
    steps: [
      "Merge the version into main",
      ...tagSteps(name, tag, !tags.some((candidate) => candidate.startsWith(`${name}@`))),
    ],
  };
}

async function readReleasedSize(
  workspacePackage: WorkspacePackage,
  tag: string | undefined,
  root: string,
  git: GitRunner,
): Promise<SizeReport | null> {
  if (tag === undefined) {
    return null;
  }
  const shown = await git(["show", `${tag}:${workspacePackage.location}/${SIZE_FILE}`], root);
  if (!shown.isSuccess) {
    return null;
  }
  try {
    return parseSizeReport(shown.stdout, `${SIZE_FILE} at ${tag}`);
  } catch {
    return null;
  }
}

function report(
  context: CommandContext,
  results: readonly PackageReadiness[],
  plans: readonly ReleaseNextStep[],
): void {
  results.forEach((readiness, index) => {
    context.reporter.blank();
    context.reporter.step(readiness.workspacePackage.name);
    for (const check of readiness.checks) {
      const marker = check.status === "ready" ? "ok   " : check.status === "blocked" ? "block" : "?    ";
      context.reporter.info(`  ${marker}  ${check.name}`);
      context.reporter.detail(`         ${check.detail}`);
    }
    const plan = plans[index];
    if (plan !== undefined && plan.stage !== "fix") {
      context.reporter.info("  next:");
      plan.steps.forEach((step, number) => context.reporter.detail(`    ${number + 1}. ${step}`));
    }
  });
  context.reporter.blank();
  context.reporter.summarize(results.map(toSummaryRow));
}

function readCutFlag(passthrough: readonly string[]): string | undefined | { error: string } {
  if (passthrough.includes(CUT_FLAG)) {
    return { error: `${CUT_FLAG} takes its value with "=", as ${CUT_FLAG}=minor or ${CUT_FLAG}=0.4.0.` };
  }
  const found = passthrough.find((argument) => argument.startsWith(`${CUT_FLAG}=`));
  return found === undefined ? undefined : found.slice(CUT_FLAG.length + 1);
}

/**
 * Raises one package's version and scaffolds the changelog entry for it.
 *
 * It writes and stops there. Committing and tagging are left to a person
 * because the scaffolded page is deliberately unfinished: what changed for a
 * consumer is the one part of a release no tool can derive, and a cut that
 * committed itself would publish a changelog full of TODO bullets.
 * @param context Command context for this invocation.
 * @param requested A bump name, or an explicit version.
 * @param git Git runner for the release tags.
 * @returns Process exit code.
 */
async function runCut(context: CommandContext, requested: string, git: GitRunner): Promise<number> {
  const packages = context.selection.targets
    .map(({ package: workspacePackage }) => workspacePackage)
    .filter(({ isPrivate }) => !isPrivate);
  if (context.selection.isImplicit || packages.length !== 1) {
    context.reporter.error(`${CUT_FLAG} releases one package; name it, as "pnpm hub release error ${CUT_FLAG}=minor".`);
    return EXIT_FAILURE;
  }
  const [workspacePackage] = packages as [(typeof packages)[number]];

  let result;
  let isFirstRelease;
  try {
    // Fetched first: a clone that never fetched a tag would otherwise re-record
    // a released version, or take a released package for a first release. Read
    // before the cut writes anything, so a failure leaves the package untouched.
    const fetchFailure = await fetchReleaseTags(workspacePackage.directory, git);
    if (fetchFailure !== undefined) {
      context.reporter.warn(`Could not fetch release tags from origin, so this checks local tags: ${fetchFailure}`);
    }
    const tags = await listTags(workspacePackage.directory, git);
    isFirstRelease = !tags.some((tag) => tag.startsWith(`${workspacePackage.name}@`));
    result = await cutRelease(workspacePackage, requested, new Date().toISOString().slice(0, 10), {
      isTagged: async (tag) => tags.includes(tag),
      timeoutMs: context.options.timeoutMs,
    });
  } catch (error) {
    context.reporter.error(error instanceof Error ? error.message : String(error));
    return EXIT_FAILURE;
  }

  context.reporter.step(`${workspacePackage.name} ${result.version}`);
  for (const path of result.written) {
    context.reporter.info(`  wrote  ${workspacePackage.location}/${path}`);
  }
  context.reporter.blank();
  context.reporter.info("Next, in this order:");
  const steps = result.isRecut
    ? ["Commit it, then merge"]
    : [
        `Fill in ${workspacePackage.location}/docs/changelog/${result.version}.md`,
        "Run `pnpm generate` and commit it with everything above, then merge",
      ];
  steps.push(...tagSteps(workspacePackage.name, result.tag, isFirstRelease));
  steps.forEach((step, index) => context.reporter.detail(`  ${index + 1}. ${step}`));
  return EXIT_SUCCESS;
}

/**
 * Lists what each public package has gained since its last release tag.
 *
 * It answers "what would the next release carry" from git rather than from a
 * file someone has to keep current, so it reads nothing but tags and history
 * and skips verification. Tags are fetched first, because a stale local tag
 * list would report commits that already shipped. A shallow clone is refused,
 * because its history stops short without git saying so.
 * @param context Command context for this invocation.
 * @param packages Public packages to report on.
 * @param git Git runner, injected by tests.
 * @returns Process exit code.
 */
async function runUnreleased(
  context: CommandContext,
  packages: readonly WorkspacePackage[],
  git: GitRunner,
): Promise<number> {
  const root = context.workspace.root;
  const shallow = await git(["rev-parse", "--is-shallow-repository"], root);
  if (!shallow.isSuccess || shallow.stdout.trim() !== "false") {
    context.reporter.error("This clone has incomplete history; run `git fetch --unshallow` and try again.");
    return EXIT_FAILURE;
  }
  const fetchFailure = await fetchReleaseTags(root, git);
  if (fetchFailure !== undefined) {
    context.reporter.warn(
      `Could not fetch release tags from origin, so this reports against local tags: ${fetchFailure}`,
    );
  }

  const results = await mapConcurrent(packages, context.options.concurrency, async (workspacePackage) => {
    try {
      return await readUnreleasedChanges(workspacePackage.name, workspacePackage.location, root, git);
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  });

  packages.forEach((workspacePackage, index) => {
    const result = results[index];
    context.reporter.blank();
    context.reporter.step(workspacePackage.name);
    if (result === undefined || result instanceof Error) {
      context.reporter.error(`  ${result?.message ?? "no result"}`);
      return;
    }
    const since = result.tag === undefined ? ", never released" : ` since ${result.tag}`;
    if (result.commits.length === 0) {
      context.reporter.info(`  nothing${since}`);
      return;
    }
    context.reporter.info(`  ${result.commits.length} commit(s)${since}`);
    for (const { hash, subject } of result.commits) {
      context.reporter.detail(`  ${hash}  ${subject}`);
    }
  });
  return results.some((result) => result instanceof Error) ? EXIT_FAILURE : EXIT_SUCCESS;
}

/**
 * Creates the command that reports whether packages could be published.
 *
 * It writes nothing, tags nothing, and publishes nothing. Publishing is
 * irreversible in a way no other repository action is — a version can be
 * deprecated but never replaced — so the tooling stops at the report and leaves
 * the irreversible step to a person.
 *
 * The preconditions are the ones a build and a test run cannot answer: what the
 * registry already has, whether the tarball carries what the manifest promises,
 * whether the source on disk is the source in a commit, and whether `size.json`
 * matches the build. That last one is `hub publish`'s own `size` precondition,
 * so "ready to publish" means `hub publish` will accept the package. Everything
 * else is `hub verify`, which this runs first unless `--skip-verify` says
 * otherwise.
 * @param resolver Resolver for the verification step, defaulting to the command registry.
 * @param readiness Preflight overrides, injected by tests.
 * @param git Git runner for `--unreleased`, injected by tests.
 * @param sizeChecker The `size` precondition, defaulting to building and measuring the package.
 * @returns Command definition ready for registration.
 */
export function createReleaseCommand(
  resolver?: CommandResolver,
  readiness: ReadinessOptions = {},
  git: GitRunner = runGit,
  sizeChecker: SizeChecker = checkSize,
): CommandDefinition {
  return {
    name: "release",
    run: async (context) => {
      const cut = readCutFlag(context.passthrough);
      if (typeof cut === "object" && cut !== undefined) {
        context.reporter.error(cut.error);
        return EXIT_FAILURE;
      }
      const unreleased = context.passthrough.includes(UNRELEASED_FLAG);
      if (unreleased && cut !== undefined) {
        context.reporter.error(`${UNRELEASED_FLAG} and ${CUT_FLAG} are separate modes; run one at a time.`);
        return EXIT_FAILURE;
      }
      if (cut !== undefined) {
        return runCut(context, cut, git);
      }

      const publishable = context.selection.targets
        .map(({ package: workspacePackage }) => workspacePackage)
        .filter((workspacePackage) => !workspacePackage.isPrivate);

      if (publishable.length === 0) {
        context.reporter.warn("No selected package is published.");
        if (context.options.wantsJson && !unreleased) {
          writeMachineResult(context.reporter, { command: "release", outcome: "passed", results: [], selection: [] });
        }
        return EXIT_SUCCESS;
      }

      if (unreleased) {
        return runUnreleased(context, publishable, git);
      }

      const wantsJson = context.options.wantsJson;
      if (wantsJson && !context.passthrough.includes(SKIP_VERIFY_FLAG)) {
        context.reporter.error(
          `--json reports readiness alone; add ${SKIP_VERIFY_FLAG}, and run \`pnpm hub verify\` on its own when you need it.`,
        );
        return EXIT_FAILURE;
      }
      if (!context.passthrough.includes(SKIP_VERIFY_FLAG)) {
        const resolveCommand = resolver ?? (await import("./registry.ts")).resolveCommand;
        const exitCode = await resolveCommand("verify").run({
          ...context,
          // A published version cannot be replaced, so a release never rests on a remembered pass.
          options: { ...context.options, isFresh: true },
          passthrough: [],
        });
        if (exitCode !== EXIT_SUCCESS) {
          context.reporter.blank();
          context.reporter.error("Verification failed; nothing is ready to publish.");
          return EXIT_FAILURE;
        }
      }

      const reports = await mapConcurrent(publishable, context.options.concurrency, async (workspacePackage) =>
        readPackageReadiness(workspacePackage, { timeoutMs: context.options.timeoutMs, ...readiness }),
      );
      // After the others and one package at a time: measuring rebuilds the
      // package, and neither `npm pack` nor another build may read `dist` then.
      const sizeChecks = await mapSeries(publishable, async (workspacePackage) =>
        sizeChecker(workspacePackage, context.options.timeoutMs),
      );
      const results = reports.map((result, index) => {
        const { detail, name, status } = sizeChecks[index]!;
        return { ...result, checks: [...result.checks, { detail, name, status }] };
      });

      // Fetched first, as `--cut` and `--unreleased` do: a stale local tag list
      // would take a released version for one waiting to be tagged.
      const root = context.workspace.root;
      const fetchFailure = await fetchReleaseTags(root, git);
      if (fetchFailure !== undefined) {
        context.reporter.warn(`Could not fetch release tags from origin, so this uses local tags: ${fetchFailure}`);
      }
      const tags = await listTags(root, git).catch(() => undefined);
      const plans = results.map(({ checks, workspacePackage }) => planNext(workspacePackage, checks, tags));
      const blocked = results.some(({ checks }) => checks.some(({ status }) => status === "blocked"));

      if (wantsJson) {
        const machine = await Promise.all(
          results.map(async ({ checks, workspacePackage }, index): Promise<ReleaseReadinessResult> => {
            const releasedTag = tags === undefined ? undefined : resolveLatestReleaseTag(workspacePackage.name, tags);
            const { version } = workspacePackage.manifest;
            return {
              checks,
              location: workspacePackage.location,
              next: plans[index]!,
              package: workspacePackage.name,
              size: {
                measured: sizeChecks[index]?.measured ?? null,
                released: await readReleasedSize(workspacePackage, releasedTag, root, git),
                releasedTag: releasedTag ?? null,
              },
              version: typeof version === "string" ? version : null,
            };
          }),
        );
        writeMachineResult(context.reporter, {
          command: "release",
          outcome: blocked ? "failed" : "passed",
          results: machine,
          selection: machine.map(({ package: name }) => name),
        });
      } else {
        report(context, results, plans);
      }
      return blocked ? EXIT_FAILURE : EXIT_SUCCESS;
    },
    summary: "Report whether the selected packages could be published, or what each would release next.",
    supportsJson: true,
    usage: "hub release [targets...] [--cut=<version|major|minor|patch> | --unreleased] [--skip-verify] [--json]",
  };
}

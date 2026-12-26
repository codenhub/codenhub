import { access } from "node:fs/promises";
import { join } from "node:path";

import type { Reuse } from "../cache/reuse.ts";
import { releaseTagFor } from "../release/publish.ts";
import { listTags } from "../release/published-tags.ts";
import { checkSize, type SizeChecker } from "../release/readiness.ts";
import { SIZE_FILE } from "../release/size-report.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { CheckRule, Finding } from "./rule.ts";

/** Names the comparison among the results of earlier runs, where package scripts have their own names. */
const REMEMBERED_AS = "check:size";

/** What the `size` rule reads outside the package, injectable for tests. */
export interface SizeRuleSources {
  /** Every local tag name. */
  listTags: () => Promise<readonly string[]>;
  /** The `size` publish precondition: re-measures the package and compares it with `size.json`. */
  checkSize: SizeChecker;
}

/**
 * Real sources for a workspace: `git tag --list` once per run, and the publish
 * precondition loaded on first use, since it pulls in the bundler.
 *
 * A package that matched is not built and measured again until its sources or its
 * `size.json` change. Only the comparison is remembered: whether a version awaits its
 * release depends on tags, which no fingerprint covers.
 * @param root Repository root to list tags in.
 * @param options Results of earlier runs, and the precondition, replaced in tests.
 * @returns Sources for {@link createSizeRules}.
 */
export function createSizeRuleSources(
  root: string,
  { measure = checkSize, reuse }: { measure?: SizeChecker; reuse?: Reuse } = {},
): SizeRuleSources {
  let tags: Promise<readonly string[]> | undefined;
  return {
    checkSize: async (workspacePackage, timeoutMs) => {
      if ((await reuse?.find(workspacePackage, REMEMBERED_AS)) === true) {
        return { detail: `${SIZE_FILE} matched a build of the same sources`, name: "size", status: "ready" };
      }
      const recordBuild = await reuse?.begin(workspacePackage, "build");
      const record = await reuse?.begin(workspacePackage, REMEMBERED_AS);
      const check = await measure(workspacePackage, timeoutMs);
      if (check.measured !== undefined) {
        await recordBuild?.();
      }
      if (check.status === "ready") {
        await record?.();
      }
      return check;
    },
    listTags: async () => {
      tags ??= listTags(root);
      return tags;
    },
  };
}

/**
 * Whether a package's manifest version is cut but not yet released.
 *
 * That is the window between `hub release --cut` and the tag that publishes,
 * the only time `size.json` must match the working tree. A version that has its
 * tag is released, and `size.json` records it rather than the code since. A
 * package with an earlier release tag is in the window as soon as its version
 * moves past it. A package with no tag at all is in it once a cut has written
 * its first `size.json`: before that it is still in development, and has no
 * file to keep current. Checking a first release here rather than only in
 * `hub publish` catches a stale file in the pull request that staled it, not on
 * a maintainer's machine after tagging.
 * @param workspacePackage Package to inspect.
 * @param tags Every local tag name.
 * @param hasSizeFile Whether the package carries a `size.json`.
 * @returns True when the version awaits its release tag.
 */
function isPendingRelease(workspacePackage: WorkspacePackage, tags: readonly string[], hasSizeFile: boolean): boolean {
  if (tags.includes(releaseTagFor(workspacePackage))) {
    return false;
  }
  const prefix = `${workspacePackage.name}@`;
  return hasSizeFile || tags.some((tag) => tag.startsWith(prefix));
}

async function run(
  workspacePackage: WorkspacePackage,
  sources: SizeRuleSources,
  timeoutMs: number | undefined,
): Promise<Finding[]> {
  const exists = await access(join(workspacePackage.directory, SIZE_FILE)).then(
    () => true,
    // Any other error is not evidence of absence; the comparison reports it.
    (error: NodeJS.ErrnoException) => error.code !== "ENOENT",
  );
  if (!isPendingRelease(workspacePackage, await sources.listTags(), exists)) {
    return [];
  }
  const version = String(workspacePackage.manifest.version);
  const remeasure = `Run \`pnpm hub release ${workspacePackage.name} --cut=${version}\` to record it, and commit the result.`;
  const untagged = `${releaseTagFor(workspacePackage)} has no tag yet, so this version is awaiting release and \`hub publish\` will compare ${SIZE_FILE} with the build. If it is already released, run \`git fetch --tags\`.`;
  if (!exists) {
    return [
      {
        code: "size/missing",
        location: SIZE_FILE,
        message: `No ${SIZE_FILE} for ${version}. ${untagged} ${remeasure}`,
        severity: "error",
      },
    ];
  }
  const check = await sources.checkSize(workspacePackage, timeoutMs);
  if (check.status === "ready") {
    return [];
  }
  return [
    {
      code: "size/stale",
      location: SIZE_FILE,
      message: `${check.detail}. ${untagged} ${remeasure}`,
      severity: "error",
    },
  ];
}

/**
 * Builds the `size` rule: a version awaiting release carries a `size.json` that matches its build.
 *
 * `hub check` inspects packages concurrently, and each comparison runs the
 * package's build, which can clean its `dist` while another package's build
 * reads it. The comparisons therefore run one at a time.
 * @param sources Tags and the size precondition.
 * @returns The rule.
 */
export function createSizeRules(sources: SizeRuleSources): CheckRule[] {
  let previous: Promise<void> = Promise.resolve();
  const serialized: SizeRuleSources = {
    ...sources,
    checkSize: async (workspacePackage, timeoutMs) => {
      const waitFor = previous;
      let release = (): void => undefined;
      previous = new Promise((resolve) => {
        release = resolve;
      });
      await waitFor;
      try {
        return await sources.checkSize(workspacePackage, timeoutMs);
      } finally {
        release();
      }
    },
  };
  return [
    {
      appliesTo: ({ isPrivate }) => !isPrivate,
      name: "size",
      // It measures the package by building it again, which empties its `dist/`.
      rebuildsPackage: true,
      run: ({ package: workspacePackage, timeoutMs }) => run(workspacePackage, serialized, timeoutMs),
      summary: "A version awaiting its release tag carries a size.json that matches its build.",
    },
  ];
}

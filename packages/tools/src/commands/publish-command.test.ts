import { describe, expect, it, vi } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import type { TranslationDriftReport } from "../documentation/translations.ts";
import type { PublishRunner, RevisionResolver } from "../release/publish.ts";
import type { ReadinessCheck, ReadinessOptions, ReleaseRunner } from "../release/readiness.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";
import { createPublishCommand } from "./publish-command.ts";

function createPackage(name: string, version = "1.0.0", isPrivate = false): WorkspacePackage {
  const unscopedName = name.slice(name.lastIndexOf("/") + 1);
  return {
    directory: `/repo/packages/${unscopedName}`,
    directoryName: unscopedName,
    isPrivate,
    location: `packages/${unscopedName}`,
    manifest: { exports: { ".": "./dist/index.js" }, name, private: isPrivate, version },
    name,
    scripts: {},
    unscopedName,
    workspaceDependencies: [],
  };
}

/** Answers `npm view` with an older published version and `git status` with a clean tree. */
const runner: ReleaseRunner = vi.fn(async (command: string) =>
  command === "npm" ? { isSuccess: true, stdout: JSON.stringify("0.9.0") } : { isSuccess: true, stdout: "" },
);

const noTranslations = async (): Promise<TranslationDriftReport> => ({ stale: [], translationCount: 0, unsourced: [] });
const readiness: ReadinessOptions = {
  readPack: async () => new Set(["dist/index.js"]),
  readTranslations: noTranslations,
  run: runner,
};

interface RunResult {
  exitCode: number;
  output: string;
  errors: string;
  published: string[];
  /** The timeout each size check was handed. */
  sizeTimeouts: (number | undefined)[];
  /** Whether the verification was told to ignore remembered results. */
  isVerifiedFresh?: boolean;
}

async function runPublish(
  packages: readonly WorkspacePackage[],
  argv: readonly string[],
  overrides: {
    verifyExitCode?: number;
    publishSucceeds?: boolean;
    readiness?: ReadinessOptions;
    servedVersion?: string;
    isAlreadyPublished?: boolean;
    revisions?: Record<string, string | undefined>;
    sizeCheck?: ReadinessCheck;
  } = {},
): Promise<RunResult> {
  const lines: string[] = [];
  const errors: string[] = [];
  const published: string[] = [];
  const sizeTimeouts: (number | undefined)[] = [];
  const publish: PublishRunner = async (workspacePackage) => {
    published.push(workspacePackage.name);
    return { isSuccess: overrides.publishSucceeds ?? true, output: "npm said so" };
  };
  let isVerifiedFresh: boolean | undefined;
  const resolver = (name: string): CommandDefinition => ({
    name,
    run: async ({ options }) => {
      isVerifiedFresh = options.isFresh;
      return overrides.verifyExitCode ?? EXIT_SUCCESS;
    },
    summary: name,
    usage: name,
  });
  const parsed = parseArguments(["publish", ...argv]);
  const context: CommandContext = {
    options: parsed.options,
    passthrough: parsed.passthrough,
    reporter: createReporter({
      useColor: false,
      write: (line) => lines.push(line),
      writeError: (line) => errors.push(line),
    }),
    selection: {
      // A tag names its own package, so these tests select nothing explicitly
      // unless a case is about selectors.
      isImplicit: parsed.tokens.length === 0,
      targets: packages
        .filter(({ unscopedName }) => parsed.tokens.length === 0 || parsed.tokens.includes(unscopedName))
        .map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
      unownedPaths: [],
    },
    tokens: parsed.tokens,
    workspace: { packages, root: "/repo" },
  };

  // By default every revision resolves to one commit: the tag exists and names HEAD.
  const resolveRevision: RevisionResolver = async (revision) =>
    overrides.revisions === undefined ? "abc1234def" : overrides.revisions[revision];
  const command = createPublishCommand(resolver, {
    isPublished: async () => overrides.isAlreadyPublished ?? false,
    publish,
    resolveRevision,
    checkSize: async (_workspacePackage, timeoutMs) => {
      sizeTimeouts.push(timeoutMs);
      return overrides.sizeCheck ?? { detail: "size.json matches", name: "size", status: "ready" };
    },
    readiness: overrides.readiness ?? readiness,
    readPublished: async () => overrides.servedVersion,
  });
  const exitCode = await command.run(context);
  return { errors: errors.join("\n"), exitCode, isVerifiedFresh, output: lines.join("\n"), published, sizeTimeouts };
}

describe("hub publish", () => {
  it("publishes the package a release tag names", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"]);

    expect(result.published).toEqual(["@codenhub/error"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("refuses a tag whose version disagrees with the manifest", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@2.0.0"]);

    expect(result.errors).toContain("declares 1.0.0 but the tag releases 2.0.0");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses a tag naming a package the workspace does not have", async () => {
    const result = await runPublish([createPackage("@codenhub/error")], ["--from-tag=@codenhub/ghost@1.0.0"]);

    expect(result.errors).toContain(`no workspace package is named "@codenhub/ghost"`);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses a tag naming a private package", async () => {
    const result = await runPublish(
      [createPackage("@codenhub/tools", "1.0.0", true)],
      ["--from-tag=@codenhub/tools@1.0.0"],
    );

    expect(result.errors).toContain("is private and is never published");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses a tag that is not shaped like one", async () => {
    const result = await runPublish([createPackage("@codenhub/error")], ["--from-tag=v1.0.0"]);

    expect(result.errors).toContain("is not a release tag");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("asks for the value of --from-tag to be joined with an equals sign", async () => {
    const result = await runPublish([createPackage("@codenhub/error")], ["--from-tag", "@codenhub/error@1.0.0"]);

    expect(result.errors).toContain(`takes its value with "="`);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses an implicit selection rather than publishing the workspace", async () => {
    const result = await runPublish([createPackage("@codenhub/error"), createPackage("@codenhub/icons")], []);

    expect(result.errors).toContain("Name the package to publish");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("publishes what an explicit selector names", async () => {
    const packages = [createPackage("@codenhub/error"), createPackage("@codenhub/icons")];

    const result = await runPublish(packages, ["error"]);

    expect(result.published).toEqual(["@codenhub/error"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("verifies without trusting a remembered result", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"]);

    expect(result.isVerifiedFresh).toBe(true);
  });

  it("stops at a failing verification rather than publishing", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      verifyExitCode: EXIT_FAILURE,
    });

    expect(result.errors).toContain("nothing was published");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("stops at a blocked precondition rather than publishing", async () => {
    const stale: ReadinessOptions = {
      readPack: async () => new Set(["dist/index.js"]),
      readTranslations: noTranslations,
      run: async (command) =>
        command === "npm" ? { isSuccess: true, stdout: JSON.stringify("2.0.0") } : { isSuccess: true, stdout: "" },
    };

    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      readiness: stale,
    });

    expect(result.output).toContain("is not newer than the published 2.0.0");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses to publish a stale translation", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      readiness: {
        ...readiness,
        readTranslations: async () => ({
          stale: [
            { current: "b".repeat(40), englishPath: "README.md", packagePath: "README.es.md", source: "a".repeat(40) },
          ],
          translationCount: 1,
          unsourced: [],
        }),
      },
    });

    expect(result.output).toContain("README.es.md is stale");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("hands the size check the run's timeout", async () => {
    const result = await runPublish(
      [createPackage("@codenhub/error", "1.0.0")],
      ["--from-tag=@codenhub/error@1.0.0", "--timeout=42"],
    );

    expect(result.sizeTimeouts).toEqual([42_000]);
  });

  it("stops when the recorded bundle size does not match the build", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      sizeCheck: { detail: "size.json does not match this build", name: "size", status: "blocked" },
    });

    expect(result.output).toContain("size.json does not match this build");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("treats an unresolved precondition as a blocker, unlike the release report", async () => {
    const unknown: ReadinessOptions = {
      readPack: async () => {
        throw new Error("npm pack could not run");
      },
      readTranslations: noTranslations,
      run: runner,
    };

    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      readiness: unknown,
    });

    expect(result.errors).toContain("is not ready to publish");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("reports what it would run under --dry-run without publishing", async () => {
    const result = await runPublish(
      [createPackage("@codenhub/error", "1.0.0")],
      ["--from-tag=@codenhub/error@1.0.0", "--dry-run"],
    );

    expect(result.output).toContain("would run: pnpm pack, then npm publish <tarball> --access public (in");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("would publish a pre-release under the next dist-tag", async () => {
    const result = await runPublish(
      [createPackage("@codenhub/error", "1.0.0-beta.1")],
      ["--from-tag=@codenhub/error@1.0.0-beta.1", "--dry-run"],
    );

    expect(result.output).toContain("would run: pnpm pack, then npm publish <tarball> --access public --tag next (in");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("names the dist-tag in the published line for a pre-release", async () => {
    const result = await runPublish(
      [createPackage("@codenhub/error", "1.0.0-beta.1")],
      ["--from-tag=@codenhub/error@1.0.0-beta.1"],
    );

    expect(result.output).toContain("published @codenhub/error@1.0.0-beta.1 under dist-tag next");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("reports the failure when npm publish itself fails", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      publishSucceeds: false,
    });

    expect(result.errors).toContain("npm publish failed for @codenhub/error");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("confirms what the registry serves after publishing", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      servedVersion: "1.0.0",
    });

    expect(result.output).toContain("the registry serves 1.0.0");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("succeeds when the registry has not caught up yet", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      servedVersion: "0.9.0",
    });

    expect(result.output).toContain("the registry serves 0.9.0, not 1.0.0 yet");
    expect(result.output).toContain("npm may still be propagating it or holding it for automated review");
    expect(result.published).toEqual(["@codenhub/error"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("points at the npm versions page, where a version under review shows its status", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      servedVersion: "0.9.0",
    });

    expect(result.output).toContain("https://www.npmjs.com/package/@codenhub/error?activeTab=versions");
  });

  it("says nothing is served yet for a first release the registry has not caught up with", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["error"]);

    expect(result.output).toContain("the registry serves nothing, not 1.0.0 yet");
  });

  it("succeeds without publishing or verifying when the tagged version is already on npm", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"], {
      isAlreadyPublished: true,
      verifyExitCode: EXIT_FAILURE,
    });

    expect(result.output).toContain("@codenhub/error@1.0.0 is already on npm; nothing to publish.");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("still refuses a selector naming a version npm already has", async () => {
    const stale: ReadinessOptions = {
      readPack: async () => new Set(["dist/index.js"]),
      readTranslations: noTranslations,
      run: async (command) =>
        command === "npm" ? { isSuccess: true, stdout: JSON.stringify("1.0.0") } : { isSuccess: true, stdout: "" },
    };

    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["error"], {
      isAlreadyPublished: true,
      readiness: stale,
    });

    expect(result.output).toContain("is not newer than the published 1.0.0");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses a manual publish when the release tag does not exist", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["error"], {
      revisions: { HEAD: "abc1234def" },
    });

    expect(result.output).toContain(
      'no @codenhub/error@1.0.0 tag; tag the commit being published: git tag "@codenhub/error@1.0.0"',
    );
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses a manual publish when the release tag names another commit", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["error"], {
      revisions: { HEAD: "abc1234def", "refs/tags/@codenhub/error@1.0.0": "9876543fed" },
    });

    expect(result.output).toContain("names 9876543, but HEAD is abc1234");
    expect(result.published).toEqual([]);
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("reminds the maintainer to push the tag after a manual publish", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["error"]);

    expect(result.published).toEqual(["@codenhub/error"]);
    expect(result.output).toContain('push the tag to record the release: git push origin "@codenhub/error@1.0.0"');
  });

  it("does not ask to push a tag the workflow was started from", async () => {
    const result = await runPublish([createPackage("@codenhub/error", "1.0.0")], ["--from-tag=@codenhub/error@1.0.0"]);

    expect(result.output).not.toContain("push the tag");
  });

  it("skips verification on request", async () => {
    const result = await runPublish(
      [createPackage("@codenhub/error", "1.0.0")],
      ["--from-tag=@codenhub/error@1.0.0", "--skip-verify"],
      { verifyExitCode: EXIT_FAILURE },
    );

    expect(result.published).toEqual(["@codenhub/error"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });
});

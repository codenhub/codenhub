import { describe, expect, it, vi } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import type { TranslationDriftReport } from "../documentation/translations.ts";
import type * as Cut from "../release/cut.ts";
import { cutRelease, type CutResult } from "../release/cut.ts";
import type { GitRunner } from "../release/published-tags.ts";
import type { ReadinessCheck, ReadinessOptions, ReleaseRunner, SizeChecker } from "../release/readiness.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";
import { createReleaseCommand } from "./release-command.ts";

vi.mock("../release/cut.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof Cut>()),
  cutRelease: vi.fn(),
}));

function createPackage(name: string, isPrivate = false): WorkspacePackage {
  const unscopedName = name.slice(name.lastIndexOf("/") + 1);
  return {
    directory: `/repo/packages/${unscopedName}`,
    directoryName: unscopedName,
    isPrivate,
    location: `packages/${unscopedName}`,
    manifest: {
      exports: { ".": "./dist/index.js" },
      name,
      private: isPrivate,
      version: "1.0.0",
    },
    name,
    scripts: {},
    unscopedName,
    workspaceDependencies: [],
  };
}

/** Answers `npm view` with a published version and `git status` with a clean tree. */
const runner: ReleaseRunner = vi.fn(async (command: string) =>
  command === "npm" ? { isSuccess: true, stdout: JSON.stringify("0.9.0") } : { isSuccess: true, stdout: "" },
);

const noTranslations = async (): Promise<TranslationDriftReport> => ({ stale: [], translationCount: 0, unsourced: [] });
const readiness: ReadinessOptions = {
  readPack: async () => new Set(["dist/index.js"]),
  readTranslations: noTranslations,
  run: runner,
};

const sizeReady: ReadinessCheck = { detail: "size.json matches this build", name: "size", status: "ready" };

interface RunOverrides {
  /** The `size` precondition, ready by default so no test builds a package. */
  sizeChecker?: SizeChecker;
  /** Whether the packages were selected by name. */
  isNamed?: boolean;
}

interface RunResult {
  exitCode: number;
  output: string;
  errors: string;
  verified: string[];
}

async function runRelease(
  packages: readonly WorkspacePackage[],
  argv: readonly string[],
  verifyExitCode = EXIT_SUCCESS,
  git?: GitRunner,
  overrides: RunOverrides = {},
): Promise<RunResult> {
  const lines: string[] = [];
  const errors: string[] = [];
  const verified: string[] = [];
  const resolver = (name: string): CommandDefinition => ({
    name,
    run: async () => {
      verified.push(name);
      return verifyExitCode;
    },
    summary: name,
    usage: name,
  });
  const parsed = parseArguments(["release", ...argv]);
  const context: CommandContext = {
    options: parsed.options,
    passthrough: parsed.passthrough,
    reporter: createReporter({
      useColor: false,
      write: (line) => lines.push(line),
      writeError: (line) => errors.push(line),
    }),
    selection: {
      isImplicit: overrides.isNamed !== true,
      targets: packages.map((workspacePackage) => ({ package: workspacePackage, paths: [] })),
      unownedPaths: [],
    },
    tokens: [],
    workspace: { packages, root: "/repo" },
  };

  // The command has to finish before the captured output is read: an object
  // literal evaluates its properties in source order.
  const sizeChecker = overrides.sizeChecker ?? (async () => sizeReady);
  const exitCode = await createReleaseCommand(resolver, readiness, git, sizeChecker).run(context);
  return { errors: errors.join("\n"), exitCode, output: lines.join("\n"), verified };
}

describe("hub release", () => {
  it("reports nothing to do when no selected package is published", async () => {
    const result = await runRelease([createPackage("@codenhub/tools", true)], ["--skip-verify"]);

    expect(result.errors).toContain("No selected package is published.");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("verifies before it reports readiness", async () => {
    const result = await runRelease([createPackage("@codenhub/error")], []);

    expect(result.verified).toEqual(["verify"]);
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("stops at a failing verification rather than reporting a package ready", async () => {
    const result = await runRelease([createPackage("@codenhub/error")], [], EXIT_FAILURE);

    expect(result.errors).toContain("Verification failed");
    expect(result.output).not.toContain("ready to publish");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("skips verification on request", async () => {
    const result = await runRelease([createPackage("@codenhub/error")], ["--skip-verify"]);

    expect(result.verified).toEqual([]);
    expect(result.output).toContain("ready to publish");
  });

  it("leaves private packages out of the report", async () => {
    const packages = [createPackage("@codenhub/error"), createPackage("@codenhub/tools", true)];

    const result = await runRelease(packages, ["--skip-verify"]);

    expect(result.output).toContain("@codenhub/error");
    expect(result.output).not.toContain("@codenhub/tools");
  });

  it("fails when a precondition blocks publication", async () => {
    const blocked = createPackage("@codenhub/error");
    (blocked.manifest as Record<string, unknown>).version = "0.1.0";

    const result = await runRelease([blocked], ["--skip-verify"]);

    expect(result.output).toContain("is not newer than the published 0.9.0");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("blocks on the size.json that hub publish would refuse", async () => {
    const stale: ReadinessCheck = {
      detail: "size.json was measured with rolldown@1.2.16, not rolldown@1.3.4",
      name: "size",
      status: "blocked",
    };

    const result = await runRelease([createPackage("@codenhub/crypto")], ["--skip-verify"], EXIT_SUCCESS, undefined, {
      sizeChecker: async () => stale,
    });

    expect(result.output).toContain("block  size");
    expect(result.output).toContain("rolldown@1.2.16");
    expect(result.output).not.toContain("ready to publish");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("measures one package at a time, since each measurement builds its package", async () => {
    let running = 0;
    let overlapped = false;
    const sizeChecker = vi.fn<SizeChecker>(async () => {
      running += 1;
      overlapped ||= running > 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return sizeReady;
    });

    await runRelease(
      [createPackage("@codenhub/error"), createPackage("@codenhub/jwt")],
      ["--skip-verify"],
      EXIT_SUCCESS,
      undefined,
      {
        sizeChecker,
      },
    );

    expect(sizeChecker).toHaveBeenCalledTimes(2);
    expect(overlapped).toBe(false);
  });
});

describe("hub release --cut", () => {
  const cut: CutResult = {
    isRecut: false,
    tag: "@codenhub/kbd@0.1.0",
    version: "0.1.0",
    written: ["package.json", "size.json"],
  };

  it("says how to tag a release when the package has an earlier one", async () => {
    vi.mocked(cutRelease).mockResolvedValueOnce({ ...cut, tag: "@codenhub/kbd@0.2.0", version: "0.2.0" });
    const git = fakeGit(["@codenhub/kbd@0.1.0"], {});

    const result = await runRelease([createPackage("@codenhub/kbd")], ["--cut=minor"], EXIT_SUCCESS, git, {
      isNamed: true,
    });

    expect(result.output).toContain('3. Tag the merge: git tag "@codenhub/kbd@0.2.0" && git push origin');
    expect(result.output).not.toContain("hub publish");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("writes nothing when it cannot read the release tags", async () => {
    vi.mocked(cutRelease).mockClear();
    const git = vi.fn<GitRunner>(async () => ({ isSuccess: false, stdout: "" }));

    const result = await runRelease([createPackage("@codenhub/kbd")], ["--cut=minor"], EXIT_SUCCESS, git, {
      isNamed: true,
    });

    expect(cutRelease).not.toHaveBeenCalled();
    expect(result.errors).toContain("Could not list git tags");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("says to publish a first release by hand before pushing its tag", async () => {
    vi.mocked(cutRelease).mockResolvedValueOnce(cut);
    const git = fakeGit(["@codenhub/kbd-extra@1.0.0"], {});

    const result = await runRelease([createPackage("@codenhub/kbd")], ["--cut=0.1.0"], EXIT_SUCCESS, git, {
      isNamed: true,
    });

    expect(result.output).toContain("3. On the merge, tag it and publish it from your machine");
    expect(result.output).toContain('git tag "@codenhub/kbd@0.1.0" && pnpm hub publish @codenhub/kbd');
    expect(result.output).toContain('4. Once npm has it, push the tag: git push origin "@codenhub/kbd@0.1.0"');
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });
});

/** Answers `git fetch` with `fetched`, `git tag --list` with `tags`, and `git log` from `logs` by pathspec. */
function fakeGit(tags: readonly string[], logs: Record<string, string>, fetched = true, shallow = false): GitRunner {
  return vi.fn<GitRunner>(async (args) => {
    if (args[0] === "rev-parse") {
      return { isSuccess: true, stdout: `${shallow}\n` };
    }
    if (args[0] === "fetch") {
      return { isSuccess: fetched, stdout: "" };
    }
    if (args[0] === "tag") {
      return { isSuccess: true, stdout: tags.join("\n") };
    }
    const log = logs[args.at(-1) ?? ""];
    return log === undefined ? { isSuccess: false, stdout: "" } : { isSuccess: true, stdout: log };
  });
}

describe("hub release --unreleased", () => {
  it("lists each public package's commits since its last release tag, without verifying", async () => {
    const git = fakeGit(["@codenhub/error@0.2.1"], {
      "packages/error": "abc1234\t2026-12-01T10:00:00Z\tfix(error): keep the cause\n",
    });
    const packages = [createPackage("@codenhub/error"), createPackage("@codenhub/tools", true)];

    const result = await runRelease(packages, ["--unreleased"], EXIT_SUCCESS, git);

    expect(result.verified).toEqual([]);
    expect(result.output).toContain("1 commit(s) since @codenhub/error@0.2.1");
    expect(result.output).toContain("abc1234  fix(error): keep the cause");
    expect(result.output).not.toContain("@codenhub/tools");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("says when a package was never released", async () => {
    const git = fakeGit([], { "packages/kbd": "abc1234\t2026-12-01T10:00:00Z\tfeat(kbd): first\n" });

    const result = await runRelease([createPackage("@codenhub/kbd")], ["--unreleased"], EXIT_SUCCESS, git);

    expect(result.output).toContain("1 commit(s), never released");
  });

  it("says when nothing has landed since the last release", async () => {
    const git = fakeGit(["@codenhub/error@0.2.1"], { "packages/error": "" });

    const result = await runRelease([createPackage("@codenhub/error")], ["--unreleased"], EXIT_SUCCESS, git);

    expect(result.output).toContain("nothing since @codenhub/error@0.2.1");
  });

  it("warns and uses local tags when fetching them fails", async () => {
    const git = fakeGit(["@codenhub/error@0.2.1"], { "packages/error": "" }, false);

    const result = await runRelease([createPackage("@codenhub/error")], ["--unreleased"], EXIT_SUCCESS, git);

    expect(result.errors).toContain("Could not fetch release tags from origin");
    expect(result.output).toContain("nothing since @codenhub/error@0.2.1");
    expect(result.exitCode).toBe(EXIT_SUCCESS);
  });

  it("fails when git cannot read a package's history", async () => {
    const git = fakeGit([], {});

    const result = await runRelease([createPackage("@codenhub/error")], ["--unreleased"], EXIT_SUCCESS, git);

    expect(result.errors).toContain("Could not read the history of packages/error");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses to report from a shallow clone, whose history stops short", async () => {
    const git = fakeGit([], { "packages/error": "abc1234\t2026-12-01T10:00:00Z\tfeat(error): first\n" }, true, true);

    const result = await runRelease([createPackage("@codenhub/error")], ["--unreleased"], EXIT_SUCCESS, git);

    expect(result.errors).toContain("git fetch --unshallow");
    expect(result.output).not.toContain("abc1234");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });

  it("refuses to run together with --cut", async () => {
    const result = await runRelease([createPackage("@codenhub/error")], ["--unreleased", "--cut=minor"]);

    expect(result.errors).toContain("--unreleased and --cut");
    expect(result.exitCode).toBe(EXIT_FAILURE);
  });
});

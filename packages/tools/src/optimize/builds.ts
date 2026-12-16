import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { mapConcurrent } from "../process/concurrency.ts";
import { execute } from "../process/execute.ts";
import { buildScriptSpec } from "../process/script-runner.ts";
import { runGit } from "../release/published-tags.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";

export class BuildError extends Error {}

/**
 * Links each installed dependency by its real path. Windows resolves a relative link, such as
 * pnpm's link to a workspace package, from the path it was reached by, so through one linked
 * `node_modules` it would point at a sibling package the snapshot does not hold.
 */
async function linkModules(source: string, target: string): Promise<void> {
  await mkdir(target);
  const entries = await readdir(source, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    // A package without dependencies may have no node_modules.
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  });
  await Promise.all(
    entries.map(async (entry) => {
      const from = join(source, entry.name);
      const to = join(target, entry.name);
      if (entry.name.startsWith("@") && entry.isDirectory()) {
        return linkModules(from, to);
      }
      let real: string;
      try {
        real = await realpath(from);
      } catch (error) {
        // A dangling link, such as a skipped optional dependency, resolves nowhere in either place.
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return undefined;
        }
        throw error;
      }
      return (await stat(real)).isDirectory() ? symlink(real, to, "junction") : copyFile(real, to);
    }),
  );
}

export interface Build {
  directory: string;
  manifest: Record<string, unknown>;
}

/** Build trusted snapshots with the installed toolchain and without sharing dist or editing the index. */
export async function withBuilds<T>(
  root: string,
  pkg: WorkspacePackage,
  baseRef: string,
  timeoutMs: number | undefined,
  analyze: (base: string, before: Build, after: Build) => Promise<T>,
): Promise<T> {
  const git = async (args: string[]) => {
    const result = await runGit(args, root, timeoutMs);
    if (!result.isSuccess) {
      throw new BuildError("Cannot read optimization inputs from Git. Check the base ref and package history.");
    }
    return result.stdout;
  };
  const base = (await git(["merge-base", "--", baseRef, "HEAD"])).trim();
  const temporary = await mkdtemp(join(tmpdir(), "hub-opt-"));
  const baseline = join(temporary, "base");
  const working = join(temporary, "work");
  const archive = join(temporary, "base.tar");
  const paths = ["tsconfig.json", pkg.location];
  async function build(snapshot: string): Promise<Build> {
    const directory = join(snapshot, pkg.location);
    await linkModules(join(pkg.directory, "node_modules"), join(directory, "node_modules"));
    await symlink(join(root, "node_modules"), join(snapshot, "node_modules"), "junction");
    const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as Record<string, unknown>;
    const scripts = manifest.scripts as Record<string, string>;
    if (!scripts?.build) {
      throw new BuildError("Expected a package build script in both revisions.");
    }
    const spec = buildScriptSpec({ ...pkg, directory, manifest, scripts }, "build", [], snapshot);
    // pnpm 12 reads its settings from pnpm_config_*, not npm_config_*. Without it, pnpm runs an
    // install in the snapshot, which could write through the links into the real node_modules.
    const result = await execute(
      { ...spec, env: { ...(spec.env ?? process.env), pnpm_config_verify_deps_before_run: "false" } },
      { stdio: "pipe", timeoutMs },
    );
    if (!result.isSuccess) {
      throw new BuildError(
        `${pkg.name} ${snapshot === baseline ? "baseline" : "working tree"} build ${result.didTimeOut ? "timed out" : "failed"} in isolation.`,
      );
    }
    return { directory, manifest };
  }
  try {
    const copyWorking = async () => {
      const files = (await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...paths])).split(
        "\0",
      );
      await mapConcurrent(files.filter(Boolean), 16, async (path) => {
        const target = join(working, path);
        await mkdir(dirname(target), { recursive: true });
        try {
          await copyFile(join(root, path), target);
        } catch (error) {
          // An unstaged deletion is still in the index.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
          }
        }
      });
    };
    const diff = await runGit(["diff", "--quiet", base, "--", ...paths], root, timeoutMs);
    const untracked = diff.isSuccess
      ? await git(["ls-files", "-z", "--others", "--exclude-standard", "--", ...paths])
      : "changed";
    if (diff.isSuccess && untracked.length === 0) {
      await copyWorking();
      const single = await build(working);
      return await analyze(base, single, single);
    }
    const unpackBaseline = async () => {
      await mkdir(baseline);
      await git(["archive", "--format=tar", `--output=${archive}`, base, "--", ...paths]);
      const extracted = await execute(
        // Relative paths: GNU tar reads "C:\..." as a remote host, Windows' bsdtar does not.
        { command: "tar", args: ["-xf", "base.tar", "-C", "base"], cwd: temporary },
        { stdio: "pipe", timeoutMs },
      );
      if (!extracted.isSuccess) {
        throw new BuildError("Could not unpack the baseline with tar.");
      }
    };
    // Wait for both preparation tasks before cleanup if either fails.
    const [unpackResult, copyResult] = await Promise.allSettled([unpackBaseline(), copyWorking()]);
    if (unpackResult.status === "rejected") {
      throw unpackResult.reason;
    }
    if (copyResult.status === "rejected") {
      throw copyResult.reason;
    }
    // Wait for both builds to finish before cleanup, including when either fails.
    const [beforeResult, afterResult] = await Promise.allSettled([build(baseline), build(working)]);
    if (beforeResult.status === "rejected") {
      throw beforeResult.reason;
    }
    if (afterResult.status === "rejected") {
      throw afterResult.reason;
    }
    return await analyze(base, beforeResult.value, afterResult.value);
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
}

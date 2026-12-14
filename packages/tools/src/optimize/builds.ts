import { copyFile, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { mapConcurrent } from "../process/concurrency.ts";
import { execute } from "../process/execute.ts";
import { buildScriptSpec } from "../process/script-runner.ts";
import { runGit } from "../release/published-tags.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";

export class BuildError extends Error {}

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
    await symlink(join(pkg.directory, "node_modules"), join(directory, "node_modules"), "junction");
    await symlink(join(root, "node_modules"), join(snapshot, "node_modules"), "junction");
    const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as Record<string, unknown>;
    const scripts = manifest.scripts as Record<string, string>;
    if (!scripts?.build) {
      throw new BuildError("Expected a package build script in both revisions.");
    }
    const spec = buildScriptSpec({ ...pkg, directory, manifest, scripts }, "build", [], snapshot);
    const result = await execute(
      { ...spec, env: { ...(spec.env ?? process.env), npm_config_verify_deps_before_run: "false" } },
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
    const before = await build(baseline);
    // Wait for each build to finish before cleanup, including when either fails.
    const after = await build(working);
    return await analyze(base, before, after);
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
}

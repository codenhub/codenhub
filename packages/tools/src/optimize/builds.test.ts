import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { discoverWorkspace } from "../workspace/discover.ts";
import { withBuilds } from "./builds.ts";

it("compares the merge base with uncommitted files and cleans both builds on failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "optimize-test-"));
  const directory = join(root, "packages", "sample");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    await writeFile(join(root, "tsconfig.json"), "{}");
    await writeFile(join(root, ".gitignore"), "node_modules\n");
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ name: "sample", scripts: { build: "node build.mjs" } }),
    );
    await writeFile(
      join(directory, "build.mjs"),
      'import {readFileSync, writeFileSync} from "node:fs"; import {suffix} from "dependency"; writeFileSync("output.js", readFileSync("source.js", "utf8") + suffix);',
    );
    await writeFile(join(directory, "source.js"), "original");
    git("init", "-b", "main");
    git("add", ".");
    git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "--no-gpg-sign",
      "-m",
      "fixture",
    );
    await mkdir(join(root, "node_modules"));
    // pnpm links a workspace dependency by a relative path, which Windows resolves from the
    // path it was reached by.
    const dependency = join(root, "packages", "dependency");
    await mkdir(dependency);
    await writeFile(join(dependency, "package.json"), JSON.stringify({ name: "dependency", exports: "./index.mjs" }));
    await writeFile(join(dependency, "index.mjs"), 'export const suffix = "+dependency";');
    await mkdir(join(directory, "node_modules"));
    await symlink(join("..", "..", "dependency"), join(directory, "node_modules", "dependency"), "junction");
    await writeFile(join(directory, "source.js"), "edited");
    await writeFile(join(directory, "extra.js"), "untracked");
    const pkg = (await discoverWorkspace(root)).packages.find(({ name }) => name === "sample")!;
    const snapshots: string[] = [];
    await expect(
      withBuilds(root, pkg, "main", 10000, async (_base, before, after) => {
        snapshots.push(before.directory, after.directory);
        expect(await readFile(join(before.directory, "output.js"), "utf8")).toBe("original+dependency");
        expect(await readFile(join(after.directory, "output.js"), "utf8")).toBe("edited+dependency");
        expect(existsSync(join(after.directory, "extra.js"))).toBe(true);
        throw new Error("fixture failed");
      }),
    ).rejects.toThrow("fixture failed");
    expect(snapshots).toHaveLength(2);
    expect(snapshots.some((path) => existsSync(path))).toBe(false);
    expect(existsSync(join(directory, "output.js"))).toBe(false);
    expect(await readFile(join(directory, "source.js"), "utf8")).toBe("edited");
    expect(existsSync(join(directory, "node_modules", "dependency", "index.mjs"))).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

it("builds once when the package and root tsconfig match the base revision", async () => {
  const root = await mkdtemp(join(tmpdir(), "optimize-clean-"));
  const directory = join(root, "packages", "sample");
  const counter = join(root, "builds.log");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    await writeFile(join(root, "tsconfig.json"), "{}");
    await writeFile(join(root, ".gitignore"), "node_modules\nbuilds.log\n");
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ name: "sample", scripts: { build: "node build.mjs" } }),
    );
    await writeFile(
      join(directory, "build.mjs"),
      `import { appendFileSync, writeFileSync } from "node:fs";
       appendFileSync(${JSON.stringify(counter)}, "1\\n");
       writeFileSync("output.js", "built");`,
    );
    git("init", "-b", "main");
    git("add", ".");
    git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "init");
    await mkdir(join(root, "node_modules"));
    const pkg = (await discoverWorkspace(root)).packages.find(({ name }) => name === "sample")!;
    await withBuilds(root, pkg, "main", 10000, async (_base, before, after) => {
      expect(before.directory).toBe(after.directory);
      expect(await readFile(join(after.directory, "output.js"), "utf8")).toBe("built");
    });
    expect((await readFile(counter, "utf8")).trim().split("\n")).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

it("builds baseline and working snapshots separately when uncommitted or untracked files exist", async () => {
  const root = await mkdtemp(join(tmpdir(), "optimize-dirty-"));
  const directory = join(root, "packages", "sample");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    await writeFile(join(root, "tsconfig.json"), "{}");
    await writeFile(join(root, ".gitignore"), "node_modules\n");
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ name: "sample", scripts: { build: "node build.mjs" } }),
    );
    await writeFile(
      join(directory, "build.mjs"),
      'import { existsSync, readFileSync, writeFileSync } from "node:fs"; writeFileSync("output.js", readFileSync("source.js", "utf8") + (existsSync("extra.js") ? "+extra" : ""));',
    );
    await writeFile(join(directory, "source.js"), "base");
    git("init", "-b", "main");
    git("add", ".");
    git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "init");
    await mkdir(join(root, "node_modules"));
    const pkg = (await discoverWorkspace(root)).packages.find(({ name }) => name === "sample")!;
    // Untracked file alone must trigger separate baseline and working builds.
    await writeFile(join(directory, "extra.js"), "untracked");
    await withBuilds(root, pkg, "main", 10000, async (_base, before, after) => {
      expect(before.directory).not.toBe(after.directory);
      expect(await readFile(join(before.directory, "output.js"), "utf8")).toBe("base");
      expect(await readFile(join(after.directory, "output.js"), "utf8")).toBe("base+extra");
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

it("builds both snapshots when only root tsconfig.json changes and cleans up after a parallel build failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "optimize-tsconfig-"));
  const directory = join(root, "packages", "sample");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    await writeFile(join(root, "tsconfig.json"), '{"compilerOptions":{"strict":false}}');
    await writeFile(join(root, ".gitignore"), "node_modules\n");
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ name: "sample", scripts: { build: "node build.mjs" } }),
    );
    await writeFile(
      join(directory, "build.mjs"),
      'import { readFileSync, writeFileSync } from "node:fs"; const cfg = readFileSync("../../tsconfig.json", "utf8"); if (cfg.includes("fail")) process.exit(1); writeFileSync("output.js", cfg);',
    );
    git("init", "-b", "main");
    git("add", ".");
    git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-m", "init");
    await mkdir(join(root, "node_modules"));
    const pkg = (await discoverWorkspace(root)).packages.find(({ name }) => name === "sample")!;
    // Editing only root tsconfig.json must trigger separate baseline and working builds.
    await writeFile(join(root, "tsconfig.json"), '{"compilerOptions":{"strict":true}}');
    await withBuilds(root, pkg, "main", 10000, async (_base, before, after) => {
      expect(before.directory).not.toBe(after.directory);
      expect(await readFile(join(before.directory, "output.js"), "utf8")).toContain("false");
      expect(await readFile(join(after.directory, "output.js"), "utf8")).toContain("true");
    });
    // Failing one of the two parallel builds must reject with BuildError.
    await writeFile(join(root, "tsconfig.json"), '{"fail":true}');
    await expect(
      withBuilds(root, pkg, "main", 10000, async () => {
        throw new Error("should not reach analyze");
      }),
    ).rejects.toThrow(/build failed/iu);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

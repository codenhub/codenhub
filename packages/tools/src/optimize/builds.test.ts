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
    await symlink(join("..", "..", "dependency"), join(directory, "node_modules", "dependency"), "dir");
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

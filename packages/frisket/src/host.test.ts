import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { realPathOf, realPathsOf } from "./host.ts";

let folder: string;

beforeEach(async () => {
  folder = await realpath(await mkdtemp(path.join(tmpdir(), "frisket-host-")));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("realPathOf", () => {
  it("resolves the nearest folder that is there and keeps the rest as given", async () => {
    const target = path.join(folder, "target");
    const link = path.join(folder, "link");

    await mkdir(target);
    // A junction on Windows, which needs no administrator, and a link elsewhere.
    await symlink(target, link, process.platform === "win32" ? "junction" : "dir");

    expect(realPathOf(path.join(link, "dist", "app.css"))).toBe(path.join(target, "dist", "app.css"));
  });
});

describe("realPathsOf", () => {
  it("resolves each file as realPathOf does", async () => {
    const target = path.join(folder, "target");
    const link = path.join(folder, "link");

    await mkdir(target);
    await writeFile(path.join(target, "page.html"), "");
    await symlink(target, link, process.platform === "win32" ? "junction" : "dir");

    const realPath = realPathsOf();
    const files = [
      path.join(link, "page.html"),
      path.join(link, "PAGE.html"),
      path.join(link, "missing.html"),
      path.join(link, "missing", "page.html"),
      path.join(folder, "link"),
      path.relative(process.cwd(), path.join(target, "page.html")),
      path.parse(folder).root,
    ];

    for (const file of files) {
      expect(realPath(file)).toBe(realPathOf(file));
    }
  });

  it("resolves a file that is a link to its target", async () => {
    await writeFile(path.join(folder, "target.css"), "");
    try {
      await symlink(path.join(folder, "target.css"), path.join(folder, "link.css"), "file");
    } catch (error) {
      // Windows links a file only with Developer Mode or as an administrator.
      if (process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM") {
        return;
      }
      throw error;
    }

    expect(realPathsOf()(path.join(folder, "link.css"))).toBe(path.join(folder, "target.css"));
  });
});

import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { realPathOf } from "./host.ts";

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

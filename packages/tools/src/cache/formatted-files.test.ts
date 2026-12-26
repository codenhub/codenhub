import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type MarkdownSplit, splitMarkdown } from "./formatted-files.ts";

let root: string;
let cacheHome: string;

function write(path: string, content: string, directory = root): void {
  mkdirSync(dirname(join(directory, path)), { recursive: true });
  writeFileSync(join(directory, path), content);
}

function createWorktree(): string {
  const directory = mkdtempSync(join(tmpdir(), "hub-formatted-"));
  write(".gitignore", "node_modules\nbuild\n", directory);
  write(".prettierrc.json5", "{}", directory);
  write("node_modules/prettier/package.json", '{"version":"3.0.0"}', directory);
  write("README.md", "readme", directory);
  write("docs/guide.md", "guide", directory);
  write("docs-old/guide.md", "old", directory);
  write("docs/guide.ts", "code", directory);
  execFileSync("git", ["init", "--quiet"], { cwd: directory });
  return directory;
}

async function split(
  paths: readonly string[] = ["."],
  { directory = root, isFresh }: { directory?: string; isFresh?: boolean } = {},
): Promise<MarkdownSplit> {
  const env = { LOCALAPPDATA: cacheHome, XDG_CACHE_HOME: cacheHome };
  return (await splitMarkdown(directory, paths, { env, isFresh })) as MarkdownSplit;
}

beforeEach(async () => {
  root = createWorktree();
  cacheHome = mkdtempSync(join(tmpdir(), "hub-formatted-cache-"));
});

afterEach(() => {
  rmSync(root, { force: true, recursive: true });
  rmSync(cacheHome, { force: true, recursive: true });
});

describe("splitMarkdown", () => {
  it.each([
    [["."], ["README.md", "docs-old/guide.md", "docs/guide.md"]],
    [["docs"], ["docs/guide.md"]],
    [
      ["docs/", "README.md"],
      ["README.md", "docs/guide.md"],
    ],
    [["docs/guide.ts"], []],
  ])("leaves the Markdown files under %j on the first run", async (paths, expected) => {
    const { formatted, pending } = await split(paths);

    expect([...pending].sort()).toEqual(expected);
    expect(formatted).toBe(0);
  });

  it("leaves only what changed since a recorded run", async () => {
    await (await split()).record();
    await expect(split()).resolves.toMatchObject({ formatted: 3, pending: [] });
    write("docs/guide.md", "changed");

    await expect(split()).resolves.toMatchObject({ formatted: 2, pending: ["docs/guide.md"] });
    write("docs/guide.md", "guide");
    await expect(split()).resolves.toMatchObject({ formatted: 3, pending: [] });
  });

  it("serves another worktree", async () => {
    await (await split()).record();
    const other = createWorktree();
    try {
      await expect(split(["."], { directory: other })).resolves.toMatchObject({ formatted: 3, pending: [] });
    } finally {
      rmSync(other, { force: true, recursive: true });
    }
  });

  it.each([
    ["Prettier's version", "node_modules/prettier/package.json", '{"version":"3.0.1"}'],
    ["its configuration", ".prettierrc.json5", '{"proseWrap":"never"}'],
    ["a nested configuration", "docs/.prettierrc", "{}"],
    ["the editor configuration", ".editorconfig", "[*]\nindent_size = 4\n"],
    ["what it ignores", ".prettierignore", "docs"],
  ])("leaves every file after a change to %s", async (_, path, content) => {
    await (await split()).record();
    write(path, content);

    await expect(split()).resolves.toMatchObject({ formatted: 0 });
  });

  it("tells files with the same content apart by name, which picks the options they get", async () => {
    await (await split()).record();
    write("docs/copy.md", "guide");

    await expect(split()).resolves.toMatchObject({ formatted: 3, pending: ["docs/copy.md"] });
  });

  it("does not record a file, or a configuration, that changed during the run", async () => {
    const first = await split();
    write("docs/guide.md", "changed");
    await first.record();
    write("docs/guide.md", "guide");
    const second = await split();
    expect(second).toMatchObject({ formatted: 2, pending: ["docs/guide.md"] });

    write(".prettierrc.json5", '{"proseWrap":"never"}');
    await second.record();
    write(".prettierrc.json5", "{}");
    await expect(split()).resolves.toMatchObject({ pending: ["docs/guide.md"] });
  });

  it("leaves out a symbolic link, and keeps a file typed by name that git ignores", async () => {
    symlinkSync("README.md", join(root, "LINK.md"));
    write("build/notes.md", "notes");

    expect((await split()).pending).not.toContain("LINK.md");
    await expect(split(["build/notes.md"])).resolves.toMatchObject({ formatted: 0, pending: ["build/notes.md"] });
  });

  it("looks at every file again when asked, in continuous integration, and outside Git", async () => {
    await (await split()).record();

    await expect(split(["."], { isFresh: true })).resolves.toMatchObject({ formatted: 0 });
    await expect(
      splitMarkdown(root, ["."], { env: { CI: "true", XDG_CACHE_HOME: cacheHome } }),
    ).resolves.toBeUndefined();
    rmSync(join(root, ".git"), { recursive: true });
    await expect(splitMarkdown(root, ["."], { env: { XDG_CACHE_HOME: cacheHome } })).resolves.toBeUndefined();
  });
});

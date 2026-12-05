import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { findClasses } from "frisket";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { run } from "../../src/cli/run";
import { styles } from "../../src/frisket";
import { readAestheticNames } from "../../src/trim";

const packageRoot = path.resolve(import.meta.dirname, "../..");
const PAGE = '<div class="card md:primary px-1.5 md:flex-col"><button class="btn soft">Save</button></div>\n';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "styles-frisket-test-"));
  await mkdir(path.join(root, "views"));
  await writeFile(path.join(root, "views", "show.html"), PAGE);
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

// The classes `frisket build` hands the source: the words of `text` it claims.
function claimed(source: ReturnType<typeof styles>, text: string): Set<string> {
  return new Set(findClasses(text, { has: (word: string) => source.isClass(word) }));
}

async function chs(...argv: string[]): Promise<string> {
  const errors: string[] = [];
  const code = await run(["build", "-c", "views/**/*.html", "-o", "out.css", ...argv], {
    cwd: root,
    nodeVersion: process.versions.node,
    stdout: () => {},
    stderr: (line) => errors.push(line),
  });

  expect(errors).toEqual([]);
  expect(code).toBe(0);

  return readFile(path.join(root, "out.css"), "utf8");
}

describe("styles()", () => {
  it("claims the package's classes and the utilities, under the variants", () => {
    const source = styles();

    expect(["btn", "md:primary", "px-1.5", "md:flex-col"].filter((word) => source.isClass(word))).toEqual([
      "btn",
      "md:primary",
      "px-1.5",
      "md:flex-col",
    ]);
    expect(source.isClass("save")).toBe(false);
    expect(source.isClass("md:save")).toBe(false);
  });

  it("writes what chs build wrote for the same files", async () => {
    const source = styles();

    expect(await source.css(claimed(source, PAGE))).toBe(await chs());
  });

  it("adds each aesthetic after the package's own, as chs build did", async () => {
    const aesthetics = readAestheticNames().slice(0, 2);
    const source = styles({ aesthetics });

    expect(aesthetics).toHaveLength(2);
    expect(await source.css(claimed(source, PAGE))).toBe(
      await chs(...aesthetics.flatMap((name) => ["--aesthetic", name])),
    );
  });

  it("fails on an aesthetic the package does not ship", () => {
    expect(() => styles({ aesthetics: ["nope"] })).toThrow(/unknown aesthetic "nope"; choose from /);
  });

  it("replaces each import of the package's stylesheets", () => {
    const { delivery } = styles();

    expect(delivery).toEqual({
      replaces: [
        "@codenhub/styles",
        "@codenhub/styles/components",
        "@codenhub/styles/native",
        "@codenhub/styles/aesthetics",
        ...readAestheticNames().map((name) => `@codenhub/styles/aesthetics/${name}`),
      ],
    });
  });

  it("writes an entry trimmed, with the utilities only in a complete stylesheet", async () => {
    const source = styles();
    const found = claimed(source, PAGE);
    const native = await source.css(found, "@codenhub/styles/native");
    const [aesthetic] = readAestheticNames();
    const untrimmed = await readFile(path.join(packageRoot, "dist", "native.css"), "utf8");

    expect(native).toContain(".px-1\\.5{");
    expect(native).toContain(".md\\:primary");
    expect(native.length).toBeLessThan(untrimmed.length);
    expect(await source.css(found, `@codenhub/styles/aesthetics/${aesthetic}`)).not.toContain(".px-1\\.5{");
  });

  it("fails on an entry it does not replace", async () => {
    await expect(styles().css(new Set(), "@codenhub/styles/tw")).rejects.toThrow(
      "@codenhub/styles does not replace @codenhub/styles/tw.",
    );
  });

  it("claims a copy of a stylesheet it ships, and not a project's file", async () => {
    const source = styles();

    expect(await source.isCopy!(await readFile(path.join(packageRoot, "dist", "components.css"), "utf8"))).toBe(true);
    expect(await source.isCopy!(PAGE)).toBe(false);
  });
});

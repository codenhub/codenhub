import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { build as buildCss } from "./build.ts";
import { run } from "./command.ts";
import { css as cssFile } from "./source.ts";

/* Apart from command.test.ts, since these take as long as half of it, and
   Vitest runs files, not tests, side by side. */

/* The stylesheet is left as the sources wrote it. */
vi.mock(import("./minify.ts"), async (actual) => ({
  ...(await actual()),
  minify: vi.fn(async (css: string) => ({ css, notice: undefined })),
}));

let project: string;
let stderr: string[];

function build(...argv: string[]): Promise<number> {
  return run(argv, {
    cwd: project,
    nodeVersion: process.versions.node,
    stdout: () => {},
    stderr: (line) => stderr.push(line),
  });
}

function readOutput(): Promise<string> {
  return readFile(path.join(project, "app.css"), "utf8");
}

describe("a chain of 5000 stylesheets, each importing the next", () => {
  const files = Array.from({ length: 5000 }, (_, index) => path.join("chain", `s${index}.css`));
  const classes = files.map((_, index) => `c${index}`);
  const content = ["--content", path.join("chain", "page.html")];
  // The last stylesheet's rule comes first, since each one's import comes before its rule.
  const rules = classes.map((name, index) => `.${name}{z-index:${index}}`).reverse();
  const expected = `/*! frisket */\n${rules.join("")}`;

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), "frisket-chain-"));
    stderr = [];
    await mkdir(path.join(project, "chain"));
    await writeFile(path.join(project, "chain", "page.html"), `<b class="${classes.join(" ")}">`);
    await Promise.all(
      files.map((file, index) =>
        writeFile(
          path.join(project, file),
          `${index + 1 < files.length ? `@import "./s${index + 1}.css";` : ""}.c${index}{z-index:${index}}`,
        ),
      ),
    );
  }, 60_000);

  /* Given the time its writing gets: removing 5000 files took more than the
     default ten seconds on a loaded machine. */
  afterEach(async () => {
    await rm(project, { force: true, recursive: true });
  }, 60_000);

  it("builds with --bundle from the first one", async () => {
    expect(await build("build", files[0]!, "--bundle", ...content, "-o", "app.css")).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput()).toBe(expected);
  }, 60_000);

  it("builds with every one named and no --bundle", async () => {
    expect(await build("build", ...files, ...content, "-o", "app.css")).toBe(0);
    expect(stderr).toEqual([]);
    expect(await readOutput()).toBe(expected);
  }, 60_000);

  it("builds with build() bundling from the first one", async () => {
    const { css } = await buildCss(
      { stylesheets: [cssFile(path.join(project, files[0]!))], bundle: true },
      { cwd: project, files: [{ path: "page.html", text: `<b class="${classes.join(" ")}">` }] },
    );

    expect(css).toBe(expected);
  }, 60_000);
});

import { watch as watchFolder } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { folderOf, watch } from "./watch.ts";

/* Each folder's handler is called by the test, so a change the system reports
   on one platform alone, as a folder's on Windows, is tested on every one. */
vi.mock(import("node:fs"), async (actual) => ({
  ...(await actual()),
  watch: vi.fn(() => ({ close: () => undefined })) as unknown as typeof watchFolder,
}));

describe("folderOf", () => {
  const cwd = path.resolve("/site");

  it.each([
    ["templates/**/*.html", "templates"],
    ["app/views/*.erb", "app/views"],
    ["**/*.html", "."],
    ["src/{a,b}/*.tsx", "src"],
    ["src/@(pages|views)/**/*.html", "src"],
    ["pages/about.html", "pages"],
  ])("watches %s from %s", (entry, folder) => {
    expect(folderOf(entry, cwd)).toBe(path.resolve(cwd, folder));
  });
});

describe("watch", () => {
  let root: string;

  beforeEach(async () => {
    vi.mocked(watchFolder).mockClear();
    root = await realpath(await mkdtemp(path.join(tmpdir(), "frisket-watch-")));
    await mkdir(path.join(root, "static", "assets"), { recursive: true });
    await writeFile(path.join(root, "static", "app.css"), "");
    await writeFile(path.join(root, "index.html"), "");
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  // Watches `root`, and reports each change the test names to its handler, then waits for changes to settle.
  async function rebuildsFor(names: readonly string[], copiedTo?: readonly string[]): Promise<number> {
    const stop = new AbortController();
    const rebuild = vi.fn(async () => undefined);
    const done = watch({
      folders: [root],
      written: [path.join(root, "static", "app.css")],
      copiedTo,
      configFile: undefined,
      signal: stop.signal,
      delay: 10,
      rebuild,
      configChanged: () => undefined,
    });
    const [, , listener] = vi.mocked(watchFolder).mock.calls[0] as unknown as [
      string,
      unknown,
      (event: string, name: string | null) => void,
    ];

    for (const name of names) {
      listener("rename", name);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    stop.abort();
    await done;

    return rebuild.mock.calls.length;
  }

  it("builds again for a change to a file it reads", async () => {
    expect(await rebuildsFor(["index.html"])).toBe(1);
  });

  // Windows reports the folder alone, and none of the files moved with it.
  it("builds again for a folder moved into one it watches", async () => {
    await mkdir(path.join(root, "blog"));

    expect(await rebuildsFor(["blog"])).toBe(1);
  });

  it.each([
    ["the output's folder", "static"],
    ["the output", path.join("static", "app.css")],
    ["the output's temporary file", path.join("static", "app.css.0123456789abcdef.tmp")],
  ])("builds no more for a change to %s", async (_, name) => {
    expect(await rebuildsFor([name])).toBe(0);
  });

  it.each([
    ["a copy", path.join("static", "assets", "dot-1a2b3c4d.png")],
    ["a copy's temporary file", path.join("static", "assets", "dot-1a2b3c4d.png.0123456789abcdef.tmp")],
    ["a copy with no extension", path.join("static", "assets", "LICENSE-1a2b3c4d")],
    ["the copies' folder", path.join("static", "assets")],
  ])("builds no more for a change to %s the bundle wrote", async (_, name) => {
    expect(await rebuildsFor([name], [path.join(root, "static", "assets")])).toBe(0);
  });

  it("builds again for a file in the copies' folder that is no copy", async () => {
    expect(await rebuildsFor([path.join("static", "assets", "dot.png")], [path.join(root, "static", "assets")])).toBe(
      1,
    );
  });
});

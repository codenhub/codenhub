import { watch as watchFolder } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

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

// The platform the watch judges a change on, for this test alone.
function onPlatform(platform: NodeJS.Platform): void {
  const original = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;

  Object.defineProperty(process, "platform", { value: platform });
  onTestFinished(() => {
    Object.defineProperty(process, "platform", original);
  });
}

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

  /* Watches `root`, and reports each change the test names to its handler,
     those `during` names while the first build runs, then waits for changes to settle. */
  async function rebuildsFor(
    names: readonly string[],
    copiedTo?: readonly string[],
    during?: { readonly names: readonly string[]; save?(): Promise<void> },
  ): Promise<number> {
    return (await changesFor(names, copiedTo, during)).length;
  }

  // The files each build again was told changed.
  async function changesFor(
    names: readonly string[],
    copiedTo?: readonly string[],
    during?: { readonly names: readonly (string | null)[]; save?(): Promise<void> },
  ): Promise<(readonly string[])[]> {
    const stop = new AbortController();
    const rebuild = vi.fn(async (_changed: readonly string[]) => undefined);
    const watching = watch({
      folders: [root],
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

    if (during?.save !== undefined) {
      // Past a tick of the clock file times come from, as a first build takes.
      await new Promise((resolve) => setTimeout(resolve, 50));
      await during.save();
    }
    for (const name of during?.names ?? []) {
      listener("change", name);
    }

    const done = watching.run({ written: [path.join(root, "static", "app.css")], copiedTo });

    for (const name of names) {
      listener("rename", name);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    stop.abort();
    await done;

    return rebuild.mock.calls.map(([changed]) => changed);
  }

  it("builds again for a change to a file it reads", async () => {
    expect(await rebuildsFor(["index.html"])).toBe(1);
  });

  it("tells the build again each file that changed since the last, once", async () => {
    expect(await changesFor(["index.html", "about.html", "index.html", path.join("static", "app.css")])).toEqual([
      [path.join(root, "index.html"), path.join(root, "about.html")],
    ]);
  });

  it("tells the build again no file for a change the system names none for", async () => {
    expect(await changesFor([], undefined, { names: [null] })).toEqual([[]]);
  });

  // Windows reports a file and its folder as changed when the first build opens the file.
  it("on Windows, builds no more for a file the first build only opened, or its folder", async () => {
    onPlatform("win32");
    await mkdir(path.join(root, "img"));
    await writeFile(path.join(root, "img", "dot.png"), "one");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await rebuildsFor([], undefined, { names: ["img", path.join("img", "dot.png")] })).toBe(0);
  });

  it("builds again for a file saved while the first build runs", async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(
      await rebuildsFor([], undefined, {
        names: ["index.html"],
        save: () => writeFile(path.join(root, "index.html"), "<b class=btn></b>"),
      }),
    ).toBe(1);
  });

  /* File times lag Date.now() by up to a tick of a coarser clock, so a save a fast first build makes
     in its first milliseconds carries a time from before the watch started (#1155). */
  it("on Linux, builds again for a file saved while the first build runs, stamped before the watch started", async () => {
    onPlatform("linux");
    // The watch starts by a clock ahead of the one the save is stamped from, as a tick can be.
    const now = vi.spyOn(Date, "now").mockReturnValueOnce(Date.now() + 1000);
    onTestFinished(() => now.mockRestore());

    expect(
      await rebuildsFor([], undefined, {
        names: ["index.html"],
        save: () => writeFile(path.join(root, "index.html"), "<b class=btn></b>"),
      }),
    ).toBe(1);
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

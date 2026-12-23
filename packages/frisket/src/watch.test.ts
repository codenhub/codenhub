import { accessSync, constants, watch as watchFolder } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { folderOf, watch } from "./watch.ts";

/* Each folder's handler is called by the test, so a change the system reports
   on one platform alone, as a folder's on Windows, is tested on every one. */
vi.mock(import("node:fs"), async (actual) => {
  const fs = await actual();

  return {
    ...fs,
    accessSync: vi.fn(fs.accessSync),
    watch: vi.fn(() => ({ close: vi.fn(), on: vi.fn() })) as unknown as typeof watchFolder,
  };
});

type Listener = (event: string, name: string | null) => void;
interface Watcher {
  readonly close: ReturnType<typeof vi.fn>;
  readonly on: ReturnType<typeof vi.fn>;
}

// The folder, listener, and watcher of each folder watched so far.
function watchedFolders(): { folder: string; listener: Listener; watcher: Watcher }[] {
  const { calls, results } = vi.mocked(watchFolder).mock;

  return calls.flatMap((call, index) => {
    const result = results[index];

    return result?.type === "return"
      ? [{ folder: String(call[0]), listener: call.at(-1) as Listener, watcher: result.value as unknown as Watcher }]
      : [];
  });
}

// An error as Node.js throws one for a system call, such as watching a folder the user cannot read.
function systemError(code: string, reason: string, file: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: ${reason}, watch '${file}'`), { code, path: file, syscall: "watch" });
}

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

  describe("a folder it watches", () => {
    const options = (
      folders: readonly string[],
      stop: AbortController,
      rebuild = vi.fn(async (_changed: readonly string[]) => undefined),
    ) => ({
      folders,
      configFile: undefined,
      signal: stop.signal,
      delay: 10,
      rebuild,
      configChanged: () => undefined,
    });

    /* Windows reports a deleted folder it watches as renamed, by its long name,
       over and over until the watch closes, so a build that waits for changes to
       settle never ran; Linux reports it once, then sees nothing there again. */
    it("once deleted, builds again once and watches from the nearest folder that exists", async () => {
      const views = path.join(root, "app", "views");
      await mkdir(views, { recursive: true });
      const stop = new AbortController();
      const rebuild = vi.fn(async (_changed: readonly string[]) => undefined);
      const watching = watch(options([views], stop, rebuild));
      const done = watching.run({ written: [path.join(root, "static", "app.css")] });
      const [first] = watchedFolders();

      await rm(views, { recursive: true });
      for (let event = 0; event < 1000; event++) {
        first!.listener("rename", `\\\\?\\${views}`);
      }
      await vi.waitFor(() => expect(rebuild).toHaveBeenCalledTimes(1));

      expect(first!.watcher.close).toHaveBeenCalled();
      expect(watchedFolders().map(({ folder }) => folder)).toEqual([views, path.join(root, "app")]);
      expect(rebuild).toHaveBeenCalledWith([views]);

      await mkdir(views);
      watchedFolders()[1]!.listener("rename", path.join("views", "page.html"));
      await vi.waitFor(() => expect(rebuild).toHaveBeenCalledTimes(2));
      expect(rebuild).toHaveBeenLastCalledWith([path.join(views, "page.html")]);
      stop.abort();
      await done;
    });

    it("closes those it opened and fails naming the one it cannot watch, and why", async () => {
      await mkdir(path.join(root, "app"));
      vi.mocked(watchFolder)
        .mockImplementationOnce(() => ({ close: vi.fn(), on: vi.fn() }) as never)
        .mockImplementationOnce(() => {
          throw systemError("EACCES", "permission denied", path.join(root, "index.html"));
        });

      expect(() => watch(options([path.join(root, "static"), path.join(root, "app")], new AbortController()))).toThrow(
        `cannot watch ${path.join(root, "index.html").replaceAll("\\", "/")}: permission denied (EACCES); check that you can read it and every folder in it.`,
      );
      expect(watchedFolders()[0]!.watcher.close).toHaveBeenCalled();
    });

    it("stops, closing every watch, with the error of a folder a build again cannot watch", async () => {
      const outside = path.join(tmpdir(), "frisket-watch-outside");
      const stop = new AbortController();
      const watching = watch(options([root], stop));
      // The folders the last build read beyond those watched, asked for after each build: none for the first.
      const read = vi.fn((): readonly string[] => []);
      const done = watching.run({ written: [path.join(root, "static", "app.css")], read });
      const { listener, watcher } = watchedFolders()[0]!;

      read.mockReturnValue([tmpdir()]);
      vi.mocked(watchFolder).mockImplementationOnce(() => {
        throw systemError("EACCES", "permission denied", outside);
      });
      listener("change", "index.html");

      await expect(done).rejects.toThrow(
        `cannot watch ${outside.replaceAll("\\", "/")}: permission denied (EACCES); check that you can read it and every folder in it.`,
      );
      expect(watcher.close).toHaveBeenCalled();
    });

    // As when another config's watch stops while this one builds.
    it("once closed while a build runs, watches nothing more and builds no more", async () => {
      const stop = new AbortController();
      let finish: (value: undefined) => void = () => undefined;
      const rebuild = vi.fn(
        async (_changed: readonly string[]) =>
          new Promise<undefined>((resolve) => {
            finish = resolve;
          }),
      );
      const watching = watch(options([root], stop, rebuild));
      // A folder beyond those watched, read by the build again.
      const read = vi.fn((): readonly string[] => []);
      const done = watching.run({ written: [path.join(root, "static", "app.css")], read });
      const { listener } = watchedFolders()[0]!;

      read.mockReturnValue([tmpdir()]);
      listener("change", "index.html");
      await vi.waitFor(() => expect(rebuild).toHaveBeenCalledTimes(1));
      // A change during the build, which would start one more after it.
      listener("change", "index.html");
      watching.close();
      finish(undefined);
      await done;
      // Past several delays, in which a build would start.
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(rebuild).toHaveBeenCalledTimes(1);
      expect(watchedFolders()).toHaveLength(1);
      stop.abort();
    });

    // The handler of a watch's own errors.
    const onErrorOf = (watcher: Watcher) =>
      watcher.on.mock.calls.find(([event]) => event === "error")![1] as (error: Error) => void;

    it("leaves out a folder inside it that the user may not read, and asks again on each change", async () => {
      const stop = new AbortController();
      const watching = watch(options([root], stop));
      const { ignore } = vi.mocked(watchFolder).mock.calls[0]![1] as unknown as { ignore: (name: string) => boolean };

      expect(ignore("index.html")).toBe(false);
      expect(ignore("deleted.html")).toBe(false);
      vi.mocked(accessSync).mockImplementationOnce(() => {
        throw systemError("EACCES", "permission denied", path.join(root, "static"));
      });
      expect(ignore("static")).toBe(true);
      expect(accessSync).toHaveBeenLastCalledWith(path.join(root, "static"), constants.R_OK);
      expect(ignore("static")).toBe(false);
      watching.close();
    });

    it("watches afresh once a folder inside it can no longer be read", async () => {
      const stop = new AbortController();
      const rebuild = vi.fn(async (_changed: readonly string[]) => undefined);
      const watching = watch(options([root], stop, rebuild));
      const done = watching.run({ written: [path.join(root, "static", "app.css")] });
      const { watcher } = watchedFolders()[0]!;

      onErrorOf(watcher)(systemError("EACCES", "permission denied", path.join(root, "data")));

      expect(watcher.close).toHaveBeenCalledTimes(1);
      expect(watchedFolders().map(({ folder }) => folder)).toEqual([root, root]);
      watchedFolders()[1]!.listener("change", "index.html");
      await vi.waitFor(() => expect(rebuild).toHaveBeenCalledTimes(1));
      stop.abort();
      await done;
    });

    // As before Node.js 24.14, whose watch cannot leave a folder out.
    it("stops, naming the folder, when it cannot be watched afresh", async () => {
      const stop = new AbortController();
      const watching = watch(options([root], stop));
      const done = watching.run({ written: [path.join(root, "static", "app.css")] });
      const unreadable = systemError("EACCES", "permission denied", path.join(root, "data"));

      vi.mocked(watchFolder).mockImplementationOnce(() => {
        throw unreadable;
      });
      onErrorOf(watchedFolders()[0]!.watcher)(unreadable);

      await expect(done).rejects.toThrow(
        `cannot watch ${path.join(root, "data").replaceAll("\\", "/")}: permission denied (EACCES); check that you can read it and every folder in it.`,
      );
    });

    it("stops, closing every watch, with any other error a watch reports", async () => {
      const stop = new AbortController();
      const watching = watch(options([root], stop));
      const done = watching.run({ written: [path.join(root, "static", "app.css")] });
      const { watcher } = watchedFolders()[0]!;

      onErrorOf(watcher)(systemError("EIO", "i/o error", path.join(root, "data")));

      await expect(done).rejects.toThrow(`cannot watch ${path.join(root, "data").replaceAll("\\", "/")}: `);
      expect(watcher.close).toHaveBeenCalled();
      expect(watchedFolders()).toHaveLength(1);
    });
  });
});

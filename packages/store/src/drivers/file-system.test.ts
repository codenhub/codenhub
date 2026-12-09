import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createStore } from "../store";
import { fileName, fileSystemDriver, keyOf } from "./file-system";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "codenhub-store-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("fileSystemDriver", () => {
  it("reads back the text set under a key", async () => {
    const driver = fileSystemDriver({ directory: root });

    await driver.set("k", '{"a":1}');

    await expect(driver.get("k")).resolves.toBe('{"a":1}');
  });

  it("replaces the text under a key on a second set", async () => {
    const driver = fileSystemDriver({ directory: root });

    await driver.set("k", "1");
    await driver.set("k", "2");

    await expect(driver.get("k")).resolves.toBe("2");
  });

  it("returns undefined for a key that has no file", async () => {
    await expect(fileSystemDriver({ directory: root }).get("missing")).resolves.toBeUndefined();
  });

  it("returns undefined for a key when the directory does not exist", async () => {
    await expect(fileSystemDriver({ directory: join(root, "absent") }).get("k")).resolves.toBeUndefined();
  });

  it("lists no keys when the directory does not exist", async () => {
    await expect(fileSystemDriver({ directory: join(root, "absent") }).keys("")).resolves.toEqual([]);
  });

  it("creates the directory on the first write", async () => {
    const directory = join(root, "nested", "store");

    await fileSystemDriver({ directory }).set("k", "1");

    await expect(readdir(directory)).resolves.toEqual(["k.json"]);
  });

  it("leaves no temporary file after writes", async () => {
    const driver = fileSystemDriver({ directory: root });

    await Promise.all([driver.set("a", "1"), driver.set("b", "2"), driver.set("a", "3")]);

    expect((await readdir(root)).sort()).toEqual(["a.json", "b.json"]);
  });

  it("completes concurrent writes to one key through two driver objects", async () => {
    const first = fileSystemDriver({ directory: root });
    const second = fileSystemDriver({ directory: root });

    // On Windows a rename onto a file another rename holds fails with EPERM, about 1 time in 20. Each refusal retries for up to a second,
    // which took a busy machine past Vitest's 5-second limit once (#870), hence the longer timeout.
    const rounds = Array.from({ length: 40 }, (_, index) =>
      Promise.all([first.set("k", String(index)), second.set("k", String(index))]),
    );

    await expect(Promise.all(rounds)).resolves.toBeDefined();
    expect(await readdir(root)).toEqual(["k.json"]);
  }, 20_000);

  it("rejects a write that fails and leaves no temporary file", async () => {
    await mkdir(join(root, "k.json", "inside"), { recursive: true });
    const driver = fileSystemDriver({ directory: root });

    await expect(driver.set("k", "1")).rejects.toMatchObject({ code: expect.any(String) });
    await expect(readdir(root)).resolves.toEqual(["k.json"]);
  });

  it("makes a store reject with store.write_failed when a write fails", async () => {
    await mkdir(join(root, "k.json", "inside"), { recursive: true });
    const store = createStore({ driver: fileSystemDriver({ directory: root }) });

    await expect(store.set("k", 1)).rejects.toMatchObject({ code: "store.write_failed" });
  });

  it("removes a key's file on delete", async () => {
    const driver = fileSystemDriver({ directory: root });
    await driver.set("k", "1");

    await driver.delete("k");

    await expect(readdir(root)).resolves.toEqual([]);
  });

  it("succeeds when deleting a key that has no file", async () => {
    await expect(fileSystemDriver({ directory: root }).delete("missing")).resolves.toBeUndefined();
  });

  it("lists the keys under a prefix", async () => {
    const driver = fileSystemDriver({ directory: root });
    await Promise.all(["app:a", "other:b", "app:C"].map((key) => driver.set(key, "1")));

    expect([...(await driver.keys("app:"))].sort()).toEqual(["app:C", "app:a"]);
  });

  it("ignores files it did not write when listing keys", async () => {
    const driver = fileSystemDriver({ directory: root });
    await driver.set("a", "1");
    await Promise.all(
      ["notes.txt", "%61.json", "^A.json", "%2F.json", ".0b6a.tmp", "B.json"].map((name) =>
        writeFile(join(root, name), "x"),
      ),
    );
    await mkdir(join(root, "sub"));

    await expect(driver.keys("")).resolves.toEqual(["a"]);
  });

  it("removes every key under the prefix, and only those, on clear", async () => {
    const driver = fileSystemDriver({ directory: root });
    await Promise.all(["app:a", "other:b", "app:c"].map((key) => driver.set(key, "1")));

    await driver.clear("app:");

    await expect(driver.keys("")).resolves.toEqual(["other:b"]);
  });

  it("leaves files it did not write on clear", async () => {
    const driver = fileSystemDriver({ directory: root });
    await driver.set("a", "1");
    await writeFile(join(root, "notes.txt"), "x");

    await driver.clear("");

    await expect(readdir(root)).resolves.toEqual(["notes.txt"]);
  });

  it("succeeds on clear when the directory does not exist", async () => {
    await expect(fileSystemDriver({ directory: join(root, "absent") }).clear("")).resolves.toBeUndefined();
  });

  it("reads an empty file as empty text", async () => {
    await writeFile(join(root, "k.json"), "");

    await expect(fileSystemDriver({ directory: root }).get("k")).resolves.toBe("");
  });

  it("makes a store reject with store.invalid_value when a value file is empty", async () => {
    await writeFile(join(root, "k.json"), "");
    const store = createStore({ driver: fileSystemDriver({ directory: root }) });

    await expect(store.get("k")).rejects.toMatchObject({ code: "store.invalid_value" });
  });

  it("keeps keys that differ only in case apart", async () => {
    const store = createStore<number>({ driver: fileSystemDriver({ directory: root }) });

    await store.set("Key", 1);
    await store.set("key", 2);

    await expect(store.get("Key")).resolves.toBe(1);
    await expect(store.get("key")).resolves.toBe(2);
    await expect(store.keys()).resolves.toEqual(["Key", "key"]);
  });

  it("rejects a write whose file name would be longer than 255 bytes", async () => {
    await expect(fileSystemDriver({ directory: root }).set("a".repeat(251), "1")).rejects.toThrow(RangeError);
  });

  it("makes a store reject with store.write_failed for a key whose file name is too long", async () => {
    const store = createStore({ driver: fileSystemDriver({ directory: root }) });

    await expect(store.set("€".repeat(30), 1)).rejects.toMatchObject({
      code: "store.write_failed",
      cause: expect.any(RangeError),
    });
  });

  it.each([
    ["undefined", undefined],
    ["an empty string", ""],
    ["a number", 1],
  ])("throws a TypeError when the directory is %s", (_, directory) => {
    expect(() => fileSystemDriver({ directory } as never)).toThrow(
      new TypeError("fileSystemDriver: options.directory must be a non-empty string."),
    );
  });

  it("throws a TypeError naming an unknown option", () => {
    expect(() => fileSystemDriver({ directory: root, dir: root } as never)).toThrow(
      new TypeError("fileSystemDriver: options.dir is not an option."),
    );
  });
});

describe("fileName", () => {
  it.each([
    ["lowercase letters, digits, _ and -", "abc_1-2", "abc_1-2.json"],
    ["an uppercase letter", "aB", "a^b.json"],
    [".", ".", "%2e.json"],
    ["..", "..", "%2e%2e.json"],
    ["/", "a/b", "a%2fb.json"],
    ["\\", "a\\b", "a%5cb.json"],
    [":", "a:b", "a%3ab.json"],
    ["*", "a*", "a%2a.json"],
    ["a space", "a b", "a%20b.json"],
    ["%", "%", "%25.json"],
    ["^", "^", "%5e.json"],
    ["an emoji", "😀", "%f0%9f%98%80.json"],
    ["CJK", "中", "%e4%b8%ad.json"],
    ["the Windows device name con", "con", "%63on.json"],
    ["the Windows device name nul", "nul", "%6eul.json"],
    ["the Windows device name COM1", "COM1", "^c^o^m1.json"],
    ["the Windows device name com1", "com1", "%63om1.json"],
  ])("encodes %s", (_, key, name) => {
    expect(fileName(key)).toBe(name);
  });

  it("gives an uppercase and a lowercase key distinct names", () => {
    expect(fileName("A")).not.toBe(fileName("a"));
  });

  it("accepts a name of exactly 255 bytes", () => {
    expect(fileName("a".repeat(250))).toHaveLength(255);
  });

  it("throws a RangeError for a name longer than 255 bytes", () => {
    expect(() => fileName("a".repeat(251))).toThrow(
      new RangeError("fileSystemDriver: the key's file name is longer than 255 bytes."),
    );
  });
});

describe("keyOf", () => {
  it.each([
    "abc_1-2",
    "Key",
    "key",
    ".",
    "..",
    "a/b",
    "a\\b",
    "a:b",
    "*",
    "a b",
    "%",
    "^",
    "😀",
    "中文",
    "con",
    "CON",
    "nul",
    "COM1",
    "lpt9",
  ])("decodes the name fileName gives %j back to the key", (key) => {
    expect(keyOf(fileName(key))).toBe(key);
  });

  it.each([
    ["a percent-encoded safe character", "%61.json"],
    ["a caret before an uppercase letter", "^A.json"],
    ["uppercase hex", "%2F.json"],
    ["a truncated escape", "%2.json"],
    ["a caret at the end", "a^.json"],
    ["bytes that are not UTF-8", "%ff.json"],
    ["a lone surrogate encoded as UTF-8", "%ed%a0%80.json"],
    ["an unescaped Windows device name", "con.json"],
    ["an unescaped character", "a.b.json"],
    ["an uppercase letter", "A.json"],
    ["a file without the .json extension", "a.txt"],
    ["a bare extension", ".json"],
    ["a temporary file", ".2f1c7e0e-6a2b-4a8f-9d3e-0c4b8a1f5e6d.tmp"],
  ])("returns undefined for %s", (_, name) => {
    expect(keyOf(name)).toBeUndefined();
  });
});

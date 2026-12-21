import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import { isBinary, readText, readTextSync } from "./read.ts";

const folder = fs.mkdtempSync(path.join(tmpdir(), "file-scanner-read-"));
const text = (length: number) => Buffer.from("card ".repeat(length).slice(0, length));
const written = (name: string, bytes: Buffer) => {
  const file = path.join(folder, name);

  fs.writeFileSync(file, bytes);

  return file;
};

afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

describe("readText", () => {
  it.each([
    ["UTF-8", Buffer.from("café ✓"), "café ✓"],
    ["UTF-8 after its mark", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("café")]), "café"],
    ["UTF-16 LE after its mark", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("café", "utf16le")]), "café"],
    [
      "UTF-16 BE after its mark",
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("café", "utf16le").swap16()]),
      "café",
    ],
    [
      "UTF-16 BE with an odd last byte",
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("card", "utf16le").swap16(), Buffer.from([0x41])]),
      "card",
    ],
    ["nothing", Buffer.alloc(0), ""],
  ])("decodes %s, with or without skipBinary, as readTextSync does", async (name, bytes, expected) => {
    const file = written(`${name.replaceAll(/\W+/g, "-")}.html`, bytes);

    expect(await readText(file)).toBe(expected);
    expect(await readText(file, { skipBinary: true })).toBe(expected);
    expect(readTextSync(file)).toBe(expected);
  });

  it.each([
    ["text shorter than the probe", text(7999), false],
    ["text as long as the probe", text(8000), false],
    ["text longer than the probe", Buffer.concat([text(8000), Buffer.from("é"), text(9000)]), false],
    ["a character split across the end of the probe", Buffer.concat([text(7999), Buffer.from("é"), text(10)]), false],
    ["a NUL at the start", Buffer.concat([Buffer.from([0]), text(10)]), true],
    ["a NUL at the last byte of the probe", Buffer.concat([text(7999), Buffer.from([0]), text(10)]), true],
    ["a NUL past the probe", Buffer.concat([text(8000), Buffer.from([0]), text(10)]), false],
    [
      "UTF-16 LE, which holds NUL bytes",
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("card ".repeat(2000), "utf16le")]),
      false,
    ],
    [
      "UTF-16 BE, which holds NUL bytes",
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(" card", "utf16le").swap16()]),
      false,
    ],
  ])("reads %s, with skipBinary, by isBinary's rule", async (name, bytes, isBinaryFile) => {
    const file = written(`${name.replaceAll(/\W+/g, "-")}.txt`, bytes);

    expect(isBinary(file)).toBe(isBinaryFile);
    expect(await readText(file, { skipBinary: true })).toBe(isBinaryFile ? undefined : readTextSync(file));
  });

  // As a network or FUSE file system may read fewer bytes than asked before the end of the file.
  it("reads a file whole with skipBinary when the file system reads it in short pieces", async () => {
    const bytes = Buffer.concat([text(8000), Buffer.from("é"), text(9000)]);
    const file = written("short-reads.txt", bytes);
    const open = fs.promises.open;
    const opened = vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
      const handle = await open(...args);
      const read = handle.read.bind(handle) as (...args: unknown[]) => ReturnType<typeof handle.read>;

      handle.read = (async (buffer: Buffer, offset: number, length: number, position: number | null) =>
        read(buffer, offset, Math.min(length, 100), position)) as typeof handle.read;

      return handle;
    });

    try {
      expect(await readText(file, { skipBinary: true })).toBe(bytes.toString("utf8"));
    } finally {
      opened.mockRestore();
    }
  });

  it("reads a binary file whole without skipBinary", async () => {
    const file = written("binary.bin", Buffer.from([0x61, 0, 0x62]));

    expect(await readText(file)).toBe("a\0b");
  });

  it.each([{}, { skipBinary: true }])(
    "gives nothing for a file gone or a folder with skipMissing, %o",
    async (options) => {
      expect(await readText(path.join(folder, "gone.html"), { ...options, skipMissing: true })).toBeUndefined();
      expect(await readText(folder, { ...options, skipMissing: true })).toBeUndefined();
    },
  );

  it.each([{}, { skipBinary: true }])("passes on Node.js's error for a file gone, %o", async (options) => {
    await expect(readText(path.join(folder, "gone.html"), options)).rejects.toThrow(/ENOENT/);
    expect(() => readTextSync(path.join(folder, "gone.html"))).toThrow(/ENOENT/);
  });

  // Node.js names the path in a system error such as ENOENT, but not when the text is too long for one string.
  it("names the file in an error that does not", async () => {
    const file = written("long.html", text(10));
    const cause = new RangeError("Cannot create a string longer than 0x1fffffe8 characters");
    const read = vi.spyOn(fs.promises, "readFile").mockRejectedValue(cause);

    try {
      await expect(readText(file)).rejects.toThrow(
        expect.objectContaining({ message: `${file}: ${cause.message}`, cause }),
      );
    } finally {
      read.mockRestore();
    }
  });

  // As for a file over 2 GiB, whose error says why by its code alone.
  it("keeps the code of an error it names the file in", async () => {
    const file = written("huge.html", text(10));
    const cause = Object.assign(new RangeError("File size (3221225472) is greater than 2 GiB"), {
      code: "ERR_FS_FILE_TOO_LARGE",
    });
    const read = vi.spyOn(fs.promises, "readFile").mockRejectedValue(cause);

    try {
      await expect(readText(file)).rejects.toThrow(
        expect.objectContaining({ message: `${file}: ${cause.message}`, code: cause.code, cause }),
      );
    } finally {
      read.mockRestore();
    }
  });
});

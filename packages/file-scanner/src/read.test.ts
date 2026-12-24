import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { readText as ReadText } from "./read.ts";
import { isBinary, readTextSync } from "./read.ts";

const folder = fs.mkdtempSync(path.join(tmpdir(), "file-scanner-read-"));
const text = (length: number) => Buffer.from("card ".repeat(length).slice(0, length));
const written = (name: string, bytes: Buffer) => {
  const file = path.join(folder, name);

  fs.writeFileSync(file, bytes);

  return file;
};

afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

// Only the buffer overload, so a test can simulate a short read or a disk error.
const disk: {
  read(
    fd: number,
    buffer: Buffer,
    offset: number,
    length: number,
    position: number | null,
    done: (error: NodeJS.ErrnoException | null, bytes: number, buffer: Buffer) => void,
  ): void;
  readSync(fd: number, buffer: Buffer, offset: number, length: number, position: number | null): number;
} = fs;

// The clock reads are timed by, which only `readSlowly` moves, so a busy machine changes no test.
let clock = 0;

beforeAll(() => {
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});

afterAll(() => vi.restoreAllMocks());

// Makes each of the next `count` reads take 2 ms to open its file, as a virus scanner or a network folder does.
async function readSlowly(read: typeof ReadText, count: number): Promise<void> {
  const file = written("slow.txt", text(10));
  const open = fs.openSync;
  const slow = vi.spyOn(fs, "openSync").mockImplementation((...args) => {
    clock += 2;

    return open(...args);
  });

  try {
    for (let i = 0; i < count; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one read after another, as each counts
      await read(file, { skipBinary: true });
    }
  } finally {
    slow.mockRestore();
  }
}

// Whether `read` waits on the disk for a file, rather than leaving other reads to run beside it.
async function waitsOnDisk(read: typeof ReadText): Promise<boolean> {
  const file = written("probe.txt", text(10));
  const opened = vi.spyOn(fs, "openSync");

  try {
    await read(file, { skipBinary: true });

    return opened.mock.calls.length > 0;
  } finally {
    opened.mockRestore();
  }
}

// The disk's pace starts by the platform the module loads on.
async function freshReadText(platform = "linux"): Promise<typeof ReadText> {
  const { platform: actual } = process;

  vi.resetModules();
  Object.defineProperty(process, "platform", { value: platform });

  try {
    return (await import("./read.ts")).readText;
  } finally {
    Object.defineProperty(process, "platform", { value: actual });
  }
}

describe("how readText waits on the disk", () => {
  it("reads files side by side from the first one on Windows", async () => {
    expect(await waitsOnDisk(await freshReadText("win32"))).toBe(false);
  });

  it("reads one file at a time while reads are fast, and side by side once 8 were slow", async () => {
    const read = await freshReadText();

    expect(await waitsOnDisk(read)).toBe(true);
    await readSlowly(read, 7);
    expect(await waitsOnDisk(read)).toBe(true);
    // The fast read between took one back.
    await readSlowly(read, 2);
    expect(await waitsOnDisk(read)).toBe(false);
  });

  it("does not take a few slow reads among fast ones for a slow disk", async () => {
    const read = await freshReadText();

    for (let i = 0; i < 12; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one read after another, as each counts
      await readSlowly(read, 1);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await waitsOnDisk(read)).toBe(true);
    }
  });
});

describe.each([
  ["a fast disk", 0],
  ["a slow disk", 8],
])("readText on %s", (_disk, slowReads) => {
  let readText: typeof ReadText;

  beforeAll(async () => {
    readText = await freshReadText();
    await readSlowly(readText, slowReads);
  });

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
    const read = disk.read;
    const pieces = vi
      .spyOn(disk, "read")
      .mockImplementation((fd, buffer, offset, length, position, done) =>
        read(fd, buffer, offset, Math.min(length, 100), position, done),
      );
    const readSync = disk.readSync;
    const piecesSync = vi
      .spyOn(disk, "readSync")
      .mockImplementation((fd, buffer, offset, length, position) =>
        readSync(fd, buffer, offset, Math.min(length, 100), position),
      );

    try {
      expect(await readText(file, { skipBinary: true })).toBe(bytes.toString("utf8"));
      expect(pieces.mock.calls.length + piecesSync.mock.calls.length).toBeGreaterThanOrEqual(80);
    } finally {
      pieces.mockRestore();
      piecesSync.mockRestore();
    }
  });

  it("closes the descriptor when a binary probe fails and names the file", async () => {
    const file = written("failed.txt", text(32));
    const cause = Object.assign(new Error("read failed"), { code: "EIO" });
    const failed = vi.spyOn(disk, "read").mockImplementationOnce((_fd, buffer, _offset, _length, _position, done) => {
      done(cause, 0, buffer);
    });
    const failedSync = vi.spyOn(disk, "readSync").mockImplementationOnce(() => {
      throw cause;
    });

    try {
      await expect(readText(file, { skipBinary: true, skipMissing: true })).rejects.toMatchObject({
        message: `${file}: read failed`,
        code: "EIO",
        cause,
      });
      expect(() => fs.fstatSync([...failed.mock.calls, ...failedSync.mock.calls][0]![0])).toThrow(/EBADF/);
    } finally {
      failed.mockRestore();
      failedSync.mockRestore();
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
    const readSync = vi.spyOn(fs, "readFileSync").mockImplementation(() => {
      throw cause;
    });

    try {
      await expect(readText(file)).rejects.toThrow(
        expect.objectContaining({ message: `${file}: ${cause.message}`, cause }),
      );
    } finally {
      read.mockRestore();
      readSync.mockRestore();
    }
  });

  // As for a file over 2 GiB, whose error says why by its code alone.
  it("keeps the code of an error it names the file in", async () => {
    const file = written("huge.html", text(10));
    const cause = Object.assign(new RangeError("File size (3221225472) is greater than 2 GiB"), {
      code: "ERR_FS_FILE_TOO_LARGE",
    });
    const read = vi.spyOn(fs.promises, "readFile").mockRejectedValue(cause);
    const readSync = vi.spyOn(fs, "readFileSync").mockImplementation(() => {
      throw cause;
    });

    try {
      await expect(readText(file)).rejects.toThrow(
        expect.objectContaining({ message: `${file}: ${cause.message}`, code: cause.code, cause }),
      );
    } finally {
      read.mockRestore();
      readSync.mockRestore();
    }
  });
});

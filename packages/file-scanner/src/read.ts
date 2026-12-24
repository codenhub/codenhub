import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

// How much of a file git reads to call it binary.
const BINARY_PROBE = 8000;
// How long a file reported empty is waited on for its text: 10 polls, 10 ms apart.
const WRITE_POLLS = 10;
const WRITE_POLL_MS = 10;

/**
 * Whether a file is binary, by git's rule: a NUL byte in its first 8,000 bytes, unless it starts
 * with a UTF-16 byte order mark. Only those bytes are read, so a video costs nothing.
 */
export function isBinary(file: string): boolean {
  const head = Buffer.alloc(BINARY_PROBE);
  const handle = fs.openSync(file, "r");
  let length: number;

  try {
    length = fs.readSync(handle, head, 0, BINARY_PROBE, 0);
  } finally {
    fs.closeSync(handle);
  }

  return isBinaryHead(head.subarray(0, length));
}

function isBinaryHead(head: Buffer): boolean {
  const isUtf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);

  return !isUtf16 && head.includes(0);
}

// A walk opens thousands of small files. Use a descriptor directly to avoid
// creating a FileHandle and its promise machinery for every probe and close.
const open = /* @__PURE__ */ promisify(fs.open);
const close = /* @__PURE__ */ promisify(fs.close);
const readRest = /* @__PURE__ */ promisify(fs.readFile);

// Read through short reads on network file systems, leaving the descriptor
// at the first byte after the probe so a text file continues from there.
function readHead(fd: number): Promise<Buffer> {
  const buffer = Buffer.alloc(BINARY_PROBE);

  return new Promise((resolve, reject) => {
    let offset = 0;

    function received(error: NodeJS.ErrnoException | null, length: number): void {
      if (error !== null) {
        reject(error);
        return;
      }
      offset += length;
      if (length === 0 || offset === buffer.length) {
        resolve(buffer.subarray(0, offset));
        return;
      }
      fs.read(fd, buffer, offset, buffer.length - offset, null, received);
    }

    fs.read(fd, buffer, 0, buffer.length, null, received);
  });
}

/** How {@link readText} reads a file. */
export interface ReadTextOptions {
  /**
   * Give nothing for a binary file, by {@link isBinary}'s rule, reading only its first 8,000 bytes,
   * in the same open as its text.
   */
  skipBinary?: boolean;
  /** Give nothing for a file that is gone, or is a folder, as one deleted since a walk found it. */
  skipMissing?: boolean;
}

/**
 * The text of one file, decoded as `readFiles` decodes it: UTF-16 after a UTF-16 byte order mark,
 * and UTF-8 otherwise, without the mark. Nothing only where `options` says. Throws Node.js's error
 * for a file that cannot be read, naming the file when Node.js does not.
 */
export async function readText(file: string, options: ReadTextOptions = {}): Promise<string | undefined> {
  try {
    if (options.skipBinary !== true) {
      return decode(await fs.promises.readFile(file));
    }

    const fd = await open(file, "r");

    try {
      const head = await readHead(fd);

      if (isBinaryHead(head)) {
        return undefined;
      }

      return decode(head.length < BINARY_PROBE ? head : Buffer.concat([head, await readRest(fd)]));
    } finally {
      await close(fd);
    }
  } catch (error) {
    const { code } = error as { code?: unknown };

    if (options.skipMissing === true && (code === "ENOENT" || code === "EISDIR")) {
      return undefined;
    }

    throw namingFile(error, file);
  }
}

/** {@link readText} of a whole file, waiting on the disk. */
export function readTextSync(file: string): string {
  try {
    return decode(fs.readFileSync(file));
  } catch (error) {
    throw namingFile(error, file);
  }
}

/* A file is UTF-8 unless it starts with a UTF-16 byte order mark, which
   Windows PowerShell 5.1 writes for `"card" > safelist.txt`: read as UTF-8,
   every other byte of that is a NUL, and no word in it is found. The mark is
   dropped, as UTF-8's is. Without one, a file is UTF-8. */
function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.toString("utf16le", 2);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    // Node.js has no UTF-16 BE decoder, so the pairs are swapped to LE; an odd last byte is dropped, as LE drops it.
    const body = Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2)));

    return body.swap16().toString("utf16le");
  }

  return bytes.toString("utf8", bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0);
}

/* Node.js names the path in a system error, such as ENOENT or EACCES, but not
   in the one for a file too long for a string, which would leave a reader of a
   broad glob unable to tell which file to leave out. Its code is kept, which
   says why to a caller that reports it, as ERR_FS_FILE_TOO_LARGE or EIO. */
function namingFile(error: unknown, file: string): unknown {
  if (!(error instanceof Error) || error.message.includes(file)) {
    return error;
  }

  const { code } = error as { code?: unknown };
  const named = new Error(`${file}: ${error.message}`, { cause: error });

  return code === undefined ? named : Object.assign(named, { code });
}

/**
 * Waits while a file a watcher reported is empty, for at most 100 ms, so it is read once its text
 * has landed.
 *
 * Writing a file empties it before its text lands, and the watcher can report the change in
 * between. Chokidar 3, which Vite 5 to 8 bundle, drops a second change within 50 ms, so the write
 * that follows may never be reported, and the file's text would be missed until it changes again.
 * Vite's own `read()` waits the same way (vitejs/vite#610); a file emptied again in that time is
 * still waited on. A file that cannot be read is left to the read, which reports it.
 */
export async function waitUntilWritten(file: string): Promise<void> {
  const isEmpty = (): boolean => {
    try {
      return fs.statSync(file).size === 0;
    } catch {
      return false;
    }
  };

  for (let poll = 0; poll < WRITE_POLLS && isEmpty(); poll += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each poll waits on the one before
    await delay(WRITE_POLL_MS);
  }
}

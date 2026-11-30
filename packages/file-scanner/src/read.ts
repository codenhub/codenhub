import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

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

  const isUtf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);

  return !isUtf16 && head.subarray(0, length).includes(0);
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

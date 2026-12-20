import fs from "node:fs";

/* A file's text as `readFiles` of @codenhub/file-scanner decodes it, or nothing when it is gone,
   for a file a walk or a glob already found: `readFiles` resolves each entry again first, which
   costs a check and a stat of every file, a third of reading 2,000 on Windows. */
export function readText(file: string): string | undefined {
  try {
    return decode(fs.readFileSync(file));
  } catch (error) {
    return absent(file, error);
  }
}

/* `readText` without waiting on the disk, so a scan reads the next files while it reads the
   words of one: a disk that is slow to open a file, as Windows with a virus scanner, opens
   several at once. */
export async function readTextAsync(file: string): Promise<string | undefined> {
  try {
    return decode(await fs.promises.readFile(file));
  } catch (error) {
    return absent(file, error);
  }
}

// How much of a file git reads to call it binary, as `isBinary` of @codenhub/file-scanner reads.
const BINARY_PROBE = 8000;

/* `readTextAsync` for a file a walk found, or nothing for a binary one, by `isBinary`'s rule of
   @codenhub/file-scanner: a NUL byte in its first 8,000 bytes, unless it starts with a UTF-16 byte
   order mark. The file is opened once, where `isBinary` opens it again, and only those bytes are
   read of a binary one, so a video costs nothing. */
export async function readTextUnlessBinary(file: string): Promise<string | undefined> {
  let handle: fs.promises.FileHandle;

  try {
    handle = await fs.promises.open(file, "r");
  } catch (error) {
    return absent(file, error);
  }

  try {
    // Read from where the file is, so `readFile` goes on from there.
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(BINARY_PROBE), 0, BINARY_PROBE, null);
    const head = buffer.subarray(0, bytesRead);
    const isUtf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);

    if (!isUtf16 && head.includes(0)) {
      return undefined;
    }

    return decode(bytesRead < BINARY_PROBE ? head : Buffer.concat([head, await handle.readFile()]));
  } catch (error) {
    return absent(file, error);
  } finally {
    await handle.close();
  }
}

// Nothing for a file gone since it was found, and otherwise the error, naming the file.
function absent(file: string, error: unknown): undefined {
  const { code } = error as { code?: unknown };

  if (code === "ENOENT" || code === "EISDIR") {
    return undefined;
  }
  // Node.js names the path in a system error, but not in the one for a file too long for a string.
  throw error instanceof Error && !error.message.includes(file)
    ? new Error(`${file}: ${error.message}`, { cause: error })
    : error;
}

/* UTF-16 after its byte order mark, which Windows PowerShell 5.1 writes, and UTF-8 otherwise,
   without the mark. */
function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.toString("utf16le", 2);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    // Node.js has no UTF-16 BE decoder, so the pairs are swapped to LE; an odd last byte is dropped, as LE drops it.
    return Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2)))
      .swap16()
      .toString("utf16le");
  }

  return bytes.toString("utf8", bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0);
}

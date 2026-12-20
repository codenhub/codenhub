import fs from "node:fs";

/* A file's text as `readFiles` of @codenhub/file-scanner decodes it, or nothing when it is gone,
   for a file a walk or a glob already found: `readFiles` resolves each entry again first, which
   costs a check and a stat of every file, a third of reading 2,000 on Windows. UTF-16 after its
   byte order mark, which Windows PowerShell 5.1 writes, and UTF-8 otherwise, without the mark. */
export function readText(file: string): string | undefined {
  let bytes: Buffer;

  try {
    bytes = fs.readFileSync(file);
  } catch (error) {
    const { code } = error as { code?: unknown };

    if (code === "ENOENT" || code === "EISDIR") {
      return undefined;
    }
    // Node.js names the path in a system error, but not in the one for a file too long for a string.
    throw error instanceof Error && !error.message.includes(file)
      ? new Error(`${file}: ${error.message}`, { cause: error })
      : error;
  }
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

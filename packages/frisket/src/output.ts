import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";

import { HEAD_BYTES, OWN_HEAD } from "./core/claims.ts";

/* How the command replaces its output: written to a temporary file beside it
   and renamed over it, so a write that fails partway leaves the previous file
   whole and a reader never sees half of one. */

/* A name anyone could guess, such as one from the process ID, let whoever can
   write to the target's folder plant a link there first, and the write went
   through it to a file the build was never given. The name is random, and the
   file is created with `wx`, which fails on any entry already there, a link
   included, so the file written is always one this build created. Everything
   after goes through the handle, never the name. */
export async function createTemporary(target: string): Promise<{ path: string; handle: fs.FileHandle }> {
  for (let attempt = 1; ; attempt += 1) {
    const name = `${target}.${randomBytes(8).toString("hex")}.tmp`;

    try {
      // oxlint-disable-next-line no-await-in-loop -- a name is tried only once the one before it is taken
      return { path: name, handle: await fs.open(name, "wx") };
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST" || attempt === 5) {
        throw error;
      }
    }
  }
}

/* Windows refuses to rename over a file another process holds open without
   delete sharing, which an antivirus scan or a dev server does for a moment
   after a write. The rename is retried briefly there; elsewhere it is atomic
   and fails only for a reason a retry does not fix. */
export async function replaceFile(from: string, to: string): Promise<void> {
  const busy = new Set(["EACCES", "EBUSY", "EPERM"]);

  for (let attempt = 1; ; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each attempt waits on the one before
      await fs.rename(from, to);
      return;
    } catch (error) {
      if (process.platform !== "win32" || attempt === 10 || !busy.has((error as { code?: string }).code ?? "")) {
        throw error;
      }

      // oxlint-disable-next-line no-await-in-loop -- the backoff between attempts
      await new Promise((resolve) => setTimeout(resolve, attempt * 20));
    }
  }
}

/* Node.js's reason and code for a failed system call, without the paths its
   message names, which for a write are mostly the temporary file's: a name the
   user never gave and cannot find afterwards. Nothing for another error. */
export function systemReason(error: unknown): { reason: string; code: string } | undefined {
  const { code } = error as { code?: unknown };

  if (!(error instanceof Error) || typeof code !== "string" || !error.message.startsWith(`${code}: `)) {
    return undefined;
  }

  // As in "EACCES: permission denied, open '/srv/app.css.42.tmp'".
  return { reason: error.message.slice(code.length + 2).replace(/, \w+ '.*$/s, ""), code };
}

/* Written beside the output and renamed over it, so a write that fails partway,
   on a full disk say, leaves the previous stylesheet whole rather than a
   truncated one a deploy would ship. */
export async function writeOutput(css: string, output: string, given: string): Promise<void> {
  let temporary: string | undefined;

  try {
    await fs.mkdir(path.dirname(output), { recursive: true });

    const created = await createTemporary(output);

    temporary = created.path;
    try {
      await created.handle.writeFile(css);
      await keepModeOf(created.handle, output);
    } finally {
      await created.handle.close();
    }
    await replaceFile(temporary, output);
  } catch (error) {
    // Best effort, and only for a file this build created: the error worth reporting is the one above.
    if (temporary !== undefined) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
    }
    throw new Error(`cannot write --output ${given}: ${describeWriteError(error)}`, { cause: error });
  }
}

/* The stylesheet is renamed over the output, so it would come out with the mode
   of a new file: a `0640` file would come back `0644`, readable by everyone.
   The temporary file takes the permission bits of the file it replaces first.
   Windows keeps none: its mode is only the read-only attribute, which a rename
   over the file refuses. */
async function keepModeOf(handle: fs.FileHandle, target: string): Promise<void> {
  if (process.platform === "win32") {
    return;
  }

  const previous = await fs.stat(target).catch((error: unknown) => {
    if ((error as { code?: string }).code === "ENOENT") {
      return undefined;
    }
    throw error;
  });

  if (previous !== undefined) {
    await handle.chmod(previous.mode & 0o777);
  }
}

/* Node.js names the path a system call failed on, and here that is mostly the
   temporary file, a name the user never gave and cannot find afterwards. The
   message keeps Node.js's reason and code, drops the paths, and says what to do. */
export function describeWriteError(error: unknown): string {
  const system = systemReason(error);

  if (system === undefined) {
    return error instanceof Error ? error.message : String(error);
  }

  const { reason, code } = system;
  let advice = "fix that, or name another file";

  if (["EACCES", "EPERM", "EROFS"].includes(code)) {
    advice = "check that you can write to it and to its folder, or name another file";
  } else if (["ENOSPC", "EDQUOT"].includes(code)) {
    advice = "free some space, or name a file on another disk";
  }

  return `${reason} (${code}); ${advice}.`;
}

/* The output is replaced whole, so a file this command did not write is
   refused rather than lost: a template named as the output by mistake, or a
   stylesheet written by hand. A file that starts with this command's head is
   replaced; another tool's banner or a layer order does not tell a stylesheet
   written by hand from a built one. A file of no bytes, or of whitespace
   alone, holds nothing to lose and is replaced too. What is not a file, after
   any link, is refused:
   renaming over a pipe, or as root over a device such as `/dev/null`, would
   replace it with the stylesheet. A file that cannot be read is refused: a
   directory can let a file be renamed over that it does not let be read. */
export async function assertReplaceable(
  entries: readonly string[],
  given: string,
  cwd: string,
  output: string,
): Promise<void> {
  if (entries.some((entry) => path.relative(path.resolve(cwd, entry), output) === "")) {
    throw new Error(`--output ${given} is also a --content file; name a stylesheet to write.`);
  }

  let head: string;
  let size: number;

  try {
    const stats = await fs.stat(output);

    if (!stats.isFile()) {
      throw new NotAFileError(notAFile(given, kindOf(stats)));
    }
    if (stats.size === 0) {
      return;
    }
    size = stats.size;

    const handle = await fs.open(output);

    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);

      head = buffer.toString("utf8", 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return;
    }
    if (error instanceof NotAFileError) {
      throw error;
    }

    throw new Error(
      `cannot read --output ${given} to check it is a stylesheet this command wrote: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  // `\s` takes a byte order mark too. A head past the bytes read is not found, and the file is refused.
  if (head.trim() === "" && Buffer.byteLength(head) === size) {
    return;
  }
  if (!OWN_HEAD.test(head)) {
    throw new Error(`--output ${given} holds something this command did not write; move it or name another file.`);
  }
}

/* The source map beside the output is replaced whole too, so one another tool
   wrote there, such as Sass's, is refused rather than lost. A map this command
   wrote says so in its `x_frisket` key; an empty file holds nothing to lose. */
export async function assertMapReplaceable(map: string, given: string): Promise<void> {
  let text: string;

  try {
    const stats = await fs.stat(map);

    if (!stats.isFile()) {
      throw new NotAFileError(`${given} is ${kindOf(stats)}, not a file; move it to write the source map.`);
    }
    text = await fs.readFile(map, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return;
    }
    if (error instanceof NotAFileError) {
      throw error;
    }

    throw new Error(
      `cannot read ${given} to check it is a source map this command wrote: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (text.trim() === "" || isOwnMap(text)) {
    return;
  }

  throw new Error(`${given} holds something this command did not write; move it or name another --output.`);
}

function isOwnMap(text: string): boolean {
  try {
    return (JSON.parse(text) as { x_frisket?: unknown } | null)?.x_frisket === true;
  } catch {
    return false;
  }
}

class NotAFileError extends Error {}

export function notAFile(given: string, kind: string): string {
  return `--output ${given} is ${kind}, not a file; name a stylesheet to write.`;
}

function kindOf(stats: { isDirectory(): boolean; isFIFO(): boolean; isSocket(): boolean }): string {
  if (stats.isDirectory()) {
    return "a folder";
  }
  if (stats.isFIFO()) {
    return "a pipe";
  }

  return stats.isSocket() ? "a socket" : "a device";
}

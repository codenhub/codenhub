/* The files a bundle's `url()`s name, as fonts and icons, copied to `assets/`
   beside the output, so the stylesheet reaches each where the site serves it
   rather than by a path into `node_modules`, which a deployed site does not. */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";

import { moveUrls } from "./core/rebase.ts";
import { realPathOf } from "./host.ts";
import { createTemporary, replaceFile, systemReason } from "./output.ts";

/**
 * Copies each file a relative `url()` in `css`, written to `output`, names to `assets/` beside
 * `output`, and returns `css` with each such `url()` pointing at its copy, with each file copied and
 * a notice for each `url()` that names no file, which stays as written. A copy never replaces a file
 * that holds other bytes, which fails before anything is copied, so the output is not written either.
 */
export async function copyAssets(
  css: string,
  output: string,
  cwd: string,
): Promise<{ css: string; files: readonly string[]; notices: readonly string[] }> {
  const folder = path.dirname(output);
  const root = realPathOf(cwd);
  const nameOf = (file: string) => path.relative(root, file);
  // Each file a `url()` names, with the name of its copy, or nothing when it is no file.
  const copies = new Map<string, { name: string; bytes: Buffer } | undefined>();
  const notices: string[] = [];

  const moved = moveUrls(css, (reference) => {
    const file = path.resolve(folder, reference);

    if (!copies.has(file)) {
      const copy = copyOf(file);

      copies.set(file, copy);
      if (copy === undefined) {
        notices.push(`url() names ${nameOf(file)}, which is no file, so the bundle leaves it as written.`);
      }
    }

    const copy = copies.get(file);

    return copy === undefined ? undefined : `./assets/${copy.name}`;
  });
  const files = [...copies.keys()].filter((file) => copies.get(file) !== undefined);
  const toWrite = new Map<string, { file: string; bytes: Buffer }>();

  for (const file of files) {
    const { name, bytes } = copies.get(file)!;
    const target = path.join(folder, "assets", name);
    // oxlint-disable-next-line no-await-in-loop -- each target is looked at before any is written
    const there = toWrite.get(target)?.bytes ?? (await readOrNothing(target, file));

    if (there !== undefined && !there.equals(bytes)) {
      throw new Error(
        `cannot copy ${nameOf(file)} to ${nameOf(target)}: a file there holds other bytes; move it, or delete it.`,
      );
    }
    if (there === undefined) {
      toWrite.set(target, { file, bytes });
    }
  }
  for (const [target, { file, bytes }] of toWrite) {
    // oxlint-disable-next-line no-await-in-loop -- one copy at a time, so a failure names the first that failed
    await writeCopy(target, bytes).catch((error: unknown) => {
      throw failure(file, target, error);
    });
  }

  return { css: moved, files, notices };

  async function readOrNothing(target: string, file: string): Promise<Buffer | undefined> {
    try {
      return await fs.readFile(target);
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") {
        return undefined;
      }
      throw failure(file, target, error);
    }
  }

  function failure(file: string, target: string, error: unknown): Error {
    const system = systemReason(error);
    const reason = system === undefined ? String(error) : `${system.reason} (${system.code})`;

    return new Error(`cannot copy ${nameOf(file)} to ${nameOf(target)}: ${reason}.`, { cause: error });
  }
}

/* The copy of `file`, named by its name and bytes, as `dot-1a2b3c4d.png`, so a
   file that changes gets a new name a site may cache for good, or nothing when
   it is no file. */
function copyOf(file: string): { name: string; bytes: Buffer } | undefined {
  if (statSync(file, { throwIfNoEntry: false })?.isFile() !== true) {
    return undefined;
  }

  const bytes = readFileSync(file);
  const ext = path.extname(file);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);

  return { name: `${path.basename(file, ext)}-${hash}${ext}`, bytes };
}

/* Written beside the copy and renamed over it, so a write that fails partway
   leaves no truncated file that the next build would refuse to replace. */
async function writeCopy(target: string, bytes: Buffer): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });

  const { path: temporary, handle } = await createTemporary(target);

  try {
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
    await replaceFile(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

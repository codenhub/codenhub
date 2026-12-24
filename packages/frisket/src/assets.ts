/* The files a bundle's `url()`s name, as fonts and icons, copied to `assets/`
   beside the output, so the stylesheet reaches each where the site serves it
   rather than by a path into `node_modules`, which a deployed site does not. */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";

import type { Stylesheet } from "./core/build.ts";
import { isInside, packageOf } from "./core/place.ts";
import { moveUrls } from "./core/rebase.ts";
import { realPathOf } from "./host.ts";
import { createTemporary, replaceFile, systemReason } from "./output.ts";
import { NODE_PATHS } from "./rebase.ts";

/**
 * Copies each file a relative `url()` or `image-set()` string in `css`, written to `output`, names to
 * `assets/` beside `output`, and returns `css` with each pointing at its copy, with each file copied and
 * a notice for each `url()` that names no file, which stays as written. A copy never replaces a file
 * that holds other bytes, and a stylesheet of `stylesheets` in a package names no file outside that
 * package; either fails before anything is copied, so the output is not written either.
 *
 * @param stylesheets - The stylesheet files `css` was built from, with their CSS as each names paths.
 */
export async function copyAssets(
  css: string,
  output: string,
  cwd: string,
  stylesheets: readonly Stylesheet[],
): Promise<{ css: string; files: readonly string[]; notices: readonly string[] }> {
  const folder = path.dirname(output);
  const root = realPathOf(cwd);
  const nameOf = (file: string) => path.relative(root, file).replaceAll("\\", "/");

  for (const stylesheet of stylesheets) {
    // As the stylesheet's own name and the bundle's @import failures name a package.
    assertInPackage(stylesheet, folder, nameOf);
  }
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
    const target = path.join(assetsFolderOf(output), name);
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

/** The folder beside `output` the bundle copies files into. */
export function assetsFolderOf(output: string): string {
  return path.join(path.dirname(output), "assets");
}

/** Whether `name` is a copy's, as `dot-1a2b3c4d.png`, or the temporary file a copy is written through. */
export function isCopyName(name: string): boolean {
  return /-[\da-f]{8}(?:\.[^.]+)?(?:\.[\da-f]{16}\.tmp)?$/.test(name);
}

/* Fails on a `url()` in a stylesheet in a package that names a file outside
   it, as the system resolves both, so a package cannot have the bundle copy
   another file of the project where the site serves it. A rule `@compose`
   copied out of a package's stylesheet is judged from that stylesheet, where
   the stylesheet it was copied into names the same file. */
function assertInPackage(
  { name, file, css, composed = [] }: Stylesheet,
  folder: string,
  nameOf: (file: string) => string,
): void {
  const owner = packageOf(realPathOf(file), NODE_PATHS);
  // Each file the stylesheet's `url()`s name, as the system resolves it, read once a composed rule needs it.
  let named: Set<string> | undefined;

  if (owner !== undefined) {
    moveUrls(css, (reference, written) => {
      for (const candidate of packagePaths(reference, written)) {
        const copied = copiedFile(file, candidate, folder);

        if (isFile(copied) && !isInside(owner, realPathOf(copied), NODE_PATHS)) {
          throw new Error(`${name}: ${written} names a file outside its package ${nameOf(owner)}; ${OUTSIDE}`);
        }
      }

      return undefined;
    });
  }
  for (const { className, from, css: rules } of composed) {
    const giver = packageOf(realPathOf(from.file), NODE_PATHS);

    if (giver === undefined) {
      continue;
    }
    moveUrls(rules, (reference, written) => {
      const copied = copiedFile(from.file, reference, folder);

      if (isFile(copied) && !isInside(giver, realPathOf(copied), NODE_PATHS)) {
        named ??= filesNamed(file, css, folder);
        if (named.has(realPathOf(copied))) {
          throw new Error(
            `${name}: @compose ${className} from ${from.name}: ${written} names a file outside its package ${nameOf(giver)}; ${OUTSIDE}`,
          );
        }
      }

      return undefined;
    });
  }
}

// Windows tools may read a CSS escape as a path separator. Apply the package
// boundary to both interpretations, but copy only the decoded CSS path.
function packagePaths(reference: string, written: string): string[] {
  if (path.sep !== "\\" || !written.includes("\\")) {
    return [reference];
  }
  const argument = written.endsWith(")") ? written.slice(written.indexOf("(") + 1, -1).trim() : written;
  const raw = argument.startsWith('"') || argument.startsWith("'") ? argument.slice(1, -1) : argument;

  return [reference, raw.replace(/[?#][\s\S]*$/, "")];
}

const OUTSIDE = "a package's stylesheet reaches only its own files.";

/* The file the copy reads for `reference`, a `url()` of `file`: the one beside
   `file`, or, where no relative path reaches it, as on another drive, the one
   beside the output, since the output keeps the `url()` as written. */
function copiedFile(file: string, reference: string, folder: string): string {
  const beside = path.resolve(path.dirname(file), reference);

  return path.isAbsolute(path.relative(folder, beside)) ? path.resolve(folder, reference) : beside;
}

// Each file a `url()` of `css`, in `file`, names, as the system resolves it.
function filesNamed(file: string, css: string, folder: string): Set<string> {
  const named = new Set<string>();

  moveUrls(css, (reference) => {
    const copied = copiedFile(file, reference, folder);

    if (isFile(copied)) {
      named.add(realPathOf(copied));
    }

    return undefined;
  });

  return named;
}

function isFile(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

/* The copy of `file`, named by its name and bytes, as `dot-1a2b3c4d.png`, so a
   file that changes gets a new name a site may cache for good, or nothing when
   it is no file. */
function copyOf(file: string): { name: string; bytes: Buffer } | undefined {
  if (!isFile(file)) {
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

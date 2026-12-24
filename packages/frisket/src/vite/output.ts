import { randomBytes } from "node:crypto";
import fs from "node:fs";
import * as fsp from "node:fs/promises";
import path from "node:path";

import { slashed } from "../core/paths.ts";
import { createTemporary, replaceFile, systemReason } from "../output.ts";
import { pluginError } from "./errors.ts";

/* The stylesheets live in Vite's cache folder, written as the command
   writes its output: to a temporary file renamed over the last one, so another
   server or build reading it never sees half a file. */

const ADVICE = "fix that, or set cacheDir to a folder you can write to";

// Take an idle cache by rename. Another build can use a different keep list, reader, or
// preset callback even when root and source names agree. A live folder is never taken.
export function takeOutputFolder(folder: string): { output: string; release: () => void } {
  try {
    const parent = path.dirname(folder);
    const key = path.basename(folder);
    const active = `${folder}-writing-${randomBytes(8).toString("hex")}`;

    fs.mkdirSync(parent, { recursive: true });
    for (const name of fs.readdirSync(parent)) {
      if (name === key || (name.startsWith(`${key}-`) && /^\d+$/.test(name.slice(key.length + 1)))) {
        try {
          fs.renameSync(path.join(parent, name), active);
          break;
        } catch (error) {
          // Another writer took it first.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
          }
        }
      }
    }
    fs.mkdirSync(active, { recursive: true });

    return { output: fs.realpathSync.native(active), release: () => returnOutputFolder(active, folder) };
  } catch (error) {
    throw cannotWrite(folder, error);
  }
}

function returnOutputFolder(active: string, folder: string): void {
  for (let index = 0; ; index++) {
    const idle = index === 0 ? folder : `${folder}-${index}`;

    try {
      fs.renameSync(active, idle);
      return;
    } catch (error) {
      // The cache may have been deleted, or another build finished first.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      if (!fs.existsSync(idle)) {
        throw cannotWrite(idle, error);
      }
    }
  }
}

/* Whether the file changed. One whose bytes are already these is not
   written, so Vite sees no change and two servers on one project do not
   rewrite each other's. The folder is created again, in case the cache was
   deleted while the server runs. */
export async function writeIfChanged(file: string, css: string): Promise<boolean> {
  try {
    if ((await readOrNothing(file)) === css) {
      return false;
    }
    await fsp.mkdir(path.dirname(file), { recursive: true });

    const created = await createTemporary(file);

    try {
      try {
        await created.handle.writeFile(css);
      } finally {
        await created.handle.close();
      }
      await replaceFile(created.path, file);
    } catch (error) {
      // Best effort: the error worth reporting is the write's.
      await fsp.rm(created.path, { force: true }).catch(() => undefined);
      throw error;
    }

    return true;
  } catch (error) {
    throw cannotWrite(file, error);
  }
}

async function readOrNothing(file: string): Promise<string | undefined> {
  try {
    return await fsp.readFile(file, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

function cannotWrite(target: string, error: unknown): Error {
  const system = systemReason(error);
  let reason = error instanceof Error ? error.message : String(error);

  if (system !== undefined) {
    reason = `${system.reason} (${system.code})`;
  }

  return pluginError(`cannot write to "${slashed(target, path.sep)}": ${reason}; ${ADVICE}.`, error);
}

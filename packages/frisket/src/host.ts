import fs from "node:fs";
import path from "node:path";

import type { Host } from "./core/engine.ts";
import { packageFolderOf, resolveImport } from "./postcss/resolve.ts";
import { fileOf, NODE_PATHS } from "./rebase.ts";

/* A file as the system resolves it, by the native resolver: on Windows the
   JavaScript one keeps an 8.3 short name or a `subst` drive as written. What
   is not there yet is kept as given after the nearest folder that is,
   resolved: kept whole, an output folder a build has yet to make was spelled
   otherwise than the stylesheets, as through a Windows 8.3 short name or a
   link, so the paths rewritten to reach their files from it came out as
   `../../..` back to the root and down again. A path the system cannot
   resolve otherwise is resolved as given, for the read or write that follows
   to report. */
export function realPathOf(file: string): string {
  try {
    return fs.realpathSync.native(file);
  } catch (error) {
    const parent = path.dirname(file);

    // A root that is not there, as a drive letter no disk holds, fails when the output is written.
    return (error as { code?: string }).code !== "ENOENT" || parent === file
      ? path.resolve(file)
      : path.join(realPathOf(parent), path.basename(file));
  }
}

/** How the command, `build()`, and the plugins read paths: as Node.js does, on the files on disk. */
export const NODE_HOST: Host = {
  paths: NODE_PATHS,
  realPath: realPathOf,
  fileOf,
  resolveImport,
  packageFolderOf,
  readFile: (file) => fs.readFileSync(file, "utf8"),
};

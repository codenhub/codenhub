import fs from "node:fs";
import path from "node:path";

import type { Host } from "./core/build.ts";
import { packageFolderOf, resolveImport } from "./postcss/resolve.ts";
import { fileOf, NODE_PATHS } from "./rebase.ts";

/** A file as the system resolves it, or resolved as given while nothing is there. */
export function realPathOf(file: string): string {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return path.resolve(file);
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

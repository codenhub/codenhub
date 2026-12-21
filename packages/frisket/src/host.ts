import fs from "node:fs";
import path from "node:path";

import type { Host } from "./core/engine.ts";
import { packageFolderOf, resolveImport } from "./postcss/resolve.ts";
import { fileOf, NODE_PATHS } from "./rebase.ts";

/* A file as the system resolves it, by the native resolver, since on Windows
   the JavaScript one keeps an 8.3 short name or a `subst` drive as written.
   A path that is not there yet is resolved from the nearest folder that is,
   and the names missing after it are kept as given. A path the system cannot
   resolve otherwise is resolved as given, for the read or write that follows
   to report.

   Why the nearest folder: a missing path kept whole spelled an output folder
   a build has yet to make otherwise than the stylesheets, as through an 8.3
   short name or a link, so the paths rewritten from it to their files went
   `../../..` back to the root and down again. */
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

/* `realPathOf` for the many files of one build. A file its folder lists by
   that name, and not as a link, is the folder's real path and the name, so
   each folder is resolved and listed once, rather than each file opened, which
   takes a tenth of a millisecond on Windows. Anything else, as a link, a name
   in another case or an 8.3 short name, or a file the listing does not hold,
   is resolved alone. A listing is kept for one build, since a folder changes. */
export function realPathsOf(): (file: string) => string {
  const folders = new Map<string, { readonly real: string; readonly names: ReadonlySet<string> } | undefined>();

  return (file) => {
    const resolved = path.resolve(file);
    const parent = path.dirname(resolved);

    if (!folders.has(parent)) {
      folders.set(parent, listingOf(parent));
    }

    const folder = folders.get(parent);
    const name = path.basename(resolved);

    return folder?.names.has(name) === true ? path.join(folder.real, name) : realPathOf(file);
  };
}

// A folder's real path and the names it lists that are not links, or nothing when it cannot be listed.
function listingOf(folder: string): { real: string; names: ReadonlySet<string> } | undefined {
  try {
    const entries = fs.readdirSync(folder, { withFileTypes: true });

    return {
      real: realPathOf(folder),
      names: new Set(entries.flatMap((entry) => (entry.isSymbolicLink() ? [] : [entry.name]))),
    };
  } catch {
    return undefined;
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

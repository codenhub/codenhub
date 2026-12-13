import fs from "node:fs";
import path from "node:path";

import { rebase as rebaseWith } from "./core/rebase.ts";
import type { Edits } from "./positions.ts";

/**
 * Returns `css`, read from the file `from`, as it reads from the file `to`:
 * each relative path an `@import`, a `url()`, or a `composes` names is rewritten to reach the
 * same file. A stylesheet written elsewhere than the one it trims keeps its
 * fonts, images, and imports.
 */
export function rebase(css: string, from: string, to: string, edits?: Edits): string {
  return rebaseWith(css, from, to, edits, path);
}

/* A replaced import that names a file, as the source of a plain stylesheet
   does, which a project imports by a path relative to the importer: the file,
   as the system resolves it, relative to the working directory, as the source
   reads it. */
export function fileOf(specifier: string): string | undefined {
  if (!/^\.{0,2}[\\/]/.test(specifier) && !path.isAbsolute(specifier) && !/\.css$/i.test(specifier)) {
    return undefined;
  }

  try {
    return fs.realpathSync.native(path.resolve(specifier));
  } catch {
    return undefined;
  }
}

import fs from "node:fs";
import path from "node:path";

import { IMPORTED_STYLESHEET } from "./core/files.ts";
import type { Paths } from "./core/paths.ts";
import { rebase as rebaseWith } from "./core/rebase.ts";
import type { Edits } from "./positions.ts";

/** `node:path`, and whether a file is on disk, as the command, `build()`, and the plugins read paths. */
export const NODE_PATHS: Paths = {
  sep: path.sep,
  resolve: path.resolve,
  relative: path.relative,
  dirname: path.dirname,
  basename: path.basename,
  isAbsolute: path.isAbsolute,
  isFile: (file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  },
};

/**
 * Returns `css`, read from the file `from`, as it reads from the file `to`:
 * each relative path an `@import`, a `url()`, or a `composes` names is rewritten to reach the
 * same file. A stylesheet written elsewhere than the one it trims keeps its
 * fonts, images, and imports; a package it imports stays as written, and its source map
 * comment goes. `reach` names the file an `@import` of a file reaches instead.
 */
export function rebase(
  css: string,
  from: string,
  to: string,
  edits?: Edits,
  reach?: (file: string) => string | undefined,
): string {
  return rebaseWith(css, from, to, edits, NODE_PATHS, reach);
}

/* A replaced import that names a file, as the source of a plain stylesheet,
   or one compiled from Sass, Less, or Stylus, does, which a project imports by
   a path relative to the importer: the file, as the system resolves it,
   relative to the working directory, as the source reads it. */
export function fileOf(specifier: string): string | undefined {
  if (!/^\.{0,2}[\\/]/.test(specifier) && !path.isAbsolute(specifier) && !IMPORTED_STYLESHEET.test(specifier)) {
    return undefined;
  }

  try {
    return fs.realpathSync.native(path.resolve(specifier));
  } catch {
    return undefined;
  }
}

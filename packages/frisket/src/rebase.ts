import fs from "node:fs";
import path from "node:path";

import type { Edits } from "./positions.ts";

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
/* An `@import` string, a `url()`, a CSS module's `composes: x from "…"`, or
   any other string, which is matched so a `url(` inside it, as in
   `content:"url(x)"`, is left alone. */
const REFERENCE = new RegExp(
  String.raw`(@import\s*)(${STRING})|url\(\s*(${STRING}|[^)'"\s]*)\s*\)|(\bcomposes\s*:[^;{}"']*?\bfrom\s*)(${STRING})|${STRING}`,
  "g",
);
// A scheme, as `data:` or `https:`, a path from the root, or a fragment, which mean the same from any folder.
const NOT_RELATIVE = /^(?:[a-z][\d+.a-z-]*:|[/\\#])/i;

/**
 * Returns `css`, read from the file `from`, as it reads from the file `to`:
 * each relative path an `@import`, a `url()`, or a `composes` names is rewritten to reach the
 * same file. A stylesheet written elsewhere than the one it trims keeps its
 * fonts, images, and imports.
 */
export function rebase(css: string, from: string, to: string, edits?: Edits): string {
  const move = (reference: string): string | undefined => {
    if (reference === "" || NOT_RELATIVE.test(reference)) {
      return undefined;
    }

    const relative = path.relative(path.dirname(to), path.resolve(path.dirname(from), reference));

    // Another drive, which no relative path reaches.
    if (path.isAbsolute(relative)) {
      return undefined;
    }

    const posix = relative.split(path.sep).join("/");

    return posix.startsWith(".") ? posix : `./${posix}`;
  };

  return css.replace(
    REFERENCE,
    (
      match,
      importAt: string,
      imported: string | undefined,
      url: string | undefined,
      composesAt: string,
      composed: string | undefined,
      offset: number,
    ) => {
      const rewrite = (text: string) => {
        edits?.replace(offset, match.length, text.length);

        return text;
      };

      if (imported !== undefined || composed !== undefined) {
        const moved = move(unquote(imported ?? composed!));

        return moved === undefined
          ? match
          : rewrite(`${imported === undefined ? composesAt : importAt}${quote(moved)}`);
      }
      if (url !== undefined) {
        const isQuoted = url.startsWith('"') || url.startsWith("'");
        const moved = move(isQuoted ? unquote(url) : url);

        if (moved === undefined) {
          return match;
        }

        return rewrite(`url(${isQuoted || /[\s"'()\\]/.test(moved) ? quote(moved) : moved})`);
      }

      return match;
    },
  );
}

function unquote(text: string): string {
  return text.slice(1, -1).replaceAll(/\\(.)/g, "$1");
}

function quote(text: string): string {
  return `"${text.replaceAll(/["\\]/g, String.raw`\$&`)}"`;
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

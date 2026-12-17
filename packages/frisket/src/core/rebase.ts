import type { Edits } from "../positions.ts";
import type { Paths } from "./paths.ts";

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
/* An `@import` string, a `url()`, a CSS module's `composes: x from "…"`, a
   source map comment, or any other string, which is matched so a `url(`
   inside it, as in `content:"url(x)"`, is left alone. A `composes` is read
   up to the next one, so many without a `;` are each read once. */
const REFERENCE = new RegExp(
  String.raw`(@import\s*)(${STRING})|url\(\s*(?!\s)(${STRING}|[^)'"\s]*)\s*\)|(\bcomposes\s*:(?:(?!\bcomposes\s*:)[^;{}"'])*?\bfrom\s*)(${STRING})|(\/\*[#@]\s*sourceMappingURL=[^*]*\*\/)|${STRING}`,
  "g",
);
// A scheme, as `data:` or `https:`, a path from the root, or a fragment, which mean the same from any folder.
const NOT_RELATIVE = /^(?:[a-z][\d+.a-z-]*:|[/\\#])/i;
const DOTTED = /^\.{1,2}[/\\]/;

/**
 * Returns `css`, read from the file `from`, as it reads from the file `to`:
 * each relative path an `@import`, a `url()`, or a `composes` names is rewritten to reach the
 * same file. A stylesheet written elsewhere than the one it trims keeps its
 * fonts, images, and imports; a package it imports stays as written, and its source map comment
 * goes, since the map no longer matches. `paths` reads the paths, as `node:path` or `posix`.
 * `reach` names the file an `@import` of a file reaches instead, as another stylesheet's trimmed copy.
 */
export function rebase(
  css: string,
  from: string,
  to: string,
  edits: Edits | undefined,
  paths: Paths,
  reach?: (file: string) => string | undefined,
): string {
  const move = (reference: string, isImport: boolean): string | undefined => {
    if (reference === "" || NOT_RELATIVE.test(reference)) {
      return undefined;
    }

    // A query or fragment, as `?v=1` or `#icon`, is no part of the path, and stays as written.
    const suffix = /[?#][\s\S]*$/.exec(reference)?.[0] ?? "";
    const file = paths.resolve(paths.dirname(from), reference.slice(0, reference.length - suffix.length));
    const relative = paths.relative(paths.dirname(to), (isImport ? reach?.(file) : undefined) ?? file);

    // Another drive, which no relative path reaches.
    if (paths.isAbsolute(relative)) {
      return undefined;
    }

    const posix = relative.split(paths.sep).join("/");

    return `${posix.startsWith(".") ? posix : `./${posix}`}${suffix}`;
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
      annotation: string | undefined,
      offset: number,
    ) => {
      const rewrite = (text: string) => {
        edits?.replace(offset, match.length, text.length);

        return text;
      };

      // The map describes the file as written, which the copy no longer is, and sits beside that file.
      if (annotation !== undefined) {
        return rewrite("");
      }

      if (imported !== undefined || composed !== undefined) {
        const specifier = unquote(imported ?? composed!);

        if (isPackage(specifier, from, paths)) {
          return match;
        }

        const moved = move(specifier, imported !== undefined);

        return moved === undefined
          ? match
          : rewrite(`${imported === undefined ? composesAt : importAt}${quote(moved)}`);
      }
      if (url !== undefined) {
        const isQuoted = url.startsWith('"') || url.startsWith("'");
        const reference = isQuoted ? unquote(url) : url;

        // Workaround for codenhub/codenhub#1053: the example below names no quoted specifier, which `hub check` reads as an import.
        // An `@import` by `url()` names a package as its quoted form does, as for a path into `bootstrap`.
        const isImport = /@import\s*$/.test(css.slice(Math.max(0, offset - 16), offset));

        if (isImport && isPackage(reference, from, paths)) {
          return match;
        }

        const moved = move(reference, isImport);

        if (moved === undefined) {
          return match;
        }

        return rewrite(urlOf(moved, isQuoted));
      }

      return match;
    },
  );
}

/**
 * Returns `css` with each relative path a `url()` names, outside an `@import`, replaced by what
 * `move` returns for it, the path without its query or fragment, which stay as written. A path
 * `move` returns nothing for stays.
 */
export function moveUrls(css: string, move: (path: string) => string | undefined): string {
  return css.replace(
    REFERENCE,
    (
      match,
      _importAt: string,
      _imported: string | undefined,
      url: string | undefined,
      _composesAt: string,
      _composed: string | undefined,
      _annotation: string | undefined,
      offset: number,
    ) => {
      if (url === undefined || /@import\s*$/.test(css.slice(Math.max(0, offset - 16), offset))) {
        return match;
      }

      const isQuoted = url.startsWith('"') || url.startsWith("'");
      const reference = isQuoted ? unquote(url) : url;

      if (reference === "" || NOT_RELATIVE.test(reference)) {
        return match;
      }

      const suffix = /[?#][\s\S]*$/.exec(reference)?.[0] ?? "";
      const moved = move(reference.slice(0, reference.length - suffix.length));

      return moved === undefined ? match : urlOf(`${moved}${suffix}`, isQuoted);
    },
  );
}

/* An import not written `./` or `../`, as `tailwindcss` or `bootstrap/dist/css/bootstrap-grid.css`,
   names a package when no file beside the stylesheet has its name, or that name with `.css` added, as Vite and `postcss-import`
   resolve it, and reads the same from any folder. Where the build cannot look, one whose last
   segment has no extension names a package. */
function isPackage(specifier: string, from: string, paths: Paths): boolean {
  if (specifier === "" || DOTTED.test(specifier) || NOT_RELATIVE.test(specifier)) {
    return false;
  }

  const path = specifier.replace(/[?#][\s\S]*$/, "");

  if (paths.isFile === undefined) {
    return !/\.[^/\\]+$/.test(path);
  }

  const beside = paths.resolve(paths.dirname(from), path);

  // As Vite and `postcss-import` add `.css` to an import without an extension.
  return !paths.isFile(beside) && !(!/\.[^/\\]+$/.test(path) && paths.isFile(`${beside}.css`));
}

function urlOf(reference: string, isQuoted: boolean): string {
  return `url(${isQuoted || /[\s"'()\\]/.test(reference) ? quote(reference) : reference})`;
}

function unquote(text: string): string {
  return text.slice(1, -1).replaceAll(/\\(.)/g, "$1");
}

function quote(text: string): string {
  return `"${text.replaceAll(/["\\]/g, String.raw`\$&`)}"`;
}

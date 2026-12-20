import { headOf, isBlock, type Node, piecesAfter } from "../syntax/index.ts";
import type { Paths } from "./paths.ts";

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`;
// What a `url()` holds: a string, or a path written bare.
const URL_PATH = String.raw`${STRING}|[^)'"\s]*`;
// A comment, closed or left open to the end, as CSS reads one.
const COMMENT = String.raw`\/\*[^*]*(?:\*+[^*/][^*]*)*(?:\*+\/|\**$)`;
const IMAGE_SET = String.raw`(?<![\w-])(?:-webkit-)?image-set\(`;
/* An `@import` string, a `url()`, a CSS module's `composes: x from "…"`, a
   source map comment, any other comment, the start of an `image-set()`, or
   any other string. A string or a comment is matched so a `url(` inside it,
   as in `content:"url(x)"`, is left alone. A `composes` is read up to the
   next one, so many without a `;` are each read once. */
const REFERENCE = new RegExp(
  String.raw`(@import\s*)(${STRING})|url\(\s*(?!\s)(${URL_PATH})\s*\)|(\bcomposes\s*:(?:(?!\bcomposes\s*:)[^;{}"'])*?\bfrom\s*)(${STRING})|(\/\*[#@]\s*sourceMappingURL=[^*]*\*\/)|${COMMENT}|(${IMAGE_SET})|${STRING}`,
  "g",
);
/* Inside an `image-set()`: a string, a `url()`, a comment, another
   `image-set()`, a parenthesis, or a `;`, `{`, or `}`, which ends a
   declaration that leaves the `image-set()` open. */
const IN_IMAGE_SET = new RegExp(
  String.raw`(${STRING})|url\(\s*(?!\s)(?:${URL_PATH})\s*\)|${COMMENT}|(${IMAGE_SET})|([()])|([;{}])`,
  "g",
);
// A scheme, as `data:` or `https:`, a path from the root, or a fragment, which mean the same from any folder.
const NOT_RELATIVE = /^(?:[a-z][\d+.a-z-]*:|[/\\#])/i;
const DOTTED = /^\.{1,2}[/\\]/;

/**
 * Returns `css`, read from the file `from`, as it reads from the file `to`:
 * each relative path an `@import`, a `url()`, a string an `image-set()` lists, or a `composes`
 * names is rewritten to reach the same file. A stylesheet written elsewhere than the one it trims keeps its
 * fonts, images, and imports; a package it imports stays as written, a comment stays as written, and its
 * source map comment goes, since the map no longer matches. `paths` reads the paths, as `node:path` or `posix`.
 * `reach` names the file an `@import` of a file reaches instead, as another stylesheet's trimmed copy.
 */
export function rebase(
  css: string,
  from: string,
  to: string,
  paths: Paths,
  reach?: (file: string) => string | undefined,
  onReplace?: (offset: number, length: number, written: number) => void,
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

  return replaceReferences(
    css,
    ({ match, offset, importAt, imported, url, composesAt, composed, annotation, image }) => {
      const rewrite = (text: string) => {
        onReplace?.(offset, match.length, text.length);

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
      if (image !== undefined) {
        const moved = move(unquote(image), false);

        return moved === undefined ? match : rewrite(quote(moved));
      }

      return match;
    },
  );
}

/**
 * {@link rebase} of each node's own text, its prelude or its text, so each keeps where it comes
 * from: a path rewritten comes from where the path written stood.
 */
export function rebaseTree(
  nodes: readonly Node[],
  from: string,
  to: string,
  paths: Paths,
  reach?: (file: string) => string | undefined,
): readonly Node[] {
  let rebased: Node[] | undefined;

  for (const [index, node] of nodes.entries()) {
    const next = rebaseNode(node, from, to, paths, reach);

    if (next !== node) {
      rebased ??= nodes.slice();
      rebased[index] = next;
    }
  }

  return rebased ?? nodes;
}

function rebaseNode(
  node: Node,
  from: string,
  to: string,
  paths: Paths,
  reach: ((file: string) => string | undefined) | undefined,
): Node {
  const head = headOf(node);
  const replaced: [number, number, number][] = [];
  const text = rebase(head, from, to, paths, reach, (offset, length, written) =>
    replaced.push([offset, length, written]),
  );
  let next = node;

  if (text !== head) {
    let shift = 0;
    let written = head;

    // Each replacement in turn, at where the ones before it moved it to.
    for (const [offset, length, size] of replaced) {
      const at = offset + shift;

      written = written.slice(0, at) + text.slice(at, at + size) + written.slice(at + length);
      next = withHead(next, written, piecesAfter(next, at, at + length, size));
      shift += size - length;
    }
  }
  if (isBlock(next)) {
    const children = rebaseTree(next.children, from, to, paths, reach);

    if (children !== next.children) {
      next = { ...next, children };
    }
  }

  return next;
}

function withHead(node: Node, head: string, pieces: Node["pieces"]): Node {
  const written = isBlock(node) ? { ...node, prelude: head } : { ...node, text: head };

  return pieces === undefined ? written : { ...written, pieces };
}

/**
 * Returns `css` with each relative path a `url()` names, outside an `@import`, or a string an
 * `image-set()` lists, replaced by what `move` returns for it, the path without its query or
 * fragment, which stay as written. `move` is also told the `url()` or the string as written. A path
 * `move` returns nothing for stays, and so does a path a comment names.
 */
export function moveUrls(css: string, move: (path: string, written: string) => string | undefined): string {
  return replaceReferences(css, ({ match, offset, url, image }) => {
    const named = url ?? image;

    if (named === undefined || (url !== undefined && /@import\s*$/.test(css.slice(Math.max(0, offset - 16), offset)))) {
      return match;
    }

    const isQuoted = named.startsWith('"') || named.startsWith("'");
    const reference = isQuoted ? unquote(named) : named;

    if (reference === "" || NOT_RELATIVE.test(reference)) {
      return match;
    }

    const suffix = /[?#][\s\S]*$/.exec(reference)?.[0] ?? "";
    const moved = move(reference.slice(0, reference.length - suffix.length), match);

    if (moved === undefined) {
      return match;
    }

    return image === undefined ? urlOf(`${moved}${suffix}`, isQuoted) : quote(`${moved}${suffix}`);
  });
}

/** A match of `REFERENCE`, by its parts, a string an `image-set()` lists as an image as `image`. */
interface Reference {
  readonly match: string;
  readonly offset: number;
  readonly importAt: string;
  readonly imported: string | undefined;
  readonly url: string | undefined;
  readonly composesAt: string;
  readonly composed: string | undefined;
  readonly annotation: string | undefined;
  readonly image: string | undefined;
}

/* Returns `css` with each match of `REFERENCE` replaced by what `replace`
   returns for it. An `image-set()` is read to its end when the scan reaches
   it, so each string it lists is known as an image when the scan reaches that. */
function replaceReferences(css: string, replace: (reference: Reference) => string): string {
  const images = new Set<number>();
  // Where the last `image-set()` read ends; one inside it was read with it.
  let read = 0;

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
      imageSet: string | undefined,
      offset: number,
    ) => {
      if (imageSet !== undefined) {
        if (offset >= read) {
          read = readImageSet(css, offset + match.length, images);
        }

        return match;
      }

      return replace({
        match,
        offset,
        importAt,
        imported,
        url,
        composesAt,
        composed,
        annotation,
        image: images.has(offset) ? match : undefined,
      });
    },
  );
}

/* Adds to `images` the offset of each string the `image-set()` whose
   arguments start at `start` lists as an image, as in `image-set("a.png" 1x)`,
   and of each one an `image-set()` inside it lists, and returns where it ends:
   past its `)`, or at the `;`, `{`, or `}` that ends a declaration leaving it
   open. A string inside another function, as `type("image/avif")`, is no image. */
function readImageSet(css: string, start: number, images: Set<number>): number {
  // For each function open at this point, the innermost last, whether it is an `image-set()`.
  const isImageSet = [true];

  IN_IMAGE_SET.lastIndex = start;
  for (let token = IN_IMAGE_SET.exec(css); token !== null; token = IN_IMAGE_SET.exec(css)) {
    const [, string, imageSet, parenthesis, end] = token;

    if (end !== undefined) {
      return token.index;
    }
    if (string !== undefined && isImageSet.at(-1) === true) {
      images.add(token.index);
    } else if (imageSet !== undefined || parenthesis === "(") {
      isImageSet.push(imageSet !== undefined);
    } else if (parenthesis === ")") {
      isImageSet.pop();

      if (isImageSet.length === 0) {
        return IN_IMAGE_SET.lastIndex;
      }
    }
  }

  return css.length;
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

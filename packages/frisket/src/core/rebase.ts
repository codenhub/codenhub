import { headOf, isBlock, type Node, piecesAfter } from "../syntax/index.ts";
import { readUrl, stringValue, Token, Tokenizer, unescapeIdent } from "../syntax/tokens.ts";
import type { Paths } from "./paths.ts";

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

  return replaceReferences(css, ({ match, offset, path, kind, quoted }) => {
    if ((kind === "import" || kind === "composes") && isPackage(path, from, paths)) {
      return match;
    }

    const moved = kind === "map" ? "" : move(path, kind === "import");

    if (moved === undefined) {
      return match;
    }
    const written = kind === "map" ? "" : quoted === undefined ? quote(moved) : urlOf(moved, quoted);

    onReplace?.(offset, match.length, written.length);

    return written;
  });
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
  return replaceReferences(css, ({ match, kind, path, quoted }) => {
    if (kind !== "asset" || path === "" || NOT_RELATIVE.test(path)) {
      return match;
    }

    const suffix = /[?#][\s\S]*$/.exec(path)?.[0] ?? "";
    const moved = move(path.slice(0, path.length - suffix.length), match);

    if (moved === undefined) {
      return match;
    }

    return quoted === undefined ? quote(moved + suffix) : urlOf(moved + suffix, quoted);
  });
}

interface Reference {
  readonly match: string;
  readonly offset: number;
  readonly kind: "import" | "asset" | "composes" | "map";
  readonly path: string;
  // Only url() needs to remember whether the path was quoted.
  readonly quoted?: boolean;
}

function replaceReferences(css: string, replace: (reference: Reference) => string): string {
  if (!/[("']|\/\*[#@]/.test(css)) {
    return css;
  }
  const tokens = new Tokenizer(css);
  const images: boolean[] = [];
  let importing = false;
  let composition: "property" | "names" | "from" | undefined;
  let result = "";
  let from = 0;

  while (tokens.next() !== Token.eof) {
    const { type, start, end } = tokens;
    const text = css.slice(start, end);
    const rewrite = (kind: Reference["kind"], path: string, quoted?: boolean) => {
      const match = css.slice(start, tokens.end);

      result += css.slice(from, start) + replace({ match, offset: start, kind, path, quoted });
      from = tokens.end;
    };

    if (type === Token.whitespace) {
      continue;
    }
    if (type === Token.comment) {
      if (/^\/\*[#@]\s*sourceMappingURL=/.test(text)) {
        rewrite("map", "");
      }
      continue;
    }

    if (type === Token.url || type === Token.function) {
      const url = readUrl(tokens);

      if (url !== undefined) {
        rewrite(importing ? "import" : "asset", url.path, url.quoted);
      } else if (type === Token.function) {
        images.push(/^(?:-webkit-)?image-set\($/i.test(unescapeIdent(text)));
      }
    } else if (type === Token.openParen) {
      images.push(false);
    } else if (type === Token.closeParen) {
      images.pop();
    } else if (type === Token.string && text.length > 1 && text.at(-1) === text[0]) {
      if (importing || composition === "from" || images.at(-1)) {
        rewrite(importing ? "import" : composition === "from" ? "composes" : "asset", stringValue(text));
      }
    } else if (type === Token.semicolon || type === Token.openCurly || type === Token.closeCurly) {
      images.length = 0;
    }

    importing = type === Token.atKeyword && text.toLowerCase() === "@import";
    if (type === Token.ident && text === "composes") {
      composition = "property";
    } else if (type === Token.colon && composition === "property") {
      composition = "names";
    } else if (type === Token.ident && composition === "names") {
      if (text === "from") {
        composition = "from";
      }
    } else {
      composition = undefined;
    }
  }

  return result + css.slice(from);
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

function quote(text: string): string {
  const escaped = text.replaceAll(/["\\\n\r\f]/g, (char) =>
    char === '"' || char === "\\" ? `\\${char}` : `\\${char.charCodeAt(0).toString(16)} `,
  );

  return `"${escaped}"`;
}

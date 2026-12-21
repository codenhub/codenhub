import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { realPathOf } from "../host.ts";
import { hasSassBeside, resolveImport } from "../postcss/resolve.ts";
import type { Source } from "../source.ts";
import type { ReplacedImport } from "./builder.ts";

/** Resolves `specifier` from the importer as Vite does, to the file it reaches, or to nothing. */
export type Resolve = (specifier: string) => Promise<string | undefined>;

// A scheme, as `https:` or `data:`, or a path from the root of a URL, `//`: never a file of the project.
const NOT_A_FILE = /^(?:[a-z][a-z\d+.-]*:(?![\\/])|\/\/)/i;
const RELATIVE = /^\.{1,2}[\\/]/;
// A package's own name, `bootstrap` or `@scope/name`, with no path below it.
const PACKAGE_NAME = /^(?:@[^/\\]+\/)?[^/\\.@][^/\\]*$/;
// The statements of a stylesheet that import another: CSS's, and Sass's own.
const IMPORT_STATEMENT = /@(import|use|forward)\s+(?:url\(\s*)?(["']?)([^"'()\s;,]+)\2/g;
const COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g;
/* A comment, a string, or a plain CSS `@import` and what it names, read from the start, so an
   import written inside one of the first two is passed over. A comment between `@import` and what it
   names counts as a space, as PostCSS, which inlines the import, reads it. */
const IMPORT_REQUEST =
  /\/\*[\s\S]*?(?:\*\/|$)|(["'])(?:\\[\s\S]|(?!\1)[^\\\n])*\1?|@import(?:\s|\/\*[\s\S]*?\*\/)+(?:url\(\s*)?(["']?)([^"'()\s;,]+)\2/g;
// A Sass file, or a component's Sass style block, as `App.vue?vue&type=style&index=0&lang.scss`.
const SASS_FILE = /\.s[ac]ss$|[?&]lang\.s[ac]ss(?:&|$)/i;

/**
 * Which import reaches a stylesheet a source replaces, however the import names it: relative, from
 * the root, through `node_modules` by its package's path or, from a stylesheet, its name alone,
 * through the project's own aliases, or by a Sass `pkg:` URL. A file is matched as the system
 * resolves it, so a link into a pnpm store reaches it too. Imports of a package's name, as
 * `@codenhub/styles`, are aliases instead.
 */
export class Imports {
  // Each replaced file's import, by the file as the system resolves it.
  readonly #byFile = new Map<string, ReplacedImport>();
  // The names of the replaced files, so most imports are passed by without resolving them.
  readonly #names = new Set<string>();
  // The folder of each package a replaced file is in, by the package's name.
  readonly #packages = new Map<string, string>();
  // Each written file, as Vite names it once an alias has led to it.
  readonly #written = new Map<string, ReplacedImport>();
  // Each import of a package's name an alias replaces, by the name.
  readonly #aliased = new Map<string, ReplacedImport>();
  readonly #delivered = new Set<Source>();

  constructor(imports: readonly ReplacedImport[]) {
    for (const replaced of imports) {
      this.#written.set(path.resolve(replaced.file), replaced);
      if (replaced.from === undefined) {
        this.#aliased.set(replaced.specifier, replaced);
        continue;
      }

      const real = realPathOf(replaced.from);

      if (!this.#byFile.has(real)) {
        this.#byFile.set(real, replaced);
      }
      this.#names.add(path.basename(replaced.from));

      // The last `node_modules`, as pnpm's store holds the package under `.pnpm/<name>@<version>/node_modules/`.
      const inPackage = /.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(replaced.from);

      if (inPackage !== null) {
        const name = inPackage[1]!.replaceAll("\\", "/");

        this.#packages.set(name, replaced.from.slice(0, inPackage.index + inPackage[0].length - 1));
      }
    }
  }

  /** Whether `id`, without its query, is a file a stylesheet is written to; it is recorded as delivered. */
  isWritten(id: string): boolean {
    const replaced = NOT_A_FILE.test(id) ? undefined : this.#written.get(path.resolve(id.split("?")[0]!));

    if (replaced !== undefined) {
      this.#delivered.add(replaced.source);
    }

    return replaced !== undefined;
  }

  /**
   * The replaced import `request` reaches, or none, and records it as delivered. A stylesheet's
   * import is resolved as Vite's CSS does: a bare name as a file beside the importer first, a
   * leading `~` as `node_modules`, a package's own name through its `style` entry, and, in Sass, a
   * name without `.css`.
   */
  async find(
    request: string,
    resolve: Resolve,
    from: "script" | "stylesheet" | "sass",
  ): Promise<ReplacedImport | undefined> {
    if (request === "" || NOT_A_FILE.test(request)) {
      return undefined;
    }

    const specifier = from === "script" ? request : request.replace(/^~/, "");
    // Vite's own resolver takes a stylesheet's import of it through the alias, which no plugin sees; it is left as written.
    const aliased = from === "script" ? undefined : this.#aliased.get(specifier);

    if (aliased !== undefined) {
      this.#delivered.add(aliased.source);

      return undefined;
    }

    const candidates: string[] = [];
    const withCss = new Set<string>();
    const add = (candidate: string) => {
      const name = path.posix.basename(candidate.replaceAll("\\", "/"));

      if (this.#names.has(name)) {
        candidates.push(candidate);
      }
      if (from === "sass" && !name.includes(".") && this.#names.has(`${name}.css`)) {
        candidates.push(`${candidate}.css`);
        withCss.add(`${candidate}.css`);
      }
    };

    if (from !== "script" && !RELATIVE.test(specifier) && !specifier.startsWith("/") && !path.isAbsolute(specifier)) {
      add(`./${specifier}`);
    }
    add(specifier);

    for (const candidate of candidates) {
      // oxlint-disable-next-line no-await-in-loop -- in order, so the first candidate that resolves to a listed file wins
      const resolved = await resolve(candidate);
      const file = resolved?.split("?")[0];
      const replaced =
        file === undefined || (withCss.has(candidate) && hasSassBeside(file))
          ? undefined
          : this.#byFile.get(realPathOf(file));

      if (replaced !== undefined) {
        this.#delivered.add(replaced.source);

        return replaced;
      }
    }

    return from === "script" ? undefined : this.#byStyle(specifier, from === "sass");
  }

  /**
   * The replaced import a Sass `pkg:` URL reaches from the folder `dir`, or none, and records it as
   * delivered. Sass's own package importer loads the URL without asking Vite, so the URL is resolved
   * as that importer resolves it, and a package's name the source replaces is its alias's file.
   */
  findSassPackage(url: string, dir: string): ReplacedImport | undefined {
    const file = resolveImport(url, dir);
    const replaced = this.#aliased.get(url.slice(4)) ?? (file === undefined ? undefined : this.#byFile.get(file));

    if (replaced !== undefined) {
      this.#delivered.add(replaced.source);
    }

    return replaced;
  }

  /** The sources an import has reached since the plugin started, through `find` or an alias. */
  delivered(): ReadonlySet<Source> {
    return this.#delivered;
  }

  // Workaround for codenhub/codenhub#1053: the example below names no quoted specifier, which `hub check` reads as an import.
  /* A stylesheet's import of a package by its name alone, as an `@import` of `bootstrap`, which Vite
     resolves through the package's `style` entry, or, from Sass, through its `sass` entry first. */
  #byStyle(specifier: string, isSass: boolean): ReplacedImport | undefined {
    const folder = PACKAGE_NAME.test(specifier) ? this.#packages.get(specifier) : undefined;

    if (folder === undefined) {
      return undefined;
    }

    let manifest: { style?: unknown; sass?: unknown; exports?: unknown };

    try {
      manifest = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as typeof manifest;
    } catch {
      return undefined;
    }

    const root = (manifest.exports as Record<string, unknown> | undefined)?.["."] ?? manifest.exports;
    const conditions =
      typeof root === "object" && root !== null ? (root as { style?: unknown; sass?: unknown }) : undefined;

    if (isSass && (conditions === undefined ? manifest.sass !== undefined : conditions.sass !== undefined)) {
      return undefined;
    }

    const fromExports = conditions?.style;
    const entry = typeof fromExports === "string" ? fromExports : manifest.style;
    const replaced = typeof entry === "string" ? this.#byFile.get(realPathOf(path.join(folder, entry))) : undefined;

    if (replaced !== undefined) {
      this.#delivered.add(replaced.source);
    }

    return replaced;
  }
}

/** What each plain CSS `@import` in `code` names, as written, without its query, those inside comments and strings left out. */
export function importRequestsIn(code: string): string[] {
  return [...code.matchAll(IMPORT_REQUEST)]
    .filter((match) => match[3] !== undefined)
    .map((match) => match[3]!.replace(/[?#][^]*$/, ""));
}

/**
 * `code`, a stylesheet's, with each import of a replaced stylesheet naming the file it is written
 * to instead, or `undefined` when it imports none. Vite resolves a stylesheet's imports with its
 * own resolver, which reads `resolve.alias` and no plugin, so they are rewritten before it does.
 * `id` is the stylesheet's module ID, its query kept, which tells a component's Sass block from CSS.
 */
export async function rewriteImports(
  code: string,
  id: string,
  imports: Imports,
  resolve: Resolve,
): Promise<string | undefined> {
  if (!code.includes("@")) {
    return undefined;
  }

  const file = id.split("?")[0]!;
  const isSass = SASS_FILE.test(file) || SASS_FILE.test(id);
  // Comments blanked out, so an import written in one is left alone and every offset still holds.
  const scanned = code.replaceAll(COMMENT, (comment) => comment.replaceAll(/[^\n]/g, " "));
  const replacements: { start: number; end: number; text: string }[] = [];

  for (const match of scanned.matchAll(IMPORT_STATEMENT)) {
    const [whole, keyword, , specifier] = match as unknown as [string, string, string, string];

    if (keyword !== "import" && !isSass) {
      continue;
    }

    const at = specifier.search(/[?#]/);
    const [request, query] = at === -1 ? [specifier, ""] : [specifier.slice(0, at), specifier.slice(at)];
    const replaced =
      isSass && request.startsWith("pkg:")
        ? imports.findSassPackage(request, path.dirname(file))
        : // oxlint-disable-next-line no-await-in-loop -- one import at a time, as each records the sources it delivers
          await imports.find(request, resolve, isSass ? "sass" : "stylesheet");

    if (replaced === undefined) {
      continue;
    }

    // Sass loads a stylesheet as one of its own by `@use`, `@forward`, or an `@import` without `.css`, which is plain CSS's.
    const isSassModule = isSass && (keyword !== "import" || !/\.css$/i.test(request));
    let text = isSassModule
      ? JSON.stringify(sassUrl(file, replaced.file.replace(/\.css$/i, "")))
      : `${replaced.file.split(path.sep).join("/")}${query}`;

    // Sass names a module after its file, so the copy's keeps the name the stylesheet uses, unless it gives one.
    if (keyword === "use" && isSassModule && !/^\s*as\b/.test(scanned.slice(match.index + whole.length))) {
      text += ` as ${path.posix
        .basename(request.replace(/^pkg:/, ""))
        .replace(/^_/, "")
        .replace(/\.css$/i, "")}`;
    }

    const quote = match[2]!;
    const from = match.index + whole.lastIndexOf(specifier) - quote.length;

    replacements.push({
      start: from,
      end: from + quote.length + specifier.length + quote.length,
      text: isSassModule ? text : `${quote}${text}${quote}`,
    });
  }
  if (replacements.length === 0) {
    return undefined;
  }

  let rewritten = "";
  let at = 0;

  for (const { start, end, text } of replacements) {
    rewritten += code.slice(at, start) + text;
    at = end;
  }

  return rewritten + code.slice(at);
}

/**
 * The URL a Sass `@use` in `importer` names `file` by: relative to the importer, which every Sass
 * API and every Vite since 5.0.0 loads, or a `file:` URL when no relative path reaches it, as on
 * another Windows drive. Vite 5.0.0's legacy Sass API cannot load a `file:` URL.
 */
function sassUrl(importer: string, file: string): string {
  const relative = path.relative(path.dirname(importer), file);

  if (path.isAbsolute(relative)) {
    return pathToFileURL(file).href;
  }

  const url = relative.split(path.sep).join("/");

  return url.startsWith(".") ? url : `./${url}`;
}

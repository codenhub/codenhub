/* What the stylesheets of the packages a project loads read, for
   `dropUnreferenced`: `import "swiper/css"` beside a stylesheet's
   `:root{--swiper-theme-color:purple}` sets a property only the package
   reads. No scan reads `node_modules`, so each project file's imports are
   resolved as a build resolves them, and the stylesheets they reach are read,
   with those they import in turn. */
import { MentionIndex, Mentions } from "../unreferenced.ts";
import type { Host } from "./engine.ts";
import { STYLESHEET } from "./files.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";

/** How a package's stylesheet a file imports is marked among its names, as `@/app/node_modules/swiper/swiper.css`. */
const PACKAGED = "@";

// A preset's import has no file to read. PostCSS needs its generated CSS before
// a later inliner brings the import into the stylesheet it is trimming.
export function presetImport(specifier: string): string {
  return `!import:${specifier}`;
}

/* What may stand between an import's words: spaces and up to three comments, as webpack's
   `import(/* webpackChunkName: "a" *\/ "swiper/css")`. Their number and length are bounded, so a
   file of comments never closed is still read in linear time. */
const GAP = String.raw`\s*(?:(?:/\*(?:(?!\*/)[^]){0,500}\*/|//[^\n]{0,500}\n)\s*){0,3}`;
// What an import, a `require`, or a stylesheet's `@import`, `@use`, or `@forward` names.
const IMPORT = new RegExp(
  String.raw`(?:\bimport${GAP}(?:(?:url)?\(${GAP})?|\brequire(?:\.resolve)?\(${GAP}|@(?:use|forward)${GAP})(["'])([^"'\n]+)\1` +
    String.raw`|@import${GAP}url\(\s*([^"'\s)]+)`,
  "gi",
);
// A quoted path to a stylesheet, as a `<link>`, a configuration, or an import with a binding names one.
const QUOTED_CSS = /(["'`])([^"'`\s]+\.css)(?=\1|[?#])/gi;

const isPath = (request: string) => /^\.{0,2}[\\/]/.test(request);
const isInPackage = (file: string) => /[\\/]node_modules[\\/]/.test(file);

// The stylesheets `text` names, as a build resolves each, without its query.
function requestsIn(text: string): Set<string> {
  const requests = new Set<string>();

  for (const [, , quoted, bare] of text.matchAll(IMPORT)) {
    requests.add((quoted ?? bare)!.replace(/[?#].*$/s, ""));
  }
  for (const [, , file] of text.matchAll(QUOTED_CSS)) {
    requests.add(file!);
  }

  return requests;
}

interface Read {
  readonly text: string;
  readonly mentions: Mentions;
  readonly imports: readonly string[];
}

/** The stylesheets of packages a project's files import, and what they mention. */
export class PackagedStyles {
  readonly #sources: readonly Source[];
  readonly #host: Host;
  // The imports the sources replace, whose own files no page loads.
  readonly #replaced: ReadonlySet<string>;
  // Each stylesheet read, by its file, kept while its text is the same.
  readonly #reads = new Map<string, Read>();
  #version = 0;

  constructor(sources: readonly Source[], host: Host) {
    this.#sources = sources;
    this.#host = host;
    this.#replaced = new Set(
      sources.flatMap(({ delivery }) => ("replaces" in delivery ? delivery.replaces : [delivery.module])),
    );
  }

  /** A number that grows each time a stylesheet is read with another text than before. */
  get version(): number {
    return this.#version;
  }

  /** The names `file`'s `text` shows for the packages' stylesheets it imports, for {@link mentioned}. */
  namesIn(file: string, text: string): Set<string> {
    const names = new Set<string>();
    const imported = this.#importsOf(this.#host.paths.resolve(file), text, false, names);

    for (const each of imported) {
      names.add(`${PACKAGED}${each}`);
    }
    return names;
  }

  /**
   * What the stylesheets `names` marks mention, and those the listed stylesheets import, with every
   * one they import in turn, but for each that `isOwnFile` says a source reads.
   */
  mentioned(names: Iterable<string>, isOwnFile: (file: string) => boolean): MentionIndex {
    const pending = [...names].flatMap((name) => (name.startsWith(PACKAGED) ? [name.slice(PACKAGED.length)] : []));
    const seen = new Set<string>();
    const mentions: [file: string, mentions: Mentions][] = [];

    for (const source of this.#sources) {
      const sheet = stylesheetOf(source);

      if (sheet !== undefined) {
        pending.push(...this.#read(sheet.file, () => sheet.text(), isInPackage(sheet.file))!.imports);
      }
    }
    for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
      if (seen.has(file) || isOwnFile(file)) {
        continue;
      }
      seen.add(file);

      const read = this.#read(file, this.#host.readFile, true);

      if (read !== undefined) {
        mentions.push([file, read.mentions]);
        pending.push(...read.imports);
      }
    }

    return new MentionIndex(mentions);
  }

  // A stylesheet's mentions and imports, or nothing when it cannot be read, as one deleted since.
  #read(file: string, readText: ((file: string) => string) | undefined, isPackaged: boolean): Read | undefined {
    let text: string | undefined;

    try {
      text = readText?.(file);
    } catch {
      this.#reads.delete(file);

      return undefined;
    }

    let read = this.#reads.get(file);

    if (text !== undefined && read?.text !== text) {
      read = {
        text,
        mentions: new Mentions(text, { isStylesheet: true }),
        imports: this.#importsOf(file, text, isPackaged),
      };
      this.#reads.set(file, read);
      this.#version++;
    }

    return read;
  }

  /* The packages' stylesheets `text` imports. A project's file names one by
     its package or by a path through `node_modules`; its other paths name
     files of the project, which the scan reads. A package's own stylesheet
     names its neighbors by a path too, with no `./` before some. */
  #importsOf(file: string, text: string, isPackaged: boolean, names?: Set<string>): string[] {
    const { resolveImport, paths, realPath } = this.#host;

    if (resolveImport === undefined) {
      return [];
    }

    const dir = paths.dirname(file);
    const found = new Set<string>();

    for (const request of requestsIn(text)) {
      const inPackage = request.replace(/^.*node_modules\//s, "").replace(/^(?:~(?=[^/\\])|npm:|pkg:)/, "");
      if (this.#replaced.has(inPackage)) {
        if (names !== undefined && STYLESHEET.test(file)) {
          names.add(presetImport(inPackage));
        }
        continue;
      }
      const resolved =
        isPackaged && isPath(inPackage)
          ? resolveImport(inPackage, dir)
          : isPath(inPackage)
            ? undefined
            : ((isPackaged ? resolveImport(`./${inPackage}`, dir) : undefined) ?? resolveImport(inPackage, dir));

      if (resolved !== undefined && STYLESHEET.test(resolved)) {
        found.add(realPath(resolved));
      }
    }
    // An import a source replaces, named by another path to its file.
    for (const specifier of found.size === 0 ? [] : this.#replaced) {
      const replaced = this.#host.fileOf(specifier) ?? (isPath(specifier) ? undefined : resolveImport(specifier, dir));

      if (replaced !== undefined) {
        found.delete(realPath(replaced));
      }
    }

    return [...found];
  }
}

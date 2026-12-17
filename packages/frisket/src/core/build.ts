/* The build shared by `frisket build`, `build()` and `frisket/browser`: the
   scan and the trim from text, with no file system. Each caller hands it the
   files to read and a host that says how paths read, so the command reads
   from disk and the browser reads only what it is given. */

import type { RemovedSelector } from "../check.ts";
import { Claims, cssOf, foundIn, HEAD, type Shown, shownByKeep } from "../claims.ts";
import { addReads } from "../modules.ts";
import { languagesOf } from "../readers.ts";
import type { Kept } from "../savings.ts";
import { type Found, format, type OnDrop, parse } from "../tree.ts";
import { dropUnreferenced, kindsOf, mentionsIn, type UnreferencedKind } from "../unreferenced.ts";
import { addBuilt, type Built, builtNotices } from "./built.ts";
import type { Paths } from "./paths.ts";
import { type Bundled, bundle, place } from "./place.ts";
import { rebase } from "./rebase.ts";
import { collectInto, type DroppedSelector, type Report, reportOf } from "./report.ts";
import { type CheckedConfig, loadStylesheets, type Source, stylesheetOf } from "./stylesheet.ts";

/** How a build reads paths where it runs. */
export interface Host {
  readonly paths: Paths;
  /** A file as the system resolves it, so one named by two spellings is one file. */
  realPath(file: string): string;
  /** The file an import a source replaces names, when it names one, for rewriting its relative paths. */
  fileOf(specifier: string): string | undefined;
  /** The file an `@import` of a package reaches from the folder `dir`, where the build can resolve one. */
  resolveImport?(request: string, dir: string): string | undefined;
  /** The folder of the package an `@import` names by its name from the folder `dir`, as `resolveImport` finds it. */
  packageFolderOf?(request: string, dir: string): string | undefined;
  /** A file's text, for a bundle, where the build can read one. */
  readFile?(file: string): string;
}

/**
 * A stylesheet file the output writes: as messages name it, the file, and its CSS as the file names
 * paths, with the rules its `@compose` copied from each other stylesheet file.
 */
export type Stylesheet = Pick<Bundled, "name" | "file" | "css"> & { readonly composed?: readonly Composed[] };

/** Rules a `@compose` copied from a stylesheet file: the class it composes, the file, and the rules as the file names paths. */
export interface Composed {
  readonly className: string;
  readonly from: Pick<Bundled, "name" | "file">;
  readonly css: string;
}

/** A file to read for classes, with its text. */
export interface Content {
  readonly file: string;
  readonly text: string;
}

export interface ScanOptions {
  /** The folder files are named relative to, in notices. */
  cwd: string;
  /** The files to read, asked for once the stylesheets are loaded, so a stylesheet's failure comes first. */
  contents: () => Iterable<Content>;
  host: Host;
}

/** Told what each file a scan read showed, with its text. */
export type OnFile = (file: string, text: string, shown: Shown) => void | Promise<void>;

/** Minifies the stylesheet, or returns it with the notice to report. */
export type Minify = (css: string) => Promise<{ css: string; notice: string | undefined }>;

/**
 * Copies each file the bundle's `css` names, given the stylesheet files it was built from, and returns
 * `css` naming the copies, with each file copied and the notices to report.
 */
export type CopyAssets = (
  css: string,
  stylesheets: readonly Stylesheet[],
) => Promise<{ css: string; files: readonly string[]; notices: readonly string[] }>;

/**
 * Builds the stylesheet: the head comment, then each source's CSS in the configuration's order, a
 * listed stylesheet another imports written where that import was, and with `bundle` each file
 * another import reaches written there whole,
 * minified with `minify` when given and laid out one declaration to a line otherwise.
 */
export async function buildCss(
  config: CheckedConfig,
  options: ScanOptions & {
    /** The output, resolved, which a plain stylesheet's relative paths are rewritten to reach from. */
    output: string | undefined;
    minify: Minify | undefined;
    /** With `bundle`, copies the files the stylesheet names, before `minify`, which may write a `url()` as a string. */
    copyAssets?: CopyAssets;
    /** Whether to note what is removed, for the report. */
    isReporting: boolean;
    /** Where to note each selector removed, with nesting resolved, for `check`. */
    removed?: RemovedSelector[];
    /** Whether to measure how much of each plain stylesheet the trim kept, which lays each out twice more. */
    isMeasuring?: boolean;
  },
): Promise<{
  css: string;
  report: Report | undefined;
  notices: readonly string[];
  /** How much of each plain stylesheet the trim kept, when `isMeasuring`, or nothing. */
  kept: readonly Kept[];
  /** Each file the bundle read, as the system resolves it, then each file it copied, none without `bundle`. */
  bundled: readonly string[];
}> {
  const { output, host } = options;
  const notices: string[] = [];
  const { keep, classes, names, built, found, kinds } = await scanProject(config, options, undefined, (notice) =>
    notices.push(notice),
  );

  notices.push(...builtNotices(built, config.sources, classes, found.inside, options.cwd, host.paths));
  const isDropping = kinds.size > 0;
  // The file a source's relative paths start from, when it names one.
  const fromOf = (source: Source): string | undefined => {
    const { replaces } = source.delivery as { replaces?: readonly string[] };

    return replaces?.map((specifier) => host.fileOf(specifier)).find(Boolean);
  };
  // A plain stylesheet's relative paths, rewritten to reach the same files from the output.
  const rebased = (source: Source, css: string): string => {
    const from = fromOf(source);

    return from === undefined || output === undefined ? css : rebase(css, from, output, undefined, host.paths);
  };

  const written: string[] = [];
  const trimmed: string[] = [];
  const selectors: DroppedSelector[] = [];

  for (const source of config.sources) {
    const report = options.isReporting ? collectInto(selectors, source.name) : undefined;
    const { removed } = options;
    const onDrop: OnDrop | undefined =
      removed === undefined
        ? report
        : (selector, missing, resolved) => {
            report?.(selector, missing, resolved);
            removed.push({ source: source.name, selector: resolved, missing });
          };
    // oxlint-disable-next-line no-await-in-loop -- one source at a time, so a failure names the first that failed
    const css = await cssOf(source, classes.get(source)!, found, undefined, onDrop);
    trimmed.push(css);
    written.push(rebased(source, css));
  }

  const bundled = config.bundle === true ? bundleOf(config, trimmed, options) : [];
  const stylesheets: Stylesheet[] =
    config.bundle === true
      ? [
          ...config.sources.flatMap((source, index) => {
            const from = stylesheetOf(source) === undefined ? undefined : fromOf(source);

            return from === undefined
              ? []
              : [{ name: source.name, file: from, css: trimmed[index]!, composed: composedOf(source) }];
          }),
          ...bundled,
        ]
      : [];
  // What a file the bundle writes whole reads stays, as what a project's file mentions does.
  const read = bundled.reduce((all, { css }) => mentionsIn(css, all), new Set(names));
  const unreferenced = isDropping
    ? dropUnreferenced(written, read, keep.patterns, kinds)
    : { sheets: written, dropped: [] };
  const body = place(config.sources, unreferenced.sheets, trimmed, host, bundled);
  const copied =
    config.bundle === true && options.copyAssets !== undefined
      ? await options.copyAssets(body, stylesheets)
      : { css: body, files: [], notices: [] };
  const layOut = async (css: string): Promise<{ css: string; notice: string | undefined }> =>
    options.minify === undefined ? { css: format(parse(css)), notice: undefined } : options.minify(css);
  const minified = await layOut(copied.css);

  if (minified.notice !== undefined) {
    notices.push(minified.notice);
  }
  notices.push(...copied.notices);

  /* Both sizes are the stylesheet as the output writes it, its paths
     rewritten and laid out or minified, before the trim and after. */
  const kept: Kept[] = [];
  const bytesOf = async (css: string): Promise<number> => new TextEncoder().encode((await layOut(css)).css).length;

  for (const [index, source] of config.sources.entries()) {
    const sheet = stylesheetOf(source);

    if (options.isMeasuring === true && sheet !== undefined) {
      /* The minifier may refuse a rule the trim removed, as an old browser's
         `*zoom:1`, which leaves the stylesheet unmeasured but its output written. */
      // oxlint-disable-next-line no-await-in-loop -- one stylesheet at a time, as the build lays them out
      const before = await bytesOf(rebased(source, sheet.untrimmed())).catch(() => undefined);

      if (before !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        kept.push({ file: sheet.file, before, after: await bytesOf(unreferenced.sheets[index]!) });
      }
    }
  }

  return {
    css: `${HEAD}\n${minified.css}`,
    report: options.isReporting ? reportOf(selectors, unreferenced.dropped) : undefined,
    notices,
    kept,
    bundled: [...bundled.map(({ file }) => file), ...copied.files],
  };
}

// The rules a listed stylesheet's `@compose` copied from each stylesheet file.
function composedOf(source: Source): Composed[] {
  return stylesheetOf(source)!
    .composed()
    .flatMap(({ name, source: giver, css }) => {
      const file = stylesheetOf(giver)?.file;

      return file === undefined ? [] : [{ className: name, from: { name: giver.name, file }, css }];
    });
}

/* The files the bundle writes that no source lists, each named from the
   working folder, its paths rewritten to reach the same files from the output. */
function bundleOf(
  config: CheckedConfig,
  trimmed: readonly string[],
  options: ScanOptions & { output: string | undefined },
): Bundled[] {
  const { host, output } = options;
  const { paths, readFile } = host;

  if (readFile === undefined) {
    throw new Error("bundle reads the files the stylesheets import, which this build cannot.");
  }

  const cwd = host.realPath(paths.resolve(options.cwd));
  const nameOf = (file: string) => paths.relative(cwd, file);

  return bundle(
    config.sources,
    trimmed,
    host,
    (file) => {
      const css = readFile(file);

      return {
        name: nameOf(file),
        file,
        css,
        written: output === undefined ? css : rebase(css, file, output, undefined, paths),
      };
    },
    nameOf,
  );
}

/* `build()`'s output, given or configured, refused as the command refuses it when it ends in `/`
   or `\`: that names a folder, and resolving it drops the separator, so every `url()` would be
   rewritten to reach its file from a file named after the folder. */
export function checkOutput(given: string | undefined): string | undefined {
  if (given !== undefined && /[/\\]$/.test(given)) {
    throw new TypeError(
      `build(): output ${given} is a folder, not a file; name the stylesheet's file, as ${given}app.css.`,
    );
  }

  return given;
}

/* Checked here, so a mistake reads as one rather than as a file read wrongly. */
export function checkFiles(files: unknown): readonly { path: string; text: string }[] {
  if (!Array.isArray(files)) {
    throw new TypeError("build(): files is not a list of { path, text }.");
  }
  files.forEach((file: unknown, index) => {
    const { path: name, text } = (file ?? {}) as { path?: unknown; text?: unknown };

    if (typeof name !== "string" || name.trim() === "") {
      throw new TypeError(`build(): files[${index}] needs a path, the file's name, which picks how its text is read.`);
    }
    if (typeof text !== "string") {
      throw new TypeError(`build(): files[${index}] needs a text, the file's content as a string.`);
    }
  });

  return files as readonly { path: string; text: string }[];
}

/** Why the command and `build()` refuse a Sass, Less, or Stylus file, after its name. */
export const COMPILES_NOTHING =
  "the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.";

/* Loads the stylesheets and reads the project's files, telling `onFile`, when
   given, what each file showed. */
export async function scanProject(
  config: CheckedConfig,
  options: ScanOptions,
  onFile?: OnFile,
  onNotice?: (notice: string) => void,
): Promise<{
  keep: Shown;
  classes: Map<Source, Set<string>>;
  names: Set<string>;
  built: Built;
  found: Found;
  claims: Claims;
  kinds: ReadonlySet<UnreferencedKind>;
}> {
  // Only a plugin is handed the CSS a build compiles from Sass, Less, or Stylus.
  const compiled = config.sources.find((source) => stylesheetOf(source)?.isCompiled === true);

  if (compiled !== undefined) {
    throw new Error(`css(${compiled.name}): ${COMPILES_NOTHING}`);
  }
  await loadStylesheets(config.sources, onNotice);

  const contents = options.contents();
  const keep = shownByKeep(config.keep ?? [], "the config");
  const kinds = kindsOf(config.dropUnreferenced);
  const claims = new Claims(config.sources, {
    isMentioning: kinds.size > 0,
    languages: languagesOf(config.languages ?? {}, "the config"),
    kept: keep.classes,
    paths: options.host.paths,
    realPath: options.host.realPath,
  });
  const { classes, names, built } = await findUsed(claims, contents, keep, onFile);

  return { keep, classes, names, built, found: foundIn(names, keep.patterns, keep.inside), claims, kinds };
}

/* The classes each source claimed in the files, and the elements, ids, and
   attributes they name. A
   file that starts with this command's head, which an earlier build wrote, or
   that a source takes for a copy of its own, names every class it holds, so it
   is not read. */
async function findUsed(
  claims: Claims,
  contents: Iterable<Content>,
  keep: Shown,
  onFile?: OnFile,
): Promise<{ classes: Map<Source, Set<string>>; names: Set<string>; built: Built }> {
  const classes = new Set(keep.classes);
  const names = new Set(keep.names);
  const built: Built = new Map();
  const modules = new Map<Source, Set<string> | "all">();

  // One file at a time, so a broad glob holds only the file being read and what was found so far.
  for (const { file, text } of contents) {
    // oxlint-disable-next-line no-await-in-loop -- one file at a time, as the loop reads them
    const shown = await claims.read(file, text);

    // oxlint-disable-next-line no-await-in-loop -- as above
    await onFile?.(file, text, shown);

    for (const name of shown.classes) {
      classes.add(name);
    }
    for (const name of shown.names) {
      names.add(name);
    }
    addBuilt(built, file, shown.prefixes);
    addReads(modules, shown.modules);
  }

  return { classes: claims.split(classes, keep.patterns, modules), names, built };
}

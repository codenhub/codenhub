/* The build shared by `frisket build`, `build()` and `frisket/browser`: the
   scan and the trim from text, with no file system. Each caller hands it the
   files to read and a host that says how paths read, so the command reads
   from disk and the browser reads only what it is given. */

import type { RemovedSelector } from "../check.ts";
import { languagesOf } from "../readers.ts";
import type { Kept } from "../savings.ts";
import type { Mapping } from "../syntax/index.ts";
import { format, parse } from "../trim.ts";
import { kindsOf, mentionsIn } from "../unreferenced.ts";
import { type Candidates, type Claims, HEAD, NO_CANDIDATES, type Shown, type Usage } from "./claims.ts";
import { Engine, type Host, withFirstStylesheet } from "./engine.ts";
import { shownByKeep } from "./keep.ts";
import { slashed } from "./paths.ts";
import { type Bundled, bundle, placed } from "./place.ts";
import { type ReadOf, readEach, type Reads } from "./reads.ts";
import { rebase } from "./rebase.ts";
import type { Report } from "./report.ts";
import {
  followNodes,
  lineOrigins,
  mapOf,
  nodeOrigins,
  type Origin,
  placedOrigins,
  type RawMap,
  shifted,
  type SourceMap,
  withoutSource,
} from "./sourcemap.ts";
import { type CheckedConfig, loadStylesheets, type Source, stylesheetOf } from "./stylesheet.ts";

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
  /** Whether the file is a stylesheet the project's walk found, read only for what `dropUnreferenced` keeps. */
  readonly isMentionOnly?: boolean;
}

/** A file on disk, read only when the scan's `reads` hold nothing for it under `stamp`. */
export interface FileContent {
  readonly file: string;
  /** What the file's metadata says of its content, or nothing when a write may yet change it unseen. */
  readonly stamp: string | undefined;
  /** The file's text, or nothing when it is gone. */
  readonly read: () => Promise<string | undefined>;
  /** Whether the file is a stylesheet the project's walk found, read only for what `dropUnreferenced` keeps. */
  readonly isMentionOnly?: boolean;
}

export interface ScanOptions {
  /** The folder files are named relative to, in notices. */
  cwd: string;
  /** The files to read, asked for once the stylesheets are loaded, so a stylesheet's failure comes first. */
  contents: () => Iterable<Content | FileContent>;
  host: Host;
  /** What the last scan of the same files found, which this scan reuses and replaces. */
  reads?: Reads;
}

/** Told what each file a scan read showed, before any source is asked about a word, with its text, or nothing for a file whose stamp let the scan reuse what it showed. */
export type OnFile = (file: string, candidates: Candidates, text: string | undefined) => void;

/**
 * Minifies the stylesheet, or returns it with the notice to report. Given the map of `css`, it
 * returns the map of what it wrote, chained through it, or nothing when it returns `css` as given.
 */
export type Minify = (
  css: string,
  map?: RawMap,
) => Promise<{ css: string; notice: string | undefined; map?: RawMap | undefined }>;

/** The name `minify` gives the CSS it is handed, which a map it writes names beside the files. */
export const MINIFIED_NAME = "frisket.css";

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
    /** Whether to measure how much of each plain stylesheet the trim kept, as `Sizes` measures it. */
    isMeasuring?: boolean;
  },
): Promise<{
  /** The source map of `css`, with `sourceMap`, its sources named from the output's folder, or `cwd` without one. */
  map: SourceMap | undefined;
  css: string;
  report: Report | undefined;
  notices: readonly string[];
  /** How much of each plain stylesheet the trim kept, when `isMeasuring`, or nothing. */
  kept: readonly Kept[];
  /** Each file the bundle read, as the system resolves it, then each file it copied, none without `bundle`. */
  bundled: readonly string[];
}> {
  const { output, host } = options;
  const isMapping = config.sourceMap === true;
  const notices: string[] = [];
  const engine = await scanProject(config, options, undefined, (notice) => notices.push(notice));

  // The file a source's relative paths start from, when it names one.
  const fromOf = (source: Source): string | undefined => {
    const { replaces } = source.delivery as { replaces?: readonly string[] };

    return replaces?.map((specifier) => host.fileOf(specifier)).find(Boolean);
  };
  let bundled: Bundled[] = [];
  /* A preset without a delivery is written with the first stylesheet, after its leading
     statements, as the plugins write it; with no stylesheet, in its place among the sources. */
  const joined = withFirstStylesheet(config.sources, "the config", false);
  const isJoined = (source: Source): boolean => joined.first !== undefined && joined.with.includes(source);
  const emitted = await engine.emit(
    config.sources.flatMap((source) => {
      const from = fromOf(source);

      // A plain stylesheet's relative paths, rewritten to reach the same files from the output.
      return isJoined(source)
        ? []
        : [
            {
              source,
              ...(from !== undefined && output !== undefined && { rebase: { from, to: output } }),
              ...(isMapping && { isMapped: true }),
              ...(source === joined.first && joined.with.length > 0 && { with: joined.with }),
            },
          ];
    }),
    {
      isNoting: options.isReporting || options.removed !== undefined,
      // What a file the bundle writes whole reads stays, as what a project's file mentions does.
      read(trimmed) {
        const each = trimmed.values();

        bundled =
          config.bundle === true
            ? bundleOf(
                config,
                config.sources.map((source) => (isJoined(source) ? "" : each.next().value!)),
                options,
              )
            : [];

        return bundled.reduce((all, { css }) => mentionsIn(css, all), new Set<string>());
      },
    },
  );
  const { report, removed } = emitted;
  // Each source's output, by its place in the configuration, a preset written with a stylesheet writing none of its own.
  const written = emitted.outputs.values();
  const outputs = config.sources.map((source) =>
    isJoined(source) ? { css: "", trimmed: "", mapping: undefined, sizes: undefined } : written.next().value!,
  );
  const trimmed = outputs.map((each) => each.trimmed);

  // After the emit, which tells what a package's stylesheet lost that a component may render.
  notices.push(...engine.notices(options.cwd));

  options.removed?.push(...[...removed.values()].flat());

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
  const { css: body, spans } = placed(
    config.sources,
    outputs.map(({ css }) => css),
    trimmed,
    host,
    bundled,
  );
  const copied =
    config.bundle === true && options.copyAssets !== undefined
      ? await options.copyAssets(body, stylesheets)
      : { css: body, files: [], notices: [] };
  // Each node of the stylesheet as copied, with where it came from.
  const nodes = isMapping
    ? followNodes(copied.css, body, nodeOrigins(body, placedOrigins(spans, originsOf(config, outputs, bundled))))
    : [];
  const layOut = async (css: string): Promise<{ css: string; notice: string | undefined; map?: RawMap }> => {
    if (options.minify !== undefined) {
      const given = isMapping ? mapOf(css, nodes) : undefined;
      const done = await options.minify(css, given);

      return { ...done, map: done.map === undefined ? given : withoutSource(done.map, MINIFIED_NAME) };
    }

    const formatted = format(parse(css));

    return {
      css: formatted,
      notice: undefined,
      map: isMapping
        ? mapOf(
            formatted,
            followNodes(
              formatted,
              css,
              nodes.map(({ origin }) => origin),
            ),
          )
        : undefined,
    };
  };
  const minified = await layOut(copied.css);

  if (minified.notice !== undefined) {
    notices.push(minified.notice);
  }
  notices.push(...copied.notices);

  const kept: Kept[] = [];

  for (const [index, source] of config.sources.entries()) {
    const sheet = stylesheetOf(source);
    const { sizes } = outputs[index]!;

    if (options.isMeasuring === true && sheet !== undefined && sizes !== undefined) {
      kept.push({ file: sheet.file, name: source.name, ...sizes() });
    }
  }

  const map =
    minified.map === undefined ? undefined : finished(shifted(minified.map, 1), output ?? options.cwd, output, host);

  return {
    css: `${HEAD}\n${minified.css}${output === undefined || map === undefined ? "" : `${minified.css.endsWith("\n") ? "" : "\n"}/*# sourceMappingURL=${encodeURIComponent(`${host.paths.basename(output)}.map`)} */`}`,
    map,
    report: options.isReporting ? report : undefined,
    notices,
    kept,
    bundled: [...bundled.map(({ file }) => file), ...copied.files],
  };
}

/* Where each offset of each stylesheet `place` copies from comes from: a plain
   stylesheet's, through the map its trim printed; a file the bundle writes
   whole, on the same line; a preset's, from no file. */
function originsOf(
  config: CheckedConfig,
  outputs: readonly { readonly mapping: Mapping | undefined }[],
  bundled: readonly Bundled[],
): (unit: number) => ((offset: number) => Origin | undefined) | undefined {
  const sources = config.sources.length;
  const each = new Map<number, ((offset: number) => Origin | undefined) | undefined>();

  return (unit) => {
    if (unit < 0) {
      return undefined;
    }
    if (!each.has(unit)) {
      if (unit < sources) {
        const sheet = stylesheetOf(config.sources[unit]!);
        const { mapping } = outputs[unit]!;

        each.set(
          unit,
          sheet === undefined || mapping === undefined
            ? undefined
            : (offset) => ({ file: sheet.file, text: mapping.text, ...mapping.original(offset) }),
        );
      } else {
        const { file, css, written } = bundled[unit - sources]!;

        each.set(unit, lineOrigins(file, css, written));
      }
    }

    return each.get(unit);
  };
}

/* The map as written beside `output`: its sources named from `base`'s folder, or
   from `base` itself when there is no output, as a browser resolves them from the map. */
function finished(map: RawMap, base: string, output: string | undefined, host: Host): SourceMap {
  const { paths } = host;
  const folder = output === undefined ? base : paths.dirname(output);

  return {
    version: 3,
    ...(output !== undefined && { file: paths.basename(output) }),
    sources: map.sources.map((file) => slashed(paths.relative(folder, file), paths.sep)),
    sourcesContent: map.sourcesContent,
    names: [],
    mappings: map.mappings,
    x_frisket: true,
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
  const nameOf = (file: string) => slashed(paths.relative(cwd, file), paths.sep);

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
        written: output === undefined ? css : rebase(css, file, output, paths),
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

/* Loads the stylesheets and reads the project's files into the engine,
   telling `onFile`, when given, what each file showed. */
export async function scanProject(
  config: CheckedConfig,
  options: ScanOptions,
  onFile?: OnFile,
  onNotice?: (notice: string) => void,
): Promise<Engine> {
  // Only a plugin is handed the CSS a build compiles from Sass, Less, or Stylus.
  const compiled = config.sources.find((source) => stylesheetOf(source)?.isCompiled === true);

  if (compiled !== undefined) {
    throw new Error(`css(${compiled.name}): ${COMPILES_NOTHING}`);
  }
  // Before the files are asked for and the configuration is read, so a stylesheet's failure comes first.
  await loadStylesheets(config.sources, onNotice);

  const contents = options.contents();
  const keep = shownByKeep(config.keep ?? [], "the config");
  const engine = new Engine({
    sources: config.sources,
    keep,
    kinds: kindsOf(config.dropUnreferenced ?? true),
    languages: languagesOf(config.languages ?? {}, "the config"),
    host: options.host,
  });

  engine.use(await findUsed(engine.claims, { contents, keep, reads: options.reads, onFile }));

  return engine;
}

/* The classes each source claimed in the files, and the elements, ids, and
   attributes they name, each run of class-role text claimed once however many
   files hold it. A file that starts with this command's head, which an earlier
   build wrote, or that a source takes for a copy of its own, names every class
   it holds, so it is not read. */
async function findUsed(
  claims: Claims,
  options: { contents: Iterable<Content | FileContent>; keep: Shown; reads?: Reads; onFile?: OnFile },
): Promise<Usage> {
  const { reads, onFile } = options;
  const found: [file: string, stamp: string | undefined, candidates: Candidates][] = [];
  // How a file held in memory or one on disk is read: the first has its text and no stamp.
  const how: ReadOf<Content | FileContent> = {
    file: (content) => content.file,
    stamp: (content) => ("stamp" in content ? content.stamp : undefined),
    text: (content) => ("text" in content ? content.text : content.read()),
  };

  for await (const [{ file, isMentionOnly }, { stamp, reused, text }] of readEach(options.contents, reads, how)) {
    if (reused === undefined && text === undefined) {
      continue;
    }

    const candidates =
      reused ??
      // oxlint-disable-next-line no-await-in-loop -- one file at a time, in order, as the scan reads them
      (isMentionOnly === true ? claims.mentions(file, text!) : await claims.read(file, text!));

    onFile?.(file, candidates, text);
    // A file that showed nothing, as a copy of a source's stylesheet, shows nothing only while it is one, so it is read again.
    found.push([file, candidates === NO_CANDIDATES ? undefined : stamp, candidates]);
  }
  reads?.replace(found);

  return claims.usage(
    found.map(([file, , candidates]) => [file, candidates] as const),
    options.keep,
  );
}

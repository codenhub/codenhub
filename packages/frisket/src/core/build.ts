/* The build shared by `frisket build`, `build()` and `frisket/browser`: the
   scan and the trim from text, with no file system. Each caller hands it the
   files to read and a host that says how paths read, so the command reads
   from disk and the browser reads only what it is given. */

import type { RemovedSelector } from "../check.ts";
import { type Candidates, type Claims, HEAD, type Shown, shownByKeep, type Usage } from "../claims.ts";
import { languagesOf } from "../readers.ts";
import type { Kept } from "../savings.ts";
import { format, parse } from "../tree.ts";
import { kindsOf, mentionsIn } from "../unreferenced.ts";
import { Engine, type Host } from "./engine.ts";
import { type Bundled, bundle, place } from "./place.ts";
import type { Reads } from "./reads.ts";
import { rebase } from "./rebase.ts";
import type { Report } from "./report.ts";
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
}

/** A file on disk, read only when the scan's `reads` hold nothing for it under `stamp`. */
export interface FileContent {
  readonly file: string;
  /** What the file's metadata says of its content, or nothing when a write may yet change it unseen. */
  readonly stamp: string | undefined;
  /** The file's text, or nothing when it is gone. */
  readonly read: () => Promise<string | undefined>;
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

/** Told what each file a scan read showed, before any source is asked about a word. */
export type OnFile = (file: string, candidates: Candidates) => void;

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
  const engine = await scanProject(config, options, undefined, (notice) => notices.push(notice));

  notices.push(...engine.notices(options.cwd));
  // The file a source's relative paths start from, when it names one.
  const fromOf = (source: Source): string | undefined => {
    const { replaces } = source.delivery as { replaces?: readonly string[] };

    return replaces?.map((specifier) => host.fileOf(specifier)).find(Boolean);
  };
  let bundled: Bundled[] = [];
  const { outputs, report, removed } = await engine.emit(
    config.sources.map((source) => {
      const from = fromOf(source);

      // A plain stylesheet's relative paths, rewritten to reach the same files from the output.
      return { source, ...(from !== undefined && output !== undefined && { rebase: { from, to: output } }) };
    }),
    {
      isNoting: options.isReporting || options.removed !== undefined,
      // What a file the bundle writes whole reads stays, as what a project's file mentions does.
      read(trimmed) {
        bundled = config.bundle === true ? bundleOf(config, trimmed, options) : [];

        return bundled.reduce((all, { css }) => mentionsIn(css, all), new Set<string>());
      },
    },
  );
  const trimmed = outputs.map((each) => each.trimmed);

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
  const body = place(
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
    const { css, untrimmed } = outputs[index]!;

    if (options.isMeasuring === true && sheet !== undefined && untrimmed !== undefined) {
      /* The minifier may refuse a rule the trim removed, as an old browser's
         `*zoom:1`, which leaves the stylesheet unmeasured but its output written. */
      // oxlint-disable-next-line no-await-in-loop -- one stylesheet at a time, as the build lays them out
      const before = await bytesOf(untrimmed()).catch(() => undefined);

      if (before !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        kept.push({ file: sheet.file, before, after: await bytesOf(css) });
      }
    }
  }

  return {
    css: `${HEAD}\n${minified.css}`,
    report: options.isReporting ? report : undefined,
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
    kinds: kindsOf(config.dropUnreferenced),
    languages: languagesOf(config.languages ?? {}, "the config"),
    host: options.host,
  });

  engine.use(await findUsed(engine.claims, { contents, keep, reads: options.reads, onFile }));

  return engine;
}

/* How many files a scan reads ahead of the one whose words it reads, so a
   disk slow to open a file, as Windows with a virus scanner, opens several at
   once; 2,000 small files read in a third of the time with 8. */
const READ_AHEAD = 8;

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
  const contents = options.contents[Symbol.iterator]();
  // The files asked for and not yet read for their words, in order: what the scan before found in one unchanged, or its text, being read.
  const ahead: { file: string; stamp: string | undefined; kept?: Candidates; text?: Promise<string | undefined> }[] =
    [];
  let isAsked = false;
  const askAhead = (): void => {
    while (!isAsked && ahead.length < READ_AHEAD) {
      const next = contents.next();

      if (next.done === true) {
        isAsked = true;

        return;
      }

      const content = next.value;
      const stamp = "stamp" in content ? content.stamp : undefined;
      const kept = reads?.reuse(content.file, stamp);
      const text = kept !== undefined ? undefined : "text" in content ? Promise.resolve(content.text) : content.read();

      // oxlint-disable-next-line promise/prefer-await-to-then -- awaited in its turn, which rethrows; one read ahead of a file that fails is never awaited
      text?.catch(() => undefined);
      ahead.push({ file: content.file, stamp, kept, text });
    }
  };

  // A broad glob holds only the text of the files read ahead.
  for (askAhead(); ahead.length > 0; askAhead()) {
    const { file, stamp, kept, text } = ahead.shift()!;
    // oxlint-disable-next-line no-await-in-loop -- one file at a time, in order, as the loop reads them
    const read = kept === undefined ? await text : undefined;

    if (kept === undefined && read === undefined) {
      continue;
    }

    // oxlint-disable-next-line no-await-in-loop -- as above
    const candidates = kept ?? (await claims.read(file, read!));

    onFile?.(file, candidates);
    found.push([file, stamp, candidates]);
  }
  reads?.replace(found);

  return claims.usage(
    found.map(([file, , candidates]) => [file, candidates] as const),
    options.keep,
  );
}

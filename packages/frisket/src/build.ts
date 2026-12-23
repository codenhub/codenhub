import path from "node:path";

import { buildCss } from "./command/build.ts";
import { resolvedOutput } from "./command/configs.ts";
import { checkFiles, checkOutput } from "./core/build.ts";
import type { SourceMap } from "./core/sourcemap.ts";
import { checkConfig, checkContent, checkOptions } from "./core/validate.ts";
import { walkOf } from "./project.ts";
import { type Report } from "./report.ts";
import { type Config, listedStylesheets } from "./source.ts";

/** A file held in memory, for `build()` to read for classes. */
export interface BuildFile {
  /** The file's name, relative to `cwd`, whose extension picks how `text` is read. */
  readonly path: string;
  /** The file's content. */
  readonly text: string;
}

/** What `build()` takes besides the configuration. */
export interface BuildOptions {
  /**
   * Files to read for classes, as paths or globs, added to the configuration's `content`, besides
   * the files under `cwd`, which are read unless `files` is given or the configuration sets
   * `scan: false`.
   */
  readonly content?: readonly string[];
  /**
   * Files held in memory, read for classes beside `content`. Each `path`, relative to `cwd`, picks
   * how its `text` is read, as a file's extension does; a file on disk at the same path is read from
   * here instead. Given these, they and `content` are all it reads, unless the configuration sets
   * `scan: true`, which reads the files under `cwd` too.
   */
  readonly files?: readonly BuildFile[];
  /**
   * The folder whose files are read, unless `files` is given or the configuration sets
   * `scan: false`, and that
   * `content`, `files`, and `output` are relative to, with every relative path of the
   * configuration: its `content`, `output`, each path in its `stylesheets`, and each `css(file)`.
   * Defaults to the working directory.
   */
  readonly cwd?: string;
  /**
   * Where the stylesheet will be written, relative to `cwd`. It is never read for classes, and a
   * plain stylesheet's relative `@import` and `url()` paths are rewritten to reach their files from
   * it. Without it, the configuration's `output` is taken, and without either, those paths stay as
   * each stylesheet wrote them. `build()` writes no file.
   */
  readonly output?: string;
  /**
   * Whether to minify the stylesheet with `lightningcss`, when the project has installed it, rather
   * than lay it out one declaration to a line. Defaults to `true`.
   */
  readonly minify?: boolean;
}

/* Every option `build()` takes, in the order a message lists them. Typed by
   `BuildOptions`, so an option added there and not here fails to compile. */
const BUILD_OPTIONS: Readonly<Record<keyof BuildOptions, true>> = {
  content: true,
  files: true,
  cwd: true,
  output: true,
  minify: true,
};

/** What `build()` returns. */
export interface BuildResult {
  /** The stylesheet `frisket build` would write. */
  readonly css: string;
  /** What the build removed and why, as `--report` writes it, whether or not the configuration names `report`. */
  readonly report: Report;
  /**
   * What the command prints on stderr without failing, such as an unclosed block in a stylesheet
   * or a missing `lightningcss`. Empty when there is nothing to say.
   */
  readonly notices: readonly string[];
  /**
   * With `sourceMap: true` in the configuration, the source map of `css`, as `frisket build` writes
   * it beside the output, its sources named from the output's folder, or from `cwd` without an
   * output. `css` then ends with the comment that names it, `<output>.map`, when there is an output.
   * Nothing otherwise.
   */
  readonly map: SourceMap | undefined;
}

/**
 * Builds the stylesheet `frisket build` writes, from a configuration and the files it names, and
 * returns it rather than writing it, with what it removed: the head comment `/*! frisket *\/`, then
 * each preset's CSS, then each stylesheet's, in the configuration's order, a listed stylesheet or
 * preset another imports written where that import was. It writes no file, the report included.
 * It reads the files under `options.cwd` as the command does, then `content` beside them. Given
 * `options.files`, even an empty array, it reads those and `content` alone, unless the configuration
 * sets `scan: true`, and fails when both are empty.
 * With `scan: false`, it reads `content` and `files` alone, and fails when neither is given. It fails as the
 * command does, on a `content` entry that matches no file or a file it cannot read.
 *
 * It reads the configuration as the command does a config file in `options.cwd`: each relative path
 * from there, `css(file)` included, and, without `options.output`, the configuration's `output`, so
 * a script can write the stylesheet it returns there.
 *
 * An option it does not take fails before any file is read, naming the option it likely meant, as
 * `build(): unknown option "minfy"; did you mean "minify"?`.
 */
export async function build(config: Config, options: BuildOptions = {}): Promise<BuildResult> {
  checkOptions(options, BUILD_OPTIONS, "build()");

  const cwd = options.cwd ?? process.cwd();
  const checked = checkConfig(
    config,
    "build()",
    "build({ stylesheets: [...] })",
    (entry, label) => listedStylesheets(entry, label, cwd),
    false,
    cwd,
  );

  if (options.content !== undefined) {
    checkContent(options.content, "build()");
  }

  const given = checkOutput(options.output ?? checked.output?.trim());
  const output = given === undefined ? undefined : path.resolve(cwd, given);
  const entries = [...(checked.content ?? []), ...(options.content ?? [])];
  const files = checkFiles(options.files ?? []);
  // The report names every selector a build removed, so reading it would keep them all.
  const reportFile = checked.report === undefined ? undefined : path.resolve(cwd, checked.report.trim());

  if (checked.scan === false && entries.length === 0 && files.length === 0) {
    throw new Error(
      'build(): scan is false, so only content and files are read, and neither is given; pass them, as in build(config, { content: ["src/**/*.html"] }).',
    );
  }

  if (options.files !== undefined && checked.scan !== true && entries.length === 0 && files.length === 0) {
    throw new Error(
      "build(): files is empty and no content is given, so there is nothing to read; pass the files, or leave files out to read the files under cwd.",
    );
  }

  // Files held in memory are what a calling tool has to read, so the project is read only when asked for,
  // even when the batch is empty, and so are the packages it imports.
  const isReadingProject = options.files === undefined || checked.scan === true;
  const { css, report, notices, map } = await buildCss(checked, {
    entries,
    files: files.map((file) => ({ file: path.resolve(cwd, file.path), text: file.text })),
    cwd,
    output: output === undefined ? undefined : resolvedOutput(output),
    given,
    walk: isReadingProject ? walkOf(checked, reportFile) : undefined,
    isReadingPackages: isReadingProject,
    shouldMinify: options.minify ?? true,
    isReporting: true,
    nodeVersion: process.versions.node,
  });

  return { css, report: report!, notices, map };
}

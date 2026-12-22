/**
 * `build()` and `css()` for a page that trims CSS with no Node.js, such as a playground: the same
 * build as the root's `build()`, from text alone. It reads no file, does not minify, and imports
 * nothing from Node.js.
 *
 * @packageDocumentation
 */

import { buildCss, checkFiles, checkOutput } from "./core/build.ts";
import type { Host } from "./core/engine.ts";
import { posix } from "./core/paths.ts";
import type { Report } from "./core/report.ts";
import { type Config as RootConfig, CssFile, type Stylesheet } from "./core/stylesheet.ts";
import { checkConfig, checkOptions } from "./core/validate.ts";

export type { DroppedSelector, KeptName, KeptSelector, Report } from "./core/report.ts";
export type { Candidate, DynamicRule, Preset, PresetStylesheet, Rule, StaticRule, Value } from "./core/preset.ts";
export type { Delivery, Stylesheet } from "./core/stylesheet.ts";
export type { LanguageName, Reader, ReaderResult } from "./readers.ts";
export type { Dropped, UnreferencedKind } from "./unreferenced.ts";

/**
 * What `build()` takes: the root's configuration, without what reads a file, since the browser
 * reads none. It has no `content` or `scan`, takes each stylesheet whole, and neither bundles nor writes a source map.
 */
export interface Config extends Omit<RootConfig, "stylesheets" | "content" | "scan" | "bundle" | "sourceMap"> {
  /** The stylesheets to trim, each from `css(file, { text })`, in the order their CSS is written after the presets'. */
  readonly stylesheets?: readonly Stylesheet[];
  /** `false`, as when it is left out: a bundle reads the files the stylesheets import, which the browser cannot. */
  readonly bundle?: false;
  /** `false`, as when it is left out: a source map maps the output to files, which the browser does not read. */
  readonly sourceMap?: false;
}

/** A file held in memory, for `build()` to read for classes. */
export interface BuildFile {
  /** The file's name, as a POSIX path, whose extension picks how `text` is read. */
  readonly path: string;
  /** The file's content. */
  readonly text: string;
}

/** What `build()` in the browser takes besides the configuration. */
export interface BuildOptions {
  /** The files to read for classes, each by the language its `path` names. At least one is required. */
  readonly files: readonly BuildFile[];
  /**
   * Where the stylesheet will be written, as a POSIX path. A plain stylesheet's relative `@import`
   * and `url()` paths are rewritten to reach their files from it. Without it, the configuration's
   * `output` is taken, and without either, those paths stay as each stylesheet wrote them.
   * `build()` writes no file.
   */
  readonly output?: string;
}

/** What `build()` returns. */
export interface BuildResult {
  /** The stylesheet, laid out one declaration to a line, as `minify: false` lays it out. */
  readonly css: string;
  /** What the build removed and why, in the shape of the report `frisket build --report` writes. */
  readonly report: Report;
  /** What the command would print on stderr without failing, such as an unclosed block in a stylesheet. */
  readonly notices: readonly string[];
  /** How much of each stylesheet the trim kept, in the configuration's order. A preset has no entry. */
  readonly sizes: readonly StylesheetSize[];
}

/**
 * The size of a stylesheet before and after the trim, in UTF-8 bytes, as the line
 * `frisket build` prints for it measures them: as the stylesheet lays its rules out, with no
 * path rewritten.
 */
export interface StylesheetSize {
  /** The stylesheet, named as the report names it. */
  readonly source: string;
  /** Its size before the trim, as its file lays it out, with each `@compose` expanded. */
  readonly before: number;
  /** The size of the rules it kept, laid out as the stylesheet lays them out. */
  readonly after: number;
}

/** Options for `css()` in the browser. */
export interface CssOptions {
  /** The stylesheet's text. */
  readonly text: string;
}

// No file system: a path names itself, normalized, and the output is where it says.
const HOST: Host = {
  paths: posix,
  realPath: (file) => posix.resolve(file),
  fileOf: (specifier) =>
    /^\.{0,2}\//.test(specifier) || posix.isAbsolute(specifier) || /\.css$/i.test(specifier)
      ? posix.resolve(specifier)
      : undefined,
};
const LIST_FILES = "pass the files to read, as in files: [{ path, text }].";

/* Every option `build()` and `css()` take, typed by their options, so one
   added there and not here fails to compile. */
const BUILD_OPTIONS: Readonly<Record<keyof BuildOptions, true>> = { files: true, output: true };
const CSS_OPTIONS: Readonly<Record<keyof CssOptions, true>> = { text: true };

/**
 * Builds the stylesheet the root's `build()` builds with `minify: false`, from `files` alone: the
 * head comment `/*! frisket *\/`, then each preset's CSS, then each stylesheet's, in the
 * configuration's order, a listed stylesheet or preset another imports written where that import
 * was, with what it removed. Each path names
 * its file in messages, and is read as a POSIX path. Without `options.output`, it takes the
 * configuration's `output`, as the root's `build()` does.
 *
 * It runs on the thread that calls it, and bounds neither the size of what it reads nor the time it
 * takes, so a page that builds what its visitors paste, such as a playground, calls it in a Web
 * Worker and terminates the worker when a build takes too long, rather than freeze the tab.
 *
 * An option it does not take fails, naming the option it likely meant, as
 * `build(): unknown option "Files"; did you mean "files"?`.
 */
export async function build(config: Config, options: BuildOptions): Promise<BuildResult> {
  const checked = checkConfig(config, "build()", "build({ stylesheets: [...] })", (entry, label) => {
    throw new TypeError(
      `${label}: stylesheets names ${JSON.stringify(entry)}, a file the browser cannot read; pass css(${JSON.stringify(entry)}, { text }).`,
    );
  });
  const { files, output, ...rest } = (options ?? {}) as BuildOptions & { content?: unknown; minify?: unknown };

  if ("content" in rest) {
    throw new TypeError(
      "build(): content is not an option in the browser, which reads no file; pass the files' text as files.",
    );
  }
  if ("minify" in rest) {
    throw new TypeError("build(): minify is not an option in the browser, which lays the stylesheet out unminified.");
  }
  checkOptions(options ?? {}, BUILD_OPTIONS, "build()");
  if (checked.content !== undefined) {
    throw new TypeError(
      "build(): content in the config names files to read, which the browser cannot; pass their text as files.",
    );
  }
  if (checked.scan !== undefined) {
    throw new TypeError(
      "build(): scan in the config reads the project's files, which the browser cannot; leave it out, and pass the files' text as files.",
    );
  }
  if (checked.bundle === true) {
    throw new TypeError(
      "build(): bundle in the config reads the files the stylesheets import, which the browser cannot; list each in stylesheets, as css(file, { text }).",
    );
  }
  if (checked.sourceMap === true) {
    throw new TypeError(
      "build(): sourceMap in the config maps the stylesheet to the files it came from, which the browser does not; leave it out.",
    );
  }
  if (files === undefined) {
    throw new TypeError(`build(): files is required in the browser; ${LIST_FILES}`);
  }

  const contents = checkFiles(files).map((file) => ({ file: posix.resolve(file.path), text: file.text }));

  if (contents.length === 0) {
    throw new TypeError(`build(): files lists no file; ${LIST_FILES}`);
  }

  const given = checkOutput(output ?? checked.output?.trim());
  const { css, report, notices, kept } = await buildCss(checked, {
    cwd: ".",
    contents: () => contents,
    host: HOST,
    output: given === undefined ? undefined : posix.resolve(given),
    minify: undefined,
    isReporting: true,
    isMeasuring: true,
  });

  return {
    css,
    report: report!,
    notices,
    sizes: kept.map(({ name, before, after }) => ({ source: name, before, after })),
  };
}

/**
 * The source of a plain stylesheet, `file`, with its `text`: as the root's `css()` with `text`. The
 * path names the source in messages, and where its relative paths start. An option it does not
 * take fails, naming the option it likely meant, as `css(): unknown option "txt"; did you mean "text"?`.
 */
export function css(file: string, options: CssOptions): Stylesheet {
  checkOptions(options ?? {}, CSS_OPTIONS, "css()");

  const text = (options as Partial<CssOptions> | undefined)?.text;

  if (typeof text !== "string") {
    throw new TypeError(
      `css(${file}) needs the stylesheet as text, since the browser reads no file: css(file, { text }).`,
    );
  }

  return new CssFile(file, { resolved: posix.resolve(file), readText: () => text, paths: posix });
}

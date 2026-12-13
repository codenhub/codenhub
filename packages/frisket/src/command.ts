import { existsSync, readFileSync, realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { findFiles, readFiles, UnmatchedEntryError } from "@codenhub/file-scanner";

import { addBuilt, type Built, builtNotices } from "./built.ts";
import { loadPeers, type Match, matchPages, type RemovedSelector } from "./check.ts";
import {
  ask,
  checkConfig,
  Claims,
  cssOf,
  foundIn,
  HEAD,
  HEAD_BYTES,
  MIN_NODE_MAJOR,
  OWN_HEAD,
  type Shown,
  shownByKeep,
} from "./claims.ts";
import { CONFIG_FILES, configFileOf, loadConfig } from "./config.ts";
import { minify } from "./minify.ts";
import { addReads } from "./modules.ts";
import { createTemporary, replaceFile, systemReason } from "./output.ts";
import { languagesOf } from "./readers.ts";
import { fileOf, rebase } from "./rebase.ts";
import {
  assertReportReplaceable,
  collectInto,
  type DroppedSelector,
  type Report,
  reportOf,
  writeReport,
} from "./report.ts";
import { type Kept, keptLine } from "./savings.ts";
import {
  type CheckedConfig,
  type Config,
  css as stylesheet,
  loadStylesheets,
  type Source,
  stylesheetOf,
} from "./source.ts";
import { eachSelector, type Found, format, type OnDrop, parse } from "./tree.ts";
import { dropUnreferenced, kindsOf, type UnreferencedKind } from "./unreferenced.ts";
import { folderOf, watch } from "./watch.ts";
import { explain, type FileShown, parseQuery, type Query, showsUnclaimed, type SourceOutcome } from "./why.ts";

export interface CliIo {
  cwd: string;
  /** The running Node.js version, as `process.versions.node` gives it. */
  nodeVersion: string;
  stdout(line: string): void;
  stderr(line: string): void;
  /** Ends `--watch` when it aborts, as `Ctrl+C` does. */
  signal?: AbortSignal;
}

const BIN = "frisket";
/* What `chs build` of `@codenhub/styles` wrote, before this command took its
   place: the package's head, after Tailwind's banner. */
const CHS_HEAD = /^\s*(?:\/\*! tailwindcss [^*]*\*\/\s*)?\/\*! @codenhub\/styles\b/;

const USAGE = `Usage: ${BIN} build [<stylesheet.css> ...] [--content <glob> ...] [--output <file>] [options]
       ${BIN} why <query> [<stylesheet.css> ...] [--content <glob> ...] [options]
       ${BIN} check [<stylesheet.css> ...] --pages <glob> [--content <glob> ...] [options]

build writes one stylesheet from the sources a config file lists, and the
stylesheets the command names, holding only the classes the project's files
name. With a stylesheet named, the config is optional.

why reads the same inputs and writes nothing. It says where the project shows
the query, a name such as .card, table, #main, or [data-state], or a whole
quoted selector, and which rules naming it were kept or dropped, and why.

check runs the same trim without writing anything, and fails if a selector it
removes matches an element of a built page. It needs htmlparser2 and
css-select installed.

Options:
  -c, --content <glob>   Files to read for classes, relative to the current
                         directory, added to the config's content. Repeat for
                         more globs. Quote each glob.
  --pages <glob>         Built HTML pages to check, for check only. Repeat for
                         more globs. Quote each glob.
  -o, --output <file>    Stylesheet to write, in place of the config's output.
                         Parent directories are created.
  --report <file>        Also write what was removed, and why, as JSON, in
                         place of the config's report.
  --config <file>        Config file to read. Defaults to the first of
                         ${CONFIG_FILES.join(", ")}
                         in the current directory.
  --no-minify            Write readable CSS instead of minified CSS.
  --watch                Build again each time a file it read changes, until
                         Ctrl+C.
  --help                 Show this help.
  --version              Show the version.`;

interface CommandOptions {
  command: "build" | "why" | "check";
  /** What `why` asks about, or nothing for the other commands. */
  query: Query | undefined;
  /** `--pages`, the built pages `check` reads. */
  pages: string[];
  /** The stylesheets the command names, trimmed after the config's sources. */
  stylesheets: string[];
  content: string[];
  /** `--output`, which takes the place of the config's `output`. */
  output: string | undefined;
  config: string | undefined;
  /** `--report`, which takes the place of the config's `report`. */
  report: string | undefined;
  shouldMinify: boolean;
  isWatching: boolean;
}

export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parseCommandLine(argv);

    if (parsed === "help") {
      io.stdout(USAGE);
    } else if (parsed === "version") {
      io.stdout(readVersion());
    } else if (parsed.command === "check") {
      return await checkAndTell(parsed, io);
    } else if (parsed.query !== undefined) {
      for (const line of await explainQuery(parsed, parsed.query, io)) {
        io.stdout(line);
      }
    } else {
      await buildAndTell(parsed, io);
      if (parsed.isWatching) {
        await watchAndBuild(parsed, io);
      }
    }

    return 0;
  } catch (error) {
    io.stderr(`${BIN}: ${error instanceof Error ? error.message : String(error)}`);

    return 1;
  }
}

async function buildAndTell(options: CommandOptions, io: CliIo): Promise<void> {
  const { output, report, notices, kept } = await buildFile(options, io);
  const { size } = await fs.stat(output);

  for (const notice of notices) {
    io.stderr(`${BIN}: ${notice}`);
  }
  io.stdout(`${output} ${size} bytes`);
  if (report !== undefined) {
    io.stdout(`${report.file}: ${report.summary}`);
  }
  for (const each of kept) {
    io.stdout(keptLine(each, io.cwd));
  }
}

/* Builds again on each change to a file the build read, until `io.signal`
   aborts. The config was loaded by the first build, and Node.js keeps it, so
   a change to it asks for a restart. */
async function watchAndBuild(options: CommandOptions, io: CliIo): Promise<void> {
  const { config, file: configFile, label } = await configOf(options, io);
  const output = path.resolve(io.cwd, options.output ?? config.output!.trim());
  const report = options.report ?? config.report?.trim();
  const stylesheets = config.sources.flatMap((source) => stylesheetOf(source)?.file ?? []);

  io.stdout("watching for changes; press Ctrl+C to stop.");
  await watch({
    folders: [
      ...[...(config.content ?? []), ...options.content].map((entry) => folderOf(entry, io.cwd)),
      ...stylesheets.map((file) => path.dirname(file)),
    ],
    written: report === undefined ? [output] : [output, path.resolve(io.cwd, report)],
    configFile,
    signal: io.signal ?? new AbortController().signal,
    rebuild: async () => {
      try {
        await buildAndTell(options, io);
      } catch (error) {
        io.stderr(`${BIN}: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    configChanged: () => io.stderr(`${BIN}: ${label!} changed; restart the command to use it.`),
  });
}

/* The config, with a css() source after its own for each stylesheet the
   command names, and its file, which a stylesheet named makes optional. A
   stylesheet keeps the name it was given, relative to the directory css()
   resolves it against. */
async function configOf(
  options: CommandOptions,
  io: CliIo,
): Promise<{
  config: CheckedConfig;
  file: string | undefined;
  label: string | undefined;
}> {
  const named = options.stylesheets.map((file) => stylesheet(path.relative(process.cwd(), path.resolve(io.cwd, file))));
  const hasFile =
    options.config !== undefined ||
    named.length === 0 ||
    CONFIG_FILES.some((name) => existsSync(path.join(io.cwd, name)));

  if (!hasFile) {
    return { config: { sources: named }, file: undefined, label: undefined };
  }

  const other = `name it with --config, or name a stylesheet, as in ${BIN} build app.css`;
  const { file, label } = configFileOf(options.config, io.cwd, other);
  const config = await loadConfig(options.config, io.cwd, other);

  return {
    config: { ...config, sources: [...config.sources, ...named] },
    file,
    label,
  };
}

function readVersion(): string {
  return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
}

function parseCommandLine(argv: readonly string[]): CommandOptions | "help" | "version" {
  const { values, positionals, tokens } = parseFlags(argv);

  if (values.help) {
    return "help";
  }
  if (values.version) {
    return "version";
  }

  const [command, ...args] = positionals;

  if (command === undefined) {
    throw new Error(`missing command; run "${BIN} build --content <glob> --output <file>".`);
  }
  if (command !== "build" && command !== "why" && command !== "check") {
    throw new Error(`unknown command "${command}"; use "build", "why" or "check".`);
  }

  const query = command === "why" ? parseQuery(args[0]) : undefined;
  const rest = command === "why" ? args.slice(1) : args;
  /* Only a stylesheet: a glob the shell expanded after --content names other
     files, which are not sources. */
  const stylesheets = rest.filter((arg) => arg.toLowerCase().endsWith(".css"));
  const extra = rest.filter((arg) => !arg.toLowerCase().endsWith(".css"));

  if (query !== undefined && values.watch === true) {
    throw new Error(`--watch works only with build; run "${BIN} why" again after a change.`);
  }
  if (extra.length > 0) {
    throw new Error(
      `unexpected argument "${extra[0]}"; quote each --content glob so the shell does not expand it, as in --content "templates/**/*.html".`,
    );
  }

  // parseArgs keeps the last value of a flag given twice, so `-o a.css -o b.css` would write b.css alone.
  const count = (name: string) => tokens.filter((token) => token.kind === "option" && token.name === name).length;

  if (count("output") > 1) {
    throw new Error("--output is given more than once; name one stylesheet to write.");
  }
  if (count("config") > 1) {
    throw new Error("--config is given more than once; name one config file.");
  }
  if (count("report") > 1) {
    throw new Error("--report is given more than once; name one file to write.");
  }

  if (command === "check") {
    const buildOnly = ["output", "report", "watch", "no-minify"].find((name) => count(name) > 0);

    if (buildOnly !== undefined) {
      throw new Error(`--${buildOnly} is for ${BIN} build; check writes nothing.`);
    }

    const pages = values.pages ?? [];

    // A quoted variable left empty, as in `--pages "$PAGES"`, would name the working directory.
    if (pages.length === 0 || pages.some((entry) => entry.trim() === "")) {
      throw new Error(
        'missing --pages; name the HTML your build wrote, as in --pages "dist/**/*.html", after building the site.',
      );
    }

    return {
      ...BUILD_DEFAULTS,
      command,
      query: undefined,
      pages,
      stylesheets,
      content: values.content ?? [],
      config: values.config,
    };
  }
  if (count("pages") > 0) {
    throw new Error(`--pages is for ${BIN} check; run "${BIN} check --pages <glob>" after the build.`);
  }

  const report = values.report?.trim();

  if (report === "" || report === "-") {
    throw new Error("--report is not a file to write; name one, as in --report frisket-report.json.");
  }

  const output = values.output?.trim();

  if (output === "") {
    throw new Error(MISSING_OUTPUT);
  }
  if (output === "-") {
    throw new Error(
      "--output - would write a file named -; this command writes no standard output, so name a stylesheet, as in --output static/app.css.",
    );
  }

  return {
    command,
    query,
    pages: [],
    stylesheets,
    content: values.content ?? [],
    output,
    config: values.config,
    report,
    shouldMinify: !values["no-minify"],
    isWatching: values.watch === true,
  };
}

const BUILD_DEFAULTS = { output: undefined, report: undefined, shouldMinify: false, isWatching: false } as const;

const MISSING_OUTPUT =
  "missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.";

const OPTIONS = {
  content: { type: "string", short: "c", multiple: true },
  pages: { type: "string", multiple: true },
  output: { type: "string", short: "o" },
  config: { type: "string" },
  report: { type: "string" },
  "no-minify": { type: "boolean" },
  watch: { type: "boolean" },
  help: { type: "boolean" },
  version: { type: "boolean" },
} as const;

/* One of this command's own options, as `-o`, `--output`, or `--output=a.css`:
   after an option that takes a value, it is a value left out, not one that
   starts with a dash. */
function isOwnOption(arg: string): boolean {
  return Object.entries(OPTIONS).some(
    ([name, option]) =>
      arg === `--${name}` || arg.startsWith(`--${name}=`) || ("short" in option && arg === `-${option.short}`),
  );
}

function parseFlags(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      tokens: true,
      options: OPTIONS,
    });
  } catch (error) {
    // parseArgs words its errors for programmers ("To specify a positional argument starting with a '-'..."), so keep only the part naming the flag.
    const flag = error instanceof Error ? /'([^']+)'/.exec(error.message)?.[1] : undefined;

    if (flag === undefined) {
      throw error;
    }

    const code = (error as { code?: string }).code;
    // As in "To specify an option argument starting with a dash use '--output=-XYZ' or '-o-XYZ'."
    const name = (error as Error).message.includes("starting with a dash")
      ? /'(--[\w-]+)=-XYZ'/.exec((error as Error).message)?.[1]
      : undefined;

    if (name !== undefined) {
      const at = argv.findIndex((arg, index) => arg === flag && argv[index + 1]?.startsWith("-"));
      const value = at === -1 ? "<value>" : argv[at + 1];

      if (value !== undefined && isOwnOption(value)) {
        throw new Error(`option "${name}" is missing its value; run "${BIN} --help" for the options.`);
      }
      throw new Error(
        `option "${name}" is missing its value; to give it a value that starts with a dash, write ${name}=${value}.`,
      );
    }

    throw new Error(
      code === "ERR_PARSE_ARGS_UNKNOWN_OPTION"
        ? `unknown option "${flag}"; run "${BIN} --help" for the options.`
        : `option "${/--[\w-]+/.exec(flag)?.[0] ?? flag}" is missing its value or does not take one; run "${BIN} --help" for the options.`,
    );
  }
}

/** A file held in memory, for `build()` to read for classes. */
export interface BuildFile {
  /** The file's name, relative to `cwd`, whose extension picks how `text` is read. */
  readonly path: string;
  /** The file's content. */
  readonly text: string;
}

/** What `build()` takes besides the configuration. */
export interface BuildOptions {
  /** Files to read for classes, as paths or globs, added to the configuration's `content`. */
  readonly content?: readonly string[];
  /**
   * Files held in memory, read for classes beside `content`. Each `path`, relative to `cwd`, picks
   * how its `text` is read, as a file's extension does. With files, `content` may be left out.
   */
  readonly files?: readonly BuildFile[];
  /** The folder `content` and `files` are relative to. Defaults to the working directory. */
  readonly cwd?: string;
  /**
   * Where the stylesheet will be written, relative to `cwd`. It is never read for classes, and a
   * plain stylesheet's relative `@import` and `url()` paths are rewritten to reach their files from
   * it. Without it, those paths stay as each stylesheet wrote them. `build()` writes no file.
   */
  readonly output?: string;
  /**
   * Whether to minify the stylesheet with `lightningcss`, when the project has installed it, rather
   * than lay it out one declaration to a line. Defaults to `true`.
   */
  readonly minify?: boolean;
}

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
}

/**
 * Builds the stylesheet `frisket build` writes, from a configuration and the files it names, and
 * returns it rather than writing it, with what it removed: the head comment `/*! frisket *\/`, then
 * each source's CSS in the configuration's order. It writes no file, the report included. It fails
 * as the command does, on a `content` entry that matches no file or a file it cannot read.
 */
export async function build(config: Config, options: BuildOptions = {}): Promise<BuildResult> {
  const checked = checkConfig(config, "build()", "build({ sources: [...] })");
  const cwd = options.cwd ?? process.cwd();
  const output = options.output === undefined ? undefined : path.resolve(cwd, options.output);

  const { css, report, notices } = await buildCss(checked, {
    entries: [...(checked.content ?? []), ...(options.content ?? [])],
    files: checkFiles(options.files ?? []).map((file) => ({ file: path.resolve(cwd, file.path), text: file.text })),
    cwd,
    output: output === undefined ? undefined : await resolvedOutput(output),
    given: options.output,
    shouldMinify: options.minify ?? true,
    isReporting: true,
    nodeVersion: process.versions.node,
  });

  return { css, report: report!, notices };
}

/* Checked here, so a mistake reads as one rather than as a file read wrongly. */
function checkFiles(files: unknown): readonly BuildFile[] {
  if (!Array.isArray(files)) {
    throw new TypeError("build(): files is not a list of { path, text }.");
  }
  files.forEach((file: unknown, index) => {
    const { path: name, text } = (file ?? {}) as Partial<BuildFile>;

    if (typeof name !== "string" || name.trim() === "") {
      throw new TypeError(`build(): files[${index}] needs a path, the file's name, which picks how its text is read.`);
    }
    if (typeof text !== "string") {
      throw new TypeError(`build(): files[${index}] needs a text, the file's content as a string.`);
    }
  });

  return files as readonly BuildFile[];
}

async function buildFile(
  options: CommandOptions,
  io: CliIo,
): Promise<{
  output: string;
  report: { file: string; summary: string } | undefined;
  notices: readonly string[];
  kept: readonly Kept[];
}> {
  assertNodeVersion(io.nodeVersion);

  const { config } = await configOf(options, io);
  const entries = [...(config.content ?? []), ...options.content];
  const given = options.output ?? config.output?.trim();

  if (given === undefined) {
    throw new Error(MISSING_OUTPUT);
  }

  const output = path.resolve(io.cwd, given);
  const reportGiven = options.report ?? config.report?.trim();
  const reportFile = reportGiven === undefined ? undefined : path.resolve(io.cwd, reportGiven);

  if (reportFile === output) {
    throw new Error(`the report and the output are both ${given}; name another file for the report.`);
  }
  await assertReplaceable(entries, given, io.cwd, output);
  if (reportFile !== undefined) {
    await reportOrFail(reportGiven!, () => assertReportReplaceable(reportFile));
  }

  const { css, report, notices, kept } = await buildCss(config, {
    entries,
    files: [],
    cwd: io.cwd,
    output: await resolvedOutput(output),
    given,
    shouldMinify: options.shouldMinify,
    isReporting: reportFile !== undefined,
    nodeVersion: io.nodeVersion,
  });

  await writeOutput(css, output, given);
  if (reportFile === undefined || report === undefined) {
    return { output, report: undefined, notices, kept };
  }
  await reportOrFail(reportGiven!, () => writeReport(reportFile, report));

  return {
    output,
    report: { file: reportFile, summary: report.summary },
    notices,
    kept,
  };
}

/* Runs the trim in memory, then tests each selector it removed against the
   built pages, one page at a time. Exits with 1 when one matches, so CI can
   stop a deploy. */
async function checkAndTell(options: CommandOptions, io: CliIo): Promise<number> {
  assertNodeVersion(io.nodeVersion);

  const pages = findPages(options.pages, io.cwd);
  const peers = await loadPeers();
  const { config } = await configOf(options, io);
  const removed: RemovedSelector[] = [];

  await buildCss(config, {
    entries: [...(config.content ?? []), ...options.content],
    files: [],
    cwd: io.cwd,
    output: undefined,
    given: undefined,
    shouldMinify: false,
    isReporting: false,
    removed,
    nodeVersion: io.nodeVersion,
  });

  const { matches, pageCount } = matchPages(
    removed,
    (function* () {
      for (const file of pages) {
        for (const text of readFiles([file], { cwd: io.cwd, failOnUnreadable: true })) {
          yield { file: path.relative(io.cwd, file), text };
        }
      }
    })(),
    peers,
  );

  for (const match of matches) {
    io.stdout(describeMatch(match));
  }
  io.stdout(
    `Checked ${count(pageCount, "page")}: ${count(matches.length, "removed selector")} ${matches.length === 1 ? "matches" : "match"} an element.`,
  );

  return matches.length > 0 ? 1 : 0;
}

function describeMatch(match: Match & { reason?: string }): string {
  const where = `${match.selector} (${match.source})`;
  const keep = match.missing.length === 0 ? "" : ` Add to keep: ${JSON.stringify(match.missing)}`;

  if (match.reason !== undefined) {
    return `${where} cannot be checked, so it counts as a match: ${match.reason}.${keep}`;
  }

  return `${where} matches ${match.pages[0]!} (${count(match.pages.length, "page")}).${keep}`;
}

function count(n: number, one: string): string {
  return `${n} ${n === 1 ? one : `${one}s`}`;
}

/* The files the --pages entries name, each once. Every entry has to name a file. */
function findPages(entries: readonly string[], cwd: string): Set<string> {
  const pages = new Set<string>();

  for (const entry of entries) {
    try {
      for (const file of findFiles([entry], {
        cwd,
        failOnUnmatched: true,
        failOnUnreadable: true,
        skipNodeModules: true,
      })) {
        pages.add(file);
      }
    } catch (error) {
      throw error instanceof UnmatchedEntryError ? new Error(`--pages ${error.message}`) : error;
    }
  }

  return pages;
}

// Runs `step` on the report file, failing with a message that names it as given.
async function reportOrFail(given: string, step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch (error) {
    throw new Error(`cannot write --report ${given}: ${describeWriteError(error)}`, { cause: error });
  }
}

/* The output's folder as the system resolves it, as each content file is, so
   a glob that reaches the output by another spelling, such as a Windows 8.3
   short name, still leaves it out. The output itself is not followed: a link
   there is replaced, as other build tools replace one. */
async function resolvedOutput(output: string): Promise<string> {
  return path.join(await realPathOf(path.dirname(output)), path.basename(output));
}

async function buildCss(
  config: CheckedConfig,
  options: ScanOptions & {
    shouldMinify: boolean;
    /** Whether to note what is removed, for the report. */
    isReporting: boolean;
    /** Where to note each selector removed, with nesting resolved, for `check`. */
    removed?: RemovedSelector[];
  },
): Promise<{
  css: string;
  report: Report | undefined;
  notices: readonly string[];
  /** How much of each plain stylesheet the trim kept. */
  kept: readonly Kept[];
}> {
  const { output } = options;
  const notices: string[] = [];
  const { keep, classes, names, built, found, kinds } = await scanProject(config, options, undefined, (notice) =>
    notices.push(notice),
  );

  notices.push(...builtNotices(built, config.sources, classes, found.inside, options.cwd));
  const isDropping = kinds.size > 0;

  const written: string[] = [];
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
    // A plain stylesheet's relative paths, rewritten to reach the same files from the output.
    const { replaces } = source.delivery as { replaces?: readonly string[] };
    const from = replaces?.map(fileOf).find(Boolean);

    written.push(from === undefined || output === undefined ? css : rebase(css, from, output));
  }

  const unreferenced = isDropping
    ? dropUnreferenced(written, names, keep.patterns, kinds)
    : { sheets: written, dropped: [] };
  const body = unreferenced.sheets.join("");
  const kept = config.sources.flatMap((source, index) => {
    const sheet = stylesheetOf(source);

    return sheet === undefined
      ? []
      : [{ file: sheet.file, before: sheet.bytes(), after: Buffer.byteLength(unreferenced.sheets[index]!) }];
  });
  const minified = options.shouldMinify ? await minify(body) : { css: format(parse(body)), notice: undefined };

  if (minified.notice !== undefined) {
    notices.push(minified.notice);
  }

  return {
    css: `${HEAD}\n${minified.css}`,
    report: options.isReporting ? reportOf(selectors, unreferenced.dropped) : undefined,
    notices,
    kept,
  };
}

interface ScanOptions {
  entries: readonly string[];
  /** Files held in memory, read beside the entries'. */
  files: readonly { file: string; text: string }[];
  cwd: string;
  /** The output, resolved, which is never read, or nothing when there is none. */
  output: string | undefined;
  /** The output as given, for messages. */
  given: string | undefined;
  nodeVersion: string;
}

/* Loads the stylesheets and reads the project's files, telling `onFile`, when
   given, what each file showed. */
async function scanProject(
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
  const { entries, files, cwd, output, given } = options;

  assertNodeVersion(options.nodeVersion);
  await loadStylesheets(config.sources, onNotice);

  // A quoted variable left empty, as in `-c "$TEMPLATES"`, would name the working directory.
  if ((entries.length === 0 && files.length === 0) || entries.some((entry) => entry.trim() === "")) {
    throw new Error(
      'missing --content; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.',
    );
  }

  const keep = shownByKeep(config.keep ?? [], "the config");
  const kinds = kindsOf(config.dropUnreferenced);
  const claims = new Claims(config.sources, {
    isMentioning: kinds.size > 0,
    languages: languagesOf(config.languages ?? {}, "the config"),
    kept: keep.classes,
  });
  const { classes, names, built } = await findUsed(claims, contentOf(entries, files, cwd, output, given), keep, onFile);

  return { keep, classes, names, built, found: foundIn(names, keep.patterns, keep.inside), claims, kinds };
}

/* Answers `frisket why`: the same scan and trimming as a build, with what each
   file showed kept, and no stylesheet or report written. The output, when one
   is named, is left out of the files read, as a build leaves it out. */
async function explainQuery(options: CommandOptions, query: Query, io: CliIo): Promise<string[]> {
  assertNodeVersion(io.nodeVersion);

  const { config } = await configOf(options, io);
  const given = options.output ?? config.output?.trim();
  const shown: FileShown[] = [];
  // Whether the query is a class no source claims, which the scan does not look for, so each file is read for it again.
  let isUnclaimed: boolean | undefined;
  const unclaimed = (): boolean =>
    (isUnclaimed ??=
      query.kind === "name" &&
      query.name.role === "class" &&
      !config.sources.some((source) => ask(source, () => source.isClass(query.name.name))));
  const languages = languagesOf(config.languages ?? {}, "the config");
  const { classes, found, claims } = await scanProject(
    config,
    {
      entries: [...(config.content ?? []), ...options.content],
      files: [],
      cwd: io.cwd,
      output: given === undefined ? undefined : await resolvedOutput(path.resolve(io.cwd, given)),
      given,
      nodeVersion: io.nodeVersion,
    },
    async (file, text, seen) => {
      shown.push({
        file,
        shown: seen,
        showsUnclaimed: unclaimed() && (await showsUnclaimed(query, file, text, seen, languages)),
      });
    },
  );
  const sources: SourceOutcome[] = [];
  // A stylesheet as the command line or the config named it, relative to the folder the command runs in.
  const nameOf = (source: Source): string => {
    const file = stylesheetOf(source)?.file;

    return file === undefined ? source.name : path.relative(io.cwd, file).replaceAll("\\", "/");
  };

  for (const source of config.sources) {
    const dropped: DroppedSelector[] = [];
    // oxlint-disable-next-line no-await-in-loop -- one source at a time, as a build asks them
    const css = await cssOf(source, classes.get(source)!, found, undefined, collectInto(dropped, source.name));
    const kept: { selector: string; resolved: string; comment?: string }[] = [];
    const byComment = stylesheetOf(source)?.keptByComment() ?? [];

    eachSelector(parse(css), (selector, resolved) => {
      const by = byComment.find((entry) => entry.selector === selector && entry.resolved === resolved);

      kept.push({ selector, resolved, ...(by && { comment: `${by.comment} at ${nameOf(source)}:${by.line}` }) });
    });
    const importers = shown.flatMap(({ file, shown: { modules } }) => {
      const reads = modules?.get(source);

      return reads === undefined ? [] : [{ file, reads }];
    });

    sources.push({
      name: nameOf(source),
      isStylesheet: stylesheetOf(source) !== undefined,
      kept,
      dropped,
      ...(importers.length > 0 && { importers }),
    });
  }

  return explain(query, {
    cwd: io.cwd,
    files: shown,
    keep: config.keep ?? [],
    languages,
    found,
    claimants: (name) => claims.claimants(name).map(nameOf),
    sources,
  });
}

/** Told what each file a scan read showed, with its text. */
type OnFile = (file: string, text: string, shown: Shown) => void | Promise<void>;

/* The classes each source claimed in the files, and the elements, ids, and
   attributes they name. A
   file that starts with this command's head, which an earlier build wrote, or
   that a source takes for a copy of its own, names every class it holds, so it
   is not read. */
async function findUsed(
  claims: Claims,
  contents: Iterable<{ file: string; text: string }>,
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

/* Written beside the output and renamed over it, so a write that fails partway,
   on a full disk say, leaves the previous stylesheet whole rather than a
   truncated one a deploy would ship. */
async function writeOutput(css: string, output: string, given: string): Promise<void> {
  let temporary: string | undefined;

  try {
    await fs.mkdir(path.dirname(output), { recursive: true });

    const created = await createTemporary(output);

    temporary = created.path;
    try {
      await created.handle.writeFile(css);
      await keepModeOf(created.handle, output);
    } finally {
      await created.handle.close();
    }
    await replaceFile(temporary, output);
  } catch (error) {
    // Best effort, and only for a file this build created: the error worth reporting is the one above.
    if (temporary !== undefined) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
    }
    throw new Error(`cannot write --output ${given}: ${describeWriteError(error)}`, { cause: error });
  }
}

/* The stylesheet is renamed over the output, so it would come out with the mode
   of a new file: a `0640` file would come back `0644`, readable by everyone.
   The temporary file takes the permission bits of the file it replaces first.
   Windows keeps none: its mode is only the read-only attribute, which a rename
   over the file refuses. */
async function keepModeOf(handle: fs.FileHandle, target: string): Promise<void> {
  if (process.platform === "win32") {
    return;
  }

  const previous = await fs.stat(target).catch((error: unknown) => {
    if ((error as { code?: string }).code === "ENOENT") {
      return undefined;
    }
    throw error;
  });

  if (previous !== undefined) {
    await handle.chmod(previous.mode & 0o777);
  }
}

/* Node.js names the path a system call failed on, and here that is mostly the
   temporary file, a name the user never gave and cannot find afterwards. The
   message keeps Node.js's reason and code, drops the paths, and says what to do. */
function describeWriteError(error: unknown): string {
  const system = systemReason(error);

  if (system === undefined) {
    return error instanceof Error ? error.message : String(error);
  }

  const { reason, code } = system;
  let advice = "fix that, or name another file";

  if (["EACCES", "EPERM", "EROFS"].includes(code)) {
    advice = "check that you can write to it and to its folder, or name another file";
  } else if (["ENOSPC", "EDQUOT"].includes(code)) {
    advice = "free some space, or name a file on another disk";
  }

  return `${reason} (${code}); ${advice}.`;
}

/* The output is replaced whole, so a file this command did not write is
   refused rather than lost: a template named as the output by mistake, or a
   stylesheet written by hand. A file that starts with this command's head, or
   with the head `chs build` of `@codenhub/styles` wrote before it, is replaced;
   another banner or a layer order does not tell a stylesheet written by hand
   from a built one. A file of no bytes, or of whitespace alone, holds nothing
   to lose and is replaced too. What is not a file, after any link, is refused:
   renaming over a pipe, or as root over a device such as `/dev/null`, would
   replace it with the stylesheet. A file that cannot be read is refused: a
   directory can let a file be renamed over that it does not let be read. */
async function assertReplaceable(
  entries: readonly string[],
  given: string,
  cwd: string,
  output: string,
): Promise<void> {
  if (entries.some((entry) => path.relative(path.resolve(cwd, entry), output) === "")) {
    throw new Error(`--output ${given} is also a --content file; name a stylesheet to write.`);
  }

  let head: string;
  let size: number;

  try {
    const stats = await fs.stat(output);

    if (!stats.isFile()) {
      throw new NotAFileError(`--output ${given} is ${kindOf(stats)}, not a file; name a stylesheet to write.`);
    }
    if (stats.size === 0) {
      return;
    }
    size = stats.size;

    const handle = await fs.open(output);

    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);

      head = buffer.toString("utf8", 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return;
    }
    if (error instanceof NotAFileError) {
      throw error;
    }

    throw new Error(
      `cannot read --output ${given} to check it is a stylesheet this command wrote: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  // `\s` takes a byte order mark too. A head past the bytes read is not found, and the file is refused.
  if (head.trim() === "" && Buffer.byteLength(head) === size) {
    return;
  }
  if (!OWN_HEAD.test(head) && !CHS_HEAD.test(head)) {
    throw new Error(`--output ${given} holds something this command did not write; move it or name another file.`);
  }
}

class NotAFileError extends Error {}

function kindOf(stats: { isDirectory(): boolean; isFIFO(): boolean; isSocket(): boolean }): string {
  if (stats.isDirectory()) {
    return "a folder";
  }
  if (stats.isFIFO()) {
    return "a pipe";
  }

  return stats.isSocket() ? "a socket" : "a device";
}

/* Every entry has to name a file and every file has to be readable, so a build
   from missing content fails rather than writing a stylesheet without its
   classes. The output is left out: it names every class it keeps, so a glob
   that matches it would keep last build's classes. An entry is checked once
   the output is left out, so one that matched only the output fails rather
   than build from nothing. `path.relative` is empty for the same file, in the
   case Windows ignores. A wildcard stays out of `node_modules` unless the
   entry names it: a dependency's demo page would keep classes no template
   uses. */
/* The files held in memory after the content's, which is read one file at a time. */
function* contentOf(
  entries: readonly string[],
  files: readonly { file: string; text: string }[],
  cwd: string,
  output: string | undefined,
  given: string | undefined,
): Generator<{ file: string; text: string }, void, undefined> {
  yield* readContent(entries, cwd, output, given);
  yield* files;
}

function* readContent(
  entries: readonly string[],
  cwd: string,
  output: string | undefined,
  given: string | undefined,
): Generator<{ file: string; text: string }, void, undefined> {
  const files = new Set<string>();

  for (const entry of entries) {
    let matched: string[];

    try {
      matched = findFiles([entry], {
        cwd,
        failOnUnmatched: true,
        failOnUnreadable: true,
        skipNodeModules: true,
      });
    } catch (error) {
      throw error instanceof UnmatchedEntryError ? new Error(`--content ${error.message}`) : error;
    }

    const content =
      output === undefined ? matched : matched.filter((file) => path.relative(realPathSyncOf(file), output) !== "");

    if (content.length === 0) {
      throw new Error(
        `--content "${entry}" matches only --output ${given}, which is never read for classes; name the files to read.`,
      );
    }
    for (const file of content) {
      files.add(file);
    }
  }

  // One file at a time, each named, so its language picks its reader.
  for (const file of files) {
    for (const text of readFiles([file], { cwd, failOnUnreadable: true })) {
      yield { file, text };
    }
  }
}

function assertNodeVersion(nodeVersion: string): void {
  if (Number.parseInt(nodeVersion, 10) < MIN_NODE_MAJOR) {
    throw new Error(`this command needs Node.js ${MIN_NODE_MAJOR} or newer; this is Node.js ${nodeVersion}.`);
  }
}

/* The path as the system resolves it, or as given while nothing is there yet. */
async function realPathOf(file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") {
      throw error;
    }

    return file;
  }
}

/* The native resolver, as `fs.realpath` above uses: on Windows the JavaScript
   one keeps an 8.3 short name or a `subst` drive as written, so the output and
   a content file naming it compared unequal and the output was read back. */
function realPathSyncOf(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    // The read that follows reports a file it cannot reach.
    return file;
  }
}

import { existsSync, readFileSync, statSync } from "node:fs";
import * as fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  findFiles,
  isInside,
  isWalked,
  readFiles,
  readText,
  UnmatchedEntryError,
  UnreadablePathError,
  walkProject,
} from "@codenhub/file-scanner";

import { assetsFolderOf, copyAssets } from "./assets.ts";
import { loadPeers, type Match, matchPages, type RemovedSelector } from "./check.ts";
import {
  ask,
  type Candidates,
  checkConfig,
  checkContent,
  checkOptions,
  HEAD_BYTES,
  MIN_NODE_MAJOR,
  OWN_HEAD,
  shownByKeep,
} from "./claims.ts";
import { CONFIG_FILES, loadConfigs } from "./config.ts";
import { assertNoFolder, type ContentEntries, isExcluded, splitContent } from "./content.ts";
import {
  buildCss as buildFrom,
  checkFiles,
  checkOutput,
  COMPILES_NOTHING,
  type Content,
  type CopyAssets,
  type FileContent,
  type ScanOptions as CoreScanOptions,
  scanProject,
} from "./core/build.ts";
import { PREPROCESSED, STYLESHEET } from "./core/files.ts";
import { slashed } from "./core/paths.ts";
import { stylesheetsReached } from "./core/place.ts";
import { Reads } from "./core/reads.ts";
import { NODE_HOST, realPathOf, realPathsOf } from "./host.ts";
import { fileOfHref, stylesheetHrefs } from "./links.ts";
import { minify } from "./minify.ts";
import { createTemporary, replaceFile, systemReason } from "./output.ts";
import { isMarkup, languagesOf } from "./readers.ts";
import { assertReportReplaceable, type Report, writeReport } from "./report.ts";
import { type Kept, keptLine } from "./savings.ts";
import {
  type CheckedConfig,
  type Config,
  cssFile as stylesheet,
  listedStylesheets,
  type Source,
  stylesheetOf,
  unmatchedMessage,
} from "./source.ts";
import { stampOf } from "./stamp.ts";
import { eachSelector, parse } from "./tree.ts";
import { kindsOf } from "./unreferenced.ts";
import { folderOf, isSame, type Watch, watch } from "./watch.ts";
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

const USAGE = `Usage: ${BIN} build [<stylesheet.css> ...] [--content <glob> ...] [--output <file>] [options]
       ${BIN} why <query> [<stylesheet.css> ...] [--content <glob> ...] [options]
       ${BIN} check [<stylesheet.css> ...] --pages <glob> [--content <glob> ...] [options]

build writes one stylesheet from the presets and stylesheets a config file
lists, and the stylesheets the command names, holding only the classes the
project's files name. With a stylesheet named, the config is optional, and so
are its stylesheets: with none, --bundle trims each stylesheet of the project
the one named imports. With no stylesheet named and nothing in stylesheets or
presets, it builds each stylesheet the project's pages link, into the folder
--output names, at its path in the project. A config file that exports a
list of configs writes one stylesheet for each, to its own output.

why reads the same inputs and writes nothing. It says where the project shows
the query, a name such as .card, table, #main, or [data-state], or a whole
quoted selector, and which rules naming it were kept or dropped, and why.

check runs the same trim without writing anything, and fails if a selector it
removes matches an element of a built page. It needs htmlparser2 and
css-select installed.

Options:
  -c, --content <glob>   Files to read for classes, relative to the current
                         directory, besides the project's own, added to the
                         config's content. Repeat for more globs. Quote each
                         glob. A glob that starts with ! leaves out the files
                         it matches, as '!**/*.test.*'. Every file of the
                         project is read too, but what .gitignore excludes,
                         node_modules, and binary files.
  --no-scan              Read only the files --content and the config's
                         content name, not the rest of the project, as scan:
                         false in each config does.
  --keep <name>          A name to keep though no file shows it, added to the
                         config's keep: an element, .class, #id, [attribute],
                         or --property, with braces for several, as
                         '.col-{1..12}'. Repeat for more. A pattern goes in
                         the config.
  --pages <glob>         Built HTML pages to check, for check only, for each
                         config that names no pages. Repeat for more globs.
                         Quote each glob.
  -o, --output <file>    Stylesheet to write, in place of the config's output,
                         or the folder for the stylesheets the pages link.
                         Parent directories are created. Not with a list of
                         configs, each of which names its own.
  --report <file>        Also write what was removed, and why, as JSON, in
                         place of the config's report. Not with a list of
                         configs.
  --bundle               Write each file an @import reaches in its place, as
                         bundle: true in the config does, for every config.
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
  /** The stylesheets the command names, trimmed after the config's stylesheets. */
  stylesheets: string[];
  content: string[];
  /** `--output`, which takes the place of the config's `output`. */
  output: string | undefined;
  config: string | undefined;
  /** `--report`, which takes the place of the config's `report`. */
  report: string | undefined;
  /** `--keep`, added to the `keep` of each config. */
  keep: string[];
  shouldMinify: boolean;
  isWatching: boolean;
  /** `--bundle`, which turns on each config's `bundle`. */
  isBundling: boolean;
  // Off with `--no-scan`, which turns off each config's `scan`.
  isScanning: boolean;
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
      for (const line of await explainQueries(parsed, parsed.query, io)) {
        io.stdout(line);
      }
    } else if (parsed.isWatching) {
      await watchAndBuild(parsed, io);
    } else {
      await buildAndTell(parsed, await entriesOf(await configsOf(parsed, io), parsed, io), io);
    }

    return 0;
  } catch (error) {
    io.stderr(`${BIN}: ${error instanceof Error ? error.message : String(error)}`);

    return 1;
  }
}

// Builds each config, returning the files each one's bundle read, with what a watch keeps of each one's read, when it keeps one.
async function buildAndTell(
  options: CommandOptions,
  { entries, read }: Entries,
  io: CliIo,
  readsOf?: (entry: Entry) => Reads,
): Promise<(readonly string[])[]> {
  const bundled: (readonly string[])[] = [];

  for (const entry of entries) {
    // oxlint-disable-next-line no-await-in-loop -- one config at a time, so its lines stay together and a failure stops the rest
    bundled.push(await buildEntryAndTell(options, entry, io, { read, reads: readsOf?.(entry) }));
  }

  return bundled;
}

/* Builds one config, from `scan.read` when given, returning the files its
   bundle read or copied, with its stylesheets, which a config that lists no
   sources finds anew each build. */
async function buildEntryAndTell(
  options: CommandOptions,
  entry: Entry,
  io: CliIo,
  scan: Pick<ScanOptions, "read" | "reads"> = {},
): Promise<readonly string[]> {
  const { output, report, notices, kept, bundled } = await within(entry, () =>
    buildFile(optionsFor(options, entry), entry.config, io, scan),
  );
  const { size } = await fs.stat(output);

  for (const notice of notices) {
    io.stderr(`${BIN}: ${entry.label === undefined ? "" : `${entry.label}: `}${notice}`);
  }
  io.stdout(`${slashed(output, path.sep)} ${size} bytes`);
  if (report !== undefined) {
    io.stdout(`${slashed(report.file, path.sep)}: ${report.summary}`);
  }
  // Both as the system resolves them, so a stylesheet named and one the bundle found are named alike from a link.
  const root = NODE_HOST.realPath(io.cwd);

  for (const each of kept) {
    io.stdout(keptLine({ ...each, file: NODE_HOST.realPath(each.file) }, root));
  }

  return [...stylesheetFiles(entry.config), ...bundled];
}

/** A build again's line: the local time it started, how long it took, and the files that changed, relative to the project. */
function rebuiltLine(at: Date, ms: number, isBuilt: boolean, changed: readonly string[]): string {
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
  const what =
    changed.length === 0 ? "a file" : changed.length === 1 ? slashed(changed[0]!, path.sep) : `${changed.length} files`;

  return `${time} ${isBuilt ? "built again" : "failed to build again"} in ${Math.round(ms)} ms, after ${what} changed.`;
}

/* Watches the folders the build reads, then builds, then builds again on each
   change to a file the build read, until `io.signal` aborts, so a change made
   while the first build reads builds again after it. The config was loaded
   once, and Node.js keeps it, so a change to it asks for a restart. Each
   config of a list builds again only for a change in a folder it reads, one
   build at a time, the folders of the files its last bundle read included.
   The stylesheets the pages link build again together, from one read of the
   project. */
async function watchAndBuild(options: CommandOptions, io: CliIo): Promise<void> {
  const configs = await configsOf(options, io);
  const { linked, file: configFile, label } = configs;
  // A watch for each config, or one for every stylesheet the pages link, which the read finds.
  const watched = linked === undefined ? configs.entries.map(({ config }) => config) : [linked.config];
  const includes = watched.map((config) => splitContent([...(config.content ?? []), ...options.content]).include);
  let entries: readonly Entry[] = [];
  let bundled: (readonly string[])[] = [];
  let building = Promise.resolve();
  // The place of each entry a watch builds again among every entry.
  const builtBy = (index: number): number[] => (linked === undefined ? [index] : entries.map((_, each) => each));
  // The files a watch's builds read: each stylesheet, and the files its last bundle read or copied.
  const readBy = (index: number): string[] =>
    builtBy(index).flatMap((each) => [...stylesheetFiles(entries[each]!.config), ...bundled[each]!]);
  const tell = (error: unknown): void => io.stderr(`${BIN}: ${error instanceof Error ? error.message : String(error)}`);
  // What each config's last build read, by the config and its output, so a build again reads only the files changed since.
  const reads = new Map<string, Reads>();
  const readsOf = (entry: Entry): Reads => {
    const key = JSON.stringify([entry.label, entry.output ?? options.output ?? entry.config.output]);
    let kept = reads.get(key);

    if (kept === undefined) {
      kept = new Reads();
      reads.set(key, kept);
    }

    return kept;
  };
  /* The configs again, as the first build loaded them, with their stylesheets read afresh, and the project read once.
     Whether every one built. */
  const buildAgain = async (indexes: readonly number[]): Promise<boolean> => {
    let again: Entries;
    let isBuilt = true;

    try {
      again = await entriesOf(await configsOf(options, io), options, io);
    } catch (error) {
      tell(error);

      return false;
    }
    for (const index of indexes) {
      const { output } = entries[index]!;
      // A stylesheet a page links keeps its output, though a link added or removed moves it in the list.
      const entry =
        output === undefined
          ? again.entries[index]!
          : (again.entries.find((each) => each.output === output) ?? entries[index]!);

      try {
        // oxlint-disable-next-line no-await-in-loop -- one stylesheet at a time, so its lines stay together
        bundled[index] = await buildEntryAndTell(options, entry, io, { read: again.read, reads: readsOf(entry) });
      } catch (error) {
        tell(error);
        isBuilt = false;
      }
    }

    return isBuilt;
  };
  // Then says when it started, how long it took, and what changed.
  const buildAgainAndTell = async (indexes: readonly number[], changed: readonly string[]): Promise<void> => {
    const at = new Date();
    const start = performance.now();
    const isBuilt = await buildAgain(indexes);

    io.stdout(
      rebuiltLine(
        at,
        performance.now() - start,
        isBuilt,
        changed.map((file) => path.relative(io.cwd, file)),
      ),
    );
  };
  const watches: Watch[] = [];
  // Every watch, so that one that stops, or cannot start, leaves no other holding the process open.
  const closeAll = (): void => {
    for (const watching of watches) {
      watching.close();
    }
  };

  try {
    for (const index of watched.keys()) {
      watches.push(
        watch({
          // Unless scan is false, the build reads the project, so the watcher does too.
          folders: [
            ...(watched[index]!.scan === false ? [] : [io.cwd]),
            ...includes[index]!.map((entry) => folderOf(entry, io.cwd)),
          ],
          // Watched once, so a change asks for a restart once.
          configFile: index === 0 ? configFile : undefined,
          signal: io.signal ?? new AbortController().signal,
          // oxlint-disable-next-line promise/prefer-await-to-then -- a chain, so the watches build one at a time
          rebuild: (changed) => (building = building.then(() => buildAgainAndTell(builtBy(index), changed))),
          configChanged: () => io.stderr(`${BIN}: ${label!} changed; restart the command to use it.`),
        }),
      );
    }
  } catch (error) {
    closeAll();
    throw error;
  }

  try {
    const first = await entriesOf(configs, options, io);

    entries = first.entries;
    // Each stylesheet's folder, before the build reads the stylesheet, though only the read of the project found it.
    for (const [index, watching] of watches.entries()) {
      watching.add(
        builtBy(index).flatMap((each) => stylesheetFiles(entries[each]!.config).map((file) => path.dirname(file))),
      );
    }
    bundled = await buildAndTell(options, first, io, readsOf);
  } catch (error) {
    closeAll();
    throw error;
  }

  const outputs = entries.map(({ config, output }) =>
    path.resolve(io.cwd, output ?? options.output ?? config.output!.trim()),
  );
  // Every config's output and report, so that one config's write starts no build of another.
  const written = entries.flatMap(({ config }, index) => {
    const report = options.report ?? config.report?.trim();

    return [outputs[index]!, ...(report === undefined ? [] : [path.resolve(io.cwd, report)])];
  });
  // And every bundling config's copies.
  const copiedTo = entries.flatMap(({ config }, index) =>
    config.bundle === true ? [assetsFolderOf(outputs[index]!)] : [],
  );

  io.stdout("watching for changes; press Ctrl+C to stop.");
  try {
    await Promise.all(
      watches.map((watching, index) =>
        watching.run({
          read: () => readBy(index).map((file) => path.dirname(file)),
          written,
          copiedTo,
          // A file the content names is read though the walk leaves it out. The glob matcher of `!` entries tells it.
          isSkipped:
            watched[index]!.scan === false
              ? undefined
              : (file) => !isExcluded(includes[index]!, io.cwd, file) && isLeftOut(file, io.cwd, readBy(index)),
        }),
      ),
    );
  } finally {
    closeAll();
  }
}

/** One config the command builds, and its name in messages when the file exports a list. */
interface Entry {
  readonly config: CheckedConfig;
  readonly label: string | undefined;
  /** For a stylesheet a page links, where it is written, in place of `--output` and the config's. */
  readonly output?: string;
}

// The options one entry builds with: a stylesheet a page links has its own output.
function optionsFor(options: CommandOptions, entry: Entry): CommandOptions {
  return entry.output === undefined ? options : { ...options, output: entry.output };
}

// Runs `step` for one config, naming the config in its failure when the file exports a list.
async function within<T>(entry: Entry, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (entry.label === undefined) {
      throw error;
    }
    throw new Error(`${entry.label}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** The configs the command builds, as loaded, before the project is read. */
interface Configs {
  /** Each config, or none when the stylesheets to build are those the project's pages link. */
  readonly entries: readonly Entry[];
  /** With no stylesheet named and nothing in stylesheets or presets, the config whose stylesheets the pages link, and its name in messages. */
  readonly linked?: { readonly config: CheckedConfig; readonly label: string | undefined };
  readonly file: string | undefined;
  readonly label: string | undefined;
}

/** Each config to build, and the read of the project that found the stylesheets the pages link, which their builds share. */
interface Entries {
  readonly entries: readonly Entry[];
  readonly read: readonly Content[] | undefined;
}

/* The configs, and their file, which a stylesheet named makes optional. A
   single config gets a css() source after its own for each stylesheet the
   command names, keeping the name it was given, relative to the directory
   css() resolves it against. A list takes no stylesheet, --output, or
   --report, which would belong to no one of its configs. Each config keeps
   what --keep names too, after its own keep. */
async function configsOf(options: CommandOptions, io: CliIo): Promise<Configs> {
  const named = options.stylesheets.map((file) => stylesheet(path.relative(process.cwd(), path.resolve(io.cwd, file))));
  const hasFile = options.config !== undefined || CONFIG_FILES.some((name) => existsSync(path.join(io.cwd, name)));

  const keepOf = (config: CheckedConfig) => [...(config.keep ?? []), ...options.keep];
  const flagged = (config: CheckedConfig): CheckedConfig => ({
    ...config,
    ...(options.isBundling && { bundle: true }),
    ...(!options.isScanning && { scan: false }),
  });

  if (!hasFile) {
    const config = flagged({ sources: [], keep: options.keep });

    return named.length === 0
      ? { entries: [], linked: { config, label: undefined }, file: undefined, label: undefined }
      : { entries: [{ config: unsourced(config, named), label: undefined }], file: undefined, label: undefined };
  }

  const other = `name it with --config, or name a stylesheet, as in ${BIN} build app.css`;
  const loaded = await loadConfigs(options.config, io.cwd, other);
  const { isList, file, label } = loaded;
  const entries = loaded.entries.map((entry) => ({ ...entry, config: flagged(entry.config) }));

  if (isList) {
    const list = `${label} exports a list of configs, so`;

    if (options.stylesheets.length > 0) {
      throw new Error(
        `${list} ${options.stylesheets[0]!} belongs to no one config; list it in the stylesheets of the config it is for.`,
      );
    }
    for (const [flag, value] of [
      ["output", options.output],
      ["report", options.report],
    ] as const) {
      if (value !== undefined) {
        throw new Error(`${list} --${flag} names no one config's file; set ${flag} in each config instead.`);
      }
    }

    return {
      entries: entries.map((entry) => ({ ...entry, config: { ...entry.config, keep: keepOf(entry.config) } })),
      file,
      label,
    };
  }

  const config = { ...entries[0]!.config, keep: keepOf(entries[0]!.config) };

  if (config.sources.length === 0) {
    if (named.length === 0) {
      return { entries: [], linked: { config, label }, file, label };
    }

    return { entries: [{ config: unsourced(config, named), label: undefined }], file, label };
  }
  // A stylesheet the config lists already, as after the quick start's command gained a config, is trimmed once.
  const listed = new Set(stylesheetFiles(config).map(NODE_HOST.realPath));
  const added = named.filter((source) => !listed.has(NODE_HOST.realPath(stylesheetOf(source)!.file)));

  return {
    entries: [{ config: { ...config, sources: [...config.sources, ...added] }, label: undefined }],
    file,
    label,
  };
}

/* The configs to build. For one whose stylesheets the pages link, reads the
   project once, finds them in what it read, and hands that read to each one's
   build, which reads nothing again. */
async function entriesOf(configs: Configs, options: CommandOptions, io: CliIo): Promise<Entries> {
  if (configs.linked === undefined) {
    return { entries: configs.entries, read: undefined };
  }

  const { config, label } = configs.linked;
  const read = await textsOf(
    fromDisk({
      entries: [...(config.content ?? []), ...options.content],
      files: [],
      cwd: io.cwd,
      output: undefined,
      given: undefined,
      walk: walkOf(config, reportOf(options, config, io.cwd)),
      nodeVersion: io.nodeVersion,
    }).contents(),
  );
  const folder = options.output ?? config.output?.trim();
  const { found, inside } = stylesheetsLinked(config, read, io, folder);

  if (found.length === 0 && inside !== undefined) {
    throw new Error(
      `the project's pages link ${inside}, which lies inside the output folder ${folder!}; name another folder with -o.`,
    );
  }
  if (found.length === 0) {
    throw new Error(
      `${label === undefined ? "no stylesheet is named" : `${label} lists no stylesheets or presets`}, and no page of the project links one of its stylesheets; name the stylesheet to build, as in ${BIN} build src/app.css --bundle, which trims each stylesheet it imports too.`,
    );
  }
  if (folder === undefined && options.command === "build") {
    throw new Error(
      `the stylesheets the project's pages link need a folder to be written to; name it, as in ${BIN} build -o dist.`,
    );
  }

  const report = options.report === undefined ? (config.report === undefined ? undefined : "report") : "--report";

  if (report !== undefined && found.length > 1) {
    throw new Error(
      `${report} names one file, and the project's pages link ${found.length} stylesheets; name the stylesheet to build, as in ${BIN} build src/app.css --bundle.`,
    );
  }

  /* Each stylesheet a page links, built on its own into the folder the output
     names, at its path in the project. */
  return {
    entries: found.map((file) => ({
      config: unsourced(config, [stylesheet(path.relative(process.cwd(), path.resolve(io.cwd, file)))]),
      label: found.length > 1 ? file.split(path.sep).join("/") : undefined,
      output: folder === undefined ? undefined : path.join(folder, file),
    })),
    read,
  };
}

/* A config that lists no stylesheets or presets trims the stylesheets named, and, when it
   bundles, each of the project's own that they import, as the plugins do. */
function unsourced(config: CheckedConfig, stylesheets: readonly Source[]): CheckedConfig {
  const reached =
    config.bundle === true
      ? stylesheetsReached(
          stylesheets.map((source) => stylesheetOf(source)!.file),
          NODE_HOST,
        ).map((file) => stylesheet(path.relative(process.cwd(), file)))
      : [];

  return { ...config, sources: [...stylesheets, ...reached] };
}

// The file of each stylesheet a config lists.
function stylesheetFiles(config: CheckedConfig): string[] {
  return config.sources.flatMap((source) => stylesheetOf(source)?.file ?? []);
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
  const compiled = extra.find((arg) => PREPROCESSED.test(arg));

  if (compiled !== undefined) {
    throw new Error(`${compiled}: ${COMPILES_NOTHING}`);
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

  const keep = values.keep ?? [];
  // A regular expression would arrive as text, which keep reads as a name.
  const pattern = keep.find((entry) => entry.trim().startsWith("/"));

  if (pattern !== undefined) {
    throw new Error(
      `--keep ${JSON.stringify(pattern)} is a pattern, which the command line cannot give; name each class, as --keep ".modal-{open,backdrop}", or put the pattern in the config's keep, as keep: [/^modal-/].`,
    );
  }
  shownByKeep(keep, "--keep", false);

  if (command === "check") {
    const buildOnly = ["output", "report", "watch", "no-minify"].find((name) => count(name) > 0);

    if (buildOnly !== undefined) {
      throw new Error(`--${buildOnly} is for ${BIN} build; check writes nothing.`);
    }

    const pages = values.pages ?? [];

    // A quoted variable left empty, as in `--pages "$PAGES"`, would name the working directory.
    if (pages.some((entry) => entry.trim() === "")) {
      throw new Error(MISSING_PAGES);
    }

    return {
      ...BUILD_DEFAULTS,
      command,
      query: undefined,
      pages,
      stylesheets,
      content: values.content ?? [],
      config: values.config,
      keep,
      isBundling: values.bundle === true,
      isScanning: values["no-scan"] !== true,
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
    keep,
    shouldMinify: !values["no-minify"],
    isWatching: values.watch === true,
    isBundling: values.bundle === true,
    isScanning: values["no-scan"] !== true,
  };
}

const BUILD_DEFAULTS = { output: undefined, report: undefined, shouldMinify: false, isWatching: false } as const;

const MISSING_OUTPUT =
  "missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.";

const OPTIONS = {
  content: { type: "string", short: "c", multiple: true },
  keep: { type: "string", multiple: true },
  pages: { type: "string", multiple: true },
  output: { type: "string", short: "o" },
  config: { type: "string" },
  report: { type: "string" },
  bundle: { type: "boolean" },
  "no-scan": { type: "boolean" },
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
  /**
   * Files to read for classes, as paths or globs, added to the configuration's `content`, besides
   * the files under `cwd`, which are read unless the configuration sets `scan: false`.
   */
  readonly content?: readonly string[];
  /**
   * Files held in memory, read for classes beside `content` and the files under `cwd`. Each `path`,
   * relative to `cwd`, picks how its `text` is read, as a file's extension does; a file on disk at
   * the same path is read from here instead. With `scan: false`, these and `content` are all it
   * reads, and one of the two is required.
   */
  readonly files?: readonly BuildFile[];
  /**
   * The folder whose files are read, unless the configuration sets `scan: false`, and that
   * `content`, `files`, and `output` are relative to, with the configuration's `content`, `output`,
   * and each path in its `stylesheets`. A `css(file)` source still reads its
   * file from the working directory. Defaults to the working directory.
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
}

/**
 * Builds the stylesheet `frisket build` writes, from a configuration and the files it names, and
 * returns it rather than writing it, with what it removed: the head comment `/*! frisket *\/`, then
 * each preset's CSS, then each stylesheet's, in the configuration's order, a listed stylesheet or
 * preset another imports written where that import was. It writes no file, the report included.
 * It reads the files under `options.cwd` as the command does, then `content` and `files` beside
 * them, or, with `scan: false`, those two alone, and fails when neither is given. It fails as the
 * command does, on a `content` entry that matches no file or a file it cannot read.
 *
 * It reads the configuration as the command run from `options.cwd` does: each path in `stylesheets`
 * and `content` from there, and, without `options.output`, the configuration's `output`, so a
 * script can write the stylesheet it returns there.
 *
 * An option it does not take fails before any file is read, naming the option it likely meant, as
 * `build(): unknown option "minfy"; did you mean "minify"?`.
 */
export async function build(config: Config, options: BuildOptions = {}): Promise<BuildResult> {
  checkOptions(options, BUILD_OPTIONS, "build()");

  const cwd = options.cwd ?? process.cwd();
  const checked = checkConfig(config, "build()", "build({ stylesheets: [...] })", (entry, label) =>
    listedStylesheets(entry, label, cwd),
  );

  if (options.content !== undefined) {
    checkContent(options.content, "build()");
  }

  const given = checkOutput(options.output ?? checked.output?.trim());
  const output = given === undefined ? undefined : path.resolve(cwd, given);
  const entries = [...(checked.content ?? []), ...(options.content ?? [])];
  const files = checkFiles(options.files ?? []);

  if (checked.scan === false && entries.length === 0 && files.length === 0) {
    throw new Error(
      'build(): scan is false, so only content and files are read, and neither is given; pass them, as in build(config, { content: ["src/**/*.html"] }).',
    );
  }

  const { css, report, notices } = await buildCss(checked, {
    entries,
    files: files.map((file) => ({ file: path.resolve(cwd, file.path), text: file.text })),
    cwd,
    output: output === undefined ? undefined : resolvedOutput(output),
    given,
    walk: walkOf(checked, undefined),
    shouldMinify: options.minify ?? true,
    isReporting: true,
    nodeVersion: process.versions.node,
  });

  return { css, report: report!, notices };
}

async function buildFile(
  options: CommandOptions,
  config: CheckedConfig,
  io: CliIo,
  { read, reads }: Pick<ScanOptions, "read" | "reads"> = {},
): Promise<{
  output: string;
  report: { file: string; summary: string } | undefined;
  notices: readonly string[];
  kept: readonly Kept[];
  bundled: readonly string[];
}> {
  assertNodeVersion(io.nodeVersion);

  const entries = [...(config.content ?? []), ...options.content];
  const given = options.output ?? config.output?.trim();

  if (given === undefined) {
    throw new Error(MISSING_OUTPUT);
  }
  // `path.resolve` drops a trailing separator, and would write a file named after the folder.
  if (/[/\\]$/.test(given)) {
    throw new Error(notAFile(given, "a folder"));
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

  const resolved = resolvedOutput(output);
  const built = await buildCss(config, {
    entries,
    files: [],
    read,
    reads,
    cwd: io.cwd,
    output: resolved,
    given,
    walk: walkOf(config, reportFile),
    shouldMinify: options.shouldMinify,
    isReporting: reportFile !== undefined,
    isMeasuring: true,
    // The copies go first, so one that fails leaves the last stylesheet in place.
    copyAssets: (css, stylesheets) => copyAssets(css, resolved, io.cwd, stylesheets),
    nodeVersion: io.nodeVersion,
  });
  const { report, kept, notices, bundled } = built;

  await writeOutput(built.css, output, given);
  if (reportFile === undefined || report === undefined) {
    return { output, report: undefined, notices, kept, bundled };
  }
  await reportOrFail(reportGiven!, () => writeReport(reportFile, report));

  return {
    output,
    report: { file: reportFile, summary: report.summary },
    notices,
    kept,
    bundled,
  };
}

/* Runs the trim in memory, then tests each selector it removed against the
   built pages, one page at a time, for each config in turn. Exits with 1 when
   one matches, so CI can stop a deploy. */
async function checkAndTell(options: CommandOptions, io: CliIo): Promise<number> {
  assertNodeVersion(io.nodeVersion);

  const { entries, read } = await entriesOf(await configsOf(options, io), options, io);
  // Each config's own pages, or --pages for one that names none; every config needs some.
  const pagesOf = entries.map((entry) =>
    within(entry, async () => {
      const own = entry.config.pages;

      if (own === undefined && options.pages.length === 0) {
        throw new Error(MISSING_PAGES);
      }

      return own === undefined ? findPages(options.pages, io.cwd, "--pages") : findPages(own, io.cwd, "pages");
    }),
  );
  const pages = await Promise.all(pagesOf);
  const peers = await loadPeers();
  let code = 0;

  for (const [index, entry] of entries.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one config at a time, so its lines stay together
    const lines = await within(entry, () =>
      checkEntry(optionsFor(options, entry), entry.config, pages[index]!, peers, io, read),
    );

    if (lines.hasMatch) {
      code = 1;
    }
    for (const line of labelled(entry, lines.lines)) {
      io.stdout(line);
    }
  }

  return code;
}

async function checkEntry(
  options: CommandOptions,
  config: CheckedConfig,
  pages: ReadonlySet<string>,
  peers: Awaited<ReturnType<typeof loadPeers>>,
  io: CliIo,
  read: readonly Content[] | undefined,
): Promise<{ lines: string[]; hasMatch: boolean }> {
  const removed: RemovedSelector[] = [];

  await buildCss(config, {
    entries: [...(config.content ?? []), ...options.content],
    files: [],
    read,
    cwd: io.cwd,
    output: undefined,
    given: undefined,
    walk: walkOf(config, config.report === undefined ? undefined : path.resolve(io.cwd, config.report.trim())),
    shouldMinify: false,
    isReporting: false,
    removed,
    nodeVersion: io.nodeVersion,
  });

  const { matches, pageCount } = matchPages(
    uniqueRemoved(removed),
    (function* () {
      for (const file of pages) {
        for (const text of readFiles([file], { cwd: io.cwd, failOnUnreadable: true })) {
          yield { file: slashed(path.relative(io.cwd, file), path.sep), text };
        }
      }
    })(),
    peers,
  );
  const keep = [...new Set(matches.flatMap((match) => match.missing))];

  return {
    lines: [
      ...matches.map(describeMatch),
      `Checked ${count(pageCount, "page")}: ${count(matches.length, "removed selector")} ${matches.length === 1 ? "matches" : "match"} an element.`,
      ...(keep.length === 0 ? [] : [`To keep every selector above, add to keep: ${JSON.stringify(keep)}`]),
    ],
    hasMatch: matches.length > 0,
  };
}

/* Each selector once per source: a stylesheet that repeats a rule, as in each
   of its media queries, removes the same selector more than once. */
function uniqueRemoved(removed: readonly RemovedSelector[]): RemovedSelector[] {
  const seen = new Set<string>();

  return removed.filter(({ source, selector }) => {
    const key = `${source}\n${selector}`;

    if (seen.has(key)) {
      return false;
    }
    seen.add(key);

    return true;
  });
}

// The lines for one config, under its name and indented, when the file exports a list.
function labelled(entry: Entry, lines: readonly string[]): string[] {
  return entry.label === undefined ? [...lines] : [`${entry.label}:`, ...lines.map((line) => `  ${line}`)];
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

const MISSING_PAGES =
  'missing --pages; name the HTML your build wrote, as in --pages "dist/**/*.html", or list it as pages in the config, after building the site.';

/* The files the --pages entries, or a config's pages, name, each once. Every entry has to name a file. */
function findPages(entries: readonly string[], cwd: string, name: string): Set<string> {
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
      throw error instanceof UnmatchedEntryError ? new Error(`${name} ${unmatchedMessage(error)}`) : error;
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
function resolvedOutput(output: string): string {
  return path.join(realPathOf(path.dirname(output)), path.basename(output));
}

/* The shared build, reading the content from disk. */
async function buildCss(
  config: CheckedConfig,
  options: ScanOptions & {
    shouldMinify: boolean;
    /** Whether to note what is removed, for the report. */
    isReporting: boolean;
    /** Where to note each selector removed, with nesting resolved, for `check`. */
    removed?: RemovedSelector[];
    /** Whether to measure how much of each plain stylesheet the trim kept. */
    isMeasuring?: boolean;
    /** With `bundle`, copies the files the stylesheet names, before it is minified. */
    copyAssets?: CopyAssets;
  },
): Promise<{
  css: string;
  report: Report | undefined;
  notices: readonly string[];
  /** How much of each plain stylesheet the trim kept. */
  kept: readonly Kept[];
  /** Each file the bundle read, then each file it copied. */
  bundled: readonly string[];
}> {
  assertNodeVersion(options.nodeVersion);

  return buildFrom(config, {
    ...fromDisk(options),
    output: options.output,
    minify: options.shouldMinify ? minify : undefined,
    copyAssets: options.copyAssets,
    isReporting: options.isReporting,
    removed: options.removed,
    isMeasuring: options.isMeasuring,
  });
}

interface ScanOptions {
  entries: readonly string[];
  /** Files held in memory, read beside the entries'. */
  files: readonly { file: string; text: string }[];
  /** The project as one read found it, read in place of the entries and the walk, but for the output. */
  read?: readonly Content[];
  /** What the last build of the same config read, for a watch, which this build reuses and replaces. */
  reads?: Reads;
  cwd: string;
  /** The output, resolved, which is never read, or nothing when there is none. */
  output: string | undefined;
  /** The output as given, for messages. */
  given: string | undefined;
  /** How the project is read besides the entries, or nothing when `scan` is `false`. */
  walk: Walk | undefined;
  nodeVersion: string;
}

interface Walk {
  /** The report, resolved, which names every selector the build removed and so is never read. */
  readonly report: string | undefined;
  /** Whether stylesheets are read, for what they mention, as with `dropUnreferenced`. */
  readonly isMentioning: boolean;
}

function walkOf(config: CheckedConfig, report: string | undefined): Walk | undefined {
  return config.scan === false
    ? undefined
    : { report, isMentioning: kindsOf(config.dropUnreferenced ?? true).size > 0 };
}

function reportOf(options: CommandOptions, config: CheckedConfig, cwd: string): string | undefined {
  const given = options.report ?? config.report?.trim();

  return given === undefined ? undefined : path.resolve(cwd, given);
}

/* The shared scan's options for files on disk: the content entries, read one
   file at a time, then the project's other files, then the files held in memory. */
function fromDisk(options: ScanOptions): CoreScanOptions {
  const { entries, files, read, reads, cwd, output, given, walk } = options;
  // Every file of a build is resolved, each read for classes among them.
  const realPath = realPathsOf();

  return {
    cwd,
    host: { ...NODE_HOST, realPath },
    reads,
    contents: () => {
      if (read !== undefined) {
        return output === undefined ? read : read.filter(({ file }) => !isOutput(file, output));
      }

      // A quoted variable left empty, as in `-c "$TEMPLATES"`, would name the working directory.
      if (entries.some((entry) => entry.trim() === "")) {
        throw new Error(
          'missing --content; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.',
        );
      }

      const { include, exclude } = splitContent(entries);

      if (walk === undefined && include.length === 0 && files.length === 0) {
        throw new Error(
          'scan is off, so only content is read, and nothing names a file; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.',
        );
      }
      assertNoFolder(exclude, cwd);

      // Stamped only for a watch, which reuses what a file showed while its stamp holds.
      const startedAt = reads === undefined ? undefined : Date.now();

      return contentOf({ include, exclude }, files, { cwd, output, given, startedAt }, walk, realPath);
    },
  };
}

/* The stylesheets the project's pages link, when nothing names one, each by
   its path from the working directory, in order: each `<link rel="stylesheet">`
   of a file the build reads as markup, among `contents`, whose href names a
   .css file inside the working directory, outside node_modules and the output
   folder. With them, the first one passed over for lying inside the output
   folder, with `/` between its folders. */
function stylesheetsLinked(
  config: CheckedConfig,
  contents: Iterable<Content>,
  io: CliIo,
  folder: string | undefined,
): { found: string[]; inside: string | undefined } {
  const languages = languagesOf(config.languages ?? {}, "the config");
  const root = NODE_HOST.realPath(io.cwd);
  const written = folder === undefined ? undefined : NODE_HOST.realPath(path.resolve(io.cwd, folder));
  const found = new Set<string>();
  let inside: string | undefined;

  for (const { file: page, text } of contents) {
    if (!isMarkup(languages, page)) {
      continue;
    }
    for (const href of stylesheetHrefs(text)) {
      const named = fileOfHref(href, path.resolve(io.cwd, page), root);

      if (named !== undefined && /\.css$/i.test(named) && isFile(named)) {
        const file = NODE_HOST.realPath(named);
        const relative = path.relative(root, file);

        if (!isInside(root, file) || relative.split(path.sep).includes("node_modules")) {
          continue;
        }
        if (written === undefined || (file !== written && !isInside(written, file))) {
          found.add(relative);
        } else {
          inside ??= relative.split(path.sep).join("/");
        }
      }
    }
  }

  return { found: [...found].toSorted(), inside };
}

// Whether `file` is a file, and not a folder or a path that reaches nothing.
function isFile(file: string): boolean {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    // A path through a file, as `app.css/x.css`.
    return false;
  }
}

/* The project's files as the plugins read them, unless `scan` is `false`:
   every file under the working directory but what `.gitignore` leaves out,
   `node_modules`, `.git`, stylesheets, which are read only for what they
   mention, binaries, a `!` entry's files, and what the build writes. */
function* walkedContent({
  cwd,
  exclude,
  written,
  isMentioning,
  startedAt,
}: {
  cwd: string;
  exclude: readonly string[];
  written: readonly (string | undefined)[];
  isMentioning: boolean;
  startedAt: number | undefined;
}): Generator<FileContent, void, undefined> {
  const root = NODE_HOST.realPath(cwd);
  const skipped = new Set(written.flatMap((file) => (file === undefined ? [] : [NODE_HOST.realPath(file)])));
  let file = root;

  try {
    for (file of walkProject({ root, skip: new Set() })) {
      if (skipped.has(file) || (!isMentioning && STYLESHEET.test(file)) || isExcluded(exclude, root, file)) {
        continue;
      }

      const walked = file;

      // A binary file is read for nothing, checked only when the scan reads it, so a watch checks no file it kept.
      const content = onDisk(walked, startedAt, async () => {
        try {
          return await readText(walked, { skipBinary: true, skipMissing: true });
        } catch (error) {
          throw unreadableIn(root, walked, error);
        }
      });

      yield STYLESHEET.test(walked) ? { ...content, isMentionOnly: true } : content;
    }
  } catch (error) {
    throw unreadableIn(root, file, error);
  }
}

// A file the walk cannot read, or one it found and cannot read, in the command's words.
function unreadableIn(root: string, file: string, error: unknown): Error {
  const unreadable = error instanceof UnreadablePathError ? error : undefined;
  const cause = unreadable?.cause ?? error;
  const { code } = cause as { code?: unknown };

  return new Error(
    `cannot read "${slashed(path.relative(root, unreadable?.path ?? file), path.sep)}"${typeof code === "string" ? ` (${code})` : ""}; fix its permissions or ${unreadable?.isIgnoreFile === true ? "remove it" : "add it to .gitignore"}.`,
    { cause },
  );
}

// A file on disk, stamped when a watch's scan started at `startedAt`, read when the scan asks for it.
function onDisk(file: string, startedAt: number | undefined, read: FileContent["read"]): FileContent {
  return { file, stamp: startedAt === undefined ? undefined : stampOf(file, startedAt), read };
}

// The files with their text, each on disk read now, one at a time.
async function textsOf(contents: Iterable<Content | FileContent>): Promise<Content[]> {
  const read: Content[] = [];

  for (const content of contents) {
    // oxlint-disable-next-line no-await-in-loop -- one file at a time, in order
    const text = "text" in content ? content.text : await content.read();

    if (text !== undefined) {
      read.push(
        content.isMentionOnly === true
          ? { file: content.file, text, isMentionOnly: true }
          : { file: content.file, text },
      );
    }
  }

  return read;
}

/* Whether a change to `file` starts no build when the command reads the
   project: a file the walk leaves out, unless the build reads it as a
   stylesheet or a file a bundle copies, or a folder, which changes as the
   files in it do, the output's included, and whose files say so themselves. */
function isLeftOut(file: string, cwd: string, read: readonly string[]): boolean {
  const real = path.join(NODE_HOST.realPath(path.dirname(file)), path.basename(file));

  if (statSync(real, { throwIfNoEntry: false })?.isDirectory() === true) {
    return true;
  }
  if (read.some((other) => isSame(NODE_HOST.realPath(other), real))) {
    return false;
  }
  try {
    return !isWalked({ root: NODE_HOST.realPath(cwd), skip: new Set() }, real);
  } catch {
    // The build reports what it cannot read.
    return false;
  }
}

/* Answers `frisket why` for each config, under its name when the file exports a list. */
async function explainQueries(options: CommandOptions, query: Query, io: CliIo): Promise<string[]> {
  const { entries, read } = await entriesOf(await configsOf(options, io), options, io);
  const lines: string[] = [];

  for (const entry of entries) {
    const explain = () => explainQuery(optionsFor(options, entry), entry.config, query, io, read);

    // oxlint-disable-next-line no-await-in-loop -- one config at a time, as a build reads them
    lines.push(...labelled(entry, await within(entry, explain)));
  }

  return lines;
}

/* Answers `frisket why` for one config: the same scan and trimming as a build,
   with what each file showed kept, and no stylesheet or report written. The
   output, when one is named, is left out of the files read, as a build leaves
   it out. */
async function explainQuery(
  options: CommandOptions,
  config: CheckedConfig,
  query: Query,
  io: CliIo,
  read: readonly Content[] | undefined,
): Promise<string[]> {
  assertNodeVersion(io.nodeVersion);

  const given = options.output ?? config.output?.trim();
  const found: [file: string, candidates: Candidates][] = [];
  const languages = languagesOf(config.languages ?? {}, "the config");
  const engine = await scanProject(
    config,
    fromDisk({
      entries: [...(config.content ?? []), ...options.content],
      files: [],
      read,
      cwd: io.cwd,
      output: given === undefined ? undefined : resolvedOutput(path.resolve(io.cwd, given)),
      given,
      walk: walkOf(config, reportOf(options, config, io.cwd)),
      nodeVersion: io.nodeVersion,
    }),
    (file, candidates) => found.push([file, candidates]),
  );
  // Whether the query is a class no source claims, which the scan does not look for, so each file's runs of text are read for it again.
  const isUnclaimed =
    query.kind === "name" &&
    query.name.role === "class" &&
    !config.sources.some((source) => ask(source, () => source.isClass(query.name.name)));
  const shown: FileShown[] = found.map(([file, candidates]) => {
    const seen = engine.claims.shown(file, candidates);

    return { file, shown: seen, showsUnclaimed: isUnclaimed && showsUnclaimed(query, candidates, seen) };
  });
  const sources: SourceOutcome[] = [];
  // A stylesheet as the command line or the config named it, relative to the folder the command runs in.
  const nameOf = (source: Source): string => {
    const file = stylesheetOf(source)?.file;

    return file === undefined ? source.name : path.relative(io.cwd, file).replaceAll("\\", "/");
  };

  // Trimmed as a build trims them, before `dropUnreferenced`: `why` explains selectors, not what nothing reads.
  const { outputs, selectors } = await engine.emit(
    config.sources.map((source) => ({ source })),
    { isNoting: true, isDropping: false },
  );

  for (const [index, source] of config.sources.entries()) {
    const css = outputs[index]!.trimmed;
    const kept: { selector: string; resolved: string; comment?: string }[] = [];
    const byComment = stylesheetOf(source)?.keptByComment() ?? [];

    eachSelector(parse(css), (selector, full) => {
      const resolved = full.text;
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
      dropped: [...(selectors.get(source) ?? [])],
      ...(importers.length > 0 && { importers }),
    });
  }

  return explain(query, {
    cwd: io.cwd,
    files: shown,
    keep: config.keep ?? [],
    languages,
    found: engine.found(),
    claimants: (name) => engine.claims.claimants(name).map(nameOf),
    descriptions: (name) =>
      engine.claims.claimants(name).flatMap((source) => {
        const said = source.describe?.(name);

        return said === undefined ? [] : [`${nameOf(source)}: ${said}`];
      }),
    sources,
  });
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
   stylesheet written by hand. A file that starts with this command's head is
   replaced; another tool's banner or a layer order does not tell a stylesheet
   written by hand from a built one. A file of no bytes, or of whitespace
   alone, holds nothing to lose and is replaced too. What is not a file, after
   any link, is refused:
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
      throw new NotAFileError(notAFile(given, kindOf(stats)));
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
  if (!OWN_HEAD.test(head)) {
    throw new Error(`--output ${given} holds something this command did not write; move it or name another file.`);
  }
}

class NotAFileError extends Error {}

function notAFile(given: string, kind: string): string {
  return `--output ${given} is ${kind}, not a file; name a stylesheet to write.`;
}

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
/* The files the content names, read one file at a time, then the project's
   other files, then the files held in memory. Each file is read once: one held
   in memory in place of the same file on disk, one the content names as named. */
function* contentOf(
  entries: ContentEntries,
  files: readonly { file: string; text: string }[],
  read: ContentRead,
  walk: Walk | undefined,
  realPath: (file: string) => string,
): Generator<Content | FileContent, void, undefined> {
  const { cwd, output, startedAt } = read;
  const named = namedFiles(entries, read);
  const realOf = (file: string) => realPath(path.resolve(cwd, file));
  const held = new Set(files.map(({ file }) => realOf(file)));

  // One file at a time, each named, so its language picks its reader.
  for (const file of named) {
    if (held.size === 0 || !held.has(realOf(file))) {
      yield onDisk(file, startedAt, () => readText(path.resolve(cwd, file), { skipMissing: true }));
    }
  }
  if (walk !== undefined) {
    const given = new Set([...held, ...named.map(realOf)]);
    const walked = walkedContent({
      cwd,
      exclude: entries.exclude,
      written: [output, walk.report],
      isMentioning: walk.isMentioning,
      startedAt,
    });

    for (const content of walked) {
      if (!given.has(content.file)) {
        yield content;
      }
    }
  }
  yield* files;
}

// How the content is read: from where, never the output, which messages name as given, and stamped for a watch from when.
interface ContentRead {
  readonly cwd: string;
  readonly output: string | undefined;
  readonly given: string | undefined;
  readonly startedAt: number | undefined;
}

function namedFiles({ include, exclude }: ContentEntries, { cwd, output, given }: ContentRead): string[] {
  const files = new Set<string>();

  for (const entry of include) {
    let matched: string[];

    try {
      matched = findFiles([entry], {
        cwd,
        failOnUnmatched: true,
        failOnUnreadable: true,
        skipNodeModules: true,
      });
    } catch (error) {
      throw error instanceof UnmatchedEntryError ? new Error(`--content ${unmatchedMessage(error)}`) : error;
    }

    const content = output === undefined ? matched : matched.filter((file) => !isOutput(file, output));

    if (content.length === 0) {
      throw new Error(
        `--content "${entry}" matches only --output ${given}, which is never read for classes; name the files to read.`,
      );
    }

    const kept = content.filter((file) => !isExcluded(exclude, cwd, file));

    if (kept.length === 0) {
      throw new Error(`--content "${entry}" matches only files a ! entry leaves out; name the files to read.`);
    }
    for (const file of kept) {
      files.add(file);
    }
  }

  return [...files];
}

function assertNodeVersion(nodeVersion: string): void {
  if (Number.parseInt(nodeVersion, 10) < MIN_NODE_MAJOR) {
    throw new Error(`this command needs Node.js ${MIN_NODE_MAJOR} or newer; this is Node.js ${nodeVersion}.`);
  }
}

// Whether `file` is `output`, as the system resolves it. Only a file of the same name is resolved.
function isOutput(file: string, output: string): boolean {
  return (
    path.basename(file).toLowerCase() === path.basename(output).toLowerCase() &&
    path.relative(realPathOf(file), output) === ""
  );
}

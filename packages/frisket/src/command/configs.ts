import { existsSync } from "node:fs";
import path from "node:path";

import { CONFIG_FILES, loadConfigs } from "../config.ts";
import type { FileContent } from "../core/build.ts";
import { slashed } from "../core/paths.ts";
import { stylesheetsReached } from "../core/place.ts";
import type { Reads } from "../core/reads.ts";
import { NODE_HOST, realPathOf } from "../host.ts";
import { describeWriteError } from "../output.ts";
import { walkOf, reportOf, fromDisk, stylesheetsLinked } from "../project.ts";
import { type CheckedConfig, cssFile as stylesheet, type Source, stylesheetOf } from "../source.ts";
import { type CommandOptions } from "./args.ts";
import { type CliIo, BIN } from "./io.ts";

/** One config the command builds, and its name in messages when the file exports a list. */
export interface Entry {
  readonly config: CheckedConfig;
  readonly label: string | undefined;
  /** For a stylesheet a page links, where it is written, in place of `--output` and the config's. */
  readonly output?: string;
}

// The options one entry builds with: a stylesheet a page links has its own output.
export function optionsFor(options: CommandOptions, entry: Entry): CommandOptions {
  return entry.output === undefined ? options : { ...options, output: entry.output };
}

// Runs `step` for one config, naming the config in its failure when the file exports a list.
export async function within<T>(entry: Entry, step: () => Promise<T>): Promise<T> {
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
export interface Entries {
  readonly entries: readonly Entry[];
  readonly read: readonly FileContent[] | undefined;
}

/* The configs, and their file, which a stylesheet named makes optional. A
   single config gets a css() source after its own for each stylesheet the
   command names, keeping the name it was given, relative to the directory
   css() resolves it against. A list takes no stylesheet, --output, or
   --report, which would belong to no one of its configs. Each config keeps
   what --keep names too, after its own keep. */
export async function configsOf(options: CommandOptions, io: CliIo): Promise<Configs> {
  const named = options.stylesheets.map((file) => stylesheet(path.relative(process.cwd(), path.resolve(io.cwd, file))));
  const hasFile = options.config !== undefined || CONFIG_FILES.some((name) => existsSync(path.join(io.cwd, name)));

  const keepOf = (config: CheckedConfig) => [...(config.keep ?? []), ...options.keep];
  const flagged = (config: CheckedConfig): CheckedConfig => ({
    ...config,
    ...(options.isBundling && { bundle: true }),
    ...(options.isMapping && { sourceMap: true }),
    ...(!options.isScanning && { scan: false }),
  });

  if (!hasFile) {
    const config = flagged({ sources: [], keep: options.keep });

    return named.length === 0
      ? { entries: [], linked: { config, label: undefined }, file: undefined, label: undefined }
      : { entries: [{ config: unsourced(config, named), label: undefined }], file: undefined, label: undefined };
  }

  const other = `name it with --config, or name a stylesheet, as in ${BIN} build app.css`;
  const loaded = await loadConfigs(options.config, io.cwd, other, options.isMapping);
  const { isList, file, label } = loaded;
  const entries = loaded.entries.map((entry) => ({
    ...entry,
    config: flagged(fromFolder(entry.config, loaded.base, io.cwd)),
  }));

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

/* A config's paths, which start from `base`, the config file's folder, named
   from `cwd`, the folder the command runs in, as the command line's are, so
   the two can be read together. Its stylesheets are read from `base` already. */
export function fromFolder(config: CheckedConfig, base: string, cwd: string): CheckedConfig {
  const prefix = path.relative(cwd, base);

  if (prefix === "") {
    return config;
  }

  // A file, kept with a trailing separator, which names a folder and is refused as an output.
  const file = (given: string | undefined) =>
    given === undefined || path.isAbsolute(given.trim()) ? given : path.join(prefix, given.trim());
  // A glob, after the folder's path with each character a glob reads written as a set of one, as `[[]`.
  const glob = (entry: string): string => {
    if (entry.startsWith("!")) {
      return `!${glob(entry.slice(1))}`;
    }

    if (path.isAbsolute(entry)) {
      return entry;
    }

    // The leading `./` and `../` join the folder's path, which a glob may not read in its middle.
    const lead = /^(?:\.\.?[\\/])+/.exec(entry)?.[0] ?? "";
    const folder = path.join(prefix, lead);

    return folder === "."
      ? entry.slice(lead.length)
      : `${slashed(folder, path.sep).replace(/[*?[\]{}(]/g, "[$&]")}/${entry.slice(lead.length)}`;
  };

  return {
    ...config,
    ...(config.content !== undefined && { content: config.content.map(glob) }),
    ...(config.pages !== undefined && { pages: config.pages.map(glob) }),
    ...(config.output !== undefined && { output: file(config.output) }),
    ...(config.report !== undefined && { report: file(config.report) }),
  };
}

/* The configs to build. For one whose stylesheets the pages link, reads the
   project once, finds them in what it read, and hands that read to each one's
   build, which reads nothing again. */
export async function entriesOf(
  configs: Configs,
  options: CommandOptions,
  io: CliIo,
  { isCheckedPage, links }: { isCheckedPage?: (file: string) => boolean; links?: Reads<readonly string[]> } = {},
): Promise<Entries> {
  if (configs.linked === undefined) {
    return { entries: configs.entries, read: undefined };
  }

  const { config, label } = configs.linked;
  const contents = fromDisk({
    entries: [...(config.content ?? []), ...options.content],
    files: [],
    cwd: io.cwd,
    output: undefined,
    given: undefined,
    walk: walkOf(config, reportOf(options, config, io.cwd)),
    isCheckedPage,
    nodeVersion: io.nodeVersion,
  }).contents();
  const folder = options.output ?? config.output?.trim();
  const { found, inside, read } = await stylesheetsLinked(config, contents, io, folder, links);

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
  const entries = found.map((file) => ({
    config: unsourced(config, [stylesheet(path.relative(process.cwd(), path.resolve(io.cwd, file)))]),
    label: found.length > 1 ? file.split(path.sep).join("/") : undefined,
    output: folder === undefined ? undefined : path.join(folder, file),
  }));
  // Every build's output and the source map beside it, which names every class the output keeps, are read by none.
  const written = entries.flatMap(({ output }) => {
    const file = output === undefined ? undefined : resolvedOutput(path.resolve(io.cwd, output));

    return file === undefined ? [] : [file, `${file}.map`];
  });
  // By name first, so only a file that could be one is resolved.
  const isWritten = (file: string): boolean =>
    written.some(
      (each) =>
        path.basename(each).toLowerCase() === path.basename(file).toLowerCase() &&
        path.relative(each, resolvedOutput(path.resolve(io.cwd, file))) === "",
    );

  return { entries, read: read.filter(({ file }) => !isWritten(file)) };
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
export function stylesheetFiles(config: CheckedConfig): string[] {
  return config.sources.flatMap((source) => stylesheetOf(source)?.file ?? []);
}

// Runs `step` on the report file, failing with a message that names it as given.
export async function reportOrFail(given: string, step: () => Promise<void>): Promise<void> {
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
export function resolvedOutput(output: string): string {
  return path.join(realPathOf(path.dirname(output)), path.basename(output));
}

import { parseArgs } from "node:util";

import { CONFIG_FILES } from "../config.ts";
import { COMPILES_NOTHING } from "../core/build.ts";
import { PREPROCESSED } from "../core/files.ts";
import { shownByKeep } from "../core/keep.ts";
import { parseQuery, type Query } from "../why.ts";
import { BIN } from "./io.ts";

export const USAGE = `Usage: ${BIN} build [<stylesheet.css> ...] [--content <glob> ...] [--output <file>] [options]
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
  --content <glob>       Files to read for classes, relative to the current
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
                         Quote each glob. Checked pages are left out of
                         the project scan and --content.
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
  --source-map           Also write a source map beside the output, as
                         <output>.map, as sourceMap: true in the config does.
  --json                 For why and check, write the answer as one JSON
                         document on stdout, and nothing else there.
  --watch                Build again each time a file it read changes, until
                         Ctrl+C.
  --help                 Show this help.
  --version              Show the version.`;

export interface CommandOptions {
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
  /** `--json`, for `why` and `check`: the answer as one JSON document on stdout. */
  isJson: boolean;
  /** `--source-map`, which turns on each config's `sourceMap`. */
  isMapping: boolean;
}

export function parseCommandLine(argv: readonly string[]): CommandOptions | "help" | "version" {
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

  if (command === "build" && values.json === true) {
    throw new Error(
      `--json is for ${BIN} why and ${BIN} check; build prints only the files it wrote, and --report writes what it removed as JSON.`,
    );
  }
  if (query !== undefined && values["source-map"] === true) {
    throw new Error(`--source-map is for ${BIN} build; why writes nothing.`);
  }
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
    const buildOnly = ["output", "report", "watch", "no-minify", "source-map"].find((name) => count(name) > 0);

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
      isJson: values.json === true,
      isMapping: false,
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
    isJson: values.json === true,
    isMapping: values["source-map"] === true,
  };
}

const BUILD_DEFAULTS = { output: undefined, report: undefined, shouldMinify: false, isWatching: false } as const;

export const MISSING_OUTPUT =
  "missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.";

const OPTIONS = {
  content: { type: "string", multiple: true },
  keep: { type: "string", multiple: true },
  pages: { type: "string", multiple: true },
  output: { type: "string", short: "o" },
  config: { type: "string" },
  report: { type: "string" },
  bundle: { type: "boolean" },
  "no-scan": { type: "boolean" },
  "no-minify": { type: "boolean" },
  "source-map": { type: "boolean" },
  watch: { type: "boolean" },
  json: { type: "boolean" },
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
  // Before `--`, which ends the options; `-c` alone or with its value attached, as `-capp/**`.
  const options = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;

  if (options.some((arg) => arg.startsWith("-c") && !arg.startsWith("--"))) {
    throw new Error(
      "-c is not an option, since other tools read it as the config file; write --content <glob> for the files to read for classes, or --config <file> for the config file.",
    );
  }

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

export const MISSING_PAGES =
  'missing --pages; name the HTML your build wrote, as in --pages "dist/**/*.html", or list it as pages in the config, after building the site.';

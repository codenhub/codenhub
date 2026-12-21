import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

import { findFiles, UnmatchedEntryError } from "@codenhub/file-scanner";

import { GLOB_CHARACTERS, PREPROCESSED } from "./core/files.ts";
import { slashed } from "./core/paths.ts";
import { type Config, CssFile, type Source, type Stylesheet, stylesheetOf } from "./core/stylesheet.ts";
import { checkOptions } from "./core/validate.ts";
import { NODE_PATHS } from "./rebase.ts";

export { loadStylesheets, rebaseComposed, stylesheetOf } from "./core/stylesheet.ts";
export type { CheckedConfig, Config, Delivery, Source, Stylesheet } from "./core/stylesheet.ts";

/**
 * Returns `config` as given, typed as a `Config`, so an editor checks a config file and completes
 * its keys: `export default defineConfig({ stylesheets: [css("./src/app.css")] })`.
 */
export function defineConfig(config: Config): Config;
/**
 * Returns `configs` as given, each typed as a `Config`, for a config file whose entries the
 * `frisket` command builds each as its own stylesheet: `export default defineConfig([{
 * stylesheets: ["./site.css"], output: "dist/site.css" }, { stylesheets: ["./admin.css"], output:
 * "dist/admin.css" }])`. The plugins take one config.
 */
export function defineConfig(configs: readonly Config[]): readonly Config[];
export function defineConfig(config: Config | readonly Config[]): Config | readonly Config[] {
  return config;
}

/** Options for `css()`. */
export interface CssOptions {
  /** The stylesheet's text, read in place of the file, for a stylesheet held in memory. */
  readonly text?: string;
}

// Every option `css()` takes, typed by `CssOptions`, so one added there and not here fails to compile.
const CSS_OPTIONS: Readonly<Record<keyof CssOptions, true>> = { text: true };

/**
 * The source of a plain stylesheet, `file`, relative to the working directory. It claims the
 * classes the stylesheet defines and writes the rules that can match those found, with every rule
 * that names no class. It writes no variant: a class under one is claimed only when the stylesheet
 * compiles it, as `md:card` beside `card`.
 *
 * The file is read the first time it is needed, and again after the plugins see it change. The
 * command and the plugins expand each `@compose` in it from the configuration's presets and
 * stylesheets; read directly, a stylesheet that holds one fails. It composes its own classes too: for `@compose`,
 * a class is every rule of the whole file whose selector names it outside `:not()`, and every rule
 * inside an `@scope` whose root names it.
 *
 * With `options.text`, that text is the stylesheet, and the file is never read: it need not exist,
 * and still names the source, the imports it replaces, and where its relative paths start.
 *
 * A Sass, Less, or Stylus file, by its `.scss`, `.sass`, `.less`, `.styl`, or `.stylus` ending, is
 * never read either: the Vite and PostCSS plugins trim the CSS the build compiles from it, and the
 * command and `build()`, which compile nothing, refuse it. It takes no `text`, and a CSS module
 * compiled from one, as `card.module.scss`, is refused.
 *
 * An option it does not take fails, naming the option it likely meant, as
 * `css(): unknown option "txt"; did you mean "text"?`.
 */
export function css(file: string, options: CssOptions = {}): Stylesheet {
  return cssFile(file, options);
}

/**
 * {@link css}, as the engine reads it. A relative `file` is read from the working directory until
 * the configuration that lists it places it in its own folder (`CssFile.placedAt`), since `css()`
 * runs while the configuration is evaluated, before anything knows where it was loaded from.
 */
export function cssFile(file: string, options: CssOptions = {}): CssFile {
  return stylesheet(file, options, !path.isAbsolute(file));
}

/* A path from the working directory to `file` read from `base`, as messages and reports name a
   stylesheet, kept as given when `base` is the working directory. */
function fromWorkingDirectory(base: string, file: string): string {
  const resolved = path.resolve(base, file);

  return path.resolve(base) === process.cwd() ? file : path.relative(process.cwd(), resolved).replaceAll("\\", "/");
}

function stylesheet(file: string, options: CssOptions, isMovable: boolean): CssFile {
  checkOptions(options, CSS_OPTIONS, "css()");

  const placedAt = isMovable
    ? (base: string) => stylesheet(fromWorkingDirectory(base, file), options, false)
    : undefined;

  const given = options.text;

  if (given !== undefined && typeof given !== "string") {
    throw new TypeError(`css(${file}): text is not a string.`);
  }
  // Its source is never read as CSS, which its imports, variables, and nesting are not.
  if (PREPROCESSED.test(file)) {
    if (/\.module\.[^.]+$/i.test(file)) {
      throw new Error(
        `css(${file}): frisket trims a CSS module only as a .module.css file; leave this one out of stylesheets, and it ships whole.`,
      );
    }
    if (given !== undefined) {
      throw new Error(
        `css(${file}): text is CSS, so it names a .css file; the CSS of a Sass, Less, or Stylus file is the one its build compiles.`,
      );
    }

    return new CssFile(file, {
      resolved: path.resolve(file),
      readText: undefined,
      paths: NODE_PATHS,
      placedAt,
      check() {
        try {
          closeSync(openSync(path.resolve(file), "r"));
        } catch (error) {
          throw cannotRead(file, error);
        }
      },
    });
  }
  if (given !== undefined) {
    return new CssFile(file, { resolved: path.resolve(file), readText: () => given, paths: NODE_PATHS, placedAt });
  }

  const read = (): string => {
    try {
      return readFileSync(path.resolve(file), "utf8");
    } catch (error) {
      throw cannotRead(file, error);
    }
  };

  return new CssFile(file, { resolved: path.resolve(file), readText: read, paths: NODE_PATHS, check: read, placedAt });
}

/** The scanner's message for an entry that matches no file, naming the folder it was read from with `/`. */
export function unmatchedMessage({ message, cwd }: { readonly message: string; readonly cwd: string }): string {
  return message.replaceAll(cwd, slashed(cwd, path.sep));
}

/* The failure for `file`, a path in `stylesheets`, that cannot be read, which
   names the path to list when a package under node_modules holds it. */
function cannotRead(file: string, error: unknown): Error {
  const { path: named } = (error ?? {}) as { path?: unknown };
  const message = error instanceof Error ? error.message : String(error);
  // Node.js names the file in its message too, as `open 'C:\app\x.css'`.
  const reason =
    typeof named === "string" && named !== "" ? message.replaceAll(named, slashed(named, path.sep)) : message;
  const hint =
    isBare(file) && !existsSync(path.resolve(file)) && existsSync(path.resolve("node_modules", file))
      ? `; a package's stylesheet is listed by its path, as "./node_modules/${file}"`
      : "";

  return new Error(`cannot read ${slashed(file, path.sep)}${hint}: ${reason}`, { cause: error });
}

/**
 * Fails as reading it does for the first `css()` source in `sources` whose file cannot be read. A
 * `.css` file is read as its source reads it, and a Sass, Less, or Stylus one, which no source
 * reads, is opened. `css(file, { text })` and a package's source read no file, so they pass.
 */
export function assertReadable(sources: readonly Source[]): void {
  for (const source of sources) {
    stylesheetOf(source)?.check();
  }
}

/* A path that names neither a folder relative to this one nor the root, as a package's name does. */
function isBare(file: string): boolean {
  return !/^(?:\.{0,2}|node_modules)[/\\]/.test(file) && !path.isAbsolute(file);
}

/* The stylesheets a path in `stylesheets`, read from `cwd`, lists: the file it
   names, or, when it names none and holds a glob, each file the glob matches,
   in path order. A glob that matches nothing fails, as a `content` entry does.
   Each is named by its path from the working directory, as `css()` reads it. */
export function listedStylesheets(entry: string, label: string, cwd = process.cwd()): Source[] {
  const base = path.resolve(cwd);

  if (existsSync(path.resolve(base, entry)) || !GLOB_CHARACTERS.test(entry)) {
    return [stylesheet(path.isAbsolute(entry) ? entry : fromWorkingDirectory(base, entry), {}, false)];
  }

  let files: string[];

  try {
    files = findFiles([entry], {
      cwd: base,
      failOnUnmatched: true,
      failOnUnreadable: true,
      skipNodeModules: true,
    });
  } catch (error) {
    throw error instanceof UnmatchedEntryError ? new Error(`${label}: stylesheets ${unmatchedMessage(error)}`) : error;
  }

  return files
    .map((file) => path.relative(process.cwd(), file).replaceAll("\\", "/"))
    .toSorted()
    .map((file) => stylesheet(file, {}, false));
}

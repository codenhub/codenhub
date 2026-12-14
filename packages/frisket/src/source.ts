import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { findFiles, UnmatchedEntryError } from "@codenhub/file-scanner";

import { type Config, type Source, stylesheet } from "./core/stylesheet.ts";

export { loadStylesheets, rebaseComposed, stylesheetOf } from "./core/stylesheet.ts";
export type { CheckedConfig, Config, Delivery, Source } from "./core/stylesheet.ts";

/**
 * Returns `config` as given, typed as a `Config`, so an editor checks a config file and completes
 * its keys: `export default defineConfig({ sources: [css("./src/app.css")] })`.
 */
export function defineConfig(config: Config): Config {
  return config;
}

/** Options for `css()`. */
export interface CssOptions {
  /** The stylesheet's text, read in place of the file, for a stylesheet held in memory. */
  readonly text?: string;
}

/**
 * The source of a plain stylesheet, `file`, relative to the working directory. It claims the
 * classes the stylesheet defines and writes the rules that can match those found, with every rule
 * that names no class. It writes no variant: a class under one is claimed only when the stylesheet
 * compiles it, as `md:card` beside `card`.
 *
 * The file is read the first time it is needed, and again after the plugins see it change. The
 * command and the plugins expand each `@compose` in it from the configuration's sources; read
 * directly, a stylesheet that holds one fails. It composes its own classes too: for `@compose`,
 * a class is every rule of the whole file whose selector names it outside `:not()`, and every rule
 * inside an `@scope` whose root names it.
 *
 * With `options.text`, that text is the stylesheet, and the file is never read: it need not exist,
 * and still names the source, the imports it replaces, and where its relative paths start.
 */
export function css(file: string, options: CssOptions = {}): Source {
  const given = options.text;

  if (given !== undefined && typeof given !== "string") {
    throw new TypeError(`css(${file}): text is not a string.`);
  }

  return stylesheet(
    file,
    path.resolve(file),
    () => {
      if (given !== undefined) {
        return given;
      }
      try {
        return readFileSync(path.resolve(file), "utf8");
      } catch (error) {
        throw new Error(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    },
    path,
  );
}

// `(` starts every extglob, as `@codenhub/file-scanner` reads them.
const GLOB_CHARACTERS = /[*?[\]{}(]/;

/* The stylesheets a path in `sources` lists: the file it names, or, when it
   names none and holds a glob, each file the glob matches, in path order. A
   glob that matches nothing fails, as a `content` entry does. */
export function listedStylesheets(entry: string, label: string): Source[] {
  if (existsSync(path.resolve(entry)) || !GLOB_CHARACTERS.test(entry)) {
    return [css(entry)];
  }

  let files: string[];

  try {
    files = findFiles([entry], { failOnUnmatched: true, failOnUnreadable: true, skipNodeModules: true });
  } catch (error) {
    throw error instanceof UnmatchedEntryError ? new Error(`${label}: sources ${error.message}`) : error;
  }

  return files
    .map((file) => path.relative(process.cwd(), file).replaceAll("\\", "/"))
    .toSorted()
    .map((file) => css(file));
}

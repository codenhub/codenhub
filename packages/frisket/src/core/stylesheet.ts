import { readFileSync } from "node:fs";
import path from "node:path";

import { expandCompose, hasCompose } from "./compose.ts";
import { type ModuleRules, moduleRulesOf } from "./modules.ts";
import { Edits, Positions } from "./positions.ts";
import type { LanguageName, Reader } from "./readers.ts";
import {
  classesOf,
  eachKeepComment,
  type Inside,
  type Node,
  type OnDrop,
  parse,
  purgeWithin,
  serialize,
  unclosedBlockLines,
} from "./tree.ts";
import type { UnreferencedKind } from "./unreferenced.ts";

/**
 * Where a source's CSS is delivered: in place of the imports it names, or as a stylesheet of its
 * own, the module it names, beside the import `after` names.
 */
export type Delivery = { readonly replaces: readonly string[] } | { readonly module: string; readonly after: string };

/**
 * A package's code that writes the CSS for the classes a project names.
 * `frisket` reads the project's files, hands each source the words it claims, and
 * writes what the sources return; it knows nothing about any one package.
 */
export interface Source {
  /** Named in messages, as `@codenhub/icons`. */
  readonly name: string;
  /** Where its CSS is delivered. */
  readonly delivery: Delivery;
  /** Whether `word` is one of its classes, as `px-1.5` or `md:ic-heart/1.5`. */
  isClass(word: string): boolean;
  /** Whether `text`, a project file's, is a copy of a file it ships, which names every class it holds. */
  isCopy?(text: string): boolean | Promise<boolean>;
  /**
   * The CSS for `found`, the classes it claimed in the project's files. For a source that replaces
   * imports, `entry` is the one to write, and without it the stylesheet the command writes.
   */
  css(found: ReadonlySet<string>, entry?: string): string | Promise<string>;
  /**
   * The rules of `name`, one of its classes, for `@compose` in a project's stylesheet: written
   * with `&` for the class wherever it is the subject, each inside the `@layer` it belongs in.
   * `undefined` when `name` is not a class it composes, so the next source is asked.
   */
  compose?(name: string): string | undefined | Promise<string | undefined>;
}

/** What a configuration file exports, and the plugins take. */
export interface Config {
  /**
   * The inputs, in the order their CSS is written: a stylesheet's path, as `"./vendor/bootstrap.css"`,
   * which reads as `css("./vendor/bootstrap.css")`, or a package's source.
   */
  readonly sources: readonly (Source | string)[];
  /** Files to read for classes, as paths or globs. */
  readonly content?: readonly string[];
  /**
   * What to treat as found though no file shows it, each entry one element, class, id, or
   * attribute name written as in a selector: `"table"`, `".prose"`, `"#app"`, or `"[data-theme]"`,
   * or a custom property, as `"--brand"`, which `dropUnreferenced` then keeps, or a regular expression,
   * as `/^modal-/`, which keeps every element, id, attribute, custom property, keyframes, and font
   * family name it matches, and each class of a `css()` stylesheet it matches.
   * Braces give every combination, as `".btn-{primary,danger}"` or `".gap-{x,y}-{0..4}"`,
   * up to 10,000 names per entry. Each class goes to package sources too.
   * A name with `" *"` after it, as `".prose *"`, also keeps every rule in which a space or `>`
   * follows it, whatever comes after.
   */
  readonly keep?: readonly (string | RegExp)[];
  /**
   * How to read a file by the ending of its name, as `".tpl"`, in lowercase with its dot: as a
   * language `frisket` reads, named as in `"HTML"` or `"Vue"`, as `"words"`, or with a {@link Reader}
   * of your own. The longest ending that matches a file's name wins, and an ending given here takes
   * the place of the same built-in one. Its type names each built-in language, so an editor offers
   * them, and takes any other string too, which the build then refuses.
   */
  readonly languages?: Readonly<Record<string, LanguageName | "words" | (string & {}) | Reader>>;
  /**
   * Whether to drop the custom properties, `@property`, `@keyframes`, and `@font-face` rules
   * nothing reads: no CSS that stays, and no project file, stylesheets and `<style>` blocks
   * included, mentions them. `true` drops every kind, and a list drops only the kinds it names,
   * as `["keyframes", "font-face"]`. Defaults to `false`.
   */
  readonly dropUnreferenced?: boolean | readonly UnreferencedKind[];
  /**
   * A JSON file to write what the build removed to, and why: each selector dropped, with the
   * names it lacks, and what `dropUnreferenced` dropped. The command's `--report` takes its place.
   * `build()` writes no file, and returns the report instead.
   */
  readonly report?: string;
  /**
   * The stylesheet `frisket build` writes, relative to the folder it runs in, when no `--output` is given.
   * The plugins write no file, so they ignore it.
   */
  readonly output?: string;
}

/** A configuration once checked, each path in `sources` made the `css()` source it names. */
export interface CheckedConfig extends Omit<Config, "sources"> {
  readonly sources: readonly Source[];
}

/**
 * Returns `config` as given, typed as a `Config`, so an editor checks a config file and completes
 * its keys: `export default defineConfig({ sources: [css("./src/app.css")] })`.
 */
export function defineConfig(config: Config): Config {
  return config;
}

interface Stylesheet {
  readonly file: string;
  /** The classes the stylesheet defines, read the first time they are needed. */
  classes(): ReadonlySet<string>;
  /** What its rules keep as a CSS module: what each class composes, and its global classes. */
  module(): ModuleRules;
  /**
   * Reads the file again, or takes `text` in its place, as PostCSS hands the plugin the file it
   * processes, with each `@compose` in it expanded from `sources`.
   */
  load(sources: readonly Source[], onNotice?: (notice: string) => void, text?: string): Promise<void>;
  /**
   * The source's CSS for `found`, with everything inside each of `inside`'s names, telling
   * `onDrop`, when given, each selector it removes, for the report, and `edits` what it changed.
   */
  cssFor(found: ReadonlySet<string>, inside: Inside | undefined, onDrop: OnDrop | undefined, edits?: Edits): string;
  positions(): Positions;
  /** Its size in bytes before trimming, with each `@compose` expanded, to compare the trimmed copy with. */
  bytes(): number;
  /** Each selector a `frisket keep` comment keeps, as written and as it matches, with the comment and its line. */
  keptByComment(): { selector: string; resolved: string; comment: string; line: number }[];
}

// Each `css()` source's stylesheet, and how to have it read the file again; the command and the plugins use it.
const stylesheets = new WeakMap<Source, Stylesheet>();

/** The stylesheet a `css()` source reads, as an absolute path, and how to have it read the file again. */
export function stylesheetOf(source: Source): Stylesheet | undefined {
  return stylesheets.get(source);
}

// The line of `text`, counted as `unclosedBlockLines` counts it, that an offset into its expansion falls on.
function lineIn(text: string, expansion: Edits): (at: number) => number {
  const positions = new Positions(text, expansion);

  return (at) => text.slice(0, positions.original(at).offset).split(/\r\n?|\n|\f/).length;
}

/** Options for `css()`. */
export interface CssOptions {
  /** The stylesheet's text, read in place of the file, for a stylesheet held in memory. */
  readonly text?: string;
}

/** Reads each `css()` source's file again, with each `@compose` in it expanded from `sources`. */
export async function loadStylesheets(sources: readonly Source[], onNotice?: (notice: string) => void): Promise<void> {
  await Promise.all(sources.map((source) => stylesheetOf(source)?.load(sources, onNotice)));
}

/**
 * The source of a plain stylesheet, `file`, relative to the working directory. It claims the
 * classes the stylesheet defines and writes the rules that can match those found, with every rule
 * that names no class. It writes no variant: a class under one is claimed only when the stylesheet
 * compiles it, as `md:card` beside `card`.
 *
 * The file is read the first time it is needed, and again after the plugins see it change. The
 * command and the plugins expand each `@compose` in it from the configuration's sources; read
 * directly, a stylesheet that holds one fails.
 *
 * With `options.text`, that text is the stylesheet, and the file is never read: it need not exist,
 * and still names the source, the imports it replaces, and where its relative paths start.
 */
export function css(file: string, options: CssOptions = {}): Source {
  const given = options.text;

  if (given !== undefined && typeof given !== "string") {
    throw new TypeError(`css(${file}): text is not a string.`);
  }

  let tree: readonly Node[] | undefined;
  // The file as read, which a copy of it matches, and as expanded.
  let text = "";
  let expansion = new Edits();
  let classes = new Set<string>();
  let rules: ModuleRules | undefined;

  const readText = (): string => {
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
  };
  const use = (read: string, expanded: string): void => {
    text = read;
    tree = parse(expanded);
    classes = classesOf(tree);
    rules = undefined;
  };
  const read = (): readonly Node[] => {
    if (tree === undefined) {
      const read = readText();

      if (hasCompose(read)) {
        throw new Error(`${file} uses @compose, which only the frisket command and plugins expand.`);
      }
      use(read, read);
    }

    return tree!;
  };

  const source: Source = {
    name: file,
    delivery: { replaces: [file] },
    isClass(word) {
      read();

      return classes.has(word);
    },
    isCopy(content) {
      read();

      return content === text;
    },
    css(found) {
      return serialize(purgeWithin(read(), found, new Set()));
    },
  };

  stylesheets.set(source, {
    file: path.resolve(file),
    classes() {
      read();

      return classes;
    },
    module() {
      rules ??= moduleRulesOf(read());

      return rules;
    },
    positions: () => new Positions(text, expansion),
    keptByComment() {
      const kept: ReturnType<Stylesheet["keptByComment"]> = [];
      const lineOf = lineIn(text, expansion);

      eachKeepComment(read(), {
        kept: (selector, resolved, comment, at) => kept.push({ selector, resolved, comment, line: lineOf(at) }),
        unmatched() {},
      });

      return kept;
    },
    async load(sources, onNotice, given) {
      const read = given ?? readText();
      const edits = new Edits();

      // Expansion can move the opening brace or supply the missing closing brace.
      for (const line of unclosedBlockLines(read)) {
        onNotice?.(`${file}:${line}: a block opened here is never closed; frisket closed it at the end of the file.`);
      }
      use(read, await expandCompose(read, { file, sources, edits }));
      expansion = edits;

      const lineOf = lineIn(text, expansion);
      const unmatched: { comment: string; line: number }[] = [];

      eachKeepComment(tree!, {
        kept() {},
        unmatched: (comment, at) => unmatched.push({ comment, line: lineOf(at) }),
      });
      for (const { comment, line } of unmatched.toSorted((a, b) => a.line - b.line)) {
        onNotice?.(
          comment.includes("start")
            ? `${file}:${line}: ${comment} has no end; frisket kept every rule after it to the end of its block.`
            : `${file}:${line}: ${comment} has no start; frisket ignored it.`,
        );
      }
    },
    cssFor(found, inside, onDrop, edits) {
      return serialize(purgeWithin(read(), found, inside ?? new Set(), onDrop, edits));
    },
    bytes: () => Buffer.byteLength(serialize(read())),
  });

  return source;
}

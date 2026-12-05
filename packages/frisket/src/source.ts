import { readFileSync } from "node:fs";
import path from "node:path";

import { classesOf, type Node, parse, purge, serialize } from "./tree.ts";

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
}

/** What a configuration file exports, and the plugins take. */
export interface Config {
  /** The inputs, in the order their CSS is written. */
  readonly sources: readonly Source[];
  /** Files to read for classes, as paths or globs. */
  readonly content?: readonly string[];
}

// Each `css()` source's stylesheet, and how to have it read the file again; the plugins use it.
const stylesheets = new WeakMap<Source, { readonly file: string; forget(): void }>();

/** The stylesheet a `css()` source reads, as an absolute path, and how to have it read the file again. */
export function stylesheetOf(source: Source): { readonly file: string; forget(): void } | undefined {
  return stylesheets.get(source);
}

/**
 * The source of a plain stylesheet, `file`, relative to the working directory. It claims the
 * classes the stylesheet defines and writes the rules that can match those found, with every rule
 * that names no class. It writes no variant: a class under one is claimed only when the stylesheet
 * compiles it, as `md:card` beside `card`.
 *
 * The file is read the first time it is needed, and again after the plugins see it change.
 */
export function css(file: string): Source {
  let tree: readonly Node[] | undefined;
  let text = "";
  let classes = new Set<string>();

  const read = (): readonly Node[] => {
    if (tree === undefined) {
      try {
        text = readFileSync(path.resolve(file), "utf8");
      } catch (error) {
        throw new Error(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
      tree = parse(text);
      classes = classesOf(tree);
    }

    return tree;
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
      return serialize(purge(read(), found));
    },
  };

  stylesheets.set(source, {
    file: path.resolve(file),
    forget() {
      tree = undefined;
    },
  });

  return source;
}

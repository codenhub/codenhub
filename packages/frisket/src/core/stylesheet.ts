import { expandParts, hasCompose, markPlain, rulesNaming } from "../compose.ts";
import { type ModuleRules, moduleRulesOf } from "../modules.ts";
import { Edits, Positions } from "../positions.ts";
import type { LanguageName, Reader } from "../readers.ts";
import {
  classesOf,
  eachKeepComment,
  type Inside,
  locate,
  type Node,
  type OnDrop,
  parseFile,
  purgeWithin,
  serialize,
  unclosedBlockLines,
} from "../tree.ts";
import type { UnreferencedKind } from "../unreferenced.ts";
import { conflictError, formOf, variantTable } from "../variants.ts";
import type { Paths } from "./paths.ts";
import { rebase } from "./rebase.ts";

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
  /**
   * The variants a class composed in a project's stylesheet takes, as `md:btn-save`: each
   * variant's CSS by name, with `$s` for the selector and `$b` for the body, the table
   * `writeCandidate` takes. The forms are written in the table's order, its properties' order as
   * JavaScript enumerates them, which puts a name that is a whole number, as `2`, before the
   * others. A composed class written under a variant two sources give different CSS fails,
   * naming both sources.
   */
  readonly variants?: Readonly<Record<string, string>>;
}

/** What a configuration file exports, and the plugins take. A key it does not declare fails the build, naming the key. */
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
  /**
   * Whether `frisket build` writes each file an `@import` it keeps reaches, a stylesheet or a
   * package's, in the import's place, so the output imports nothing. A file `sources` does not
   * list is written whole. `--bundle` turns it on too. The plugins ignore it, since Vite and a
   * PostCSS pipeline bundle on their own. Defaults to `false`.
   */
  readonly bundle?: boolean;
  /**
   * The built pages `frisket check` reads for this config, as paths or globs relative to the folder
   * it runs in, in the place of `--pages`, which then reads for each config that names none. In a
   * list of configs, each config's pages are the ones that load its stylesheet. Everything else ignores it.
   */
  readonly pages?: readonly string[];
}

/** A configuration once checked, each path in `sources` made the `css()` source it names. */
export interface CheckedConfig extends Omit<Config, "sources"> {
  readonly sources: readonly Source[];
}

interface Stylesheet {
  readonly file: string;
  /**
   * Whether the file is Sass, Less, or Stylus, whose CSS only a plugin hands over, from the build
   * that compiles it: its text is the CSS last handed over, and empty before, and its file is never read.
   */
  readonly isCompiled: boolean;
  /** The classes the stylesheet defines, read the first time they are needed. */
  classes(): ReadonlySet<string>;
  /**
   * The words its source takes for its classes: those it defines, and each composed class under a
   * variant it cannot write. A change to its text that leaves them as they were changes no file's classes.
   */
  claimed(): ReadonlySet<string>;
  /** What its rules keep as a CSS module: what each class composes, and its global classes. */
  module(): ModuleRules;
  /**
   * Reads the file again, or takes `text` in its place, as PostCSS hands the plugin the file it
   * processes, with each `@compose` in it expanded from `sources`.
   */
  load(sources: readonly Source[], onNotice?: (notice: string) => void, text?: string): Promise<void>;
  /** Whether the file, as last read, holds `@compose`, so its expansion reads other sources. */
  composes(): boolean;
  /** The sources whose rules the last load's `@compose` copied. */
  composedFrom(): ReadonlySet<Source>;
  /** The rules the last load's `@compose` copied from other sources, as each source names paths. */
  composed(): readonly ComposedRules[];
  /**
   * The source's CSS for `found`, with everything inside each of `inside`'s names, telling
   * `onDrop`, when given, each selector it removes, for the report, and `edits` what it changed.
   */
  cssFor(found: ReadonlySet<string>, inside: Inside | undefined, onDrop: OnDrop | undefined, edits?: Edits): string;
  positions(): Positions;
  /** Its size in bytes before trimming, with each `@compose` expanded, to compare the trimmed copy with. */
  bytes(): number;
  /** Its CSS before trimming, with each `@compose` expanded, to lay out as the trimmed copy is and measure. */
  untrimmed(): string;
  /** Each selector a `frisket keep` comment keeps, as written and as it matches, with the comment and its line. */
  keptByComment(): { selector: string; resolved: string; comment: string; line: number }[];
}

/** Rules a `@compose` copied: the class it composes, the source that gave them, and the rules as that source names paths. */
export interface ComposedRules {
  readonly name: string;
  readonly source: Source;
  readonly css: string;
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

/**
 * For `expandCompose`, the rules a `css()` source gives with their relative paths rewritten to read
 * from `to`, the stylesheet expanded, when it is known. The stylesheet's own, `undefined` for a
 * source, stay as they are, in the file they came from. Each source that gives rules is added to
 * `givers`, when given.
 */
export function rebaseComposed(
  to: string | undefined,
  paths: Paths,
  givers?: Set<Source>,
): (css: string, source: Source | undefined) => string {
  return (css, source) => {
    if (source !== undefined) {
      givers?.add(source);
    }

    const from = source === undefined ? undefined : stylesheets.get(source)?.file;

    return from === undefined || to === undefined ? css : rebase(css, from, to, undefined, paths);
  };
}

/** Reads each `css()` source's file again, with each `@compose` in it expanded from `sources`. */
export async function loadStylesheets(sources: readonly Source[], onNotice?: (notice: string) => void): Promise<void> {
  await Promise.all(sources.map((source) => stylesheetOf(source)?.load(sources, onNotice)));
}

/**
 * The source of a plain stylesheet, `file`, as `css()` makes it: `resolved` is the file as the
 * build names it, beside the files it reads, as `paths` reads it, and `readText` reads its text,
 * the first time it is needed and again on each load. Without `readText`, the file is compiled
 * from Sass, Less, or Stylus, and its text is only what a load hands over.
 */
export function stylesheet(file: string, resolved: string, readText: (() => string) | undefined, paths: Paths): Source {
  let tree: readonly Node[] | undefined;
  // The tree without its composed classes under a variant, which only a page that names one keeps.
  let plain: readonly Node[] | undefined;
  // The file as read, before `@compose` is expanded, which `compose` gives the rules of.
  let original: readonly Node[] | undefined;
  // The file as read, which a copy of it matches, and as expanded.
  let text = "";
  let expansion = new Edits();
  let classes = new Set<string>();
  let rules: ModuleRules | undefined;
  /* Each composed class under a variant that cannot be written, as `md:btn-save` under a variant
     two sources give different CSS, with the error it fails with once a page names it. */
  let refused = new Map<string, Error>();
  let givers: ReadonlySet<Source> = new Set();
  let composed: readonly ComposedRules[] = [];
  // A compiled stylesheet reads again the CSS it was last handed.
  const textOf = readText ?? (() => text);

  const use = (read: string, expanded: string, forms = ""): void => {
    text = read;
    original = undefined;
    plain = parseFile(file, expanded);
    tree = forms === "" ? plain : [...plain, ...parseFile(file, forms)];
    classes = classesOf(tree);
    rules = undefined;
  };
  const assertWritable = (found: ReadonlySet<string>): void => {
    for (const word of found) {
      const error = refused.get(word);

      if (error !== undefined) {
        throw error;
      }
    }
  };
  const read = (): readonly Node[] => {
    if (tree === undefined) {
      const read = textOf();

      if (hasCompose(read)) {
        throw new Error(`${file} uses @compose, which only the frisket command and plugins expand.`);
      }
      use(read, read);
    }

    return tree!;
  };
  // A walk over the tree, where a nested selector too long fails naming the file and the line as written.
  const walk = <T>(over: () => T): T => locate(over, (at) => lineIn(text, expansion)(at), file);
  const originalNodes = (): readonly Node[] => (original ??= parseFile(file, tree === undefined ? textOf() : text));
  // `name` is the class, as `w-1/2`, which `.w-1\/2` and `.w-1\2f 2` both name.
  const rulesOf = (name: string): string | undefined => rulesNaming(originalNodes(), name);

  const source: Source = {
    name: file,
    delivery: { replaces: [file] },
    isClass(word) {
      read();

      return classes.has(word) || refused.has(word);
    },
    isCopy(content) {
      read();

      return content === text;
    },
    css(found) {
      assertWritable(found);

      return serialize(walk(() => purgeWithin(read(), found, new Set())));
    },
    /* A compiled stylesheet composes for no other: whether the build has
       compiled it when another expands depends on the order the build runs. */
    compose: (name) => (readText === undefined ? undefined : rulesOf(name)),
  };

  markPlain(source, originalNodes);

  stylesheets.set(source, {
    file: resolved,
    isCompiled: readText === undefined,
    classes() {
      read();

      return classes;
    },
    claimed() {
      read();

      return new Set([...classes, ...refused.keys()]);
    },
    module() {
      rules ??= moduleRulesOf(read());

      return rules;
    },
    positions: () => new Positions(text, expansion),
    composes: () => hasCompose(text),
    composedFrom: () => givers,
    composed: () => composed,
    keptByComment() {
      const kept: ReturnType<Stylesheet["keptByComment"]> = [];
      const lineOf = lineIn(text, expansion);

      walk(() =>
        eachKeepComment(read(), {
          kept: (selector, resolved, comment, at) => kept.push({ selector, resolved, comment, line: lineOf(at) }),
          unmatched() {},
        }),
      );

      return kept;
    },
    async load(sources, onNotice, given) {
      const read = given ?? textOf();
      const edits = new Edits();

      // Expansion can move the opening brace or supply the missing closing brace.
      for (const line of unclosedBlockLines(read)) {
        onNotice?.(`${file}:${line}: a block opened here is never closed; frisket closed it at the end of the file.`);
      }
      // Read before expanding, so a `@compose` of this file composes the file's own classes.
      original = parseFile(file, read);
      const variants = variantTable(sources);
      const unwritable = new Map<string, Error>();
      const composedFrom = new Set<Source>();
      const copied: ComposedRules[] = [];
      const toHere = rebaseComposed(resolved, paths, composedFrom);

      /* Every composed class under every variant, which the trim keeps only
         where a page names it, as it does the file's other classes. One it
         cannot write fails only then. */
      const expanded = await expandParts(read, {
        file,
        /* Its own classes come after the other sources', as an unlisted stylesheet's do, so they
           come once wherever the list puts it; a compiled one's too, though it composes for no other. */
        sources: sources.filter((other) => other !== source),
        asWritten: read,
        edits,
        rebase(css, giver, name) {
          if (giver !== undefined) {
            copied.push({ name, source: giver, css });
          }

          return toHere(css, giver);
        },
        under: (candidate) => !variants.conflicts.has(formOf(candidate, variants)![0]),
        refuse: (candidate, message) => unwritable.set(candidate, new Error(message)),
      });

      for (const [variant, conflict] of variants.conflicts) {
        for (const name of expanded.composed) {
          unwritable.set(`${variant}:${name}`, conflictError(`${variant}:${name}`, variant, conflict));
        }
      }
      use(read, expanded.css, expanded.forms);
      refused = unwritable;
      givers = composedFrom;
      composed = copied;
      expansion = edits;

      const lineOf = lineIn(text, expansion);
      const unmatched: { comment: string; line: number }[] = [];

      walk(() =>
        eachKeepComment(tree!, {
          kept() {},
          unmatched: (comment, at) => unmatched.push({ comment, line: lineOf(at) }),
        }),
      );
      for (const { comment, line } of unmatched.toSorted((a, b) => a.line - b.line)) {
        onNotice?.(
          comment.includes("start")
            ? `${file}:${line}: ${comment} has no end; frisket kept every rule after it to the end of its block.`
            : `${file}:${line}: ${comment} has no start; frisket ignored it.`,
        );
      }
    },
    cssFor(found, inside, onDrop, edits) {
      assertWritable(found);

      return serialize(walk(() => purgeWithin(read(), found, inside ?? new Set(), onDrop, edits)));
    },
    // Without the composed classes under a variant, which no copy of the file holds.
    bytes() {
      read();

      return new TextEncoder().encode(serialize(plain!)).length;
    },
    untrimmed() {
      read();

      return serialize(plain!);
    },
  });

  return source;
}

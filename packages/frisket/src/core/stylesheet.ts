import { type ModuleRules, moduleRulesOf } from "../modules.ts";
import type { LanguageName, Reader } from "../readers.ts";
import { positionsIn } from "../syntax/index.ts";
import {
  classesOf,
  eachKeepComment,
  type Inside,
  type Node,
  type OnDrop,
  parseFile,
  purgeWithin,
  serialize,
  unclosedBlockLines,
} from "../trim.ts";
import type { UnreferencedKind } from "../unreferenced.ts";
import { type Expanded, expandParts, hasCompose, rulesNaming } from "./compose.ts";
import { type Paths, slashed } from "./paths.ts";
import type { Preset } from "./preset.ts";
import { rebase } from "./rebase.ts";
import { conflictError, formOf, type VariantTable, variantTable } from "./variants.ts";

/**
 * Where a source's CSS is delivered: in place of the imports it names, or as a stylesheet of its
 * own, the module it names, beside the import `after` names.
 */
export type Delivery = { readonly replaces: readonly string[] } | { readonly module: string; readonly after: string };

/**
 * What the engine asks for the CSS of the classes a project names: a stylesheet from `css()`, or a
 * preset compiled (`preset.ts`). `frisket` reads the project's files, hands each source the words
 * it claims, and writes what the sources return; it knows nothing about any one package.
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
   * The theme values the rules `compose` gave the classes of `composed` read, as CSS, as
   * `@layer theme{:root{--brand:#0af}}`, which `@compose` writes once, before the stylesheet's
   * rules, or `""` for none.
   */
  themeOf?(composed: readonly string[]): string | Promise<string>;
  /** Whether it writes `name`, one of its classes, from CSS of its own, which `@compose` cannot take. */
  writesWhole?(name: string): boolean;
  /**
   * The variants a class composed in a project's stylesheet takes, as `md:btn-save`: each
   * variant's CSS by name, with `$s` for the selector and `$b` for the body, the table
   * `writeCandidate` takes. The forms are written in the table's order, its properties' order as
   * JavaScript enumerates them, which puts a name that is a whole number, as `2`, before the
   * others. A composed class written under a variant two sources give different CSS fails,
   * naming both sources.
   */
  readonly variants?: Readonly<Record<string, string>>;
  /** What the class `name` does, in a few words, which `frisket why` prints. */
  describe?(name: string): string | undefined;
  /** Its classes that start with `prefix`, for a "did you mean" hint after a class no source composes. */
  suggest?(prefix: string): readonly string[];
}

/** A stylesheet to trim, as `css()` returns it, for `stylesheets`. */
export interface Stylesheet {
  /** The file, as `css()` was given it, with `/` between its parts on Windows too. */
  readonly name: string;
}

/** What a configuration file exports, and the plugins take. A key it does not declare fails the build, naming the key. */
export interface Config {
  /**
   * The stylesheets to trim, in the order their CSS is written after the presets': a path, as
   * `"./vendor/bootstrap.css"`, which reads as `css("./vendor/bootstrap.css")`, a glob, which lists
   * each file it matches in path order, or the result of `css(file, { text })`. A package's source
   * goes in `presets`. With neither listing anything, the command and the plugins trim the
   * project's own stylesheets.
   */
  readonly stylesheets?: readonly (Stylesheet | string)[];
  /**
   * The packages whose CSS is written for the classes found, as `styles()` or `icons()`, in order,
   * before the stylesheets'. A preset that a listed stylesheet imports is written where the import is.
   */
  readonly presets?: readonly Preset[];
  /**
   * Files to read for classes, as paths or globs, besides the project's own files, which are read
   * unless `scan` is `false`. An entry that starts with `!` leaves out the files it matches, the
   * project's own included.
   */
  readonly content?: readonly string[];
  /**
   * Whether to read the project's own files for classes: every file under the folder the command
   * or `build()` runs from, or under Vite's root, but what `.gitignore` leaves out, `node_modules`,
   * and binary files. `false` reads only the files `content` names, which must then name some.
   * `frisket/browser` refuses it, since it reads only the files it is given. Defaults to `true`.
   */
  readonly scan?: boolean;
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
   * included, mentions them. `true` drops every kind, a list drops only the kinds it names, as
   * `["keyframes", "font-face"]`, and `false` drops none. Defaults to `true`.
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
   * package's, in the import's place, so the output imports nothing. A file neither `stylesheets`
   * nor `presets` lists is written whole. `--bundle` turns it on too. The plugins ignore it, since Vite and a
   * PostCSS pipeline bundle on their own. Defaults to `false`.
   */
  readonly bundle?: boolean;
  /**
   * Whether `frisket build` writes a source map beside the output, as `<output>.map`, which the
   * output names in a `sourceMappingURL` comment, and `build()` returns it as `map`. Each rule maps
   * to its line in the stylesheet it came from, through the trim, a bundle, `@compose`, and the
   * minify; a preset's rules, which no file wrote, map to nothing. `--source-map` turns it on too.
   * The plugins ignore it, since Vite and PostCSS write their own maps. Defaults to `false`.
   */
  readonly sourceMap?: boolean;
  /**
   * The built pages `frisket check` reads for this config, as paths or globs relative to the folder
   * it runs in, in the place of `--pages`, which then reads for each config that names none. In a
   * list of configs, each config's pages are the ones that load its stylesheet. Everything else ignores it.
   */
  readonly pages?: readonly string[];
}

/**
 * A configuration once checked: its presets, then its stylesheets, each path made the `css()`
 * source it names, as one list in the order the build writes and asks them.
 */
export interface CheckedConfig extends Omit<Config, "stylesheets" | "presets"> {
  readonly sources: readonly Source[];
}

/** Rules a `@compose` copied: the class it composes, the source that gave them, and the rules as that source names paths. */
export interface ComposedRules {
  readonly name: string;
  readonly source: Source;
  readonly css: string;
}

/** The stylesheet a `css()` source reads, as an absolute path, and how to have it read the file again. */
export function stylesheetOf(source: Source): CssFile | undefined {
  return source instanceof CssFile ? source : undefined;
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

    const from = source === undefined ? undefined : stylesheetOf(source)?.file;

    return from === undefined || to === undefined ? css : rebase(css, from, to, paths);
  };
}

/** Reads each `css()` source's file again, with each `@compose` in it expanded from `sources`. */
export async function loadStylesheets(sources: readonly Source[], onNotice?: (notice: string) => void): Promise<void> {
  await Promise.all(sources.map((source) => stylesheetOf(source)?.load(sources, onNotice)));
}

const NO_VARIANTS: VariantTable = { table: {}, conflicts: new Map() };

// What expanding `css`, which holds no `@compose`, gives.
function withoutCompose(css: string): Expanded {
  return { css, forms: "", composed: [] };
}

/** Where a plain stylesheet's text comes from, and how its paths read. */
export interface StylesheetOptions {
  /** The file as the build names it, beside the files it reads, as `paths` reads it. */
  readonly resolved: string;
  /**
   * Reads its text, the first time it is needed and again on each load. Without it, the file is
   * compiled from Sass, Less, or Stylus, and its text is only what a load hands over.
   */
  readonly readText: (() => string) | undefined;
  readonly paths: Paths;
  /** Fails as reading the file does, when it cannot be read; without it, the stylesheet reads no file. */
  readonly check?: () => unknown;
  /**
   * The same stylesheet with its relative path read from `base`, the folder of the configuration
   * that lists it; without it, the path is placed already, or absolute.
   */
  readonly placedAt?: (base: string) => CssFile;
}

/**
 * A plain stylesheet, `file`, as `css()` makes it: a source whose classes are the file's own, and
 * whose CSS is the file trimmed to the classes found. It is one of the two kinds of input the
 * engine takes, a package's `Source` the other.
 */
export class CssFile implements Source {
  readonly name: string;
  readonly delivery: Delivery;
  /** The file as the build names it, as an absolute path. */
  readonly file: string;
  /**
   * Whether the file is Sass, Less, or Stylus, whose CSS only a plugin hands over, from the build
   * that compiles it: its text is the CSS last handed over, and empty before, and its file is never read.
   */
  readonly isCompiled: boolean;
  readonly #paths: Paths;
  readonly #check: (() => unknown) | undefined;
  readonly #placedAt: ((base: string) => CssFile) | undefined;
  // A compiled stylesheet reads again the CSS it was last handed.
  readonly #textOf: () => string;
  #tree: readonly Node[] | undefined;
  // The tree without its composed classes under a variant, which only a page that names one keeps.
  #plain: readonly Node[] | undefined;
  // Its composed classes under a variant, after `#plain`.
  #forms: readonly Node[] = [];
  /* The `@layer` blocks `@compose` wrote that go when the trim empties them: each of the forms,
     and each in `#plain` whose layer an earlier block or statement names, so none moves a layer. */
  #sheds: ReadonlySet<Node> = new Set();
  // The file as read, before `@compose` is expanded, which `compose` gives the rules of.
  #original: readonly Node[] | undefined;
  // The file as read, which a copy of it matches, and where each node of the tree comes from.
  #text = "";
  #classes = new Set<string>();
  #rules: ModuleRules | undefined;
  readonly #kept = new Map<Node, { comment: string; line: number }>();
  /* Each composed class under a variant that cannot be written, as `md:btn-save` under a variant
     two sources give different CSS, with the error it fails with once a page names it. */
  #refused = new Map<string, Error>();
  #givers: ReadonlySet<Source> = new Set();
  #composed: readonly ComposedRules[] = [];
  // What the last load expanded from: its sources, their variants, the classes it composes, and the stacks it wrote.
  #sources: readonly Source[] = [];
  #variants: VariantTable = NO_VARIANTS;
  #composedNames: ReadonlySet<string> = new Set();
  #stacks: ReadonlySet<string> = new Set();

  constructor(file: string, options: StylesheetOptions) {
    // As every message and report names it, with `/` on Windows too.
    this.name = slashed(file, options.paths.sep);
    this.delivery = { replaces: [file] };
    this.file = options.resolved;
    this.isCompiled = options.readText === undefined;
    this.#paths = options.paths;
    this.#check = options.check;
    this.#placedAt = options.placedAt;
    this.#textOf = options.readText ?? (() => this.#text);
  }

  /**
   * This stylesheet as the configuration in `base` lists it: a relative path given to `css()` is
   * read from there rather than from the working directory, as every path of a configuration is.
   */
  placedAt(base: string): CssFile {
    return this.#placedAt?.(base) ?? this;
  }

  /* A `Source`'s members are the stylesheet's own properties, so a copy of
     it, as `{ ...css(file) }`, is a source that still works. */
  readonly isClass = (word: string): boolean => {
    this.#read();

    return this.#classes.has(word) || this.#refused.has(word) || this.#isStack(word);
  };

  readonly isCopy = (content: string): boolean => {
    this.#read();

    return content === this.#text;
  };

  readonly css = (found: ReadonlySet<string>): string => {
    this.#assertWritable(found);

    return serialize(this.#trimmed(found, new Set(), undefined));
  };

  /* A compiled stylesheet composes for no other: whether the build has
     compiled it when another expands depends on the order the build runs.
     `name` is the class, as `w-1/2`, which `.w-1\/2` and `.w-1\2f 2` both name. */
  readonly compose = (name: string): string | undefined =>
    this.isCompiled ? undefined : rulesNaming(this.originalNodes(), name);

  /** Fails as reading its file does, when it cannot be read; one given its text reads none. */
  check(): void {
    this.#check?.();
  }

  /** The file as read, before `@compose` is expanded, which `compose` gives the rules of. */
  originalNodes(): readonly Node[] {
    this.#original ??= parseFile(this.name, this.#tree === undefined ? this.#textOf() : this.#text);

    return this.#original;
  }

  /** The classes the stylesheet defines, read the first time they are needed. */
  classes(): ReadonlySet<string> {
    this.#read();

    return this.#classes;
  }

  /**
   * The words its source takes for its classes: those it defines, and each composed class under a
   * variant it cannot write. A change to its text that leaves them as they were changes no file's classes.
   */
  claimed(): ReadonlySet<string> {
    this.#read();

    return new Set([...this.#classes, ...this.#refused.keys()]);
  }

  /**
   * Whether it takes words {@link claimed} does not list, each a class it composes under more than
   * one variant, as `md:hover:btn-save`, so only {@link isClass} tells whether a word is its own.
   */
  takesStacks(): boolean {
    return this.#composedNames.size > 0;
  }

  /** What its rules keep as a CSS module: what each class composes, and its global classes. */
  module(): ModuleRules {
    this.#rules ??= moduleRulesOf(this.#read());

    return this.#rules;
  }

  /** The file as last read, before `@compose` is expanded, which each node of its tree maps to. */
  text(): string {
    return this.#text;
  }

  /** Whether the file, as last read, holds `@compose`, so its expansion reads other sources. */
  composes(): boolean {
    return hasCompose(this.#text);
  }

  /** The sources whose rules the last load's `@compose` copied. */
  composedFrom(): ReadonlySet<Source> {
    return this.#givers;
  }

  /** The rules the last load's `@compose` copied from other sources, as each source names paths. */
  composed(): readonly ComposedRules[] {
    return this.#composed;
  }

  // Identical selectors can have different reasons for staying, even in the same block.
  keptByComment(): ReadonlyMap<Node, { comment: string; line: number }> {
    return this.#kept;
  }

  /**
   * Reads the file again, or takes `text` in its place, as PostCSS hands the plugin the file it
   * processes, with each `@compose` in it expanded from `sources`, and each composed class under
   * the stacked variants of `stacks`, as `md:hover:btn-save`.
   */
  async load(
    sources: readonly Source[],
    onNotice?: (notice: string) => void,
    given?: string,
    stacks: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const file = this.name;
    const read = given ?? this.#textOf();
    // Read before expanding, so a `@compose` of this file composes the file's own classes.
    const original = parseFile(file, read);

    this.#original = original;
    for (const line of unclosedBlockLines(original, read)) {
      onNotice?.(`${file}:${line}: a block opened here is never closed; frisket closed it at the end of the file.`);
    }
    /* Only `@compose` reads the other sources: each of thousands of stylesheets that hold none
       would otherwise read them all, which grows with the square of their number. */
    const isComposing = hasCompose(read);
    const variants = isComposing ? variantTable(sources) : NO_VARIANTS;
    const unwritable = new Map<string, Error>();
    const composedFrom = new Set<Source>();
    const copied: ComposedRules[] = [];
    const toHere = rebaseComposed(this.file, this.#paths, composedFrom);

    /* Every composed class under every variant, which the trim keeps only
       where a page names it, as it does the file's other classes. One it
       cannot write fails only then. */
    const expanded = isComposing
      ? await expandParts(read, {
          file,
          /* Its own classes come after the other sources', as an unlisted stylesheet's do, so they
             come once wherever the list puts it; a compiled one's too, though it composes for no other. */
          sources: sources.filter((other) => other !== this),
          asWritten: read,
          rebase(css, giver, name) {
            if (giver !== undefined) {
              copied.push({ name, source: giver, css });
            }

            return toHere(css, giver);
          },
          under: (candidate) => !variants.conflicts.has(formOf(candidate, variants)!.variants[0]!),
          stacked: stacks,
          refuse: (candidate, message) => unwritable.set(candidate, new Error(message)),
        })
      : withoutCompose(read);

    for (const [variant, conflict] of variants.conflicts) {
      for (const name of expanded.composed) {
        unwritable.set(`${variant}:${name}`, conflictError(`${variant}:${name}`, variant, conflict));
      }
    }
    this.#use(read, expanded);
    this.#refused = unwritable;
    this.#givers = composedFrom;
    this.#composed = copied;
    this.#sources = sources;
    this.#variants = variants;
    this.#composedNames = new Set(expanded.composed);
    this.#stacks = stacks;

    const unmatched: { comment: string; line: number }[] = [];
    // A range can keep thousands of rules. Index lines once, counting all CSS line endings.
    let position: ReturnType<typeof positionsIn> | undefined;
    const lineOf = (at: number) => (position ??= positionsIn(read.replace(/\r(?!\n)|\f/g, "\n")))(at).line + 1;

    this.#kept.clear();
    eachKeepComment(this.#tree!, {
      block: (node, comment, at) => this.#kept.set(node, { comment, line: lineOf(at) }),
      unmatched: (comment, at) => unmatched.push({ comment, line: lineOf(at) }),
    });
    for (const { comment, line } of unmatched.toSorted((a, b) => a.line - b.line)) {
      onNotice?.(
        comment.includes("start")
          ? `${file}:${line}: ${comment} has no end; frisket kept every rule after it to the end of its block.`
          : `${file}:${line}: ${comment} has no start; frisket ignored it.`,
      );
    }
  }

  /**
   * The source's CSS for `found`, with everything inside each of `inside`'s names, telling
   * `onDrop`, when given, each selector it removes, for the report.
   */
  cssFor(found: ReadonlySet<string>, inside: Inside | undefined, onDrop: OnDrop | undefined): string {
    return serialize(this.treeFor(found, inside, onDrop));
  }

  /**
   * Expands the file again with each composed class under stacked variants in `found` it has not
   * written, as `md:hover:btn-save`, which only a page that names one gets, before it is trimmed.
   */
  async withStacks(found: ReadonlySet<string>): Promise<void> {
    const unwritten = [...found].filter((word) => this.#isStack(word) && !this.#stacks.has(word));

    if (unwritten.length > 0) {
      await this.load(this.#sources, undefined, this.#text, new Set([...this.#stacks, ...unwritten]));
    }
  }

  /** As {@link cssFor}, the tree each node of which maps to where it comes from in {@link text}. */
  treeFor(found: ReadonlySet<string>, inside: Inside | undefined, onDrop: OnDrop | undefined): readonly Node[] {
    this.#assertWritable(found);

    return this.#trimmed(found, inside ?? new Set(), onDrop);
  }

  /* The tree trimmed to `found`. A composed class under a variant no page names is no rule the
     file holds, so `onDrop` is not told of it. */
  #trimmed(found: ReadonlySet<string>, inside: Inside, onDrop: OnDrop | undefined): Node[] {
    this.#read();

    const plain = purgeWithin(this.#plain!, found, inside, onDrop, this.#sheds);

    return this.#forms.length === 0
      ? plain
      : [...plain, ...purgeWithin(this.#forms, found, inside, undefined, this.#sheds)];
  }

  /**
   * Its size in bytes before trimming, with each `@compose` expanded, to compare the trimmed copy
   * with, without the composed classes under a variant, which no copy of the file holds.
   */
  bytes(): number {
    return new TextEncoder().encode(this.untrimmed()).length;
  }

  /** Its CSS before trimming, with each `@compose` expanded, to lay out as the trimmed copy is and measure. */
  untrimmed(): string {
    this.#read();

    return serialize(this.#plain!);
  }

  #use(read: string, expanded: Expanded): void {
    const forms = expanded.formNodes ?? [];

    this.#text = read;
    this.#original = undefined;
    this.#plain = expanded.nodes ?? parseFile(this.name, expanded.css);
    this.#forms = forms;
    this.#sheds = shedding(this.#plain, expanded.composedNodes ?? [], forms);
    this.#tree = forms.length === 0 ? this.#plain : [...this.#plain, ...forms];
    this.#classes = classesOf(this.#tree);
    this.#rules = undefined;
  }

  // Whether `word` is a class this stylesheet composes under more than one variant, as `md:hover:btn-save`.
  #isStack(word: string): boolean {
    if (!this.takesStacks()) {
      return false;
    }

    const form = formOf(word, this.#variants);

    return form !== undefined && form.variants.length > 1 && this.#composedNames.has(form.name);
  }

  #assertWritable(found: ReadonlySet<string>): void {
    for (const word of found) {
      const error = this.#refused.get(word);

      if (error !== undefined) {
        throw error;
      }
    }
  }

  #read(): readonly Node[] {
    if (this.#tree === undefined) {
      const read = this.#textOf();

      if (hasCompose(read)) {
        throw new Error(`${this.name} uses @compose, which only the frisket command and plugins expand.`);
      }
      this.#use(read, withoutCompose(read));
    }

    return this.#tree!;
  }
}

const LAYER_BLOCK = /^\s*@layer\b([^{]*)$/i;
// Matched against the trimmed text: a trailing `\s*` beside `[^;{]*` backtracks on a long run of spaces.
const LAYER_STATEMENT = /^@layer\b([^;{]*);?$/i;

/* The `@layer` blocks of `composed`, nodes of `plain` that `@compose` wrote, whose layer an earlier
   block or statement of `plain` names, or that name none, and each of `forms`: a trim that empties
   one moves no layer, which takes its place where the stylesheet first names it. */
function shedding(plain: readonly Node[], composed: readonly Node[], forms: readonly Node[]): Set<Node> {
  const sheds = new Set<Node>(forms);
  const isComposed = new Set(composed);
  const named = new Set<string>();

  for (const node of plain) {
    if (node.kind === "group") {
      const layer = LAYER_BLOCK.exec(node.prelude)?.[1]?.trim();

      if (layer !== undefined) {
        if (isComposed.has(node) && (layer === "" || named.has(layer))) {
          sheds.add(node);
        }
        named.add(layer);
      }
    } else if (node.kind === "statement") {
      for (const layer of LAYER_STATEMENT.exec(node.text.trim())?.[1]?.split(",") ?? []) {
        named.add(layer.trim());
      }
    }
  }

  return sheds;
}

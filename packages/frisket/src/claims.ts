import { findTokenClasses, tokensOf } from "./classes.ts";
import { addBuilt, type Built } from "./core/built.ts";
import type { Paths } from "./core/paths.ts";
import { type Preset, presetSource } from "./core/preset.ts";
import { REPORT_HEAD } from "./core/report.ts";
import { type CheckedConfig, type Config, type Source, stylesheetOf } from "./core/stylesheet.ts";
import { addReads, camelCaseOf, isModuleFile, type ModuleReads, readImports } from "./modules.ts";
import { type LanguageTable, languagesOf, readWith } from "./readers.ts";
import { type Found, type Inside, NestingError, unescapeIdent } from "./tree.ts";
import { MentionIndex, type Mentioned, Mentions, UNREFERENCED_KINDS } from "./unreferenced.ts";
import { formOf, type VariantTable, variantTable } from "./variants.ts";

/** What every stylesheet the command writes starts with. */
export const HEAD = "/*! frisket */";
/** How much of a file is read to tell whether this package wrote it. */
export const HEAD_BYTES = 1024;
/** A file the command wrote, which names every class an earlier build kept. */
export const OWN_HEAD = /^\s*\/\*! frisket[\s*]/;

// Whether `text` is a stylesheet or report this package wrote.
function isOwnOutput(text: string): boolean {
  const head = text.slice(0, HEAD_BYTES);

  return OWN_HEAD.test(head) || REPORT_HEAD.test(head);
}

/**
 * What a project file shows: the classes sources claimed in it, and the elements, ids, and
 * attributes it names, each marked with its role, as `<table`, `#main`, and `[data-state`.
 */
export interface Shown {
  readonly classes: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
  /** The `keep` patterns, which keep each name they match, in any role; a file shows none. */
  readonly patterns: readonly RegExp[];
  /** The names `keep` keeps everything inside of, as `.prose *`; a file shows none. */
  readonly inside?: Inside;
  /** The start of each class name the file builds at runtime, as `size-` in `` `size-${size}` ``. */
  readonly prefixes?: ReadonlySet<string>;
  /** What the file reads from each CSS module it imports, by the module's source. */
  readonly modules?: ReadonlyMap<Source, ModuleReads>;
}

/** What the project's files read from each CSS module they import, by the module's source. */
export type ModuleUses = ReadonlyMap<Source, ModuleReads>;

/* What a project file shows before any source is asked about a word, so it
   holds while the file is unchanged, whatever the stylesheets come to define:
   each run of text in the class role, which claiming reads whole or by its
   parts, and the names it shows in the other roles, marked as `Shown` marks
   them, and what it mentions for `dropUnreferenced`, read when asked. */
export interface Candidates {
  readonly tokens: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
  readonly mentions?: Mentions;
  readonly prefixes?: ReadonlySet<string>;
  // What it reads from each listed CSS module it imports, by the specifier that names the module.
  readonly imports?: ReadonlyMap<string, ModuleReads>;
}

export const NO_CANDIDATES: Candidates = { tokens: new Set(), names: new Set() };

/** What the project's files show, `keep`'s classes and names among them, as a scan finds it. */
export interface Usage {
  readonly classes: ReadonlySet<string>;
  /** The elements, ids, and attributes, marked as `Shown` marks them. */
  readonly names: ReadonlySet<string>;
  /** What the files mention for `dropUnreferenced`, besides `names`, or nothing when `names` holds it. */
  readonly mentioned?: Mentioned;
  readonly modules: ModuleUses;
  readonly built: Built;
}

// A listed CSS module: its source, its file as the system resolves it, and its file name.
interface ListedModule {
  readonly source: Source;
  readonly file: string;
  readonly name: string;
}

export const NOTHING: Shown = { classes: new Set(), names: new Set(), patterns: [] };
/** The lowest Node.js line the command and the plugins run on, as `engines.node` states it. */
export const MIN_NODE_MAJOR = 24;

/* Which sources claim each word a project's files hold, asked of every source
   once, and what a file shows before they are asked. A run of class-role text
   no source claims is read again by its parts, which `findTokenClasses` does,
   once per run however many files hold it, and a word two sources claim goes
   to both. */
export class Claims {
  readonly sources: readonly Source[];
  readonly #claims = new Map<string, Source[]>();
  // The classes each run of class-role text names, as the sources claim them now.
  readonly #tokenClasses = new Map<string, readonly string[]>();
  /** Whether a file's mentions of custom properties and words count, for `dropUnreferenced`. */
  readonly isMentioning: boolean;
  // The files `css()` sources read, whose own mentions keep nothing of theirs.
  #ownFiles: Set<string> | undefined;
  // The CSS modules among the `css()` sources, which their importers judge.
  #modules: readonly ListedModule[] | undefined;
  // The classes `keep` names, which a module keeps whatever its importers read.
  readonly #kept: ReadonlySet<string>;
  /** The words any source claims, and each {@link isUnclaimedForm}, as `findTokenClasses` asks. */
  readonly known = { has: (word: string) => this.claimants(word).length > 0 || this.isUnclaimedForm(word) };
  // Every source's variants, merged, read the first time a word is.
  #variants: VariantTable | undefined;

  /** How each file is read, by the ending of its name. */
  readonly #languages: LanguageTable;
  /** How paths read where the build runs, for the file a CSS module's import names. */
  readonly #paths: Paths;
  /** A file as the system resolves it, so a stylesheet named by another spelling is still its own. */
  readonly #realPath: (file: string) => string;

  constructor(
    sources: readonly Source[],
    {
      isMentioning = false,
      languages = languagesOf({}, ""),
      kept = new Set(),
      paths,
      realPath,
    }: {
      isMentioning?: boolean;
      languages?: LanguageTable;
      kept?: ReadonlySet<string>;
      paths: Paths;
      realPath: (file: string) => string;
    },
  ) {
    this.sources = sources;
    this.isMentioning = isMentioning;
    this.#languages = languages;
    this.#kept = kept;
    this.#paths = paths;
    this.#realPath = realPath;
  }

  /** Forgets which sources claim which words, after a source's classes changed. */
  forget(): void {
    this.#claims.clear();
    this.#tokenClasses.clear();
    this.#ownFiles = undefined;
    this.#modules = undefined;
  }

  #listedModules(): readonly ListedModule[] {
    this.#modules ??= this.sources.flatMap((source) => {
      const file = stylesheetOf(source)?.file;

      return file !== undefined && isModuleFile(file)
        ? [{ source, file: this.#realPath(file), name: this.#paths.basename(file) }]
        : [];
    });

    return this.#modules;
  }

  /* The listed modules `specifier`, imported from `from`, names: the one a
     relative path reaches, or each whose file name is its last segment. */
  #modulesNamed(specifier: string, from: string): Source[] {
    const request = specifier.replace(/[?#].*$/s, "");
    const modules = this.#listedModules();

    if (/^\.\.?[\\/]/.test(request)) {
      const file = this.#realPath(this.#paths.resolve(this.#paths.dirname(from), request));

      return modules.filter((module) => module.file === file).map(({ source }) => source);
    }

    const name = request.split(/[\\/]/).at(-1);

    return modules.filter((module) => module.name === name).map(({ source }) => source);
  }

  /**
   * What a project stylesheet, which no route reads for classes, shows for `dropUnreferenced`: the
   * custom properties and words it mentions, or nothing when `dropUnreferenced` is off or a `css()`
   * source reads the file.
   */
  mentions(file: string, text: string): Candidates {
    return this.isMentioning && !isOwnOutput(text) && !this.isOwnFile(file)
      ? { tokens: new Set(), names: new Set(), mentions: new Mentions(text) }
      : NO_CANDIDATES;
  }

  /**
   * `candidates`, what `file` shows, with what it mentions among its names, for a scan that counts
   * each name, or without it for a `css()` source's own stylesheet.
   */
  withMentionNames(file: string, candidates: Candidates): Candidates {
    const { mentions, ...rest } = candidates;

    if (mentions === undefined) {
      return candidates;
    }

    return this.isOwnFile(file) ? rest : { ...rest, names: new Set([...candidates.names, ...mentions.names()]) };
  }

  /**
   * Whether `file` is a `css()` source's own stylesheet. A Sass, Less, or Stylus file is not: its
   * source still shows what it mentions, before a build compiles it and after.
   */
  isOwnFile(file: string): boolean {
    this.#ownFiles ??= new Set(
      this.sources.flatMap((source) => {
        const own = stylesheetOf(source);

        return own === undefined || own.isCompiled ? [] : [this.#realPath(own.file)];
      }),
    );

    return this.#ownFiles.has(this.#realPath(file));
  }

  /**
   * Whether `word` is a class under one of the sources' variants that no source claims, nor any
   * part of it, as `md:btn-save` for a class a project's stylesheet composes. It is found whole,
   * so the plugins write it, and reading it by its parts would find no class anyway.
   */
  isUnclaimedForm(word: string): boolean {
    this.#variants ??= variantTable(this.sources);

    const form = formOf(word, this.#variants);

    return (
      form !== undefined &&
      this.claimants(word).length === 0 &&
      [form[0], ...form[1].split(/[:./]/)].every((part) => part === "" || this.claimants(part).length === 0)
    );
  }

  /** The sources that claim `word`. */
  claimants(word: string): Source[] {
    let claimed = this.#claims.get(word);

    if (claimed === undefined) {
      claimed = this.sources.filter((source) => ask(source, () => source.isClass(word)));
      this.#claims.set(word, claimed);
    }

    return claimed;
  }

  /**
   * What `text`, the file `file`'s, shows, read by its language, before any source is asked about
   * a word, or nothing for a file this package wrote or a source takes for a copy of its own.
   */
  async read(file: string, text: string): Promise<Candidates> {
    if (isOwnOutput(text) || (await this.#isCopy(text))) {
      return NO_CANDIDATES;
    }

    const reading = await readWith(this.#languages, file, text);
    const names = new Set<string>();

    for (const element of reading.elements) {
      names.add(`<${element}`);
    }
    for (const id of reading.ids) {
      names.add(`#${id}`);
    }
    // HTML matches attribute names without regard to case: JSX's `readOnly` is the attribute `readonly`.
    for (const attribute of reading.attributes) {
      names.add(`[${attribute.toLowerCase()}`);
    }
    // Split once, as a space never joins two runs: a file holds many short runs of class-role text.
    const tokens = new Set(tokensOf(reading.classText.join(" ")));

    return {
      tokens,
      names,
      ...(this.isMentioning && { mentions: new Mentions(text) }),
      prefixes: reading.prefixes,
      imports: this.#readImports(file, text),
    };
  }

  /* What the file reads from each listed module it imports, by the specifier,
     or nothing when it imports none. Which modules are listed is the
     configuration's, not their classes', so it holds while the file does. */
  #readImports(file: string, text: string): ReadonlyMap<string, ModuleReads> | undefined {
    if (this.#listedModules().length === 0 || !/\.module\.css/i.test(text)) {
      return undefined;
    }

    const from = this.#paths.resolve(file);
    const reads = readImports(text, (specifier) => (this.#modulesNamed(specifier, from).length > 0 ? [specifier] : []));

    return reads.size === 0 ? undefined : reads;
  }

  /** The classes the sources claim in one run of class-role text, whole or by its parts. */
  classesOf(token: string): readonly string[] {
    let classes = this.#tokenClasses.get(token);

    if (classes === undefined) {
      classes = [...new Set(findTokenClasses(token, this.known))];
      this.#tokenClasses.set(token, classes);
    }

    return classes;
  }

  /** The classes the sources claim in `tokens`, runs of class-role text, added to `into`. */
  classesIn(tokens: Iterable<string>, into = new Set<string>()): Set<string> {
    for (const token of tokens) {
      for (const name of this.classesOf(token)) {
        into.add(name);
      }
    }

    return into;
  }

  /** What one file shows once the sources claim its words, `file` naming it as the scan read it. */
  shown(file: string, candidates: Candidates): Shown {
    return {
      classes: this.classesIn(candidates.tokens),
      names: candidates.names,
      patterns: [],
      prefixes: candidates.prefixes,
      modules: this.modulesRead(file, candidates.imports),
    };
  }

  /**
   * What `files` show together once the sources claim their words, with `keep`'s classes and
   * names, each run of class-role text asked about once however many files hold it.
   */
  usage(files: Iterable<readonly [file: string, candidates: Candidates]>, keep: Shown): Usage {
    const tokens = new Set<string>();
    const names = new Set(keep.names);
    const mentions: [file: string, mentions: Mentions][] = [];
    const built: Built = new Map();
    const modules = new Map<Source, Set<string> | "all">();

    for (const [file, candidates] of files) {
      for (const token of candidates.tokens) {
        tokens.add(token);
      }
      for (const name of candidates.names) {
        names.add(name);
      }
      if (candidates.mentions !== undefined) {
        mentions.push([file, candidates.mentions]);
      }
      addBuilt(built, file, candidates.prefixes, candidates.tokens);
      addReads(modules, this.modulesRead(file, candidates.imports));
    }

    return {
      classes: this.classesIn(tokens, new Set(keep.classes)),
      names,
      // A `css()` source's own stylesheet keeps nothing of its own, asked only of a file that mentions something asked about.
      mentioned: new MentionIndex(mentions, (file) => !this.isOwnFile(file)),
      modules,
      built,
    };
  }

  /** What `file` reads from each listed CSS module, by the module's source, given what it reads by specifier. */
  modulesRead(file: string, imports: ReadonlyMap<string, ModuleReads> | undefined): ModuleUses | undefined {
    if (imports === undefined) {
      return undefined;
    }

    const from = this.#paths.resolve(file);
    const reads = new Map<Source, Set<string> | "all">();

    for (const [specifier, read] of imports) {
      addReads(reads, new Map(this.#modulesNamed(specifier, from).map((module) => [module, read])));
    }

    return reads.size === 0 ? undefined : reads;
  }

  /**
   * The classes each source claimed among `words`, with each class of a `css()` source's
   * stylesheet that one of `patterns` matches. A package source's classes are not listed, so a
   * pattern keeps none of them. A CSS module that `modules` reads from, its importers, has
   * the classes they read instead of those it claimed.
   */
  split(
    words: Iterable<string>,
    patterns: readonly RegExp[] = [],
    modules: ModuleUses = new Map(),
  ): Map<Source, Set<string>> {
    const found = new Map(this.sources.map((source) => [source, new Set<string>()]));
    const shown = new Set(words);

    for (const word of shown) {
      for (const source of this.claimants(word)) {
        found.get(source)!.add(word);
      }
    }
    if (patterns.length > 0) {
      for (const source of this.sources) {
        const stylesheet = stylesheetOf(source);

        for (const name of stylesheet === undefined ? [] : ask(source, () => stylesheet.classes())) {
          if (patterns.some((pattern) => pattern.test(name))) {
            found.get(source)!.add(name);
          }
        }
      }
    }
    const read = new Map<Source, Set<string> | "all">();
    const composed = this.#composedFrom();

    addReads(read, modules);
    for (const { source } of this.#listedModules()) {
      found.set(
        source,
        this.#moduleFound(source, read.get(source), found.get(source)!, composed.get(source), shown, patterns),
      );
    }

    return found;
  }

  // The classes each listed module's `composes … from` names in another listed module, by that module.
  #composedFrom(): Map<Source, Set<string>> {
    const composed = new Map<Source, Set<string>>();

    for (const { source, file } of this.#listedModules()) {
      for (const { names, specifier } of ask(source, () => stylesheetOf(source)!.module()).from) {
        for (const module of this.#modulesNamed(specifier, file)) {
          composed.set(module, new Set([...(composed.get(module) ?? []), ...names]));
        }
      }
    }

    return composed;
  }

  /* The classes a module keeps. Read by the files that import it, those are
     each class they read, under its name or in camel case, each `keep` names or
     matches, and each global one the project shows; imported by none, those the
     project shows, `claimed`. Either way, each class another module composes from
     it, and each class a kept one composes. */
  #moduleFound(
    source: Source,
    read: Set<string> | "all" | undefined,
    claimed: Set<string>,
    composedFrom: ReadonlySet<string> = new Set(),
    shown: ReadonlySet<string>,
    patterns: readonly RegExp[],
  ): Set<string> {
    const stylesheet = stylesheetOf(source)!;
    const classes = ask(source, () => stylesheet.classes());

    if (read === "all") {
      return new Set(classes);
    }

    const { composes, globals } = ask(source, () => stylesheet.module());
    const kept =
      read === undefined
        ? claimed
        : new Set(
            [...classes].filter(
              (name) =>
                read.has(name) ||
                read.has(camelCaseOf(name)) ||
                this.#kept.has(name) ||
                patterns.some((pattern) => pattern.test(name)) ||
                (globals.has(name) && shown.has(name)),
            ),
          );

    for (const name of composedFrom) {
      if (classes.has(name)) {
        kept.add(name);
      }
    }
    for (const name of kept) {
      for (const also of composes.get(name) ?? []) {
        if (classes.has(also)) {
          kept.add(also);
        }
      }
    }

    return kept;
  }

  async #isCopy(text: string): Promise<boolean> {
    for (const source of this.sources) {
      // oxlint-disable-next-line no-await-in-loop -- the first source that claims the file is enough
      if (source.isCopy !== undefined && (await askAsync(source, () => source.isCopy!(text)))) {
        return true;
      }
    }

    return false;
  }
}

/* A source's failure, named after it, so a project with several sees which one failed. */
export function ask<T>(source: Source, call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw failureOf(source, error);
  }
}

export async function askAsync<T>(source: Source, call: () => T | Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw failureOf(source, error);
  }
}

/* One `keep` entry each: an element, a class, an id, or an attribute name, as
   a selector writes it. A class may hold `:`, `.`, and `/`, as `md:px-1.5` does,
   and its escapes are read as a selector's are: `.md\:flex` keeps `md:flex`. */
const KEEP_ELEMENT = /^[a-z][\w-]*$/i;
const KEEP_CLASS_OR_ID = /^([.#])((?:\\[^\s]|[^\s\\#[\]>+~,(){}"'])+)$/;
const KEEP_ATTRIBUTE = /^\[\s*([a-z_][\w:.-]*)\s*\]$/i;
const KEEP_PROPERTY = /^--[\w-]+$/;
// A name and a `*` after a space, as `.prose *`, which keeps everything inside the name too.
const KEEP_INSIDE = /^(.*[^\s\\])\s+\*$/;
/** The most names the braces of one `keep` entry may give. */
export const MAX_EXPANDED = 10_000;

// Whether `value` is a regular expression, from this realm or another, as a config loaded in a VM context holds.
function isPattern(value: unknown): value is RegExp {
  return Object.prototype.toString.call(value) === "[object RegExp]";
}

/* An entry's text read for braces: runs of text, each pair of braces a list of
   choices, and an integer range, as `{1..12}`, with a step if given, as
   `{100..900..100}`. A backslash and the character
   after it stay text, for the selector reader to unescape. */
type Part =
  | string
  | { readonly choices: readonly Part[][] }
  | { readonly from: bigint; readonly to: bigint; readonly step: bigint; readonly width: number };

// Its step's sign is ignored, as Tailwind CSS's `@source inline` ignores it: the ends give the direction.
const RANGE = /^(-?\d+)\.\.(-?\d+)(?:\.\.(.*))?$/;

/* Every choice in an entry's braces, each after the choices inside it, then the
   whole entry, read without deepening the call stack however deep the braces nest. */
function readBraces(text: string): Part[][] {
  const read: Part[][] = [];
  // The braces open around the choice being read, innermost last: where each opens, the parts before it, and its choices.
  const open: { at: number; before: Part[]; choices: Part[][] }[] = [];
  let parts: Part[] = [];
  let run = "";
  const endChoice = (): Part[] => {
    parts.push(run);
    const choice = parts.filter((part) => part !== "");

    read.push(choice);
    parts = [];
    run = "";

    return choice;
  };

  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;

    if (char === "\\") {
      run += text.slice(at, at + 2);
      at++;
    } else if (char === "{") {
      parts.push(run);
      open.push({ at, before: parts, choices: [] });
      parts = [];
      run = "";
    } else if (char === "," && open.length > 0) {
      open.at(-1)!.choices.push(endChoice());
    } else if (char === "}" && open.length > 0) {
      const braces = open.pop()!;

      braces.choices.push(endChoice());
      parts = braces.before;
      parts.push(rangeOrChoices(text.slice(braces.at + 1, at), braces.choices));
    } else if (char === "}") {
      throw new Error("has a } that closes nothing");
    } else {
      run += char;
    }
  }
  if (open.length > 0) {
    throw new Error("has a { that is never closed");
  }
  endChoice();

  return read;
}

// A pair of braces with no comma holds a range, as `{1..12}` or `{0..100..25}`, or is a mistake.
function rangeOrChoices(inner: string, choices: Part[][]): Part {
  if (choices.length > 1) {
    return { choices };
  }

  const range = RANGE.exec(inner);

  if (range === null) {
    throw new Error(`has {${inner}}, which is neither choices, as {a,b}, nor a range of integers, as {1..12}`);
  }

  const [from, to, step] = [range[1]!, range[2]!, range[3] ?? "1"];

  if (!/^-?\d+$/.test(step) || BigInt(step) === 0n) {
    throw new Error(`has {${inner}}, whose step is not a whole number other than zero, as {0..100..25}`);
  }

  // A leading zero, as in `{01..10}`, pads every number to the longer end's width.
  const isPadded = /^-?0\d/.test(from) || /^-?0\d/.test(to);

  return {
    from: BigInt(from),
    to: BigInt(to),
    step: step.startsWith("-") ? -BigInt(step) : BigInt(step),
    width: isPadded ? Math.max(from.length, to.length) : 0,
  };
}

// How many names `parts` give, where `counts` holds how many each choice inside them gives.
function countOf(parts: readonly Part[], counts: ReadonlyMap<readonly Part[], bigint>): bigint {
  let count = 1n;

  for (const part of parts) {
    if (typeof part === "string") {
      continue;
    }
    count *=
      "choices" in part
        ? part.choices.reduce((sum, choice) => sum + counts.get(choice)!, 0n)
        : (part.to > part.from ? part.to - part.from : part.from - part.to) / part.step + 1n;
  }

  return count;
}

// The names `parts` give, in order, taking from `names` the names each choice inside them gives.
function expandParts(parts: readonly Part[], names: Map<readonly Part[], string[]>): string[] {
  let results = [""];

  for (const part of parts) {
    let options: string[];

    if (typeof part === "string") {
      options = [part];
    } else if ("choices" in part) {
      options = part.choices.flatMap((choice) => {
        const given = names.get(choice)!;

        names.delete(choice);

        return given;
      });
    } else {
      const step = part.to >= part.from ? part.step : -part.step;
      const isPast = (number: bigint) => (step > 0n ? number > part.to : number < part.to);

      options = [];
      for (let number = part.from; !isPast(number); number += step) {
        const digits = (number < 0n ? -number : number).toString().padStart(part.width - (number < 0n ? 1 : 0), "0");

        options.push(number < 0n ? `-${digits}` : digits);
      }
    }
    results = results.flatMap((head) => options.map((option) => head + option));
  }

  return results;
}

/* Every name an entry's braces give, in order, as `.btn-{primary,danger}` gives
   `.btn-primary` and `.btn-danger`, or an error saying what is wrong with them. */
function expandBraces(entry: string): string[] {
  const choices = readBraces(entry);
  const counts = new Map<readonly Part[], bigint>();

  for (const choice of choices) {
    counts.set(choice, countOf(choice, counts));
  }
  if (counts.get(choices.at(-1)!)! > BigInt(MAX_EXPANDED)) {
    throw new Error(`gives more than ${MAX_EXPANDED.toLocaleString("en-US")} names`);
  }

  const names = new Map<readonly Part[], string[]>();

  for (const choice of choices) {
    names.set(choice, expandParts(choice, names));
  }

  return names.get(choices.at(-1)!)!;
}

/**
 * What the `keep` option shows, as a file would show it, or an error naming the first entry
 * that is not one element, class, id, attribute, or custom property name, a name and a `*` after
 * it, or a regular expression, once its braces are expanded. An element also marks its word, as
 * {@link mentionsIn} marks one, for `dropUnreferenced`. `label` names the configuration;
 * `canHoldPatterns` is false where no regular expression can be written, as on a command line.
 */
export function shownByKeep(
  keep: readonly (string | RegExp)[],
  label: string,
  canHoldPatterns = true,
): Shown & { inside: Inside } {
  const classes = new Set<string>();
  const names = new Set<string>();
  const inside = new Set<string>();
  const patterns: RegExp[] = [];
  const refuse = (entry: unknown, name?: string): Error =>
    new Error(
      `${label}: keep holds ${JSON.stringify(entry)}, ${name === undefined ? "which" : `whose ${JSON.stringify(name)}`} is not one element, class, id, attribute, or custom property name; write each as "table", ".prose", "#app", "[data-theme]", or "--brand", with " *" after it to keep everything inside it too, as ".prose *"${canHoldPatterns ? ", or as a pattern, as /^modal-/" : ""}.`,
    );

  for (const entry of keep) {
    if (isPattern(entry)) {
      // Without `g` and `y`, whose `test` starts where the last match ended, so a name would match every other time.
      patterns.push(new RegExp(entry.source, entry.flags.replaceAll(/[gy]/g, "")));
      continue;
    }
    if (typeof entry !== "string") {
      throw refuse(entry);
    }

    let expanded: string[];

    try {
      expanded = expandBraces(entry.trim());
    } catch (error) {
      throw new Error(`${label}: keep holds ${JSON.stringify(entry)}, which ${(error as Error).message}.`, {
        cause: error,
      });
    }

    for (const result of expanded) {
      const marked = markOf(result);

      if (marked === undefined) {
        throw refuse(entry, result === entry.trim() ? undefined : result);
      }
      if (marked.startsWith(".")) {
        classes.add(marked.slice(1));
      } else {
        names.add(marked);
      }
      // A plain word is also the word a file mentions, which keeps the keyframes and font family it names.
      if (marked.startsWith("<")) {
        names.add(`~${marked.slice(1)}`);
      }
      if (KEEP_INSIDE.test(result)) {
        inside.add(marked);
      }
    }
  }

  return { classes, names, patterns, inside };
}

/* A name as `Shown` marks it, `.` before a class, or nothing for a string that
   is not one name, or one and a `*` after it. */
function markOf(entry: string): string | undefined {
  const named = KEEP_INSIDE.exec(entry)?.[1] ?? entry;
  const marked = KEEP_CLASS_OR_ID.exec(named);
  const attribute = KEEP_ATTRIBUTE.exec(named)?.[1];

  if (KEEP_PROPERTY.test(named)) {
    return named === entry ? named : undefined;
  }
  if (KEEP_ELEMENT.test(named)) {
    return `<${named.toLowerCase()}`;
  }
  if (marked !== null) {
    return `${marked[1]}${unescapeIdent(marked[2]!)}`;
  }

  return attribute === undefined ? undefined : `[${attribute.toLowerCase()}`;
}

/**
 * The elements, ids, and attributes the project's files name, from their names marked as
 * {@link Shown} marks them, with those a `keep` pattern matches.
 */
export function foundIn(names: ReadonlySet<string>, patterns: readonly RegExp[] = [], inside?: Inside): Found {
  const has = (marked: string, name: string): boolean =>
    names.has(marked) || patterns.some((pattern) => pattern.test(name));

  return {
    elements: { has: (name) => has(`<${name}`, name) },
    ids: { has: (name) => has(`#${name}`, name) },
    attributes: { has: (name) => has(`[${name}`, name) },
    inside,
  };
}

// A stylesheet's failure at a line names its file already, as `app.css:18: …`, and is left as it is.
function failureOf(source: Source, error: unknown): Error {
  if (error instanceof Error && error.cause instanceof NestingError) {
    return error;
  }

  return new Error(`${source.name}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
}

/* What a configuration holds, checked, so a mistake in it reads as one rather
   than as a call to a missing method. `label` names it, and `shape` shows how
   to write one. */
// Whether `delivery` is one of the two shapes a source's may take.
function isDelivery(delivery: unknown): boolean {
  if (typeof delivery !== "object" || delivery === null) {
    return false;
  }

  const { replaces, module, after } = delivery as { replaces?: unknown; module?: unknown; after?: unknown };

  return (
    (Array.isArray(replaces) && replaces.every((entry) => typeof entry === "string")) ||
    (typeof module === "string" && typeof after === "string")
  );
}

/* Every key a configuration may hold, in the order a message lists them. Typed by `Config`, so a
   key added there and not here, or here and not there, fails to compile. */
const CONFIG_KEYS: Readonly<Record<keyof Config, true>> = {
  stylesheets: true,
  presets: true,
  content: true,
  scan: true,
  keep: true,
  languages: true,
  dropUnreferenced: true,
  report: true,
  output: true,
  bundle: true,
  pages: true,
};

/* A key no configuration holds, which would otherwise be ignored: `keeps: [".show"]` would keep
   nothing, with no sign of it. The message names the key it likely meant, when one differs in case
   alone or by a few letters. */
function checkKeys(config: object, label: string): void {
  const known = Object.keys(CONFIG_KEYS);
  const unknown = Object.keys(config).find((key) => !Object.hasOwn(CONFIG_KEYS, key));

  if (unknown === undefined) {
    return;
  }
  // The key 0.8 split, which a config written before then still holds.
  if (unknown === "sources") {
    throw new Error(
      `${label}: sources was split in 0.8: list stylesheets in "stylesheets" and package presets such as styles() in "presets".`,
    );
  }
  // The Vite plugin's own option, the likeliest key to land in the shared config by mistake.
  if (unknown === "guard") {
    throw new Error(
      `${label}: unknown key "guard"; it is the Vite plugin's own option, so pass it as frisket(config, { guard: false }).`,
    );
  }

  const meant = closestKey(unknown, known);

  throw new Error(
    meant === undefined
      ? `${label}: unknown key ${JSON.stringify(unknown)}; a config holds ${inWords(known)}.`
      : `${label}: unknown key ${JSON.stringify(unknown)}; did you mean ${JSON.stringify(meant)}?`,
  );
}

/**
 * Fails on a key of `options`, given to the function `label` names, that `known` does not hold,
 * which would otherwise be ignored: `minfy: false` would still minify. The message names the
 * option it likely meant, as a configuration's does, or the options there are.
 */
export function checkOptions(options: object, known: Readonly<Record<string, true>>, label: string): void {
  const unknown = Object.keys(options).find((key) => !Object.hasOwn(known, key));

  if (unknown === undefined) {
    return;
  }

  const meant = closestKey(unknown, Object.keys(known));

  throw new TypeError(
    meant === undefined
      ? `${label}: unknown option ${JSON.stringify(unknown)}; ${label} takes ${inWords(Object.keys(known))}.`
      : `${label}: unknown option ${JSON.stringify(unknown)}; did you mean ${JSON.stringify(meant)}?`,
  );
}

// `words` as a sentence lists them: "a", "a and b", or "a, b, and c".
function inWords(words: readonly string[]): string {
  return words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}`;
}

// The first of `known` closest to `key`, in any case, within a third of its letters, and at least one.
export function closestKey(key: string, known: readonly string[]): string | undefined {
  let closest: { key: string; distance: number } | undefined;

  for (const candidate of known) {
    const distance = editDistance(key.toLowerCase(), candidate.toLowerCase());

    if (distance <= Math.max(1, Math.floor(candidate.length / 3)) && distance < (closest?.distance ?? Infinity)) {
      closest = { key: candidate, distance };
    }
  }

  return closest?.key;
}

// The fewest letters to insert, delete, or replace to turn `first` into `second`.
function editDistance(first: string, second: string): number {
  let previous = Array.from({ length: second.length + 1 }, (_, index) => index);

  for (let row = 1; row <= first.length; row += 1) {
    const current = [row];

    for (let column = 1; column <= second.length; column += 1) {
      const replaced = previous[column - 1]! + (first[row - 1] === second[column - 1] ? 0 : 1);

      current.push(Math.min(current[column - 1]! + 1, previous[column]! + 1, replaced));
    }
    previous = current;
  }

  return previous[second.length]!;
}

// A `dropUnreferenced` list: each kind known, named once, and at least one.
function checkKinds(kinds: unknown, label: string): void {
  if (!Array.isArray(kinds)) {
    throw new Error(
      `${label}: dropUnreferenced is not true, false, or a list of kinds; write it as dropUnreferenced: ["property", "keyframes", "font-face"].`,
    );
  }
  if (kinds.length === 0) {
    throw new Error(
      `${label}: dropUnreferenced lists no kinds; name one, as in dropUnreferenced: ["keyframes"], or write false.`,
    );
  }
  kinds.forEach((kind: unknown, index) => {
    if (!(UNREFERENCED_KINDS as readonly unknown[]).includes(kind)) {
      throw new Error(
        `${label}: dropUnreferenced holds ${JSON.stringify(kind)}, which is not a kind; name "property", "keyframes", or "font-face".`,
      );
    }
    if (kinds.indexOf(kind) !== index) {
      throw new Error(`${label}: dropUnreferenced lists ${JSON.stringify(kind)} twice; name each kind once.`);
    }
  });
}

/* A `content` list: paths or globs, none empty, since an empty one, as a
   quoted variable left unset, would name the working directory. */
export function checkContent(content: unknown, label: string): void {
  if (!(Array.isArray(content) && content.every((entry) => typeof entry === "string"))) {
    throw new Error(`${label}: content is not a list of paths or globs.`);
  }
  if (content.some((entry) => entry.trim() === "")) {
    throw new Error(`${label}: content holds an empty entry; remove it or name a path or glob.`);
  }
}

/**
 * Checks a configuration, making each path in `stylesheets` the stylesheets `listed` lists for it,
 * which reads the file system where there is one, and returns its presets and stylesheets as one
 * list, presets first. Both may be missing or empty only when `isUnsourced` allows it, for a route
 * that finds the stylesheets to trim itself.
 */
export function checkConfig(
  config: unknown,
  label: string,
  shape: string,
  listed: (entry: string, label: string) => Source[],
  isUnsourced = false,
): CheckedConfig {
  if (typeof config !== "object" || config === null) {
    throw new Error(`${label} is no object; ${shape}.`);
  }
  checkKeys(config, label);

  const {
    stylesheets: givenStylesheets,
    presets: givenPresets,
    content,
    output,
    pages,
    keep,
    languages,
    dropUnreferenced,
    report,
    bundle,
    scan,
  } = config as {
    stylesheets?: unknown;
    presets?: unknown;
    content?: unknown;
    output?: unknown;
    pages?: unknown;
    keep?: unknown;
    languages?: unknown;
    dropUnreferenced?: unknown;
    report?: unknown;
    bundle?: unknown;
    scan?: unknown;
  };

  for (const [key, list] of [
    ["stylesheets", givenStylesheets],
    ["presets", givenPresets],
  ] as const) {
    if (list !== undefined && !Array.isArray(list)) {
      throw new Error(
        `${label}: ${key} is not a list; write it as ${key === "stylesheets" ? 'stylesheets: ["./app.css"]' : "presets: [styles()]"}.`,
      );
    }
  }

  const presets = ((givenPresets ?? []) as unknown[]).map((preset, index) => checkPreset(preset, index, label));
  const stylesheets = ((givenStylesheets ?? []) as unknown[]).flatMap((entry, index): Source[] => {
    if (typeof entry === "string") {
      if (entry.trim() === "") {
        throw new Error(`${label}: stylesheet ${index + 1} is an empty path; name a stylesheet, as in "./app.css".`);
      }

      return listed(entry, label);
    }
    if (stylesheetOf(entry as Source) !== undefined) {
      return [entry as Source];
    }

    const { name } = (entry ?? {}) as Partial<Source>;

    throw new Error(
      typeof name === "string"
        ? `${label}: stylesheet ${index + 1}, ${name}, is a package's preset; list it in presets, as in presets: [styles()].`
        : `${label}: stylesheet ${index + 1} is neither a path nor css(); name a stylesheet, as in "./app.css" or css("./app.css", { text }).`,
    );
  });
  const sources = [...presets, ...stylesheets];

  if (sources.length === 0 && !isUnsourced) {
    throw new Error(`${label} lists no stylesheets or presets; ${shape}, as in stylesheets: ["./app.css"].`);
  }
  if (content !== undefined) {
    checkContent(content, label);
  }
  if (pages !== undefined && !(Array.isArray(pages) && pages.every((entry) => typeof entry === "string"))) {
    throw new Error(`${label}: pages is not a list of paths or globs.`);
  }
  if (Array.isArray(pages) && pages.length === 0) {
    throw new Error(
      `${label}: pages is empty; name the HTML your build wrote, as in pages: ["dist/**/*.html"], or leave it out for --pages.`,
    );
  }
  if (keep !== undefined) {
    if (!Array.isArray(keep)) {
      throw new Error(
        `${label}: keep is not a list; write it as keep: ["table", ".prose", "#app", "[data-theme]", /^modal-/].`,
      );
    }
    shownByKeep(keep, label);
  }
  if (languages !== undefined) {
    languagesOf(languages, label);
  }
  if (report !== undefined && (typeof report !== "string" || report.trim() === "" || report.trim() === "-")) {
    throw new Error(`${label}: report is not a file to write; name one, as in report: "frisket-report.json".`);
  }
  if (dropUnreferenced !== undefined && typeof dropUnreferenced !== "boolean") {
    checkKinds(dropUnreferenced, label);
  }
  if (bundle !== undefined && typeof bundle !== "boolean") {
    throw new Error(
      `${label}: bundle is not true or false; write bundle: true to write each stylesheet an @import reaches in its place.`,
    );
  }
  if (scan !== undefined && typeof scan !== "boolean") {
    throw new Error(`${label}: scan is not true or false; write scan: false to read only the files content names.`);
  }
  // `-` would name a file `-`, as `--output -` would, so it is refused the same way.
  if (output !== undefined && (typeof output !== "string" || output.trim() === "" || output.trim() === "-")) {
    throw new Error(`${label}: output is not a file to write; name a stylesheet, as in output: "static/app.css".`);
  }

  // The two lists live on as `sources`, which every route reads.
  const rest = Object.fromEntries(Object.entries(config).filter(([key]) => key !== "stylesheets" && key !== "presets"));

  return { ...(rest as Omit<CheckedConfig, "sources">), sources };
}

/* A package's preset in `presets`, with its delivery and variants well formed,
   and not a stylesheet, which `stylesheets` lists, compiled to the source the
   engine asks. Its rules are checked the first time they are read. */
function checkPreset(preset: unknown, index: number, label: string): Source {
  if (typeof preset === "string") {
    throw new Error(
      `${label}: preset ${index + 1} is the path ${JSON.stringify(preset)}; a stylesheet to trim goes in stylesheets, as in stylesheets: [${JSON.stringify(preset)}].`,
    );
  }

  const { name } = (preset ?? {}) as Partial<Preset>;

  if (stylesheetOf(preset as Source) !== undefined) {
    throw new Error(`${label}: preset ${index + 1}, ${name!}, is a stylesheet from css(); list it in stylesheets.`);
  }
  if (typeof preset !== "object" || preset === null || typeof name !== "string") {
    throw new Error(`${label}: preset ${index + 1} is not a preset; it needs a name, a delivery, and rules.`);
  }

  /* A source as frisket 0.7 took it, with `isClass` and `css`, is still read
     as one until 1.0, so a package built for 0.7 works until it moves to a
     preset (docs/internal/design.md, "Presets"). */
  const isSource = "isClass" in preset;

  if (
    isSource &&
    (typeof (preset as Source).isClass !== "function" || typeof (preset as Partial<Source>).css !== "function")
  ) {
    throw new Error(`${label}: preset ${index + 1}, ${name}, is not a preset; it needs a delivery and rules.`);
  }
  if (!isDelivery((preset as Preset).delivery)) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.`,
    );
  }

  const { variants, layers } = preset as Preset;

  if (
    variants !== undefined &&
    (typeof variants !== "object" ||
      variants === null ||
      Array.isArray(variants) ||
      !Object.values(variants).every((css) => typeof css === "string"))
  ) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has variants that are not CSS by name; give it { md: "@media (width >= 48rem){$s{$b}}" }.`,
    );
  }
  // A class is written under a variant as `md:btn-save`, which no name with a colon or a space can be.
  const unnamed = Object.keys(variants ?? {}).find((key) => key === "" || /[:\s]/.test(key));

  if (unnamed !== undefined) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has the variant ${JSON.stringify(unnamed)}, which no class can be written under; name it without a colon or a space, as "md".`,
    );
  }
  if (
    layers !== undefined &&
    !(Array.isArray(layers) && layers.every((layer) => /^[\w-]+(?:\.[\w-]+)*$/.test(layer)))
  ) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has layers that are not layer names; give it ["base", "utilities"].`,
    );
  }

  return isSource ? (preset as Source) : presetSource(preset as Preset);
}

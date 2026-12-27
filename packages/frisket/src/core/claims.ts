import { findTokenClasses, tokensOf } from "../classes.ts";
import { addReads, camelCaseOf, isModuleFile, type ModuleReads, readImports } from "../modules.ts";
import { type LanguageTable, languagesOf, readWith } from "../readers.ts";
import { type Found, type Inside, NestingError } from "../trim.ts";
import { MentionIndex, type Mentioned, Mentions } from "../unreferenced.ts";
import { addBuilt, type Built } from "./built.ts";
import { STYLESHEET } from "./files.ts";
import type { PackagedStyles } from "./packaged.ts";
import type { Paths } from "./paths.ts";
import { REPORT_HEAD } from "./report.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";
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
 * attributes it names, each marked with its role, as `<table`, `#main`, and `[data-state`, with
 * each component it renders marked as `^Link`.
 */
export interface Shown {
  readonly classes: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
  /** The `keep` patterns, which keep each name they match, in any role; a file shows none. */
  readonly patterns: readonly RegExp[];
  /** The names `keep` keeps everything inside of, as `.prose *`; a file shows none. */
  readonly inside?: Inside;
  /** The `keep` entries, as the configuration writes them, which name what keeps a rule; a file shows none. */
  readonly entries?: readonly (string | RegExp)[];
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
  /** What each file the scan read held, by its name, which the report reads for the files that show a kept rule's names. */
  readonly files?: Iterable<readonly [file: string, candidates: Candidates]>;
}

// A listed CSS module: its source, its file as the system resolves it, and its file name.
interface ListedModule {
  readonly source: Source;
  readonly file: string;
  readonly name: string;
}

export const NOTHING: Shown = { classes: new Set(), names: new Set(), patterns: [] };

/* How a word's sources are found, each by its place in the list: the plain stylesheets that list
   it among their classes, and every source that must be asked, a package's, and a stylesheet that
   composes classes under stacked variants. Asking each of thousands of stylesheets about each word
   would grow with the square of their number. */
interface Listing {
  readonly places: ReadonlyMap<string, readonly number[]>;
  readonly asked: readonly number[];
}

function listingOf(sources: readonly Source[]): Listing {
  const places = new Map<string, number[]>();
  const asked: number[] = [];

  for (const [place, source] of sources.entries()) {
    const stylesheet = stylesheetOf(source);

    if (stylesheet === undefined || stylesheet.takesStacks()) {
      asked.push(place);
      continue;
    }
    for (const word of ask(source, () => stylesheet.claimed())) {
      const listed = places.get(word);

      if (listed === undefined) {
        places.set(word, [place]);
      } else {
        listed.push(place);
      }
    }
  }

  return { places, asked };
}

/* Which sources claim each word a project's files hold, asked of every source
   once, and what a file shows before they are asked. A run of class-role text
   no source claims is read again by its parts, which `findTokenClasses` does,
   once per run however many files hold it, and a word two sources claim goes
   to both. */
export class Claims {
  readonly sources: readonly Source[];
  readonly #claims = new Map<string, Source[]>();
  // Which sources claim a word without being asked, and which are asked about each one.
  #listing: Listing | undefined;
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
  /** The packages' stylesheets each file imports, whose mentions count too, when `dropUnreferenced` is on. */
  readonly #packaged: PackagedStyles | undefined;

  constructor(
    sources: readonly Source[],
    {
      isMentioning = false,
      languages = languagesOf({}, ""),
      kept = new Set(),
      packaged,
      paths,
      realPath,
    }: {
      isMentioning?: boolean;
      languages?: LanguageTable;
      kept?: ReadonlySet<string>;
      packaged?: PackagedStyles;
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
    this.#packaged = packaged;
  }

  /** Forgets which sources claim which words, after a source's classes changed. */
  forget(): void {
    this.#claims.clear();
    this.#listing = undefined;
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
   * custom properties and words it mentions and the packages' stylesheets it imports, or nothing when `dropUnreferenced` is off or a `css()`
   * source reads the file.
   */
  mentions(file: string, text: string): Candidates {
    return this.isMentioning && !isOwnOutput(text) && !this.isOwnFile(file)
      ? {
          tokens: new Set(),
          names: this.#packaged?.namesIn(file, text) ?? new Set(),
          mentions: new Mentions(text, { isStylesheet: true }),
        }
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
   * Whether `word` is a class under the sources' variants that no source claims, nor any part of
   * it, as `md:btn-save` or `md:hover:btn-save` for a class a project's stylesheet composes. It is found whole,
   * so the plugins write it, and reading it by its parts would find no class anyway.
   */
  isUnclaimedForm(word: string): boolean {
    this.#variants ??= variantTable(this.sources);

    const form = formOf(word, this.#variants);

    return (
      form !== undefined &&
      this.claimants(word).length === 0 &&
      [...form.variants, form.name, ...form.name.split(/[./]/)].every(
        (part) => part === "" || this.claimants(part).length === 0,
      )
    );
  }

  /** The sources that claim `word`. */
  claimants(word: string): Source[] {
    let claimed = this.#claims.get(word);

    if (claimed === undefined) {
      const { places, asked } = (this.#listing ??= listingOf(this.sources));

      claimed = [
        ...(places.get(word) ?? []),
        ...asked.filter((place) => ask(this.sources[place]!, () => this.sources[place]!.isClass(word))),
      ]
        .toSorted((a, b) => a - b)
        .map((place) => this.sources[place]!);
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
    const names = this.#packaged?.namesIn(file, text) ?? new Set<string>();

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
    for (const component of reading.components) {
      names.add(`${COMPONENT}${component}`);
    }
    // Split once, as a space never joins two runs: a file holds many short runs of class-role text.
    const tokens = new Set(tokensOf(reading.classText.join(" ")));

    return {
      tokens,
      names,
      ...(this.isMentioning && { mentions: new Mentions(text, { isStylesheet: STYLESHEET.test(file) }) }),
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
  usage(files: readonly (readonly [file: string, candidates: Candidates])[], keep: Shown): Usage {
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
      files,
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

/** How a component a file renders is marked among its names, as `^Link`, which no element, id, or attribute is. */
export const COMPONENT = "^";

/** The components the project's files render, from their names marked as {@link Shown} marks them, in order. */
export function componentsIn(names: Iterable<string>): string[] {
  const components: string[] = [];

  for (const name of names) {
    if (name.startsWith(COMPONENT)) {
      components.push(name.slice(COMPONENT.length));
    }
  }

  return components.toSorted();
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

/* The trim every route runs: the command, `build()`, `frisket/browser`, the
   Vite and PostCSS plugins, and `frisket why`. It holds the sources, what the
   project uses, and how paths read, and turns a list of targets into their
   CSS and the report, with no file system. Each route is an adapter around
   it: it scans the project, says what to write where, and delivers the CSS
   (packages/frisket/docs/internal/architecture.md#the-engine). */

import type { RemovedSelector } from "../check.ts";
import { type LanguageTable, languagesOf } from "../readers.ts";
import {
  eachSelector,
  type Found,
  type Mapping,
  missingFinder,
  type Node,
  type OnDrop,
  parseFile,
  parseAt,
  print,
  serialize,
  trimFound,
} from "../trim.ts";
import { type Dropped, dropUnreferencedIn, type UnreferencedKind } from "../unreferenced.ts";
import { builtNotices } from "./built.ts";
import { ask, askAsync, Claims, componentsIn, foundIn, type Shown, type Usage } from "./claims.ts";
import {
  isOwnStylesheet,
  type LostRule,
  lostNotice,
  mergeLost,
  noticeName,
  noticingLost,
  withRendered,
} from "./components.ts";
import { leadingCount } from "./compose.ts";
import { importersReading, KeepEntries, type KeptSelector, listed, neededNames } from "./kept.ts";
import { PackagedStyles } from "./packaged.ts";
import type { Paths } from "./paths.ts";
import { rebaseTree } from "./rebase.ts";
import { type DroppedSelector, type Report, reportOf } from "./report.ts";
import { loadStylesheets, type Source, stylesheetOf } from "./stylesheet.ts";

/** How a build reads paths where it runs. */
export interface Host {
  readonly paths: Paths;
  /** A file as the system resolves it, so one named by two spellings is one file. */
  realPath(file: string): string;
  /** The file an import a source replaces names, when it names one, for rewriting its relative paths. */
  fileOf(specifier: string): string | undefined;
  /** The file an `@import` of a package reaches from the folder `dir`, where the build can resolve one. */
  resolveImport?(request: string, dir: string): string | undefined;
  /** The folder of the package an `@import` names by its name from the folder `dir`, as `resolveImport` finds it. */
  packageFolderOf?(request: string, dir: string): string | undefined;
  /** A file's text, for a bundle, where the build can read one. */
  readFile?(file: string): string;
}

/** What the engine trims with, as a configuration sets it up. */
export interface EngineOptions {
  /** The inputs, in the order their CSS is written: plain stylesheets and packages' sources. */
  readonly sources: readonly Source[];
  readonly keep: Shown;
  /** The kinds `dropUnreferenced` drops; none when it is off. */
  readonly kinds: ReadonlySet<UnreferencedKind>;
  readonly languages?: LanguageTable;
  readonly host: Host;
  /** Whether the stylesheets of the packages the project imports are read, for `dropUnreferenced`, as they are unless `false`. */
  readonly isReadingPackages?: boolean;
}

/** One stylesheet to write: a source's CSS, for one import it replaces when `entry` names it. */
export interface Target {
  readonly source: Source;
  /** The import the CSS replaces, which a package's source may write differently. */
  readonly entry?: string;
  /** Rewrites the CSS's relative paths, written to reach their files from `from`, to reach them from `to`. */
  readonly rebase?: {
    readonly from: string;
    readonly to: string;
    /** The file an `@import` reaches instead, when the build writes a copy of it elsewhere. */
    readonly reach?: (file: string) => string | undefined;
  };
  /** Whether to map a plain stylesheet's CSS to its file, for a source map. */
  readonly isMapped?: boolean;
  /**
   * The presets without a delivery, written with the first stylesheet: their CSS first, in order,
   * after the target's leading `@charset`, `@import`, and `@layer` statements, its paths as written,
   * and mapped to the stylesheet's start.
   */
  readonly with?: readonly Source[];
}

/**
 * The presets of `sources` without a delivery, as `presets: [{ name: "app", rules }]` writes one,
 * or with `replaces: []`, and the first listed stylesheet, which a route writes them with.
 *
 * @throws {Error} Naming `label`, when there is such a preset and no stylesheet to write it with,
 *   unless `isRequired` is `false`, as for the command, which then writes it in its place.
 */
export function withFirstStylesheet(
  sources: readonly Source[],
  label: string,
  isRequired = true,
): { first: Source | undefined; with: readonly Source[] } {
  const undelivered = sources.filter(
    (source) =>
      stylesheetOf(source) === undefined && "replaces" in source.delivery && source.delivery.replaces.length === 0,
  );
  const first = sources.find((source) => stylesheetOf(source) !== undefined);

  if (isRequired && undelivered.length > 0 && first === undefined) {
    throw new Error(
      `${label}: the preset ${undelivered[0]!.name} has no delivery, so its CSS is written with the first stylesheet, and stylesheets lists none; list the stylesheet to write it with, as in stylesheets: ["./app.css"].`,
    );
  }

  return { first, with: undelivered };
}

/** A target's CSS, written. */
export interface Output {
  readonly css: string;
  /** The CSS before its paths were rewritten and `dropUnreferenced` dropped anything. */
  readonly trimmed: string;
  /** Where the CSS came from in the plain stylesheet, when the target is mapped. */
  readonly mapping: Mapping | undefined;
  /** How much of a plain stylesheet the trim kept, measured on first call, or nothing for a package's source. */
  readonly sizes: (() => Sizes) | undefined;
}

/**
 * A plain stylesheet's size in UTF-8 bytes, before the trim and after it and `dropUnreferenced`: as
 * its file lays it out, each `@compose` expanded, before its paths are rewritten or it is minified,
 * so every route measures the same stylesheet alike, whatever it writes around it.
 */
export interface Sizes {
  readonly before: number;
  readonly after: number;
}

/** What an emit wrote and removed. */
export interface Emission {
  /** Each target's CSS, in the order the targets were given. */
  readonly outputs: readonly Output[];
  /** The selectors each source dropped, once however many of its imports were written. */
  readonly selectors: ReadonlyMap<Source, readonly DroppedSelector[]>;
  /** What `dropUnreferenced` dropped. */
  readonly unreferenced: readonly Dropped[];
  /** Each selector each source removed, with nesting resolved, for `frisket check` and the dev server's guard. */
  readonly removed: ReadonlyMap<Source, readonly RemovedSelector[]>;
  /** The selectors each source kept and what kept each, once however many of its imports were written, with `explaining`. */
  readonly kept: ReadonlyMap<Source, readonly KeptSelector[]>;
  readonly report: Report;
}

export interface EmitOptions {
  /** Whether to note what is removed, for the report and the guard. */
  readonly isNoting?: boolean;
  /**
   * Whether to tell, for the report, what kept each selector kept, naming files from `cwd`: left
   * out unless a report is written, since it reads every name of every rule kept again.
   */
  readonly explaining?: { readonly cwd: string };
  /** Whether `dropUnreferenced` drops what nothing reads, as the configuration says unless `false`. */
  readonly isDropping?: boolean;
  readonly onRules?: (source: Source, tree: readonly Node[], emptied: ReadonlySet<Node>) => void;
  /**
   * The names read besides what the project's files show, which `dropUnreferenced` keeps. Called
   * once every target is trimmed, with each one's CSS in the order the targets were given.
   */
  readonly read?: (trimmed: readonly string[]) => Iterable<string>;
}

/**
 * The trim. Load the stylesheets, `use` what a scan found, then `emit` the targets: each one's CSS
 * is trimmed in the order of `sources`, one at a time, and the first that fails fails the emit,
 * before anything is returned to write.
 */
export class Engine {
  readonly sources: readonly Source[];
  readonly keep: Shown;
  readonly kinds: ReadonlySet<UnreferencedKind>;
  readonly host: Host;
  /** Which source claims each word, which the scan reads the project's files with. */
  readonly claims: Claims;
  // The packages' stylesheets the project imports, when `dropUnreferenced` is on.
  readonly #packaged: PackagedStyles | undefined;
  #usage: Usage | undefined;
  #classes: Map<Source, Set<string>> | undefined;
  #found: Found | undefined;
  // The components the project's files render, which an own stylesheet keeps the element and attribute rules for.
  #components: readonly string[] = [];
  // What each package's stylesheet or source lost, at its last emit, that a component may render.
  readonly #lost = new Map<Source, readonly LostRule[]>();

  constructor(options: EngineOptions) {
    this.sources = options.sources;
    this.keep = options.keep;
    this.kinds = options.kinds;
    this.host = options.host;
    this.#packaged =
      options.kinds.size > 0 && options.isReadingPackages !== false
        ? new PackagedStyles(options.sources, options.host)
        : undefined;
    this.claims = new Claims(options.sources, {
      isMentioning: options.kinds.size > 0,
      languages: options.languages ?? languagesOf({}, ""),
      kept: options.keep.classes,
      packaged: this.#packaged,
      paths: options.host.paths,
      realPath: options.host.realPath,
    });
  }

  /** Reads every plain stylesheet's file again, with each `@compose` in it expanded. */
  async load(onNotice?: (notice: string) => void): Promise<void> {
    await loadStylesheets(this.sources, onNotice);
    this.claims.forget();
  }

  /**
   * Reads one plain stylesheet's file again, or takes `text` in its place, as a bundler hands it
   * over, with each `@compose` in it expanded.
   */
  async update(source: Source, options: { text?: string; onNotice?: (notice: string) => void } = {}): Promise<void> {
    await stylesheetOf(source)?.load(this.sources, options.onNotice, options.text);
    this.claims.forget();
  }

  /** Takes what the project uses, which each emit after trims for. */
  use(usage: Usage): void {
    this.#usage = usage;
    this.#classes = this.claims.split(new Set(usage.classes), this.keep.patterns, usage.modules);
    this.#found = foundIn(usage.names, this.keep.patterns, this.keep.inside);
    this.#components = componentsIn(usage.names);
  }

  /** A number that grows when an emit finds a package's stylesheet changed, which can change what any source keeps. */
  get packagedVersion(): number {
    return this.#packaged?.version ?? 0;
  }

  /** The components the project's files render, as `Link` for `<Link>`, sorted. */
  components(): readonly string[] {
    this.#used();

    return this.#components;
  }

  /**
   * Whether `source` keeps the rules whose elements and attributes alone no file shows: the
   * project's own stylesheet, when its files render components, which may render them.
   */
  isKeepingRendered(source: Source): boolean {
    return this.components().length > 0 && isOwnStylesheet(source, this.host.paths);
  }

  /**
   * The rules a package's stylesheet or source lost at its last emit only for the elements and
   * attributes no file shows, while the project's files render components, which may render them.
   */
  lost(source: Source): readonly LostRule[] {
    return this.#lost.get(source) ?? [];
  }

  /** The elements, ids, and attributes the project uses, with what `keep` keeps. */
  found(): Found {
    return this.#used().found;
  }

  /** The classes `source` claimed in what the project uses. */
  classesOf(source: Source): ReadonlySet<string> {
    return this.#used().classes.get(source)!;
  }

  /**
   * A notice for each start of a class name the project builds at runtime whose classes, in a
   * plain stylesheet, lost rules, then one for each package's stylesheet or source whose last emit
   * lost rules a component the project renders may need, its files named from `cwd`. With
   * `trimmed`, only the sources in it count, so one the route did not trim, as a listed stylesheet
   * no import reached, gets none. Called after the emits it tells of.
   */
  notices(cwd: string, trimmed?: ReadonlySet<Source>): string[] {
    const { usage, classes } = this.#used();
    const sources = trimmed === undefined ? this.sources : this.sources.filter((source) => trimmed.has(source));
    const lost = sources.flatMap((source) => {
      const rules = this.lost(source);

      return rules.length === 0 ? [] : [lostNotice(noticeName(source, cwd, this.host.paths), rules, this.#components)];
    });

    return [...builtNotices(usage.built, sources, classes, this.keep.inside, cwd, this.host.paths), ...lost];
  }

  /** Writes the CSS of each target, as the class comment describes. */
  async emit(targets: readonly Target[], options: EmitOptions = {}): Promise<Emission> {
    const { classes, found } = this.#used();
    const rank = new Map(this.sources.map((source, index) => [source, index]));
    // In the order of `sources`, whatever order the route found them in, so each emit reports alike.
    const order = targets
      .map((target, index) => ({ target, index }))
      .toSorted((a, b) => (rank.get(a.target.source) ?? rank.size) - (rank.get(b.target.source) ?? rank.size));
    const outputs: { tree: readonly Node[]; trimmed: string; target: Target; joined: (readonly Node[])[] }[] = [];
    const noted = new Map<Source, DroppedSelector[][]>();
    const removed = new Map<Source, RemovedSelector[]>();
    const lost = new Map<Source, LostRule[][]>();
    // Each tree each source wrote, for what kept its rules.
    const written = new Map<Source, (readonly Node[])[]>();
    const isRendering = this.#components.length > 0;
    const trim = async (source: Source, entry: string | undefined): Promise<readonly Node[]> => {
      const selectors: DroppedSelector[] = [];
      const removedHere = removed.get(source) ?? [];
      const onDrop: OnDrop | undefined =
        options.isNoting === true
          ? (_, missing, resolved) => {
              // With its parents written in, as a browser reads a nested selector.
              const dropped = { source: source.name, selector: resolved.text.trim(), missing };

              selectors.push(dropped);
              removedHere.push(dropped);
            }
          : undefined;
      const isOwn = isOwnStylesheet(source, this.host.paths);
      const lostHere: LostRule[] = [];
      const tree = await cssOf(source, classes.get(source)!, isRendering && isOwn ? withRendered(found) : found, {
        entry,
        onDrop,
        onFoundDrop: isRendering && !isOwn ? noticingLost(found, lostHere, onDrop) : onDrop,
      });

      noted.set(source, [...(noted.get(source) ?? []), selectors]);
      lost.set(source, [...(lost.get(source) ?? []), lostHere]);
      removed.set(source, removedHere);
      if (options.explaining !== undefined || options.onRules !== undefined) {
        written.set(source, [...(written.get(source) ?? []), tree]);
      }

      return tree;
    };

    for (const { target } of order) {
      // oxlint-disable-next-line no-await-in-loop -- one target at a time, so a failure names the first that failed
      const tree = await trim(target.source, target.entry);
      const joined: (readonly Node[])[] = [];

      for (const source of target.with ?? []) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        joined.push(await trim(source, undefined));
      }
      outputs.push({ tree, trimmed: serialize(tree), target, joined });
    }

    const isDropping = (options.isDropping ?? true) && this.kinds.size > 0;
    // Where each target, in the order given, was trimmed.
    const at = new Map(order.map(({ index }, position) => [index, position]));
    const read = new Set(options.read?.(targets.map((_, index) => outputs[at.get(index)!]!.trimmed)));
    const { names, mentioned } = this.#used().usage;
    const packaged = isDropping ? this.#packaged?.mentioned(names, (file) => this.claims.isOwnFile(file)) : undefined;
    // Each target's tree, then the trees written with each, in order.
    const trees = [...outputs.map(({ tree }) => tree), ...outputs.flatMap(({ joined }) => joined)];
    const marked = new Set<Node>();
    const emptied = new Set<Node>();

    if (isDropping) {
      for (const { target } of outputs) {
        for (const node of stylesheetOf(target.source)?.keptByComment().keys() ?? []) {
          marked.add(node);
        }
      }
    }
    const unreferenced = isDropping
      ? dropUnreferencedIn(
          trees,
          {
            has: (name) =>
              names.has(name) || read.has(name) || mentioned?.has(name) === true || packaged?.has(name) === true,
            ask: (words) => {
              const asked = [...words];

              mentioned?.ask?.(asked);
              packaged?.ask(asked);
            },
          },
          this.keep.patterns,
          this.kinds,
          { marked, emptied },
        )
      : { trees, dropped: [] };
    const joinedAt: number[] = [];

    outputs.reduce((next, { joined }) => {
      joinedAt.push(next);

      return next + joined.length;
    }, outputs.length);
    const selectors = new Map([...noted].map(([source, lists]) => [source, mergeNoted(lists)]));
    const kept = options.explaining === undefined ? new Map() : this.#keptIn(written, options.explaining.cwd, emptied);

    if (options.onRules !== undefined) {
      for (const [source, rules] of written) {
        for (const tree of rules) {
          options.onRules(source, tree, emptied);
        }
      }
    }

    for (const [source, lists] of lost) {
      this.#lost.set(source, mergeLost(lists));
    }

    return {
      outputs: targets.map((_, index) => {
        const position = at.get(index)!;
        const { trimmed, target, joined } = outputs[position]!;
        const sheet = stylesheetOf(target.source);
        const kept = unreferenced.trees[position]!;
        const tree = withJoined(
          this.#rebasedTree(target, kept),
          joined.map((_, each) => unreferenced.trees[joinedAt[position]! + each]!),
        );
        const written = target.isMapped === true && sheet !== undefined ? print(tree, sheet.text()) : undefined;

        return {
          css: written?.css ?? serialize(tree),
          trimmed,
          mapping: written?.mapping,
          sizes: sheet === undefined ? undefined : () => ({ before: sheet.bytes(), after: bytesOf(serialize(kept)) }),
        };
      }),
      selectors,
      unreferenced: unreferenced.dropped,
      removed,
      kept,
      report: this.report([selectors], unreferenced.dropped, [kept]),
    };
  }

  /**
   * The report of what each emit in `selectors` dropped, in the order of `sources`, each selector a
   * source dropped once however many emits or imports wrote it, with what `dropUnreferenced` dropped,
   * and what each emit in `kept` kept, each selector once alike.
   */
  report(
    selectors: readonly ReadonlyMap<Source, readonly DroppedSelector[]>[],
    unreferenced: readonly Dropped[],
    kept: readonly ReadonlyMap<Source, readonly KeptSelector[]>[] = [],
  ): Report {
    const joined = <T>(maps: readonly ReadonlyMap<Source, readonly T[]>[]): T[] =>
      this.sources.flatMap((source) =>
        mergeNoted(maps.flatMap((each) => (each.has(source) ? [each.get(source)!] : []))),
      );

    return reportOf(joined(selectors), unreferenced, joined(kept));
  }

  /* What kept each selector in each tree `written` holds: the names it needed
     and the files that show each, named from `cwd`, the `keep` entry, or the
     `frisket keep` comment, as `frisket why` tells it. */
  #keptIn(
    written: ReadonlyMap<Source, readonly (readonly Node[])[]>,
    cwd: string,
    emptied: ReadonlySet<Node>,
  ): Map<Source, KeptSelector[]> {
    const { usage, found } = this.#used();
    const { paths } = this.host;
    const keep = new KeepEntries(this.keep.entries ?? []);
    const named = (file: string) => paths.relative(cwd, paths.resolve(cwd, file)).replaceAll("\\", "/") || file;
    const files = [...(usage.files ?? [])].map(([file, candidates]) => ({
      file,
      shown: this.claims.shown(file, candidates),
    }));
    // The files that show each class, and each name in the other roles, marked as `Shown` marks it.
    const showingClass = new Map<string, string[]>();
    const showingName = new Map<string, string[]>();
    const note = (showing: Map<string, string[]>, name: string, file: string) => {
      const shownIn = showing.get(name);

      if (shownIn === undefined) {
        showing.set(name, [file]);
      } else {
        shownIn.push(file);
      }
    };

    for (const { file, shown } of files) {
      for (const name of shown.classes) {
        note(showingClass, name, file);
      }
      for (const name of shown.names) {
        note(showingName, name, file);
      }
    }

    const kept = new Map<Source, KeptSelector[]>();

    for (const [source, trees] of written) {
      const comments = stylesheetOf(source)?.keptByComment();
      const importers = files.flatMap(({ file, shown }) => {
        const reads = shown.modules?.get(source);

        return reads === undefined ? [] : [{ file: named(file), reads }];
      });
      const of = {
        source: source.name,
        isStylesheet: stylesheetOf(source) !== undefined,
        isKeepingRendered: this.isKeepingRendered(source),
        found,
        keep,
        components: this.#components,
        hasClass: (name: string) => showingClass.has(name),
        importersReading: (name: string) => importersReading(name, importers),
        filesShowing: ({ role, name }: { role: string; name: string }) => {
          const shownIn =
            role === "class"
              ? showingClass.get(name)
              : showingName.get(`${role === "element" ? "<" : role === "id" ? "#" : "["}${name}`);

          return shownIn === undefined ? undefined : listed([named(shownIn[0]!)], 1, shownIn.length);
        },
      };
      const lists = trees.map((tree) => {
        const list: KeptSelector[] = [];

        eachSelector(tree, (selector, resolved, node) => {
          if (emptied.has(node)) {
            return;
          }
          const by = comments?.get(node);

          list.push({
            source: source.name,
            // As written, as `why` lists a rule kept: with its parents written in, a nested one can pass a million characters.
            selector,
            keptBy: by === undefined ? null : `${by.comment} at ${source.name}:${by.line}`,
            names: by === undefined ? ask(source, () => neededNames(resolved, of)) : [],
          });
        });

        return list;
      });

      kept.set(source, mergeNoted(lists));
    }

    return kept;
  }

  #used(): { usage: Usage; classes: Map<Source, Set<string>>; found: Found } {
    if (this.#usage === undefined) {
      throw new Error("the engine trims only once a scan's usage is given.");
    }

    return { usage: this.#usage, classes: this.#classes!, found: this.#found! };
  }

  #rebasedTree(target: Target, nodes: readonly Node[]): readonly Node[] {
    const { rebase: paths } = target;

    return paths === undefined ? nodes : rebaseTree(nodes, paths.from, paths.to, this.host.paths, paths.reach);
  }
}

// `tree` with the nodes of `joined` after its leading statements, each mapped to the start of its text.
function withJoined(tree: readonly Node[], joined: readonly (readonly Node[])[]): readonly Node[] {
  const css = joined.map((nodes) => serialize(nodes)).join("");

  if (css === "") {
    return tree;
  }

  const leading = leadingCount(tree);

  return [...tree.slice(0, leading), ...parseAt(css, 0), ...tree.slice(leading)];
}

/* One list of what a source dropped from the lists of its targets: every
   selector each list holds, as many times as the list that holds it most,
   since each import of a source writes the same rules. */
function mergeNoted<T>(lists: readonly (readonly T[])[]): T[] {
  const merged: T[] = [];
  const counts = new Map<string, number>();

  for (const list of lists) {
    const seen = new Map<string, number>();

    for (const dropped of list) {
      const key = JSON.stringify(dropped);
      const count = (seen.get(key) ?? 0) + 1;

      seen.set(key, count);
      if (count > (counts.get(key) ?? 0)) {
        counts.set(key, count);
        merged.push(dropped);
      }
    }
  }

  return merged;
}

/**
 * A source's CSS for the classes it claimed, checked to be a string, without the rules whose
 * elements, ids, or attributes the project does not show.
 */
async function cssOf(
  source: Source,
  classes: ReadonlySet<string>,
  found: Found,
  {
    entry,
    onDrop,
    onFoundDrop,
  }: {
    entry: string | undefined;
    onDrop: OnDrop | undefined;
    // Told of what the pass judging elements, ids, and attributes drops; `onDrop` when not given.
    onFoundDrop: OnDrop | undefined;
  },
): Promise<readonly Node[]> {
  const stylesheet = stylesheetOf(source);
  /* The class pass lists every name a selector it drops lacks, its elements,
     ids, and attributes too, which the pass after it would never see. */
  const missing = missingFinder(classes, found);
  const onClassDrop: OnDrop | undefined =
    onDrop && ((selector, _, resolved) => onDrop(selector, missing(resolved), resolved));
  if (stylesheet !== undefined) {
    const nodes = await askAsync(source, async () => {
      await stylesheet.withStacks(classes);

      return stylesheet.treeFor(classes, found.inside, onClassDrop);
    });

    // As `ask`, so a selector too long to write out for `onDrop` names the source.
    return ask(source, () => trimFound(nodes, found, onFoundDrop, true));
  }

  const css = await askAsync(source, () => source.css(classes, entry));

  if (typeof css !== "string") {
    throw new Error(`${source.name}: its CSS is ${css === null ? "null" : typeof css}, not a string.`);
  }

  const nodes = parseFile(source.name, css);

  return ask(source, () => trimFound(nodes, found, onFoundDrop, false));
}

// The size of `css` in UTF-8 bytes, as a file holds it.
function bytesOf(css: string): number {
  return new TextEncoder().encode(css).length;
}

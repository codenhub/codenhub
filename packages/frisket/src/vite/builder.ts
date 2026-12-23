import path from "node:path";

import { waitUntilWritten } from "@codenhub/file-scanner";

import type { RemovedSelector } from "../check.ts";
import { leadingCount } from "../core/compose.ts";
import { type Engine, type Target, withFirstStylesheet } from "../core/engine.ts";
import { realPathOf } from "../host.ts";
import type { FileEvent, ProjectScan } from "../plugins/scan.ts";
import { fileOf } from "../rebase.ts";
import { type DroppedSelector, type KeptSelector, writeReport } from "../report.ts";
import type { Kept } from "../savings.ts";
import { type Source, stylesheetOf } from "../source.ts";
import { parse, serialize } from "../syntax/index.ts";
import type { Mapping } from "../trim.ts";
import type { Dropped } from "../unreferenced.ts";
import { LABEL } from "./errors.ts";
import type { GuardEntry } from "./guard-client.ts";
import { GUARD_MODULE, guardEntriesOf } from "./guard.ts";
import { sourceMap } from "./map.ts";
import { writeIfChanged } from "./output.ts";

/**
 * An import a source replaces, and the file its CSS is written to, which the
 * import resolves to. `from` is the stylesheet an import of a file names, whose
 * relative paths the written CSS is rebased from.
 */
export interface ReplacedImport {
  source: Source;
  specifier: string;
  file: string;
  from?: string;
}

/** A stylesheet of a source's own, which the source names `name`, served as the virtual module `id`, its name ending in `.css`. */
export interface OwnModule {
  source: Source;
  name: string;
  id: string;
}

/** What a write changed: the files rewritten and the modules whose CSS changed. */
export interface Written {
  files: string[];
  modules: string[];
}

/** The CSS a stylesheet compiled from Sass, Less, or Stylus was trimmed to, mapped to the CSS compiled when Vite maps it. */
export interface Trimmed {
  css: string;
  mapping?: Mapping;
}

/* Where a write delivers a stylesheet: a file an import resolves to, with the stylesheet a source
   map names, an own module's CSS, or the CSS a stylesheet compiled from Sass, Less, or Stylus is trimmed to. */
type Destination = { file: string; from: string | undefined } | { id: string } | { compiled: Source };
type Delivered = Destination & { css: string; mapping: Mapping | undefined; isJoined: boolean };

/* An empty rule that ends a copy's leading `@import` rules, before the CSS of the presets without
   a delivery. Vite's inliner, postcss-import, moves each `@layer` statement among a stylesheet's
   leading imports above every file they inline, which would rank the presets' layers ahead of an
   imported preset's, unlike every other route; a rule ends those imports, and the plugin blanks it
   once Vite has inlined them. A rule left in place matches nothing. */
const ORDER_MARK = ":where(#frisket-keeps-order){}";

/** `css`, a copy written with the presets without a delivery, with {@link ORDER_MARK} after its leading imports. */
function withOrderMark(css: string): string {
  const nodes = parse(css);
  const imports = nodes
    .slice(0, leadingCount(nodes))
    .findLastIndex((node) => node.kind === "statement" && /^\s*@import\b/i.test(node.text));

  if (imports === -1) {
    return css;
  }

  // At the end of the import's own line, so no line a source map names moves.
  const end = serialize(nodes.slice(0, imports + 1)).length;

  return `${css.slice(0, end)}${ORDER_MARK}${css.slice(end)}`;
}

/** `css` with each {@link ORDER_MARK} blanked, its length kept, so the positions after it hold. */
export function withoutOrderMarks(css: string): string {
  return css.includes(ORDER_MARK) ? css.replaceAll(ORDER_MARK, " ".repeat(ORDER_MARK.length)) : css;
}

interface BuilderOptions {
  warn: (notice: string) => void;
  imports: readonly ReplacedImport[];
  modules: readonly OwnModule[];
  scan: ProjectScan;
  engine: Engine;
  maps: boolean;
  // The report to write after each write, resolved, or none.
  report?: string;
  // Whether the dev server's guard tests the removed selectors in the page.
  guard?: boolean;
  // The stylesheets that compose, which a change to the composed classes under a variant the project names rewrites.
  composing?: () => Iterable<string>;
}

/* The CSS of one configuration, written again as the files the scan reads
   change. A source whose classes did not change is not asked again, unless
   the elements, ids, or attributes the project names changed. Changes
   are handled one at a time, in the order they come, so two writes of one
   file never race and the last change is the one written. */
export class Builder {
  readonly #options: BuilderOptions;
  #queue: Promise<unknown> = Promise.resolve();
  // The classes each source was last written for; a source missing here is written on the next change.
  readonly #writtenFor = new Map<Source, ReadonlySet<string>>();
  // The elements, ids, and attributes every source was last written for.
  #namesWritten: ReadonlySet<string> | undefined;
  // What the packages' stylesheets were at the last write.
  #packagedVersion = 0;
  readonly #moduleCss = new Map<string, string>();
  readonly #annotations = new Map<string, string>();
  // For the report: the selectors each source last dropped, and what `dropUnreferenced` last dropped.
  readonly #droppedBy = new Map<Source, readonly DroppedSelector[]>();
  // For the report: the selectors each source last kept, and what kept each.
  readonly #keptBy = new Map<Source, readonly KeptSelector[]>();
  // For the guard: the selectors each source last removed, with nesting resolved, and what the page tests.
  readonly #removedBy = new Map<Source, readonly RemovedSelector[]>();
  #guardEntries: GuardEntry[] = [];
  // How much of each plain stylesheet its last write kept.
  readonly #kept = new Map<Source, Kept>();
  #unreferenced: readonly Dropped[] = [];
  // What a failed write changed, so the next write that succeeds still reports it.
  readonly #changed: Written = { files: [], modules: [] };
  // The notices given, each once, so a rewrite in the dev server repeats none.
  readonly #warned = new Set<string>();
  // How many writes ran, and the write and stylesheets the notices were last given for.
  #writes = 0;
  #noticedFor = "";
  // The classes under a variant no source claims that the last write found, as `md:btn-save`.
  #forms: string | undefined;
  // Of each stylesheet compiled from Sass, Less, or Stylus: the CSS Vite last compiled, its file as Vite names it, and the CSS last trimmed.
  readonly #compiledText = new Map<Source, string>();
  readonly #compiledFiles = new Map<Source, string>();
  readonly #trimmed = new Map<Source, Trimmed>();
  // The listed sources each source's copies import, which reach the page wherever that source does.
  readonly #imported = new Map<Source, Set<Source>>();

  private constructor(options: BuilderOptions) {
    this.#options = options;
  }

  // postcss-import leaves the input annotation in the importer. Vite adds the combined
  // map later. Blank ours without shifting the columns of anything that follows it.
  withoutAnnotations(css: string): string {
    if (css.includes("/*# sourceMappingURL=data:")) {
      for (const annotation of this.#annotations.values()) {
        css = css.replaceAll(annotation, () => " ".repeat(annotation.length));
      }
    }

    return css;
  }

  // Reads the project and writes the CSS of every source.
  static async start(options: BuilderOptions): Promise<Builder> {
    const builder = new Builder(options);

    await options.engine.load(options.warn);
    await options.scan.scanAll({ isStartup: true });
    await builder.#write();

    return builder;
  }

  // What the change rewrote: nothing when each source's classes are the ones it was written for.
  change(file: string, event: FileEvent): Promise<Written> {
    const { engine, scan } = this.#options;
    const changed = engine.sources.filter((source) => isStylesheetOf(source, file));

    if (changed.length === 0) {
      return this.#enqueue(() => scan.change(file, event));
    }

    /* A plain stylesheet changed: its rules, and the classes it claims, which
       decide the classes read from every file, and every plain stylesheet
       that composes, whose expansion may have read it. */
    return this.#enqueue(async () => {
      await waitUntilWritten(file);

      const composing = engine.sources.filter(
        (source) => !changed.includes(source) && stylesheetOf(source)?.composes() === true,
      );

      for (const source of [...changed, ...composing]) {
        // oxlint-disable-next-line no-await-in-loop -- one stylesheet at a time, so a failure names the first that failed
        await engine.update(source, { onNotice: this.#options.warn });
        this.#writtenFor.delete(source);
      }

      return this.#options.scan.reclaim();
    });
  }

  /**
   * The CSS Vite compiled `file`, the stylesheet of `source`, to, trimmed, and what else that
   * rewrote: CSS that differs from the last is read again, with the classes it claims.
   */
  async compiled(source: Source, file: string, css: string): Promise<{ trimmed: Trimmed; written: Written }> {
    const { engine } = this.#options;
    const written = await this.#enqueue(async () => {
      this.#compiledFiles.set(source, file);
      if (this.#compiledText.get(source) === css) {
        return false;
      }
      await engine.update(source, { text: css, onNotice: this.#options.warn });
      this.#compiledText.set(source, css);
      this.#writtenFor.delete(source);

      return this.#options.scan.reclaim();
    });

    return { trimmed: this.#trimmed.get(source)!, written };
  }

  // What reading the project again rewrote, which finds a file created where nothing watches.
  rescan(): Promise<Written> {
    return this.#enqueue(() => this.#options.scan.scanAll({ isStartup: false }));
  }

  // Every file the project's classes were read from.
  /** How much of each plain stylesheet the last write kept, in the order of `sources`. */
  // What each plain stylesheet kept, of the sources in `only` when it is given.
  kept(only?: ReadonlySet<Source>): Kept[] {
    return this.#options.engine.sources.flatMap((source) =>
      only === undefined || only.has(source) ? (this.#kept.get(source) ?? []) : [],
    );
  }

  files(): string[] {
    return this.#options.scan.files();
  }

  /**
   * The notices of class names built at runtime whose rules a stylesheet in `trimmed` dropped,
   * each once. Nothing is judged again while neither the last write nor `trimmed` has changed.
   */
  notices(trimmed: ReadonlySet<Source>): string[] {
    const { engine, scan } = this.#options;
    const noticedFor = `${this.#writes}:${engine.sources.map((source) => (trimmed.has(source) ? 1 : 0)).join("")}`;

    if (noticedFor === this.#noticedFor) {
      return [];
    }
    this.#noticedFor = noticedFor;

    const fresh = engine.notices(scan.root, trimmed).filter((notice) => !this.#warned.has(notice));

    for (const notice of fresh) {
      this.#warned.add(notice);
    }

    return fresh;
  }

  /**
   * `sources`, every listed source their copies import, at any depth, and, with the first
   * stylesheet, the presets without a delivery written with it.
   */
  withImported(sources: Iterable<Source>): Set<Source> {
    const reached = new Set(sources);

    // A set's loop visits what is added to it during the loop.
    for (const source of reached) {
      for (const imported of this.#imported.get(source) ?? []) {
        reached.add(imported);
      }
    }

    const joined = withFirstStylesheet(this.#options.engine.sources, LABEL);

    if (joined.first !== undefined && reached.has(joined.first)) {
      for (const source of joined.with) {
        reached.add(source);
      }
    }

    return reached;
  }

  // The classes the project's files show, the composed ones under a variant among them.
  classes(): Set<string> {
    return this.#options.scan.classes();
  }

  // What the guard tests in the page, as last written.
  guardEntries(): readonly GuardEntry[] {
    return this.#guardEntries;
  }

  // The CSS of the module `id`, as last written.
  moduleCss(id: string): string {
    return this.#moduleCss.get(id) ?? "";
  }

  #enqueue(read: () => Promise<boolean>): Promise<Written> {
    const handled = (async (before: Promise<unknown>) => {
      await before;
      await read();

      return this.#write();
    })(this.#queue);

    // A failed change does not stop the ones after it.
    this.#queue = Promise.allSettled([handled]);

    return handled;
  }

  async #write(): Promise<Written> {
    const { engine, imports, modules, scan, report, maps } = this.#options;
    const { claims } = engine;
    const shown = scan.classes();
    const names = scan.names();
    // A stylesheet that composes writes the classes under a variant the project names, so it is expanded again when they change.
    const forms = [...shown]
      .filter((word) => claims.isUnclaimedForm(word))
      .toSorted()
      .join(" ");

    engine.use({ classes: shown, names, modules: scan.modules(), built: scan.built(), files: scan.byFile() });
    this.#writes++;
    if (this.#forms !== undefined && forms !== this.#forms) {
      this.#changed.files.push(...(this.#options.composing?.() ?? []));
    }
    this.#forms = forms;

    if (!isSame(this.#namesWritten, names)) {
      this.#writtenFor.clear();
      this.#namesWritten = names;
    }

    // The plugin checked there is a stylesheet to write the presets without a delivery with.
    const joined = withFirstStylesheet(engine.sources, LABEL);
    const isOwnStale = (source: Source): boolean => !isSame(this.#writtenFor.get(source), engine.classesOf(source));
    // The first stylesheet is written again when a preset written with it is.
    const isStale = (source: Source): boolean =>
      isOwnStale(source) || (source === joined.first && joined.with.some(isOwnStale));
    /* A copy's import of another listed stylesheet names that one's copy in the same cache folder,
       each in a folder of its own there, since Vite inlines a CSS file's imports from disk, past every plugin. */
    const reach =
      (source: Source, copy: string) =>
      (file: string): string | undefined => {
        const real = fileOf(file);
        const cache = (each: string) => path.dirname(path.dirname(each));
        const reached = imports.find(
          (each) => each.from !== undefined && each.from === real && cache(each.file) === cache(copy),
        );

        if (reached !== undefined) {
          this.#imported.get(source)?.add(reached.source);
        }

        return reached?.file;
      };
    /* With `dropUnreferenced`, what one source declares another may read, so every
       source is written again when one is. */
    const stale = claims.isMentioning
      ? engine.sources.some(isStale)
        ? engine.sources
        : []
      : engine.sources.filter(isStale);
    const withFirst = (source: Source) => (source === joined.first ? { with: joined.with } : {});
    const targets: (Target & { delivery: Destination })[] = stale.flatMap(
      (source): (Target & { delivery: Destination })[] => {
        this.#writtenFor.delete(source);
        this.#imported.set(source, new Set());

        const sheet = stylesheetOf(source);

        return [
          ...(sheet?.isCompiled === true
            ? [{ source, isMapped: maps, ...withFirst(source), delivery: { compiled: source } }]
            : []),
          ...imports
            .filter((replaced) => replaced.source === source)
            .map(({ specifier, file, from }) => ({
              source,
              entry: specifier,
              isMapped: maps,
              ...withFirst(source),
              ...(from !== undefined && { rebase: { from, to: file, reach: reach(source, file) } }),
              delivery: { file, from: maps ? sheet?.file : undefined },
            })),
          ...modules.filter((own) => own.source === source).map(({ id }) => ({ source, delivery: { id } })),
        ];
      },
    );
    // Every target's CSS, or the first failure, before anything is written.
    const emitted = await engine.emit(targets, {
      isNoting: report !== undefined || this.#options.guard === true,
      ...(report !== undefined && { explaining: { cwd: scan.root } }),
    });
    const isPackageChanged = engine.packagedVersion !== this.#packagedVersion;

    this.#packagedVersion = engine.packagedVersion;
    // A package's stylesheet changed alone, as a linked one does, and may read what each source dropped.
    if (isPackageChanged && stale.length === 0) {
      this.#writtenFor.clear();

      return this.#write();
    }

    const written: Delivered[] = targets.map(({ delivery, with: joined = [] }, index) => ({
      ...delivery,
      css: emitted.outputs[index]!.css,
      mapping: emitted.outputs[index]!.mapping,
      isJoined: joined.length > 0,
    }));

    if (claims.isMentioning) {
      this.#unreferenced = emitted.unreferenced;
    }
    for (const target of written) {
      if ("file" in target) {
        // CSS imports read the cache directly, bypassing Vite's load and transform hooks.
        if (target.mapping && target.from) {
          const map = sourceMap(target.css, target.from, target.mapping);

          const annotation = `/*# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")} */`;

          this.#annotations.set(target.file, annotation);
          target.css += `\n${annotation}`;
        }
        if (target.isJoined) {
          target.css = withOrderMark(target.css);
        }
        // oxlint-disable-next-line no-await-in-loop -- one file at a time, so a failure names the first that failed
        if (await writeIfChanged(target.file, target.css)) {
          this.#changed.files.push(target.file);
        }
      } else if ("compiled" in target) {
        const file = this.#compiledFiles.get(target.compiled);

        // Vite compiles it again for its module to update.
        if (file !== undefined && this.#trimmed.get(target.compiled)?.css !== target.css) {
          this.#changed.files.push(file);
        }
        this.#trimmed.set(target.compiled, { css: target.css, mapping: target.mapping });
      } else if (this.#moduleCss.get(target.id) !== target.css) {
        this.#moduleCss.set(target.id, target.css);
        this.#changed.modules.push(target.id);
      }
    }
    for (const source of stale) {
      this.#writtenFor.set(source, engine.classesOf(source));
      this.#droppedBy.set(source, emitted.selectors.get(source) ?? []);
      this.#keptBy.set(source, emitted.kept.get(source) ?? []);
      this.#removedBy.set(source, emitted.removed.get(source) ?? []);

      const sheet = stylesheetOf(source);
      // Every import of a stylesheet gets the same rules, so the first tells. Only a build logs it, which maps nothing.
      const first = targets.findIndex((target) => target.source === source);

      if (sheet !== undefined && first !== -1) {
        this.#kept.set(source, { file: sheet.file, name: source.name, ...emitted.outputs[first]!.sizes!() });
      }
    }
    // Before the report, whose write can fail once the stylesheets are written.
    if (this.#options.guard && stale.length > 0) {
      const entries = guardEntriesOf(engine.sources.flatMap((source) => this.#removedBy.get(source) ?? []));

      if (JSON.stringify(entries) !== JSON.stringify(this.#guardEntries)) {
        this.#guardEntries = entries;
        this.#changed.modules.push(GUARD_MODULE);
      }
    }
    if (report !== undefined && stale.length > 0) {
      await this.#writeReport(report);
    }

    const changed = { files: [...new Set(this.#changed.files)], modules: [...new Set(this.#changed.modules)] };

    this.#changed.files = [];
    this.#changed.modules = [];

    return changed;
  }

  // The report of every source, as each last wrote it.
  async #writeReport(file: string): Promise<void> {
    await writeReport(file, this.#options.engine.report([this.#droppedBy], this.#unreferenced, [this.#keptBy]));
  }
}

function isSame(before: ReadonlySet<string> | undefined, after: ReadonlySet<string>): boolean {
  return before !== undefined && before.size === after.size && [...after].every((name) => before.has(name));
}

/* Whether `file`, a path the scan names, is the stylesheet `source` reads, by
   the path the system resolves. One compiled from Sass, Less, or Stylus reads
   the CSS Vite compiles instead, so its file is read as any other. */
function isStylesheetOf(source: Source, file: string): boolean {
  const stylesheet = stylesheetOf(source);

  return stylesheet !== undefined && !stylesheet.isCompiled && realPathOf(stylesheet.file) === realPathOf(file);
}

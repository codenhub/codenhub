import path from "node:path";

import { waitUntilWritten } from "@codenhub/file-scanner";

import type { RemovedSelector } from "../check.ts";
import type { Engine, Target } from "../core/engine.ts";
import { realPathOf } from "../host.ts";
import { claimedBy, type FileEvent, type ProjectScan } from "../plugins/scan.ts";
import type { Positions } from "../positions.ts";
import { fileOf } from "../rebase.ts";
import { type DroppedSelector, reportOf, writeReport } from "../report.ts";
import type { Kept } from "../savings.ts";
import { type Source, stylesheetOf } from "../source.ts";
import type { Dropped } from "../unreferenced.ts";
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
  positions?: Positions;
}

/* Where a write delivers a stylesheet: a file an import resolves to, with the stylesheet a source
   map names, an own module's CSS, or the CSS a stylesheet compiled from Sass, Less, or Stylus is trimmed to. */
type Destination = { file: string; from: string | undefined } | { id: string } | { compiled: Source };
type Delivered = Destination & { css: string; positions: Positions | undefined };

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
  readonly #moduleCss = new Map<string, string>();
  readonly #annotations = new Map<string, string>();
  // For the report: the selectors each source last dropped, and what `dropUnreferenced` last dropped.
  readonly #droppedBy = new Map<Source, readonly DroppedSelector[]>();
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
  // The classes under a variant no source claims that the last write found, as `md:btn-save`.
  #forms: string | undefined;
  // Of each stylesheet compiled from Sass, Less, or Stylus: the CSS Vite last compiled, its file as Vite names it, and the CSS last trimmed.
  readonly #compiledText = new Map<Source, string>();
  readonly #compiledFiles = new Map<Source, string>();
  readonly #trimmed = new Map<Source, Trimmed>();
  // The listed sources each source's copies import, which reach the page wherever that source does.
  readonly #imported = new Map<Source, Set<Source>>();
  // What the sources claimed when every file was last read, which decides the classes read from each.
  #claimed: string | undefined;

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
    await builder.#readAll(true);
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

      return this.#readIfClaimsChanged();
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

      return this.#readIfClaimsChanged();
    });

    return { trimmed: this.#trimmed.get(source)!, written };
  }

  /* Whether reading every file again changed the classes or names, when what
     the sources claim changed since the last read; a stylesheet edit that
     leaves the classes it claims, as a new color, reads no file. */
  async #readIfClaimsChanged(): Promise<boolean> {
    if (claimedBy(this.#options.engine.sources) === this.#claimed) {
      return false;
    }

    return this.#readAll(false);
  }

  /* Whether reading every file changed the classes or names. A file read before
     under the same claims, whose stamp is the same, keeps what it showed. */
  async #readAll(isStartup: boolean): Promise<boolean> {
    const claimed = claimedBy(this.#options.engine.sources);
    const isChanged = await this.#options.scan.scanAll({ isStartup, claimed });

    this.#claimed = claimed;

    return isChanged;
  }

  // What reading the project again rewrote, which finds a file created where nothing watches.
  rescan(): Promise<Written> {
    return this.#enqueue(() => this.#readAll(false));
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

  /** `sources`, and every listed source their copies import, at any depth. */
  withImported(sources: Iterable<Source>): Set<Source> {
    const reached = new Set(sources);

    // A set's loop visits what is added to it during the loop.
    for (const source of reached) {
      for (const imported of this.#imported.get(source) ?? []) {
        reached.add(imported);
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

    engine.use({ classes: shown, names, modules: scan.modules(), built: scan.built() });
    if (this.#forms !== undefined && forms !== this.#forms) {
      this.#changed.files.push(...(this.#options.composing?.() ?? []));
    }
    this.#forms = forms;

    for (const notice of engine.notices(scan.root)) {
      if (!this.#warned.has(notice)) {
        this.#warned.add(notice);
        this.#options.warn(notice);
      }
    }

    if (!isSame(this.#namesWritten, names)) {
      this.#writtenFor.clear();
      this.#namesWritten = names;
    }

    const isStale = (source: Source): boolean => !isSame(this.#writtenFor.get(source), engine.classesOf(source));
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
    const targets: (Target & { delivery: Destination })[] = stale.flatMap(
      (source): (Target & { delivery: Destination })[] => {
        this.#writtenFor.delete(source);
        this.#imported.set(source, new Set());

        const sheet = stylesheetOf(source);

        return [
          ...(sheet?.isCompiled === true ? [{ source, isMapped: maps, delivery: { compiled: source } }] : []),
          ...imports
            .filter((replaced) => replaced.source === source)
            .map(({ specifier, file, from }) => ({
              source,
              entry: specifier,
              isMapped: maps,
              ...(from !== undefined && { rebase: { from, to: file, reach: reach(source, file) } }),
              delivery: { file, from: maps ? sheet?.file : undefined },
            })),
          ...modules.filter((own) => own.source === source).map(({ id }) => ({ source, delivery: { id } })),
        ];
      },
    );
    // Every target's CSS, or the first failure, before anything is written.
    const emitted = await engine.emit(targets, { isNoting: report !== undefined || this.#options.guard === true });
    const written: Delivered[] = targets.map(({ delivery }, index) => ({
      ...delivery,
      css: emitted.outputs[index]!.css,
      positions: emitted.outputs[index]!.positions,
    }));

    if (claims.isMentioning) {
      this.#unreferenced = emitted.unreferenced;
    }
    for (const target of written) {
      if ("file" in target) {
        // CSS imports read the cache directly, bypassing Vite's load and transform hooks.
        if (target.positions && target.from) {
          const map = sourceMap(target.css, target.from, target.positions);

          const annotation = `/*# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")} */`;

          this.#annotations.set(target.file, annotation);
          target.css += `\n${annotation}`;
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
        this.#trimmed.set(target.compiled, { css: target.css, positions: target.positions });
      } else if (this.#moduleCss.get(target.id) !== target.css) {
        this.#moduleCss.set(target.id, target.css);
        this.#changed.modules.push(target.id);
      }
    }
    for (const source of stale) {
      this.#writtenFor.set(source, engine.classesOf(source));
      this.#droppedBy.set(source, emitted.selectors.get(source) ?? []);
      this.#removedBy.set(source, emitted.removed.get(source) ?? []);

      const sheet = stylesheetOf(source);
      // Every import of a stylesheet gets the same rules, so the first tells. Only a build logs it, which maps nothing.
      const first = targets.findIndex((target) => target.source === source);

      if (sheet !== undefined && first !== -1) {
        // The stylesheet before the trim, its paths rewritten as the first copy's are, as the command measures it.
        this.#kept.set(source, {
          file: sheet.file,
          before: Buffer.byteLength(emitted.outputs[first]!.untrimmed!()),
          after: Buffer.byteLength(written[first]!.css),
        });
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

  // The report of every source, in the configuration's order, each selector once though a source writes several entries.
  async #writeReport(file: string): Promise<void> {
    const selectors = this.#options.engine.sources.flatMap((source) => {
      const seen = new Set<string>();

      return (this.#droppedBy.get(source) ?? []).filter((dropped) => {
        const key = `${dropped.selector}\n${dropped.missing.join(" ")}`;

        if (seen.has(key)) {
          return false;
        }
        seen.add(key);

        return true;
      });
    });

    await writeReport(file, reportOf(selectors, this.#unreferenced));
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

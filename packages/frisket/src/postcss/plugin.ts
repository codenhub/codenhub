import fs from "node:fs";
import path from "node:path";

import { isInside } from "@codenhub/file-scanner";
import type {
  AtRule,
  ChildNode,
  Container,
  Document,
  Input,
  Plugin,
  Postcss,
  Result,
  Root,
  Source as PostcssSource,
  Stringifier,
} from "postcss";

import { loadConfig } from "../config.ts";
import { splitContent } from "../content.ts";
import { expandMapped, hasCompose } from "../core/compose.ts";
import { blocksOf } from "../core/conditions.ts";
import { Engine, withFirstStylesheet } from "../core/engine.ts";
import { COMPILED_NAME } from "../core/files.ts";
import { layerOrder, type Scope, TOP, within } from "../core/layers.ts";
import { presetImport } from "../core/packaged.ts";
import { slashed } from "../core/paths.ts";
import { variantTable } from "../core/variants.ts";
import { NODE_HOST } from "../host.ts";
import { pluginError } from "../plugins/errors.ts";
import { readOptions } from "../plugins/options.ts";
import { globBase, ProjectScan, projectStylesheets, type Walked } from "../plugins/scan.ts";
import { fileOf, NODE_PATHS } from "../rebase.ts";
import { type DroppedSelector, type KeptSelector, type Report, writeReport } from "../report.ts";
import { assertReadable, type Config, rebaseComposed, type Source, stylesheetOf } from "../source.ts";
import type { Mapping } from "../trim.ts";
import { type Dropped, mentionsInCss } from "../unreferenced.ts";
import { resolveImport, withoutPrefix } from "./resolve.ts";

const LABEL = "frisket/postcss";

// An import a source replaces: a package's by its name, a file's by the file, as the system resolves it.
interface Replaced {
  source: Source;
  specifier: string;
  file: string | undefined;
  /* For a `css()` entry that names no file, as a package's stylesheet named
     without `./node_modules/`, the file it names as an import would, so an
     import of that file reaches the source, which then fails to read it. */
  resolved: string | undefined;
}

// An `@import` of a stylesheet, read: what it names and what follows that, such as `layer(base)` or a media query.
interface Import {
  rule: AtRule;
  request: string;
  conditions: string;
}

/* The inputs of the rules the plugin wrote, trimmed already, so a run that finds them where an
   inliner wrote them in, as one that runs the plugin on each file it inlines, trims none again. */
const trimmedInputs = new WeakSet<Input>();

/**
 * Returns a PostCSS plugin that writes the CSS of `config`'s presets and stylesheets for the
 * classes the files under the working directory, and the files `content`
 * names, use. A stylesheet listed as `css(file)` is trimmed in place when
 * PostCSS processes that file, from the rules earlier plugins left. Each
 * `@import` a source replaces becomes the CSS the source writes for it, a listed stylesheet's inside the blocks its conditions name, and a source with a stylesheet of its own has it appended to
 * each stylesheet that imports the import it follows. Each `@compose` in a
 * stylesheet becomes the rules of the classes it names, after every plugin's
 * `Once`, so the files `postcss-import` inlines are expanded too. It goes before
 * `postcss-import`, which reads the imports left.
 *
 * @throws Error when Node.js is older than 24, or when `config` holds a key
 *   no configuration has or a `content` that is not an array of non-empty
 *   strings. The stylesheet's processing fails instead for a replaced import
 *   followed by another `@import`, one of a package's with conditions, one
 *   with conditions around a stylesheet that keeps an `@import`, a `content`
 *   entry that matches no file, a file the plugin cannot read, a report it
 *   cannot write, a source that fails, or a `@compose` it cannot expand.
 *
 * @param config - The presets and stylesheets to write and, optionally, `content`: what a
 *   `frisket.config.js` exports. Without it, or given an empty object, as a
 *   host that names plugins in JSON passes, the plugin loads the config file
 *   the command reads from the working directory when it first runs, and fails
 *   the stylesheet's processing when there is none or it exports a list of
 *   configs, which only the command builds.
 * @returns The PostCSS plugin.
 */
export const frisket = (config?: Config): Plugin => {
  let given = isUnset(config) ? undefined : setupOf(config!);
  // Until other plugins have resolved rebased paths, the nodes belong to the importer.
  const originals = new WeakMap<Input, { input: Input; map: Mapping }>();
  let loading: Promise<Setup> | undefined;
  let kept: { cwd: string; setup: Setup; scan: ProjectScan } | undefined;
  /* The project read: one scan for this plugin and working directory, kept
     between runs, so a run reads again only the files changed since the one before. */
  const scanned = async (setup: Setup): Promise<ProjectScan> => {
    const cwd = process.cwd();

    if (kept?.cwd !== cwd || kept.setup !== setup) {
      kept = {
        cwd,
        setup,
        scan: new ProjectScan({
          label: LABEL,
          rootName: "the working directory",
          root: fs.realpathSync.native(cwd),
          viteRoot: cwd,
          skip: [],
          content: setup.content,
          isScanning: setup.isScanning,
          keep: setup.keep,
          claims: setup.engine.claims,
          walked: setup.walked,
        }),
      };
      setup.walked = undefined;
    }
    await kept.scan.scanAll({ isStartup: true });

    return kept.scan;
  };
  // The notices given, each once, so a stylesheet processed again or another one repeats none.
  const warned = new Set<string>();
  const warnOnce = (result: Result, notice: string): void => {
    if (!warned.has(notice)) {
      warned.add(notice);
      result.warn(notice, { plugin: "frisket" });
    }
  };
  // The stylesheets whose run loaded the sources' stylesheets, a listed one with the text PostCSS handed over.
  const loaded = new WeakSet<Root>();
  /* Each stylesheet as PostCSS hands it over, with what earlier plugins
     changed, before this one replaces an import, for the classes no source composes. */
  const handedOver = new WeakMap<Root, string>();
  /* One run at a time: a run loads the sources' stylesheets, the one it
     processes with the text PostCSS hands over, and clears the claims every
     run reads, then awaits the scan, so a bundler running two stylesheets at
     once would trim one with the other's text. */
  let turn: Promise<void> = Promise.resolve();
  const oneAtATime = async <T>(work: () => Promise<T>): Promise<T> => {
    const before = turn;
    let release = (): void => undefined;

    turn = new Promise((resolve) => {
      release = resolve;
    });
    await before;
    try {
      return await work();
    } finally {
      release();
    }
  };
  // Whether a listed file could not be read, so the next run sets the configuration up again.
  let isStale = false;
  const setUp = async (): Promise<Setup> => {
    if (given !== undefined) {
      if (isStale) {
        given = setupOf(config!);
        isStale = false;
      }

      return given;
    }
    loading ??= loadSetup();

    try {
      return await loading;
    } catch (error) {
      // Not kept, so a config written after the failure is read on the next run.
      loading = undefined;
      throw error;
    }
  };
  // The setup whose listed files could all be read, checked on the first run that used it.
  let checked: Setup | undefined;
  /* The setup, once each file it lists can be read, as the other routes find
     when they start. Not when `frisket()` is called: Vite keeps a PostCSS
     config that failed to load until its server restarts. */
  const ready = async (): Promise<Setup> => {
    const setup = await setUp();

    if (checked !== setup) {
      try {
        assertReadable(setup.sources);
      } catch (error) {
        /* Set up again on the next run, so a listed file created since is
           matched by its path, which a missing one has none of. */
        if (given === undefined) {
          loading = undefined;
        } else {
          isStale = true;
        }
        throw pluginError(LABEL, error instanceof Error ? error.message : String(error));
      }
      checked = setup;
    }

    return setup;
  };
  // What `Once` wrote into each stylesheet, which the rules an inliner writes in after it are judged with.
  const wroteIn = new WeakMap<
    Root,
    {
      entries: ReadonlyMap<Replaced, readonly Scope[]>;
      sheets: readonly string[];
      selectors: ReadonlyMap<Source, readonly DroppedSelector[]>;
      kept: ReadonlyMap<Source, readonly KeptSelector[]>;
      dropped: readonly Dropped[];
    }
  >();
  /* The rules an import inliner after the plugin, as `postcss-import`, wrote into `root` from a
     listed stylesheet's file, a level down or more, where `Once` saw no `@import`. The last copy
     of each under each set of the blocks the inliner wrote around it, as a bundle keeps it and a
     browser lets the later copy win, in the runs the rules of the files it imports split it
     into, becomes its trimmed rules, each inside whatever blocks hold the run it came from,
     judged with what `Once` wrote; an earlier copy under the same conditions, including one
     duplicated by a direct import `Once` wrote, is
     removed, and an `@layer` statement where it stood names the layers it named first. A listed
     stylesheet's rules are trimmed as they stand, with what plugins after the inliner changed,
     as those of a stylesheet PostCSS processes are. */
  const trimInlined = async (root: Root, postcss: Postcss, result: Result): Promise<void> => {
    const setup = await ready();

    if (setup.replaced.length === 0) {
      return;
    }

    const from = root.source?.input.file;
    const self = from === undefined ? undefined : listedAs(setup.replaced, from);
    const before = wroteIn.get(root);
    // Each entry's copies, in order: the runs of each, and the blocks around it.
    const copies = new Map<Replaced, { around: string; runs: ChildNode[][] }[]>();
    // The runs removed: of an import of the stylesheet itself, which a browser skips, and of the copies not kept.
    const skipped: ChildNode[][] = [];
    const removed: ChildNode[][] = [];

    for (const { entry, nodes } of inlinedRuns(root, listedByInput(setup.replaced, from))) {
      const each = copies.get(entry) ?? [];
      const last = each.at(-1);

      if (entry.source === self) {
        skipped.push(nodes);
      } else if (alsoWritten(before?.entries.get(entry), nodes[0]!)) {
        removed.push(nodes);
      } else if (last !== undefined && continues(last.runs.at(-1)!, nodes)) {
        last.runs.push(nodes);
      } else {
        const { path, conditions } = scopeOf(nodes[0]!);

        copies.set(entry, [...each, { around: `${path.join(".")} ${conditions}`, runs: [nodes] }]);
      }
    }

    /* The runs of each entry's copies kept, in order: the last under each set of conditions, each
       inside the blocks it differs from the others by, which its trimmed rules go in. */
    const kept = new Map<Replaced, ChildNode[][][]>();

    for (const [entry, each] of copies) {
      if (each.length === 1) {
        kept.set(entry, [each[0]!.runs]);
        continue;
      }

      /* The conditions of a copy are the blocks around it and those the inliner wrote around its
         rules, which postcss-import gives the file's source as it gives its rules: two copies of
         the file under the same conditions read the same. */
      const conditions = each.map((copy) => `${copy.around}\n${copy.runs.flat().join("")}`);
      const last = new Map(conditions.map((key, index) => [key, index]));
      const lasts = each.filter((_, index) => last.get(conditions[index]!) === index).map((copy) => copy.runs);
      const inside = insideBlocks(lasts);

      kept.set(entry, inside ?? [lasts.at(-1)!]);
      removed.push(
        ...each.filter((_, index) => last.get(conditions[index]!) !== index).flatMap((copy) => copy.runs),
        ...(inside === undefined ? lasts.slice(0, -1).flat() : []),
      );
    }
    if (kept.size > 0) {
      await oneAtATime(async () => {
        const { sources, report, engine, joined } = setup;
        const wasLoaded = loaded.has(root);
        /* The presets without a delivery go with the first stylesheet, as in `Once`, when the
           inliner wrote it in: a copy `Once` wrote is removed above, so it is never kept twice. */
        const isJoining = joined.first !== undefined && [...kept.keys()].some(({ source }) => source === joined.first);
        const trimmedHere = new Set([...kept.keys()].map(({ source }) => source));

        if (isJoining) {
          for (const source of joined.with) {
            trimmedHere.add(source);
          }
        }

        await loadOrFail(() => engine.load(warnTo(result)));
        loaded.add(root);
        if (self !== undefined) {
          await loadOrFail(() => engine.update(self, { text: handedOver.get(root) }));
        }

        // Read before each listed stylesheet takes the text written in, as `Once` reads it, so only the files changed since are read again.
        const scan = await scanned(setup);
        const reads = new Map<Replaced, ReturnType<typeof originsOf> & { starts: number[] }>();

        for (const [entry, [runs]] of kept) {
          if (stylesheetOf(entry.source) !== undefined) {
            // The runs as one stylesheet, as the file reads, and where each starts in it.
            const clones = runs!.map((nodes) => nodes.map((node) => node.clone()));
            const at = new Map<ChildNode, number>();
            const read = {
              ...originsOf(postcss.root().append(clones.flat()), postcss.stringify, at),
              starts: clones.map((nodes) => at.get(nodes[0]!)!),
            };

            reads.set(entry, read);
            // oxlint-disable-next-line no-await-in-loop -- one stylesheet at a time, so a failure names the first that failed
            await loadOrFail(() => engine.update(entry.source, { text: read.text }));
          }
        }

        const cwd = process.cwd();

        engine.use(scan.usage());

        // Judged with what `Once` wrote and what each listed stylesheet neither writes mentions.
        const writers = new Set([
          self,
          ...[...(before?.entries.keys() ?? [])].map(({ source }) => source),
          ...trimmedHere,
        ]);
        const {
          outputs,
          selectors,
          unreferenced,
          kept: keptHere,
        } = await engine.emit(
          [...kept.keys()].map((entry) => ({
            source: entry.source,
            entry: entry.specifier,
            isMapped: true,
            ...(isJoining && entry.source === joined.first ? { with: joined.with } : {}),
          })),
          {
            isNoting: report !== undefined,
            ...(report !== undefined && { explaining: { cwd } }),
            read: () => {
              const names = mentionsOf(sources.filter((source) => !writers.has(source)));

              for (const sheet of before?.sheets ?? []) {
                mentionsInCss(sheet, names);
              }

              return names;
            },
          },
        );

        // Only for what this run trims: a listed stylesheet it does not write lost no rules here.
        for (const notice of engine.notices(cwd, trimmedHere)) {
          warnOnce(result, notice);
        }
        if (report !== undefined) {
          await writeReportOrFail(
            path.resolve(cwd, report),
            engine.report(
              [before?.selectors ?? new Map(), selectors],
              [...(before?.dropped ?? []), ...unreferenced],
              [before?.kept ?? new Map(), keptHere],
            ),
          );
        }
        for (const [index, [entry, each]] of [...kept].entries()) {
          const read = reads.get(entry);
          const { css, mapping: map } = outputs[index]!;
          const sheet = postcss.parse(css, { from: each[0]![0]![0]!.source?.input.file });
          // The rules for each run: those from where it starts in the file on, and a source's all for the first.
          const placed = each[0]!.map((): ChildNode[] => []);

          for (const node of sheet.nodes) {
            const at = read === undefined ? 0 : map!.original(node.source!.start!.offset).offset;

            placed[Math.max(0, read?.starts.findLastIndex((start) => start <= at) ?? 0)]!.push(node);
          }
          sheet.walk((node) => {
            if (read !== undefined) {
              node.source = read.origins.get(map!.original(node.source!.start!.offset).offset) ?? node.source;
            }
            trimmedInputs.add(node.source!.input);
          });
          // Each copy after the first is read the same, and a copy whose runs differ takes the rest at its last.
          for (const [copy, runs] of each.entries()) {
            for (const [run, nodes] of runs.entries()) {
              const rules = run === runs.length - 1 ? placed.slice(run).flat() : (placed[run] ?? []);

              nodes[0]!.replaceWith(copy === 0 ? rules : rules.map((node) => node.clone()));
              for (const node of nodes.slice(1)) {
                node.remove();
              }
            }
          }
        }
        dependOn(
          result,
          [...kept.keys()].flatMap((entry) => [
            entry.file ?? entry.resolved,
            ...[...(stylesheetOf(entry.source)?.composedFrom() ?? [])].map((giver) =>
              fileOfListed(setup.replaced, giver),
            ),
          ]),
          from,
        );
        if (!wasLoaded) {
          watchScanned(result, scan, setup.content, from);
        }
      });
    }
    nameLayersOf(root, removed);
    for (const node of [...skipped, ...removed].flat()) {
      node.remove();
    }
  };

  return {
    postcssPlugin: "frisket",
    async Once(root, { postcss, result }) {
      handedOver.set(root, root.toString());

      const setup = await ready();
      const { sources, report, replaced, own, joined } = setup;

      if (setup.isUnsourced && sources.length === 0) {
        warnOnce(
          result,
          "the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in stylesheets.",
        );
      }
      const from = root.source?.input.file;
      const self = from === undefined ? undefined : listedAs(replaced, from);
      const imports = importsOf(root);
      const dir = from === undefined ? process.cwd() : path.dirname(from);
      const byFile = replaced.some(({ file, resolved }) => file !== undefined || resolved !== undefined);
      const matchesIn = (found: readonly Import[]) =>
        found.flatMap((imported) => {
          // Resolved once, and only when a source replaces a file.
          const target = byFile ? resolveImport(imported.request, dir) : undefined;
          // A stylesheet compiled from Sass, Less, or Stylus is trimmed only as its build hands it over.
          const match = replaced.find(
            (candidate) =>
              stylesheetOf(candidate.source)?.isCompiled !== true && isImportOf(candidate, imported.request, target),
          );

          return match === undefined ? [] : [{ imported, match }];
        });
      const matched = matchesIn(imports);
      const appended = own.filter((source) =>
        imports.some(({ request }) => "after" in source.delivery && withoutPrefix(request) === source.delivery.after),
      );

      if (self === undefined && matched.length === 0 && appended.length === 0) {
        return;
      }
      assertReplaceable(imports, matched);
      await oneAtATime(async () => {
        const { engine } = setup;

        // A plain stylesheet may have changed since the run before, and with it the classes it claims.
        await loadOrFail(() => engine.load(warnTo(result)));
        loaded.add(root);
        /* The stylesheet being processed is trimmed as PostCSS hands it over,
           with what earlier plugins changed, rather than as the file reads. */
        const read = self === undefined ? undefined : originsOf(root, postcss.stringify);

        if (self !== undefined) {
          await loadOrFail(() => engine.update(self, { text: read!.text }));
        }

        const cwd = process.cwd();
        const scan = await scanned(setup);

        const usage = scan.usage();

        engine.use(usage);

        /* Judged together, so a custom property one source declares and another reads stays,
           with what each listed stylesheet this run does not write mentions. */
        const writtenHere = new Set([self, ...matched.map(({ match }) => match.source)]);
        // The presets without a delivery go with the first stylesheet, once, where this run writes it.
        const isJoining = joined.first !== undefined && writtenHere.has(joined.first);
        const withFirst = (source: Source | undefined) =>
          isJoining && source === joined.first ? { with: joined.with } : {};

        if (isJoining) {
          for (const source of joined.with) {
            writtenHere.add(source);
          }
        }

        // An inliner runs only after Once, too late to save a declaration that
        // only a nested preset reads. Include the CSS the preset will generate.
        const indirect = replaced.filter(
          (entry) =>
            stylesheetOf(entry.source) === undefined &&
            usage.names.has(presetImport(entry.specifier)) &&
            !matched.some(({ match }) => match === entry),
        );
        const mentions = mentionsOf(sources.filter((source) => !writtenHere.has(source)));

        if (indirect.length > 0) {
          const preview = await engine.emit(
            indirect.map(({ source, specifier }) => ({ source, entry: specifier })),
            { isDropping: false },
          );

          for (const sheet of preview.outputs) {
            mentionsInCss(sheet.css, mentions);
          }
        }
        const {
          outputs,
          selectors,
          unreferenced,
          kept,
          report: written,
        } = await engine.emit(
          [
            // Its own relative paths already start from where it is.
            ...(self === undefined ? [] : [{ source: self, isMapped: true, ...withFirst(self) }]),
            ...matched.map(({ match }, index) => ({
              source: match.source,
              entry: match.specifier,
              isMapped: true,
              // Once, where its first import is.
              ...(matched.findIndex((each) => each.match.source === match.source) === index && self !== match.source
                ? withFirst(match.source)
                : {}),
              ...(match.file === undefined || from === undefined ? {} : { rebase: { from: match.file, to: from } }),
            })),
            ...appended.map((source) => ({ source })),
          ],
          {
            isNoting: report !== undefined,
            ...(report !== undefined && { explaining: { cwd } }),
            read: () => mentions,
          },
        );

        // Only for what this run trims: a listed stylesheet it does not write lost no rules here.
        for (const notice of engine.notices(cwd, new Set([...writtenHere].filter((source) => source !== undefined)))) {
          warnOnce(result, notice);
        }
        if (report !== undefined) {
          await writeReportOrFail(path.resolve(cwd, report), written);
        }
        let rest = outputs;

        if (self !== undefined) {
          const { css, mapping: ownMap } = rest[0]!;
          const sheet = postcss.parse(css, { from });

          // Each node keeps the source of the node it came from, in the file or from an earlier plugin.
          sheet.walk((node) => {
            node.source = read!.origins.get(ownMap!.original(node.source!.start!.offset).offset) ?? node.source;
            trimmedInputs.add(node.source!.input);
          });
          root.removeAll();
          root.append(sheet.nodes);
          rest = rest.slice(1);
        }

        let firstRule: Import | undefined;
        const entries = new Map<Replaced, Scope[]>();

        // Trimming the stylesheet keeps its imports, in order, so they are the ones matched before.
        for (const [index, { imported, match }] of (self === undefined
          ? matched
          : matchesIn(importsOf(root))
        ).entries()) {
          const { css, mapping: map } = rest[index]!;
          const sheet = postcss.parse(css, { from });

          trimmedInputs.add(sheet.source!.input);
          if (map) {
            const input = new postcss.Input(map.text, { from: stylesheetOf(match.source)!.file });

            trimmedInputs.add(input);
            originals.set(sheet.source!.input, { input, map });
          }
          // A listed stylesheet's rules go inside the blocks its import's conditions name, as a browser applies them.
          const blocks = blocksOf(imported.conditions).map(({ name, params }) =>
            postcss.atRule({
              name,
              params,
              source: imported.rule.source,
              raws: { afterName: params === "" ? "" : " ", between: "", after: "" },
            }),
          );
          const kept = sheet.nodes.find((node) => node.type === "atrule" && node.name.toLowerCase() === "import");

          if (firstRule !== undefined && kept !== undefined) {
            throw imported.rule.error(
              pluginError(
                LABEL,
                `@import "${imported.request}" contains ${kept.toString()} after rules from @import "${firstRule.request}", where it is ignored; inline the nested import first.`,
              ).message,
              { plugin: "frisket" },
            );
          }
          if (blocks.length > 0 && kept !== undefined) {
            throw imported.rule.error(
              pluginError(
                LABEL,
                `@import "${imported.request}" has conditions (${imported.conditions}), which frisket cannot write around the ${kept.toString()} it holds; import it plainly.`,
              ).message,
              { plugin: "frisket" },
            );
          }
          if (blocks.length > 0 || sheet.nodes.some(endsImports)) {
            firstRule ??= imported;
          }
          const scopes = entries.get(match) ?? [];

          scopes.push(within(TOP, blocksOf(imported.conditions)));
          entries.set(match, scopes);
          blocks
            .slice(1)
            .reduce((outer, block) => outer.append(block) && block, blocks[0])
            ?.append(sheet.nodes);
          imported.rule.replaceWith(blocks[0] ?? sheet.nodes);
        }
        for (const { css } of rest.slice(matched.length)) {
          const sheet = postcss.parse(css, { from });

          trimmedInputs.add(sheet.source!.input);
          root.append(sheet.nodes);
        }
        wroteIn.set(root, {
          entries,
          sheets: outputs.map(({ css }) => css),
          selectors,
          kept,
          dropped: unreferenced,
        });
        /* Each listed stylesheet inlined, and each one whose rules a `@compose` in what this run
           wrote copied, which a bundler reads no other way, so editing it runs this one again. */
        const givers = [self, ...matched.map(({ match }) => match.source)].flatMap((source) => [
          ...((source && stylesheetOf(source)?.composedFrom()) ?? []),
        ]);

        dependOn(
          result,
          [
            ...matched.map(({ match }) => match.file ?? match.resolved),
            ...givers.map((giver) => fileOfListed(replaced, giver)),
          ],
          from,
        );

        watchScanned(result, scan, setup.content, from);
      });
    },
    /* After every plugin's `Once`, so a rule `postcss-import` brings in from
       another file is expanded too. */
    async OnceExit(root, { postcss, result }) {
      if (given === undefined || given.sources.some((source) => stylesheetOf(source) !== undefined)) {
        const shift = endShiftOf(postcss);

        root.walk((node) => {
          const source = node.source;
          const original = source && originals.get(source.input);

          if (source?.start && original) {
            const { input, map } = original;

            node.source = {
              input,
              start: location(map, source.start.offset),
              end: source.end && location(map, source.end.offset, shift),
            };
          }
        });
      }
      await trimInlined(root, postcss, result);

      const css = root.toString();

      if (!hasCompose(css)) {
        return;
      }

      const setup = await ready();
      const { sources } = setup;
      const from = root.source?.input.file;
      // The sources whose rules the expansion copies, each listed one's file a dependency.
      const givers = new Set<Source>();
      let expanded: { css: string; mapping: Mapping };

      try {
        expanded = await oneAtATime(async () => {
          // A run that only composes loaded nothing, and a plain stylesheet may have changed since the run before.
          if (!loaded.has(root)) {
            await loadOrFail(() => setup.engine.load(warnTo(result)));
          }

          // The composed classes under a variant the project names, read only when a source gives variants.
          let shown = new Set<string>();

          if (Object.keys(variantTable(sources).table).length > 0) {
            const scan = await scanned(setup);

            shown = scan.classes();
            // A run whose `Once` read nothing, so editing a page that names a new one runs this stylesheet again.
            if (!loaded.has(root)) {
              watchScanned(result, scan, setup.content, from);
            }
          }

          // A listed stylesheet's classes come as its own, after the other sources', not again as a source's.
          const self = from === undefined ? undefined : listedAs(setup.replaced, from);

          return expandMapped(css, {
            file: from === undefined ? "the stylesheet" : slashed(path.relative(process.cwd(), from), path.sep),
            sources: self === undefined ? sources : sources.filter((source) => source !== self),
            rebase: rebaseComposed(from, NODE_PATHS, givers),
            under: (candidate) => shown.has(candidate),
            stacked: shown,
            asWritten: handedOver.get(root),
          });
        });
      } catch (error) {
        if (error instanceof Error && error.message.startsWith(`${LABEL}: `)) {
          throw error;
        }
        throw pluginError(LABEL, error instanceof Error ? error.message : String(error), error);
      }
      // Expansion reparses the whole root, including the files inlined by other plugins.
      const { origins } = originsOf(root, postcss.stringify);
      const sheet = postcss.parse(expanded.css, { from });

      sheet.walk((node) => {
        node.source = origins.get(expanded.mapping.source(node.source!.start!.offset)) ?? node.source;
      });
      root.removeAll();
      root.append(sheet.nodes);
      dependOn(
        result,
        [...givers].map((giver) => fileOfListed(setup.replaced, giver)),
        from,
      );
    },
  } satisfies Plugin;
};

frisket.postcss = true;

// The stylesheet's text, and each node's source by the offset it starts at in that text.
function originsOf(
  root: Root,
  stringify: Stringifier,
  // Where each of the root's nodes starts in the text, when given.
  starts?: Map<ChildNode, number>,
): { text: string; origins: Map<number, PostcssSource> } {
  const origins = new Map<number, PostcssSource>();
  let text = "";

  stringify(root, (part, node, type) => {
    if (node?.source && type !== "end") {
      origins.set(text.length, node.source);
    }
    if (starts !== undefined && node !== undefined && node.parent === root && !starts.has(node as ChildNode)) {
      starts.set(node as ChildNode, text.length);
    }
    text += part;
  });

  return { text, origins };
}

/* `shift` is how far past a node's last character PostCSS counts its end offset, from
   `endShiftOf`; a start offset is the character itself. PostCSS counts lines and columns from one. */
function location(map: Mapping, at: number, shift = 0) {
  const { line, column, offset } = map.original(at - shift);

  return { line: line + 1, column: column + 1, offset: offset + shift };
}

/* 1 where the running PostCSS counts a node's end offset past its last character, as 8.4.31
   and later do, and 0 where it counts that character, as 8.4.0 and earlier do. */
function endShiftOf(postcss: Postcss): number {
  const probe = "a{}";

  return postcss.parse(probe).first!.source!.end!.offset - (probe.length - 1);
}

/* What each plain stylesheet among `sources` mentions, as this run read it,
   for `dropUnreferenced`: a bundler processes a listed stylesheet in a run of
   its own, so what it reads stays. A compiled one's own file is read by the
   scan already. */
function mentionsOf(sources: readonly Source[]): Set<string> {
  const names = new Set<string>();

  for (const source of sources) {
    const sheet = stylesheetOf(source);

    if (sheet !== undefined && !sheet.isCompiled) {
      mentionsInCss(sheet.composes() ? sheet.untrimmed() : sheet.text(), names);
    }
  }

  return names;
}

// The notices of loading the sources' stylesheets, as warnings of the stylesheet processed.
function warnTo(result: Result): (notice: string) => void {
  return (notice) => result.warn(notice, { plugin: "frisket" });
}

// The config file's setup, failing as the plugin does.
async function loadSetup(): Promise<Setup> {
  let config: Config;

  try {
    config = await loadConfig(undefined, process.cwd(), "or pass frisket({ stylesheets: [...] })");
  } catch (error) {
    throw pluginError(LABEL, error instanceof Error ? error.message : String(error), error);
  }

  return setupOf(config);
}

// What a configuration sets up, read once.
interface Setup {
  sources: readonly Source[];
  content: readonly string[];
  isScanning: boolean;
  keep: ReturnType<typeof readOptions>["keep"];
  report: string | undefined;
  engine: Engine;
  replaced: Replaced[];
  own: Source[];
  // The first listed stylesheet, and the presets without a delivery written with it.
  joined: ReturnType<typeof withFirstStylesheet>;
  // No sources given, so the project's own stylesheets stand in for them.
  isUnsourced: boolean;
  // The walk that listed them, until a scan reads it.
  walked: Walked | undefined;
}

function setupOf(config: Config): Setup {
  const {
    sources: given,
    content,
    isScanning,
    keep,
    languages,
    dropUnreferenced: kinds,
    report,
  } = readOptions(LABEL, config, process.cwd());
  const isUnsourced = given.length === 0;
  // Listed once, as the plugin starts: a stylesheet added later ships whole until it starts again.
  const { sources, walked } = isUnsourced
    ? projectStylesheets(LABEL, fs.realpathSync.native(process.cwd()))
    : { sources: given, walked: undefined };

  return {
    sources,
    content,
    isScanning,
    keep,
    report,
    engine: new Engine({ sources, keep, kinds, languages, host: NODE_HOST }),
    replaced: sources.flatMap((source) =>
      "replaces" in source.delivery
        ? source.delivery.replaces.map((specifier) => {
            const file = fileOf(specifier);
            const resolved =
              file === undefined && stylesheetOf(source) !== undefined
                ? resolveImport(specifier, process.cwd())
                : undefined;

            return { source, specifier, file, resolved };
          })
        : [],
    ),
    own: sources.filter((source) => "module" in source.delivery),
    joined: withFirstStylesheet(sources, LABEL),
    isUnsourced,
    walked,
  };
}

// No configuration, or an empty object, as a host that names plugins in JSON passes.
function isUnset(config: Config | undefined): boolean {
  return config === undefined || (typeof config === "object" && config !== null && Object.keys(config).length === 0);
}

// The stylesheet's `@import` rules, each with what it names: a string or a `url()`.
function importsOf(root: Root): Import[] {
  const imports: Import[] = [];

  root.each((node) => {
    if (node.type !== "atrule" || node.name.toLowerCase() !== "import") {
      return;
    }

    const read = /^(?:url\((?:\s*(["'])(.*?)\1\s*\)|([^)]*)\))|(["'])(.*?)\4)\s*(.*)$/is.exec(node.params.trim());

    if (read !== null) {
      imports.push({ rule: node, request: read[2] ?? read[3]?.trim() ?? read[5] ?? "", conditions: read[6] ?? "" });
    }
  });

  return imports;
}

// The file a listed stylesheet's import reaches, or `undefined` for a source with no file.
function fileOfListed(replaced: readonly Replaced[], source: Source): string | undefined {
  const entry = replaced.find((candidate) => candidate.source === source);

  return entry?.file ?? entry?.resolved;
}

/* Each of `files` once, as a file the stylesheet `from` was written from, so a
   bundler that watches runs it again when one changes. */
function dependOn(result: Result, files: readonly (string | undefined)[], from: string | undefined): void {
  for (const file of new Set(files)) {
    if (
      file !== undefined &&
      !result.messages.some((message) => message.type === "dependency" && message.file === file)
    ) {
      result.messages.push({ type: "dependency", plugin: "frisket", file, parent: from });
    }
  }
}

/* Each run of consecutive nodes in one parent that `listed` finds a listed stylesheet's file
   wrote, in the order they come. The nodes of a run are not looked into. */
function inlinedRuns(
  container: Container,
  listed: (node: ChildNode) => Replaced | undefined,
  runs: { entry: Replaced; nodes: ChildNode[] }[] = [],
): { entry: Replaced; nodes: ChildNode[] }[] {
  let run: { entry: Replaced; nodes: ChildNode[] } | undefined;

  for (const node of container.nodes ?? []) {
    const entry = listed(node);

    if (entry === undefined) {
      run = undefined;
      if ((node.type === "rule" || node.type === "atrule") && node.nodes !== undefined) {
        inlinedRuns(node, listed, runs);
      }
    } else if (run?.entry === entry) {
      run.nodes.push(node);
    } else {
      run = { entry, nodes: [node] };
      runs.push(run);
    }
  }

  return runs;
}

/* The layers `node` itself names, standing in `scope`, and where its children stand, if it has
   any. A block of conditions, as `@media`, names its layers only where its conditions apply. An
   `@import` is not read, as an inliner moves the ones it keeps to the top. */
function layersAt(node: ChildNode, scope: Scope): { named: Scope[]; inner?: Scope } {
  const name = node.type === "atrule" ? node.name.toLowerCase() : undefined;

  if (node.type === "atrule" && name === "layer") {
    if (node.nodes === undefined) {
      return { named: node.params.split(",").map((each) => within(scope, [{ name: "layer", params: each }])) };
    }

    const inner = within(scope, [{ name: "layer", params: node.params }]);

    return { named: [inner], inner };
  }
  if (node.type === "atrule" && (name === "media" || name === "supports" || name === "container")) {
    return { named: [], inner: { path: scope.path, conditions: `${scope.conditions}@${name} ${node.params}{` } };
  }

  return { named: [], inner: "nodes" in node && node.nodes !== undefined ? scope : undefined };
}

// Where `node` stands, inside the blocks around it.
function scopeOf(node: ChildNode): Scope {
  const around: ChildNode[] = [];

  let block: Container | Document | undefined = node.parent;

  while (block !== undefined && block.type !== "root" && block.type !== "document") {
    around.unshift(block as ChildNode);
    block = block.parent;
  }

  return around.reduce((scope, block) => layersAt(block, scope).inner ?? scope, TOP);
}

// postcss-import 16 creates the condition blocks with the imported root's source and no
// parsed space before their opening brace. A block in the file itself has raws.between.
function alsoWritten(direct: readonly Scope[] | undefined, first: ChildNode): boolean {
  if (direct === undefined) {
    return false;
  }
  let scope = scopeOf(first);
  let node: ChildNode | undefined = first;

  while (node?.type === "atrule" && node.raws.between === undefined && node.nodes !== undefined) {
    scope = layersAt(node, scope).inner ?? scope;
    node = node.nodes[0];
  }

  return (
    !scope.path.includes("") &&
    direct.some((each) => each.conditions === scope.conditions && each.path.join(".") === scope.path.join("."))
  );
}

/* The runs of each copy of one file, inside the blocks an inliner wrote around them, as
   postcss-import writes `@media`, `@supports`, and `@layer` for an import's conditions: copies
   under different conditions differ by those blocks alone, so the longest run is taken out of
   its block until each copy's run reads the same. A block taken out is the inliner's, and no
   listed stylesheet's, so a later run trims it no more. None when the copies differ otherwise. */
function insideBlocks(copies: readonly ChildNode[][][]): ChildNode[][][] | undefined {
  if (copies.length === 1) {
    return [...copies];
  }
  if (copies.some((runs) => runs.length !== copies[0]!.length)) {
    return undefined;
  }

  const inside = copies.map((runs) => [...runs]);

  for (let run = 0; run < copies[0]!.length; run++) {
    let texts = inside.map((runs) => runs[run]!.join(""));

    while (texts.some((text) => text !== texts[0])) {
      const longest = texts.indexOf(texts.reduce((most, text) => (text.length > most.length ? text : most)));
      const [block, ...rest] = inside[longest]![run]!;

      if (block?.type !== "atrule" || block.nodes === undefined || block.nodes.length === 0 || rest.length > 0) {
        return undefined;
      }
      if (block.source !== undefined) {
        trimmedInputs.add(block.source.input);
      }
      inside[longest]![run] = [...block.nodes];
      texts = inside.map((runs) => runs[run]!.join(""));
    }
  }

  return inside;
}

/* Writes, where each of the runs `removed` stood, an `@layer` statement naming each layer it
   named that nothing before it named, as a bundle does where it drops an earlier copy, so each
   layer keeps the place in the order the page gives it where it first names it. */
function nameLayersOf(root: Root, removed: readonly (readonly ChildNode[])[]): void {
  if (removed.length === 0) {
    return;
  }

  const runs = new Map(removed.map((nodes) => [nodes[0]!, nodes]));
  const isRemoved = new Set(removed.flat());
  const ordered = layerOrder();
  const named = (nodes: readonly ChildNode[], scope: Scope, found: Scope[] = []): Scope[] => {
    for (const node of nodes) {
      const { named: own, inner } = layersAt(node, scope);

      found.push(...own);
      if (inner !== undefined && "nodes" in node) {
        named(node.nodes ?? [], inner, found);
      }
    }

    return found;
  };
  const visit = (nodes: readonly ChildNode[], scope: Scope): void => {
    for (const node of nodes) {
      const run = runs.get(node);

      if (run !== undefined) {
        const statements = ordered.statementsOf(named(run, scope), scope);

        if (statements !== "") {
          node.before(statements);
        }
      }
      if (!isRemoved.has(node)) {
        const { named: own, inner } = layersAt(node, scope);

        ordered.order(own);
        if (inner !== undefined && "nodes" in node) {
          visit(node.nodes ?? [], inner);
        }
      }
    }
  };

  visit([...root.nodes], TOP);
}

/* Whether the run `next` goes on the file the run `previous` came from, which the rules of an
   import it holds split: the same input, read further on. A second copy an inliner writes of the
   file is read again, or starts again. */
function continues(previous: readonly ChildNode[], next: readonly ChildNode[]): boolean {
  const end = previous.at(-1)!.source?.end?.offset;
  const start = next[0]!.source?.start?.offset;

  return (
    previous[0]!.source?.input === next[0]!.source?.input && end !== undefined && start !== undefined && start >= end
  );
}

/* The listed import whose file a node's input is, matched by its real path as an import is: a
   package's by the file its name reaches from the folder of `from`, the stylesheet processed. None
   for a node of `from` or one the plugin wrote. The listed files are found once an input from
   another file asks, and each input's file is resolved once. */
function listedByInput(
  replaced: readonly Replaced[],
  from: string | undefined,
): (node: ChildNode) => Replaced | undefined {
  const byInput = new Map<Input, Replaced | undefined>();
  let byFile: Map<string, Replaced> | undefined;

  return (node) => {
    const input = node.source?.input;

    if (input?.file === undefined || input.file === from || trimmedInputs.has(input)) {
      return undefined;
    }
    if (!byInput.has(input)) {
      byFile ??= new Map(
        replaced.flatMap((entry) => {
          const file =
            stylesheetOf(entry.source)?.isCompiled === true
              ? undefined
              : (entry.file ??
                entry.resolved ??
                resolveImport(entry.specifier, from === undefined ? process.cwd() : path.dirname(from)));

          return file === undefined ? [] : [[file, entry] as const];
        }),
      );

      let file: string | undefined;

      try {
        file = fs.realpathSync.native(input.file);
      } catch {
        file = undefined;
      }
      byInput.set(input, file === undefined ? undefined : byFile.get(file));
    }

    return byInput.get(input);
  };
}

// The `css(file)` source of the stylesheet `from`, matched by the file as the system resolves it.
function listedAs(replaced: readonly Replaced[], from: string): Source | undefined {
  /* Then, for a name with `.css` after a Sass, Less, or Stylus ending, the
     file it names without it: Turbopack names the CSS it compiles from
     `app.scss` as `app.scss.css`, which does not exist. */
  const names = COMPILED_NAME.test(from) ? [from, from.slice(0, -".css".length)] : [from];

  for (const name of names) {
    let file: string;

    try {
      file = fs.realpathSync.native(name);
    } catch {
      continue;
    }

    const listed = replaced.find(
      (candidate) => (candidate.file ?? candidate.resolved) === file && stylesheetOf(candidate.source) !== undefined,
    )?.source;

    if (listed !== undefined) {
      return listed;
    }
  }

  return undefined;
}

/* Whether an import names what a source replaces: a package by its exact
   name, a file by the file `target` is, the one the import reaches from the
   importing stylesheet, by its path or its package's. */
function isImportOf({ specifier, file, resolved }: Replaced, request: string, target: string | undefined): boolean {
  if (file !== undefined) {
    return target === file;
  }

  return withoutPrefix(request) === specifier || (resolved !== undefined && target === resolved);
}

/* A source's stylesheet that cannot be read, or whose `@compose` cannot be
   expanded, fails naming the plugin; the message says why, so the error it
   wraps, with a stack of its own, is left out. */
async function loadOrFail(load: () => Promise<void>): Promise<void> {
  try {
    await load();
  } catch (error) {
    throw pluginError(LABEL, error instanceof Error ? error.message : String(error));
  }
}

/* A replaced import becomes rules, and an `@import` after a rule is ignored,
   by `postcss-import` and by browsers alike, so none may follow one. A
   condition on an import a package's source replaces would need its rules
   wrapped, which would nest the layers the package declares. */
function assertReplaceable(
  imports: readonly Import[],
  matched: readonly { imported: Import; match: Replaced }[],
): void {
  const replacedImports = new Set(matched.map(({ imported }) => imported));
  const first = imports.find((imported) => replacedImports.has(imported));

  if (first === undefined) {
    return;
  }

  const conditioned = matched.find(
    ({ imported, match }) => imported.conditions !== "" && stylesheetOf(match.source) === undefined,
  )?.imported;

  if (conditioned !== undefined) {
    throw conditioned.rule.error(
      pluginError(
        LABEL,
        `@import "${conditioned.request}" has conditions (${conditioned.conditions}), which frisket cannot keep; import it plainly.`,
      ).message,
      { plugin: "frisket" },
    );
  }

  const later = imports.slice(imports.indexOf(first) + 1).find((imported) => !replacedImports.has(imported));

  if (later !== undefined) {
    throw later.rule.error(
      pluginError(
        LABEL,
        `@import "${later.request}" follows @import "${first.request}", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "${first.request}".`,
      ).message,
      { plugin: "frisket" },
    );
  }
}

function endsImports(node: ChildNode): boolean {
  return (
    node.type !== "comment" &&
    !(node.type === "atrule" && node.nodes === undefined && /^(?:charset|layer|import)$/i.test(node.name))
  );
}

export default frisket;

// The report, written for the stylesheet processed last, or a failure naming it.
async function writeReportOrFail(file: string, report: Report): Promise<void> {
  try {
    await writeReport(file, report);
  } catch (error) {
    throw pluginError(LABEL, `cannot write the report ${file}: ${(error as Error).message}`);
  }
}

/* The folders read, so a bundler that watches runs the stylesheet `from`
   again when a file there changes, is created, or is deleted: each
   `content` entry's folder, and each folder at the top of the working
   directory that holds a file read. Not the working directory itself,
   which holds the bundler's output, so each build would start the next,
   and `node_modules`. A folder created at the top is seen on the next run. */
function watchScanned(result: Result, scan: ProjectScan, content: Setup["content"], from: string | undefined): void {
  const cwd = process.cwd();
  const real = fs.realpathSync.native(cwd);
  const tops = scan.files().flatMap((file) => {
    const [top, ...rest] = path.relative(real, file).split(path.sep);

    return rest.length > 0 && top !== ".." && !path.isAbsolute(top!) ? [path.join(real, top!)] : [];
  });
  const folders = new Set([
    ...splitContent(content)
      .include.map((entry) => path.resolve(cwd, globBase(entry)))
      .filter((dir) => dir !== cwd),
    ...new Set(tops).values().toArray().toSorted(),
  ]);
  // The `.gitignore` of the working directory, which decides what is read, though it holds no class.
  const ignore = path.join(real, ".gitignore");
  const files = new Set([...(fs.existsSync(ignore) ? [ignore] : []), ...scan.files().toSorted()]);

  for (const dir of folders) {
    result.messages.push({ type: "dir-dependency", plugin: "frisket", dir, glob: "**/*", parent: from });
  }
  for (const file of files) {
    if (![...folders].some((dir) => isInside(dir, file))) {
      result.messages.push({ type: "dependency", plugin: "frisket", file, parent: from });
    }
  }
}

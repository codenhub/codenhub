import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { ignoreFilesAbove, isInside } from "@codenhub/file-scanner";
import type { Alias, AliasOptions, HtmlTagDescriptor, Logger, Plugin, ViteDevServer } from "vite";

import { loadConfig } from "../config.ts";
import { splitContent } from "../content.ts";
import { expandCompose, expandMapped, hasCompose } from "../core/compose.ts";
import { Engine, withFirstStylesheet } from "../core/engine.ts";
import { CSS_REQUEST } from "../core/files.ts";
import { slashed } from "../core/paths.ts";
import { packageOf } from "../core/place.ts";
import { NODE_HOST, realPathOf } from "../host.ts";
import { readOptions } from "../plugins/options.ts";
import { type FileEvent, globBase, ProjectScan, projectStylesheets, type Walked } from "../plugins/scan.ts";
import { resolveImport } from "../postcss/resolve.ts";
import { fileOf, NODE_PATHS } from "../rebase.ts";
import { keptLine } from "../savings.ts";
import { type Config, rebaseComposed, type Source, stylesheetOf } from "../source.ts";
import { Builder, type OwnModule, type ReplacedImport, withoutOrderMarks, type Written } from "./builder.ts";
import { LABEL, pluginError } from "./errors.ts";
import { GUARD_EVENT, GUARD_MODULE, GuardLog, guardModuleOf } from "./guard.ts";
import { importRequestsIn, Imports, rewriteImports } from "./imports.ts";
import { sourceMap } from "./map.ts";
import { createOutputFolder } from "./output.ts";

/* Vite 6 and newer call `hotUpdate` once per environment for one change, so
   the first call's result is kept until every environment has had it. A call
   that never comes, as when another plugin's hook throws before this one's,
   leaves its result kept this long once it settles: a change queued behind a
   long burst is never dropped while it is still running. */
const CHANGE_KEPT_MS = 60_000;
// A stylesheet Vite serves as text rather than as a module that injects it, which can import nothing.
const CSS_AS_TEXT = /[?&](?:inline|raw|url|direct|worker|sharedworker)(?:[=&]|$)/;
// A stylesheet Vite does not compile: its source as text, its URL, or a worker.
const NOT_COMPILED = /[?&](?:raw|url|worker|sharedworker)(?:[=&]|$)/;
// The module of Vite's client in dev, by its file in Vite's package.
const VITE_CLIENT = /[\\/]vite[\\/]dist[\\/]client[\\/]client\.mjs(?:\?|$)/;
// A stylesheet written in CSS, whose text as written `@compose` reads its own classes from.
const PLAIN_CSS = /\.(?:css|pcss|postcss)(?:$|\?)/;

// The module graph each Vite has: one per environment on Vite 6 and newer, one for both on Vite 5.
interface ModuleGraphOf<Module> {
  getModulesByFile(file: string): Set<Module> | undefined;
  getModuleById(id: string): Module | undefined;
  invalidateModule(module: Module, seen: Set<Module>, timestamp: number, isHmr: boolean): void;
}

/** What only the Vite plugin reads, beside the configuration every route shares. */
export interface ViteOptions {
  /**
   * Whether `vite dev` watches each page for an element that matches a selector the trim removed,
   * and prints the selector and the `keep` entry that brings it back. A build ships no part of it.
   * Defaults to `true`.
   */
  readonly guard?: boolean;
}

/**
 * Returns a Vite plugin that writes the CSS of `config`'s presets and stylesheets for the
 * classes the project's files under Vite's `root`, and the files `content`
 * names, use. A source that replaces imports has each import it names resolve
 * to the CSS it writes for it; a source with a stylesheet of its own has it
 * served as the virtual module it names and linked from every HTML entry.
 * Each `@compose` in a stylesheet becomes the rules of the classes it names.
 *
 * In `vite dev`, it also watches each page for an element that matches a selector the trim removed,
 * as Bootstrap's `.dropdown-menu.show` once a script opens the dropdown, and prints the selector and
 * the `keep` entry that brings it back. `options.guard: false` turns that off.
 *
 * @throws Error when Node.js is older than 24, or when `config` holds a key
 *   no configuration has or a `content` that is not an array of non-empty
 *   strings, or when `options` is not an object or its `guard` is not a
 *   boolean. Vite's start or build fails instead for a `content` entry that
 *   matches no file, a file the plugin cannot read, a source that fails, or a
 *   stylesheet it cannot write; a stylesheet fails to load for a `@compose` it
 *   cannot expand.
 *   Without `config`, Vite's start or build also fails when Vite's root has no
 *   config file, or when the file exports a list of configs, which only the
 *   command builds.
 *
 * @param config - The presets and stylesheets to write and, optionally, `content`: what a
 *   `frisket.config.js` exports. Its relative paths, a `css(file)` path's
 *   included, are read from Vite's root. Without it, the plugin reads the
 *   config file in Vite's root when Vite resolves its configuration, and that
 *   file's paths from its own folder.
 * @param options - What the plugin does in `vite dev` beyond the trim.
 * @returns The plugins to add to Vite's `plugins`, as one entry.
 */
export function frisket(config?: Config, options: ViteOptions = {}): Plugin[] {
  // A configuration passed in is checked now, so a mistake fails where the plugin is called; its paths are read from Vite's root once it is known.
  if (config !== undefined) {
    const { sources: checked } = readOptions(LABEL, config, undefined);

    /* A preset without a delivery is written with the first stylesheet, which there must be. The
       listed paths stay unread until the root is known, so only a list with none fails now. */
    if ((config.stylesheets ?? []).length === 0) {
      withFirstStylesheet(checked, LABEL);
    }
  }

  const isGuarding = guardOption(options);
  // What the configuration sets, read in the `config` hook, from Vite's root.
  let { content, isScanning, keep, languages, dropUnreferenced, report, sources } = readOptions(LABEL, {}, undefined);
  // With no stylesheets or presets, the project's own stylesheets, listed once the root is known.
  let isUnsourced = true;
  const engineOf = (listed: readonly Source[]): Engine =>
    new Engine({ sources: listed, keep, kinds: dropUnreferenced, languages, host: NODE_HOST });
  let engine = engineOf(sources);

  // The walk that listed the project's stylesheets, until the scan reads it.
  let walked: Walked | undefined;
  let modules: OwnModule[] = [];
  // Each stylesheet compiled from Sass, Less, or Stylus, by its file as the system resolves it.
  let compiled = new Map<string, Source>();
  /* Reads the configuration, given or the config file in Vite's root, with
     each relative path from the root, as every other path Vite reads. */
  const setUp = async (root: string): Promise<void> => {
    ({ content, isScanning, keep, languages, dropUnreferenced, report, sources } = readOptions(
      LABEL,
      config ?? (await configFile(root)),
      root,
    ));
    withFirstStylesheet(sources, LABEL);
    isUnsourced = sources.length === 0;
    engine = engineOf(sources);
    modules = sources.flatMap((source) =>
      "module" in source.delivery
        ? [{ source, name: source.delivery.module, id: cssIdOf(source.delivery.module) }]
        : [],
    );
    compiled = new Map(
      sources.flatMap((source) => {
        const stylesheet = stylesheetOf(source);

        return stylesheet?.isCompiled === true ? [[realPathOf(stylesheet.file), source] as const] : [];
      }),
    );
  };
  let imports: ReplacedImport[] = [];
  // Every import a source replaces, those the project's aliases keep among them.
  let every: ReplacedImport[] = [];
  // Which import reaches each replaced stylesheet, and which sources an import has reached.
  let replacing = new Imports([]);
  /* The imports of each dev server this plugin serves, by the folder they are
     written to. Nuxt passes one plugin to two servers, the client's and then the
     server's, each with a cache folder of its own, so every change writes both. */
  const served = new Map<string, readonly ReplacedImport[]>();
  // The dev servers without HMR, as Nuxt's for server-side rendering, whose hooks no change reaches.
  const serversWithoutHmr = new Set<ViteDevServer>();
  // The stylesheets compiled from Sass, Less, or Stylus that the build in progress trimmed.
  let trimmedCompiled = new Set<Source>();
  // The first replaced import each of the project's aliases maps, which keeps that alias.
  let aliased: string[] = [];
  // Each own module's stylesheet asset in the build in progress.
  const assets = new Map<string, string>();
  // Vite's own default, replaced once the configuration is resolved; a tag a plugin adds is not rewritten for it.
  let base = "/";
  let cacheDir = "";
  // Vite's root, as Vite names it and as the system resolves it.
  let root = { vite: "", real: "" };
  let isServe = false;
  // Whether this build is only for the server, whose imports of a stylesheet another build may make instead.
  let isSsrBuild = false;
  /* What the pages of every dev server this plugin serves have reported, so a page loaded later,
     from either, tests only the rest: Nuxt passes one plugin to two servers. */
  const guardLog = new GuardLog();
  let maps = false;
  let logger: Logger | undefined;
  // `vite preview` serves a finished build, so the plugin reads and writes nothing for it.
  let isPreview = false;
  let builder: Builder | undefined;
  // The dev server with HMR, which updates the page; Nuxt's server for rendering has none.
  let devServer: ViteDevServer | undefined;
  /* Each change still in flight: its result, the environments that called for
     it, and when it settled. Vite 6 stamps a change with the clock, so two
     reports of one file in one millisecond share a key; each environment takes
     the first change it has not, so neither report takes the other's. */
  const recent = new Map<string, { pending: Promise<Written>; calledBy: Set<string>; settledAt: number }[]>();
  // How many times a change reaches `hotUpdate` or `handleHotUpdate`: once per environment, and once on Vite 5.
  let environmentCount = 1;
  /* Whether a change rewrote a stylesheet since the build before, and so
     whether this build does. A change made during a build counts for the next. */
  const rewritten = { sinceBuild: false, forBuild: false };
  // Whether a build in watch mode has run, so the next one reads the project again.
  let hasBuilt = false;
  // Each stylesheet the dev server expanded a `@compose` in, which a change to a source expands again.
  const composing = new Set<string>();
  /* Each plain stylesheet's text as written, before Vite compiled it and
     inlined what it imports, by its id, for the classes no source composes. */
  const textAsWritten = new Map<string, string>();
  // Whether this build logged what it kept, once however many environments it builds.
  let hasLogged = false;
  // Each stylesheet of a package that a build imports as it is, by its file as the system resolves it.
  const imported = new Set<string>();

  // A path Vite names, as the scan names it.
  const toScanPath = (file: string): string => {
    const resolved = path.resolve(file);

    return isInside(root.vite, resolved) ? path.join(root.real, path.relative(root.vite, resolved)) : resolved;
  };
  /* A path the scan names, as Vite names it. The watcher is given this one:
     on Linux one folder named two ways is watched once, so a file watched
     under the real path is reported under Vite's and never rebuilds. */
  const toVitePath = (file: string): string =>
    isInside(root.real, file) ? path.join(root.vite, path.relative(root.real, file)) : file;
  const changeOnce = (key: string, environment: string, file: string, event: FileEvent): Promise<Written> => {
    const now = Date.now();

    // Changes settle out of the order they started in, so every entry is checked.
    for (const [kept, changes] of recent) {
      const left = changes.filter(({ settledAt }) => now - settledAt <= CHANGE_KEPT_MS);

      if (left.length === 0) {
        recent.delete(kept);
      } else {
        recent.set(kept, left);
      }
    }

    const changes = recent.get(key) ?? [];
    let change = changes.find(({ calledBy }) => !calledBy.has(environment));

    if (change === undefined) {
      const fresh = { pending: Promise.resolve<Written>(NOTHING), calledBy: new Set<string>(), settledAt: Infinity };

      fresh.pending = (async () => {
        try {
          return await changeInServer(file, event);
        } finally {
          fresh.settledAt = Date.now();
        }
      })();
      change = fresh;
      changes.push(fresh);
    }

    change.calledBy.add(environment);
    if (change.calledBy.size >= environmentCount) {
      changes.splice(changes.indexOf(change), 1);
    }
    if (changes.length > 0) {
      recent.set(key, changes);
    } else {
      recent.delete(key);
    }

    return change.pending;
  };
  /* A change the dev server reports. Vite shows a hook's error only on the
     page, so with no page open it would go unseen; it is shown in the
     terminal too, once however many environments call for the change. */
  const changeInServer = async (file: string, event: FileEvent): Promise<Written> => {
    try {
      const written = await started().change(toScanPath(file), event);

      for (const server of serversWithoutHmr) {
        invalidateWritten(server, withComposing(written, file));
      }
      warnBuilt();

      return written;
    } catch (error) {
      logger?.error(error instanceof Error ? error.message : String(error), {
        timestamp: true,
        error: error instanceof Error ? error : undefined,
      });
      throw error;
    }
  };
  /* What a change rewrote, with every stylesheet that composes when the change
     is to a plain stylesheet's file, since its expansion may have read it. */
  const withComposing = (written: Written, file: string): Written => {
    const real = realPathOf(file);
    const isSource = sources.some((source) => {
      const stylesheet = stylesheetOf(source)?.file;

      return stylesheet !== undefined && realPathOf(stylesheet) === real;
    });

    return isSource && composing.size > 0 ? { ...written, files: [...written.files, ...composing] } : written;
  };
  const started = (): Builder => {
    if (builder === undefined) {
      throw pluginError("a file changed before the plugin read the project; restart Vite.");
    }

    return builder;
  };
  // The listed stylesheets trimmed so far: those an import reached, with every listed one their copies import.
  const trimmedSoFar = (): Set<Source> => started().withImported([...replacing.delivered(), ...trimmedCompiled]);
  /* Warns of the class names built at runtime whose rules a trimmed stylesheet dropped, each once.
     Not as Vite starts, before its banner, and not for a listed stylesheet no import reached,
     which ships whole if at all: a build warns once it is done, and the dev server once a page
     loads a trimmed stylesheet, and after each change. */
  const warnBuilt = (): void => {
    for (const notice of started().notices(trimmedSoFar())) {
      logger?.warn(pluginError(notice).message, { timestamp: isServe });
    }
  };
  /* Notes the stylesheet of a package that `id`, a stylesheet a build loads, is, or that one of
     its plain CSS imports reaches, which Vite writes as it is. A copy the plugin writes is none. */
  const notePackaged = async (
    id: string,
    code: string,
    resolve: (specifier: string, importer: string) => Promise<string | undefined>,
  ): Promise<void> => {
    const file = id.split("?")[0]!;
    const note = (each: string): void => {
      const real = realPathOf(each);

      if (!replacing.isWritten(each) && packageNameOf(real) !== undefined) {
        imported.add(real);
      }
    };

    // A package's stylesheet ships whole with what its own imports reach, which are noted too.
    note(file);
    if (!PLAIN_CSS.test(id)) {
      return;
    }
    for (const request of importRequestsIn(code)) {
      /* As Vite resolves it, its aliases first, then as a stylesheet's import of a package
         resolves, through its `style` entry, which Vite's own resolver for scripts does not read. */
      // oxlint-disable-next-line no-await-in-loop -- one import at a time, as Vite inlines them
      const byVite = await resolve(request, file);
      const resolved =
        byVite !== undefined && CSS_REQUEST.test(byVite) ? byVite : resolveImport(request, path.dirname(file));

      if (resolved !== undefined && CSS_REQUEST.test(resolved)) {
        note(resolved.split("?")[0]!);
      }
    }
  };

  const plugin: Plugin = {
    name: "frisket",
    config: {
      order: "post",
      async handler(config, env) {
        isPreview = env.isPreview === true;
        if (isPreview) {
          return;
        }

        const configuredRoot = path.resolve(config.root ?? process.cwd());

        await setUp(configuredRoot);

        // Vite 5 and 6 call this hook without a context, and keep the older rule.
        cacheDir = findCacheDir(
          configuredRoot,
          config.cacheDir,
          (this as Partial<typeof this> | undefined)?.meta?.viteVersion,
        );

        if (isUnsourced) {
          // As the scan, it leaves out each output folder and the cache, so a build never lists what one wrote.
          const outDirs = [config.build, ...Object.values(config.environments ?? {}).map(({ build }) => build)].map(
            (build) => path.resolve(configuredRoot, build?.outDir ?? config.build?.outDir ?? "dist"),
          );

          ({ sources, walked } = projectStylesheets(
            LABEL,
            realPathOrSelf(configuredRoot),
            [...outDirs, cacheDir].map(realPathOrSelf),
          ));
          engine = engineOf(sources);
        }

        // Only a dev server with CSS maps enabled may serve the original file's full text.
        const dev = config.dev?.sourcemap;
        const cssMaps = typeof dev === "boolean" ? dev : (dev?.css ?? config.css?.devSourcemap);

        maps = env.command === "serve" && cssMaps === true;
        const key = keyOf(configuredRoot, content, sources);
        const folder = path.join(cacheDir, "frisket", maps ? `${key}-maps` : key);
        const output = createOutputFolder(folder);
        // A stylesheet compiled from Sass, Less, or Stylus is trimmed where Vite compiles it, rather than replaced.
        every = sources.flatMap((source, index) =>
          "replaces" in source.delivery && !compiled.has(realPathOf(stylesheetOf(source)?.file ?? ""))
            ? source.delivery.replaces.map((specifier, entry) => ({
                source,
                specifier,
                // In a folder of its own, since two stylesheets may share a name.
                file: path.join(output, `${index}-${entry}`, fileNameOf(specifier)),
                from: fileOf(specifier),
              }))
            : [],
        );
        const finds = findsOf(config.resolve?.alias);
        const isPackage = ({ specifier }: ReplacedImport) => fileOf(specifier) === undefined;

        aliased = [
          ...new Set(
            finds.flatMap(
              (find) =>
                every.find((replaced) => isPackage(replaced) && isAliasedBy(find, replaced.specifier))?.specifier ?? [],
            ),
          ),
        ];
        imports = every.filter(
          (replaced) => !isPackage(replaced) || !finds.some((find) => isAliasedBy(find, replaced.specifier)),
        );
        replacing = new Imports(imports);
        if (env.command === "serve") {
          served.set(output, imports);
        }
        trimmedCompiled = new Set();

        return {
          resolve: {
            alias: aliasesOf(imports),
          },
          /* A build in watch mode leaves the copies unwatched: each is written before the build
             that reads it, and Vite 8's watcher, which sees the cache folder, would start another
             build that writes nothing new. */
          ...(env.command === "build" &&
            config.build?.watch && { build: { watch: { exclude: [filesInside(output)] } } }),
        };
      },
    },
    async configResolved(config) {
      if (isPreview) {
        return;
      }
      for (const name of aliased) {
        config.logger.warn(
          pluginError(
            `resolve.alias already maps "${name}", so that import keeps your alias and is not replaced; remove the alias to replace it.`,
          ).message,
        );
      }

      const outDirs = [
        config.build,
        ...Object.values(config.environments ?? {}).map((environment) => environment.build),
      ];

      root = { vite: path.resolve(config.root), real: fs.realpathSync.native(config.root) };
      logger = config.logger;
      base = config.base;
      isServe = config.command === "serve";
      isSsrBuild = Boolean(config.build.ssr);
      hasBuilt = false;
      hasLogged = false;
      recent.clear();
      builder = await Builder.start({
        maps,
        warn: (notice) => config.logger.warn(pluginError(notice).message),
        // This server's first, which the kept line measures.
        imports: isServe ? [...new Set([imports, ...served.values()].flat())] : imports,
        modules,
        engine,
        guard: isServe && isGuarding,
        composing: () => composing,
        ...(report !== undefined && { report: path.resolve(config.root, report) }),
        scan: new ProjectScan({
          label: LABEL,
          rootName: "the Vite root",
          root: root.real,
          viteRoot: root.vite,
          skip: [...outDirs.map(({ outDir }) => path.resolve(config.root, outDir)), config.cacheDir, cacheDir].map(
            realPathOrSelf,
          ),
          content,
          isScanning,
          keep,
          claims: engine.claims,
          walked,
        }),
      });
      walked = undefined;
    },
    resolveId(id) {
      const raw = id.replace(/^\//, "").replace(/^@id\//, "");

      if (raw === GUARD_MODULE && isServe && isGuarding) {
        return `\0${GUARD_MODULE}`;
      }

      const own = modules.find(({ name, id }) => raw === name || raw === id);

      return own === undefined ? undefined : `\0${own.id}`;
    },
    load(id) {
      if (id === `\0${GUARD_MODULE}`) {
        return guardModuleOf(guardLog.unreported(started().guardEntries()));
      }

      return id.startsWith("\0") && modules.some((own) => own.id === id.slice(1))
        ? started().moduleCss(id.slice(1))
        : undefined;
    },
    /* Without `enforce`, after Vite's own CSS handling has compiled the
       stylesheet and inlined its `@import` rules and before it becomes a
       JavaScript module, so a file a stylesheet imports is expanded too. */
    async transform(input, id) {
      if (!CSS_REQUEST.test(id)) {
        return undefined;
      }

      // Once Vite has inlined a copy's imports, the rule that kept its layers in order has done its work.
      const code = withoutOrderMarks(maps ? started().withoutAnnotations(input) : input);
      const file = id.split("?")[0]!;
      const sass = compiled.size === 0 || NOT_COMPILED.test(id) ? undefined : compiled.get(realPathOf(file));

      if (sass !== undefined) {
        try {
          const { trimmed, written } = await started().compiled(sass, file, code);

          trimmedCompiled.add(sass);
          if (isServe) {
            warnBuilt();
            // What else the trim rewrote: another stylesheet `dropUnreferenced` judged with it, or the guard.
            const others = { ...written, files: written.files.filter((each) => each !== file) };

            if (isWritten(others)) {
              for (const server of serversWithoutHmr) {
                invalidateWritten(server, others);
              }
              if (devServer !== undefined) {
                void reloadWritten(devServer, () => Promise.resolve(others));
              }
            }
          }

          return {
            code: trimmed.css,
            map: trimmed.mapping ? sourceMap(trimmed.css, file, trimmed.mapping) : null,
          };
        } catch (error) {
          throw pluginError(error instanceof Error ? error.message : String(error), error);
        }
      }
      if (!hasCompose(code)) {
        return code === input ? undefined : { code, map: null };
      }

      const rebase = rebaseComposed(file, NODE_PATHS);

      if (isServe) {
        composing.add(file);
      }
      /* Vite has resolved the stylesheet's own `url()`s by now, so a relative one a
         composed rule brings is resolved here: served from where it is in dev, and
         emitted as an asset of the build, as Vite does its own. */
      const assetUrl = (target: string): string =>
        isServe
          ? isInside(root.vite, target)
            ? `${base}${toPosix(path.relative(root.vite, target))}`
            : `${base}@fs/${toPosix(target).replace(/^\//, "")}`
          : `__VITE_ASSET__${this.emitFile({ type: "asset", name: path.basename(target), source: fs.readFileSync(target) })}__`;

      try {
        const shown = started().classes();
        const options = {
          file: slashed(root.vite === "" ? file : path.relative(root.vite, file), path.sep),
          sources,
          rebase: (rules: string, source: Source | undefined) =>
            resolveUrls(rebase(rules, source), path.dirname(file), assetUrl),
          under: (candidate: string) => shown.has(candidate),
          stacked: shown,
          asWritten: textAsWritten.get(id),
        };

        if (!maps) {
          return { code: await expandCompose(code, options), map: null };
        }

        const expanded = await expandMapped(code, options);

        return { code: expanded.css, map: sourceMap(expanded.css, file, expanded.mapping) };
      } catch (error) {
        throw pluginError(error instanceof Error ? error.message : String(error), error);
      }
    },
    /* Each own module is linked from every page: in dev as the module, which
       the server updates in place, and in a build as the asset emitted for it,
       which a policy refusing inline styles still loads. */
    transformIndexHtml(_html, context) {
      /* In dev, the guard, for a stylesheet only a `<link>` loads, by the URL a
         stylesheet's import of it becomes, so the page runs it once. */
      const guard: HtmlTagDescriptor[] =
        context.server !== undefined && isGuarding
          ? [{ tag: "script", attrs: { type: "module", src: `${base}@id/__x00__${GUARD_MODULE}` }, injectTo: "head" }]
          : [];

      return [
        ...guard,
        ...modules.map(({ id }): HtmlTagDescriptor => {
          const asset = assets.get(id);

          if (context.server !== undefined) {
            // `base` ends in "/", as Vite guarantees.
            return { tag: "script", attrs: { type: "module", src: `${base}@id/${id}` }, injectTo: "head" };
          }
          if (asset === undefined) {
            // Called outside a Vite build, which emitted no asset to link.
            return { tag: "style", children: started().moduleCss(id), injectTo: "head" };
          }

          return { tag: "link", attrs: { rel: "stylesheet", href: `__VITE_ASSET__${asset}__` }, injectTo: "head" };
        }),
      ];
    },
    /* Emitted here rather than in `transformIndexHtml`, which Vite 5 and 6 call
       without a plugin context; Vite calls that hook after this one. A build
       with no page, as a library's, emits none. */
    generateBundle(_options, bundle) {
      assets.clear();

      const hasPage = Object.values(bundle).some(
        (file) => file.type === "chunk" && file.facadeModuleId?.endsWith(".html") === true,
      );

      if (hasPage) {
        for (const { id } of modules) {
          assets.set(id, this.emitFile({ type: "asset", name: assetNameOf(id), source: started().moduleCss(id) }));
        }
      }
    },
    configureServer(server) {
      // The types are the newest Vite's, which always has environments.
      environmentCount = Object.keys((server as Partial<ViteDevServer>).environments ?? {}).length || 1;
      if (server.config.server.hmr === false) {
        serversWithoutHmr.add(server);
      } else {
        devServer = server;
      }

      if (isGuarding) {
        // Vite 8 can print the page's warnings itself, the guard's among them; it does when it detects an AI agent.
        const { forwardConsole } = server.config.server as { forwardConsole?: { logLevels?: readonly string[] } };
        const isForwarded = forwardConsole?.logLevels?.includes("warn") === true;

        server.ws.on(GUARD_EVENT, (data: unknown) => {
          const line = guardLog.lineFor(data, started().guardEntries());

          if (line === undefined) {
            return;
          }
          if (!isForwarded) {
            server.config.logger.warn(`${LABEL}: ${line}`, { timestamp: true });
          }

          // A page loaded from now on no longer tests it, so a reload does not warn again.
          const module = server.moduleGraph.getModuleById(`\0${GUARD_MODULE}`);

          if (module !== undefined) {
            server.moduleGraph.invalidateModule(module);
          }
        });
      }

      // A `!` entry names files never read, so no folder of its own to watch.
      const outside = splitContent(content)
        .include.map((entry) => path.resolve(root.vite, globBase(entry)))
        .filter((base) => !isInside(root.vite, base) && base !== root.vite);

      // Only one that exists: a `.gitignore` created above the root is read at the next start.
      outside.push(...ignoreFilesAbove(root.real).filter((file) => fs.existsSync(file)));
      if (outside.length > 0) {
        server.watcher.add(outside);
      }
      /* Vite 6 and newer call `hotUpdate` for a file created or deleted too; Vite 5 has no hook for either.
         A server without HMR updates no page, so the one with HMR takes the change. */
      if ((server as Partial<ViteDevServer>).environments === undefined && server.config.server.hmr !== false) {
        server.watcher
          .on("add", (file: string) => void reloadWritten(server, () => changeInServer(file, "create")))
          .on("unlink", (file: string) => void reloadWritten(server, () => changeInServer(file, "delete")));
      }
    },
    // Vite 6 and newer. After other plugins, which may pick the modules a change updates and would drop the stylesheets.
    hotUpdate: {
      order: "post",
      async handler({ type, file, timestamp, modules }) {
        const written = await changeOnce(`${timestamp}\0${type}\0${file}`, this.environment.name, file, type);

        return updateWritten({
          graph: this.environment.moduleGraph,
          written: withComposing(written, file),
          modules,
          isPageReload: modules.length === 0 && file.endsWith(".html") && this.environment.name === "client",
          timestamp,
        });
      },
    },
    // Vite 5 only: Vite 6 and newer skip it for a plugin that has `hotUpdate`.
    handleHotUpdate: {
      order: "post",
      async handler({ file, timestamp, modules, server }) {
        // Vite 5 has one module graph for both, so one call per change.
        const written = await changeOnce(`${timestamp}\0update\0${file}`, "", file, "update");

        return updateWritten({
          graph: server.moduleGraph,
          written: withComposing(written, file),
          modules,
          isPageReload: modules.length === 0 && file.endsWith(".html"),
          timestamp,
        });
      },
    },
    /* A build in watch mode watches every file read, so changing one rebuilds,
       and each rebuild walks the project again, so a file created since counts
       too, reading only a file whose stamp changed. The dev server watches the
       root already. */
    async buildStart() {
      if (!isServe && this.meta.watchMode) {
        if (hasBuilt) {
          // Read first: `||=` would skip the read once a change has already rewritten a file.
          const written = await started().rescan();

          rewritten.sinceBuild ||= isWritten(written);
        }
        hasBuilt = true;
        rewritten.forBuild = rewritten.sinceBuild;
        rewritten.sinceBuild = false;
        for (const file of started().files()) {
          this.addWatchFile(toVitePath(file));
        }
        // A listed stylesheet reaches the build through its copy, so no module watches the file itself.
        for (const { from } of imports) {
          if (from !== undefined) {
            this.addWatchFile(toVitePath(from));
          }
        }
      }
    },
    /* After a build, how much of each plain stylesheet it kept, as the command
       prints it; the dev server, which writes again on every change, logs nothing. */
    closeBundle() {
      if (!isServe && !hasLogged) {
        hasLogged = true;

        // A listed stylesheet another one's copy imports is delivered with it, past every hook.
        const delivered = trimmedSoFar();

        for (const kept of started().kept(delivered)) {
          logger?.info(`${LABEL}: ${keptLine(kept, root.real)}`);
        }

        const whole = isSsrBuild ? [] : shippedWhole(imported, sources);
        // The packages of the listed stylesheets no import reached, whose warning says what to import instead.
        const unreached = new Set<string>();

        if (isUnsourced && !isSsrBuild && delivered.size === 0 && whole.length === 0) {
          logger?.warn(
            pluginError(
              "no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in stylesheets.",
            ).message,
          );
        } else if (!isSsrBuild && !isUnsourced) {
          // A source the project's alias keeps an import of was warned of already.
          const kept = new Set(every.filter((replaced) => !imports.includes(replaced)).map(({ source }) => source));

          for (const source of new Set([...imports.map(({ source }) => source), ...compiled.values()])) {
            if (!delivered.has(source) && !kept.has(source)) {
              const file = stylesheetOf(source)?.file;
              const folder = file === undefined ? undefined : packageOf(realPathOf(file), NODE_PATHS);

              if (folder !== undefined) {
                unreached.add(folder);
              }
              logger?.warn(pluginError(undeliveredLine(source, root.real)).message);
            }
          }
        }
        for (const file of whole) {
          if (!unreached.has(packageOf(file, NODE_PATHS)!)) {
            logger?.warn(pluginError(shippedWholeLine(file, root.real)).message);
          }
        }
      }
      // After each build of `--watch` too, for a name built since.
      if (!isServe) {
        warnBuilt();
      }
    },
    // The dev server calls this too, before `hotUpdate`, which handles the change there.
    async watchChange(id, { event }) {
      if (!isServe) {
        const written = await started().change(toScanPath(id), event);

        rewritten.sinceBuild ||= isWritten(written);
      }
    },
    /* Rollup keeps the module it transformed before when the module's own text
       is the same, and a stylesheet that imports a replaced one holds the
       text it inlined. Vite has its watcher ignore the cache folder, so it never
       learns that file changed. Vite 8 does not call the hook, and transforms
       every module again at each rebuild. */
    shouldTransformCachedModule({ id }) {
      return rewritten.forBuild && CSS_REQUEST.test(id) ? true : undefined;
    },
  };

  /* After Vite's own CSS handling has made a stylesheet the module that
     injects it, and before Vite rewrites that module's imports, each such
     module in the page imports the guard: every page that loads a stylesheet
     loads the guard with it, a framework's own pages too. */
  const guard: Plugin = {
    name: "frisket:guard",
    apply: "serve",
    enforce: "post",
    transform(code, id, transformOptions) {
      if (!isGuarding || transformOptions?.ssr === true) {
        return undefined;
      }
      /* Vite's client, which every dev page loads, imports the guard too: a framework that writes
         its own HTML and inlines its stylesheets, as Astro, loads it so. It imports it once its own
         body has run, since the guard imports the client back, for `import.meta.hot`, and a static
         import would run the guard first, before the client it reads is ready. */
      if (VITE_CLIENT.test(id)) {
        return { code: `${code}\nimport(${JSON.stringify(GUARD_MODULE)});\n`, map: null };
      }
      if (!CSS_REQUEST.test(id) || CSS_AS_TEXT.test(id)) {
        return undefined;
      }

      return { code: `${code}\nimport ${JSON.stringify(GUARD_MODULE)};\n`, map: null };
    },
  };

  /* Before Vite's own resolving, so an import of a replaced stylesheet
     reaches the file it is written to, however the import names it. */
  const importing: Plugin = {
    name: "frisket:imports",
    enforce: "pre",
    async resolveId(id, importer, resolveOptions) {
      if (isPreview || importer === undefined || id.startsWith("\0")) {
        return undefined;
      }
      // An alias led here, to a written file, which Vite resolves as it is.
      if (replacing.isWritten(id)) {
        if (isServe) {
          warnBuilt();
        }

        return undefined;
      }

      const [request = "", query = ""] = id.split(/(?=\?)/);
      const replaced = await replacing.find(
        request,
        async (specifier) => {
          const resolved = await this.resolve(specifier, importer, { ...resolveOptions, skipSelf: true });

          return resolved === null || resolved.external ? undefined : resolved.id;
        },
        "script",
      );

      if (replaced === undefined) {
        return undefined;
      }
      if (isServe) {
        warnBuilt();
      }

      return `${toPosix(replaced.file)}${query}`;
    },
    async transform(code, id) {
      if (isPreview || !CSS_REQUEST.test(id) || id.startsWith("\0")) {
        return undefined;
      }
      if (!isServe && !CSS_AS_TEXT.test(id)) {
        await notePackaged(id, code, async (specifier, importer) => {
          /* Vite 7 and earlier throw "Failed to resolve entry for package" for a package with no
             script entry, such as one with only `style`, where Vite 8 finds none; either way
             `notePackaged` reads the `style` entry itself. */
          const resolved = await this.resolve(specifier, importer, { skipSelf: true }).catch(() => null);

          return resolved === null || resolved.external ? undefined : resolved.id;
        });
      }
      if (replacing.isWritten(id)) {
        return undefined;
      }
      if (PLAIN_CSS.test(id)) {
        textAsWritten.set(id, code);
      }

      const file = id.split("?")[0]!;
      const rewritten = await rewriteImports(code, id, replacing, async (specifier) => {
        const resolved = await this.resolve(specifier, file, { skipSelf: true });

        return resolved === null || resolved.external ? undefined : resolved.id;
      });

      // Only the import's own text moves, on its own line, so the rules keep their lines.
      return rewritten === undefined ? undefined : { code: rewritten, map: null };
    },
  };

  return [importing, plugin, guard];
}

/* Each stylesheet of a package in `imported` that ships as it is: one no listed stylesheet is, and
   no preset names the package of, as `@codenhub/styles` names the stylesheet its CSS comes after. */
function shippedWhole(imported: ReadonlySet<string>, sources: readonly Source[]): string[] {
  const listed = new Set(sources.flatMap((source) => stylesheetOf(source)?.file ?? []).map((file) => realPathOf(file)));
  const presets = new Set(
    sources
      .filter((source) => stylesheetOf(source) === undefined)
      .flatMap((source) => {
        const { replaces = [], after } = source.delivery as { replaces?: readonly string[]; after?: string };

        return [...replaces, ...(after === undefined ? [] : [after])];
      })
      .map((specifier) => /^(?:~|npm:|pkg:)?(@[^/]+\/[^/]+|[^./@][^/]*)/.exec(specifier)?.[1]),
  );

  return [...imported].filter((file) => !listed.has(file) && !presets.has(packageNameOf(file)));
}

// The name of the package `file` is in, as `bootstrap` or `@scope/name`, or nothing outside one, as in Vite's `.vite`.
function packageNameOf(file: string): string | undefined {
  const folder = packageOf(file, NODE_PATHS);
  const [scope = "", name = ""] = (folder ?? "").split(/[/\\]/).slice(-2);

  if (folder === undefined || name.startsWith(".")) {
    return undefined;
  }

  return scope.startsWith("@") ? `${scope}/${name}` : name;
}

/* The warning for a stylesheet of a package that ships whole, with the entry that lists it, from
   the working directory. Each is named through the `node_modules` folder the working directory
   finds the package in, not through the folder a link there leads to, as pnpm's store. */
function shippedWholeLine(file: string, root: string): string {
  const named = asFoundFrom(process.cwd(), file);
  const relative = slashed(path.relative(process.cwd(), named), path.sep);
  const entry = path.isAbsolute(relative) || relative.startsWith("../") ? relative : `./${relative}`;
  const bytes = fs.statSync(file).size;

  return `${slashed(path.relative(root, named), path.sep)} ships whole, all ${bytes} bytes of it, as stylesheets does not list it; to trim it, add "${entry}" to stylesheets.`;
}

// `file`, in a package, through the nearest `node_modules` above `dir` that leads to its package, or as it is.
function asFoundFrom(dir: string, file: string): string {
  const folder = packageOf(file, NODE_PATHS)!;
  const name = packageNameOf(file)!;

  for (let at = dir; ; at = path.dirname(at)) {
    const candidate = path.join(at, "node_modules", name);

    if (fs.existsSync(candidate) && realPathOf(candidate) === folder) {
      return path.join(candidate, path.relative(folder, file));
    }
    if (path.dirname(at) === at) {
      return file;
    }
  }
}

// The warning for a source no import reached, whose stylesheet the build ships whole, or not at all.
function undeliveredLine(source: Source, root: string): string {
  const stylesheet = stylesheetOf(source);

  if (stylesheet === undefined) {
    return `no import of "${source.name}" reached the build, so none of its CSS was written.`;
  }

  const reached = `no import reached ${slashed(path.relative(root, stylesheet.file), path.sep)}, so nothing was trimmed for it;`;

  return stylesheet.isCompiled
    ? `${reached} list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.`
    : `${reached} import the file stylesheets lists, as an import of another copy of it, such as a .min.css, ships whole.`;
}

// The config file in Vite's root, as the command reads it from the folder it runs in, for `frisket()`.
async function configFile(root: string): Promise<Config> {
  try {
    return await loadConfig(undefined, root, "or pass frisket({ stylesheets: [...] })");
  } catch (error) {
    throw pluginError(error instanceof Error ? error.message : String(error), error);
  }
}

// `options.guard`, checked, so a typo such as `guard: "false"` fails rather than leaving it on.
function guardOption(options: ViteOptions): boolean {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw pluginError("the second argument must be an object, as in frisket(config, { guard: false }).");
  }
  if (options.guard !== undefined && typeof options.guard !== "boolean") {
    throw pluginError(
      `guard must be true or false, as in frisket(config, { guard: false }); it is ${JSON.stringify(options.guard)}.`,
    );
  }

  return options.guard ?? true;
}

const NOTHING: Written = { files: [], modules: [] };

function isWritten({ files, modules }: Written): boolean {
  return files.length > 0 || modules.length > 0;
}

// The modules of what a change rewrote: the files' and the own modules'.
function modulesOf<Module>(graph: ModuleGraphOf<Module>, { files, modules }: Written): Module[] {
  return [
    ...files.flatMap((file) => [...(graph.getModulesByFile(toPosix(file)) ?? [])]),
    ...modules.flatMap((id) => graph.getModuleById(`\0${id}`) ?? []),
  ];
}

interface UpdateWritten<Module> {
  graph: ModuleGraphOf<Module>;
  // What the change rewrote.
  written: Written;
  // The modules the change updates without the plugin.
  modules: readonly Module[];
  // Whether Vite reloads the page for the change: an HTML file that no module is made from.
  isPageReload: boolean;
  timestamp: number;
}

/* The modules to update: the change's own and the stylesheets'.
   Nothing when no stylesheet changed, so Vite keeps its own. For a page
   reload the stylesheets are invalidated instead, as is every module that
   imports one, since an update would stop the reload the HTML needs. */
function updateWritten<Module>({
  graph,
  written,
  modules,
  isPageReload,
  timestamp,
}: UpdateWritten<Module>): Module[] | undefined {
  const affected = modulesOf(graph, written);

  if (affected.length === 0) {
    return undefined;
  }
  if (isPageReload) {
    for (const module of affected) {
      graph.invalidateModule(module, new Set(), timestamp, true);
    }

    return undefined;
  }

  return [...new Set([...modules, ...affected])];
}

/* A dev server without HMR runs no hook for a change, so the stylesheets the
   change rewrote are invalidated in each of its module graphs, and it loads
   them again when next asked, as Nuxt's server does for each page it renders. */
function invalidateWritten(server: ViteDevServer, written: Written): void {
  // The types are the newest Vite's, which always has environments.
  const environments = (server as Partial<ViteDevServer>).environments;

  if (environments === undefined) {
    invalidateIn(server.moduleGraph, written);

    return;
  }
  for (const { moduleGraph } of Object.values(environments)) {
    invalidateIn(moduleGraph, written);
  }
}

function invalidateIn<Module>(graph: ModuleGraphOf<Module>, written: Written): void {
  const seen = new Set<Module>();

  for (const module of modulesOf(graph, written)) {
    graph.invalidateModule(module, seen, Date.now(), false);
  }
}

// Vite 5: a file created or deleted reaches no hook, so the stylesheets are reloaded here, and an error shown as Vite shows a hook's.
async function reloadWritten(server: ViteDevServer, change: () => Promise<Written>): Promise<void> {
  try {
    const modules = modulesOf(server.moduleGraph, await change());

    await Promise.all(modules.map((module) => server.reloadModule(module)));
  } catch (error) {
    const { message, stack = "" } = error instanceof Error ? error : new Error(String(error));

    server.ws.send({ type: "error", err: { message, stack } });
  }
}

function findsOf(alias: AliasOptions | undefined): (string | RegExp)[] {
  if (alias === undefined) {
    return [];
  }

  return Array.isArray(alias) ? alias.map(({ find }) => find) : Object.keys(alias);
}

/* By Vite's rule: a string maps itself and any path below it, a regular
   expression what it tests. A copy is tested, so a global one's `lastIndex`
   is left as Vite will find it. */
function isAliasedBy(find: string | RegExp, specifier: string): boolean {
  if (find instanceof RegExp) {
    return new RegExp(find).test(specifier);
  }

  return specifier === find || specifier.startsWith(`${find}/`);
}

/* Where Vite keeps its own generated files, found as Vite 5 to 8 find it,
   since the `config` hook runs before Vite has. */
// Vite's rule for its cache folder, which changed in 8.1.0.
function findCacheDir(root: string, configured: string | undefined, viteVersion: string | undefined): string {
  if (configured !== undefined) {
    return path.resolve(root, configured);
  }

  for (let dir = root; ; dir = path.dirname(dir)) {
    if (fs.statSync(path.join(dir, "package.json"), { throwIfNoEntry: false })?.isFile()) {
      return path.join(dir, "node_modules", ".vite");
    }
    if (path.dirname(dir) === dir) {
      break;
    }
  }

  const nodeModules = path.join(root, "node_modules");

  return isAtLeast(viteVersion, 8, 1) && fs.existsSync(nodeModules)
    ? path.join(nodeModules, ".vite")
    : path.join(root, ".vite");
}

function isAtLeast(version: string | undefined, major: number, minor: number): boolean {
  const [actualMajor = 0, actualMinor = 0] = (version ?? "").split(".").map((part) => Number.parseInt(part, 10));

  return actualMajor > major || (actualMajor === major && actualMinor >= minor);
}

// Two configurations that read different files, or write different sources, never share a stylesheet.
function keyOf(root: string, content: readonly string[], sources: readonly Source[]): string {
  return createHash("sha256")
    .update(JSON.stringify([root, content, sources.map(({ name, delivery }) => [name, delivery])]))
    .digest("hex")
    .slice(0, 16);
}

/* A folder as the system resolves it, as the scan walks the root. One not
   there yet is resolved through the nearest folder above it that is, so an
   output folder a build creates later is still left out when the root's
   spelling differs from its real path: a link, a `subst` drive, an 8.3 short
   name, or a Windows path in another case. */
function realPathOrSelf(folder: string): string {
  const missing: string[] = [];

  for (let dir = path.resolve(folder); ; dir = path.dirname(dir)) {
    try {
      return path.join(fs.realpathSync.native(dir), ...missing);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") {
        throw error;
      }
      if (path.dirname(dir) === dir) {
        return path.resolve(folder);
      }
      missing.unshift(path.basename(dir));
    }
  }
}

// A `url()` whose path is relative: neither a scheme's, as `data:`, a path from the root, nor a fragment.
const NOT_RELATIVE_URL = String.raw`[a-z][a-z\d+.-]*:|\/|#|__VITE_ASSET__`;
// A quoted one may hold a space or a parenthesis, as `url("bg image.png")`.
const RELATIVE_URL = new RegExp(
  String.raw`\burl\(\s*(?:"(?!${NOT_RELATIVE_URL})([^"]+)"|'(?!${NOT_RELATIVE_URL})([^']+)'|(?!${NOT_RELATIVE_URL})([^"'()\s]+))\s*\)`,
  "gi",
);

/* `css` with each relative `url()` that reaches a file from `folder` naming it
   as `urlOf` gives, its query and fragment kept; one that reaches none stays. */
function resolveUrls(css: string, folder: string, urlOf: (file: string) => string): string {
  return css.replaceAll(RELATIVE_URL, (match, double?: string, single?: string, bare?: string) => {
    const quote = double === undefined ? (single === undefined ? "" : "'") : '"';
    const url = double ?? single ?? bare!;
    const at = url.search(/[?#]/);
    const [file, rest] = at === -1 ? [url, ""] : [url.slice(0, at), url.slice(at)];
    const target = path.resolve(folder, file);

    return fs.statSync(target, { throwIfNoEntry: false })?.isFile() === true
      ? `url(${quote}${urlOf(target)}${rest}${quote})`
      : match;
  });
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`);
}

/* Every file inside `folder`, on Windows by a path written with either
   separator in any case, as Vite names a module and a watcher a file. */
function filesInside(folder: string): RegExp {
  const isWindows = process.platform === "win32";
  const separator = isWindows ? String.raw`[\\/]` : "/";
  const segments = folder.split(isWindows ? /[\\/]/ : "/").map(escapeRegExp);

  return new RegExp(`^${segments.join(separator)}${separator}`, isWindows ? "i" : "");
}

function toPosix(file: string): string {
  return file.split(path.sep).join("/");
}

/* The aliases that resolve each import of a package's name to the file its CSS is
   written to, matched by its name, as `@codenhub/styles` and not
   `@codenhub/styles/tw`, its query kept. Every route Vite resolves an import by
   reads `resolve.alias` first, a CSS `@import` and a Sass `@use` among them. An
   import of a file is resolved by `Imports` instead. */
function aliasesOf(imports: readonly ReplacedImport[]): Alias[] {
  return imports.flatMap(({ specifier, file, from }) =>
    from === undefined
      ? [
          {
            find: new RegExp(`^${escapeRegExp(specifier)}(?=$|\\?)`),
            replacement: toPosix(file).replaceAll("$", "$$$$"),
          },
        ]
      : [],
  );
}

/* The copy's file name: the last part of what an import names, as `app.css` for `./src/app.css`
   and `native.css` for `@codenhub/styles/native`, so Vite names the file it emits from it as it
   would the original's, with a CSS module's `.module.css` ending, so Vite still reads it as a module. */
function fileNameOf(specifier: string): string {
  const name = path.posix
    .basename(specifier.replaceAll("\\", "/"))
    .replaceAll(/[^\w.-]+/g, "_")
    .slice(-60);

  return /\.css$/i.test(name) ? name : `${name}.css`;
}

/* The id an own module is served as: its name, with `.css` added when it has
   none, since Vite treats a module as CSS by its extension. */
function cssIdOf(name: string): string {
  return name.endsWith(".css") ? name : `${name}.css`;
}

// The asset an own module is emitted as, as `icons.css` for `virtual:icons.css`, from its id, which ends in `.css`.
function assetNameOf(id: string): string {
  return path.posix.basename(id.replace(/^virtual:/, ""));
}

export default frisket;

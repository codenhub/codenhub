import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { ignoreFilesAbove, isInside } from "@codenhub/file-scanner";
import type { Alias, AliasOptions, HtmlTagDescriptor, Logger, Plugin, ViteDevServer } from "vite";

import { checkConfig, Claims, MIN_NODE_MAJOR } from "../claims.ts";
import type { Config, Source } from "../source.ts";
import { Builder, type OwnModule, type ReplacedImport, type Written } from "./builder.ts";
import { pluginError } from "./errors.ts";
import { createOutputFolder } from "./output.ts";
import { type FileEvent, ProjectScan } from "./scan.ts";

/* Vite 6 and newer call `hotUpdate` once per environment for one change, so
   the first call's result is kept until every environment has had it. A call
   that never comes, as when another plugin's hook throws before this one's,
   leaves its result kept this long once it settles: a change queued behind a
   long burst is never dropped while it is still running. */
const CHANGE_KEPT_MS = 60_000;
// `(` starts every extglob, as `@codenhub/file-scanner` reads them.
const GLOB_CHARACTERS = /[*?[\]{}(]/;
// Vite's test for a module it processes as CSS, which matches a Vue or Svelte style block by its `lang.css` query too.
const CSS_REQUEST = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;

// The module graph each Vite has: one per environment on Vite 6 and newer, one for both on Vite 5.
interface ModuleGraphOf<Module> {
  getModulesByFile(file: string): Set<Module> | undefined;
  getModuleById(id: string): Module | undefined;
  invalidateModule(module: Module, seen: Set<Module>, timestamp: number, isHmr: boolean): void;
}

/**
 * Returns a Vite plugin that writes the CSS of `config`'s sources for the
 * classes the project's files under Vite's `root`, and the files `content`
 * names, use. A source that replaces imports has each import it names resolve
 * to the CSS it writes for it; a source with a stylesheet of its own has it
 * served as the virtual module it names and linked from every HTML entry.
 *
 * @throws Error when Node.js is older than 24, or when `config` lists no
 *   sources or a `content` that is not an array of non-empty strings. Vite's
 *   start or build fails instead for a `content` entry that matches no file, a
 *   file the plugin cannot read, a source that fails, or a stylesheet it cannot
 *   write.
 */
export function gampi(config: Config): Plugin {
  assertNodeVersion(process.versions.node);

  // The content first, so a mistake in it reads with an example of the right form.
  const content = readContentOption((config ?? {}) as Config);
  const { sources } = readConfig(config);
  const claims = new Claims(sources);
  const modules: OwnModule[] = sources.flatMap((source) =>
    "module" in source.delivery ? [{ source, name: source.delivery.module, id: cssIdOf(source.delivery.module) }] : [],
  );
  let imports: ReplacedImport[] = [];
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
  let logger: Logger | undefined;
  // `vite preview` serves a finished build, so the plugin reads and writes nothing for it.
  let isPreview = false;
  let builder: Builder | undefined;
  // Each change still in flight: its result, the environments yet to call for it, and when it settled.
  const recent = new Map<string, { pending: Promise<Written>; left: number; settledAt: number }>();
  // How many times a change reaches `hotUpdate` or `handleHotUpdate`: once per environment, and once on Vite 5.
  let environmentCount = 1;
  /* Whether a change rewrote a stylesheet since the build before, and so
     whether this build does. A change made during a build counts for the next. */
  const rewritten = { sinceBuild: false, forBuild: false };
  // Whether a build in watch mode has run, so the next one reads the project again.
  let hasBuilt = false;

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
  const changeOnce = (key: string, file: string, event: FileEvent): Promise<Written> => {
    const now = Date.now();

    // Changes settle out of the order they started in, so every entry is checked.
    for (const [kept, { settledAt }] of recent) {
      if (now - settledAt > CHANGE_KEPT_MS) {
        recent.delete(kept);
      }
    }

    let change = recent.get(key);

    if (change === undefined) {
      const fresh = { pending: Promise.resolve<Written>(NOTHING), left: environmentCount, settledAt: Infinity };

      fresh.pending = (async () => {
        try {
          return await changeInServer(file, event);
        } finally {
          fresh.settledAt = Date.now();
        }
      })();
      change = fresh;
    }

    change.left -= 1;
    if (change.left > 0) {
      recent.set(key, change);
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
      return await started().change(toScanPath(file), event);
    } catch (error) {
      logger?.error(error instanceof Error ? error.message : String(error), {
        timestamp: true,
        error: error instanceof Error ? error : undefined,
      });
      throw error;
    }
  };
  const started = (): Builder => {
    if (builder === undefined) {
      throw pluginError("a file changed before the plugin read the project; restart Vite.");
    }

    return builder;
  };

  return {
    name: "gampi",
    config: {
      order: "post",
      handler(config, env) {
        isPreview = env.isPreview === true;
        if (isPreview) {
          return;
        }

        const configuredRoot = path.resolve(config.root ?? process.cwd());

        // Vite 5 and 6 call this hook without a context, and keep the older rule.
        cacheDir = findCacheDir(
          configuredRoot,
          config.cacheDir,
          (this as Partial<typeof this> | undefined)?.meta?.viteVersion,
        );

        const folder = path.join(cacheDir, "gampi", keyOf(configuredRoot, content, sources));
        const output = createOutputFolder(folder);
        const every = sources.flatMap((source, index) =>
          "replaces" in source.delivery
            ? source.delivery.replaces.map((specifier, entry) => ({
                source,
                specifier,
                file: path.join(output, `${index}-${entry}-${slugOf(specifier)}.css`),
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

        return {
          resolve: {
            alias: aliasesOf(imports, configuredRoot),
          },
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
      hasBuilt = false;
      recent.clear();
      builder = await Builder.start({
        imports,
        modules,
        claims,
        scan: new ProjectScan({
          root: root.real,
          viteRoot: root.vite,
          skip: [...outDirs.map(({ outDir }) => path.resolve(config.root, outDir)), config.cacheDir, cacheDir].map(
            realPathOrSelf,
          ),
          content,
          claims,
        }),
      });
    },
    resolveId(id) {
      const raw = id.replace(/^\//, "").replace(/^@id\//, "");

      const own = modules.find(({ name, id }) => raw === name || raw === id);

      return own === undefined ? undefined : `\0${own.id}`;
    },
    load(id) {
      return id.startsWith("\0") && modules.some((own) => own.id === id.slice(1))
        ? started().moduleCss(id.slice(1))
        : undefined;
    },
    /* Each own module is linked from every page: in dev as the module, which
       the server updates in place, and in a build as the asset emitted for it,
       which a policy refusing inline styles still loads. */
    transformIndexHtml(_html, context) {
      return modules.map(({ id }): HtmlTagDescriptor => {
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
      });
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

      const outside = content
        .map((entry) => path.resolve(root.vite, globBase(entry)))
        .filter((base) => !isInside(root.vite, base) && base !== root.vite);

      // Only one that exists: a `.gitignore` created above the root is read at the next start.
      outside.push(...ignoreFilesAbove(root.real).filter((file) => fs.existsSync(file)));
      if (outside.length > 0) {
        server.watcher.add(outside);
      }
      // Vite 6 and newer call `hotUpdate` for a file created or deleted too; Vite 5 has no hook for either.
      if ((server as Partial<ViteDevServer>).environments === undefined) {
        server.watcher
          .on("add", (file: string) => void reloadWritten(server, () => changeInServer(file, "create")))
          .on("unlink", (file: string) => void reloadWritten(server, () => changeInServer(file, "delete")));
      }
    },
    // Vite 6 and newer. After other plugins, which may pick the modules a change updates and would drop the stylesheets.
    hotUpdate: {
      order: "post",
      async handler({ type, file, timestamp, modules }) {
        const written = await changeOnce(`${timestamp}\0${type}\0${file}`, file, type);

        return updateWritten({
          graph: this.environment.moduleGraph,
          written,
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
        const written = await changeOnce(`${timestamp}\0update\0${file}`, file, "update");

        return updateWritten({
          graph: server.moduleGraph,
          written,
          modules,
          isPageReload: modules.length === 0 && file.endsWith(".html"),
          timestamp,
        });
      },
    },
    /* A build in watch mode watches every file read, so changing one rebuilds,
       and each rebuild reads the project again, so a file created since counts
       too. The dev server watches the root already. */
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
       learns that file changed. Vite 8 does not call the hook, and its
       watcher sees the change. */
    shouldTransformCachedModule({ id }) {
      return rewritten.forBuild && CSS_REQUEST.test(id) ? true : undefined;
    },
  };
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

/* The folder a `content` entry reads from: its path up to the first segment
   with a wildcard, as watched to see a file created there. */
function globBase(entry: string): string {
  const segments = entry.split(process.platform === "win32" ? /[\\/]/ : "/");
  const literal = segments.findIndex((segment) => GLOB_CHARACTERS.test(segment));

  return (literal === -1 ? segments : segments.slice(0, literal)).join("/") || ".";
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

// Vite 5 runs on Node.js 18, which the scan's `fs.globSync` predates.
function assertNodeVersion(nodeVersion: string): void {
  if (Number.parseInt(nodeVersion, 10) < MIN_NODE_MAJOR) {
    throw pluginError(`this plugin needs Node.js ${MIN_NODE_MAJOR} or newer; this is Node.js ${nodeVersion}.`);
  }
}

function readConfig(config: Config): Config {
  try {
    return checkConfig(config, "the configuration", "pass gampi({ sources: [...] })");
  } catch (error) {
    throw pluginError((error as Error).message);
  }
}

// A copy, so a configuration that changes its array later does not change what is read.
function readContentOption({ content }: Config): readonly string[] {
  if (content === undefined) {
    return [];
  }
  if (!Array.isArray(content) || !content.every((entry) => typeof entry === "string")) {
    throw pluginError(`content must be an array of paths or globs, as in content: ["../shared/**/*.html"].`);
  }
  if (content.some((entry) => entry.trim() === "")) {
    throw pluginError("content holds an empty entry; remove it or name a path or glob.");
  }

  return [...content];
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

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`);
}

function toPosix(file: string): string {
  return file.split(path.sep).join("/");
}

/* A replaced import that names a file, as the source of a plain stylesheet
   does, which a project imports by a path relative to the importer: the file,
   as the system resolves it, relative to the working directory, as the source
   reads it. */
function fileOf(specifier: string): string | undefined {
  if (!/^\.{0,2}[\\/]/.test(specifier) && !path.isAbsolute(specifier) && !/\.css$/i.test(specifier)) {
    return undefined;
  }

  try {
    return fs.realpathSync.native(path.resolve(specifier));
  } catch {
    return undefined;
  }
}

/* The aliases that resolve each import to the file its CSS is written to. A
   package's import is matched by its name, as `@codenhub/styles` and not
   `@codenhub/styles/tw`, its query kept. A file's is matched by its name
   only, then resolved from the importer, so `./widgets.css` and
   `../vendor/widgets.css` both reach it while another `widgets.css` keeps its
   own; the files of one name share an alias, since Vite asks only the first
   alias that matches. Every route Vite resolves an import by reads `resolve.alias` first, a
   CSS `@import` and a Sass `@use` among them. */
function aliasesOf(imports: readonly ReplacedImport[], root: string): Alias[] {
  const aliases: Alias[] = [];
  const byName = new Map<string, Map<string, string>>();

  for (const { specifier, file, from } of imports) {
    if (from === undefined) {
      aliases.push({
        find: new RegExp(`^${escapeRegExp(specifier)}(?=$|\\?)`),
        replacement: toPosix(file).replaceAll("$", "$$$$"),
      });
    } else {
      const name = path.basename(from);
      const targets = byName.get(name) ?? new Map<string, string>();

      if (!targets.has(from)) {
        targets.set(from, toPosix(file));
      }
      byName.set(name, targets);
    }
  }
  for (const [name, targets] of byName) {
    aliases.push({
      find: new RegExp(`(?:^|[\\\\/])${escapeRegExp(name)}(?=$|\\?)`),
      replacement: "$&",
      customResolver(id: string, importer: string | undefined) {
        const [request = "", query = ""] = id.split(/(?=\?)/);
        let resolved: string | undefined;

        if (request.startsWith(".") && importer !== undefined) {
          resolved = path.resolve(path.dirname(importer.split("?")[0]!), request);
        } else if (request.startsWith("/") && fs.existsSync(path.join(root, request))) {
          resolved = path.join(root, request);
        } else if (path.isAbsolute(request)) {
          resolved = request;
        }

        const target = resolved === undefined ? undefined : targets.get(fileOf(resolved) ?? "");

        return target === undefined ? null : `${target}${query}`;
      },
    });
  }

  return aliases;
}

// A file name that keeps what an import names readable, as `0-1-_codenhub_styles_native.css`.
function slugOf(specifier: string): string {
  return specifier.replaceAll(/[^\w.-]+/g, "_").slice(-60);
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

export default gampi;

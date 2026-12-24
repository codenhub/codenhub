---
status: IMPLEMENTED
last_updated: 2026-12-24
scope: How `frisket` is built, the invariants its code keeps, the decisions of its Vite plugin, and how a change to it is validated.
---

# Architecture

`frisket` reads a project's files and writes the CSS they need, from the sources a configuration lists. [CSS build](../../../../docs/specs/css-build.md) owns the contract with sources and [Design](design.md) the behavior; this page records where the code holds them and what the code must keep true. Reading files is `@codenhub/file-scanner`'s, which stays private and is inlined into this package's build (`codenhub.bundled`).

The entry points are the root (configuration, `css()`, `build()`), `frisket/preset` (`src/preset/index.ts`, for preset authors, kept apart so the trimmer's surface can be stable while the preset interface stays experimental), `frisket/postcss`, `frisket/vite`, `frisket/browser`, and the `frisket` bin (`src/cli.ts`).

## The stylesheet as a tree

`src/syntax/` reads a stylesheet into a lossless tree: `tokens.ts` tokenizes it as CSS Syntax Level 3 does, `tree.ts` builds comments, statements, declarations, rules, and grouping and other at-rules from the tokens, each node with its span in the text, and `selectors.ts` reads a rule's prelude once into a list of complex selectors, compounds, and simple selectors, cached per rule. A nested rule is a child node of its parent, read once. What the tree does not know, as a stray `}` or an unclosed block, stays in the text of the node beside it, so printing the tree unchanged gives the bytes read; `trim.corpus.test.ts` holds this, and the shape against PostCSS's, on every stylesheet of the corpus. `src/trim.ts` judges the tree and keeps the names the rest of the package imports.

The passes return a new tree: they drop, replace, or insert nodes, and a node they change records the pieces of its source it still holds. `print` (`src/syntax/print.ts`) is the one writer: `serialize` writes minified CSS as Lightning CSS writes it, `format` the readable layout the command writes with `--no-minify`, and `print` the text with a `Mapping` from each offset of the output back to the source, which a plugin delivering `css(file)` turns into a source map. Expansion, both selector trims, rebasing, and `dropUnreferenced` all work on the tree, so the mapping holds through each of them without adding fields to the public tree. `classSelector` escapes a class as Lightning CSS does; `@codenhub/styles` holds the round trip on every stylesheet it ships (`tests/integration/purge.test.ts`), and the output keeps the author's nesting.

## Trimming

`purge`, `canMatch`, and `classesOf` judge selectors as [Design → What a selector needs](design.md#what-a-selector-needs) says. An emptied `@layer` block stays, since its first place fixes the layer's order, unless it is all that remains of a `@media` or `@supports` block.

`trimFound` judges elements, ids, and attributes on every source's CSS (`cssOf` in `src/core/engine.ts`), leaving classes to the source. It is not exported, so `Source` did not change.

`src/core/components.ts` holds [Design → What a selector needs](design.md#what-a-selector-needs) for components: the engine judges an own stylesheet by `withRendered(found)`, every element and attribute found, once the scan's names hold a component (`^Link`, which `Claims.read` marks from the readers' `components`), and hands a package's stylesheet or source's pass `noticingLost`, which keeps each rule it drops that `withRendered` would keep. `Engine.notices` reads what the last emit of each source kept, so every route asks for notices after its emit.

`Claims` (`src/core/claims.ts`) asks each source's `isClass` once per word and gives a word two sources claim to both. `read` returns a file's `Candidates`, what it shows before any source is asked about a word; `classesOf` claims one run of text, memoized until `forget`, which `Engine.load` and `update` call when the sources change. It skips a file whose first 1,024 bytes start with the head `/*! frisket */`, and a file a source's `isCopy` claims. `checkConfig` (`src/core/validate.ts`) refuses a key `CONFIG_KEYS` does not hold; `CONFIG_KEYS` is typed by `Config`, so the two cannot drift. Its suggestion is the known key within edit distance of a third of the key's length, at least one, compared in any case.

`PackagedStyles` (`src/core/packaged.ts`) holds [Design → Unreferenced at-rules and tokens](design.md#unreferenced-at-rules-and-tokens) for the packages a project imports: `Claims.read` and `mentions` mark each package stylesheet a file imports among its names, as `@/app/node_modules/swiper/swiper.css`, so a scan counts it like any other name, and `Engine.emit` asks `mentioned` what those stylesheets hold. It resolves through the `Host`, so it finds nothing in the browser, and reads each file again on every emit, since a workspace's package changes while a dev server runs, but looks for names in it only when its text changed.

## Reading files

`readByLanguage` (`src/readers.ts`) picks a reader as [Design → Reading files](design.md#reading-files) says. `LANGUAGES` lists each language's endings, reader, and template syntax; each kind of template code is a `TemplateCode` the markup reader tries between tags, inside a tag, and inside a value. A language is one entry there and one page in `src/readers.test.ts`, and the tests fail on an entry with no page. `readImports` (`src/modules.ts`) reads what a script reads from each CSS module it imports, or `"all"`.

A reader reads code inside code, as a binding's value or a template literal's `${…}`, as a piece of the file, and where each `{` read as code closes is kept for the whole file by its index there (`FileMemo`), so a `{` the search for an outer one passed is told at once when its own piece is read; each level of nesting is searched once, not again for every level around it. Where a `<script>` or `<style>` closes is found among the places of its closing tag in the whole file, listed once.

The markup reader jumps from one stop, a character a tag, a comment, template code, or a script expression starts with, to the next, rather than trying each character between. Each syntax marks its stops and the first characters of its template code in `units`, a table of the ASCII characters, so telling one is an index into it, and a tag's name and attributes are read by comparing characters, with no regular expression run for each tag.

Every scan reads files through `readEach` (`src/core/reads.ts`): `findUsed` in `src/core/build.ts`, which the command, its `--watch`, `build()`, `frisket why`, and `frisket/browser` run, and `ProjectScan` in `src/plugins/scan.ts`, which both plugins run. Each hands it how to stamp and read an item, so the module reads no file itself. It keeps 8 reads in flight and hands them over in order, so the first file that fails fails the scan as before. `DiskPace` of `@codenhub/file-scanner` decides how each read or stamp reaches the disk: on Windows, through Node.js's thread pool, 8 at once; elsewhere the process waits for each, until 8 more calls took over 0.5 ms than took less, as on a network disk, then hands the rest to the pool. On Linux, a trip through the pool costs many times the read of a small file, and waiting builds a project of 2,000 pages in 0.47 to 0.62 of the time, as [Time](../comparison.md#on-linux) shows. On Windows, opening a file costs more than reading it, and 2,000 small files read in a third of the time through the pool. Each file is read by `readText` of `@codenhub/file-scanner`, which opens a file the walk found once for the binary check and the read, rather than through `readFiles`, which resolves and stats each path again. With no sources, the plugins' first scan reads the files of the walk that listed the project's stylesheets (`projectStylesheets`) rather than walking again, when it leaves out the same folders: a Vite plugin configured after frisket can move an output folder, and the scan then walks for itself.

A scan of files on disk keeps each file's `Candidates` by its stamp (`src/stamp.ts`): size, change times, and inode, or none for a file changed within 2 seconds of the scan. A `Reads` holds them, and a file it has no stamp for is read again, as is one whose read depends on the sources, which its scan records with no stamp. The command's `--watch` keeps a `Reads` per config and output, and `ProjectScan` one beside the counts it keeps per run and per name to tell what a change gained and lost, stamping a file by whether `content` names it, since that changes how it is read. Neither keeps a copy or the `Candidates` of a stylesheet that composes, which depend on the sources: `ProjectScan.reclaim` reads only those again after a stylesheet changes. `build()` and `frisket/browser` keep nothing between calls; a run of text two files hold is claimed once within a call.

For `dropUnreferenced`, a file's `Candidates` hold its `Mentions` (`src/unreferenced.ts`): the custom properties it names, and its text in lower case. The trim asks every file at once for the keyframes names and font families its stylesheets define, with one regular expression over all of them, and each word is answered by the first file that names it, rather than splitting each file into words that most builds never ask about. A file is asked whether it is a stylesheet's own only when it names one of those words or a custom property. What a file holds depends on its text alone, so the stamped record holds whatever the stylesheets come to define.

The command checks stamps within the same eight reads as the plugins. When pages link the stylesheets to build, a watch keeps a separate `Reads` for the written `href` values, including an empty list for files with no links. It resolves each linked stylesheet path afresh once per scan, since the stylesheet can disappear while the page stays the same. Each output still checks its own candidates against that scan's stamps. A file whose links hold but whose candidates need a fresh read is read on demand, with the text shared across outputs for that build alone.

The walk uses the directory listing to skip a separate lookup for a missing `.gitignore` in a subfolder. A name that differs only in case, or any non-ASCII name, leaves the lookup to the file system. The root and its ancestors up to the repository are checked directly.

For a file found by the walk, the scanner reads the first 8,000 bytes through a file descriptor. This saves creating a Node.js `FileHandle` per file. A short read on a network file system can leave bytes unread, so the scanner continues until the probe fills or a read returns zero. For text it reads any remaining bytes from the same descriptor, then closes it even if reading failed.

## Writing rules

`writeRule` writes a rule plain or in a variant's template, and `writeClass` a declaration list or `&` rules for one class; `insertByKey` merges rules into a layer by sort key, as styles' [generator](../../../styles/docs/internal/generator.md#where-a-utility-sits-in-the-cascade) records. `writeCandidate` writes a candidate such as `md:ic-lg` from its class's plain rules and a variant table its caller passes. The data (classes, bodies, ranks, layers, variants) stays with each package, as [CSS packages](../../../../docs/specs/css-packages.md#what-a-package-gives-frisket) settles.

## Presets

`presetSource` (`src/core/preset.ts`) compiles a `Preset` into the internal `Source` every route reads, so the engine, claims, `@compose`, and delivery know no preset. It checks the rules the first time a word is asked about, so a preset may build its tables lazily, and keeps each word's answer: the scan asks once per word in the project, and `css`, `compose`, and `describe` ask again. `css(found)` writes the claimed classes, sorts them by key and then name, and either merges them into the preset's stylesheets (`withWritten`), each parsed once and trimmed with `purge`, or lays them out by layer (`laidOut`); `withLayerOrder` puts the `@layer` statement after the leading `/*!` comments. `arbitraryValue` is the one check of a bracketed value. A preset without a `delivery` compiles to `{ replaces: [] }`; `withFirstStylesheet` (`src/core/engine.ts`) finds those and the first listed stylesheet, and every route gives that stylesheet's target `with`, which `emit` writes after its leading statements and judges with it; `buildCss` leaves those presets out of its own targets and gives them empty outputs. `checkPreset` (`src/core/validate.ts`) reads an object with `isClass` as a 0.7 source and passes it through unchanged, until 1.0. Its tests use a fixture preset in `src/core/preset.test.ts`, never `@codenhub/styles` or `@codenhub/icons`, which depend on `frisket`.

## `@compose`

`expandCompose` (`src/core/compose.ts`) implements [Design → `@compose`](design.md#compose).

- A name is matched unescaped, so `w-1\/2` and `w-1\2f 2` are one class; expansion is memoized, and a cycle is reported at the rule that closes it.
- Each route passes the stylesheet's own text as the route received it (`asWritten`): PostCSS the root its `Once` saw, Vite the text `frisket:imports` saw before `vite:css` inlined trimmed copies, a `css(file)` source the file as read. Expanding the compiled text would copy page-dependent trims.
- A stylesheet without the directive comes back byte for byte.
- On the plugins, the scan expands each project stylesheet that composes for its mentions alone, so `dropUnreferenced` keeps what the copies read; when the whole file fails there, as for a class only the final expansion inlines, it expands each class alone and skips those that fail.
- In dev, the Vite plugin reloads each stylesheet it expanded when a plain stylesheet's file changes, since its expansion may have read it ([#1028](https://github.com/codenhub/codenhub/issues/1028)), and resolves each relative `url()` of a copy to the file, through `/@fs/` outside the root, or to an emitted asset in a build ([#1026](https://github.com/codenhub/codenhub/issues/1026)).
- A stack of variants is written by `wrapEach` (`src/write.ts`), which applies each template in turn, outermost first; a preset's stacked class goes through the same function, so both nest alike.
- The theme values composed classes read come from each source's optional `themeOf(names)`, which a preset without `css` answers for the classes its `compose` does not give; `expandCompose` writes them once, after the stylesheet's leading statements (`leadingCount`).
- The PostCSS plugin expands in `OnceExit`, after every plugin's `Once`, and reports each `css(file)` stylesheet a copy came from as a `dependency`, so a watching bundler reruns it.

## Configuration and the command

- `frisket()` from `frisket/vite` reads its configuration in Vite's `config` hook, the first that knows the root: the config file found there, or the one passed in, which `frisket()` checks at once but reads paths from only then.
- `checkConfig` takes the folder relative paths start at, and gives each `css(file)` made with a relative path its place through `CssFile.placedAt`, since a config may import another instance of the module. The command rebases a config file's paths onto its working directory (`fromFolder` in `src/command/configs.ts`), where its flags are read from, so both lists join.
- A list's configs must write different outputs and reports, compared as the system resolves the paths, case aside on Windows.
- An output is written to a temporary file beside it and renamed over it (`src/output.ts`), keeping the old file's permission bits outside Windows, so a reader never sees half a file. It replaces only a file starting with this tool's head, or only whitespace, and refuses a folder, pipe, socket, or device.
- `copyAssets` checks every target before writing any, so a clash leaves the output unwritten too.
- The kept line's sizes come from the engine's `Output.sizes`, measured on the trimmed tree before it is rebased, so every route measures alike and none lays a stylesheet out again to measure it.
- `--watch` watches the config's folder alone, not recursively, so a config at the root does not watch the project. The config is the module Node.js loaded first: importing the same URL returns it, so a change only prints a restart line. It ignores the output, report, and their temporary files, comparing folders as the system resolves them, so a link to the output folder starts no build.
- Only a missing `lightningcss` gives the notice; a broken native binary fails rather than passing for an absent package. The command's tests mock `minify`, so they read what was trimmed, not what Lightning CSS merged.
- `why` keeps what each file showed through `findUsed`'s `onFile` hook, with the text the scan read, and claims it once the stylesheets are loaded. The readers record no positions, so for the line it reads ever longer runs of a file's first lines from that text, halving the range each time, for at most three files per name, and reads no file again.

## The engine

`Engine` (`src/core/engine.ts`) is the one trim every route runs: the command, `build()`, `frisket/browser`, `frisket why`, and both plugins. It holds the sources, the `Claims` the scan reads the project with, and a `Host`. A route loads the plain stylesheets (`load`, or `update` for one, with the text a bundler hands over), gives it what its scan found (`use`), and calls `emit` with its targets: a source, the import it replaces, how to rebase its paths, and whether to map it for a source map. `emit` trims the targets in the order of `sources`, whatever order the route found them in, judges them together for `dropUnreferenced`, and returns each target's CSS in the order given, with the selectors each source dropped and the report. A source two imports reach lists each dropped rule once. `report` joins what several emits dropped, for a route that writes in more than one pass: Vite's copies written on different changes, and PostCSS's `Once` and the rules an inliner writes in after it.

Each route is an adapter that reads, scans, and delivers. `buildCss` (`src/core/build.ts`) places the CSS where imports reach it and bundles; `why` tracks which rules the final trim emptied and which names each selector needed; the Vite `Builder` (`src/vite/builder.ts`) tracks which copies are stale and writes them; the PostCSS plugin matches imports and puts the trimmed nodes in place. `src/routes.test.ts` holds every route to the command's CSS and report on the same fixtures.

- **One failure policy.** The first target that fails fails the emit, naming its source, and nothing is returned to write, so no route writes part of a pass. [Design](design.md) names no other, and the command already stopped at the first failure; the Vite plugin, which wrote the copies that succeeded beside one that failed, now writes none of that pass.
- **A plain stylesheet is its own kind of input.** `CssFile` (`src/core/stylesheet.ts`) implements `Source`, so the checked configuration's `sources`, the presets then the stylesheets, stays one list for every route, and `stylesheetOf` tells it from a preset by its class. `css()` returns it typed as the public `Stylesheet`, which shows only its `name`. It reads its file through the `readText` it is given, so `frisket/browser`'s `css()` makes one from text.
- **One home per helper.** The stylesheet endings and glob characters are in `src/core/files.ts`, `realPathOf` in `src/host.ts`, and the elements a browser sets in `src/trim.ts`.

## The core and the browser

`buildCss` (`src/core/build.ts`) is the build both `build()` functions run; `place` (`src/core/place.ts`) joins the sources' CSS where imports reach them and nests a listed stylesheet in its import's conditions (`blocksOf`). `src/core/` imports nothing from Node.js, which `src/browser.test.ts` holds by bundling `src/browser.ts` and failing on any `node:` import. What depends on the host comes in a `Host`: `NODE_HOST` (`src/host.ts`) or the browser's `posix` paths, which leave out `resolveImport` and `readFile` and so refuse `bundle`. With `sourceMap`, `placed` returns the spans each piece of its CSS was copied from, and `buildMaps` (`src/core/build-map.ts`), which the command passes to `buildCss` as `maps` so `frisket/browser` bundles none of it, follows them through `src/core/sourcemap.ts` to each stylesheet's printed `Mapping`, then node by node through the steps that rewrite the CSS, into a Source Map v3; `minify` (`src/minify.ts`) hands it to Lightning CSS as the input map and takes the chained map back without its own input's name. `TOOL_PREFIX` in `place` repeats `withoutPrefix` from `src/postcss/resolve.ts`, since `src/core/` cannot import that module.

The code is in three layers, each importing only from the layers below it:

1. **Text.** `src/syntax/`, which parses and prints a stylesheet, and the modules beside `src/core/` that read and judge text: `trim.ts`, `check.ts`, `classes.ts`, `readers.ts`, `modules.ts`, `unreferenced.ts`, and `write.ts`. They never import `src/core/`.
2. **The core.** `src/core/`: the engine, the build, the stylesheets and presets, the claims (`claims.ts`), what components render (`components.ts`), what the packages' stylesheets a project imports read (`packaged.ts`), the `keep` option (`keep.ts`), why a kept rule stayed, for `why` and the report (`kept.ts`), the configuration's checks (`validate.ts`), `@compose` (`compose.ts`), and variants (`variants.ts`).
3. **The hosts.** Everything else: the command, `build()`, the plugins, and `frisket/browser`, which imports the core and the text layer alone.

`src/layering.test.ts` fails on a run-time import across the layers or from Node.js in the first two; a type-only import names no module at run time, so it may reach a layer above. The command is `src/command.ts`, which dispatches, and `src/command/`: parsing the command line (`args.ts`), finding the configs and the stylesheets the pages link (`configs.ts`), building and writing an output (`build.ts`), `--watch` (`watch.ts`), `check` (`check.ts`), and `why` (`why.ts`). `build()` is in `src/build.ts`, the reading of a project's files from disk in `src/project.ts`, and writing an output file in `src/output.ts`.

## The Vite plugin

`frisket(config, { guard })` returns three plugins: `frisket:imports`, the trim, and the guard. `src/plugins/` holds what it shares with the PostCSS plugin.

### Delivery

- Each import a `{ replaces }` source names is written under `<cacheDir>/frisket/<key>-writing-<id>/<source>-<import>/`, under the import's last path part, so the emitted file is named as the original's. The key hashes the root, `content`, and each source's name and delivery, so two configurations never share a file; source maps get their own key, so original text stays out of ordinary builds.
- A package's name reaches its file through `resolve.alias`, by exact name with its query kept, since every route Vite resolves an import by reads aliases first. Rejected: one alias per file name with a `customResolver`, which missed an import through a package and which Vite 8 deprecates and Vite 9 removes ([#949](https://github.com/codenhub/codenhub/issues/949)).
- Vite's CSS resolver reads aliases and nothing else, so `frisket:imports` (`enforce: "pre"`) rewrites each `@import`, and Sass `@use` and `@forward`, that reaches a listed file to name its copy, blanking comments first and changing only the specifier, so lines stay. A Sass `pkg:` URL never asks Vite, so `findSassPackage` resolves it as Sass's importer would.
- A copy importing another listed file points at that file's copy, since `vite:css` inlines imports from disk, past every plugin's hooks; importing the original would ship it whole.
- In dev with CSS source maps, the cache file carries an inline map, since Vite reads CSS imports from disk.
- A copy written with the presets without a delivery ends its leading `@import` rules with an empty rule, `:where(#frisket-keeps-order){}`, at the end of the last import's line, so no mapped line moves. Vite's inliner, postcss-import, moves each `@layer` statement among the leading imports above every file they inline, which ranked the presets' layers ahead of an imported preset's, unlike every other route; a rule ends those imports. The plugin's `transform`, after `vite:css` has inlined them, blanks the rule with spaces, keeping later positions for the map Vite chains. A rule left in place matches nothing. Rejected: the presets' CSS as a cache file the copy imports, whose `@layer` statement the inliner moves above the kit all the same.
- A `{ module }` name without `.css` is served as `<name>.css`, since Vite reads a module as CSS by its extension.
- The guard is imported into Vite's client with a dynamic `import()` at its end: the guard imports the client back for `import.meta.hot`, and a static import ran the guard before the client was ready ("Cannot access 'hmrClient' before initialization"), leaving the client's stylesheets unapplied.

### Which files are read

Everything under the Vite root, as Tailwind's source detection reads it, less:

- **What `.gitignore` excludes**: in the root, every folder below, and every folder above up to the one holding `.git` (the root's alone when none does), with git's precedence. The root itself is never excluded, though a line above it matching the files under it, as `playground/**`, excludes them as git does; `content` reads them. The matcher is in-house (`@codenhub/file-scanner`, under [Few dependencies](../../../../docs/guidelines/code.md#few-dependencies)), held to `git ls-files --others --exclude-standard` by its tests, and reads the same files with or without git, as a Docker build without `.git` has them. `.git/info/exclude` and global excludes are not read, so every machine builds the same stylesheet; matching is case-sensitive, as git's is by default. A `.gitignore` that is a link is not read, as git does not.
- **`node_modules` and `.git`**, at any depth.
- **Each build output folder inside the root**, `build.outDir` and each environment's, resolved through the nearest existing folder so a root spelled other than its real path still leaves it out; a folder that is or holds the root never is. An output only another configuration names is read unless `.gitignore` excludes it. Rejected: recording each build's folder in the cache, a file to keep for a case `.gitignore` covers.
- **Vite's cache folder and the plugin's.**
- **Stylesheets**, every extension Vite processes as CSS, since `border: 1px solid` would keep `.solid`. With `dropUnreferenced` on, the default, they are read for their mentions alone: `ProjectScan`'s `#show` on the plugins, and on the command and `build()` a walked stylesheet marked `isMentionOnly`, which `findUsed` reads with `Claims.mentions`. A Vue or Svelte file's CSS is read with the file.
- **Binary files**, by git's rule: a NUL in the first 8,000 bytes, unless the file starts with a UTF-16 byte order mark; only those bytes are read. Rejected: a list of binary extensions, never complete.
- **Copies** a source's `isCopy` claims.

`scan: false` turns the walk off: `ProjectScan` takes `isScanning: false` and reads only `content`, and the command's `walkOf` returns no walk. A link to a file is read; a link to a folder is not followed, so a cycle cannot hang the scan. A file or folder the scan cannot read fails startup naming it rather than building without its classes. `content` entries resolve from the root as Vite resolves its own paths, and are read whatever the filters say, except copies.

### Live update

- Vite 6 and newer call `hotUpdate` once per environment. The plugin rereads the file on the first call and keeps the result until every environment has called, so a burst of changes cannot drop one; a call another plugin's error stops is awaited a minute at most. Its hook runs after every other plugin's, since a framework may pick the modules a change updates. A change that rewrites no file returns nothing.
- Vite 5 calls `handleHotUpdate` for changes only, so the plugin takes created and deleted files from the watcher and reloads modules itself, and only a server with HMR takes them.
- An HTML file has no module, so the plugin invalidates the copies and their importers and lets Vite reload the page.
- Nuxt runs one plugin in two dev servers; the server's has no HMR, so Vite calls none of its hooks for a change, and the plugin invalidates the rewritten stylesheets in each of its module graphs.
- A `.gitignore` created, changed, or deleted rereads the root; one above the root is watched when it exists at startup, since watching for a new one means watching folders that can hold the whole repository.
- `content` outside the root is added to the watcher from each entry's path up to its first wildcard, `node_modules` aside.
- A changed file that is empty is waited on for at most 100 ms, as Vite's own `read()` waits, since a write empties the file first and chokidar drops a second change within 50 ms; the wait is in the scan, so it covers every route.
- A copy that cannot be written shows on the page and in the terminal, where Vite prints no hook error from a change, and is written on the next change.
- A change to a listed stylesheet claims again what each file showed and reads no file but a copy or a stylesheet that composes (`reclaim`).
- `vite build --watch` watches each file read, under the root as Vite names it, and walks the whole project again in each rebuild's `buildStart`, keeping what a file showed while its stamp is the same. Rejected: new files only on restart, which kept a new component's classes out until a restart nobody knew to do.
- On Vite 5 to 7, `shouldTransformCachedModule` asks for every CSS module again after a copy changed, since Rollup keeps a module whose own text did not change. On Vite 8 the `config` hook adds the copies' folder to `build.watch.exclude`, since its watcher sees the cache and started a second build per change. Rejected: watching the root with `addWatchFile`, which rebuilt without end.

### The cache folder

A copy must be a real file, since Vite's CSS and Sass resolvers do not ask plugins, so a virtual module would not reach them. The `config` hook runs before Vite resolves its configuration, so the folder is found as Vite finds it: `cacheDir` against the root, else `node_modules/.vite` beside the nearest `package.json`, else, from Vite 8.1.0 (read from `this.meta.viteVersion`), `node_modules/.vite` under the root when it exists, else `.vite` under the root. It is created on every write and taken as the system resolves it. A `$` in the path is escaped, since Vite applies an alias's replacement as a `String.prototype.replace` pattern. Each run takes an idle folder for its key by renaming it, or creates a new one. The key alone cannot separate concurrent builds with different keep lists or callbacks. Closing a server, build or watcher returns the folder for reuse. Each copy is written through a temporary file and renamed, and rewritten only when its bytes change.

### A project's own alias

The `config` hook runs after every other plugin's, and for each import an existing alias would resolve, by Vite's rule, the plugin adds none and warns once per alias. A project aliases a package on purpose, to a fork or a vendored copy. Rejected: overriding it, which breaks the project's choice silently. Rejected: failing, which blocks a project that wants the alias and the plugin for other imports. Rejected: transforming every CSS module to inline its imports, which missed Sass's own resolution, needs a CSS bundler, and takes over `@import` for every file.

### `vite preview`

Runs none of the plugin: it adds no alias and reads and writes nothing, so a bad `content` entry or unwritable cache cannot stop a preview. Vite 5.0.x does not pass `isPreview`, so there it runs as for the dev server. Rejected: raising the peer floor to 5.1.0 for that case.

`vite` is an optional peer, `>=5.0.0`, and `.github/workflows/vite.yml` runs the suite against that range.

## The PostCSS plugin

- It takes `root.toString()` in `Once`; reading the file from disk would undo earlier plugins' edits. Each trimmed node takes the PostCSS source of the node it came from, and `OnceExit` restores the original inputs and positions after other plugins resolved paths, so the map points at the original lines.
- Before pruning, `Once` includes reads from the generated CSS of presets imported through other stylesheets. Waiting until the inliner runs can lose the only definition of a property that CSS reads.
- `OnceExit` finds what an inliner after it wrote by each run's PostCSS input (`inlinedRuns`, `listedByInput`), and keeps the inputs of the rules it wrote in `trimmedInputs`, so no instance trims them twice.
- One `ProjectScan` per instance and working directory lasts across runs. It reports each `content` folder and each top-level folder holding a file it read as `dir-dependency`, and never the working directory, which holds the output and `node_modules` ([#950](https://github.com/codenhub/codenhub/issues/950)).
- It trims one stylesheet at a time per instance, since webpack can run two through one instance at once and one would be trimmed with the other's text.
- `src/postcss.ts` also exports the plugin as `"module.exports"`, which Node.js returns for `require()` of the module, as `postcss-load-config` and Next.js's webpack build call it.
- With both plugins installed, Vite resolves a listed stylesheet to its copy, so PostCSS sees the copy's path and does not trim it twice.

`postcss` is an optional peer, `>=8.1.0`, since 8.0 never runs `Once` and `OnceExit` ([#972](https://github.com/codenhub/codenhub/issues/972)); `.github/workflows/postcss.yml` runs the plugin's tests against that floor. PostCSS 8.4.0 and earlier count a node's end at its last character, and 8.4.31 and later one past it, so `endShiftOf` parses `a{}` to learn which.

## Node.js

The command and both plugins need Node.js 24 or newer (`MIN_NODE_MAJOR` in `src/node.ts`, as `engines.node` states), and each checks first and fails naming both versions, since Vite 5 runs on Node.js 18 and the scan uses `fs.globSync`. It stays on the `.node-floor` line while `@codenhub/styles` and `@codenhub/icons` do, as [Node.js support](../../../../docs/specs/packages-lifecycle.md) settles.

## Build and development

`pnpm build frisket` bundles the six entry points in one run, with `@codenhub/file-scanner` inlined, so they share chunks: built apart, `dist/cli.js` held its own copy of `src/source.ts` and treated a project's `css()` source as a package's ([#937](https://github.com/codenhub/codenhub/issues/937)), which a test running `dist/cli.js` in `src/command.test.ts` holds. The syntax stays erasable TypeScript, since workspace build scripts, such as `scripts/build-classes.mjs` in `@codenhub/styles`, import the source as it is.

```sh
pnpm test frisket
pnpm typecheck frisket
pnpm build frisket
```

`bench/` times a change, outside the published files: `node bench/gen.mjs node_modules/bootstrap/dist/css/bootstrap.css <folder> 2000` writes a project as [Timing scripts](../comparison.md#timing-scripts) does, and `node bench/time.mjs <runs> <stylesheet> <folder> <dist>...` times `build()` and the command of each built copy on it, cold and alternating, with each output's bytes. Write the project outside the repository, whose `.gitignore` would leave it out of the scan, and copy `dist` under `node_modules/` to keep a build to compare against.

`@codenhub/styles` and `@codenhub/icons` export presets and declare `frisket` an optional peer, so for a change to the preset contract or its helpers, run `pnpm verify frisket styles icons`.

## Testing

- **Each reader**, against fixtures of each file type, including what it must not miss: `clsx({ switch: on })`, `createElement("table")`, `dataset.state`, Svelte's `class:active`, Vue's `:class`, Astro's `class:list`, a Django template, a Markdown table, and Pug.
- **Random markup and script**, made of seeded random pieces that open and close tags, values, strings, comments, template code, and blocks: every language reads any of them without failing, and a few repeated, nesting what they open, in time that grows linearly with the repeats. Random stylesheets, seeded too, are written back byte for byte, and the tokenizer covers them end to end cut anywhere. A failure names its seed.
- **`languages`**: validation, the longest ending winning, a built-in language by name, a reader returning a promise, a reader failure naming the file, and a build with a reader of its own.
- **The judging**, with selectors of every kind, nesting, and never-matching selectors.
- **The breakage benchmark**: a project per stack in `fixtures/breakage`, written as that stack writes classes, with the HTML its pages render in each state. A build fails a test when it removes a selector an element of those pages matches, as `frisket check` tests. `src/breakage/compare.ts` runs PurgeCSS on the same cases for the [comparison page](../comparison.md#what-each-breaks).
- **The [#869](https://github.com/codenhub/codenhub/issues/869) reproduction**, as a build test: its outputs shrink, and a nested rule goes when its own class is not found while its parent stays.

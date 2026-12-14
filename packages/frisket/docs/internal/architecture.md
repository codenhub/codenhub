---
status: IMPLEMENTED
last_updated: 2026-12-14
scope: How `frisket` is built, which specification each part follows, and how a change to it is validated.
---

# Architecture

`frisket` finds the classes a project's files name and writes the CSS they need, from the sources a configuration lists, as [CSS build](../../../../docs/specs/css-build.md) designs it. Reading files is `@codenhub/file-scanner`'s, which stays private and is inlined into this package's build (`codenhub.bundled`); this package starts from their text.

`frisket` exports what a project needs: the configuration, `css()`, and `build()`. `frisket/source`, in `src/source/index.ts`, exports what a source author needs: the tree, the tree-shaker, `findClasses`, and the rule writers. It is kept apart so the trimmer's surface can be stable while the source interface stays experimental, as the [roadmap](roadmap.md) records. `frisket/browser`, in `src/browser.ts`, exports `build()` and `css()` from text alone, as [CSS build → In the browser](../../../../docs/specs/css-build.md#in-the-browser) designs. `src/source.ts`, beside `src/source/`, is the internal module the Node.js entry points import `Source`, `Config`, and `css()` from.

Each part below names the code that holds it and the document that settles it.

## The stylesheet as a tree

`parse`, `serialize`, and `format` in `src/tree.ts` read and write minified CSS with no nesting, as Lightning CSS writes it. `classSelector` writes a class's selector escaped as Lightning CSS writes it. `@codenhub/styles` holds the round trip on every stylesheet it ships, in its `tests/integration/purge.test.ts`: parsing and writing one back gives the same bytes.

A hand-written stylesheet parses too, which is what `css(file)` relies on. A nested rule stays in its parent's body as text, so the tree's shape is the same for nested and flat CSS; `purge` and `classesOf` parse a body that holds a nested rule and judge it with the parent's selector in place of `&`, as [Trimming CSS](../../../../docs/specs/css-trim.md#nesting) settles.

For a plugin delivering `css(file)`, `Positions` in `src/positions.ts` follows offsets back through each pass over the text. Expansion, both selector trims, rebasing and `dropUnreferenced` record the ranges they replace or remove. This keeps repeated selectors distinct without adding fields to the public tree. Every rule an expansion writes points to the rule that held `@compose`.

## The tree-shaker

`purge` keeps the rules whose selectors can match a set of used classes, and `canMatch` and `classesOf` read the classes a selector requires or names. A `@layer` block that purging empties stays, since where it first stands fixes the layer's place in the cascade, unless it is all that is left of a `@media` or `@supports` block.

In a `css(file)` stylesheet, `purge` also keeps the rule after a `/* frisket keep */` comment, and every rule between `/* frisket keep start */` and `/* frisket keep end */`, as [Trimming CSS](../../../../docs/specs/css-trim.md#keeping-a-rule-from-its-stylesheet) settles. `eachKeepComment` lists what each comment keeps, for `frisket why`, and each start or end with no partner, which the stylesheet's load prints as a notice.

`trimFound` judges the rest of a selector the same way: its elements, ids, and attribute names against what the project's files show, leaving classes alone. `cssOf` in `src/claims.ts` runs it on every source's CSS, on every route, as [Trimming CSS](../../../../docs/specs/css-trim.md#where-the-judging-runs) settles. It is not exported, so the `Source` contract is unchanged.

## Finding classes

`findClasses` in `src/classes.ts` reads text as words of the characters a class may hold, `:`, `.`, and `/` among them, and yields those a set of known classes holds, or anything that answers `has`, with the second readings around a colon, a dot, or a slash that [Generator](../../../styles/docs/internal/generator.md#decimals-and-fractions) in `@codenhub/styles` records. `findWords` yields every word and its parts, with `data-motion` for `dataset.motion`, for a file read as words.

`readByLanguage` in `src/readers.ts` picks a reader by the file's extension, as [Trimming CSS](../../../../docs/specs/css-trim.md#what-a-file-shows) designs: markup, script, Markdown, or words. Each is a tolerant tokenizer that returns the text in the class role, which `findClasses` reads, and the element, id, and attribute names the file shows.

`DERIVED_CLASSES` in the same file lists the components that add classes built from a prop, Vue's `<Transition>` and React Transition Group's `<CSSTransition>`, and `readTag` shows those classes when the prop is written as text.

`LANGUAGES` lists each language the readers know: its file name endings, the longest of which wins, so `.blade.php` is Blade and not PHP; its reader; and for markup, its syntax, which is the template code it writes and whether `{…}` is code. Each kind of template code is a `TemplateCode`, which finds where the code starts and ends. The markup reader tries it everywhere, between tags, inside a tag, and inside a value, so a `>` inside the code ends no tag. A language is one entry there and one page in `src/readers.test.ts`. The tests fail on an entry with no page, and run every kind of code each language lists in each place it can stand.

`Claims` in `src/claims.ts` asks each source's `isClass` once per word, hands each source only the words it claimed, and gives a word two sources claim to both. `read` returns both for a file, the classes and the names, each marked with its role (`<table`, `#main`, `[data-state`) in one set. It skips a file that starts with the head `/*! frisket */`, within its first 1,024 bytes, and one that a source's `isCopy` claims. It also checks a configuration (`checkConfig`) and wraps a source's failure in an error that names the source. The readers also note each start of a name built at runtime (`prefixes`); `builtNotices` in `src/built.ts` turns those into the warning, for the classes of `css(file)` stylesheets that start with one and were not found, and each route prints each message once.

A listed stylesheet whose name ends in `.module.css` is judged by its importers, as [Trimming CSS → CSS modules](../../../../docs/specs/css-trim.md#css-modules) settles. `readImports` in `src/modules.ts` reads, from a script file, the names it reads from each module it statically imports, or `"all"` when it uses the object in a way not followed; `Claims` matches each import to a listed module and returns those reads with the file's names, and the build gathers them per module (`addReads`). `moduleRulesOf` reads what a module's own rules keep beyond that: the classes each class `composes`, in the module or from another one, and the classes inside `:global`, which the whole project shows.

## Writing rules into a layer

`writeRule` writes a rule plain or in a variant's template, and `insertByKey` merges written rules among a layer's own by sort key, as [Where a utility sits in the cascade](../../../styles/docs/internal/generator.md#where-a-utility-sits-in-the-cascade) records. `writeCandidate` writes a candidate such as `md:ic-lg` from its class's plain rules and a variant table its caller passes, for a class whose rules are more than one selector and body: a selector list, several rules, or a rule inside a reduced-motion `@media`, as an icon class's are.

The data stays with each package: which classes exist, their bodies, and their ranks, which `@codenhub/styles` reads from Tailwind at its build, failing when that Tailwind writes a variant otherwise than `VARIANTS` holds it, and the layers and variants themselves, which both CSS packages take from the private `@codenhub/style-system`. Each package writes its own classes' plain rules and wraps them in its own layer; this package writes them under a variant, through `writeRule` or `writeCandidate`; a package states its layers and sublayers, as [What a package gives `frisket`](../../../../docs/specs/css-packages.md#what-a-package-gives-frisket) settles.

## The source interface

`Source` in `src/core/stylesheet.ts` is a package's code that writes the CSS for the classes a project names, and `Config` what a configuration file exports: `sources` and, optionally, `content`. `stylesheet` there makes the source of a plain stylesheet from a function that reads its text, which `css(file)` in `src/source.ts` reads from disk, or from `text`, and `css()` in `src/browser.ts` from `text` alone. The source claims the classes the stylesheet defines, compiled variants among them, and writes the rules that can match those found, with every rule that names no class. Read on its own, it reads the file the first time a word is asked about. The command and the plugins load it first instead, through `loadStylesheets`, which reads it and expands its `@compose` rules with the configuration's sources; the Vite plugin loads it again when it changes, with every other `css(file)` source whose `composes()` says it holds `@compose`, since its expansion may have read the one that changed, and the PostCSS plugin on every run that trims, replaces an import, or expands `@compose`, in `OnceExit` for a stylesheet that only composes, which `Once` left alone.

## `@compose`

`expandCompose` in `src/compose.ts` replaces each top-level rule whose selector is one class and whose body holds `@compose` with the rules each named class gives, `&` replaced by that selector outside strings and escapes, and the rule's other declarations after them. A class composed in the same stylesheet is expanded from its own rule, memoized, with a cycle reported at the rule that closes it; any other class is asked of the sources' `compose` in order. A stylesheet without the directive comes back as it is, byte for byte. The rules a `css(file)` source gives are rebased from its file to the stylesheet expanded, when a route knows that one's path (`rebaseComposed` in `src/core/stylesheet.ts`).

`css(file)`'s own `compose`, in `src/core/stylesheet.ts`, unescapes the name, so `w-1\/2` and `w-1/2` are one class, and calls `rulesNaming` in `src/compose.ts`, which walks the file as read, before its own expansion, and keeps each rule whose selector names the class outside `:not()`, or that an `@scope` whose root names it holds, with `&` for the class through `nestClass` and `nestScope` in `src/tree.ts`. A nested rule rides along in its parent's body, untouched, so its own `&` still means its parent. On the plugins, the scan (`#withComposed` in `src/plugins/scan.ts`) expands each project stylesheet that holds `@compose` for its mentions alone, so `dropUnreferenced` keeps what the copies read; when the whole file fails there, as for a class composed in a file it imports, which only the final expansion inlines, it expands each class alone and skips those that fail. [Composing classes](../../../../docs/specs/css-compose.md) records the design, and its section [A plain stylesheet](../../../../docs/specs/css-compose.md#a-plain-stylesheet) the `css(file)` source's part.

- The command expands only `css(file)` sources, before trimming them.
- The Vite plugin expands in a `transform` without `enforce`, so it sees each stylesheet after `vite:css` has inlined its `@import` rules, and before `vite:css-post` makes it a module.
- The PostCSS plugin expands in `OnceExit`, after every plugin's `Once`, so the files `postcss-import` inlines are expanded whichever plugin runs first.

## The command

`frisket build -c <glob> -o <file>`, in `src/command.ts`, run from `src/cli.ts`, reads its sources from the first of `frisket.config.js`, `.mjs`, `.ts`, and `.mts` in the working directory, or the file `--config` names, reads the configuration's `content` and each `-c` entry, hands each source the words it claims, and writes one stylesheet: the head comment `/*! frisket */`, then each source's CSS in the configuration's order.

- It skips a file that starts with that head or that a source's `isCopy` claims, and never reads its output.
- It rewrites a plain stylesheet's relative `@import` and `url()` paths to reach the same files from the output (`src/rebase.ts`).
- It replaces an output only when it starts with the head this command or `chs build` wrote, or holds only whitespace, and refuses a folder, pipe, socket, or device. The output is written to a temporary file beside it and renamed over it (`src/output.ts`), keeping the old file's permission bits outside Windows.
- `frisket why <query>` (`src/why.ts`) runs the same scan and trimming and writes nothing. `findUsed` takes an optional `onFile` hook, which only `why` passes, to keep what each file showed; the readers record no positions, so `why` finds the line it prints by reading the file again cut at line ends, a binary search over lines, for at most three files per name. It collects kept selectors from each source's trimmed CSS (`eachSelector`) and dropped ones through the report's `onDrop` hook.
- `frisket check --pages <glob>` runs the same scan and trimming in memory and asks, of each selector the report lists, whether an element of a built page matches it. `forMatching` in `src/check.ts` reads the selector as [CSS build → Checking the built pages](../../../../docs/specs/css-build.md#checking-the-built-pages) settles, and `matchPages` parses each page with `htmlparser2` and matches it with `css-select`, optional peers that `loadPeers` imports for `check` alone.
- After a build, it prints for each `css(file)` stylesheet how many of its bytes the trim kept (`keptLine` in `src/savings.ts`), both sizes taken before any minifier; the Vite plugin logs the same line after a production build.
- `--watch` (`src/watch.ts`) watches, recursively, the folder each `content` entry starts from and each `css(file)` stylesheet's folder, and the config's folder alone, so a config at the project root does not watch all of it. An extglob segment, as `@(pages|views)`, ends the folder like any glob, and a folder that does not exist yet is watched from the nearest one that does. It ignores the output, the report, and their temporary files, comparing folders as the system resolves them, so a write starts no build even when a link leads to the output's folder, and runs `buildFile` again after changes settle, once more when a change lands during a build. The config is the module Node.js loaded for the first build: `loadConfig` imports the same URL each time and gets it back, so a change to the file only prints a restart line. `cli.ts` ends it on `SIGINT` or `SIGTERM` only with `--watch`, so a signal ends any other build as it would any process.
- The command minifies the joined stylesheet with the project's `lightningcss`, an optional peer imported on each build (`src/minify.ts`); only a missing `lightningcss` itself gives the notice, so a broken native binary fails rather than passing for an absent package. `--no-minify` formats what the sources return and never loads it. The command's tests mock `minify` to pass the CSS through, so they read what was trimmed rather than what Lightning CSS merged.
- `build()`, exported from the root, is the same build without the command line or the write: it returns the stylesheet, the report, whether or not the configuration names one, and the notices the command prints on stderr, and `buildFile` behind the command checks the output, builds, and writes. A TypeScript config loads through Node.js's type stripping, so the command compiles nothing itself.

## The core and the browser

`buildCss` in `src/core/build.ts` is the build both `build()` functions run: it loads the stylesheets, reads the files it is handed for classes, trims each source, and writes the stylesheet, the report, and the notices. `src/core/` imports nothing from Node.js, and a test in `src/browser.test.ts` bundles `src/browser.ts` and fails on any `node:` import. What depends on where the build runs comes in a `Host`: its `Paths`, `realPath`, and `fileOf`, for the file a replaced import names. `NODE_HOST` in `src/host.ts` gives them from `node:path` and `node:fs`; `src/browser.ts` gives `posix` from `src/core/paths.ts`, which resolves a relative path to itself, and reads an import as a file only when it is a path or ends in `.css`. `src/rebase.ts`, `src/report.ts`, and `src/built.ts` wrap `src/core/rebase.ts`, `report.ts`, and `built.ts` with `node:path` and, for the report, its write. `build()` in `src/browser.ts` takes files as text and never minifies.

## The Vite plugin

`frisket(config, { guard })` from `frisket/vite`, in `src/vite/`, takes what a configuration file exports, reads every file under the Vite root and the files `content` names (`src/plugins/scan.ts`), and delivers each source's CSS as [CSS build → Delivery](../../../../docs/specs/css-build.md#delivery) settles. It returns two plugins, the trim and the guard. `src/plugins/` holds what it shares with the PostCSS plugin: the scan, `readOptions` and `assertNodeVersion` in `options.ts`, and the errors that name the entry point in `errors.ts`.

- Each import a `{ replaces }` source names resolves, through `resolve.alias`, to a file under `<cacheDir>/frisket/<key>/` holding the CSS the source writes for that import. The key hashes the root, `content`, and each source's name and delivery, so two configurations never share a file.
- An import of the file a plain stylesheet's source reads is matched by its name and resolved from the importer, so `./vendor/widgets.css` reaches it from any folder, and each relative path its `@import` rules and `url()` values name is rewritten to reach the same file from the cache.
- With CSS source maps enabled in dev, `src/vite/map.ts` writes a Source Map v3 entry at each rule and declaration start. The cache file carries the inline map because Vite reads CSS imports directly, bypassing the imported file's plugin hooks. Vite combines it with its own edits. The plugin blanks any input annotation left by inlining before Vite adds the combined one. Mapped files have a separate cache key so their original text stays out of ordinary builds.
- A `{ module }` source's CSS is served as that virtual module, linked from every page: as the module in dev, and as an emitted asset in a build with pages. A module name without `.css`, such as `virtual:marks`, is served as `virtual:marks.css`, since Vite reads a module as CSS by its extension.
- Which files are read, live update, `vite build --watch`, the cache folder, a project's own alias, and `vite preview` follow [the `@codenhub/styles` Vite plugin](../../../styles/docs/internal/vite.md), whose code it generalizes, with a source whose classes did not change left unasked (`src/vite/builder.ts`).
- In `vite dev`, the guard reports an element that matches a selector the trim removed, as [CSS build → Catching what a script adds](../../../../docs/specs/css-build.md#catching-what-a-script-adds) designs, unless `guard` is `false`. `guardEntriesOf` in `src/vite/guard.ts` turns the report's selectors into entries the page can test, through `check`'s `forMatching`, and `guardModuleOf` serves them, with `runGuard`, as `virtual:frisket-guard`. `runGuard`, in `src/vite/guard-client.ts`, is sent to the page as its own text, so it refers to nothing outside its body. The `frisket:guard` plugin, `enforce: "post"`, adds an import of that module to each CSS module Vite serves, and `transformIndexHtml` adds it as a module script for a stylesheet only a `<link>` loads. `GuardLog` prints each match a page sends once per server.

`vite` is an optional peer, `>=5.0.0`, and `.github/workflows/vite.yml` runs the suite against that range.

## The PostCSS plugin

`frisket(config)` from `frisket/postcss`, in `src/postcss/plugin.ts`, takes the same configuration, or none, or an empty object, and then loads the config file through `loadConfig` in `src/config.ts`, which the command uses too, on its first run. It goes before `postcss-import`, and reads every file under the working directory, by the Vite plugin's rules with no output or cache folder to leave out, and the files `content` names.

- When `root.source.input.file` resolves to the real path of a `css(file)` source, the plugin trims that file in place. It takes `root.toString()` at the start of its `Once` hook. Reading the file from disk would undo earlier plugins' edits and could restore an import they removed. Running before `postcss-import` leaves each import visible, so the plugin can trim the file's own rules before putting another source's rules in it. The file's own relative paths need no rewriting. Each trimmed node takes the PostCSS source of the node it came from in that text, so a source map points at the file's original lines.
- Each `@import` a `{ replaces }` source names, a package's by its exact name and a file's by the path it reaches from the importing stylesheet, becomes the CSS the source writes for it, a plain stylesheet's relative paths rewritten to reach the same files from the importer. The file and its imports share the scan, the report and the check for unreferenced names.
- In `OnceExit`, after other plugins have resolved the rebased paths from the importer, the plugin restores each inserted node's original PostCSS input and positions. If the importer also uses `@compose`, it carries those sources through the final reparse. PostCSS writes the map when the project asks for one.
- It fails naming an `@import` that follows a replaced one, which would be ignored after its rules, and one with conditions, as [CSS build → PostCSS](../../../../docs/specs/css-build.md#postcss) records.
- A `{ module, after }` source's CSS is appended to each stylesheet that imports `after`. An unlisted stylesheet that imports neither needs no scan.
- It keeps one `ProjectScan` per plugin instance and working directory across runs and stylesheets. Each scan walks the project again, so a `.gitignore` edit and a created or deleted file show, but reads again only a file whose size, modification and change times, or inode differ from when it was read, or whose last change came less than two seconds before the scan that read it, since a write in the same clock tick to the same size leaves its stamp alone. When any `css(file)` stylesheet's text differs from the run before, every file is read again, since that text decides which words are classes. It reports each `content` folder, and each top-level folder of the working directory that holds a file it read, to the bundler as `dir-dependency` messages, and each other file it read, such as the root's `.gitignore` or one above it, as a `dependency`. It never reports the working directory itself, which holds the build output and `node_modules` ([#950](https://github.com/codenhub/codenhub/issues/950)).
- It trims one stylesheet at a time per plugin instance, and expands one `@compose` at a time. A run loads the `css(file)` stylesheets, the one it processes with the text PostCSS hands over, and clears the cached claims, then awaits the scan; a bundler that runs two stylesheets through one instance at once, as webpack can, would otherwise trim one with the other's text. A stylesheet that imports nothing the plugin replaces never waits.

With both plugins installed, Vite resolves a JavaScript import of a listed stylesheet to its trimmed copy in the cache. PostCSS sees the copy's path, so it does not trim the file a second time.

`src/postcss.ts` also exports the plugin as `"module.exports"`, which Node.js returns for `require()` of the ES module, as `postcss-load-config` and Next.js's webpack build call it.

`postcss` is an optional peer, `>=8.1.0`: PostCSS 8.0 never runs the `Once` and `OnceExit` hooks the plugin works in ([#972](https://github.com/codenhub/codenhub/issues/972)).

## Node.js

The command and both plugins need Node.js 24 or newer, `MIN_NODE_MAJOR` in `src/claims.ts`, as `engines.node` states: the scan uses `fs.globSync`, and Vite 5 runs on Node.js 18. It stays on the `.node-floor` line while `@codenhub/styles` and `@codenhub/icons` do, since their `/frisket` routes run inside the command and the plugins (`docs/specs/packages-lifecycle.md`, "Node.js support"). Each checks the version first and fails naming both versions.

## Build and development

`pnpm build frisket` bundles `src/index.ts`, `src/source/index.ts`, `src/postcss.ts`, `src/vite.ts`, `src/browser.ts`, and `src/cli.ts`, the file `bin` names, into `dist/` with their declarations and `@codenhub/file-scanner` inlined, in one run. `exports` and `bin` name those built files. One run makes the six share their chunks, so a `css()` source a config makes through `import "frisket"` is the one the command knows: built apart, `dist/cli.js` held its own copy of `src/source.ts` and treated such a source as a package's ([#937](https://github.com/codenhub/codenhub/issues/937)), which the test that runs `dist/cli.js` in `src/command.test.ts` holds.

The syntax stays erasable TypeScript only, because build scripts in the workspace import the source as it is, such as `scripts/build-classes.mjs` in `@codenhub/styles`.

```sh
pnpm test frisket
pnpm typecheck frisket
pnpm build frisket
```

`@codenhub/styles` and `@codenhub/icons` each export a source from `/frisket` and declare `frisket` as an optional peer, so a change to the source interface or the helpers can break them. Run their gate too, `pnpm verify frisket styles icons`, for such a change.

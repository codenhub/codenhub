---
status: IMPLEMENTED
last_updated: 2026-12-06
scope: Design decisions, limits, and failure modes of the package's `frisket` source, `styles()` from `@codenhub/styles/frisket`.
---

# The frisket source

## Purpose

`styles()` lets a project that does not run Tailwind get a stylesheet trimmed to the classes its files use, through `frisket build`, `frisket/vite`, or `frisket/postcss`, as [CSS build → A source](../../../../docs/specs/css-build.md#a-source) defines a source. It is the package's only route to a trimmed stylesheet outside Tailwind: the package publishes no compiled file per component family. Every such file would carry the theme, the reset, and the shared base, which the source writes for any content: 21,329 bytes minified of the 32,485 written for a page with one `.btn.primary`, measured on 0.11.0 before its release. A page that uses two families would load that floor twice from two files, where the source writes it once. A buttons file would also have to ship every intent, fill, edge, and modifier a button takes, 36,244 bytes trimmed, or 94,252 with their ten variants, where a page pays only for the ones it names.

Until 0.13.0 the package also shipped its own routes, the `chs build` command and the `viteStyles` Vite plugin, on the same trimming. frisket generalized both to any package's source, and 0.13.0 removed them, as [A build the package owns](./model-composition.md#a-build-the-package-owns-with-tailwind-as-an-adapter) records; the plugin's decisions, which `frisket/vite` follows, are in [Vite plugin](./vite.md) until frisket's docs record them. The command line, globs, output file, and which files a route reads are frisket's.

The source is `src/frisket.ts` and what it reads and trims, `src/trim/`, bundled to `dist/frisket.js` with its declarations by `pnpm build:frisket`. The tests are `tests/integration/frisket.test.ts`, `tests/integration/purge.test.ts`, and `tests/integration/own.test.ts`. Public usage is in [Vite](../integrating/vite.md) and [Without a bundler](../integrating/without-a-bundler.md#build-only-the-classes-you-use).

## The source compiles nothing

The source compiles nothing. `scripts/build-classes.mjs` runs Tailwind at this package's build and writes `dist/classes.json`:

- `classes`: the class names the source may drop, each intent, presentation, and modifier class under each of fourteen variants, such as `md:lg` and `hover:primary`, among them.
- `families`, `rules`, and `at`: the rules of those variants, as Tailwind compiles them from `/tw`, and where each complete stylesheet's utilities layer takes them.

`src/trim/own.ts` puts the variants into the compiled stylesheet asked for, and frisket's `purge` parses the result and drops each rule whose selectors cannot match the classes found. Any other class in the stylesheet is one Tailwind always emits, so the source keeps it: `.dark`, `.theme-dark`, and `.theme-light`, which switch the theme, and `.disabled`. Any other class a script adds at run time, such as `.active` or `.indeterminate` on a progress bar, is a candidate like the rest, kept only when a file the route reads names it, which is why the guide's examples read the project's scripts too. Before 0.11.0 the guide said the output kept "the classes a page gets at run time", which a reader took to cover those two, and the bar lost its state. Rejected: keeping every class the documentation tells a script to add, which would be a second list of classes to keep in step with the documentation, and would ship the rules of every one of them to a page that uses none. Purged to every class, the output is `dist/index.css` byte for byte, which `tests/integration/frisket.test.ts` holds. The stylesheet `src/trim/own.ts` puts together is the same bytes as Tailwind's compile of `/tw` with the variants, which `tests/integration/own.test.ts` holds.

Rejected: running Tailwind in the consumer's project, compiling `/tw` against their templates, and writing what Tailwind writes. It makes the consumer install Tailwind for a project that otherwise has no CSS build, its output varies with the consumer's 4.x patch, which this package can neither test nor pin, and turning off the polyfills Tailwind's CLI always writes means calling `compile`, `Scanner`, and `optimize` from `@tailwindcss/node` and `@tailwindcss/oxide`, which Tailwind's documentation does not promise. Rejected too: a fork of Tailwind's compiler or scanner inside the package. Since 0.10.0, [a build of this package's own](./model-composition.md#a-build-the-package-owns-with-tailwind-as-an-adapter) compiles its source, and Tailwind is the `/tw` integration, the compiler of the variants in `dist/classes.json`, and the source of the generator's table, and nothing else.

The source imports nothing beyond Node.js built-ins and the project's `frisket/source`, with the variants and the layer statement it reads from the private `@codenhub/style-system` copied into the bundle, which `tests/integration/frisket.test.ts` checks of the bundle, and its output depends only on the package version, its options, and the classes found.

Cost accepted: every consumer installs `dist/classes.json`, 97,046 bytes (7,120 gzipped), measured on 0.12.0 before its release, and `dist/utilities.json`, whether or not they trim.

## Tailwind utilities and fourteen variants

Until 0.12.0 the trimmed output held StyleKit classes only. The [generator](./generator.md), which writes a closed set of Tailwind utilities for the classes found, added them in 0.12.0, into the complete stylesheet, `/components`, and `/native`, never into an aesthetic.

The variants are a fixed list, `VARIANTS`, in `frisket` from 2026-12-01 and in the private `@codenhub/style-system` since 2026-12-10: `group-hover`, `focus-within`, `hover`, `focus`, `focus-visible`, `active`, `disabled`, `motion-reduce`, `sm`, `md`, `lg`, `xl`, `2xl`, and `dark`, `group-hover`, `focus-within`, `disabled`, and `motion-reduce` since 0.14.0, on the intent, presentation (fill and edge), and modifier classes from `registry.json`, except `disabled`, which the documentation tells consumers to write as the attribute or the class. `group-hover:` reads the `group` class, a marker Tailwind writes no CSS for, so the trim treats `group` as defined and keeps the rules that name it. Each variant costs its copy of every class it applies to, about 3 KB minified for the axis classes alone, and a page pays only for the ones it uses, but every install carries them all.

Rejected: all of Tailwind's variants. 52 of them measured 197 KB in the source, and stacking the breakpoints on the states another 845 KB, for combinations few pages use. Rejected too: component classes, such as `btn` or `card`, under a variant; a component switched on at a breakpoint is better written as two elements or a layout helper, and doubling the components would double the source.

## Which classes the source may drop

A class may be dropped when it is a Tailwind candidate: naming it adds CSS to the build. `scripts/build-classes.mjs` finds them by adding each class of `dist/index.css` to a compiler one at a time and comparing the output's length, since the compiler keeps every candidate it was given. Reading them from the selectors of an empty build was rejected: those name component classes inside rules Tailwind always emits. `isClass` claims a word when it is one of these classes or a utility of the generator's table, so frisket hands the source only those words.

## Which imports it replaces

The source's `delivery.replaces` lists `@codenhub/styles`, `/components`, `/native`, `/aesthetics`, and each `/aesthetics/<name>`. Each is trimmed from its own compiled file, with the variants of the classes it defines put in from `dist/classes.json`, so a trimmed `/components` has no reset and a trimmed `/native` keeps its classless mappings; the generator writes utilities into the first three. `/theme` and `/palette` are not replaced: they hold tokens and axis classes every component reads. An entry the source does not list fails, which `tests/integration/frisket.test.ts` holds.

The source's `compose` answers `frisket`'s `@compose` from `dist/compose.json`, the rules `@apply` writes for each `@utility` of `tw/` outside the aesthetics, with `&` for the class that composes it, read the first time a class is composed. Any other name gives `undefined`, an inherited property such as `constructor` among them. [Composing the package's classes](./compose.md) has the design and its cost.

Without an entry, as `frisket build` asks, the source writes the complete stylesheet, then each aesthetic its `aesthetics` option names. An aesthetic is added only when asked for, since no template names which one a project wants, and is purged against the same classes: its solo class is not in `classes.json`, so it is kept, and its rules for unused components are dropped. Through a plugin the project's imports already say which aesthetics it wants, so the option is the command's.

## Finding the package root

The source resolves everything from this package's own files, never through its package name: a package resolving itself by name depends on self-reference and on how it was installed. The running file is `src/trim/package.ts` in the tests and `dist/frisket.js` once built, two different depths below the package root, so `findPackageRoot` walks up from it to the nearest folder holding a `package.json`. No folder between either file and the root holds one. `tests/integration/frisket.test.ts` covers the walk.

The aesthetic names are read from the keys of the same manifest's `exports` (`./aesthetics/<name>`, less `./aesthetics/tw`, which is the Tailwind source of all of them), and each reads the file that subpath names under the `import` condition, so a new aesthetic needs no change to the source.

## Copies of the package's files

frisket reads a file as words and asks each source whether a word is its class, as [CSS build](../../../../docs/specs/css-build.md) defines; a file a source's `isCopy` claims is not read. A copy of the package's own files names every class and would keep the whole stylesheet: Django's `collectstatic` copies `dist/` into `STATIC_ROOT`, and with `-c "**/*"` from the project root a page with one button got 323,521 bytes instead of 32,485, and two builds over one folder read each other's output. `isCopy` claims a file when it starts with the package's `/*! @codenhub/styles` head comment, `WRITTEN_HEAD`, optionally after Tailwind's banner, which each complete compiled stylesheet and every stylesheet `chs build` wrote carry; when it is a JSON list of strings holding at least half of this version's droppable classes, as a copy of `purge/classes.json`, which 0.9.0 to 0.11.0 shipped, is and a safelist written as JSON is not; when it is either of the generator's tables, `utilities.json` or `classes.json`, by its keys; and when it is, byte for byte, a file this version ships under `dist/`, compared only with the files of its size, which catches the aesthetics, `theme.css`, `palette.css`, and `frisket.js`, none of which carries the head. A file `frisket build` wrote starts with frisket's own head, and frisket skips it itself. `tests/integration/frisket.test.ts` holds each case. Rejected: skipping by name, which misses a copy `ManifestStaticFilesStorage` renamed with a hash and skips a template that happens to be named `index.css`. The gap is a copy from another version of a file without the head, such as an earlier deploy's aesthetic left in `STATIC_ROOT`; the guide tells readers to keep their globs to templates and scripts. Closing it means stamping the head on every file `dist/` ships, which changes their bytes, so it is left open.

## Node.js version

The package declares `engines.node` as `>=24`, the line `.node-floor` names, and the source runs in frisket's process, which needs Node.js 24 itself. The floor matters most to consumers who never trim: a consumer below it is warned on install by npm, stopped by Yarn 1 and by npm or pnpm with `engine-strict`, and told nothing by plain pnpm 11, even when they only link the CSS. Until 0.11.0 it was `>=26`, the pinned major, and the audit of 0.11.0 found what that cost: on Node.js 24.11.0, pnpm with `engine-strict` refused the install, and on Node.js 22, `yarn add` failed, for a package whose stylesheets need no Node.js at all. So the floor is the lowest line CI tests, as `docs/specs/packages-lifecycle.md` records for a package whose main deliverable runs without Node.js, and the package's unit and integration suites run in the `floor` job of `docs/ci.md`.

## Limits

- **Classes are found as words.** A class assembled at render time, such as `class="btn <%= kind %>"`, is never found. The public page documents the two workarounds: write class names whole in a file the route reads, or list them in a safelist file.
- **Only the generator's Tailwind utilities, under fourteen variants, none stacked.** Another utility, an arbitrary value such as `mt-[3px]`, another variant, or two stacked, as `md:hover:flex`, is not written. A consumer who needs them imports `@codenhub/styles/tw` from their own Tailwind input.
- **`/theme` and `/palette` are not trimmed**, as [Which imports it replaces](#which-imports-it-replaces) records.
- **One option, `aesthetics`.** A project changes the look with tokens and container classes, and its own stylesheet goes through frisket as a `css(file)` source; [Roadmap → Not Planned](./roadmap.md#not-planned) records why a configuration of the package's own was dropped.

## Failure modes

`styles()` throws `unknown aesthetic "<name>"; choose from <names>.` for an aesthetic the package does not ship, listing the valid ones, when the configuration calls it, so frisket's command reports it after `cannot load frisket.config.mjs:` and a plugin stops Vite or PostCSS before reading a file. `css` rejects `@codenhub/styles does not replace <entry>.` for an entry outside `delivery.replaces`, which frisket never asks for. A table or stylesheet the source cannot read fails with Node.js's own message. `tests/integration/frisket.test.ts` runs each one but the last.

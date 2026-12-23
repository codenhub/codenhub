---
title: Upgrading from 0.7
description: Each change in frisket 0.8 that can break a 0.7 project, with the config before and after, and the message a 0.7 config now gets.
order: 12
---

# Upgrading from 0.7

`frisket` 0.8 changes a few things a 0.7 project relies on. Some of them stop the build with a message, which is the easy kind: the message says what to change. Others build without a word and keep or drop a little more than before, which is the kind to read about first. This page goes through each change, with the config before and after. The [0.8.0 changelog](changelog/0.8.0.md) lists everything else.

## `sources` is two keys now

0.7 listed every stylesheet and package in one `sources` list. 0.8 splits it: `stylesheets` lists the stylesheets to trim, and `presets` lists what the packages give, such as `styles()`. Before:

```js
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles(), "./src/app.css"],
  output: "static/app.css",
};
```

That config now stops every route with:

```text
frisket.config.mjs: sources was split in 0.8: list stylesheets in "stylesheets" and package presets such as styles() in "presets".
```

After:

```js
import styles from "@codenhub/styles/frisket";

export default {
  presets: [styles()],
  stylesheets: ["./src/app.css"],
  output: "static/app.css",
};
```

A path or `css(file)` in `presets` fails, naming `stylesheets`, and a package's preset in `stylesheets` fails, naming `presets`. The CSS is written presets first, then the stylesheets, whichever key comes first in the config. [`stylesheets` and `presets`](configuration.md#stylesheets-and-presets) has the rest.

A package that exports a 0.7 source, an object with `isClass` and `css`, still works in `presets` until 1.0. `@codenhub/styles` 0.17.0 and `@codenhub/icons` 0.9.0 export 0.8 presets and need `frisket` 0.8: their peer range is `^0.8.0`, so upgrade them with `frisket`, as npm refuses an older release of either beside 0.8 with `ERESOLVE`.

## The project is read on every route

In 0.7, `content` named the only files the command and `build()` read. In 0.8 it adds to the project's files, as it always did for the plugins: the command reads the whole folder it runs in, less what `.gitignore` names, `node_modules`, stylesheets, and binaries. Nothing fails. A class that only a script or a component outside `templates` names now keeps its rule, so the output can grow. Before:

```sh
frisket build bootstrap.css --content "templates/**/*.html" -o static/app.css
```

To read only the files you name, as 0.7 did, add `--no-scan`:

```sh
frisket build bootstrap.css --no-scan --content "templates/**/*.html" -o static/app.css
```

Or set `scan: false` in the config. With it, `content` must name a file, and `build()` takes its `files` in its place. [`scan`](configuration.md#scan) describes it. A project with no `content` at all builds now, where 0.7 failed with `missing --content`.

## Paths start at the config file's folder

In 0.7, a relative path in the config was read from the folder the command ran in. In 0.8, every relative path in a config file starts at the file's folder: each entry of `stylesheets`, `content`, and `pages`, `output`, `report`, and each `css(file)` path. A config at the project root, run from the root, as most are, reads the same files as before. One in a subfolder, or run from another folder, does not. With `web/frisket.config.mjs` holding `stylesheets: ["./web/src/app.css"]`, run from the root as `frisket build --config web/frisket.config.mjs`, 0.8 looks for `web/web/src/app.css` and stops with `cannot read …`. Write each path from the config file's folder:

```js
// web/frisket.config.mjs
export default {
  stylesheets: ["./src/app.css"],
  output: "dist/app.css",
};
```

What you type on the command line, such as `--content` or `-o`, still starts where you run it. On Vite, `frisket()` with no argument finds its config file in the Vite root, not the working directory, and a configuration passed to a plugin reads its paths from the Vite root, or for PostCSS the working directory. [Relative paths](configuration.md#relative-paths) has every route.

## `-c` is refused

0.7 took `-c` for `--content`. Other tools read `-c` as the config file, so 0.8 refuses it on every command:

```text
frisket: -c is not an option, since other tools read it as the config file; write --content <glob> for the files to read for classes, or --config <file> for the config file.
```

Write `--content` in its place, in every script and CI step.

## `build()` with `files` reads only those

In 0.7, `build(config, { files })` read the project under `cwd` beside the files given. In 0.8 it reads `files` and `content` alone, so a tool that holds its pages in memory gets only their classes. To read the project too, set `scan: true` in the configuration:

```js
await build({ ...config, scan: true }, { files });
```

## An error exits with `2`

A usage, config, or file error from `frisket build`, `why`, or `check` exits with `2`, where 0.7 exited with `1`. `frisket check` still exits with `1` when a removed selector matches an element on a page. A script that tested for `1` to catch a failed build tests for a code that is not `0`, or for `2`. [Exit codes](command.md#exit-codes) lists them.

## A project that renders components keeps more

A component's markup is out of sight: `<Link href="/">` renders an `<a>` from code in `node_modules`, which `frisket` never reads, so 0.7 could drop `a { … }` from your stylesheet in a Next.js or Vue project. In 0.8, when a component file renders a tag that starts with a capital letter, your own stylesheets keep their element and attribute rules, such as `a { … }` and `[data-theme="dark"] .card`, while a file uses the classes they name. Nothing fails, but the output can grow. A package's stylesheet, such as Bootstrap's, is still trimmed by what your files show, and when it loses a rule a component may need, the build names the `keep` entries that bring it back:

```text
frisket: node_modules/kit/kit.css lost 2 rules that need elements or attributes no file shows, as img, a[aria-current=page], though the project renders markup frisket does not read, as <ChevronDown>, <Link>. If they render any of them, add those to keep, as "img", "a", "[aria-current]".
```

From 0.8.1, the same holds for a lowercase component, such as `<router-link>`, for template code that prints, such as Django's `{{ form }}`, and for HTML set from a string, such as `v-html`. A project with none of these, such as one of plain HTML, trims as before. [Components and template output](finding-classes.md#components-and-template-output) describes it.

## Unused custom properties, keyframes, and fonts go

`dropUnreferenced` is on by default. A custom property, `@property`, `@keyframes`, or `@font-face` rule that no CSS that stays reads, and no project file mentions, is dropped. On the shop from [Getting started](getting-started.md), that is 143 custom properties and 5 keyframes, and 5,343 bytes of its output. Nothing fails, so check a theme token a script sets by a name it builds, such as `` `--tone-${tone}` ``. Keep those by name:

```js
export default {
  stylesheets: ["./src/app.css"],
  keep: [/^--tone-/],
};
```

Or keep everything, as 0.7 did:

```js
export default {
  stylesheets: ["./src/app.css"],
  dropUnreferenced: false,
};
```

[What nothing reads](finding-classes.md#what-nothing-reads-dropunreferenced) explains what counts as reading one.

## An unknown key fails

0.7 ignored a key it did not know, so `keeps: [".show"]` kept nothing without a word. 0.8 stops every route, naming the key and the one you likely meant:

```text
frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

Rename or remove the key. `guard` belongs to the Vite plugin, and its message says so: pass it as `frisket(config, { guard: false })`. An option `build()` or `css()` does not take fails the same way, such as `build(): unknown option "minfy"; did you mean "minify"?`.

## `@compose` writes what markup gets

A composed class now gets the same rules an element with that class gets in your markup. No config changes, but the output can:

- **The stylesheet's own rules come too.** With Bootstrap listed, `.btn { border-radius: 0; }` beside `.btn-save { @compose btn; }` gave `.btn-save` Bootstrap's rounded `.btn` alone, while every `class="btn"` button was square. It is square now.
- **Classes from one stylesheet compose together.** With Bulma listed, `.btn-save { @compose button is-primary; }` now gets the rules of `.button.is-primary`, as markup with both classes would, and no longer gets those of `.button:not(.is-primary)`, which styled the save button as one that is not primary.
- **A composed class brings all its rules.** `.btn-save { @compose btn-primary; }` now gets `.btn-primary:hover` and the rules inside `@media` too, where 0.7 brought only the rule that holds `@compose`.

An override written beside `@compose` to make up for 0.7's output can go. To keep a preset's rules alone, rename the stylesheet's rule, or write the composed class by hand. [Composing classes](composing.md) describes each.

## The command refuses two outputs it wrote over

- **An output that ends in a slash.** `frisket build src/app.css -o dist/` wrote a file named `dist`. It now stops with `frisket: --output dist/ is a folder, not a file; name a stylesheet to write.` Name the file, such as `-o dist/app.css`.
- **The old output of `chs build`.** `frisket build -o static/app.css` over the stylesheet `chs build` of `@codenhub/styles` wrote now stops with `frisket: --output static/app.css holds something this command did not write; move it or name another file.` Delete or move it once.

## The PostCSS plugin checks the files `stylesheets` lists

0.7's PostCSS plugin read a listed file only when the stylesheet it processed reached it, so a typo, such as `./app/global.css` for `./app/globals.css`, shipped the stylesheet whole. 0.8 checks each listed file on its first run, and stops with `frisket/postcss: cannot read ./app/global.css: ENOENT: …`. Fix the path or remove the entry.

## For preset and source authors

- **`frisket/source` is `frisket/preset`.** An import from `frisket/source`, such as of `parse`, fails to resolve; import the same helpers from `frisket/preset`. There is no alias for the old path.
- **`frisket/preset` leaves out `Source`, `Delivery`, `writeRule`, `insertByKey`, and `KeyedRule`, which `frisket/source` exported, and `frisket` no longer exports `Source`.** A package writes a preset, typed with `Preset` from `frisket`, and `frisket` orders, merges, and writes its rules. `Delivery` is exported from `frisket`. A 0.7 source imports `Source` only as a type, so only its types break. [Writing a preset](writing-a-preset.md) describes the move.
- **`css(file)` returns a `Stylesheet`**, which shows only its `name`. A script that called `css(file).isClass(…)` or `.css(…)` calls [`build()`](api.md#build) instead.
- **`parse` from `frisket/preset` reads a nested rule into child nodes.** A rule's or at-rule's declarations and nested rules are its `children`, in place of `body`, and `serialize(node.children)` gives the text `body` held. Nodes are named `comment`, `statement`, `declaration`, `rule`, `group`, or `at-rule`. `parse` no longer takes `start` and `end`; parse the slice instead. [`Node`](reference/preset.md#node) lists the kinds.
- **`frisket/browser`'s `Config` type leaves out what it refuses**: `content`, `scan`, and `bundle: true`. A `bundle` typed `boolean` no longer compiles there; pass `false` or leave it out.

## Next

[How frisket decides](finding-classes.md) explains what the new defaults read, and [Why and check](why-and-check.md) tests a project after the upgrade: run `frisket check` against the built pages before and after, and any rule the upgrade cost shows up there.

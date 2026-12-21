---
title: Configuration
description: The config file, the sources, content, keep, languages, and output it lists, and css(file) for a stylesheet of your own.
order: 1
---

# Configuration

Every route reads the same configuration: which sources take part, and, optionally, which extra files to read for classes. This page covers where it lives, what it holds, and how a stylesheet of your own becomes a source. Nothing takes part because it is installed; a build writes only for the sources you list. `frisket` does not go looking for work.

## The config file

The command reads the first of `frisket.config.js`, `frisket.config.mjs`, `frisket.config.ts`, and `frisket.config.mts` it finds in the folder you run it in, or the file `--config` names. The file is an ES module whose default export is the configuration:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/widgets.css"],
  content: ["../shared/templates/**/*.html"],
};
```

Name it `.mjs` unless your `package.json` sets `"type": "module"`, in which case `.js` works too. Node.js loads it, so it may import anything your project can: a package's source, a family of icons, a helper of your own. A file that fails to load stops the build with `cannot load frisket.config.mjs:` and Node.js's own reason.

A TypeScript config, `frisket.config.ts` or `.mts`, loads the same way: Node.js removes its types and runs the rest, as it does for any `.ts` file from Node.js 23.6 on. Node.js only removes types, so the file may not use what TypeScript compiles to code, such as an `enum` or a `namespace`. Wrap the configuration in `defineConfig` to have your editor check it and complete its keys, in a `.ts` or a `.mjs` file alike:

```ts
// frisket.config.ts
import { defineConfig } from "frisket";

export default defineConfig({
  stylesheets: ["./src/widgets.css"],
  content: ["templates/**/*.html"],
});
```

`defineConfig` returns the configuration as given; it changes nothing at run time. Vite exports a `defineConfig` of its own, so import one under another name, as `import { defineConfig as frisketConfig } from "frisket"`, in a file that needs both.

Without an editor watching, the build checks the keys itself. A key `frisket` does not know stops every route, rather than being ignored: `keeps: [".show"]` would otherwise keep nothing, and the first sign would be a dropdown that never opens. The message names the key and, when one is close, the key you likely meant:

```text
frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

The plugins take the same object as their argument. Keep it in the config file and import it, so the command and the plugin can never disagree:

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

Or write it inline, as `frisket({ stylesheets: ["./src/widgets.css"] })`. A project that uses only a plugin needs no config file at all.

For the command, the file can also export a list of configurations, one for each stylesheet to write, as [Several stylesheets](#several-stylesheets) shows.

## `stylesheets` and `presets`

`stylesheets` lists the stylesheets to trim, each by its path or as [`css(file)`](#a-stylesheet-of-your-own-cssfile). `presets` lists the packages' [presets](writing-a-preset.md), which write CSS for the classes your files use, as `styles()` does. A preset names its classes by rules, as `mt-*` for `mt-4` and `-mt-4`, and `frisket` writes only the ones your files name. The command and the plugins can do without either, as [With no stylesheets or presets](#with-no-stylesheets-or-presets) explains; `build()`, `frisket/browser`, and each config of a [list](#several-stylesheets) need at least one entry in one of them.

```js
import icons from "@codenhub/icons/frisket";
import lucide from "@codenhub/icons/data/lucide";
import styles from "@codenhub/styles/frisket";

export default {
  presets: [styles(), icons({ defaultPrefix: "lucide", families: [lucide] })],
  stylesheets: ["./src/app.css"],
};
```

Each package's preset takes that package's own options: `styles()` takes `aesthetics`, and `icons()` takes `families`, `defaultPrefix`, `prefix`, `strokeWidth`, `injectBase`, and `attribution`. Those packages' docs explain each one; `frisket` passes nothing to them and knows none of their names.

A path or a `css(file)` in `presets` fails, naming `stylesheets`, and a package's preset in `stylesheets` fails, naming `presets`. `sources`, the one list of 0.7, fails too, saying how it was split. A source written for `frisket` 0.7, an object with `isClass` and `css` methods, is still read in `presets` until 1.0, so a package that has not moved to a preset keeps working; [A source from frisket 0.7](writing-a-preset.md#a-source-from-frisket-07) describes it.

`presets` holds what the packages export, never a name `frisket` looks up: no preset is found from a stylesheet's `@import`, since finding one would run a package's code at build time from a CSS file.

The CSS is written presets first, each in the order `presets` lists them, then the stylesheets, in the order `stylesheets` lists them, whichever key comes first in the config. A preset that a listed stylesheet imports is written once, where that import is. The order matters only where CSS lands in one file, as in the stylesheet the command writes. The packages of this repository write into cascade layers, so their order in the file changes no rule's weight. A stylesheet of your own that uses no layers wins over layered rules whatever its place, and among unlayered rules the later one wins, as anywhere in CSS.

A word two presets both claim as a class goes to both, so each writes its rules for it.

### With no stylesheets or presets

With `stylesheets` and `presets` both missing or empty, your project's own stylesheets are trimmed, and packages' are left alone.

- **The command** trims each stylesheet named on its command line, as `frisket build src/app.css`, and keeps their imports. With [`bundle`](#bundle), it also trims each `.css` file those imports reach by a path, as `./base.css`, outside `node_modules`, right where its import was, and on every build, so `--watch` picks up a new import. A package's stylesheet, imported by its name, as `bootstrap`, is written whole, even when a workspace links it from another folder. With no stylesheet named either, it builds each stylesheet of the project your pages link, into the folder `-o` names, as [The command](command.md) shows, and fails, naming the stylesheet to give and `--bundle`, when no page links one.
- **The plugins** list each `.css` file of the project when they start, under the Vite root, or under the working directory for PostCSS, and trim each one an import reaches, or PostCSS processes, right where it was. The Vite plugin leaves the build's output and Vite's cache folder out of that list, so a stylesheet a build wrote is never listed. A Sass, Less, or Stylus stylesheet is not one of them, since only `.css` files are listed for you: it ships whole until you list it in `stylesheets`, as [A Sass, Less, or Stylus stylesheet](#a-sass-less-or-stylus-stylesheet) shows. A `.css` file nothing reaches is left alone, with no warning. A stylesheet you add while the dev server runs ships whole until you start it again. When the build trimmed none, the plugin says so in one line, as [Troubleshooting](troubleshooting.md#a-build-says-nothing-was-trimmed) shows.

A package's stylesheet is trimmed only once you list it. Its classes are often written by its own scripts inside `node_modules`, which no route reads, as a date picker's are, so trimming it unasked would break its widgets on the first build.

## `content`

`content` lists extra files to read for classes, as paths or globs. It is to `frisket` what `@source` is to Tailwind CSS: where to look for class names. It is optional, and it adds to the project's files on every route:

- **Every route reads the project's files**: the command under the folder it runs in, `build()` under its `cwd`, the Vite plugin under the Vite root, and the PostCSS plugin under the working directory. They leave out what `.gitignore` names, `node_modules`, `.git`, binaries, and what the build writes; a stylesheet is read only for the custom properties and names it mentions, for [`dropUnreferenced`](#dropunreferenced).
- **`content` adds files** the project's files leave out, such as a template folder shared by several apps in a monorepo, a component library linked from another folder, or a file `.gitignore` names. A file both name is read once.

```js
export default {
  stylesheets: [css("./src/widgets.css")],
  content: ["../shared/templates/**/*.html", "node_modules/@acme/ui/dist/**/*.js"],
};
```

An entry is a literal path first: a file whose name looks like a glob, such as a route file named `[slug].astro`, is read as that file when it exists. Otherwise it is a glob, where `*` matches within a folder and `**` across folders. A wildcard never enters `node_modules` unless the entry names that folder, as the second entry above does, since a dependency's demo pages would keep classes your pages never use.

An entry is read relative to the folder the command runs in, or, for the plugins, relative to the Vite root or the working directory. An entry that matches no file stops the build or the server's start, naming the entry, rather than ship a stylesheet without its classes. [Troubleshooting](troubleshooting.md#a-content-entry-matches-no-file) has each reason it gives and its fix.

### Leaving files out

An entry that starts with `!` leaves out every file its glob matches, on every route: the files the plugins find in the project and the files the other entries name. Stories, tests, and fixtures name classes that no page uses, and their rules ship until they are left out. A story exists to show every variant, which is exactly what a trimmer should not count:

```js
export default {
  stylesheets: ["./src/app.css"],
  content: ["!**/*.stories.*", "!**/*.{test,spec}.*", "!src/fixtures/**"],
};
```

The glob is matched against each file's path from the folder entries are read from, so `!src/fixtures/**` leaves out that folder of the project and `!**/*.stories.*` every story in it. The order of the entries does not matter, and no entry brings back a file a `!` entry leaves out. `*` and `**` do not match a name that starts with a dot, as in the other entries.

A `!` entry names no file to read: it leaves out the files it matches from the project's files too. An entry whose every file a `!` entry leaves out fails, naming it, as does a `!` entry that names a folder, since a glob names files: write `!stories/**`, not `!stories`. A `!` entry that matches no file is fine, so one config file serves projects that have no stories yet. On the command line, quote a `!` entry with single quotes, as `-c '!**/*.stories.*'`, since an interactive Bash or Zsh reads `!` inside double quotes as its history.

`content` must be an array of strings, and none may be empty; anything else fails, and a plugin's error shows the right form. A `!` with no glob after it, or a second `!`, fails too.

### `scan`

`scan: false` reads only the files `content` names, not the rest of the project, for a project whose classes all sit in a few folders of a large tree. The command's `--no-scan` does the same for every config it builds. It is `true` by default, and every route but `frisket/browser` reads it, which refuses it, since it reads only the `files` it is given.

```js
export default {
  stylesheets: ["./src/app.css"],
  content: ["templates/**/*.html"],
  scan: false,
};
```

With `scan: false`, `content` must name a file to read, not only `!` entries, and fails saying so; `build()` takes its `files` in its place.

## `keep`

`keep` names what to treat as found though no file shows it, for markup `frisket` cannot read: a component inside `node_modules`, HTML from a CMS or a database, or an attribute a script from another package sets, such as a theme switcher's `data-theme`. It is optional, and every route reads it. These are the names `frisket` takes on your word.

```js
export default {
  stylesheets: [css("./src/widgets.css")],
  keep: ["table", ".prose", "#app", "[data-theme]"],
};
```

Each entry is one name, written as a selector writes it: an element (`table`), a class (`.prose`), an id (`#app`), or an attribute (`[data-theme]`, without a value). An escape reads as in a selector, so `".md\\:flex"` keeps the class `md:flex`, and elements and attributes ignore case. An entry keeps every rule that only it was missing, so `table` keeps `table { … }`, `table td { … }` when a file shows `td`, and every other rule a missing `table` would have dropped. A class goes to the source that claims it, as a class a file names does.

For a class built at runtime, give the parts that vary in braces:

```js
export default {
  stylesheets: [css("./src/widgets.css")],
  keep: [".btn-{primary,danger}", ".col-{1..12}", ".gap-{x,y}-{0..4}"],
};
```

That gives both buttons, all twelve columns, and ten gaps, `gap-x-0` through `gap-y-4`. Each name goes to the sources just as if you had written it out, so this works for package sources too. Ranges take integers, count either way, keep leading zeros (`{03..01}`), and take a step as a third number, as `".w-{100..900..100}"` or `".w-{900..100..100}"`. A list can hold another pair of braces, as `".btn-{plain,tone-{1..3}}"`, and an empty choice, as `".btn{,-lg}"`, gives `btn` and `btn-lg`. Write `"\\{"`, `"\\}"`, and `"\\,"` for a literal brace or comma in a name. Unfinished or empty braces, a step that is zero or not a whole number, or more than 10,000 names from one entry, stop the build and name the entry.

For markup written somewhere you cannot list, as an article a CMS puts inside `<div class="prose">`, put ` *` after the name to keep everything inside it:

```js
export default {
  stylesheets: [css("./src/widgets.css")],
  keep: [".prose *"],
};
```

That keeps `.prose` and every rule in which a space or `>` follows it, whatever comes after: `.prose h2`, `.prose > ul li`, and `.prose a.footnote` all stay. A `+` or `~` after it is judged as usual, since a sibling is not inside, so `.prose + .aside` still needs a file to show `aside`. What comes before it, as `.dark` in `.dark .prose h2`, is judged as usual too. It works with an element, an id, or an attribute as well, as `"article *"`, and with braces. A package source writes only the classes it is asked about, so it is asked about `prose` alone: name the classes it writes inside in full or with braces, while the elements, ids, and attributes inside are kept for every source.

An entry may also be a regular expression, for names a script adds at runtime, such as Bootstrap's `.modal-backdrop` and `.collapsing`:

```js
export default {
  stylesheets: [css("./vendor/bootstrap.css")],
  keep: [/^modal-/, /^collaps/],
};
```

A pattern is tested against each bare name, without `.`, `#`, or `[ ]`, in every role: `/^modal-/` keeps the class `modal-open`, the id `modal-root`, and the attribute `modal-x` alike. It keeps the classes of a [`css(file)`](#a-stylesheet-of-your-own-cssfile) stylesheet. A package source claims the words it is asked about without listing what it can write, so name its classes in full or with braces. The pattern's `g` and `y` flags are ignored.

A custom property, as `"--brand"`, keeps it from [`dropUnreferenced`](#dropunreferenced), and a pattern keeps each custom property, keyframes name, and font family it matches there too. A plain word, as `"spin"`, keeps the `@keyframes` and the `@font-face` family of that name, as the word in a file does. A class, as `".spin"`, does not: the rules it keeps keep the keyframes they animate with already.

`keep` must be an array of such names and patterns. A whole selector, as `"table td"` or `".prose > *"`, or an attribute with a value, as `"[data-theme=dark]"`, fails naming the entry.

The command takes more entries with [`--keep`](command.md#options), as `frisket build --keep .show --keep ".col-{1..12}"`, and adds them to this list. A pattern can only be written here.

### Keeping a rule from its stylesheet

A rule only a script uses can be kept where it is written, beside its reason, instead of in `keep`. The next person to tidy up the stylesheet then sees why the rule stays before deleting it as unused. In a [`css(file)`](#a-stylesheet-of-your-own-cssfile) stylesheet, put `/* frisket keep */` before the rule, or `/* frisket keep start */` and `/* frisket keep end */` around several:

```css
/* frisket keep */
.tooltip.show {
  opacity: 1;
}

/* frisket keep start */
.toast.showing {
  opacity: 0.5;
}
.toast.hiding {
  opacity: 0;
}
/* frisket keep end */
```

- `/* frisket keep */` keeps the rule or at-rule after it whole, with every selector in its list and every rule nested in it, so it keeps a whole `@media` block too. Only whitespace and other comments may stand between the comment and the rule.
- `/* frisket keep start */` and `/* frisket keep end */` keep every rule and at-rule between them, at the level where they stand: inside a `@media` block or a rule, both go inside it. A start with no end keeps everything after it to the end of its block, and an end with no start does nothing; the build continues and says so, as [Troubleshooting](troubleshooting.md#a-keep-comment-has-no-start-or-no-end) shows.
- The comment's text, trimmed, must be exactly `frisket keep`, `frisket keep start`, or `frisket keep end`. Any other text, as `frisket: keep` or `FRISKET KEEP`, is an ordinary comment.
- Only `css(file)` stylesheets are read for these comments. A package source writes its own CSS for the classes it is asked about.
- What a kept rule reads, its custom properties, keyframes, and fonts, stays under [`dropUnreferenced`](#dropunreferenced), as for any rule that stays.
- [`frisket why`](command.md#why-a-rule-stayed-or-went) names the comment and its line as the reason the rule stayed. The [report](#report) lists what was removed, so a kept rule is not in it.

[CSS frameworks](frameworks/index.md) lists, for Bootstrap and Bulma, the names their scripts add that the framework's stylesheet styles, and which components were tried in a browser.

## `languages`

`languages` says how to read the files whose name ends a certain way, for a template language `frisket` does not know or reads otherwise than you need. It is optional, and every route reads it.

```js
export default {
  stylesheets: [css("./src/widgets.css")],
  languages: { ".tpl": "HTML", ".dat": "words", ".pug": readPug },
};
```

Each key is a file name ending, in lowercase with its dot, as `".tpl"` or `".page.tpl"`; a file's own name matches it in any case. Each value is one of:

- **A language `frisket` reads**, by its name: `HTML`, `PHP`, `Blade`, `ERB`, `EJS`, `Jinja`, `Razor`, `Mustache`, `JSP`, `Go`, `EEx`, `HEEx`, `Nunjucks`, `Twig`, `Liquid`, `Handlebars`, `Vue`, `Svelte`, `Astro`, `JavaScript`, `TypeScript`, `Markdown`, or `MDX`, written in that case. `".tpl": "HTML"` reads a `.tpl` file as HTML.
- **`"words"`**, which reads every word in every role, as [Finding classes](finding-classes.md#each-file-by-its-language) describes for a file of no language.
- **A reader of your own**: a function that takes the file's text and its name and returns, or resolves to, what the file shows, as [A language of your own](finding-classes.md#a-language-of-your-own) shows for Pug.

```ts
type Reader = (text: string, file: string) => ReaderResult | Promise<ReaderResult>;

interface ReaderResult {
  classes: string[]; // text in the class role, as a class attribute's value: "btn btn-primary"
  elements: string[]; // tag names, as "table"
  ids: string[]; // ids, as "main"
  attributes: string[]; // attribute names, as "data-state"
}
```

Each word of `classes` that a source claims is kept, read by its parts as a `class` value's words are. Element names are taken in lowercase. `frisket` exports both types, as `import type { Reader } from "frisket"`.

The longest ending that matches a file's name picks how it is read, whether you gave it or `frisket` knows it: with `".php": "words"`, `card.blade.php` is still Blade, and `".html": "words"` takes the place of `frisket`'s own `.html`.

A key that is not an ending, as `"tpl"` or `".TPL"`, or a value that names no language, fails naming the entry. A reader that throws or rejects, or returns anything but four lists of strings, fails the build naming the file and the ending, as `cannot read "views/page.pug" with the reader for ".pug": …`, with the reader's own message.

## `dropUnreferenced`

`dropUnreferenced` drops the custom properties, `@property`, `@keyframes`, and `@font-face` rules nothing reads. It is on by default, and every route reads it. `dropUnreferenced: false` keeps them all:

```js
export default {
  stylesheets: [css("./vendor/bootstrap.css")],
  dropUnreferenced: false,
};
```

One stays when a project file mentions it, or CSS that stays reads it: `var(--brand)` or the name `--brand` anywhere keeps `--brand`, and the word `spin` keeps `@keyframes spin`, as does a kept `.loader { animation: spin 1s }`. What stays reads in turn, so `--brand: var(--blue-600)` keeps `--blue-600`. The project's own stylesheets and `<style>` blocks count, for this and not for classes, a stylesheet's [`@compose`](composing.md) counting as the rules it becomes, and every source's CSS is judged together, so a token one source declares and another reads stays.

What reads a token can be out of sight: a stylesheet in `node_modules`, a CMS's inline style, or a name a script builds, as `` `--${tone}` ``. Name those in `keep`, as `"--tone-info"` or `/^--tone-/`, a keyframes name or a font family as a plain word, as `"spin"`, or set the option to `false`. A family of several words needs each, as `"fira", "code"` for `"Fira Code"`, or a pattern, as `/^Fira Code$/`.

A list drops only the kinds it names, and keeps every rule of the others: `"property"` for custom properties and `@property` rules, `"keyframes"` for `@keyframes`, and `"font-face"` for `@font-face`, the same names the [report](#report) gives each `kind`. A project whose script builds token names but whose animations all sit in its files drops only those:

```js
export default {
  stylesheets: [css("./vendor/bootstrap.css")],
  dropUnreferenced: ["keyframes", "font-face"],
};
```

There is no `"all"`: `true` drops every kind. `dropUnreferenced` must be `true`, `false`, or a list of at least one kind, each named once.

## `report`

`report` names a JSON file to write what a build removed to, and why, so "where did my rule go?" has an answer. It is optional, relative to the folder the command runs in, the Vite root, or the working directory for PostCSS, and missing folders are created. The command's `--report` takes its place.

```json
{
  "frisket": "report",
  "summary": "Dropped 2 selectors and 1 custom property.",
  "selectors": [
    { "source": "./vendor/bootstrap.css", "selector": ".modal-backdrop", "missing": [".modal-backdrop"] },
    { "source": "./vendor/bootstrap.css", "selector": "table td", "missing": ["table", "td"] }
  ],
  "unreferenced": [{ "kind": "property", "name": "--bs-gutter-y" }]
}
```

- **`selectors`** lists each selector removed, as the stylesheet writes it, a nested one with its parents written in as CSS Nesting reads it, so `.title` inside `.card { … }` is `:is(.card) .title`, under the `source` that wrote it, a stylesheet named with `/` between its folders on every system, with every name in it that no file shows: a class as `.name`, an element as `name`, an id as `#name`, and an attribute as `[name]`. A selector that can never match, as `.btn:not(.btn)`, lacks none. A selector list loses only the selectors that cannot match, so a rule can show here and still stand with the rest of its list. The name to add to `keep`, or to a file, is in `missing`.
- **`unreferenced`** lists what [`dropUnreferenced`](#dropunreferenced) removed, each `kind` one of `property`, `keyframes`, or `font-face`.

A package source, such as `@codenhub/styles`, writes only the classes it was asked for, so the classes it never wrote are not listed; the rules `frisket` trims from what it wrote are. The Vite plugin writes the report again after each rebuild in the dev server, and the PostCSS plugin after each stylesheet it changes. No route reads a report back for the names it lists, wherever it is written. A build replaces an earlier report, or an empty file, and refuses any other, so a `report` that names a page by mistake fails rather than overwriting it. `build()` writes no report file, and returns the report instead, as [From code](command.md#from-code-build) shows.

## `output`

`output` names the stylesheet `frisket build` writes, relative to the folder it runs in. It is optional: the command's `--output` takes its place when given, and one of the two is required. With `content` and `output` both in the file, the command needs no option at all:

```js
export default {
  stylesheets: [css("./src/widgets.css")],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

```sh
npx frisket build
```

The plugins write no file of their own, so they ignore `output`, and one config file serves every route. [`build()`](command.md#from-code-build) writes no file either, but without an `output` option of its own it takes this one, and rewrites each relative `url()` and `@import` path to reach its file from there, so a script can write the stylesheet it returns to `output`. `frisket/browser`'s `build()` does the same. `output` must be a path: anything else, an empty string, or `-` fails naming the config file.

## `bundle`

`bundle: true` makes `frisket build` follow every `@import` its output would keep and write what it reaches in the import's place, a stylesheet of your own or a package's, so the page links one file and the browser has nothing left to go fetch. The command's `--bundle` turns it on too. It is off by default, since a project that hands the output to another tool would rather that tool did the bundling.

```css
/* src/app.css */
@import "./base.css";
@import "normalize.css" layer(reset);

.card {
  padding: 1rem;
}
```

```js
export default {
  stylesheets: ["./src/app.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  bundle: true,
};
```

`static/app.css` then holds `base.css`, then `normalize.css` inside `@layer reset { … }`, then what `app.css` kept of its own rules.

- **It trims only what `stylesheets` lists.** `app.css` is trimmed, as always. `base.css` and `normalize.css` are written whole, since you never asked `frisket` to trim them; list one in `stylesheets` and it is trimmed right where its import was. With no `stylesheets` or `presets`, and `app.css` named on the command line, `base.css` is trimmed too, being yours, and `normalize.css` still written whole, as [With no stylesheets or presets](#with-no-stylesheets-or-presets) explains. Their relative paths are rewritten to reach the same files from the output, as a listed stylesheet's are.
- **A file is resolved as the [PostCSS plugin](postcss.md) resolves it.** A path is relative to the stylesheet that imports it, and a package's name is looked up in `node_modules`, by its `exports` with the `style` condition, then its `style` field. Webpack's `~`, Parcel's `npm:`, and Sass's `pkg:` before a package's name are dropped, so `@import "npm:bootstrap/dist/css/bootstrap.css"` reaches the file `@import "bootstrap/dist/css/bootstrap.css"` does.
- **An import's conditions wrap what it brings in**, as the browser would apply them: `layer(reset)` as `@layer reset { … }`, a media query as `@media`, `supports(…)` as `@supports`.
- **A file two imports reach goes in once, at the last**, where a browser that loads both lets the later copy win. With `@import "./x.css"; @import "./y.css"; @import "./x.css";`, `x.css` goes in after `y.css`, so its rules win, as in the browser. Two imports with different conditions, as one plain and one with `layer(base)`, each bring a copy, since a browser weighs them differently. A copy in a layer takes that layer's place in the order from where it lands, so if a layer an earlier copy named first matters, name the order at the top, as `@layer reset, base;`.
- **An import of a URL stays an `@import`**, as Google Fonts' `@import url("https://fonts.googleapis.com/…")`, and so does a path from your site's root, as `/print.css`: there's no file on disk to write in their place. A browser still ignores one that follows a rule, so the build fails if it would; put it first. One that only a preset's rules would precede moves to the top of the output for you, as [What it writes](command.md#what-it-writes) describes.
- **An import that reaches no file fails the build**, naming the stylesheet and the import, rather than ship an `@import` that 404s.
- **[`dropUnreferenced`](#dropunreferenced) leaves a bundled file whole**, and keeps whatever it uses in the stylesheets you listed.
- **The files a kept rule names in a `url()` or an `image-set()` come along.** Each font, icon, or image is copied to `assets/` beside the output, as `static/assets/dot-1a2b3c4d.png`, and the path points at the copy, `url(./assets/dot-1a2b3c4d.png)`, rather than at a path into `node_modules` your server has never heard of. A rule the trim removed copies nothing, and neither does a comment.
- **A copy is named by its bytes**: its file's name, then the first 8 hexadecimal digits of the SHA-256 of what it holds. Change the image and its copy gets a new name, so your server can tell browsers to cache `assets/` forever. Two packages' `icon.svg` get a copy each; two files with the same bytes share one.
- **A `url()` that names no file on disk stays as written**: a `data:` URL, a URL as `https://…`, a path from your site's root, as `/static/logo.png`, or a fragment, as `#shape`. So does a relative one that reaches no file, with a line on stderr saying so, since your framework may serve that path from somewhere the build can't see.
- **A copy never replaces a file in `assets/` that holds other bytes**, since that folder may be yours: the build fails before it writes the output, naming both. The build never deletes from `assets/` either, so the copies of an image's earlier versions pile up there; clear them as you'd clear any other build output.

The plugins ignore `bundle`, as they ignore `output`: Vite and a PostCSS pipeline bundle on their own, assets included. [`build()`](command.md#from-code-build) writes no file, so with `bundle` it copies none either, and each `url()` reaches the file itself. [`frisket/browser`](command.md#in-the-browser-frisketbrowser) refuses it, since it reads no file. Anything but `true` or `false` fails naming the config file.

## `pages`

`pages` lists the built HTML that [`frisket check`](command.md#checking-the-built-pages) reads, as paths or globs relative to the folder it runs in, so the command needs no `--pages`. `--pages` reads only for a config that names no `pages`. Everything but `check` ignores it. It must be a list of strings, not empty, since an empty one would check no page, and each entry must match a file.

```js
export default {
  stylesheets: ["./src/widgets.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  pages: ["dist/**/*.html"],
};
```

## Several stylesheets

A site that ships one stylesheet to its public pages and another to its admin pages needs two outputs: visitors never see the admin's data tables, and the admins can live without the landing page. Export a list of configurations, and `frisket build` writes each as its own stylesheet, in turn:

```js
// frisket.config.mjs
export default [
  { stylesheets: ["./src/site.css"], content: ["templates/site/**/*.html"], output: "static/site.css" },
  { stylesheets: ["./src/admin.css"], content: ["templates/admin/**/*.html"], output: "static/admin.css" },
];
```

`defineConfig` takes the list too, as `export default defineConfig([{ … }, { … }])`.

- **One config, one file.** Two stylesheets in one config's `stylesheets` are trimmed into one output. Two configs write two files, each trimmed for its own `content`. Pick by what the pages load, not by how the source files are split.
- **Each config names its own `output`**, and its `report` when it has one. Two configs that write the same file fail, and so does `--output` or `--report` on the command line, or a stylesheet named after `build`, since none of them says which config it belongs to. `--content` and the other options apply to every config.
- **Each config's messages carry its place in the list**, counted from 1, as `frisket.config.mjs, config 2 has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".` A config the file gets wrong, as one with no `output`, stops the command with `1` before any config is built; a config whose build fails stops it with `1` after the configs before it have written their files, and those after it are not built.

`frisket why` and `frisket check` read every config of the list and print each one's answer under its label. Give each config the [`pages`](#pages) that load its stylesheet, as `pages: ["dist/admin/**/*.html"]` for the admin's, so `check` tests what the admin trim removed against admin pages only: an admin page using a class only the site's trim removed is no breakage. The plugins take one configuration, so they refuse a file that exports a list: pass the plugin the config it is for, as `frisket(configs[0])`.

## A stylesheet of your own: `css(file)`

A path in `stylesheets` lists a plain stylesheet: your own, or a third party's you copied into the project. It is short for `css(file)`, which `frisket` exports, and which the rest of these pages name it by. It claims every class the stylesheet's selectors name and, given the classes found, writes the rules that can match what the project's files show.

```js
export default {
  stylesheets: ["./src/vendor/widgets.css"],
};
```

How a rule is judged:

- A rule stays when every class its selector requires is used. `.card .title` needs both `card` and `title`.
- A class inside `:not()` is never required, and one of the selectors inside `:is()`, `:where()`, or `:has()` is enough.
- A selector that excludes what it requires, as `.btn:not(.btn, .primary)`, matches no element and goes, whatever is used.
- A selector list keeps only its selectors that can match, so `.a, .b` becomes `.b` when only `b` is used. A list whose rule keeps a nested rule stays whole, since `&` takes the specificity of the whole list.
- A nested rule is judged with its outer rule's selector in place of `&`, or in front of it when it has no `&`, as the browser reads it. In `.card { color: red; .title { … } &:hover { … } }`, the `.title` rule needs both `card` and `title`, and goes when `title` is not used while the rest of `.card` stays. An outer rule left with no declaration and no nested rule goes too. The copy keeps the nesting as written.
- An element, id, or attribute name in a selector has to show in the project's files too, in its role: `table td` needs the tags `table` and `td`, `#main` needs `id="main"`, and `[data-state=open]` needs a `data-state` attribute, never its value. A string shows every role, and [Finding classes](finding-classes.md#each-file-by-its-language) lists what each kind of file shows, and [`keep`](#keep) names what no file can. Elements and attributes match without regard to case, so JSX's `readOnly` shows `[readonly]`. `el.dataset.state` and `el.dataset["state"]` show `data-state`, `el.readOnly` shows `readonly`, and `el.ariaDisabled` shows `aria-disabled`, as the browser names them.
- `*`, `html`, `body`, `:root`, a pseudo-class or pseudo-element such as `:hover` or `::before`, and `[open]`, which the browser sets itself on an opened `<details>` or `<dialog>`, need nothing. So a rule such as `body { … }` or `:root { … }` always stays, and so do `@font-face`, `@keyframes`, and `@property`.
- Inside `@media`, `@supports`, `@layer`, or `@container`, each rule is judged the same way. A `@layer` block left empty stays, because where a layer first appears fixes its place in the cascade.

`file` is read relative to the working directory: where you run `frisket build`, `vite`, or the PostCSS build. Run them from the project root, or the path names another file. A file that cannot be read stops the build with `cannot read ./src/vendor/widgets.css: ENOENT: …`.

The source follows edits: it reads the stylesheet the first time it is asked about a class. The Vite plugin reads it again when it changes, and the PostCSS plugin on every run, so an edit to the stylesheet itself reaches the trimmed copy like an edit to a template. The command reads it on every run.

A package's stylesheet is listed by its path into `node_modules`, as `./node_modules/bootstrap/dist/css/bootstrap.css`. `file` is a path, not a package name, so `bootstrap/dist/css/bootstrap.css` names a `bootstrap` folder in the project, and fails when there is none, with a hint when `node_modules` holds that file:

```text
cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …
```

A Sass, Less, or Stylus file is listed the same way, and only the plugins trim it, as [A Sass, Less, or Stylus stylesheet](#a-sass-less-or-stylus-stylesheet) explains.

A path in `stylesheets` can be a glob, read the way [`content`](#content) reads one. It lists each stylesheet it matches, in path order, as its own `css(file)`, so `"./src/**/*.module.css"` lists every CSS module in `src`. A path that names an existing file is that file, even with `[` and `]` in its name, as `./src/[slug]/page.css`. A glob that matches nothing stops the build and names it, as an unmatched `content` entry does. `css()` itself still takes one file.

Write `css(file)` itself, imported from `frisket`, only to pass it an option. `css(file, { text })` takes the stylesheet as text instead, for one held in memory, as a playground or a test has it. The file is never read and need not exist; it still names the source, the imports a plugin replaces, and where the stylesheet's relative paths start:

```js
css("./src/widgets.css", { text: ".card{padding:1rem}" });
```

Elements, ids, and attributes are judged the same way in every source's CSS, a package's too, after the source writes it. Classes stay each source's to judge, since a package knows which of its classes a script outside the project sets.

### Where its CSS goes

A stylesheet's source _replaces_ the stylesheet: wherever it would have shipped, the trimmed copy ships instead.

- **The command** writes the trimmed copy into its one output file, where another listed stylesheet imports it, or else at its place in `stylesheets`, after the presets.
- **The Vite plugin** resolves each import of the file, from JavaScript or from CSS, to the trimmed copy. An import is matched by the file it reaches, so `./vendor/widgets.css` from one folder and `../vendor/widgets.css` from another both get it, while a different file that happens to be named `widgets.css` is left alone.
- **The PostCSS plugin** trims the file in place when PostCSS processes it directly. It also replaces each `@import` that reaches the file from another stylesheet with the trimmed rules.

On every route, each relative path the stylesheet names in an `@import`, a `url()`, a string an `image-set()` lists, as in `image-set("./a.png" 1x)`, or a CSS module's `composes: … from` is rewritten so it still reaches the same file from where the copy lands. A `url(./badge.svg)` beside `widgets.css` keeps finding `badge.svg` from `static/app.css`. A `data:` URL, a path from the root such as `/fonts/a.woff2`, a full URL such as `https://…`, and a path inside a comment are left as written.

### A Sass, Less, or Stylus stylesheet

The [Vite](vite.md#a-sass-less-or-stylus-stylesheet) and [PostCSS](postcss.md#a-sass-less-or-stylus-stylesheet) plugins trim a stylesheet your build compiles from Sass, Less, or Stylus. List the file itself, by its `.scss`, `.sass`, `.less`, `.styl`, or `.stylus` ending:

```js
export default {
  stylesheets: ["./src/styles.scss"],
};
```

The plugin trims the CSS your build compiles from the file, where the build hands it over, and reads its classes from that CSS each time the file compiles. It never reads the Sass as CSS, which its imports, variables, and nesting are not.

- **List the stylesheet your scripts or pages import.** A partial that another file `@use`s is compiled into that file, so listing the partial trims nothing. The Vite plugin warns of it after a build.
- **`frisket build`, `why`, `check`, and `build()` compile nothing**, so they refuse it, naming the routes that work:

  ```text
  css(./src/styles.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.
  ```

  For the command, list the `.css` file the preprocessor writes, or the package's compiled stylesheet.

- **[`@compose`](composing.md) in it** composes the sources' classes and its own, as in a `.css` file: its own come from the CSS the build compiled, together when one rule names two of them, and under a variant too. On Vite, listing the file is what gives `@compose` its own classes, since an unlisted Sass stylesheet offers none there. No other stylesheet can compose its classes, since whether the build has compiled it yet depends on the order the build runs in.
- **A CSS module written in Sass, Less, or Stylus, as `card.module.scss`, is refused.** Leave it out of `stylesheets`, and it ships whole.
- **`css(file, { text })` takes CSS**, so it refuses one of these names. Name the stylesheet held in memory by a `.css` file.
- **With [`dropUnreferenced`](#dropunreferenced)**, the file's own text counts as mentions, as any project stylesheet's does. A custom property that another listed stylesheet declares and this one reads only by a name Sass builds, as `var(--#{$prefix}primary)`, can be dropped from that other stylesheet. Name it in `keep`.

A Sass project that imports a package's CSS can keep doing so: with `css("./node_modules/bootstrap/dist/css/bootstrap.css")` listed, the [Vite plugin](vite.md#how-an-import-is-replaced) replaces `@use "bootstrap/dist/css/bootstrap";` in a `.scss` file with the trimmed copy.

### CSS modules

A stylesheet whose name ends in `.module.css` is judged by the files that import it, since its class names are rewritten at build time and reach the page only through the object the import gives. List them as any stylesheet, usually with a glob:

```js
export default {
  stylesheets: ["./src/**/*.module.css"],
};
```

A file imports a module when it has a static `import` of it, by a relative path that reaches it, or by any other specifier whose last segment is its file name, as `@/components/Button.module.css` for `Button.module.css`. Every file the build reads counts, a Vue, Svelte, or Astro component's too. In those files, a class is shown by:

- a property of the imported object, as `styles.primary` or `styles["icon-only"]`;
- destructuring it, as `const { primary, ghost: g } = styles`;
- a named import, as `import { primary } from "./Button.module.css"`.

Each name also shows the class whose dashes it writes in camelCase, so `styles.iconOnly` keeps `.icon-only`. A class the importers do not show goes, even when another file names it, as `ghost` in a page's `class="ghost"`.

Any other use of the object keeps every class of the module: a computed key, as `styles[variant]`; the object passed, returned, spread, or stored; `import * as styles`; a dynamic `import()` or `require()`; a re-export; or destructuring with a rest, as `const { primary, ...rest } = styles`. A module no file imports is judged like any stylesheet, against the whole project.

Within the module:

- `composes: a b` keeps `a` and `b` from the same module when the class that composes them stays.
- `composes: x from "./other.module.css"` shows `x` in that module, when it is listed too.
- A class inside `:global(…)`, as in `:global(.dark) .primary`, is judged against the whole project, since its name is not rewritten.
- Elements, ids, and attributes are judged as in any stylesheet, and [`keep`](#keep) keeps a module's classes too.

The Vite plugin's trimmed copy keeps the `.module.css` ending, so Vite still rewrites its class names and the importer gets the same object. [`frisket why`](command.md#why-a-rule-stayed-or-went) names the files that import a module and read the class.

### What it does not do

- **It writes no variant.** A class under a variant is claimed only when the stylesheet itself compiles it: `md:card` is found when the stylesheet holds a `.md\:card` rule, and never invented from `.card`. A selector does not say which class a rule belongs to, so renaming a class inside it would give the variant rules the plain class never had.
- **The plugins do not minify it.** They write the kept rules as the stylesheet wrote them, comments and spacing included, for your bundler to minify. The command minifies its whole output when the project has installed `lightningcss`, as [What it writes](command.md#what-it-writes) explains.

## Next

[Finding classes](finding-classes.md) explains how `frisket` reads your files into words, which words count, and which files each route reads and skips.

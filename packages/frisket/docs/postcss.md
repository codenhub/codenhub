---
title: PostCSS plugin
description: Setup, its place before postcss-import, a Sass, Less, or Stylus stylesheet, the import-order rules it enforces, and what it reads on each run.
order: 7
---

# PostCSS plugin

`frisket/postcss` is for a build that runs PostCSS but not Vite, such as `postcss-cli`, a webpack `postcss-loader`, or a framework that reads `postcss.config.mjs`. It trims a stylesheet you list with `css(file)` when PostCSS processes that file. It also puts the trimmed rules where an `@import` a source replaces stood, so the output is plain CSS whether or not an import inliner runs after it.

## Setup

```js
// postcss.config.mjs
import frisket from "frisket/postcss";
import postcssImport from "postcss-import";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config), postcssImport()],
};
```

`frisket(config)` takes the same object a [config file](configuration.md) exports. `postcss` 8.1.0 or newer has to be installed in the project, on Node.js 24 or newer.

**It goes before `postcss-import`.** `postcss-import` inlines every `@import` it can resolve, so after it runs there is no import left for `frisket` to replace, and the full stylesheet ships. `postcss-import` itself is optional: without it, the imports `frisket` does not replace stay as `@import` rules for the browser or the next tool to load.

If your JavaScript imports `./app.css`, list `css("./src/app.css")` in `stylesheets` and keep that import. The plugin trims `src/app.css` in place. With the PostCSS API, pass the file's path as `from` so the plugin knows which file it has.

With no `stylesheets` or `presets`, the plugin lists each `.css` file of the project outside `node_modules` when it starts, and trims each one it processes or an import reaches, as [With no stylesheets or presets](configuration.md#with-no-stylesheets-or-presets) explains. The CSS compiled from a Sass, Less, or Stylus file is not one of them: it passes through whole until you list that file, as [A Sass, Less, or Stylus stylesheet](#a-sass-less-or-stylus-stylesheet) shows. When the project holds no `.css` file, the plugin adds one warning to `result.warnings()`:

```text
the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in stylesheets.
```

The stylesheet can itself import another listed file.

```css
/* src/app.css */
@import "./vendor/widgets.css";

.page {
  max-width: 60rem;
}
```

With `css("./src/vendor/widgets.css")` among the stylesheets, the `@import` becomes the rules of `widgets.css` that your files use. List both files and the plugin trims each once, keeping `.page` only if your files use it or `keep` names it.

### A framework that names plugins

Name the plugin with empty options, and it loads the [config file](configuration.md#the-config-file) the command reads, from the working directory, when it first runs. Next.js and Angular take a PostCSS plugin by its name, with options they read from JSON or pass on as given, so a configuration holding presets or `css(file)` cannot be written there:

```js
// postcss.config.mjs, in Next.js
export default {
  plugins: { "frisket/postcss": {} },
};
```

`frisket()` with no argument does the same anywhere. A config file that is missing fails the stylesheet, naming the files it looked for, and so does one that exports a [list of configs](configuration.md#several-stylesheets), which only the command builds. `require("frisket/postcss")` returns the plugin itself, as `postcss-load-config` and Next.js's webpack build call it, so it works whether the host imports or requires it: JavaScript never settled on one way to load a module.

### A Sass, Less, or Stylus stylesheet

List the Sass, Less, or Stylus file itself, and the plugin trims the CSS your build compiles from it in place, as it trims a listed `.css` file:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/styles.scss"],
};
```

That works because a build that compiles Sass, Less, or Stylus runs PostCSS on the compiled CSS and names the source file as the one processed, as webpack's `postcss-loader`, Next.js, and Angular do. Turbopack, Next.js's default bundler, names it with `.css` added for good measure, such as `app/globals.scss.css`, and the plugin takes that name as the Sass file's.

Its classes are read from the CSS each run hands over, never from the Sass. So are the classes a Sass stylesheet's [`@compose`](composing.md#your-stylesheets-own-classes) takes from itself, whether you list it or not. It replaces no `@import`, since the preprocessor has already compiled in what the file uses. With the PostCSS API, pass the Sass file's path as `from`. [Configuration](configuration.md#a-sass-less-or-stylus-stylesheet) lists what holds on every route.

## Which imports it replaces

- **A package's import** by its exact name: `@import "@codenhub/styles";` is replaced, `@import "@codenhub/styles/tw";` is not, unless the preset lists it too. Both `@import "…"` and `@import url("…")` count, and so do webpack's `~`, such as `@import "~@codenhub/styles"`, Parcel's `npm:`, such as `@import "npm:@codenhub/styles"`, and Sass's `pkg:`, such as `@import "pkg:@codenhub/styles"`.
- **A stylesheet's import** by the file it reaches from the importing stylesheet, however it spells it. With `"./node_modules/bootstrap/dist/css/bootstrap.css"` in `stylesheets`, each of these is replaced:

  ```css
  @import "bootstrap/dist/css/bootstrap.css";
  @import "bootstrap/dist/css/bootstrap"; /* .css is added to a path that lacks it */
  @import url("bootstrap/dist/css/bootstrap.css");
  @import "~bootstrap/dist/css/bootstrap.css";
  @import "npm:bootstrap/dist/css/bootstrap.css"; /* Parcel's prefix */
  @import "bootstrap"; /* the package's own stylesheet */
  ```

  A package is found as Node.js finds it, in the nearest `node_modules` above the importing stylesheet, and through a pnpm link too. Its name alone reaches the file its `exports` give under the `style` condition, else its `style` field, as `postcss-import` and webpack's `css-loader` read it. A relative or absolute path, such as `./vendor/widgets.css` or `../vendor/widgets`, reaches its file the same way, with `.css` added when the path has no such file. Another file is left alone, even one named `widgets.css` elsewhere, or `bootstrap.min.css` beside the listed `bootstrap.css`.

- **From Sass, list the Sass file, or import plain CSS.** Sass compiles in a stylesheet it loads by `@use`, `@forward`, or an `@import` without `.css` before PostCSS runs, a Sass `pkg:` URL such as `@use "pkg:bootstrap/dist/css/bootstrap"` included, so there is no import left to replace: with only `bootstrap.css` listed, the whole stylesheet ships without a warning. List your own Sass file instead, such as `css("./src/styles.scss")`, and the plugin trims everything compiled into it, Bootstrap's rules with yours, as [A Sass, Less, or Stylus stylesheet](#a-sass-less-or-stylus-stylesheet) describes. To keep listing `bootstrap.css`, write an `@import` with `.css`, which Sass leaves as written for the plugin: `@import "bootstrap/dist/css/bootstrap.css"`, or `@import "pkg:bootstrap/dist/css/bootstrap.css"`, which reaches the file Sass's package importer would.

An import of a listed stylesheet may carry conditions, and the trimmed rules land inside the blocks they name, as a browser applies them to the file it imports. `@import "./vendor/widgets.css" layer(vendor) print;` becomes `@media print { @layer vendor { … } }`: `@media` outermost, then `@supports`, then `@layer`, nested the way `postcss-import` nests them. A layer the stylesheet declares lands inside `vendor`, such as `vendor.base`, which is what your browser does with the native import too.

The trimmed rules keep their relative `@import` and `url()` paths reaching the same files, rewritten from the importing stylesheet's folder. That needs PostCSS to know which file it is processing, which every bundler tells it; with the PostCSS API, pass `from`.

When you enable source maps in PostCSS, for example with `map: { inline: false }` in `process()`, rules and declarations from `css("./src/widgets.css")` point to their original lines and columns in `src/widgets.css`. A rule produced by `@compose` points to the rule that asked for it. PostCSS controls whether the map includes the original stylesheet. Sources that generate CSS from code have no original stylesheet to map.

Unlike [the command](command.md) and the [Vite plugin](vite.md), this plugin does not say how much of each stylesheet it kept: PostCSS gives a plugin only warnings to speak through, which tools such as Next.js show as problems to fix, and a smaller stylesheet is not a problem. To see the figures, run the command with the same config. It reads the project as the plugin does, and needs a file to write, so name one outside the project's files:

```sh
npx frisket build -o node_modules/.cache/frisket/figures.css
```

Its kept line measures each stylesheet as its file lays it out, before anything is minified, so the figures run larger than what your build ships once its minifier has run.

A preset with a stylesheet of its own, such as `@codenhub/icons`, has its CSS appended to the end of each stylesheet that imports the import it follows, `@codenhub/icons` there. Import it from one stylesheet, and its CSS arrives once.

An unlisted stylesheet that imports nothing a preset or listed stylesheet replaces or follows needs no project scan. Your global stylesheet can be trimmed while a component's CSS module stays whole; list the module too, and it keeps the classes the files that import it read, as [CSS modules](configuration.md#css-modules) explains.

## The import-order rules

A replaced import becomes rules, and CSS ignores an `@import` that comes after a rule, in browsers and in `postcss-import` alike. So the plugin stops the build rather than let an import disappear quietly. These fail:

**An `@import` after a replaced one.**

```css
@import "@codenhub/styles";
@import "./theme.css";
```

```text
frisket/postcss: @import "./theme.css" follows @import "@codenhub/styles", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "@codenhub/styles".
```

Move the other import above the replaced one. For `@codenhub/styles` and `@codenhub/icons` that changes nothing: their rules sit in cascade layers, so their place in the file does not change which rule wins. Any import may come before the ones the plugin replaces. Two replaced imports may follow each other unless the second still contains an `@import` after the first has produced rules. For example, if `base.css` writes rules and `theme.css` imports `reset.css`, inline the reset into the theme first or move its import above both sheets if it belongs there.

This catches the import a preset follows too, since it stays an `@import`. A project with both packages imports `@codenhub/icons` first:

```css
@import "@codenhub/icons";
@import "@codenhub/styles";
```

**A package's import with conditions.**

```css
@import "@codenhub/styles" layer(vendor);
```

```text
frisket/postcss: @import "@codenhub/styles" has conditions (layer(vendor)), which frisket cannot keep; import it plainly.
```

A package's preset orders its own layers, and wrapping its rules in `layer(vendor)` would nest them under yours and change which rule wins, so the plugin refuses. Drop the condition. A listed stylesheet takes its conditions, as above.

**Conditions around a stylesheet that keeps an `@import`.**

```css
@import "./vendor/widgets.css" layer(vendor); /* and widgets.css starts with @import "./reset.css"; */
```

```text
frisket/postcss: @import "./vendor/widgets.css" has conditions (layer(vendor)), which frisket cannot write around the @import "./vendor/reset.css" it holds; import it plainly.
```

An `@import` inside `@layer vendor { … }` is ignored, so the plugin refuses rather than drop `reset.css` quietly. Import it plainly, or import `reset.css` yourself, above it, with the same conditions.

Each error points at the import's line, as PostCSS reports a syntax error.

## What it reads, and when

The plugin reads every file under the working directory, by the rules in [How frisket decides](finding-classes.md#the-plugins), and the files `content` names, each entry read relative to the working directory. Run your build from the project root: the working directory is the project as far as the plugin knows.

On every run, and for every stylesheet the plugin changes, it lists the project's files again, but reads only the ones that changed since it last read them, by their size and modification time, and the files created since. A file changed in the two seconds before the plugin read it is read once more on the next run, since a filesystem's clock may not show a second edit that quick. When a `css(file)` stylesheet changes the classes it defines, the plugin looks for them in the words it already read from each file, so it reads no file again but a stylesheet of the project that uses `@compose`.

It has no build output folder to leave out, as Vite's plugin does. If your build output is under the project and not in `.gitignore`, its classes are read and their rules kept. Add it to `.gitignore`.

So that a watching bundler runs the stylesheet again when a template changes, the plugin reports to it, as directory dependencies, each `content` entry's folder and each folder at the top of the project that holds a file it read, such as `src`. Each other file it read, such as `index.html` at the top or a `.gitignore` above the project, is a file dependency. A bundler that honors PostCSS dependency messages, as webpack's `postcss-loader` and Vite do, rebuilds on its own.

It never reports the project folder itself, which holds the build output and `node_modules`: a bundler watching it would rebuild on its own output, and Angular would hand every file in it to esbuild. So a file created at the top of the project, or in a new top-level folder, is read on the next build rather than starting one. A folder the plugin reads is watched, so keep the build output in `.gitignore`, and out of a `content` entry such as `**/*.html`, which reads what `.gitignore` excludes.

For the file PostCSS is processing, the plugin trims the rules it receives, including changes an earlier plugin made. It reads imported stylesheets from disk again on each run.

If a `css(file)` stylesheet ends with [an unclosed block](troubleshooting.md#a-block-is-never-closed), the plugin adds a warning to `result.warnings()` and continues.

## Errors

The configuration is checked when `frisket(config)` is called, with the same messages as the [Vite plugin](vite.md#errors), starting with `frisket/postcss:`: a Node.js older than 24, a key the configuration does not hold, such as `frisket/postcss: the configuration: unknown key "keeps"; did you mean "keep"?`, an entry in `presets` that is not a preset, a 0.7 source with `isClass` but no `delivery`, a `content` that is not an array of non-empty strings, or a `keep` entry that is not one name.

A preset with `rules` may omit [`delivery`](writing-a-preset.md#delivery). The plugin then writes its CSS with the first listed stylesheet and reports an error if you list none.

The rest stop the processing of the stylesheet. Each names a file or folder with `/` between its folders, on Windows too, such as `src/app.css`:

- with no `config`, no config file in the working directory, such as `frisket/postcss: no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/app; write one that lists the stylesheets, or pass frisket({ stylesheets: [...] }).`;
- with no `config`, a config file that fails a check above, named by the file, such as `frisket/postcss: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?`;
- with no `config`, a config file that exports a list, such as `frisket/postcss: frisket.config.mjs exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, or pass frisket({ stylesheets: [...] }).`;
- the two import-order errors above;
- a `css(file)` stylesheet that cannot be read, such as `frisket/postcss: cannot read ./app/global.scss: ENOENT: …`. The plugin checks each listed file on its first run, a Sass, Less, or Stylus one too, so a typo in `stylesheets` stops the build even when no stylesheet imports the file, as on the other routes. After a failure it checks again on the next run, so creating the file needs no restart. `css(file, { text })` reads no file, so it is not checked. A path that starts with a name rather than `./`, `../` or `/` adds a hint when `node_modules` holds that file, such as `frisket/postcss: cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …`, since a package name in `css()` is read as a folder of the project;
- `frisket/postcss: cannot write the report /home/me/app/dist/frisket.json: …`, followed by the reason, when `report` names a file it cannot write;
- `frisket/postcss: content "../shared/**/*.htm" matches no file in /home/me/app; check the path, which is read from the working directory.`, or a likelier cause, as in [Troubleshooting](troubleshooting.md#a-content-entry-matches-no-file);
- `frisket/postcss: cannot read "src/secret.txt" (EACCES); fix its permissions or add it to .gitignore.`;
- a `@compose` that cannot be expanded, such as `frisket/postcss: src/app.css:4: no preset or stylesheet composes "btn"`, which [Composing classes](composing.md#errors) lists;
- a stylesheet nested past 1,000 levels, such as `frisket/postcss: src/app.css:1001: nests more than 1000 levels deep`, which [Troubleshooting](troubleshooting.md#a-stylesheet-nests-too-deep) explains;
- with `report`, a removed nested selector past 1,000,000 characters with its parents written in, such as `frisket/postcss: src/app.css: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out`, which [Troubleshooting](troubleshooting.md#a-nested-selector-is-too-long) explains;
- a preset that fails, named in the message.

## Next

[Composing classes](composing.md) builds a class of your own from the classes your presets and stylesheets write. [Writing a preset](writing-a-preset.md) is for an author whose package should take part in a build.

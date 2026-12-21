---
title: Vite plugin
description: Setup, how imports are replaced, a Sass, Less, or Stylus stylesheet, a preset's own stylesheet, live update, catching what a script adds, vite build --watch, and the plugin's errors.
order: 6
---

# Vite plugin

`frisket/vite` runs the build inside Vite. It reads every file under the Vite root when Vite starts, swaps each stylesheet you list, or a preset replaces, for its trimmed copy, and rewrites that copy as you edit, so a class you add to a component has its rule on the page before you look up from the keyboard.

## Setup

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(config)],
});
```

`frisket(config)` takes the same object a [config file](configuration.md) exports, imported as above or written inline. `content` is optional here: the plugin reads the whole project already, and `content` adds files outside the Vite root, each entry read relative to that root. So are `stylesheets` and `presets`: with neither, the plugin trims each `.css` file of your project an import reaches, as [With no stylesheets or presets](configuration.md#with-no-stylesheets-or-presets) explains, while a Sass, Less, or Stylus stylesheet ships whole until you list it, as [A Sass, Less, or Stylus stylesheet](#a-sass-less-or-stylus-stylesheet) shows.

`frisket()` with no argument reads the config file itself: the first of `frisket.config.js`, `.mjs`, `.ts`, and `.mts` in the folder you run Vite from. Vite needs its plugins before it starts, so the file is loaded as `require()` loads an ES module, which Node.js 24 does. That rules out one thing: a config file that uses `await` at its top level fails with `cannot load frisket.config.mjs: it awaits at its top level, so pass its config to the plugin instead`. Import it and pass it, as above, and the `await` is fine.

Then import your stylesheets exactly as you did before. Nothing in your code changes:

```js
// src/main.js
import "./vendor/widgets.css";
```

With `css("./src/vendor/widgets.css")` among the stylesheets, that import now loads the trimmed copy. `frisket` and `vite` both have to be installed in the project; `vite` 5.0.0 or newer works, on Node.js 24 or newer.

A second argument holds what only the Vite plugin reads. Today that is `guard`, which [catches what a script adds](#catching-what-a-script-adds) in `vite dev`, on unless you pass `frisket(config, { guard: false })`.

## How an import is replaced

A listed stylesheet, or a preset that replaces imports, as `@codenhub/styles` does, names the imports it replaces. For each one, the plugin writes the trimmed CSS to a file in its cache folder and points every import of the original at that file instead.

**A package's import** is matched by its exact name, through `resolve.alias`. `@codenhub/styles` is replaced and `@codenhub/styles/tw` is not, unless the preset lists it too. A query, such as `@codenhub/styles?inline`, is kept.

**A stylesheet's import** is matched by the file it reaches, however the import spells it. With `"./node_modules/bootstrap/dist/css/bootstrap.css"` in `stylesheets`, each of these loads the trimmed copy:

```js
// src/main.js
import "bootstrap/dist/css/bootstrap.css";
```

```css
/* src/app.css */
@import "bootstrap/dist/css/bootstrap.css";
@import url("bootstrap/dist/css/bootstrap.css");
@import "~bootstrap/dist/css/bootstrap.css";
@import "bootstrap"; /* the file the package's "style" field names */
```

```scss
// src/app.scss
@use "bootstrap/dist/css/bootstrap"; // also @forward, without .css
@import "bootstrap/dist/css/bootstrap.css"; // a plain CSS import, with .css
```

A relative path, such as `./vendor/widgets.css` from `src/main.js` or `../vendor/widgets.css` from `src/app/app.css`, a path from the root, a bare name a stylesheet gives for a file beside it, such as `@import "widgets.css"`, and an alias of your own all count the same way, except an alias in a stylesheet's `@import` that names the file under another name, such as `@import "@theme"` for `vendor/widgets.css`, which ships the file whole; write the file's name there, such as `@vendor/widgets.css`. A package's name alone is read as Vite reads it for a stylesheet: its `exports["."]` entry under the `style` condition, else its `style` field. A query, such as `?inline`, is kept.

Another file is left whole, even one with the same name or the same rules. That includes another copy of the listed stylesheet: with `bootstrap.css` listed, `import "bootstrap/dist/css/bootstrap.min.css"` loads the whole minified file. List the file your code imports, or import the file you listed.

The trimmed copy's relative `@import` and `url()` paths are rewritten to reach the same files from the cache folder, so its fonts and images still resolve and Vite still bundles them. An `@import` of another stylesheet `stylesheets` lists reaches that stylesheet's trimmed copy instead, so with `app.css` and `base.css` listed, `@import "./base.css"` in `app.css` ships `base.css` trimmed too, at any depth. An `@import` of a package, such as `@import "bootstrap-icons/font/bootstrap-icons.css"`, stays as written, and Vite ships that stylesheet whole, with [a warning](#a-packages-stylesheet-stylesheets-does-not-list) unless a preset names its package; the original's `sourceMappingURL` comment is dropped, since that map describes the untrimmed file.

### When no import reaches a listed stylesheet

After a build, the plugin warns for each `css(file)` stylesheet that no import reached, since nothing was trimmed for it:

```text
frisket/vite: no import reached node_modules/bootstrap/dist/css/bootstrap.css, so nothing was trimmed for it; import the file stylesheets lists, as an import of another copy of it, such as a .min.css, ships whole.
```

Either the project imports another copy, as above, and ships it whole, or it imports none and the stylesheet is not part of the build at all. Import the file `stylesheets` lists, or remove it from `stylesheets`. A package source no import reached gets its own line, `no import of "@codenhub/styles" reached the build, so none of its CSS was written.` A server-side build, as a framework's SSR pass, warns of nothing, since the client build makes the imports; neither does a source whose import [your own alias](#your-own-alias-wins) keeps, which was warned of when Vite started.

With no `stylesheets` or `presets`, a stylesheet of the project that no import reaches gets no line. A build that reached none of them, and imported no package's stylesheet, which gets [its own line](#a-packages-stylesheet-stylesheets-does-not-list) instead, prints one:

```text
frisket/vite: no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in stylesheets.
```

### A package's stylesheet `stylesheets` does not list

After a build, the plugin warns once for each stylesheet in `node_modules` that the build imports as it is, by a script's `import` or a stylesheet's `@import`, since Vite ships it whole:

```text
frisket/vite: node_modules/bootstrap/dist/css/bootstrap.css ships whole, all 280620 bytes of it, as stylesheets does not list it; to trim it, add "./node_modules/bootstrap/dist/css/bootstrap.css" to stylesheets.
```

The size is the file's, and the entry is its path from the working directory, through the `node_modules` folder there that holds the package, so it is the entry to paste into `stylesheets`. A stylesheet `stylesheets` lists gets no such line, nor does one in a package a preset names, such as the stylesheet `@codenhub/styles` writes its CSS after, nor a stylesheet imported as text, by `?inline`, `?raw`, or `?url`. A package with a listed stylesheet no import reached gets [the line above](#when-no-import-reaches-a-listed-stylesheet) alone, which says to import the listed file. A server-side build warns of nothing, as above, and neither does the dev server.

### Source maps in development

Enable CSS source maps in Vite with `dev: { sourcemap: { css: true } }` on Vite 8.4 and later, or `css: { devSourcemap: true }` on earlier versions. With `css("./src/widgets.css")`, clicking a rule in DevTools opens its original line in `src/widgets.css`, even when trimming removed rules above it. A rule produced by `@compose` points to the rule that asked for it.

The map includes the original stylesheet, including the rules trimmed away. Presets that generate CSS from code have no original stylesheet to map. Vite's production build does not emit a map for the extracted CSS, even with `build.sourcemap` enabled.

### Your own alias wins

When your `resolve.alias` already maps a package import a preset or listed stylesheet would replace, the plugin keeps your alias and leaves that import alone. It warns once when Vite starts, and the build goes on with the untrimmed stylesheet:

```text
frisket/vite: resolve.alias already maps "@codenhub/styles", so that import keeps your alias and is not replaced; remove the alias to replace it.
```

An alias for a longer name, such as `@codenhub/styles-extra`, does not count. The other imports the preset lists are still replaced.

### A Sass `pkg:` URL

Sass's own package importer, which you add to `css.preprocessorOptions.scss.importers` as `new NodePackageImporter()`, loads a `pkg:` URL without asking Vite. So the plugin rewrites the URL before Sass compiles, to the file that importer would load: `@use "pkg:bootstrap/dist/css/bootstrap"` reaches the listed `bootstrap.css`, and `@use "pkg:@codenhub/styles"` the trimmed copy, as `@use "@codenhub/styles"` does.

A package's name alone is read as Sass reads it, not as Vite does: the first of the `sass`, `style`, and `default` conditions its `exports` lists, else its `sass` field before its `style` field. A package whose Sass entry comes first gets its Sass, and its listed CSS is not part of the build. A URL the plugin reads another way than Sass, such as `pkg:kit/dist` for a folder's `index.css`, ships the stylesheet whole, and the build [warns that no import reached it](#when-no-import-reaches-a-listed-stylesheet). In both cases, list the Sass file that holds the `@use` instead, such as `css("./src/styles.scss")`: the plugin then trims everything Sass compiled into it, the package's Sass or CSS included, as [A Sass, Less, or Stylus stylesheet](#a-sass-less-or-stylus-stylesheet) describes.

## A Sass, Less, or Stylus stylesheet

List the stylesheet your code imports by its own path, and keep the import:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/styles.scss"],
};
```

```js
// src/main.js
import "./styles.scss";
```

Vite compiles `styles.scss` as it always does, and the plugin trims the CSS Vite compiled before the page gets it. The import is not rewritten, and nothing is written to the cache folder for it.

- **Each compile is read again.** In dev, an edit to `styles.scss` or to a partial it uses shows up trimmed, and so does a class you add to a component. A build ships the trimmed CSS and logs its kept line, measured on the compiled CSS, such as `frisket/vite: src/styles.scss: kept 5210 of 48900 bytes, 89% trimmed`.
- **`?inline` is trimmed.** `?raw` and `?url` are left alone, since they hand over the Sass itself or its URL rather than CSS.
- **The guard** in dev tests the selectors trimmed from it too, and the [report](configuration.md#report) lists them.
- **[`@compose`](composing.md) in it composes its own classes**, read from the CSS Vite compiled. Listing it is what does that: an unlisted Sass, Less, or Stylus stylesheet offers no classes of its own, since `frisket` reads one it does not trim as you wrote it, which is not CSS.
- **List the file a script or page imports.** A partial another stylesheet `@use`s is compiled into that stylesheet, so no import reaches it, and the build warns:

  ```text
  frisket/vite: no import reached src/scss/_buttons.scss, so nothing was trimmed for it; list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.
  ```

[Configuration](configuration.md#a-sass-less-or-stylus-stylesheet) lists what holds on every route.

## A preset's own stylesheet

A preset can also deliver a stylesheet of its own, which replaces nothing: `@codenhub/icons` writes the rules of the icons a project uses as the module `virtual:icons.css`, and leaves the `@codenhub/icons` import as the base rules. The plugin links such a module from every HTML page Vite serves or builds:

- **In dev**, as a `<script type="module">` in the `<head>`, which Vite updates in place when the CSS changes.
- **In a build**, as a `<link rel="stylesheet">` to a CSS file the build emits, such as `assets/icons-<hash>.css`. A link rather than an inline `<style>` keeps it loading under a Content Security Policy that refuses inline styles.

A build with no HTML page, such as a library or a framework that writes its own HTML, gets no link. Import the module from your JavaScript entry instead, by the name the preset gives it:

```js
import "virtual:icons.css";
```

## Live update

The dev server follows every file the plugin read, with no reload by hand:

- **A file changed, created, or deleted** under the root is read again. When the set of classes in the project changed, the trimmed copies whose bytes change are rewritten, and Vite updates them in place. A change that names the same classes sends no update of its own.
- **An HTML file** has no module to update, so Vite reloads the page, and the reloaded page gets the new stylesheet.
- **A `.gitignore`** created, changed, or deleted changes which files are read, so the whole root is read again. One above the root is followed only when it existed when Vite started.
- **A file outside the root** that `content` names is followed too, as is a new file created in a folder a `content` entry reads from, except under `node_modules`, which Vite's watcher leaves out.
- **A stylesheet that cannot be written** shows its error on the page and in the terminal, and is written on the next change.

A `css(file)` stylesheet is read again when it changes. When the edit changes the classes the stylesheet defines, the plugin looks for them in the words it already read from each file, so it reads no other file again but a stylesheet of the project that uses `@compose`. An edit to it shows up live, as an edit to the files that name its classes does.

The plugin [warns about an unclosed block](troubleshooting.md#a-block-is-never-closed) through Vite's logger when it reads a `css(file)` stylesheet, including when you edit it.

After a build, the plugin logs how much of each `css(file)` stylesheet it kept, once however many environments the build has, through Vite's logger: `frisket/vite: src/site.css: kept 5210 of 48900 bytes, 89% trimmed`. Both sizes are measured as on the [command](command.md): in bytes of the stylesheet as its file lays it out, or as your build compiles it, each [`@compose`](composing.md) expanded, before its paths are rewritten for the copy and before Vite minifies it. The first is the trimmed copy, and the second the whole stylesheet, so the share is what the trim removed, and the command gives the same line for the same stylesheet. Only a stylesheet an import reached gets a line; one no import reached gets [the warning above](#when-no-import-reaches-a-listed-stylesheet) instead. The dev server logs no sizes, since it trims again on every change.

A stylesheet that composes from a `css(file)` stylesheet updates too when you edit the stylesheet it composes from: change `.btn` in `vendor/kit.css`, and `src/app.css`, whose `.btn-save` composes `btn`, gets the new rules, with no restart.

## Catching what a script adds

A class a script adds while the page runs, such as the `show` Bootstrap's script puts on an open dropdown, is written in none of your files, so the trim drops its rule and the dropdown never opens. In `vite dev`, the plugin watches each page for that: when an element matches a selector the trim removed, the terminal says so, the first time you open the dropdown. That beats hearing about it from a user after the deploy.

```text
frisket/vite: .dropdown-menu.show (bootstrap.css) matched an element at /docs; add to keep: [".show"]
```

Add what it names to [`keep`](configuration.md#keep) and the rule comes back, in dev and in the build. The page's console shows the same line.

- **It covers what the trim removes from a `css(file)` stylesheet.** A package's preset that generates its CSS, such as `@codenhub/styles`, writes a rule only for a class it finds, so it removes nothing to report.
- **It reports and changes nothing.** The rule stays dropped until `keep` names it, so the page in dev looks like the page a build ships.
- **Each selector is reported once** while the server runs, from the first page that matches it; a page loaded after that no longer tests it. When one plugin serves two servers, as in Nuxt, that holds across both. A selector the browser cannot test is reported as a match, with the reason, rather than skipped.
- **It tests the page when it loads and whenever an element is added or an attribute changes**, so it also catches HTML a component in `node_modules` or a CMS puts on the page.
- **It sees only what you do.** A menu no one opens in a session is never tested; [`frisket check`](command.md#checking-the-built-pages) on the built pages and the [CSS frameworks](frameworks/index.md) pages cover the rest.
- **A build ships none of it**, and neither does `vite preview`. In dev it adds one module, holding the removed selectors: about 2.7 MB for all of Bootstrap, served from your machine.
- **Every dev page loads it**, through each stylesheet Vite serves and through Vite's own client, `/@vite/client`. So a framework that writes its own HTML and inlines its stylesheets, as Astro does, still gets it.

When Vite forwards the page's console to the terminal, as Vite 8 does when it detects an AI agent, it prints the page's line and the plugin prints none of its own.

`frisket(config, { guard: false })` turns it off.

### `vite build --watch`

A watching build follows every file the plugin read, so changing or deleting one rebuilds with the new classes, even a file no module imports, such as a template. A file created under the root while the build runs is read at the next rebuild, but creating it does not start one: save any file the build follows, or restart. Each rebuild reads again only a file created, or one whose size or times changed, since the build before. One change starts one rebuild: the plugin adds the folder it writes its copies to, inside Vite's cache folder, to `build.watch.exclude`, since it writes them before the build that reads them.

### `vite preview`

`vite preview` serves a finished build, so the plugin reads and writes nothing there. On Vite 5.0.x, which does not tell plugins about preview, it still reads the project and writes its files, harmlessly; 5.1.0 and newer skip it.

## The cache folder

The trimmed copies live in `frisket/` inside Vite's cache folder, `node_modules/.vite` by default, in a subfolder per configuration, so two configurations of one project never share a file. Each file is rewritten only when its bytes change, so two servers on one project do not rewrite each other's. A cache deleted while the server runs is written again on the next change.

You never import from it, commit it, or clean it by hand; most days you can forget it exists. If Vite's cache folder is read-only, as on some CI runners, set Vite's `cacheDir` to a folder the build can write to.

## Errors

Every error starts with `frisket/vite:`, so you can tell which plugin stopped the build. Vite prints it and stops the build or the server's start. An error, a warning, and the report name a file or folder with `/` between its folders, on Windows too, such as `src/app.css`.

- `frisket/vite: this plugin needs Node.js 24 or newer; this is Node.js 18.20.4.` — thrown when your Vite config calls `frisket()`. Upgrade Node.js.
- `frisket/vite: guard must be true or false, as in frisket(config, { guard: false }); it is "false".` and `frisket/vite: the second argument must be an object, as in frisket(config, { guard: false }).`
- `frisket/vite: no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/app; write one that lists the stylesheets, or pass frisket({ stylesheets: [...] }).` — `frisket()` was called with no configuration, and the folder Vite runs from has no config file. Run Vite from the project root, or pass the configuration.
- `frisket/vite: cannot load frisket.config.mjs: it awaits at its top level, so pass its config to the plugin instead` — import the file in your Vite config and pass what it exports, as in [Setup](#setup). Any other reason the file cannot load follows `cannot load frisket.config.mjs:` in Node.js's words.
- `frisket/vite: frisket.config.mjs exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, or pass frisket({ stylesheets: [...] }).` — a [list of configs](configuration.md#several-stylesheets) is for the command. Pass the plugin one of them, such as `frisket(configs[0])`, or one config that lists every stylesheet the build imports.
- `frisket/vite: the configuration: unknown key "keeps"; did you mean "keep"?` — a key the configuration does not hold, usually misspelled; when none is close, the message lists the keys it holds. `guard` is not one of them: pass it in the second argument, such as `frisket(config, { guard: false })`.
- `frisket/vite: the configuration: preset 1 is not a preset; it needs a name, a delivery, and rules.` — usually a package's preset function listed without calling it, such as `presets: [styles]` for `presets: [styles()]`.
- `frisket/vite: the configuration: preset 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — a preset written without a [`delivery`](writing-a-preset.md#delivery).
- `frisket/vite: the configuration: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — a `keep` entry that is a whole selector, or an attribute with a value. Write each name on its own.
- `frisket/vite: content must be an array of paths or globs, as in content: ["../shared/**/*.html"].` and `frisket/vite: content holds an empty entry; remove it or name a path or glob.`
- `frisket/vite: content "../shared/**/*.htm" matches no file in /home/me/app; check the path, which is read from the Vite root.` — or a likelier cause when it can tell: a folder, a wildcard into `node_modules`, or a `[` in a name. [Troubleshooting](troubleshooting.md#a-content-entry-matches-no-file) has the fixes.
- `frisket/vite: cannot read "src/secret.txt" (EACCES); fix its permissions or add it to .gitignore.` — for a `content` file, the advice is to remove it from `content`; for an unreadable `.gitignore`, to remove it.
- `frisket/vite: cannot write to "/home/me/app/node_modules/.vite/frisket/…": permission denied (EACCES); fix that, or set cacheDir to a folder you can write to.`
- `frisket/vite: a file changed before the plugin read the project; restart Vite.` — a change arrived before startup finished. Restart.
- `frisket/vite: src/app.css:4: no preset or stylesheet composes "btn"` — a `@compose` the plugin cannot expand. [Composing classes](composing.md#errors) lists each message.
- `frisket/vite: src/app.css:1001: nests more than 1000 levels deep` — a stylesheet nested past 1,000 levels, or a selector past 1,000 parentheses. See [A stylesheet nests too deep](troubleshooting.md#a-stylesheet-nests-too-deep).
- `frisket/vite: src/app.css: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out` — with `report`, or the guard on the dev server, selector lists nested in one another multiply the length of a removed selector written out with its parents. See [A nested selector is too long](troubleshooting.md#a-nested-selector-is-too-long).

A preset that fails is named in the message, as described in [The command](command.md#errors).

## Next

[PostCSS plugin](postcss.md) does the same for a build that runs PostCSS without Vite. If you use Vite, skip to [Writing a preset](writing-a-preset.md) or [Troubleshooting](troubleshooting.md).

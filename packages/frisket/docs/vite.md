---
title: Vite plugin
description: Setup, how imports are replaced, a source's own stylesheet, live update, catching what a script adds, vite build --watch, and the plugin's errors.
order: 4
---

# Vite plugin

`frisket/vite` runs the build inside Vite. It reads every file under the Vite root when Vite starts, swaps each stylesheet a source replaces for its trimmed copy, and rewrites that copy as you edit, so a class you add to a component has its rule on the page before you look up from the keyboard.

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

`frisket(config)` takes the same object a [config file](configuration.md) exports, imported as above or written inline. `content` is optional here: the plugin reads the whole project already, and `content` adds files outside the Vite root, each entry read relative to that root.

Then import your stylesheets exactly as you did before. Nothing in your code changes:

```js
// src/main.js
import "./vendor/widgets.css";
```

With `css("./src/vendor/widgets.css")` among the sources, that import now loads the trimmed copy. `frisket` and `vite` both have to be installed in the project; `vite` 5.0.0 or newer works, on Node.js 24 or newer.

A second argument holds what only the Vite plugin reads. Today that is `guard`, which [catches what a script adds](#catching-what-a-script-adds) in `vite dev`, on unless you pass `frisket(config, { guard: false })`.

## How an import is replaced

A source that replaces imports, as `css(file)` and `@codenhub/styles` do, lists the imports it replaces. For each one, the plugin writes the trimmed CSS to a file in its cache folder and points the import at it through `resolve.alias`, so every route Vite resolves an import by reaches it: an `import` in JavaScript, an `@import` in CSS, and a Sass `@use`.

- **A package's import** is matched by its exact name. `@codenhub/styles` is replaced and `@codenhub/styles/tw` is not, unless the source lists it too. A query, as in `@codenhub/styles?inline`, is kept.
- **A file's import** is matched by the file it reaches, resolved from the importing module. `./vendor/widgets.css` from `src/main.js` and `../vendor/widgets.css` from `src/app/app.css` both reach the trimmed copy, while another file named `widgets.css` elsewhere is left whole.

The trimmed copy's relative `@import` and `url()` paths are rewritten to reach the same files from the cache folder, so its fonts and images still resolve and Vite still bundles them.

### Source maps in development

Enable CSS source maps in Vite with `dev: { sourcemap: { css: true } }` on Vite 8.4 and later, or `css: { devSourcemap: true }` on earlier versions. With `css("./src/widgets.css")`, clicking a rule in DevTools opens its original line in `src/widgets.css`, even when trimming removed rules above it. A rule produced by `@compose` points to the rule that asked for it.

The map includes the original stylesheet, including the rules trimmed away. Sources that generate CSS from code have no original stylesheet to map. Vite's production build does not emit a map for the extracted CSS, even with `build.sourcemap` enabled.

### Your own alias wins

When your `resolve.alias` already maps a package import a source would replace, the plugin keeps your alias and leaves that import alone. It warns once when Vite starts, and the build goes on with the untrimmed stylesheet:

```text
frisket/vite: resolve.alias already maps "@codenhub/styles", so that import keeps your alias and is not replaced; remove the alias to replace it.
```

An alias for a longer name, such as `@codenhub/styles-extra`, does not count. The other imports the source lists are still replaced.

### A Sass `pkg:` URL is not replaced

Sass's own package importer resolves `@use "pkg:@codenhub/styles"` without asking Vite, so the alias never sees it and the whole stylesheet ships, without a warning. Write `@use "@codenhub/styles"` instead, which Vite resolves.

## A source's own stylesheet

A source can also deliver a stylesheet of its own, which replaces nothing: `@codenhub/icons` writes the rules of the icons a project uses as the module `virtual:icons.css`, and leaves the `@codenhub/icons` import as the base rules. The plugin links such a module from every HTML page Vite serves or builds:

- **In dev**, as a `<script type="module">` in the `<head>`, which Vite updates in place when the CSS changes.
- **In a build**, as a `<link rel="stylesheet">` to a CSS file the build emits, such as `assets/icons-<hash>.css`. A link rather than an inline `<style>` keeps it loading under a Content Security Policy that refuses inline styles.

A build with no HTML page, such as a library or a framework that writes its own HTML, gets no link. Import the module from your JavaScript entry instead, by the name the source gives it:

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

A `css(file)` source reads its stylesheet again when it changes, and the plugin then reads the project again, since the stylesheet decides which words are classes. An edit to it shows up live, as an edit to the files that name its classes does.

The plugin [warns about an unclosed block](troubleshooting.md#a-block-is-never-closed) through Vite's logger when it reads a `css(file)` stylesheet, including when you edit it.

After a build, the plugin logs how much of each `css(file)` stylesheet it kept, once however many environments the build has, through Vite's logger: `frisket/vite: src/site.css: kept 5210 of 48900 bytes, 89% trimmed`. The sizes are before Vite minifies, as [the command](command.md) prints them. The dev server logs no sizes, since it trims again on every change.

## Catching what a script adds

A class a script adds while the page runs, such as the `show` Bootstrap's script puts on an open dropdown, is written in none of your files, so the trim drops its rule and the dropdown never opens. In `vite dev`, the plugin watches each page for that: when an element matches a selector the trim removed, the terminal says so, the first time you open the dropdown.

```text
frisket/vite: .dropdown-menu.show (bootstrap.css) matched an element at /docs; add to keep: [".show"]
```

Add what it names to [`keep`](configuration.md#keep) and the rule comes back, in dev and in the build. The page's console shows the same line.

- **It covers what the trim removes from a `css(file)` stylesheet.** A package source that generates its CSS, such as `@codenhub/styles`, writes a rule only for a class it finds, so it removes nothing to report.
- **It reports and changes nothing.** The rule stays dropped until `keep` names it, so the page in dev looks like the page a build ships.
- **Each selector is reported once** while the server runs, from the first page that matches it; a page loaded after that no longer tests it. A selector the browser cannot test is reported as a match, with the reason, rather than skipped.
- **It tests the page when it loads and whenever an element is added or an attribute changes**, so it also catches HTML a component in `node_modules` or a CMS puts on the page.
- **It sees only what you do.** A menu no one opens in a session is never tested; [`frisket check`](command.md#checking-the-built-pages) on the built pages and the [CSS frameworks](frameworks/index.md) pages cover the rest.
- **A build ships none of it**, and neither does `vite preview`. In dev it adds one module, holding the removed selectors: a few hundred kilobytes for all of Bootstrap.

When Vite forwards the page's console to the terminal, as Vite 8 does when it detects an AI agent, it prints the page's line and the plugin prints none of its own.

`frisket(config, { guard: false })` turns it off.

### `vite build --watch`

A watching build follows every file the plugin read, so changing or deleting one rebuilds with the new classes, even a file no module imports, such as a template. A file created under the root while the build runs is read at the next rebuild, but creating it does not start one: save any file the build follows, or restart.

### `vite preview`

`vite preview` serves a finished build, so the plugin reads and writes nothing there. On Vite 5.0.x, which does not tell plugins about preview, it still reads the project and writes its files, harmlessly; 5.1.0 and newer skip it.

## The cache folder

The trimmed copies live in `frisket/` inside Vite's cache folder, `node_modules/.vite` by default, in a subfolder per configuration, so two configurations of one project never share a file. Each file is rewritten only when its bytes change, so two servers on one project do not rewrite each other's. A cache deleted while the server runs is written again on the next change.

You never import from it, commit it, or clean it by hand. If Vite's cache folder is read-only, as on some CI runners, set Vite's `cacheDir` to a folder the build can write to.

## Errors

Every error starts with `frisket/vite:`, so you can tell which plugin stopped the build. Vite prints it and stops the build or the server's start.

- `frisket/vite: this plugin needs Node.js 24 or newer; this is Node.js 18.20.4.` — thrown when your Vite config calls `frisket()`. Upgrade Node.js.
- `frisket/vite: guard must be true or false, as in frisket(config, { guard: false }); it is "false".` and `frisket/vite: the second argument must be an object, as in frisket(config, { guard: false }).`
- `frisket/vite: the configuration lists no sources; pass frisket({ sources: [...] }), as in sources: [css("./app.css")].`
- `frisket/vite: the configuration: source 1 is not a source; it needs a name, isClass, and css.` — usually a package's source function listed without calling it.
- `frisket/vite: the configuration: source 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — a source written without a [`delivery`](writing-a-source.md#delivery).
- `frisket/vite: the configuration: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — a `keep` entry that is a whole selector, or an attribute with a value. Write each name on its own.
- `frisket/vite: content must be an array of paths or globs, as in content: ["../shared/**/*.html"].` and `frisket/vite: content holds an empty entry; remove it or name a path or glob.`
- `frisket/vite: content "../shared/**/*.htm" matches no file in /home/me/app; check the path, which is read from the Vite root.` — or a likelier cause when it can tell: a folder, a wildcard into `node_modules`, or a `[` in a name. [Troubleshooting](troubleshooting.md#a-content-entry-matches-no-file) has the fixes.
- `frisket/vite: cannot read "src/secret.txt" (EACCES); fix its permissions or add it to .gitignore.` — for a `content` file, the advice is to remove it from `content`; for an unreadable `.gitignore`, to remove it.
- `frisket/vite: cannot write to "/home/me/app/node_modules/.vite/frisket/…": permission denied (EACCES); fix that, or set cacheDir to a folder you can write to.`
- `frisket/vite: a file changed before the plugin read the project; restart Vite.` — a change arrived before startup finished. Restart.
- `frisket/vite: src/app.css:4: no source composes "btn"` — a `@compose` the plugin cannot expand. [Composing classes](composing.md#errors) lists each message.

A source that fails is named in the message, as described in [The command](command.md#errors).

## Next

[PostCSS plugin](postcss.md) does the same for a build that runs PostCSS without Vite. If you use Vite, skip to [Writing a source](writing-a-source.md) or [Troubleshooting](troubleshooting.md).

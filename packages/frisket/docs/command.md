---
title: The command
description: Build a trimmed stylesheet with frisket build, its options, what it writes, how it watches, and each error it can stop with.
order: 4
---

# The command

`frisket build` reads the whole project, trims the stylesheets you name or list in your [configuration](configuration.md), adds the CSS its presets write for the classes it found, and writes one stylesheet:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

It is for a project with no bundler to plug into: a Django, Rails, or plain static site that serves a stylesheet from a folder. Run it before you deploy, or from a `package.json` script. This page covers `frisket build`, its options, what it writes, and each error it can stop with. Its two companions, `frisket why` and `frisket check`, have [a page of their own](why-and-check.md).

On success it prints the output's full path and size on one line, such as `/home/me/shop/static/app.css 10163 bytes`, and exits with `0`. With a [report](configuration.md#report), a second line gives its path and what was removed, such as `/home/me/shop/frisket-report.json: Dropped 2879 selectors, 143 custom properties and 5 @keyframes rules.`

Then each plain stylesheet gets a line saying how much of it the trim kept, named from the folder the command runs in, such as `node_modules/bootstrap/dist/css/bootstrap.css: kept 12326 of 280620 bytes, 95% trimmed`.

- Both sizes are in bytes of the stylesheet as its file lays it out, each [`@compose`](composing.md) expanded, before its relative paths are rewritten and before it is minified. So the Vite plugin and [`frisket/browser`](api.md#frisketbrowser) give the same sizes for the same stylesheet.
- The first is what the trim kept, after [`dropUnreferenced`](configuration.md#dropunreferenced), and the second is the whole stylesheet. The share is what the trim removed, not what the minifier saved, and it never reads below `0%`.
- The output line before it gives the size of the file written.
- A preset prints no such line, since it generates its CSS and has no original to compare with.

A stylesheet named on the command line is listed too, trimmed after the configuration's `stylesheets`, as `css(file)` would be. With one named, the configuration is optional.

A stylesheet both named on the command line and listed in the config is trimmed once, at its place in the config, however each spells its path.

The options can live in the [configuration](configuration.md#output) instead, such as `content` and `output`, which leaves the command bare:

```json
{
  "scripts": {
    "build:css": "frisket build"
  }
}
```

Inside a script, `frisket` is on the path already. Outside one, `npx frisket` runs the copy installed in the project. What you type is read from the folder it runs in: `--config`, each stylesheet argument, `--content`, `--output`, `--report`, and `--pages`. A path in the config file, `css(file)`'s included, is read from the file's folder instead, as [Relative paths](configuration.md#relative-paths) says, so `frisket --config web/frisket.config.mjs` builds the same stylesheet from any folder. With no `--content`, the command reads the files of the folder it runs in, so run it from the project root.

`--content` is optional too. The command reads every file in the folder it runs in, as the plugins do, less what `.gitignore` excludes, `node_modules`, stylesheets, binaries, and its own output and report, and the files `--content` and `content` name besides. [The routes read different files](finding-classes.md#the-command) has the rules. When the project holds pages this stylesheet never serves, pass `--no-scan`, or set [`scan: false`](configuration.md#scan) in the configuration, and the command reads only the files you name:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css --no-scan --content "templates/**/*.html" -o static/app.css
```

With no `stylesheets` or `presets` in the configuration, or no configuration, add `--bundle` and the stylesheets of your project it imports are trimmed too, each where its import was, while a package's is written whole ([With no stylesheets or presets](configuration.md#with-no-stylesheets-or-presets)):

```sh
npx frisket build src/app.css --bundle -o static/app.css
```

With no stylesheet named either, the command looks in your pages: each `<link rel="stylesheet">` whose `href` is a written-out path to a `.css` file of your project. It builds each one it finds on its own, into the folder `-o` names, at its path in the project, so a page served from that folder finds it by the same `href`:

```sh
npx frisket build --bundle -o dist
```

With `index.html` linking `css/site.css`, that writes `dist/css/site.css`.

- A page is a file the command reads as markup: HTML, the [templates](finding-classes.md#html-templates), Vue, Svelte, and Astro.
- An `href` that starts with `/` is read from the folder the command runs in, and its query, such as `?v=3`, is dropped.
- An `href` with a scheme, such as `https:`, or with template code, such as Django's `{% static 'app.css' %}`, names no file, so name that stylesheet instead.
- A package's stylesheet is passed over, as with no stylesheets listed, and so is one inside the output folder.
- When no page links one, the command stops and asks for the stylesheet rather than guess. When every one they link lies inside the output folder, it stops and says so.

An argument is taken for a stylesheet only when it ends in `.css`, so a `--content` glob your shell expanded still fails, as [Errors](#errors) shows.

## Why a rule stayed or went

`frisket why .dropdown-menu` names the file that showed a class, and what happened to each rule that names it. It takes the same inputs as `build`, and writes nothing. [`frisket why`](why-and-check.md#frisket-why) shows its answers and how to read them.

## Options

| Option                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--content <glob>`      | A file or glob to read for classes, added to the configuration's `content`. Repeat it for more: `--content "templates/**/*.html" --content "app/**/*.py"`. One that starts with `!` leaves files out, such as `--content '!**/*.test.*'`. There is no short form: `-c` names the config file in other tools, so it is refused ([Leaving files out](configuration.md#leaving-files-out)). The command reads the project besides, unless `--no-scan` is given. |
| `--no-scan`             | Read only the files `--content` and the configuration's `content` name, not the rest of the project, as [`scan: false`](configuration.md#scan) in each config does.                                                                                                                                                                                                                                                                                          |
| `--keep <name>`         | A name to keep though no file shows it, added to the configuration's [`keep`](configuration.md#keep) and written as an entry there is: `table`, `.show`, `#app`, `[data-theme]`, or `--brand`, with `" *"` after it or braces for several, such as `--keep ".col-{1..12}"`. Repeat it for more: `--keep .show --keep .fade`. A regular expression goes in the configuration, since the shell hands `frisket` only text.                                      |
| `--pages <glob>`        | Built HTML to check, for each config that names no `pages`. [`check`](why-and-check.md#frisket-check) needs one of the two, and `build` refuses it. Checked pages are excluded from the project scan and from `--content`; repeat it for more globs.                                                                                                                                                                                                         |
| `-o`, `--output <file>` | The stylesheet to write, in place of the configuration's `output`, or the folder to write the stylesheets your pages link to. `build` requires one of the two. Missing parent folders are created.                                                                                                                                                                                                                                                           |
| `--bundle`              | Write each file an `@import` reaches in its place, as the configuration's [`bundle`](configuration.md#bundle) does, for every config.                                                                                                                                                                                                                                                                                                                        |
| `--config <file>`       | The config file to read. By default, the first of `frisket.config.js`, `.mjs`, `.ts`, and `.mts` in the current folder.                                                                                                                                                                                                                                                                                                                                      |
| `--report <file>`       | Also write what was removed, and why, as JSON, in place of the configuration's [`report`](configuration.md#report).                                                                                                                                                                                                                                                                                                                                          |
| `--json`                | For `why` and `check`, write the answer as one JSON document on standard output, and nothing else there. [`--json`](why-and-check.md#--json) gives its shape.                                                                                                                                                                                                                                                                                                |
| `--source-map`          | Also write a source map beside the output, as `<output>.map`, as the configuration's [`sourceMap`](configuration.md#sourcemap) does.                                                                                                                                                                                                                                                                                                                         |
| `--no-minify`           | Write one declaration to a line, for reading the output, rather than minify it.                                                                                                                                                                                                                                                                                                                                                                              |
| `--watch`               | Build again each time a file it read changes, until `Ctrl+C`. See [Watching](#watching).                                                                                                                                                                                                                                                                                                                                                                     |
| `--help`                | Print the usage and exit.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `--version`             | Print the installed version of `frisket` and exit.                                                                                                                                                                                                                                                                                                                                                                                                           |

**Quote every glob.** Unquoted, your shell expands `templates/**/*.html` into a list of files before `frisket` sees it, and the command stops at the second one with `unexpected argument`. Quoted, `frisket` expands it itself, the same way on every shell and system.

A value that starts with a dash needs `=`: `--output=-draft.css`, or `--keep=--brand` for a custom property. Without it, `frisket` reads `-draft.css` as an option and says the value is missing.

With a config file that exports [a list of configs](configuration.md#several-stylesheets), `build` writes each config's stylesheet in turn, printing its lines before the next config's. `--content`, `--keep`, `--bundle`, `--no-minify`, and `--watch` apply to every config. `--output`, `--report`, and a stylesheet named after `build` are refused, since none of them says which config it is for.

Rerun `build` after your templates change, or run it with [`--watch`](#watching) during development.

## Checking the built pages

`frisket check --pages "dist/**/*.html"` tests every selector the trim removed against the HTML your site built, and exits with `1` when one matches, so CI can stop the deploy. [`frisket check`](why-and-check.md#frisket-check) shows its output and what it tests.

## What it writes

The output holds, in order:

1. **The head comment `/*! frisket */`.** It marks the file as one this command wrote, so a later build may replace it, and so no route reads it back for classes. The `!` keeps a minifier from removing it.
2. **Each preset's and stylesheet's CSS**: the presets in the order `presets` lists them, then the stylesheets in the order `stylesheets` lists them.

A stylesheet or preset that a listed stylesheet imports is written where that `@import` was, as the plugins place it. Where two imports reach it, it goes at the last, as a browser lets the later copy win; [`bundle`](configuration.md#bundle) gives the details. A listed stylesheet is trimmed and written inside the blocks its import's conditions name, such as `@layer vendor { … }` for `@import "./vendor.css" layer(vendor)`. A preset is written as it writes its CSS.

So `@import "./vendor.css"` or `@import "bootstrap"` in your `app.css`, with or without webpack's `~`, Parcel's `npm:`, or Sass's `pkg:` before the package's name, loads no second, untrimmed copy. And `@import "@codenhub/styles"` does not ship to a browser that would go looking for it at `/@codenhub/styles` and find a 404. With [`bundle`](configuration.md#bundle), every other `@import` that reaches a file goes the same way, the file written whole when `stylesheets` does not list it, so only an import of a URL is left.

An `@import` that stays, such as one of a URL, in a stylesheet that only presets' rules come before, moves to the top of the output, since a browser ignores an `@import` after a rule. It lands after the presets' `@charset`, leading `@layer` statements, and imports, with its conditions. One with `layer(…)` gets an `@layer` statement above it naming the layers the rules above it declared, in their order.

With [`sourceMap`](configuration.md#sourcemap) or `--source-map`, the output ends with `/*# sourceMappingURL=app.css.map */`, naming the map it writes beside it, from each rule to its line in the stylesheet it came from.

The command writes nothing else, and no cascade layer order of its own, so trimming a stylesheet leaves its layers as it ordered them. A preset that writes into layers states their order in its own CSS, as `@codenhub/styles` and `@codenhub/icons` do.

With [`bundle`](configuration.md#bundle), it also copies each file a kept rule names in a `url()` or an `image-set()`, a font or an icon, to `assets/` beside the output, and points the path at the copy. `url(../node_modules/kit/icons.svg#home)` becomes `url(./assets/icons-1a2b3c4d.svg#home)`, named by what the file holds, so a changed file gets a new name.

- The copies go first, so one that fails leaves the last stylesheet in place.
- A copy never replaces a file there that holds other bytes.
- A `url()` that reaches no file stays as written, with a line on stderr.
- A path inside a comment is neither copied nor rewritten.

A package's stylesheet, one in `node_modules`, may name in an `@import` or a `url()` only files in its own package. An `@import` of a package by its name reaches only a file in that package, and the bundle imports only `.css` files. A rule [`@compose`](composing.md) copies out of a package's stylesheet into yours keeps that limit: each `url()` in it may name only files in that package. Anything else fails the build before it writes anything, naming the stylesheet and the `@import` or `url()`, and for a copied rule the package's stylesheet too.

The command minifies the whole file with [Lightning CSS](https://lightningcss.dev) when your project has installed it:

```sh
npm install -D lightningcss
```

`frisket` lists it as an optional peer rather than a dependency, so a project that builds through Vite or PostCSS, which minify on their own, never installs its native binary. Without it, the command writes each preset's and stylesheet's CSS as it comes, and says so on stderr on every build, still exiting with `0`:

```text
frisket: the stylesheet is not minified, since lightningcss is not installed; add it to the project's dev dependencies to minify it.
```

A stylesheet Lightning CSS cannot parse fails the build with its error. To see what was kept, use `--no-minify`. It leaves Lightning CSS out and writes one declaration per line, such as `color: red;`. It preserves the spacing after a custom property's colon, because that space can be the value. It also indents blocks inside at-rules, so you can read each step of an animation.

```css
@keyframes fade {
  to {
    opacity: 0;
  }
}
```

A `css(file)` stylesheet's relative paths are rewritten to reach the same files from the output, as [Configuration](configuration.md#where-its-css-goes) explains.

If a block in that stylesheet is [still open at the end of the file](troubleshooting.md#a-block-is-never-closed), the command closes it there and prints the file and line of the opening brace on stderr. This notice also appears with `--no-minify`.

The file is written to a temporary file beside the output and then renamed over it. A build that fails halfway, on a full disk say, leaves the previous stylesheet whole rather than a truncated one your deploy would ship. Outside Windows, the new file keeps the old one's permissions.

## Watching

`frisket build --watch` builds, then builds again each time a file the build read changes: a `content` file, a `css(file)` stylesheet or one named on the command line, a file the [bundle](configuration.md#bundle) wrote in or copied, or a new file a `content` glob matches. Run it beside your framework's own server during development, in a second terminal:

```sh
frisket build --watch
```

To start both from one npm script on any system, use a runner such as [`concurrently`](https://www.npmjs.com/package/concurrently). A shell's `&` runs them one after the other in Windows' `cmd.exe`.

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"python manage.py runserver\""
  }
}
```

- It prints the output line after each build, and waits for changes to settle for a moment first, so saving several files builds once.
- After each build again, a line says when it started, by your clock, how long it took, and what changed, such as `14:02:37 built again in 182 ms, after templates/index.html changed.` For several files it gives their number, such as `after 3 files changed.`, and for a build that fails it says `failed to build again`.
- Each build after the first reads again only the files created, or whose size or times changed, since the build before. A file changed in the two seconds before a build read it is read once more on the next, since a filesystem's clock may not show a second edit that quick.
- A build that fails prints its error and keeps watching, leaving the last stylesheet it wrote in place. Fix the file and it builds again. Only a failure in the first build exits, with `2`.
- It loads the config once. When the config file changes, it prints `frisket: frisket.config.mjs changed; restart the command to use it.` and keeps building with the config it loaded.
- It never builds again for its own output, its source map, its report, or the copies the bundle writes to `assets/`, even inside a folder it watches.
- When a folder it watches is deleted, it builds again, then watches from the nearest folder that still exists, so the folder is seen again when it comes back. It leaves out a folder inside it that you cannot read, such as a database container's that `.gitignore` lists, until you can. Any other folder it cannot watch stops it, with [an error](#errors) that names the folder, and `2`.
- With [a list of configs](configuration.md#several-stylesheets), each config watches its own folders, and a change builds again only the configs that read that folder, one at a time.
- With the stylesheets your pages link, it builds again those the first build found, each into its own file. A link you add while it watches is followed when you start it again.
- `Ctrl+C` ends it, with `0`.

It watches the folder each `content` entry starts from, such as `templates` for `templates/**/*.html`, with every folder in it. With `bundle`, it also watches the folder of each file the last build bundled or copied, a package's in `node_modules` included, so a file you start importing is watched from the build that reaches it. An entry from the project root, such as `**/*.html`, watches the whole project, `node_modules` included; name the folders your templates live in instead. Unless `scan` is off, it also watches the folder it runs in, and builds again only for a file the build reads, so a change in `node_modules` or in a folder `.gitignore` excludes builds nothing.

## Linking the stylesheet

The command writes the stylesheet and leaves your pages alone: link it once, from the layout every page extends, by the path your server serves it at. Write it where your framework already serves static files, so the framework's own tag finds it and adds its cache-busting fingerprint:

| Project                       | `output`                    | The link                                                    |
| ----------------------------- | --------------------------- | ----------------------------------------------------------- |
| Plain HTML                    | `static/app.css`            | `<link rel="stylesheet" href="/static/app.css">`            |
| Django                        | `static/app.css`            | `<link rel="stylesheet" href="{% static 'app.css' %}">`     |
| Rails, Propshaft or Sprockets | `app/assets/builds/app.css` | `<%= stylesheet_link_tag "app" %>`                          |
| Laravel                       | `public/css/app.css`        | `<link rel="stylesheet" href="{{ asset('css/app.css') }}">` |

Django finds `static/app.css` when `static` is in `STATICFILES_DIRS` or is an app's own `static` folder, and the template needs `{% load static %}`. The layout that holds the link is a template like any other, so the command reads it too.

The command does not write the link into your pages itself. It cannot know the tag a framework's template wants, and it never changes a file it did not write. Your templates stay yours.

## When it refuses to overwrite

The command replaces only a file that holds nothing to lose, since the output is replaced whole and every build tool is eventually handed the wrong output path:

- a file it wrote, starting with `/*! frisket */`;
- an empty file, or one of whitespace alone.

Anything else is refused with `--output static/app.css holds something this command did not write; move it or name another file.` That protects a template or a hand-written stylesheet named as the output by mistake. Another tool's build is refused too, such as the old output of `chs build` from `@codenhub/styles` or `chi build` from `@codenhub/icons`: delete or move it once, and `frisket build` owns the path from then on.

A folder, a pipe, a socket, or a device at the output path is refused as well, and so is an output that is also one of the `--content` files.

With [`sourceMap`](configuration.md#sourcemap), the map beside the output is checked the same way before anything is written: a map this command wrote, or an empty file, is replaced, and anything else, such as a map Sass wrote there, is refused with `static/app.css.map holds something this command did not write; move it or name another --output.`

## From code: `build()`

`build()`, exported from `frisket`, runs the same build from a script of your own and returns the stylesheet with its report instead of writing it. [`build()` and `frisket/browser`](api.md#build) covers its options and what it returns.

### In the browser: `frisket/browser`

`frisket/browser` runs the same build in a page with no Node.js, from text alone. [`frisket/browser`](api.md#frisketbrowser) covers what it takes and refuses.

## Exit codes

| Code | When                                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------- |
| `0`  | The command did what it was asked. `why` exits with `0` whatever the answer, and `check` when no removed selector matches. |
| `1`  | `check` found a removed selector that matches an element on a page.                                                        |
| `2`  | A usage, config, or file error, from `build`, `why`, or `check`. It prints one line, as [Errors](#errors) lists.           |

A script or CI step can tell a page that needs a look, `1`, from a command that did not run, `2`.

## Errors

Every failure prints one line to standard error, starting with `frisket:`, and exits with `2`. The build that failed writes nothing, but with [a list of configs](configuration.md#several-stylesheets), the configs before it have already written their files. Each message says what to do, and here is each one with its cause. A message, a notice, an output line, and the report name a file or folder with `/` between its folders, on Windows too, such as `src/app.css`.

**The command line**

- `missing command; run "frisket build --content <glob> --output <file>".` — give `build`, `why`, or `check`.
- `unknown command "watch"; use "build", "why" or "check".`
- `missing query; run "frisket why .card".` — give a name or quote a whole selector.
- `the query ".btn[" is not a name or a selector; write one name, as in .card, or quote a whole selector, as in ".nav .dropdown-menu".` — a bracket, parenthesis, or quote is left open, or the query holds `{`, `}`, or `;`.
- `--watch works only with build; run "frisket why" again after a change.`
- `missing --pages`, `--pages "dist/**/*.html" matches no file …`, or `pages "dist/**/*.html" matches no file …` — build the site first and name the HTML it wrote, with `--pages` or in the config's `pages`.
- `frisket check needs htmlparser2 and css-select` — run `npm install -D htmlparser2 css-select` in the project.
- `--output is for frisket build; check writes nothing.` — drop the option from the `check` command. `--pages is for frisket check` is the same mistake the other way round.
- `unexpected argument "templates/about.html"; quote each --content glob …` — an unquoted glob that your shell expanded. Quote it. An argument that ends in `.css` is read as a stylesheet instead.
- `unknown option "--minify"; run "frisket --help" for the options.`
- `option "--output" is missing its value; run "frisket --help" for the options.` — the option is last, or followed by another option. When the value itself starts with a dash, the message says to write `--output=<value>`.
- `--output is given more than once; name one stylesheet to write.` and the same for `--config`.
- `--keep "/^modal-/" is a pattern, which the command line cannot give; …` — name each class, with braces for several, such as `--keep ".modal-{open,backdrop}"`, or put the pattern in the config's `keep`. An entry that is not one name fails as in the config's `keep` below, starting `--keep: keep holds`.
- `missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.` — neither the command line nor the configuration names one. An `--output` of spaces counts as missing.
- `--output - would write a file named -; …` — the command writes no standard output. Name a file.
- `this command needs Node.js 24 or newer; this is Node.js 22.11.0.` — upgrade Node.js.

**The configuration**

- `no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/site; write one that lists the stylesheets, name it with --config, or name a stylesheet, as in frisket build app.css.` — you ran it from another folder, or have not written one yet.
- `--config build/frisket.mjs names no file in /home/me/site.`
- `cannot load frisket.config.mjs: …` — Node.js could not import it, followed by Node.js's reason: a syntax error, an import it cannot resolve, or ES module syntax in a `.js` file of a project without `"type": "module"`. Rename it `.mjs` for the last.
- `frisket.config.mjs exports no default object; export default { stylesheets: [...] }, or a list of them.`
- `frisket.config.mjs exports an empty list; export default [{ stylesheets: [...], output: "..." }, ...], one config for each stylesheet to write.`
- `frisket.config.mjs, config 2 is no object; export default [{ stylesheets: [...], output: "..." }, ...].`
- `frisket.config.mjs, config 2 has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".`
- `frisket.config.mjs, config 1 and config 2 both write static/site.css, as their output; give each its own output, or list their stylesheets in one config to write them as one.` — and `… as their report; give each file its own name.` for a shared `report`.
- `frisket.config.mjs exports a list of configs, so --output names no one config's file; set output in each config instead.` — and the same for `--report`. A stylesheet named on the command line reads `… so extra.css belongs to no one config; list it in the stylesheets of the config it is for.`
- Any other message from one config of a list starts with its label, such as `frisket.config.mjs, config 2: cannot read ./src/admin.css: ENOENT: …`.
- `frisket.config.mjs: unknown key "keeps"; did you mean "keep"?` — a key the configuration does not hold, usually misspelled. Rename it. When no key is close, the message lists the keys a config holds instead, such as `… unknown key "minify"; a config holds stylesheets, presets, content, scan, keep, languages, dropUnreferenced, report, output, bundle, sourceMap, and pages.`
- `frisket.config.mjs: sources was split in 0.8: list stylesheets in "stylesheets" and package presets such as styles() in "presets".` — a config written for 0.7. [Upgrading from 0.7](upgrading.md) shows the change.
- `frisket.config.mjs: unknown key "guard"; it is the Vite plugin's own option, so pass it as frisket(config, { guard: false }).`
- `frisket.config.mjs lists no stylesheets or presets, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.` — nothing names a stylesheet: not the configuration, the command line, or a page's link. With no configuration, it starts `no stylesheet is named`.
- `the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.` and `--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.` — the stylesheets your pages link are written each to its own file, so `-o` names a folder, and a report, which names one file, needs one stylesheet. A config of a list, which takes none from the command line, reads `frisket.config.mjs, config 2 lists no stylesheets or presets; export default [{ stylesheets: [...], output: "..." }, ...], as in stylesheets: ["./app.css"].`
- `the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.` — every stylesheet your pages link lies inside the folder `-o` names, and writing one there would replace the file it reads. Name a folder that holds none of them, such as `-o dist`.
- `frisket.config.mjs: preset 1 is not a preset; it needs a name and rules.` — usually a package's preset function listed without calling it, such as `styles` where `styles()` was meant.
- `frisket.config.mjs: preset 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — a 0.7 source with `isClass` needs a [`delivery`](writing-a-preset.md#delivery). A preset with `rules` can omit it.
- `frisket.config.mjs: preset 1 is the path "./app.css"; a stylesheet to trim goes in stylesheets, as in stylesheets: ["./app.css"].` — and `stylesheet 1, @codenhub/styles, is a package's preset; list it in presets, as in presets: [styles()].` the other way round.
- `frisket.config.mjs: content is not a list of paths or globs.` and `frisket.config.mjs: content holds an empty entry; remove it or name a path or glob.`
- `frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — an entry is a whole selector, or an attribute with a value. Write each name on its own, such as `"table"` or `"[data-theme]"`.
- `frisket.config.mjs: output is not a file to write; name a stylesheet, as in output: "static/app.css".` — `output` is not a string, is empty, or is `-`.
- `frisket.config.mjs: bundle is not true or false; …` — such as `bundle: "yes"`. Write `bundle: true`.
- `frisket.config.mjs: scan is not true or false; write scan: false to read only the files content names.`

**The files**

- `missing --content; name the files to read, …, or list them as content in the config.` — a `--content` entry is empty, such as when `--content "$TEMPLATES"` expands an unset variable.
- `scan is off, so only content is read, and nothing names a file; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.` — with `--no-scan` or `scan: false`, neither `--content` nor `content` names a file to read. From [`build()`](api.md#build), the message is `build(): scan is false, so only content and files are read, and neither is given; …`, or, given an empty `files` array and no content, `build(): files is empty and no content is given, so there is nothing to read; …`.
- `cannot read "data/db" (EACCES); fix its permissions or add it to .gitignore.` — the command reads the whole project, and a file or folder in it cannot be read, such as a database volume a container left behind. For an unreadable `.gitignore`, the advice is to remove it.
- `--content "templates/**/*.htm" matches no file in /home/me/site; check the path, or run from the project root.` — and, when it can tell, a likelier cause instead: the entry is a folder (name the files in it, such as `"templates/**/*"`), a wildcard that would match only inside `node_modules` (name that folder in the entry), or a `[` in a file name, which a glob reads as the start of a set (write `[[]` for it).
- `--content "static/**/*" matches only --output static/app.css, which is never read for classes; name the files to read.`
- A file the command cannot read fails with Node.js's reason, such as `EACCES: permission denied, open '…'`. Fix its permissions, or narrow the glob that reaches it.
- `cannot watch /home/me/site/data/db: permission denied (EACCES); check that you can read it and every folder in it.` — with `--watch`, a folder it watches cannot be read. On Linux with a Node.js older than 24.14, that includes every folder inside it, even one `.gitignore` leaves out: update Node.js, make the folder readable, or move it out of the project.

**The output**

- `--output static/app.css holds something this command did not write; move it or name another file.` — see [When it refuses to overwrite](#when-it-refuses-to-overwrite).
- `--output static is a folder, not a file; name a stylesheet to write.` — or a pipe, a socket, or a device. A value that ends in `/` or `\`, such as `-o static/`, names a folder even when none exists yet. When you name a stylesheet, or the config lists one, `-o` names the file to write.
- `--output templates/home.html is also a --content file; name a stylesheet to write.`
- `cannot read --output static/app.css to check it is a stylesheet this command wrote: …`
- `cannot write --report app/views/show.html: it holds something other than a report frisket wrote; name another file, or delete it first.` — the report names a file a build did not write. The check runs before the build, so nothing is written.
- `cannot write --output static/app.css: permission denied (EACCES); check that you can write to it and to its folder, or name another file.` — or, for a full disk, `free some space, or name a file on another disk.`
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes; move it, or delete it.` — with [`bundle`](configuration.md#bundle), a file a `url()` names would land on a different file in `assets/`. See [A copy in assets/ is refused](troubleshooting.md#a-copy-in-assets-is-refused). Nothing is written.
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: permission denied (EACCES).` — the copy could not be written. Check that you can write to `assets/`.

**A stylesheet or preset**

- A `css(file)` stylesheet that cannot be read fails with `cannot read ./src/widgets.css: ENOENT: …`. Fix the path. A path that starts with a package's name, such as `bootstrap/dist/css/bootstrap.css`, adds, when `node_modules` holds that file, `a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css"`.
- `css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.` — a Sass, Less, or Stylus file in `stylesheets`, which only the plugins trim. Named after `build`, such as in `frisket build src/app.scss`, it fails the same way, starting `src/app.scss:`. List the `.css` file it compiles to, as [Configuration](configuration.md#a-sass-less-or-stylus-stylesheet) explains.
- A preset that fails while it writes its CSS is named first, such as in `@acme/ui: …`. Fix the option the message names, or report it to its package.
- A preset that rejects its options fails earlier, while the config loads, so its message follows `cannot load frisket.config.mjs:`, such as `cannot load frisket.config.mjs: unknown aesthetic "glas"; choose from …`.
- `@acme/ui: its CSS is undefined, not a string.` — a preset returned something other than CSS text, which is a bug in that preset; report it to its package.
- `./src/app.css: @import "./other.css" would follow the rules of ./src/vendor.css in the output, where browsers ignore it; list ./src/app.css before ./src/vendor.css in stylesheets.` — a browser ignores an `@import` after a rule, so the command stops rather than write one it would skip. List the stylesheet that imports first, or list the file it imports in `stylesheets` too. A preset's rules never cause it: presets come before every stylesheet, so an import that only a preset's rules would precede is moved to the top of the output, with its conditions, as [What it writes](#what-it-writes) describes.
- `./src/app.css: @import "./other.css" follows @import "./vendor.css", which frisket replaces with rules, …` and `@import "@codenhub/styles" has conditions (layer(base)), which frisket cannot keep; import it plainly.` — an import `frisket` replaces becomes its rules, as in the [PostCSS plugin](postcss.md), so the same two rules hold. A listed stylesheet takes its import's conditions, written as the blocks they name, such as `@layer base { … }`. A preset orders its own layers, which those blocks would nest.
- `./src/app.css: @import "./vendor.css" has conditions (layer(base)), which frisket cannot write around the @import "./reset.css" in ./src/vendor.css; list that file in stylesheets too, or import "./vendor.css" plainly.` — an `@import` inside the block a condition writes is ignored by browsers. Listing `reset.css` writes its rules there instead.
- `./src/app.css: @import "./bsae.css" names no file frisket can find to bundle; fix the path, or install the package it names.` — with `bundle`, an import must reach a file to be written in its place. Fix a typo in the path, or install the package, such as `npm install normalize.css`.
- `src/fonts.css: @import "https://fonts.googleapis.com/css2?family=Inter" would follow the rules of src/base.css in the output, where browsers ignore it; import src/fonts.css before src/base.css.` — with `bundle`, the rules of each file land where its import was, so an import of a URL in a file imported later lands after them. Import that file first, or move the URL's `@import` to the top of the first stylesheet. A conditions error that names such an import says only to import the outer file plainly, since a URL cannot be listed in `stylesheets`.
- `./src/app.css:4: no preset or stylesheet composes "btn"` — a `@compose` in a `css(file)` stylesheet the command cannot expand. [Composing classes](composing.md#errors) lists each message.
- `./src/app.css:1001: nests more than 1000 levels deep` — a stylesheet nested past 1,000 levels, or a selector past 1,000 parentheses, which a tool generated. See [A stylesheet nests too deep](troubleshooting.md#a-stylesheet-nests-too-deep). Nothing is written.
- `./src/app.css: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out` — from `check`, `why`, or a build that writes the report: selector lists nested in one another, which a tool generated, multiply the length of a removed selector written out with its parents. See [A nested selector is too long](troubleshooting.md#a-nested-selector-is-too-long). Nothing is written.

**Minifying**

- `lightningcss cannot minify the stylesheet: …` — followed by Lightning CSS's reason, usually a preset that returned CSS it cannot parse. Build with `--no-minify` to read what came out.
- `cannot load lightningcss: …` — the package is installed but cannot load, such as when its native binary for this platform is missing. Reinstall it, or remove it to write the stylesheet unminified.

## Next

[Why and check](why-and-check.md) shows how to ask about a rule and test a trim against your built pages. For a project that builds with a bundler, [Vite plugin](vite.md) covers the same build inside Vite, where the project is read for you and the stylesheet updates as you work, and [PostCSS plugin](postcss.md) the same inside PostCSS.

---
title: The command
description: Build a trimmed stylesheet with frisket build, find out why a rule stayed or went with frisket why, and test what the trim removed against your built HTML with frisket check.
order: 3
---

# The command

`frisket build` is for a project with no bundler to plug into: a Django, Rails, or plain static site that serves a stylesheet from a folder. It reads the whole project and the files you name, asks the sources in your [configuration](configuration.md) for their CSS, and writes one stylesheet. Run it before you deploy, or from a `package.json` script.

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

A stylesheet named on the command line is listed too, trimmed after the configuration's `stylesheets`, as `css(file)` would be. With one named, the configuration is optional:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -c "templates/**/*.html" -o static/app.css
```

With no `stylesheets` or `presets` in the configuration, or no configuration, add `--bundle` and the stylesheets of your project it imports are trimmed too, each where its import was, while a package's is written whole ([With no stylesheets or presets](configuration.md#with-no-stylesheets-or-presets)):

```sh
npx frisket build src/app.css --bundle -o static/app.css
```

With no stylesheet named either, the command looks in your pages: each `<link rel="stylesheet">` whose `href` is a written-out path to a `.css` file of your project. It builds each one it finds on its own, into the folder `-o` names, at its path in the project, so a page served from that folder finds it by the same `href`:

```sh
npx frisket build --bundle -o dist
```

With `index.html` linking `css/site.css`, that writes `dist/css/site.css`. A page is a file the command reads as markup: HTML, the [templates](finding-classes.md#html-templates), Vue, Svelte, and Astro. An `href` that starts with `/` is read from the folder the command runs in, and its query, as `?v=3`, is dropped. One with a scheme, as `https:`, or with template code, as Django's `{% static 'app.css' %}`, names no file, so name that stylesheet instead. A package's stylesheet is passed over, as with no sources, and so is one inside the output folder. When no page links one, the command stops and asks for the stylesheet rather than guess, and when every one they link lies inside the output folder, it stops and says so.

An argument is taken for a stylesheet only when it ends in `.css`, so a `--content` glob your shell expanded still fails, as [Errors](#errors) shows.

`--content` is optional too. The command reads every file in the folder it runs in, as the plugins do, less what `.gitignore` excludes, `node_modules`, stylesheets, binaries, and its own output and report, and the files `--content` and `content` name besides. [Finding classes](finding-classes.md#the-command) has the rules:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

When the project holds pages this stylesheet never serves, pass `--no-scan`, or set [`scan: false`](configuration.md#scan) in the configuration, and the command reads only the files you name:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css --no-scan -c "templates/**/*.html" -o static/app.css
```

Both options can live in the [configuration](configuration.md#output) instead, as `content` and `output`, which leaves the command bare:

```json
{
  "scripts": {
    "build:css": "frisket build"
  }
}
```

Inside a script, `frisket` is on the path already; outside one, `npx frisket` runs the copy installed in the project. Run it from the project root: the config file, each stylesheet argument, each `--content` entry, `--output`, and every `css(file)` path are read from the folder it runs in.

On success it prints the output's full path and size on one line, `/home/me/site/static/app.css 4127 bytes`, and exits with `0`. With a [report](configuration.md#report), a second line gives its path and what was removed: `/home/me/site/frisket-report.json: Dropped 812 selectors and 34 custom properties.`

Then each plain stylesheet gets a line saying how much of it the trim kept, named from the folder the command runs in: `assets/site.css: kept 5210 of 48900 bytes, 89% trimmed`. Both sizes are in bytes of the stylesheet as its file lays it out, each [`@compose`](composing.md) expanded, before its relative paths are rewritten and before it is minified, so the Vite plugin and [`frisket/browser`](#in-the-browser-frisketbrowser) give the same sizes for the same stylesheet. The first is what the trim kept, after [`dropUnreferenced`](configuration.md#dropunreferenced), the second the whole stylesheet, so the share is what the trim removed, not what the minifier saved, and it never reads below `0%`. The output line before it gives the size of the file written. A package's source prints no such line, since it generates its CSS and has no original to compare with.

A stylesheet both named on the command line and listed in the config is trimmed once, at its place in the config, however each spells its path.

## Why a rule stayed or went

Your site hasn't a single dropdown. What's that dropdown rule doing in the luggage? Ask about the class, with the same inputs you gave `build`:

```sh
npx frisket why .dropdown-menu bootstrap.css -c "templates/**/*.html"
```

```text
.dropdown-menu found in templates/demo.html:14
Claimed by bootstrap.css
bootstrap.css: .dropdown-menu kept
  .dropdown-menu from templates/demo.html:14
bootstrap.css: .nav .dropdown-menu dropped (missing .nav)
```

There's the stowaway. Narrow the glob if the demo isn't part of the site. To ask about just the second selector, quote it so the shell hands it over in one piece:

```sh
npx frisket why ".nav .dropdown-menu" bootstrap.css -c "templates/**/*.html"
```

Write a name as a selector does. `table` asks about the element, `.table` the class, `"#main"` the id and `"[data-state]"` the attribute. Escape punctuation as in CSS, as in `'.md\:flex'`: unescaped, `.md:flex` is the class `md` with a `:flex` pseudo-class, and `.btn:hover` asks about that whole selector. When a selector like that matches nothing, `why` prints how to ask about the class instead. A bare word is the element, so when `card` appears in no stylesheet as an element but `.card` does, `why` says `card appears in no stylesheet, as an element; .card does, so ask about it, as in frisket why .card.`

For a name, you'll see up to three files with the line where each first shows it, then how many more files did, or the [`keep`](configuration.md#keep) entry that supplied it, or `not found`. A file counts only where it shows the name in that role, so `id="btn"` doesn't count for `.btn`. A file read with a reader of your own, through [`languages`](configuration.md#languages), is listed without a line, since a reader may fail on part of a file. Then comes each selector that names it, `:not()` included, with what happened to it:

- `kept`, followed by each name it needed and where that came from. `kept by styles` means the source kept the class itself, as `@codenhub/styles` keeps the classes a script outside your project sets. A name after one a `keep` entry such as `".prose *"` names shows that entry, as in `td from keep ".prose *"`. A rule a [keep comment](configuration.md#keeping-a-rule-from-its-stylesheet) kept shows that comment and its line instead, as in `kept by /* frisket keep */ at src/widgets.css:12`. A class of a [CSS module](configuration.md#css-modules) shows the files that import it and read the class, as in `.primary read in src/Button.jsx`, with `(the whole object)` after a file that uses the object in a way that keeps every class; the name's own lines start with `.primary read from src/Button.module.css in src/Button.jsx`.
- `dropped (missing .nav)`, with the names no file showed, as the [report](configuration.md#report) lists them.
- `dropped (can never match)`, for a selector such as `.btn:not(.btn)`.

A whole selector matches with whitespace normalized, and prints only its rules.

`why` checks each stylesheet and the CSS each package source actually wrote. It can't show a rule the package never sent. It reads the same config, stylesheets and content as `build`, including `--config` and extra `-c` globs, and leaves the output out of the files it reads, as `build` does. It writes no files, even with `output` and `report` in the config, and ignores `--report` and `--no-minify`. Whatever the answer, it exits with `0`.

With a config file that exports [a list of configs](configuration.md#several-stylesheets), `why` answers for each config, under its label, each line indented:

```text
frisket.config.mjs, config 1:
  .b not found
  Claimed by src/site.css
  src/site.css: .b dropped (missing .b)
frisket.config.mjs, config 2:
  .b not found
  .b appears in no stylesheet.
```

## Options

| Option                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `-c`, `--content <glob>` | A file or glob to read for classes, added to the configuration's `content`. Repeat it for more: `-c "templates/**/*.html" -c "app/**/*.py"`. One that starts with `!` leaves files out, as `-c '!**/*.test.*'` ([Leaving files out](configuration.md#leaving-files-out)). The command reads the project besides, unless `--no-scan` is given.                                                                      |
| `--no-scan`              | Read only the files `--content` and the configuration's `content` name, not the rest of the project, as [`scan: false`](configuration.md#scan) in each config does.                                                                                                                                                                                                                                                |
| `--keep <name>`          | A name to keep though no file shows it, added to the configuration's [`keep`](configuration.md#keep) and written as an entry there is: `table`, `.show`, `#app`, `[data-theme]`, or `--brand`, with `" *"` after it or braces for several, as `--keep ".col-{1..12}"`. Repeat it for more: `--keep .show --keep .fade`. A regular expression goes in the configuration, since the shell hands `frisket` only text. |
| `--pages <glob>`         | Built HTML to check, for each config that names no `pages`. `check` needs one of the two; `build` refuses it. Repeat it for more globs.                                                                                                                                                                                                                                                                            |
| `-o`, `--output <file>`  | The stylesheet to write, in place of the configuration's `output`, or the folder to write the stylesheets your pages link to. `build` requires one of the two. Missing parent folders are created.                                                                                                                                                                                                                 |
| `--bundle`               | Write each file an `@import` reaches in its place, as the configuration's [`bundle`](configuration.md#bundle) does, for every config.                                                                                                                                                                                                                                                                              |
| `--config <file>`        | The config file to read. By default, the first of `frisket.config.js`, `.mjs`, `.ts`, and `.mts` in the current folder.                                                                                                                                                                                                                                                                                            |
| `--report <file>`        | Also write what was removed, and why, as JSON, in place of the configuration's [`report`](configuration.md#report).                                                                                                                                                                                                                                                                                                |
| `--no-minify`            | Write one declaration to a line, for reading the output, rather than minify it.                                                                                                                                                                                                                                                                                                                                    |
| `--watch`                | Build again each time a file it read changes, until `Ctrl+C`. See [Watching](#watching).                                                                                                                                                                                                                                                                                                                           |
| `--help`                 | Print the usage and exit.                                                                                                                                                                                                                                                                                                                                                                                          |
| `--version`              | Print the installed version of `frisket` and exit.                                                                                                                                                                                                                                                                                                                                                                 |

**Quote every glob.** Unquoted, your shell expands `templates/**/*.html` into a list of files before `frisket` sees it, and the command stops at the second one with `unexpected argument`. Quoted, `frisket` expands it itself, the same way on every shell and system.

A value that starts with a dash needs `=`: `--output=-draft.css`, or `--keep=--brand` for a custom property. Without it, `frisket` reads `-draft.css` as an option and says the value is missing.

With a config file that exports [a list of configs](configuration.md#several-stylesheets), `build` writes each config's stylesheet in turn, printing its lines before the next config's. `-c`, `--keep`, `--bundle`, `--no-minify`, and `--watch` apply to every config. `--output`, `--report`, and a stylesheet named after `build` are refused, since none of them says which config it is for.

Rerun `build` after your templates change, or run it with [`--watch`](#watching) during development.

## Checking the built pages

Your CMS writes `<aside class="note">` into a post. No template names `note`, so the trim drops `.note` and `.note:hover`. To catch that before you deploy, install the two optional peers once:

```sh
npm install -D htmlparser2 css-select
```

After your site has written its HTML, give `check` the same stylesheets, config and `-c` entries as `build`, and the built pages separately:

```sh
npx frisket check app.css -c "templates/**/*.html" --pages "dist/**/*.html"
```

```text
.note (app.css) matches dist/post.html (2 pages). Add to keep: [".note"]
.note:hover (app.css) matches dist/post.html (2 pages). Add to keep: [".note"]
Checked 3 pages: 2 removed selectors match an element.
To keep every selector above, add to keep: [".note"]
```

Each line names the first page and counts every page that matches once. A selector a stylesheet repeats, as in each of its media queries, is listed once. The last line gathers every name the matches need into one `keep` list, to copy into the configuration when each match is one you want to keep. Repeat `--pages` for another folder. Each glob must match a file. Leave the built pages out of `content`, or their markup will keep the very rules you want to check.

`check` trims in memory and writes nothing, even with `output` and `report` in the config, and refuses `--output`, `--report`, `--watch` and `--no-minify`. With one page or one match, the last line reads `1 page` and `1 removed selector matches`. It exits with `1` if any removed selector matches, so CI can stop the deploy, and `0` if none does. Here, add `keep: [".note"]` to the [configuration](configuration.md#keep) and rebuild. A config's [`pages`](configuration.md#pages) take the place of `--pages` for it. With a config file that exports [a list of configs](configuration.md#several-stylesheets), `check` tests each config's removed selectors against its own `pages`, or against `--pages` when it names none, prints each config's lines under its label, as `why` does, and exits with `1` if any config has a match.

`check` reads files, not URLs. For a site whose server renders each page, such as Django or Rails, save the pages you want checked first, as with `curl -o dist/post.html http://localhost:8000/blog/post/`, and give `check` the folder you saved them in.

It tests the selectors in [the report](configuration.md#report), with nesting resolved. It checks children, attribute values, `:not()`, `:has()`, `:nth-child()` and other structure, and form attributes such as `:disabled`. It ignores conditions such as `@media`, pseudo-elements, states a visitor can change, such as `:hover` and `:checked`, and pseudo-classes it does not know, always in the direction that lets the selector match: `.note:not(:hover)` is checked as `.note`. A selector it cannot read counts as a match and says why. A match is a reason to look at the page. A clean check covers only the HTML you gave it. It runs no scripts and cannot test a class a package source never wrote a rule for.

## What it writes

The output holds, in order:

1. **The head comment `/*! frisket */`.** It marks the file as one this command wrote, so a later build may replace it, and so no route reads it back for classes. The `!` keeps a minifier from removing it.
2. **Each source's CSS**: the presets in the order `presets` lists them, then the stylesheets in the order `stylesheets` lists them. A source that a listed stylesheet imports is written where that `@import` was, as the plugins place it, and where two imports reach it, at the last, as a browser lets the later copy win; [`bundle`](configuration.md#bundle) gives the details: a listed stylesheet trimmed, inside the blocks its import's conditions name, as `@layer vendor { … }` for `@import "./vendor.css" layer(vendor)`, and a package's source as it writes its CSS. So `@import "./vendor.css"` or `@import "bootstrap"` in your `app.css`, with or without webpack's `~`, Parcel's `npm:`, or Sass's `pkg:` before the package's name, loads no second, untrimmed copy, and `@import "@codenhub/styles"` doesn't ship to a browser that would go looking for it at `/@codenhub/styles` and find a 404. With [`bundle`](configuration.md#bundle), every other `@import` that reaches a file goes the same way, the file written whole when `stylesheets` doesn't list it, so only an import of a URL is left.

An `@import` that stays, as of a URL, in a stylesheet that only presets' rules come before, moves to the top of the output, since a browser ignores an `@import` after a rule: after the presets' `@charset`, leading `@layer` statements, and imports, with its conditions. One with `layer(…)` gets an `@layer` statement above it naming the layers the rules above it declared, in their order. It writes nothing else, and no cascade layer order of its own, so trimming a stylesheet leaves its layers as it ordered them. A package source that writes into layers states their order in its own CSS, as `@codenhub/styles` and `@codenhub/icons` do.

With [`bundle`](configuration.md#bundle), it also copies each file a kept rule names in a `url()` or an `image-set()`, a font or an icon, to `assets/` beside the output, and points the path at the copy: `url(../node_modules/kit/icons.svg#home)` becomes `url(./assets/icons-1a2b3c4d.svg#home)`, named by what the file holds, so a changed file gets a new name. The copies go first, so one that fails leaves the last stylesheet in place. A copy never replaces a file there that holds other bytes, and a `url()` that reaches no file stays as written, with a line on stderr. A path inside a comment is neither copied nor rewritten.

A package's stylesheet, one in `node_modules`, may name in an `@import` or a `url()` only files in its own package, an `@import` of a package by its name reaches only a file in that package, and the bundle imports only `.css` files. A rule [`@compose`](composing.md) copies out of a package's stylesheet into yours keeps that limit: each `url()` in it may name only files in that package. Anything else fails the build before it writes anything, naming the stylesheet and the `@import` or `url()`, and for a copied rule the package's stylesheet too.

The command minifies the whole file with [Lightning CSS](https://lightningcss.dev) when your project has installed it:

```sh
npm install -D lightningcss
```

`frisket` lists it as an optional peer rather than a dependency, so a project that builds through Vite or PostCSS, which minify on their own, never installs its native binary. Without it, the command writes each source's CSS as the source returns it, minified for `@codenhub/styles` and `@codenhub/icons` and as written for a `css(file)` stylesheet, and says so on stderr on every build, still exiting with `0`:

```text
frisket: the stylesheet is not minified, since lightningcss is not installed; add it to the project's dev dependencies to minify it.
```

A stylesheet Lightning CSS cannot parse fails the build with its error. To see what was kept, use `--no-minify`. It leaves Lightning CSS out and writes one declaration per line, as in `color: red;`. It preserves the spacing after a custom property's colon because that space can be the value. It also indents blocks inside at-rules, so you can read each step of an animation.

```css
@keyframes fade {
  to {
    opacity: 0;
  }
}
```

A `css(file)` stylesheet's relative paths are rewritten to reach the same files from the output, as [Configuration](configuration.md#where-its-css-goes) explains.

If a block in that stylesheet is [still open at the end of the file](troubleshooting.md#a-block-is-never-closed), the command closes it there and prints the file and line of the opening brace on stderr. This notice also appears with `--no-minify`.

The file is written to a temporary file beside the output and then renamed over it, so a build that fails halfway, on a full disk say, leaves the previous stylesheet whole rather than a truncated one your deploy would ship. Outside Windows, the new file keeps the old one's permissions.

## Watching

`frisket build --watch` builds, then builds again each time a file the build read changes: a `content` file, a `css(file)` stylesheet or one named on the command line, a file the [bundle](configuration.md#bundle) wrote in or copied, or a new file a `content` glob matches. Run it beside your framework's own server during development, in a second terminal:

```sh
frisket build --watch
```

To start both from one npm script on any system, use a runner such as [`concurrently`](https://www.npmjs.com/package/concurrently); a shell's `&` runs them one after the other in Windows' `cmd.exe`:

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"python manage.py runserver\""
  }
}
```

- It prints the output line after each build, and waits for changes to settle for a moment first, so saving several files builds once. After each build again, a line says when it started, by your clock, how long it took, and what changed, as `14:02:37 built again in 182 ms, after templates/index.html changed.`; for several files it gives their number, as `after 3 files changed.`, and for a build that fails it says `failed to build again`.
- Each build after the first reads again only the files created, or whose size or times changed, since the build before; a file changed in the two seconds before a build read it is read once more on the next, since a filesystem's clock may not show a second edit that quick.
- A build that fails prints its error and keeps watching, leaving the last stylesheet it wrote in place. Fix the file and it builds again. Only a failure in the first build exits, with `1`.
- It loads the config once. When the config file changes, it prints `frisket: frisket.config.mjs changed; restart the command to use it.` and keeps building with the config it loaded.
- It never builds again for its own output, its report, or the copies the bundle writes to `assets/`, even inside a folder it watches.
- With [a list of configs](configuration.md#several-stylesheets), each config watches its own folders, and a change builds again only the configs that read that folder, one at a time.
- With the stylesheets your pages link, it builds again those the first build found, each into its own file. A link you add while it watches is followed when you start it again.
- `Ctrl+C` ends it, with `0`.

It watches the folder each `content` entry starts from, such as `templates` for `templates/**/*.html`, with every folder in it, and with `bundle` the folder of each file the last build bundled or copied, a package's in `node_modules` included, so a file you start importing is watched from the build that reaches it. An entry from the project root, as `**/*.html`, watches the whole project, `node_modules` included; name the folders your templates live in instead. Unless `scan` is off, it also watches the folder it runs in and builds again only for a file the build reads, so a change in `node_modules` or in a folder `.gitignore` excludes builds nothing.

## Linking the stylesheet

The command writes the stylesheet and leaves your pages alone: link it once, from the layout every page extends, by the path your server serves it at. Write it where your framework already serves static files, so the framework's own tag finds it and adds its cache-busting fingerprint:

| Project                       | `output`                    | The link                                                    |
| ----------------------------- | --------------------------- | ----------------------------------------------------------- |
| Plain HTML                    | `static/app.css`            | `<link rel="stylesheet" href="/static/app.css">`            |
| Django                        | `static/app.css`            | `<link rel="stylesheet" href="{% static 'app.css' %}">`     |
| Rails, Propshaft or Sprockets | `app/assets/builds/app.css` | `<%= stylesheet_link_tag "app" %>`                          |
| Laravel                       | `public/css/app.css`        | `<link rel="stylesheet" href="{{ asset('css/app.css') }}">` |

Django finds `static/app.css` when `static` is in `STATICFILES_DIRS` or is an app's own `static` folder, and the template needs `{% load static %}`. The layout that holds the link is a template like any other, so list it in `content` too.

The command does not write the link into your pages itself. It cannot know the tag a framework's template wants, and it never changes a file it did not write. Your templates stay yours.

## When it refuses to overwrite

Every build tool is eventually handed the wrong output path. The output is replaced whole, so the command replaces only a file that holds nothing to lose:

- a file it wrote, starting with `/*! frisket */`;
- a file `chs build` of `@codenhub/styles` wrote, starting with that package's own head comment, so a project moving from `chs` keeps its output path;
- an empty file, or one of whitespace alone.

Anything else is refused with `--output static/app.css holds something this command did not write; move it or name another file.` That protects a template or a hand-written stylesheet named as the output by mistake. The old output of `chi build` from `@codenhub/icons` carries no head comment, so it is refused too: delete or move it once, and `frisket build` owns the path from then on.

A folder, a pipe, a socket, or a device at the output path is refused as well, and so is an output that is also one of the `--content` files.

## From code: `build()`

`build(config, options)`, exported from `frisket`, runs the same build from a script of your own, or from a plugin for a tool `frisket` has none for, and returns the stylesheet instead of writing it, with what it removed:

```js
import { writeFile } from "node:fs/promises";
import { build } from "frisket";

import config from "./frisket.config.mjs";

const { css, report } = await build(config, { content: ["templates/**/*.html"], output: "static/app.css" });

await writeFile("static/app.css", css);
console.log(report.summary);
```

It takes the configuration the command reads, checked the same way, and options in place of the command's:

| Option    | What it does                                                                                                                                                                                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content` | Files or globs to read for classes, added to the configuration's `content`, as `--content` is. Like the command, `build()` reads the project under `cwd` besides, unless the configuration sets `scan: false`, which reads only `content` and `files` and fails with neither. |
| `files`   | Files held in memory, as `[{ path: "page.html", text: "<b class=\"btn\">" }]`, read for classes beside `content`. Each `path` picks how its `text` is read, as a file's extension does. With `files`, `content` may be left out.                                              |
| `cwd`     | The folder `content`, `files`, `output`, and each path in the configuration's `stylesheets` are read from. The working directory by default. A `css(file)` path is still read from the working directory.                                                                     |
| `output`  | Where you will write the stylesheet. It is never read for classes, and a `css(file)` stylesheet's relative paths are rewritten to reach their files from it. Without it, the configuration's `output` is used, and without either, they stay as written.                      |
| `minify`  | `false` lays the stylesheet out one declaration to a line, as `--no-minify` does. `true`, the default, minifies it with Lightning CSS when it is installed.                                                                                                                   |

It returns an object with three fields:

- **`css`**: the stylesheet the command would write. It starts with the same head comment, so no route reads it back for classes wherever you write it.
- **`report`**: what the build removed and why, in the shape of the [report](configuration.md#report) file, whether or not the configuration names `report`.
- **`notices`**: the lines the command would print on stderr without failing, such as those for an unclosed block or a missing `lightningcss`, so your script decides where they go. Empty when there is nothing to say.

With `files`, and each stylesheet given as `css(file, { text })` as [Configuration](configuration.md#a-stylesheet-of-your-own-cssfile) shows, a build reads nothing from disk:

```js
import { build, css } from "frisket";

const { css: trimmed } = await build({ stylesheets: [css("widgets.css", { text: ".card{padding:1rem}.unused{margin:0}" })] }, { files: [{ path: "page.html", text: '<div class="card"></div>' }] });
// trimmed holds .card{padding:1rem} after the head comment.
```

`build()` writes no file, so it never refuses one: checking what it overwrites is up to the script. With [`bundle`](configuration.md#bundle) it copies no `url()` file either, and each `url()` reaches the file itself from `output`. It fails as the command does, by throwing the error the command prints, on a `content` entry that matches no file or one it cannot read. An `output` that ends in `/` or `\`, given or in the configuration, names a folder, as `-o static/` does for the command, so it throws `build(): output static/ is a folder, not a file; name the stylesheet's file, as static/app.css.`

### In the browser: `frisket/browser`

`frisket/browser` exports `build()` and `css()` for a page that trims CSS with no Node.js, such as a playground. It is the same build, from text alone:

```js
import { build, css } from "frisket/browser";

const { css: trimmed, report } = await build({ stylesheets: [css("widgets.css", { text: stylesheet })] }, { files: [{ path: "page.html", text: markup }] });
```

- **It takes text only.** `files` is required, and `content` is not an option; `css(file)` needs its `text`. A configuration whose `content` names files, one with `bundle: true` or any `scan`, or a stylesheet given as a file name, fails, since there is no file to read or project to walk; its `Config` type is the root's without those, so TypeScript refuses them too. Each path still names its file in every message, and `output` still rewrites a stylesheet's relative paths, read as POSIX paths, as `dist/app.css`. An `output` that ends in `/` or `\` throws, as in `build()`.
- **It does not minify.** The stylesheet comes out as `minify: false` lays it out, one declaration to a line, and `minify` is not an option: a minifier would add megabytes to the page, and a playground shows what was kept, which reads better unminified.
- **A source runs in the browser when its own code does.** A package source that reads its files with Node.js fails there with its own error.
- **It returns what `build()` returns**, `css`, `report`, and `notices`, **and `sizes`**: for each stylesheet, in the configuration's order, the two sizes the command's kept line gives, as `{ source: "widgets.css", before: 36, after: 19 }` for `.card{padding:1rem}.unused{margin:0}` and a page with `class="card"`. A preset has none.

## Errors

Every failure prints one line to standard error, starting with `frisket:`, writes nothing, and exits with `1`. Each message says what to do; here is each one with its cause. A message, a notice, an output line, and the report name a file with `/` between its folders, on Windows too, as `src/app.css`.

**The command line**

- `missing command; run "frisket build --content <glob> --output <file>".` — give `build`, `why` or `check`.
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
- `--keep "/^modal-/" is a pattern, which the command line cannot give; …` — name each class, with braces for several, as `--keep ".modal-{open,backdrop}"`, or put the pattern in the config's `keep`. An entry that is not one name fails as in the config's `keep` below, starting `--keep: keep holds`.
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
- `frisket.config.mjs exports a list of configs, so --output names no one config's file; set output in each config instead.` — and the same for `--report`. A stylesheet named on the command line reads `… so extra.css belongs to no one config; list it in the sources of the config it is for.`
- Any other message from one config of a list starts with its label, as `frisket.config.mjs, config 2: cannot read ./src/admin.css: ENOENT: …`.
- `frisket.config.mjs: unknown key "keeps"; did you mean "keep"?` — a key the configuration does not hold, usually misspelled. Rename it. When no key is close, the message lists the keys a config holds instead, as `… unknown key "minify"; a config holds sources, content, keep, languages, dropUnreferenced, report, output, bundle, and pages.`
- `frisket.config.mjs lists no stylesheets or presets, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.` — nothing names a stylesheet: not the configuration, the command line, or a page's link. With no configuration, it starts `no stylesheet is named`.
- `the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.` and `--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.` — the stylesheets your pages link are written each to its own file, so `-o` names a folder, and a report, which names one file, needs one stylesheet. A config of a list, which takes none from the command line, reads `frisket.config.mjs, config 2 lists no sources; export default [{ stylesheets: [...], output: "..." }, ...], as in stylesheets: ["./app.css"].`
- `the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.` — every stylesheet your pages link lies inside the folder `-o` names, and writing one there would replace the file it reads. Name a folder that holds none of them, as `-o dist`.
- `frisket.config.mjs: source 2 is not a source; it needs a name, isClass, and css.` — usually a package's source function listed without calling it, as `styles` where `styles()` was meant.
- `frisket.config.mjs: source 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — a source written without a [`delivery`](writing-a-source.md#delivery).
- `frisket.config.mjs: content is not a list of paths or globs.` and `frisket.config.mjs: content holds an empty entry; remove it or name a path or glob.`
- `frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — an entry is a whole selector, or an attribute with a value. Write each name on its own, as `"table"` or `"[data-theme]"`.
- `frisket.config.mjs: output is not a file to write; name a stylesheet, as in output: "static/app.css".` — `output` is not a string, is empty, or is `-`.
- `frisket.config.mjs: bundle is not true or false; …` — as `bundle: "yes"`. Write `bundle: true`.

**The files**

- `missing --content; name the files to read, …, or list them as content in the config.` — a `--content` entry is empty, as when `-c "$TEMPLATES"` expands an unset variable.
- `scan is off, so only content is read, and nothing names a file; name the files to read, as in --content "templates/**/*.html", or list them as content in the config.` — with `--no-scan` or `scan: false`, neither `--content` nor `content` names a file to read. From [`build()`](#from-code-build), the message is `build(): scan is false, so only content and files are read, and neither is given; …`.
- `cannot read "data/db" (EACCES); fix its permissions or add it to .gitignore.` — the command reads the whole project, and a file or folder in it cannot be read, such as a database volume a container left behind. For an unreadable `.gitignore`, the advice is to remove it.
- `--content "templates/**/*.htm" matches no file in /home/me/site; check the path, or run from the project root.` — and, when it can tell, a likelier cause instead: the entry is a folder (name the files in it, as `"templates/**/*"`), a wildcard that would match only inside `node_modules` (name that folder in the entry), or a `[` in a file name, which a glob reads as the start of a set (write `[[]` for it).
- `--content "static/**/*" matches only --output static/app.css, which is never read for classes; name the files to read.`
- A file the command cannot read fails with Node.js's reason, such as `EACCES: permission denied, open '…'`. Fix its permissions, or narrow the glob that reaches it.

**The output**

- `--output static/app.css holds something this command did not write; move it or name another file.` — see [When it refuses to overwrite](#when-it-refuses-to-overwrite).
- `--output static is a folder, not a file; name a stylesheet to write.` — or a pipe, a socket, or a device. A value that ends in `/` or `\`, as `-o static/`, names a folder even when none exists yet. When you name a stylesheet, or the config lists one, `-o` names the file to write.
- `--output templates/home.html is also a --content file; name a stylesheet to write.`
- `cannot read --output static/app.css to check it is a stylesheet this command wrote: …`
- `cannot write --report app/views/show.html: it holds something other than a report frisket wrote; name another file, or delete it first.` — the report names a file a build did not write. The check runs before the build, so nothing is written.
- `cannot write --output static/app.css: permission denied (EACCES); check that you can write to it and to its folder, or name another file.` — or, for a full disk, `free some space, or name a file on another disk.`
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes; move it, or delete it.` — with [`bundle`](configuration.md#bundle), a file a `url()` names would land on a different file in `assets/`. See [A copy in assets/ is refused](troubleshooting.md#a-copy-in-assets-is-refused). Nothing is written.
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: permission denied (EACCES).` — the copy couldn't be written. Check that you can write to `assets/`.

**A source**

- A `css(file)` stylesheet that cannot be read fails with `cannot read ./src/widgets.css: ENOENT: …`. Fix the path. A path that starts with a package's name, as `bootstrap/dist/css/bootstrap.css`, adds, when `node_modules` holds that file, `a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css"`.
- `css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.` — a Sass, Less, or Stylus file in `sources`, which only the plugins trim. Named after `build`, as in `frisket build src/app.scss`, it fails the same way, starting `src/app.scss:`. List the `.css` file it compiles to, as [Configuration](configuration.md#a-sass-less-or-stylus-stylesheet) explains.
- A package's source that fails while it writes its CSS is named first, as in `@acme/ui: …`. Fix the option the message names, or report it to its package.
- A package's source that rejects its options fails earlier, while the config loads, so its message follows `cannot load frisket.config.mjs:`, as in `cannot load frisket.config.mjs: unknown aesthetic "glas"; choose from …`.
- `@acme/ui: its CSS is undefined, not a string.` — a source returned something other than CSS text, which is a bug in that source; report it to its package.
- `./src/app.css: @import "./other.css" would follow the rules of ./src/vendor.css in the output, where browsers ignore it; list ./src/app.css before ./src/vendor.css in stylesheets.` — a browser ignores an `@import` after a rule, so the command stops rather than write one it would skip. List the stylesheet that imports first, or list the file it imports in `stylesheets` too. A preset's rules never cause it: presets come before every stylesheet, so an import that only a preset's rules would precede, as `@import url("https://fonts.googleapis.com/css2?family=Inter")` in `app.css` beside `presets: [styles()]`, is moved to the top of the output, with its conditions. Its CSS then comes before the preset's. An import with `layer(…)` gets an `@layer` statement above it naming the layers the preset declares first, so they keep their order.
- `./src/app.css: @import "./other.css" follows @import "./vendor.css", which frisket replaces with rules, …` and `@import "@codenhub/styles" has conditions (layer(base)), which frisket cannot keep; import it plainly.` — an import a source replaces becomes its rules, as in the [PostCSS plugin](postcss.md), so the same two rules hold. A listed stylesheet takes its import's conditions, written as the blocks they name, as `@layer base { … }`; a package's source orders its own layers, which those blocks would nest.
- `./src/app.css: @import "./vendor.css" has conditions (layer(base)), which frisket cannot write around the @import "./reset.css" in ./src/vendor.css; list that file in sources too, or import "./vendor.css" plainly.` — an `@import` inside the block a condition writes is ignored by browsers. Listing `reset.css` writes its rules there instead.
- `./src/app.css: @import "./bsae.css" names no file frisket can find to bundle; fix the path, or install the package it names.` — with `bundle`, an import must reach a file to be written in its place. Fix a typo in the path, or install the package, as `npm install normalize.css`.
- `src/fonts.css: @import "https://fonts.googleapis.com/css2?family=Inter" would follow the rules of src/base.css in the output, where browsers ignore it; import src/fonts.css before src/base.css.` — with `bundle`, the rules of each file land where its import was, so an import of a URL in a file imported later lands after them. Import that file first, or move the URL's `@import` to the top of the first stylesheet. A conditions error that names such an import says to import the outer file plainly, since a URL can't be listed in `sources`.
- `./src/app.css:4: no source composes "btn"` — a `@compose` in a `css(file)` stylesheet the command cannot expand. [Composing classes](composing.md#errors) lists each message.
- `./src/app.css:1002: nests more than 1000 levels deep` — a stylesheet nested past 1,000 levels, or a selector past 1,000 parentheses, which a tool generated. See [A stylesheet nests too deep](troubleshooting.md#a-stylesheet-nests-too-deep). Nothing is written.
- `./src/app.css: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out` — from `check`, `why`, or a build that writes the report: selector lists nested in one another, which a tool generated, multiply the length of a removed selector written out with its parents. See [A nested selector is too long](troubleshooting.md#a-nested-selector-is-too-long). Nothing is written.

**Minifying**

- `lightningcss cannot minify the stylesheet: …` — followed by Lightning CSS's reason, usually a source that returned CSS it cannot parse. Build with `--no-minify` to read what the sources returned.
- `cannot load lightningcss: …` — the package is installed but cannot load, as when its native binary for this platform is missing. Reinstall it, or remove it to write the stylesheet unminified.

## Next

[Vite plugin](vite.md) covers the same build inside Vite, where the project is read for you and the stylesheet updates as you work. If you do not use Vite, skip to [PostCSS plugin](postcss.md) or [Writing a source](writing-a-source.md).

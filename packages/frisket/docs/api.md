---
title: build() and frisket/browser
description: Run the trim from a script of your own with build(), or in a page with no Node.js with frisket/browser, and get the stylesheet and its report back instead of a file.
order: 8
---

# `build()` and `frisket/browser`

The command and the plugins write the trimmed stylesheet for you. Sometimes a script wants it instead: a plugin for a tool `frisket` has none for, a test that checks what a build keeps, or a playground that trims as you type. `build()` runs the same build from code and returns the stylesheet with what it removed. `frisket/browser` runs it in a page with no Node.js. This page covers both. The [API reference](reference/index.md) lists the exact signature of every export, generated from the source.

## `build()`

`build(config, options)`, exported from `frisket`, takes the configuration the command reads, checked the same way, and returns the stylesheet instead of writing it:

```js
import { writeFile } from "node:fs/promises";
import { build } from "frisket";

import config from "./frisket.config.mjs";

const { css, report } = await build(config, { content: ["templates/**/*.html"], output: "static/app.css" });

await writeFile("static/app.css", css);
console.log(report.summary);
```

Its options take the place of the command's:

| Option    | What it does                                                                                                                                                                                                                                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content` | Files or globs to read for classes, added to the configuration's `content`, as `--content` is. Like the command, `build()` reads the project under `cwd` besides, unless `files` is given, even as an empty array, without `scan: true` in the configuration, or the configuration sets `scan: false`; either reads only `content` and `files`, and fails with neither. |
| `files`   | Files held in memory, such as `[{ path: "page.html", text: "<b class=\"btn\">" }]`, read for classes beside `content`. Each `path` picks how its `text` is read, as a file's extension does. Given `files`, `build()` reads them and `content` alone, not the project under `cwd`, unless the configuration sets `scan: true`.                                          |
| `cwd`     | The folder every relative path is read from: `content`, `files`, `output`, and each path of the configuration, a `css(file)` path included. The working directory by default.                                                                                                                                                                                           |
| `output`  | Where you will write the stylesheet. It is never read for classes, and a `css(file)` stylesheet's relative paths are rewritten to reach their files from it. Without it, the configuration's `output` is used, and without either, they stay as written.                                                                                                                |
| `minify`  | `false` lays the stylesheet out one declaration to a line, as `--no-minify` does. `true`, the default, minifies it with Lightning CSS when it is installed.                                                                                                                                                                                                             |

An option `build()` does not take stops it, naming the one you likely meant, such as `build(): unknown option "minfy"; did you mean "minify"?`.

It returns an object with four fields:

- **`css`**: the stylesheet the command would write. It starts with the same head comment, `/*! frisket */`, so no route reads it back for classes wherever you write it.
- **`report`**: what the build removed and kept, and why, in the shape of the [report](configuration.md#report) file, whether or not the configuration names `report`.
- **`notices`**: the lines the command would print on stderr without failing, such as those for an unclosed block or a missing `lightningcss`, so your script decides where they go. Empty when there is nothing to say.
- **`map`**: with [`sourceMap: true`](configuration.md#sourcemap), the source map of `css`, as the command writes it beside the output: a Source Map v3 object, its `sources` named from the output's folder, or from `cwd` without an output. `css` then ends with the comment naming `<output>.map`, when there is an output, so a script that writes the map there with `JSON.stringify(map)` gives the browser both. `undefined` otherwise.

### A build from text alone

With `files`, each stylesheet given as `css(file, { text })` as [Configuration](configuration.md#a-stylesheet-of-your-own-cssfile) shows, and `scan: false`, a build reads nothing from disk:

```js
import { build, css } from "frisket";

const { css: trimmed } = await build({ stylesheets: [css("widgets.css", { text: ".card{padding:1rem}.unused{margin:0}" })], scan: false }, { files: [{ path: "page.html", text: '<div class="card"></div>' }] });
// trimmed holds .card{padding:1rem} after the head comment.
```

Set `scan: true` when you also want the project under `cwd` read. Without it, a build given `files` reads only `content` and those in-memory files, so a script that names `unused` elsewhere in the project does not keep `.unused`.

### What it does not do

- **It writes no file**, so it never refuses one: checking what it overwrites is up to the script.
- **It copies no asset.** With [`bundle`](configuration.md#bundle), it writes each imported file in its import's place, but copies no `url()` file, and each `url()` reaches the file itself from `output`.
- **It fails as the command does**, by throwing the error the command prints, such as on a `content` entry that matches no file or one it cannot read.
- **An `output` that ends in `/` or `\`**, given or in the configuration, names a folder, as `-o static/` does for the command, so it throws `build(): output static/ is a folder, not a file; name the stylesheet's file, as static/app.css.`

## `frisket/browser`

`frisket/browser` exports `build()` and `css()` for a page that trims CSS with no Node.js, such as the [playground](https://demo.codenhub.dev/frisket/). It is the same build, from text alone:

```js
import { build, css } from "frisket/browser";

const { css: trimmed, sizes } = await build({ stylesheets: [css("widgets.css", { text: ".card{padding:1rem}.unused{margin:0}" })] }, { files: [{ path: "page.html", text: '<div class="card"></div>' }] });
// sizes is [{ source: "widgets.css", before: 36, after: 19 }]
```

- **It takes text only.** `files` is required, and `content` is not an option. Each stylesheet needs its `text`. There is no file to read or project to walk, so a configuration that reads files fails, each with its own message:

  ```text
  build(): files is required in the browser; pass the files to read, as in files: [{ path, text }].
  build(): content in the config names files to read, which the browser cannot; pass their text as files.
  build(): scan in the config reads the project's files, which the browser cannot; leave it out, and pass the files' text as files.
  build(): bundle in the config reads the files the stylesheets import, which the browser cannot; list each in stylesheets, as css(file, { text }).
  build(): sourceMap in the config maps the stylesheet to the files it came from, which the browser does not; leave it out.
  build(): stylesheets names "w.css", a file the browser cannot read; pass css("w.css", { text }).
  ```

  Its `Config` type is the root's without `stylesheets` paths, `content`, `scan`, `bundle: true`, or `sourceMap: true`, so TypeScript refuses them too.

- **Paths still mean something.** Each path names its file in every message, and `output` still rewrites a stylesheet's relative paths, read as POSIX paths, such as `dist/app.css`. An `output` that ends in `/` or `\` throws, such as `build()`.
- **It does not minify.** The stylesheet comes out as `minify: false` lays it out, one declaration to a line, and `minify` is not an option. A minifier would add megabytes to the page, and a playground shows what was kept, which reads better unminified.
- **A preset runs in the browser when its own code does.** A package's preset that reads its files with Node.js fails there with its own error.
- **It returns what `build()` returns but `map`**, `css`, `report`, and `notices`, **and `sizes`**: for each stylesheet, in the configuration's order, the two sizes the command's kept line gives. In the example, `before: 36` is all of `widgets.css`, and `after: 19` is what the trim kept of it. A preset has none, since it generates its CSS and has no original to compare with.

## Next

[Writing a preset](writing-a-preset.md) shows how a package gives `frisket` its rules, and the [API reference](reference/index.md) has every export's signature: [`frisket`](reference/index.md), [`frisket/preset`](reference/preset.md), [`frisket/vite`](reference/vite.md), [`frisket/postcss`](reference/postcss.md), and [`frisket/browser`](reference/browser.md).

---
title: Overview
description: Reads a project's files, finds the classes they name, and writes only the CSS those classes need, as a command or a Vite or PostCSS plugin.
---

# Only the CSS your classes use

A CSS package ships every rule it has, because it cannot know which ones your pages use. A component library's stylesheet holds the card, the dialog, and the twelve button sizes, whether your site shows one button or none. Trimming it by hand means reading your templates, guessing, and guessing again after every change.

`frisket` does the reading. You list the stylesheets and packages your project draws on, called _sources_, and `frisket` reads your project's files, finds the classes they name, and writes just the rules those classes need. Nothing else ships: no rule for the dialog nobody opens.

It runs three ways, all from the same configuration:

- **A command**, `frisket build`, for a project with no bundler, such as a Django, Rails, or Laravel site. It reads the files you name and writes one stylesheet.
- **A Vite plugin**, `frisket/vite`, which reads every file in the project and swaps each import of a source's stylesheet for its trimmed copy, updating it live while you work.
- **A PostCSS plugin**, `frisket/postcss`, for a build that runs PostCSS without Vite.

The packages of this repository, `@codenhub/styles` and `@codenhub/icons`, each export a source from `/frisket` from `@codenhub/styles` 0.13.0 and `@codenhub/icons` 0.6.0 on. Any stylesheet of your own, or a third party's, is a source through `css(file)`, and any package can write one.

## Installation

```sh
pnpm add -D frisket
```

`frisket` is a build tool, so it belongs in `devDependencies`. Install it in the project that builds, beside the packages whose sources the configuration lists: a package's source imports its helpers from `frisket`, so both have to resolve from your project.

## Quick start

Say your project has a stylesheet of its own, `src/widgets.css`, and Django templates under `templates/`:

```css
/* src/widgets.css */
.widget {
  padding: 1rem;
}
.gadget {
  color: tomato;
}
body {
  margin: 0;
}
```

```html
<!-- templates/home.html -->
<div class="widget">Hello</div>
```

List the stylesheet as a source in `frisket.config.mjs` at the project root:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/widgets.css")],
};
```

Then build:

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

`static/app.css` now holds `.widget` and `body`, and not `.gadget`, which no template names. The `body` rule stays because every page has a body: `frisket` removes a rule only when a class, element, id, or attribute it requires is missing from the project's files. The file starts with a comment and a `@layer` statement, which [The command](command.md#what-it-writes) explains. Link it from your layout once, as [Linking the stylesheet](command.md#linking-the-stylesheet) shows for each kind of project, and move `content` and `output` into the [configuration](configuration.md#output) to run the command with no option.

## Requirements

| Requirement | Details                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Node.js     | 24 or newer, for the command and both plugins. Each fails at once on an older one, naming both versions. |
| Vite        | `vite` >= 5.0.0, an optional peer, only for `frisket/vite`.                                              |
| PostCSS     | `postcss` >= 8.0.0, an optional peer, only for `frisket/postcss`.                                        |

## Reading path

Read these in order the first time. Each page builds on the one before it:

1. [Configuration](configuration.md): the config file, the `sources` and `content` it lists, and `css(file)` for a stylesheet of your own or a third party's.
2. [Finding classes](finding-classes.md): how `frisket` reads each file by its language, which words count, and which files each route reads and skips.
3. [The command](command.md): `frisket build`, every option, what it writes, and when it refuses to write.
4. [Vite plugin](vite.md): setup, how imports are replaced, a source's own stylesheet, live update, and `vite build --watch`.
5. [PostCSS plugin](postcss.md): setup, its place before `postcss-import`, and the import-order rules it enforces.
6. [Composing classes](composing.md): `@compose`, for a class of your own built from the classes your sources write.
7. [Writing a source](writing-a-source.md): the `Source` interface and the helpers, for an author whose package takes part in a build.
8. [Troubleshooting](troubleshooting.md): a rule that is missing, a rule that should be gone, and every error message with its fix.

[Build tools](build-tools/index.md) has a page for each common build tool, from Astro and Next.js to Django and Eleventy, with the setup that tool reads, tried with the version it names.

[CSS frameworks](frameworks/index.md) has the `keep` list for Bootstrap, whose scripts add classes no template names, such as the `.show` that opens a dropdown, and for Bulma, which ships no script but whose documented scripts, copied into a project, add `.is-active` the same way.

[Compared with PurgeCSS](comparison.md) runs both on Bootstrap, Bulma, and a stylesheet of edge cases, with what each kept, what each dropped, and how long each took.

When you need the exact signature of an export, the [API reference](reference/index.md) lists every export of `frisket`, `frisket/vite`, and `frisket/postcss`.

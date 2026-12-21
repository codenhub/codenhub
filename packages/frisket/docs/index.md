---
title: Overview
description: A CSS trimmer that does not break your pages. It drops the rules no file uses from any stylesheet, as a command or a Vite or PostCSS plugin, and lets packages write CSS on demand.
---

# The CSS trimmer that does not break your pages

A stylesheet you did not write ships every rule it has, because it cannot know which ones your pages use. Bootstrap holds the card, the carousel, and the twelve button sizes, whether your site shows one button or none. Trimming it by hand means reading your templates, guessing, and guessing again after every change, and a trimmer that guesses wrong ships a page whose layout or menu quietly breaks.

`frisket` does the reading, and reads carefully. Give it any stylesheet, a framework's, a third party's, or your own, and it reads your project's files, finds the classes, elements, ids, and attributes they use, and drops each rule that needs one they do not. It reads each file by its language, so a `<nav>` tag never keeps the class `.nav`, and it judges the selectors trimmers often get wrong: escaped names such as `.md\:grid` and `.w-1\/2`, nested rules, `:has()`, and selectors that can never match, such as `.btn:not(.btn)`. When it cannot tell whether a rule is used, it keeps it, since a few bytes too many cost less than a broken page. What no file can show, such as the class Bootstrap's script adds when a dropdown opens, you name in `keep`, and [CSS frameworks](frameworks/index.md) lists those names for Bootstrap and Bulma.

It runs three ways, all from the same configuration:

- **A command**, `frisket build`, for a project with no bundler, such as a Django or Rails site. It reads the files you name and writes one stylesheet.
- **A Vite plugin**, `frisket/vite`, which reads every file in the project and swaps each import of a stylesheet it trims for its trimmed copy, updating it live while you work.
- **A PostCSS plugin**, `frisket/postcss`, for a build that runs PostCSS without Vite.

Each stylesheet it trims is listed in `stylesheets`, by path or through `css(file)`. A package can also give a _preset_ that writes its CSS on demand, only for the classes your files name, from rules such as `mt-*` for `mt-4`: `@codenhub/styles` writes its utilities this way from 0.13.0 on, and `@codenhub/icons` its icons from 0.6.0 on, each through what it exports from `/frisket`. [Writing a preset](writing-a-preset.md) shows how any package can.

[Compared with PurgeCSS](comparison.md) runs `frisket` and PurgeCSS on the same stylesheets and shows what each kept and dropped, and [Build tools](build-tools/index.md) has the setup for the tool your project builds with. To try it before installing anything, [the playground](https://demo.codenhub.dev/frisket/) trims a stylesheet against markup you paste, in your browser, and lists each rule it dropped and why.

## Installation

```sh
pnpm add -D frisket lightningcss
```

`lightningcss` is optional: [the command](command.md#what-it-writes) minifies the stylesheet it writes with it, and a project that builds only through the Vite or PostCSS plugin, which leave minifying to the bundler, can leave it out. `frisket` is a build tool, so it belongs in `devDependencies`. Install it in the project that builds, beside the packages whose presets the configuration lists: a package's preset may import helpers from `frisket/source`, so both have to resolve from your project.

## Quick start

Say your site uses Bootstrap, installed from npm, and has Django templates under `templates/`. One command, with no config, writes the part of Bootstrap your templates use:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css --content "templates/**/*.html" --output static/app.css
```

It prints the stylesheet it wrote, minified, and how much of Bootstrap the trim kept. For a page with a navbar, a card, and a button:

```text
/home/me/site/static/app.css 14766 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 14751 of 228949 bytes, 93% trimmed
```

`static/app.css` holds the navbar, card, and button rules, and each rule that needs no class, such as Bootstrap's reset of `body`: `frisket` removes a rule only when a class, element, id, or attribute it requires is missing from your files. Link it from your layout in place of Bootstrap, as [Linking the stylesheet](command.md#linking-the-stylesheet) shows for each kind of project.

Before you ship it, add [Bootstrap's `keep` list](frameworks/bootstrap.md): its script adds classes no template names, such as `.show` on an open dropdown. That list goes in `frisket.config.mjs` at the project root, along with the options, so the command runs with none:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [".show", ".fade", ".collapsing"], // and the rest of the list
};
```

```sh
npx frisket build
```

Any stylesheet works the same way, your own included; Bootstrap only makes the numbers bigger. With Vite or PostCSS, pass the same configuration to [the Vite plugin](vite.md) or [the PostCSS plugin](postcss.md), which read every file in the project and swap the stylesheet's import for its trimmed copy, and [Build tools](build-tools/index.md) has the setup for each one.

## Requirements

| Requirement | Details                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Node.js     | 24 or newer, for the command and both plugins. Each fails at once on an older one, naming both versions. |
| Check       | `htmlparser2` ^12.0.0 and `css-select` ^7.0.0, optional peers only for `frisket check`.                  |
| Vite        | `vite` >= 5.0.0, an optional peer, only for `frisket/vite`.                                              |
| PostCSS     | `postcss` >= 8.1.0, an optional peer, only for `frisket/postcss`.                                        |
| Minifier    | `lightningcss` >= 1.0.0, an optional peer, only for the command to minify its output.                    |

## Reading path

Read these in order the first time, and skip around after that, as everyone does. Each page builds on the one before it:

1. [Configuration](configuration.md): the config file, the `stylesheets`, `presets`, and `content` it lists, and `css(file)` for a stylesheet of your own or a third party's.
2. [Finding classes](finding-classes.md): how `frisket` reads each file by its language, which words count, and which files each route reads and skips.
3. [The command](command.md): `frisket build`, every option, what it writes, and when it refuses to write.
4. [Vite plugin](vite.md): setup, how imports are replaced, a source's own stylesheet, live update, and `vite build --watch`.
5. [PostCSS plugin](postcss.md): setup, its place before `postcss-import`, and the import-order rules it enforces.
6. [Composing classes](composing.md): `@compose`, for a class of your own built from the classes your sources write.
7. [Writing a preset](writing-a-preset.md): the `Preset` type and the helpers, for an author whose package takes part in a build.
8. [Troubleshooting](troubleshooting.md): a rule that is missing, a rule that should be gone, and every error message with its fix.

[Build tools](build-tools/index.md) has a page for each common build tool, from Astro and Next.js to Django and Eleventy, with the setup that tool reads, tried with the version it names.

When you need the exact signature of an export, the [API reference](reference/index.md) lists every export of `frisket`, `frisket/source`, `frisket/vite`, `frisket/postcss`, and `frisket/browser`.

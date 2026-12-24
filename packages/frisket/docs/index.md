---
title: Overview
description: A CSS trimmer that does not break your pages. It drops the rules no file uses from any stylesheet, as a command or a Vite or PostCSS plugin, bundles what a stylesheet imports, and lets packages write CSS on demand.
---

# The CSS trimmer that does not break your pages

`frisket` is for a site that ships a stylesheet it did not write, such as Bootstrap's or Bulma's, or one that has outgrown its own. It reads your project's files the way each language writes them, and drops each rule that needs a class, element, id, or attribute none of them use, keeping any rule it cannot be sure of.

A stylesheet ships every rule it has, because it cannot know which ones your pages use. Bootstrap holds the card, the carousel, and the twelve button sizes, whether your site shows one button or none. Trimming it by hand means reading your templates, guessing, and guessing again after every change. A trimmer that guesses wrong ships a page whose layout or menu quietly breaks.

## What it breaks: nothing, so far

Twenty-five small projects, each written the way one stack writes classes, give the HTML their pages render in each state they reach: a menu while it opens, a modal open, a table as the browser builds it. A rule is lost when a page needs it and the trimmed stylesheet no longer holds it. Both tools run with the setup their documentation gives:

| Stack                                                    | `frisket` loses | PurgeCSS loses |
| -------------------------------------------------------- | --------------- | -------------- |
| Vue's `<Transition>`                                     | 0 of 29         | 17 of 29       |
| Nuxt's page transitions, and Vue's `h(Transition)`       | 0 of 13         | 10 of 13       |
| React Transition Group's `<CSSTransition classNames>`    | 0 of 5          | 4 of 5         |
| A table written without `<tbody>`                        | 0 of 4          | 3 of 4         |
| A script that sets attributes and builds a table         | 0 of 6          | 3 of 6         |
| Markdown with Hugo, Jekyll, VitePress, and GitHub syntax | 0 of 9          | 7 of 9         |
| Django's `{{ form.as_p }}`                               | 0 of 9          | 8 of 9         |
| Rails's `form_with` and `link_to`                        | 0 of 8          | 6 of 8         |
| Angular Material's `<mat-slide-toggle>`                  | 0 of 5          | 3 of 5         |
| Next.js's `<Link>`, lucide-react, and a Radix trigger    | 0 of 8          | 6 of 8         |
| Vue Router's `<RouterLink>`, or `<router-link>`          | 0 of 12         | 8 of 12        |
| React Router's `<NavLink>`                               | 0 of 4          | 3 of 4         |
| Angular's reactive forms                                 | 0 of 3          | 2 of 3         |
| htmx and Phoenix LiveView                                | 0 of 8          | 6 of 8         |
| Headless UI, Alpine, Livewire, and `clsx`                | 0 of 37         | 0 of 37        |
| Blade's `@php`, Angular's `@let`, and Vue with Pug       | 0 of 26         | 0 of 26        |
| Bootstrap 5.3.9 and its script                           | 0 of 137        | 0 of 137       |
| Bulma 1.0.4 and its script                               | 0 of 76         | 0 of 76        |

Where neither loses anything, `frisket` also drops what no rule that stays reads: Bulma comes out at 21,008 bytes minified, where PurgeCSS's defaults leave 142,871. Every change to `frisket` runs these projects as tests. [Compared with PurgeCSS](comparison.md) has each row, the inputs, and the command that prints the table.

## What it does

It reads each file by its language, so a `<nav>` tag never keeps the class `.nav`. It judges the selectors trimmers often get wrong: escaped names such as `.md\:grid` and `.w-1\/2`, nested rules, `:has()`, and selectors that can never match, such as `.btn:not(.btn)`. When it cannot tell whether a rule is used, it keeps it, since a few bytes too many cost less than a broken page. What no file can show, such as the class Bootstrap's script adds when a dropdown opens, you name in `keep`. [How frisket decides](finding-classes.md) explains each choice.

It runs four ways, all from the same configuration:

- **A command**, `frisket build`, for a project with no bundler, such as a Django or Rails site. It writes one stylesheet, and with `--bundle` writes each file the stylesheet imports in its place, and copies the fonts and images it names beside it.
- **A Vite plugin**, `frisket/vite`, which swaps each import of a stylesheet it trims for its trimmed copy, updating it live while you work.
- **A PostCSS plugin**, `frisket/postcss`, for a build that runs PostCSS without Vite.
- **From code**, with `build()`, or in a web page with `frisket/browser`, which returns the stylesheet instead of writing it.

It also generates. A package can give a _preset_, rules such as `mt-*` for `mt-4`, and `frisket` writes only the classes your files name, with the variants they ask for, such as `md:mt-4`. [Writing a preset](writing-a-preset.md) shows how.

And it explains itself. `frisket why .nav` names the file that showed a class and what happened to each rule that names it, and `frisket check` tests what the trim removed against the HTML your site built, failing CI when a removed rule would have matched. [Why and check](why-and-check.md) shows both.

> [!WARNING]
>
> `frisket` is experimental: it is below 1.0, and the only projects that ship with it are the sites of this repository. A minor release may still change its options and their defaults, the messages it prints, and the CSS it writes, and `frisket/preset`, which presets build on, stays experimental after 1.0 too.

To try it before installing anything, [the playground](https://demo.codenhub.dev/frisket/) trims a stylesheet against markup you paste, in your browser, and tells why it dropped or kept each rule.

## Installation

```sh
pnpm add -D frisket lightningcss
```

`lightningcss` is optional: [the command](command.md#what-it-writes) minifies the stylesheet it writes with it, and a project that builds only through the Vite or PostCSS plugin, which leave minifying to the bundler, can leave it out. `frisket` is a build tool, so it belongs in `devDependencies`. Install it in the project that builds, beside the packages whose presets the configuration lists: a package's preset may import helpers from `frisket/preset`, so both have to resolve from your project.

## Quick start

A shop's page has a navbar, a dropdown, and a card with a button, in `templates/index.html`, and uses Bootstrap 5.3.9, installed from npm. One command, with no config, writes the part of Bootstrap the project uses:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

```text
/home/me/shop/static/app.css 10095 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 12245 of 280620 bytes, 95% trimmed
```

The stylesheet it wrote is 10,095 bytes, minified, where Bootstrap's is 280,620 laid out. Before you ship it, the dropdown needs `.show`, which only Bootstrap's script adds, so no file names it. Name it in a config file, with the other options, and the command runs with none:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  output: "static/app.css",
  keep: [".show"],
};
```

```sh
npx frisket build
```

That gives 10,163 bytes. [Getting started](getting-started.md) builds the same shop with the command, Vite, and PostCSS, and [Bootstrap's `keep` list](frameworks/bootstrap.md) names what its scripts add to the components they drive.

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

1. [Getting started](getting-started.md): one shop, trimmed with the command, with Vite, and with PostCSS.
2. [How frisket decides](finding-classes.md): what it reads in each language, when a rule stays, and what `keep` and `dropUnreferenced` change.
3. [Configuration](configuration.md): every key, its default, and the routes that read it.
4. [The command](command.md): `frisket build`, every option, what it writes, and each error.
5. [Why and check](why-and-check.md): asking why a rule stayed or went, and testing a trim against the built pages.
6. [Vite plugin](vite.md): setup, how imports are replaced, live update, and `vite build --watch`.
7. [PostCSS plugin](postcss.md): setup, its place before `postcss-import`, and the import-order rules it enforces.
8. [`build()` and `frisket/browser`](api.md): the same build from a script, or in a web page.
9. [Composing classes](composing.md): `@compose`, for a class of your own built from the classes your presets and stylesheets write.
10. [Writing a preset](writing-a-preset.md): the `Preset` type, with a complete preset that runs, for a package that takes part in a build.
11. [Troubleshooting](troubleshooting.md): a rule that is missing, a rule that should be gone, and every error message with its fix.
12. [Upgrading from 0.7](upgrading.md): each change that can break a 0.7 project, with the config before and after.

[Build tools](build-tools/index.md) has a page for each common build tool, from Astro and Next.js to Django and WordPress, with the setup that tool reads, tried with the version it names. [CSS frameworks](frameworks/index.md) lists the names Bootstrap's and Bulma's scripts add, for `keep`. If PurgeCSS trims your project today, [Moving from PurgeCSS](moving-from-purgecss.md) says what each of its options becomes.

When you need the exact signature of an export, the [API reference](reference/index.md) lists every export of `frisket`, `frisket/preset`, `frisket/vite`, `frisket/postcss`, and `frisket/browser`.

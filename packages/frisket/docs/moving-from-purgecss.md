---
title: Moving from PurgeCSS
description: What each PurgeCSS option, comment, and plugin becomes in frisket, with a config before and after, which options to delete, and the three that have no equivalent.
order: 16
---

# Moving from PurgeCSS

A PurgeCSS config is mostly a list of things it once got wrong: a safelist entry for the class a transition adds, an extractor for `md:flex`, a pattern someone added on a Friday evening. `frisket` reads files differently, so part of that list can go, and the rest is spelled another way. This page takes the options one by one, as PurgeCSS 9.1.0 has them. [Compared with PurgeCSS](comparison.md) shows what each tool keeps and drops, and where PurgeCSS is the better choice, which is worth reading before you move.

## A config, before and after

Take a site that lists its templates, keeps a few names its scripts add, and drops unused variables and keyframes:

```js
// purgecss.config.cjs
module.exports = {
  content: ["src/**/*.html"],
  css: ["src/app.css"],
  variables: true,
  keyframes: true,
  safelist: {
    standard: [/^modal-/, "btn-primary", "btn-danger"],
    deep: [/^prose$/],
    variables: ["--tone-info"],
    keyframes: ["spin"],
  },
};
```

In `frisket`, it is:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./src/app.css"],
  content: ["src/**/*.html"],
  scan: false,
  keep: [/^modal-/, ".btn-{primary,danger}", ".prose *", "--tone-info", "spin"],
  output: "dist/app.css",
};
```

`npx frisket build` writes `dist/app.css`. `frisket` stops at a key it does not know, so a PurgeCSS option left in the file is reported rather than ignored.

## What each option becomes

| PurgeCSS                               | `frisket`                                                                                                                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `css`                                  | [`stylesheets`](configuration.md#stylesheets-and-presets)                                                                                                            |
| `content`                              | Nothing, since `frisket` reads the whole project. To read only your list, keep [`content`](configuration.md#content) and add [`scan: false`](configuration.md#scan). |
| `skippedContentGlobs`                  | An entry of `content` that starts with `!`, such as `"!**/*.stories.*"`                                                                                              |
| `safelist`                             | [`keep`](configuration.md#keep), as [The safelist](#the-safelist) shows                                                                                              |
| `variables`, `keyframes`, `fontFace`   | [`dropUnreferenced`](configuration.md#dropunreferenced), on by default                                                                                               |
| `defaultExtractor`                     | Nothing. Names such as `md:flex` and `w-1/2` are read as they stand.                                                                                                 |
| `extractors`                           | Nothing for a language `frisket` [reads](finding-classes.md#each-file-by-its-language), or [`languages`](configuration.md#languages) for another                     |
| `dynamicAttributes: ["aria-selected"]` | `keep: ["[aria-selected]"]`. An attribute's value is never required, so an attribute your files write needs no entry.                                                |
| `rejected`, `rejectedCss`              | [`report`](configuration.md#report), a file with each selector dropped and why                                                                                       |
| `sourceMap`                            | [`sourceMap`](configuration.md#sourcemap)                                                                                                                            |
| `output`                               | [`output`](configuration.md#output), which names one file rather than a folder                                                                                       |
| `blocklist`, `safelist.greedy`         | [Nothing](#what-has-no-equivalent)                                                                                                                                   |

**If you never turned `variables`, `keyframes`, or `fontFace` on**, `frisket` drops more than PurgeCSS did: the custom properties, keyframes, and fonts nothing reads. A name only a script builds, such as `` `--tone-${tone}` ``, goes in `keep`. To move in two steps, set `dropUnreferenced: false` first and remove it later.

## The safelist

Start with an empty `keep`, rather than a copy of the safelist. Many safelists name classes `frisket` finds on its own: Vue's `fade-enter-active`, `custom-block` in Markdown, or the `a` that `<Link>` renders. Build, then ask `npx frisket why .fade-enter-active` about each entry you had, and add only those it reports as dropped.

If your safelist comes from `purgecss-with-wordpress`, take the `keep` list of [WordPress](build-tools/wordpress.md) in its place. It names the classes WordPress adds, and leaves out patterns such as `/^(.*)?-?single(-.*)?$/`, which also match a theme's own names.

An entry of `keep` is written as a selector writes it, so a class needs its dot:

| `safelist`                              | `keep`            | What it keeps                                                         |
| --------------------------------------- | ----------------- | --------------------------------------------------------------------- |
| `["show"]`                              | `[".show"]`       | The class `show`                                                      |
| `["table"]`                             | `["table"]`       | The element `table`                                                   |
| `standard: [/^modal-/]`                 | `[/^modal-/]`     | Each class, id, element, and attribute whose name the pattern matches |
| `standard: ["col-1", "col-2", "col-3"]` | `[".col-{1..3}"]` | The three classes                                                     |
| `deep: [/^prose$/]`                     | `[".prose *"]`    | `.prose`, and every rule inside it                                    |
| `variables: ["--tone-info"]`            | `["--tone-info"]` | The custom property                                                   |
| `keyframes: ["spin"]`                   | `["spin"]`        | `@keyframes spin`                                                     |

> [!WARNING]
>
> `"show"` without its dot is a valid entry: it names an element, a keyframes rule, or a font called `show`. The build does not fail, and the class `show` is still dropped.

`deep` takes a pattern, and ` *` takes a name, so write one entry for each name the pattern stood for, or use braces, as in `".{prose,article} *"`.

An entry of `keep` stands in for one missing name, not for a whole selector. `".modal-open"` keeps `.nav .modal-open` only when a file shows `nav` too.

## Comments in a stylesheet

`frisket` reads comments of its own, and PurgeCSS's are ordinary comments to it, so the rules they protected are dropped until you change them:

| PurgeCSS                                                      | `frisket`                                               |
| ------------------------------------------------------------- | ------------------------------------------------------- |
| `/* purgecss ignore */` before a rule                         | `/* frisket keep */` before the rule                    |
| `/* purgecss ignore current */` inside a rule                 | `/* frisket keep */` before the rule                    |
| `/* purgecss start ignore */` and `/* purgecss end ignore */` | `/* frisket keep start */` and `/* frisket keep end */` |

Search your stylesheets for `purgecss` before the first build. [Keeping a rule from its stylesheet](configuration.md#keeping-a-rule-from-its-stylesheet) has the rules.

## In your build

- **PostCSS.** Replace `@fullhuman/postcss-purgecss` with [`frisket/postcss`](postcss.md), and move it: PurgeCSS usually comes last in `plugins`, while `frisket` goes first, before `postcss-import`.
- **Vite.** Use [`frisket/vite`](vite.md), which also trims while you work, instead of PurgeCSS's PostCSS or Rollup plugin.
- **webpack, Rspack, and Next.js.** Use `frisket/postcss`, as [Build tools](build-tools/index.md) shows for each. There is no webpack plugin.
- **The command.** `purgecss --config purgecss.config.cjs --output dist` becomes [`frisket build`](command.md), with `output` in the config.
- **A script.** `new PurgeCSS().purge(options)` becomes [`build()`](api.md), which returns the CSS and what it removed.

The plugins and the command need Node.js 24 or newer, where PurgeCSS 9.1.0 runs on 22.12.

## What has no equivalent

- **`safelist.greedy`** keeps a rule when a pattern matches anywhere in its selector, whatever else the rule needs. `keep` names what is missing instead, so `greedy: [/modal/]` becomes `/modal/` and any other name `frisket why` reports as missing.
- **`blocklist`** removes a rule though your files use its class. When a class is only named by a story, a test, or a fixture, leave that file out with a `!` entry in `content`. When a page does use the class, delete the rule from the stylesheet.
- **An extractor for Pug.** PurgeCSS publishes one. `frisket` reads a `.pug` file as a list of words, which keeps a little more than needed, or with a reader of yours, as [A language of your own](finding-classes.md#a-language-of-your-own) shows.

## Check the move

Compare the two outputs before you delete the old config. A difference is not a fault by itself: `frisket` drops `.nav` on a page that has a `<nav>` and no class `nav`, which PurgeCSS keeps. `npx frisket why .nav` gives the reason for each. Then test the trim against the pages your site built:

```sh
npm install -D htmlparser2 css-select
npx frisket check --pages "dist/**/*.html"
```

It fails when a rule the trim removed matches an element of a page, as [Checking the built pages](command.md#checking-the-built-pages) explains. What a script adds after the page loads is in no page, so open a menu and a modal or two yourself.

## Next

[How frisket decides](finding-classes.md) explains why each rule stays or goes, which is most of what differs. [CSS frameworks](frameworks/index.md) has the `keep` list for Bootstrap and Bulma, in place of the safelist you had for them.

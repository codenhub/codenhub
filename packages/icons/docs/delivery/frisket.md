---
title: frisket
description: The icons preset for frisket, which writes only the icons your files use, from Vite, PostCSS, or a command.
order: 3
---

# frisket

Without Tailwind CSS, the icons your markup uses reach a build through [`frisket`](https://docs.codenhub.dev/frisket/), a separate package that reads your project's files, finds the classes they name, and asks each package it lists, called a _preset_, for the rules those classes need. `@codenhub/icons/frisket` is this package's preset: given the icon classes found, it writes the base `.ic` rules and a mask rule for each icon, so a page with three icons gets about 10 KB of CSS rather than a whole family. Of the size, motion, and hover classes of the base rules, as `ic-lg`, `ic-anim-spin`, and `ic-on-hover`, it writes only those your files name, so write each one whole, as you write an icon class, rather than building it from pieces in a script. The preset supplies all five motion keyframes. By default, `frisket` drops the ones nothing uses. For example, `ic-lg` alone keeps none and `ic-anim-spin` keeps its spin animation.

`frisket` runs three ways, all from the same configuration:

| If your project…                                           | Route                                                           |
| ---------------------------------------------------------- | --------------------------------------------------------------- |
| Builds with Vite (or a Vite-based framework)               | [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/)       |
| Runs a PostCSS pipeline but not Vite (Next.js, others)     | [`frisket/postcss`](https://docs.codenhub.dev/frisket/postcss/) |
| Runs none of these, but can run a command before deploying | [`frisket build`](https://docs.codenhub.dev/frisket/command/)   |

This page covers what is particular to icons: the preset's options and where its CSS lands. How each route reads files, live updates, and its errors belong to `frisket`'s own documentation, linked above.

## Setup

Install `frisket` beside this package. It is a build tool, so it belongs in `devDependencies`:

```sh
pnpm add -D frisket
```

Then list the preset in a config file, with the families it resolves against:

```js
// frisket.config.mjs
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";

export default {
  presets: [icons({ defaultPrefix: "lucide", families: [lucide] })],
};
```

Each route takes that configuration. With Vite:

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

With PostCSS, before `postcss-import` when you use it:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default { plugins: [frisket(config)] };
```

Or with the command, which reads the project's files, and the files you name besides, and writes one stylesheet:

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

[Configuration](https://docs.codenhub.dev/frisket/configuration/) covers the config file, its `content` option, for files outside the project, and `scan: false`, which reads only the files `content` names.

## Options

| Option          | Purpose                                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `families`      | Families to resolve against, such as the default export of `@codenhub/icons/data/lucide`. Nothing is included by default, the brand families neither. |
| `defaultPrefix` | Family an unqualified name, such as `ic-heart`, resolves against. There is no default.                                                                |
| `prefix`        | Class prefix. Defaults to `ic`.                                                                                                                       |
| `strokeWidth`   | Default for stroke-based families whose classes carry no modifier.                                                                                    |
| `injectBase`    | Whether to write the base `.ic` rules. Defaults to `true`.                                                                                            |
| `attribution`   | `auto` or `off`. See [Licensing](../licensing.md).                                                                                                    |

A family is a JavaScript value, so a set adopted with [`adoptIconifySet`](../javascript-api.md#third-party-icon-sets) goes in `families` like a bundled one.

## Where the CSS lands

The preset writes its rules as a stylesheet of its own, delivered beside the `@codenhub/icons` import rather than in place of it. That import keeps meaning one thing everywhere: the base rules.

- **Vite** serves the rules as the module `virtual:icons.css` and links it from every HTML page it serves or builds. A build with no HTML page of its own, such as a framework that writes its own HTML, imports the module from its JavaScript entry instead: `import "virtual:icons.css";`. [Frameworks](../frameworks/index.md) shows where for each.
- **PostCSS** appends the rules to the end of each stylesheet that has `@import "@codenhub/icons";`. Import it from one global stylesheet, and the rules arrive once.
- **The command** writes the rules into its output file, after any preset listed before this one. Link that file; it already holds the base rules, so nothing else is imported.

```css
/* With Vite or PostCSS */
@import "@codenhub/icons";
```

That import carries the base rules, and the preset writes them as well unless `injectBase` is `false`. With Vite or PostCSS, `injectBase: false` ships them once, except under Next.js with Turbopack, which drops that import: keep the default there, as [Next.js](../frameworks/nextjs.md) shows. Keep the default with the command, whose output is the only stylesheet you link.

## Finding classes

`frisket` claims every word shaped like an icon class, as `ic-heart`, `md:ic-lg`, or `ic-lucide-heart/1.5`, in the files it reads: the whole project, on every route, and the files you name besides. [Finding classes](https://docs.codenhub.dev/frisket/finding-classes/) says which files those are.

Write every icon class out in full: a class assembled at runtime, such as `` `ic-${name}` ``, is not in any file, so its icon gets no rule. When the name comes from data, list each class it can take in full in a file `frisket` reads, or use [one module per icon](vite.md#one-module-per-icon) with Vite.

A class that resolves to no icon, such as a misspelled `ic-lucide-hart`, gets no rule and stops nothing: a word that only looks like a class, such as `ic-` text in a comment, would otherwise stop a build.

## See also

- [Delivery methods](index.md) — how the methods compare.
- [Inline SVG](vite.md) — the next delivery method, for icons as `<svg>` elements with no stylesheet.
- [`frisket`](https://docs.codenhub.dev/frisket/) — the routes, their configuration, and their errors.

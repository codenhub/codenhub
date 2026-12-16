---
title: Vite
description: Shipping only the classes your pages use from a Vite project that does not run Tailwind, with frisket's Vite plugin and the package's source.
order: 6
---

# Vite

The compiled stylesheet holds every class the package has, so a settings page that uses a few buttons, a card, and a form ships the tables, tooltips, and alerts too, in case it changes its mind. In a Vite project that does not run Tailwind CSS, [frisket](https://docs.codenhub.dev/frisket/)'s Vite plugin fixes that without touching your imports. frisket is a separate package that writes only the CSS a project uses, and this package gives it a _source_: `styles()` from `@codenhub/styles/frisket`, which tells frisket which words are StyleKit classes and writes their rules. When Vite starts, the plugin reads your project's files for class names and swaps the stylesheet you import for one with only the StyleKit classes those files use, and the [Tailwind utilities](./without-a-bundler.md#tailwind-utilities) they name, such as `flex` and `mt-4`. There is no command to run and no output file to name: you add the plugin to `vite.config.ts`, and the rest of the project stays as it was.

A project that already runs Tailwind CSS v4 does not need the plugin. Its own build trims the [source entrypoint](./tailwind.md) the same way. A project without Vite, with another bundler or none, writes the trimmed stylesheet with the [`frisket build` command](./without-a-bundler.md#build-only-the-classes-you-use) instead.

## Add the plugin

With the package installed as in [Setup](../setup.md#install), install frisket as a development dependency:

```sh
npm install --save-dev frisket
```

Then add its plugin to your Vite configuration, with this package's source:

```ts
// vite.config.ts
import styles from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ sources: [styles()] })],
});
```

`styles` is also exported by that name, as in `import { styles } from "@codenhub/styles/frisket"`. A project that also builds with the `frisket build` command keeps the object in a `frisket.config.mjs` file, and the plugin reads that file when it is given no argument, so the two never disagree:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default { sources: [styles()] };
```

```ts
// vite.config.ts
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket()],
});
```

[frisket's configuration](https://docs.codenhub.dev/frisket/configuration/) shows how to add another package's source or a stylesheet of your own beside this one.

Keep the import you already have, from your JavaScript entry or your global stylesheet:

```ts
// main.ts
import "@codenhub/styles";
```

```css
/* app.css */
@import "@codenhub/styles";
@import "@codenhub/styles/aesthetics/neobrutalism";
```

That is the whole setup. `vite` and `vite build` now serve and ship a stylesheet trimmed to the classes the settings page names: `section`, `stack`, `text-title`, `btn`, and the rest, and none of the components it never uses. On a page with one `btn primary` button, the trimmed stylesheet is about 34 KB minified (7 KB with gzip), where the complete one is about 249 KB (20 KB). Vite's own CSS minifier may add to both: for its default browser targets, Vite 8 writes a fallback beside each `light-dark()` color.

## Which imports are trimmed

The complete stylesheet, `/components`, `/native`, and the aesthetics are trimmed. `/theme` and `/palette` load whole, exactly as they do without the plugin:

| Import                                      | Through the plugin                           |
| ------------------------------------------- | -------------------------------------------- |
| `@codenhub/styles`                          | Trimmed to the classes your files use.       |
| `@codenhub/styles/aesthetics`               | Trimmed, each aesthetic to the classes used. |
| `@codenhub/styles/aesthetics/<name>`        | Trimmed to the classes used.                 |
| `@codenhub/styles/components` and `/native` | Trimmed to the classes your files use.       |
| `/theme` and `/palette`                     | Whole.                                       |
| The `/tw` paths                             | Left alone; they are Tailwind source.        |

Each is trimmed from its own file, so a trimmed `/components` still has no reset and no layout helpers, and a trimmed `/native` keeps its classless mappings.

The trimmed stylesheet holds what [`frisket build`](./without-a-bundler.md#what-the-stylesheet-holds) writes for this package: the theme and its tokens, the reset where the stylesheet has one, which `/components` does not, the base rules every component relies on, the four classes kept whether or not a file names them (`.dark`, `.theme-dark`, `.theme-light`, and `.disabled`), each StyleKit class your files use, and each [Tailwind utility](./without-a-bundler.md#tailwind-utilities) they name, written into whichever of `@codenhub/styles`, `/components`, and `/native` you import, and never into an aesthetic. It is always minified. An aesthetic you import is trimmed the same way, to its rules for the classes your files use. The import already says which aesthetics you want, so `styles()` needs no `aesthetics` option here; that option is for the command, which has no import to read.

How an import is replaced, where Vite resolves it, and what happens when your own `resolve.alias` already maps `@codenhub/styles` are the plugin's, so [frisket's Vite plugin](https://docs.codenhub.dev/frisket/vite/) explains them. One case to know: a Sass `pkg:` URL, as in `@use "pkg:@codenhub/styles"`, is resolved by Sass without asking Vite, so the whole stylesheet ships. Write `@use "@codenhub/styles"` instead.

## Which files are read

Everything under Vite's root is read, as Tailwind's automatic source detection reads a project, less what reading would only add classes your pages do not use: what your `.gitignore` excludes, `node_modules`, Vite's build output, stylesheets, and binary files. [frisket's Finding classes](https://docs.codenhub.dev/frisket/finding-classes/) lists each rule. The plugin's `content` option adds files outside the root, such as a shared component folder in a monorepo, as in `frisket({ sources: [styles()], content: ["../../packages/ui/src/**/*.{vue,ts}"] })`.

This package's source also skips any copy of the package's own files, such as a stylesheet `chs build` or `frisket build` wrote, a copy of its class list, or a file copied from its `dist/`, by the rules in [How classes are found](./without-a-bundler.md#how-classes-are-found). Each names every class the package has and would keep the whole stylesheet.

Class names are found as words: a class written whole in any file counts, outside a comment or a page's prose, and a class your code assembles while rendering, as in `` `btn ${tone}` ``, is never found. [How classes are found](./without-a-bundler.md#how-classes-are-found) explains the rules and the two ways out. One of them gets easier here: a safelist is any text file under the root, such as `stylekit-classes.txt` with one class name per line, and the plugin reads it like the rest, with no option to set. The ten variant prefixes, such as `md:lg` and `hover:primary`, work as [Variants](./without-a-bundler.md#variants) describes.

frisket also drops the rules for elements and attributes your files never show, so `[data-theme=dark]` goes when nothing in your files writes `data-theme`, while `.theme-dark` stays. When a script outside your files sets one of these attributes, such as a theme switcher from another package setting `data-theme`, `data-contrast`, or `data-motion` on `<html>`, name it in frisket's [`keep`](https://docs.codenhub.dev/frisket/configuration/#keep), as in `frisket({ sources: [styles()], keep: ["[data-theme]"] })`.

While the dev server runs, saving a file that names a new class updates the stylesheet in place, and removing the last use of a class drops its rule. [frisket's Vite plugin](https://docs.codenhub.dev/frisket/vite/#live-update) describes live updates, `vite build --watch`, the cache folder the trimmed files are written to, and each error the plugin can stop Vite with.

## Requirements

- **frisket:** 0.7.x. The package lists frisket as an optional peer dependency, `^0.7.0`, so installing the package never installs frisket. Below 1.0, a caret range accepts patches only, so npm refuses another minor version of frisket, such as 0.6 or 0.8, beside this version with `ERESOLVE`. Up to its version 0.16, this package accepted frisket `^0.3.0 || ^0.4.0 || ^0.5.1`.
- **Vite:** the versions frisket's plugin supports, 5.0.0 or newer.
- **Node.js:** 24 or newer on the machine that runs Vite.
- **Tailwind:** none. A project that runs Tailwind CSS v4 trims through the [source entrypoint](./tailwind.md) and does not need the plugin.

`styles({ aesthetics: ["nope"] })` throws `unknown aesthetic "nope"; choose from ...` when Vite loads the configuration, naming the aesthetics this version ships, so a typo stops Vite rather than shipping a stylesheet without its aesthetic.

## Moving from `viteStyles`

Up to 0.12.0, the package carried its own Vite plugin, `viteStyles` from `@codenhub/styles/vite`. 0.13.0 removes it: frisket's plugin does the same work with this package's source, and with the sources of other packages beside it. Install frisket, then, in `vite.config.ts`, replace the `viteStyles` import and its plugin with frisket's plugin and this package's source, and move any `content` you gave `viteStyles` to it:

```ts
// vite.config.ts
import styles from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ sources: [styles()], content: ["../../packages/ui/src/**/*.{vue,ts}"] })],
});
```

Your imports, the imports that are trimmed, and the stylesheet they are trimmed to stay the same. The messages Vite prints start with `frisket/vite:` rather than `@codenhub/styles/vite:`, and the trimmed files move from `node_modules/.vite/codenhub-styles/` to frisket's own folder in Vite's cache.

## Verifying it worked

Render one styled element, as in [Integrating → Verifying it worked](./index.md#verifying-it-worked):

```html
<button class="btn primary">Save changes</button>
```

A rounded button filled with the primary color means the stylesheet loaded. To see the trimming, run `vite build` and compare the size it prints for the CSS file in `dist/assets/` with the size it prints without the plugin.

## Next

Return to the main path: [Building a screen](../concepts.md) adds the first card and form to the settings page. Each class you add there lands in the stylesheet as soon as you save.

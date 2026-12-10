---
title: Without a bundler
description: Linking the compiled stylesheets from plain HTML, Rails, Laravel, Django, or any server-rendered app, and building only the classes you use with frisket.
order: 7
---

# Without a bundler

The compiled stylesheets are finished CSS: each one is a single file with no `@import` and no reference to another file, and every image it draws is embedded as a `data:` URL: the checkbox tick and dash masks, and the SVG lens filters `.glass-liquid` uses. A page can load one with a plain `<link>` tag, from any server, with no build step, and the stylesheet makes no further requests.

What needs a build tool is the import _name_. `@import "@codenhub/styles"` names a package, and finding the file behind that name — `node_modules/@codenhub/styles/dist/index.css` — is done by Node-aware tooling such as Vite, webpack, or the Tailwind CLI, which read the package's `exports` map. A browser does not: it resolves an `@import` URL against the stylesheet that contains it and a `<link href>` against the page, so a bare package name becomes a request for a path that does not exist. Without a bundler, link the file by its path instead.

The `/tw` entrypoints are Tailwind source and need a Tailwind build. `/aesthetics/tw` is the exception, plain CSS with nothing for Tailwind to process, but without a bundler link the compiled `dist/aesthetics/` files instead, as below. This page is for a page that has no Node.js CSS build: plain HTML, Rails, Laravel, Django, or any server-rendered app. There are two paths:

1. **Link the compiled stylesheet.** It needs nothing but static files. You ship every class, whether your pages use it or not.
2. **Build a stylesheet with the `frisket build` command and this package's source.** It scans your templates and writes a stylesheet with only the classes they use. See [Build only the classes you use](#build-only-the-classes-you-use).

## Which file to link

Each compiled import path is one file in the package's `dist/` folder:

| Import path                     | File                                                              |
| ------------------------------- | ----------------------------------------------------------------- |
| `@codenhub/styles`              | `dist/index.css`                                                  |
| `@codenhub/styles/theme`        | `dist/theme.css`                                                  |
| `@codenhub/styles/components`   | `dist/components.css`                                             |
| `@codenhub/styles/native`       | `dist/native.css`                                                 |
| `@codenhub/styles/palette`      | `dist/palette.css`                                                |
| `@codenhub/styles/aesthetics`   | `dist/aesthetics/index.css`                                       |
| `@codenhub/styles/aesthetics/*` | `dist/aesthetics/<name>.css`, such as `dist/aesthetics/pixel.css` |

Link one base file, not several, since they overlap, and any aesthetics you use. Their order does not matter, because every file declares the [cascade layers](../setup.md#cascade-layers) before using one. [Setup → All entrypoints](../setup.md#all-entrypoints) explains what each one contains.

## From a CDN

jsDelivr and unpkg serve every file of every published npm version, so a page can link one with nothing installed:

```html
<head>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@codenhub/styles@0.11.0/dist/index.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@codenhub/styles@0.11.0/dist/aesthetics/pixel.css" />
</head>
```

Put the exact version in the URL. Without one, the CDN serves the latest release, and below 1.0 a minor release may rename or remove a class; see [Versioning](../index.md#versioning).

## From your own server

Install the package, then serve its `dist/` folder as static files:

```sh
npm install @codenhub/styles
```

How a framework serves a folder from `node_modules` differs, so each one is below. Where the framework reads the folder in place, as Rails and Django do, upgrading the package and redeploying is all an update takes.

### Plain HTML

Copy `node_modules/@codenhub/styles/dist` into the folder your server publishes, then link it:

```html
<link rel="stylesheet" href="/vendor/codenhub-styles/index.css" />
```

Repeat the copy after each upgrade, for example from an npm `postinstall` script.

### Ruby on Rails

A Rails app built with `cssbundling-rails` already runs a bundler: import the package from `app/assets/stylesheets/application.css` as in [Setup → Import the stylesheet](../setup.md#import-the-stylesheet).

With Propshaft and no CSS bundler, add the package's folder to the asset paths:

```ruby
# config/initializers/assets.rb
Rails.application.config.assets.paths << Rails.root.join("node_modules/@codenhub")
```

Then link it from the layout, by its path below that folder:

```erb
<%# app/views/layouts/application.html.erb %>
<%= stylesheet_link_tag "styles/dist/index" %>
<%= stylesheet_link_tag "styles/dist/aesthetics/pixel" %>
```

Point the path at `node_modules/@codenhub` rather than at `dist/` itself. Propshaft serves files by their path below each asset folder, so adding `dist/` directly would publish a bare `index.css` that collides with any `index.css` of your own.

The files you link are in `dist/`, which holds finished CSS with no `@import` to resolve, plus an empty `index.d.cts` for TypeScript and the package's frisket source with the files it reads. The Tailwind source lives in `tw/`, outside `dist/`, so a static pipeline that serves or fingerprints `dist/` meets no `@import` it cannot resolve.

### Django

Add the folder to `STATICFILES_DIRS` under a prefix, which keeps its file names apart from your own static files:

```python
# settings.py
STATICFILES_DIRS = [
    ("codenhub-styles", BASE_DIR / "node_modules/@codenhub/styles/dist"),
]
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'codenhub-styles/index.css' %}" />
```

Point the prefix at `dist`, not at the package folder. `dist/` holds finished CSS with no `@import` to resolve, plus an empty `index.d.cts` for TypeScript and the package's frisket source with the files it reads, which the storage copies as they are, so `collectstatic` also works with `ManifestStaticFilesStorage`, which fingerprints each file and rewrites the references inside it. The package folder also holds the Tailwind source in `tw/`, whose `@import "tailwindcss/..."` lines that storage cannot resolve.

### Laravel

A Laravel app runs Vite by default, so it has a bundler: import the package from `resources/css/app.css` as in [Setup → Import the stylesheet](../setup.md#import-the-stylesheet), and load that file with the `@vite` directive as usual.

## Build only the classes you use

[frisket](https://docs.codenhub.dev/frisket/), a separate package, reads your templates for class names and writes one stylesheet with only the CSS they use. This package gives it a _source_, `styles()` from `@codenhub/styles/frisket`, which tells frisket which words are StyleKit classes and writes their rules, minified. A page that uses one button gets about a seventh of the full stylesheet; the exact size depends on which classes you use, since each component brings the shared rules it relies on.

The command works with a bundler too. A project whose bundler does not run Tailwind, such as a webpack build, can write the stylesheet into its sources, `--output src/stylekit.css`, and import that file where it would import `@codenhub/styles`. A Vite project gets the same stylesheet from [frisket's Vite plugin](./vite.md), with no command to run and no file to import, and a project that runs Tailwind CSS v4 gets the same trimming from the [source entrypoint](./tailwind.md); neither needs the command.

It needs Node.js 24 or newer on the machine that builds the CSS, whether that is your laptop, a CI job, or a deploy step, and no Tailwind. Install both packages as development dependencies from your project root; npm creates a `package.json` if you have none:

```sh
npm install --save-dev @codenhub/styles frisket
```

Then list this package's source in a `frisket.config.mjs` file at your project root:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles()],
};
```

The stylesheet the command writes is plain CSS, so the servers that serve your site need neither Node.js nor the packages. Add the build to your `package.json` scripts, where the installed command is on the path by its name:

```json
{
  "scripts": {
    "build:css": "frisket build --content \"app/views/**/*.erb\" --output public/stylekit.css"
  }
}
```

Then run it from your project root, where it finds `frisket.config.mjs`:

```sh
npm run build:css
```

To run it once without a script, use `npx frisket build --content "app/views/**/*.erb" --output public/stylekit.css`. On success the command prints one line, the absolute path it wrote and the file's size in bytes:

```text
/home/you/shop/public/stylekit.css 24497 bytes
```

Link that file from your layout like any static stylesheet.

Each example below reads the scripts that add classes in the browser too, such as `.active` or `.indeterminate` on a [progress bar](../usage/feedback.md#show-progress), since a class no file the build reads names is left out. Leave that `--content` out if your scripts add none, since a glob that matches nothing fails the build.

### Rails views

```json
"build:css": "frisket build --content \"app/views/**/*.erb\" --content \"app/helpers/**/*.rb\" --content \"app/javascript/**/*.js\" --output public/stylekit.css"
```

```erb
<%# app/views/layouts/application.html.erb %>
<link rel="stylesheet" href="/stylekit.css" />
```

### Laravel Blade views

```json
"build:css": "frisket build --content \"resources/views/**/*.blade.php\" --content \"resources/js/**/*.js\" --output public/css/stylekit.css"
```

```blade
{{-- resources/views/layouts/app.blade.php --}}
<link rel="stylesheet" href="{{ asset('css/stylekit.css') }}" />
```

### Django templates

A Django project keeps templates in a project-level `templates/` folder, in each app's own `templates/` folder, or both. Give one `--content` for each place yours live, and leave out any place you do not use, since a glob that matches nothing fails the build:

```json
"build:css": "frisket build --content \"templates/**/*.html\" --content \"shop/templates/**/*.html\" --content \"static/js/**/*.js\" --output static/stylekit.css"
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'stylekit.css' %}" />
```

Write the output into a folder listed in `STATICFILES_DIRS`, here `static/`, so `collectstatic` picks it up. The settings above list only the package's folder, so add `BASE_DIR / "static"` to that list if your project does not have it yet.

### Options

The command's options are frisket's: `--content` (`-c`) names the files to read, once per glob, `--output` (`-o`) the stylesheet to write, `--config` another config file, and `--no-minify` writes one declaration to a line, for reading the output. Quote every glob, with `\"` inside a `package.json` script, or your shell expands it into a list of files before the command sees it. [frisket's command](https://docs.codenhub.dev/frisket/command/) explains each option, how a glob is read, and when the command refuses to replace an existing file. A stylesheet `chs build` wrote before 0.13.0 is replaced like one frisket wrote, so the output path can stay.

`content` in the config file lists globs the command always reads, beside the ones `--content` adds, as [frisket's configuration](https://docs.codenhub.dev/frisket/configuration/#content) describes.

`styles()` takes one option, `aesthetics`, which adds [aesthetics](../usage/aesthetics.md) after the package's own rules: `neobrutalism`, `glass`, `pixel`, `chunky-tile`, `cyber`, or `sketch`.

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles({ aesthetics: ["glass", "pixel"] })],
};
```

Aesthetics are opt-in because the build cannot tell from your templates which one you want: each is added when you ask for it, less its rules for classes your templates do not use, and none is included when you do not. A name the package does not ship stops the build with `cannot load frisket.config.mjs: unknown aesthetic "<name>"; choose from ...`, naming the ones this version ships. They are lowercase and hyphenated, as in `chunky-tile`.

### What the stylesheet holds

The output starts with frisket's head comment, `/*! frisket */`. Then comes this package's part, which fixes the order of the cascade layers before it uses them: the theme, its design tokens as CSS custom properties, the reset, the base rules every component relies on, and four classes whether or not a file names them: `.dark`, `.theme-dark`, and `.theme-light`, which switch the theme, and `.disabled`. On top of that comes each StyleKit class the files the build reads use, and each [Tailwind utility](#tailwind-utilities) they name, then each aesthetic `aesthetics` lists. Any other class a script adds in the browser, such as `.active` or `.indeterminate` on a progress bar, is kept only when a file the build reads names it, so give your scripts a `--content` too. The package's part is built from the complete stylesheet, not from `/native`, so it has no classless mappings. With frisket 0.3 or 0.4, a build whose templates name every class writes the complete stylesheet, byte for byte, after frisket's head and, up to frisket 0.5, a statement of the layer order. frisket 0.5 and later also drop the rules for elements and attributes your files never show, so `[data-theme=dark]` goes when nothing in your files writes `data-theme`, while `.theme-dark` stays. When a script outside your files sets one of these attributes, such as a theme switcher from another package setting `data-theme`, `data-contrast`, or `data-motion` on `<html>`, name it in frisket's [`keep`](https://docs.codenhub.dev/frisket/configuration/#keep) in `frisket.config.mjs`, as in `keep: ["[data-theme]"]`.

### How classes are found

The build does not run your templates. It reads each file your `--content` globs match, collects every word that could be a class name, and writes the rules for the words that are StyleKit classes. frisket 0.3 and 0.4 read each file as plain text, as Tailwind CSS reads content. frisket 0.5 and later read each file by its language, as [frisket's finding classes](https://docs.codenhub.dev/frisket/finding-classes/) describes: a class in a `class` attribute, a script's string, or a file of a type it does not read by language, such as a Ruby helper or a text file, counts, while one in a comment or in a page's prose does not.

Only the files your globs match are read, so a class that only a script adds, as in `bar.classList.add("indeterminate")`, is found only when the script is one of them. Name your scripts with their own `--content`, such as `app/javascript/**/*.js`.

A class has to appear in a file as one whole word. `class="btn primary"`, `class: "btn primary"`, and `classes = ["btn", "primary"]` all work, and so does a class written before a colon or after one, as in Svelte's `class:primary={isPrimary}` or a Ruby hash's `btn: true`. A word that only looks like a class also counts: a string or, with frisket 0.3 or 0.4, a comment that says "card" adds the card's full rules to the stylesheet, which makes the file larger and changes nothing on the page.

A class name your code assembles while rendering never appears whole in any file, so the build cannot find it. In `class="btn <%= @order.priority %>"`, `btn` is found, but the intent is whatever `priority` holds at render time; if that is `destructive`, the button renders without its red. Two ways out:

- **Write class names whole.** Map each value to a complete class name in a file the build reads, such as `{ "urgent" => "destructive", "normal" => "neutral" }.fetch(@order.priority)` in a helper.
- **List them in a safelist file.** A plain text file with one class name per line, added with its own `--content`, such as `--content config/stylekit-classes.txt`. Keep it next to the code that builds the class names, so whoever changes one sees the other.

Some files a glob matches are not read for classes, because each names every class the package has and would keep the whole stylesheet: a file that starts with frisket's `/*! frisket */` comment, which every stylesheet the command writes does, so two builds over one folder never read each other, or with the package's `/*! @codenhub/styles` comment, which a stylesheet `chs build` wrote does; a list of class names copied from the package's `dist/purge/classes.json`, which 0.9.0 to 0.11.0 shipped; a copy of either of its tables, `dist/utilities.json` and `dist/classes.json`, from any version; and a file that is the same, byte for byte, as one the installed version ships in `dist/`, such as the copies `collectstatic` or Propshaft makes of it. A copy from another version of the package that starts with neither comment, such as an aesthetic or `theme.css` left in `STATIC_ROOT` by an earlier deploy, is still read, so keep your globs to your templates and scripts rather than the folder your static files are collected into.

### Variants

An intent, presentation, or modifier class can take one of fourteen prefixes, written as in Tailwind: `sm:`, `md:`, `lg:`, `xl:`, and `2xl:` apply it from that breakpoint up, `hover:`, `focus:`, `focus-visible:`, `focus-within:`, `active:`, and `disabled:` while the element is in that state, `group-hover:` while an ancestor with the class `group` is hovered, `motion-reduce:` when motion is reduced, as [Accessibility](../accessibility.md) describes for the `data-motion` attribute, and `dark:` wherever the dark theme applies, as [Theming → The dark: variant](../usage/theming.md#the-dark-variant) describes. `md:lg` makes a button large from the `md` breakpoint, and `hover:primary` gives it the primary intent on hover:

```html
<button class="btn sm md:lg ghost hover:soft">Save</button>
```

That covers intents such as `primary` and `destructive`, the fill and edge classes such as `soft` and `edged`, and modifiers such as `sm`, `lg`, `raised`, `pill`, `tight`, and `ruled`. The `disabled` class takes none: it is a state the element is in, so write it as the attribute or the class. Component classes such as `btn` and `card`, and the text and layout helpers, take no prefix. The [Tailwind utilities](#tailwind-utilities) take all fourteen, as in `md:flex`. `group` itself writes nothing: it only marks the element `group-hover:` reads, as in Tailwind:

```html
<a class="card group" href="/docs">Docs <span class="invisible group-hover:visible">→</span></a>
```

Each prefix is a fixed copy of those classes, built into the package, so the list is the common ones rather than all of Tailwind's. The package does not stack prefixes, as in `md:hover:primary`, and offers no other ones, such as `print:` or `peer-hover:`. Such a class is not styled, and the element renders without it.

### Tailwind utilities

The build also writes the layout, spacing, sizing, and type utilities of Tailwind CSS your files name, with Tailwind's names and values, so the same markup looks the same in a project that runs Tailwind. `mt-4` is `margin-top: calc(var(--spacing) * 4)`, 1rem, and follows the `--spacing` token as the components do:

```html
<div class="flex flex-col gap-4 md:flex-row">
  <div class="card p-6 max-w-md mx-auto">…</div>
</div>
```

They are a fixed list, not all of Tailwind:

- **Display and layout:** `block`, `inline-block`, `inline`, `flex`, `inline-flex`, `grid`, `inline-grid`, `contents`, `flow-root`, `table`, `hidden`, `visible`, and `invisible`; `flex-row`, `flex-col`, and their `-reverse` forms, `flex-wrap`, `flex-wrap-reverse`, `flex-nowrap`, `flex-1`, `flex-auto`, `flex-initial`, `flex-none`, `grow`, `grow-0`, `shrink`, `shrink-0`, and `order-1` to `order-12` with `order-first`, `order-last`, and `order-none`; `grid-cols-1` to `grid-cols-12` and `grid-rows-1` to `grid-rows-12`, each with `-none`, `col-span-1` to `col-span-12` and `row-span-1` to `row-span-12`, each with `-full`, `col-start-*`, `col-end-*`, `row-start-*`, and `row-end-*` from 1 to 13 and `auto`, and `grid-flow-row`, `grid-flow-col`, and their `-dense` forms.
- **Alignment:** `items-*`, `justify-*`, `justify-items-*`, `justify-self-*`, `self-*`, `content-*`, and `place-*`, with Tailwind's keywords, the `-safe` forms included.
- **Spacing and size:** padding (`p-*`, `px-*`, `pt-*`, and the other sides), margin (`m-*`, `mx-*`, `mt-*`, and the other sides), `gap-*`, `gap-x-*`, `gap-y-*`, the offsets `inset-*`, `top-*`, `right-*`, `bottom-*`, and `left-*`, `w-*`, `h-*`, `size-*`, `min-w-*`, `min-h-*`, `max-w-*`, and `max-h-*`, and `basis-*`. Each takes the steps 0 to 12, with the halves 0.5, 1.5, 2.5, and 3.5, as in `px-1.5`, then 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, and 96, and `px`. The offsets, sizes, and `basis-*` also take the fractions 1/2, 1/3, 2/3, 1/4, and 3/4, as in `w-1/2` and `inset-x-1/4`. Margin, the offsets, and `basis-*` also take `auto`, as in `mx-auto`, and `basis-*` takes `full`. `w-*` and `h-*` also take `full`, `auto`, `screen`, `fit`, `min`, and `max`, as in `w-full` and `w-fit`, `size-*` takes `full`, `auto`, `fit`, `min`, and `max`, `h-dvh` and `min-h-dvh` take the dynamic viewport, `min-w-full`, `min-h-full`, and `min-h-screen` are there, and `max-w-full`, `max-w-none`, `max-w-prose`, `max-h-full`, and `max-h-screen`.
- **Position and overflow:** `static`, `relative`, `absolute`, `fixed`, `sticky`, `z-0`, `z-10`, `z-20`, `z-30`, `z-40`, `z-50`, and `z-auto`, and `overflow-*`, `overflow-x-*`, and `overflow-y-*`.
- **Type:** `text-left`, `text-center`, `text-right`, `text-justify`, `text-start`, `text-end`, the sizes `text-xs` to `text-9xl`, `font-sans`, `font-serif`, `font-mono`, the weights `font-thin` to `font-black`, `leading-*` and `tracking-*` by Tailwind's names, such as `leading-tight` and `leading-none`, `max-w-3xs` to `max-w-7xl`, `underline`, `no-underline`, `italic`, `not-italic`, `uppercase`, `lowercase`, `capitalize`, `normal-case`, `truncate`, and `whitespace-normal`, `whitespace-nowrap`, `whitespace-pre`, `whitespace-pre-line`, `whitespace-pre-wrap`, and `whitespace-break-spaces`.
- **Negative margins and offsets:** each margin and offset step but 0 with a minus, as in `-mt-4` and `-mx-px`, and the offsets' fractions, as in `-top-1/2`.
- **Aspect ratio and cursor:** `aspect-auto`, `aspect-square`, and `aspect-video`, and `cursor-*` with each of Tailwind's keywords, such as `cursor-pointer`, `cursor-not-allowed`, and `cursor-grab`.

A utility that reads a theme value the package does not declare, such as `--container-md` for `max-w-md`, brings that value, and only the values your utilities read are written. The utilities sit in the `utilities` layer where Tailwind sorts them among the package's own rules, so `class="btn mt-4"` resolves as it does in a project that compiles the [source entrypoint](./tailwind.md).

Anything else is not styled, and the element renders without it: color and border utilities, such as `text-red-500` and `border-2`, since the [intent and presentation classes](../concepts.md#intent-which-color) own color; a step off the list, such as `mt-13`; a negative step on anything but margin and the offsets, such as `-translate-x-4`; an arbitrary value, such as `mt-[13px]`; another decimal, such as `mt-4.5`; another fraction, or one on spacing, such as `w-1/5` or `p-1/2`; and stacked prefixes, such as `md:hover:flex`.

### What it does not do

- **Not all of Tailwind.** Only the [utilities above](#tailwind-utilities) are written. For layout, StyleKit's own [layout helpers](../usage/content-and-layout.md) are in the build like any other class. A project that wants the rest of Tailwind's utilities, its other variants, or prefixes stacked runs Tailwind itself and imports the [source entrypoint](./tailwind.md), which gives all three.
- **No watch mode.** It builds once and exits. Run it again after you change a template, from a script, or from a file watcher your framework or editor already has. A class the stylesheet does not have yet leaves its element unstyled until the next build.
- **No custom theme.** You cannot add your own `@theme` values, `@utility` definitions, or Tailwind plugins. To change the look, override the custom properties in a stylesheet of your own loaded after this one, as [Customizing](../usage/customizing.md) describes. That stylesheet can go through the same build, as a `css(file)` source beside `styles()`, as [frisket's configuration](https://docs.codenhub.dev/frisket/configuration/#a-stylesheet-of-your-own-cssfile) describes.

### In a deploy

Build the stylesheet before whatever step collects or fingerprints your assets, such as `rails assets:precompile`, `php artisan optimize`, or `python manage.py collectstatic`. Either commit the output, so the servers need no Node.js at all at the cost of a generated file someone has to remember to rebuild, or build it on deploy, so the build machine needs Node.js 24 or newer.

Pin the versions. Below 1.0 a minor release may rename or remove a class, so the same command can write a different stylesheet with a newer version. The output depends on nothing but the versions of the two packages, your configuration, and your templates, so commit `package.json` and the lockfile npm writes, and install with `npm ci` on the build machine, so every build uses the versions you tested.

### When the build fails

Every failure prints one line starting with `frisket:` to standard error and exits with status 1, without writing the output file, so a deploy script stops instead of shipping a stale or empty stylesheet. The line says what went wrong and what to do, and [frisket's command](https://docs.codenhub.dev/frisket/command/#errors) lists each one. Two come from this package:

- **`cannot load frisket.config.mjs: unknown aesthetic "<name>"; choose from ...`.** Pick one of the names listed.
- **`frisket.config.mjs: source 1 is not a source; it needs a name, isClass, and css.`** The config lists `styles` where `styles()` was meant. Call it.

## Moving from `chs build`

Up to 0.12.0, the package carried its own command, `chs build`. 0.13.0 removes it: `frisket build` does the same work with this package's source, and with the sources of other packages beside it. To move a project:

1. Install frisket: `npm install --save-dev frisket`.
2. Write the `frisket.config.mjs` above. Move each `--aesthetic <name>` into `styles({ aesthetics: [...] })`.
3. In each script, replace `chs build` with `frisket build`, and drop the `--aesthetic` flags. `--content`, `-c`, `--output`, `-o`, and `--no-minify` keep their meaning.

The output path can stay: `frisket build` replaces a stylesheet `chs build` wrote. The new stylesheet starts with frisket's head, then holds the same rules as before.

## Verifying it worked

Render one styled element, as in [Integrating → Verifying it worked](./index.md#verifying-it-worked):

```html
<button class="btn primary">Save changes</button>
```

A rounded button filled with the primary color means the stylesheet loaded. If the button looks like the browser default, open the browser's network panel: a `404` on the stylesheet means the path or the static-file setup is wrong.

## Next

Return to the main path: [Building a screen](../concepts.md) adds the first card and form to the settings page. [Setup → All entrypoints](../setup.md#all-entrypoints) lists every other stylesheet you can import.

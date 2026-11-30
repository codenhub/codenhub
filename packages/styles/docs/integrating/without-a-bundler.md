---
title: Without a bundler
description: Linking the compiled stylesheets from plain HTML, Rails, Laravel, Django, or any server-rendered app, and the command-line build.
order: 7
---

# Without a bundler

The compiled stylesheets are finished CSS: each one is a single file with no `@import` and no reference to another file, and every image it draws is embedded as a `data:` URL: the checkbox tick and dash masks, and the SVG lens filters `.glass-liquid` uses. A page can load one with a plain `<link>` tag, from any server, with no build step, and the stylesheet makes no further requests.

What needs a build tool is the import _name_. `@import "@codenhub/styles"` names a package, and finding the file behind that name — `node_modules/@codenhub/styles/dist/index.css` — is done by Node-aware tooling such as Vite, webpack, or the Tailwind CLI, which read the package's `exports` map. A browser does not: it resolves an `@import` URL against the stylesheet that contains it and a `<link href>` against the page, so a bare package name becomes a request for a path that does not exist. Without a bundler, link the file by its path instead.

The `/tw` entrypoints are Tailwind source and need a Tailwind build. `/aesthetics/tw` is the exception, plain CSS with nothing for Tailwind to process, but without a bundler link the compiled `dist/aesthetics/` files instead, as below. This page is for a page that has no Node.js CSS build: plain HTML, Rails, Laravel, Django, or any server-rendered app. There are two paths:

1. **Link the compiled stylesheet.** It needs nothing but static files. You ship every class, whether your pages use it or not.
2. **Build a stylesheet with the package's `chs build` command.** It scans your templates and writes a stylesheet with only the classes they use. See [Build only the classes you use](#build-only-the-classes-you-use).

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

The files you link are in `dist/`, which holds finished CSS with no `@import` to resolve, plus an empty `index.d.cts` for TypeScript and the `chs build` command with the files it reads. The Tailwind source lives in `tw/`, outside `dist/`, so a static pipeline that serves or fingerprints `dist/` meets no `@import` it cannot resolve.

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

Point the prefix at `dist`, not at the package folder. `dist/` holds finished CSS with no `@import` to resolve, plus an empty `index.d.cts` for TypeScript and the `chs build` command with the files it reads, which the storage copies as they are, so `collectstatic` also works with `ManifestStaticFilesStorage`, which fingerprints each file and rewrites the references inside it. The package folder also holds the Tailwind source in `tw/`, whose `@import "tailwindcss/..."` lines that storage cannot resolve.

### Laravel

A Laravel app runs Vite by default, so it has a bundler: import the package from `resources/css/app.css` as in [Setup → Import the stylesheet](../setup.md#import-the-stylesheet), and load that file with the `@vite` directive as usual.

## Build only the classes you use

The package carries a command, `chs`, that reads your templates for class names and writes one minified stylesheet with only the StyleKit classes they use. A page that uses one button gets about a seventh of the full stylesheet; the exact size depends on which classes you use, since each component brings the shared rules it relies on.

The command works with a bundler too. A project whose bundler does not run Tailwind, such as a webpack build, can write the stylesheet into its sources, `--output src/stylekit.css`, and import that file where it would import `@codenhub/styles`. A Vite project gets the same stylesheet from the package's [Vite plugin](./vite.md), with no command to run and no file to import, and a project that runs Tailwind CSS v4 gets the same trimming from the [source entrypoint](./tailwind.md); neither needs the command.

It needs Node.js 24 or newer on the machine that builds the CSS, whether that is your laptop, a CI job, or a deploy step, and nothing else: the package is the whole install, with no Tailwind and no configuration. Install it as a development dependency from your project root; npm creates a `package.json` if you have none:

```sh
npm install --save-dev @codenhub/styles
```

The stylesheet the command writes is plain CSS, so the servers that serve your site need neither Node.js nor the package. Add the build to your `package.json` scripts, where the installed command is on the path by its name:

```json
{
  "scripts": {
    "build:css": "chs build --content \"app/views/**/*.erb\" --output public/stylekit.css"
  }
}
```

Then run it from your project root:

```sh
npm run build:css
```

To run it once without a script, call it through the package name:

```sh
npx @codenhub/styles build --content "app/views/**/*.erb" --output public/stylekit.css
```

Do not type `npx chs`. `chs` is the command's name inside this package, but npm also has an unrelated package called `chs`, and `npx chs` runs that one in any folder where this package is not installed.

On success the command prints one line, the absolute path it wrote and the file's size in bytes:

```text
/home/you/shop/public/stylekit.css 24497 bytes
```

Link that file from your layout like any static stylesheet.

Each example below reads the scripts that add classes in the browser too, such as `.active` or `.indeterminate` on a [progress bar](../usage/feedback.md#show-progress), since a class no file the build reads names is left out. Leave that `--content` out if your scripts add none, since a glob that matches nothing fails the build.

### Rails views

```json
"build:css": "chs build --content \"app/views/**/*.erb\" --content \"app/helpers/**/*.rb\" --content \"app/javascript/**/*.js\" --output public/stylekit.css"
```

```erb
<%# app/views/layouts/application.html.erb %>
<link rel="stylesheet" href="/stylekit.css" />
```

### Laravel Blade views

```json
"build:css": "chs build --content \"resources/views/**/*.blade.php\" --content \"resources/js/**/*.js\" --output public/css/stylekit.css"
```

```blade
{{-- resources/views/layouts/app.blade.php --}}
<link rel="stylesheet" href="{{ asset('css/stylekit.css') }}" />
```

### Django templates

A Django project keeps templates in a project-level `templates/` folder, in each app's own `templates/` folder, or both. Give one `--content` for each place yours live, and leave out any place you do not use, since a glob that matches nothing fails the build:

```json
"build:css": "chs build --content \"templates/**/*.html\" --content \"shop/templates/**/*.html\" --content \"static/js/**/*.js\" --output static/stylekit.css"
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'stylekit.css' %}" />
```

Write the output into a folder listed in `STATICFILES_DIRS`, here `static/`, so `collectstatic` picks it up. The settings above list only the package's folder, so add `BASE_DIR / "static"` to that list if your project does not have it yet.

### Options

- `--content <glob>`, or `-c <glob>`, names the files to read for class names. It is required and repeatable: pass it once per glob, and the build reads every file any of them matches. A relative glob is resolved against the folder you run the command in, so run it from your project root; an absolute glob is used as given. A path that names an existing file is read as that file, even when its name holds a bracket, such as Next.js's `app/[id]/page.tsx`; only a path that names no file is read as a glob. In a glob, a `[` starts a set of characters, so `app/[locale]/**/*.tsx` matches a folder named with one of the letters `l`, `o`, `c`, `a`, or `e`, not `[locale]`: write the bracket as `[[]`, as in `app/[[]locale]/**/*.tsx`, which works on every system, where `\[` does not work on Windows. A folder is not a glob for the files in it: write `app/views/**/*`, not `app/views`. `**` matches any number of folders, and `{rb,erb}` either extension. Any text file works, whatever its extension, in UTF-8 or in UTF-16 with a byte order mark, as Windows PowerShell 5.1's `>` writes. Each glob has to match at least one file, or the build fails and names it, so a typo cannot ship an empty stylesheet. Files your `.gitignore` excludes are still read when a glob matches them, and nothing outside your globs is read. A `*` or `**` does not enter a `node_modules` folder either, so a dependency's demo pages never add classes: name it to read one, as in `node_modules/some-ui/**/*.html`. A `*` or `**` does not match a name that starts with a dot, so `**/*.html` skips both `.hidden/page.html` and `.page.html`; write the dot to reach them, as in `.hidden/**/*.html`. The `--output` file is never read for classes, even when a glob matches it, or a link to it does; a glob that matches nothing else fails.
- Quote every glob, with `\"` inside a `package.json` script. Without quotes, your shell may expand the glob into a list of files before the command sees it, and only the first file counts as the `--content` value. When that leaves extra file names behind, the build rejects them rather than silently reading less than you meant; when the glob matched a single file, the build reads just that file and nothing your templates add later.
- `--output <file>`, or `-o <file>`, is the stylesheet to write. It is required, and given once. A relative path is resolved against the folder you run the command in, missing parent folders are created, and a stylesheet the command wrote before is replaced. To keep you from losing a file by mistake, it reads the first bytes of an existing file and refuses one that does not start with the package's `/*! @codenhub/styles` comment, which everything it writes starts with, after Tailwind's banner. A file that is empty or holds only whitespace is replaced, and a file it cannot read, one a `--content` entry names, and `-` are refused, as is a folder, a device such as `/dev/null`, a pipe, or a socket. When `--output` is a link, the link is replaced by the stylesheet, and the file it led to is left as it was. On Linux and macOS, the stylesheet it replaces keeps its permissions, such as `0640`, and becomes yours, in your group.
- `--aesthetic <name>` adds one of the [aesthetics](../usage/aesthetics.md): `neobrutalism`, `glass`, `pixel`, `chunky-tile`, `cyber`, or `sketch`. Repeat it for more than one; naming one twice includes it once. Aesthetics are opt-in because the build cannot tell from your templates which one you want: each is added when you ask for it, less its rules for classes your templates do not use, and none is included when you do not.
- `--no-minify` writes readable, indented CSS instead. Useful for reading what the build produced; serve the minified file.
- `--help` prints the usage, with the aesthetics this version ships. `--version` prints the package version. Both build nothing and exit with status 0.

The output always holds the theme, its design tokens as CSS custom properties, the reset, the base rules every component relies on, and four classes whether or not a file names them: `.dark`, `.theme-dark`, and `.theme-light`, which switch the theme, and `.disabled`. On top of that comes each StyleKit class the files the build reads use, and each [Tailwind utility](#tailwind-utilities) they name. Any other class a script adds in the browser, such as `.active` or `.indeterminate` on a progress bar, is kept only when a file the build reads names it, so give your scripts a `--content` too. The output is built from the complete stylesheet, not from `/native`, so it has no classless mappings. A build whose templates name every class writes the complete stylesheet, byte for byte.

### How classes are found

The build does not run your templates. It reads each file your `--content` globs match as plain text, collects every word that could be a class name, and writes the rules for the words that are StyleKit classes. This is how Tailwind CSS reads content too.

Only the files your globs match are read, so a class that only a script adds, as in `bar.classList.add("indeterminate")`, is found only when the script is one of them. Name your scripts with their own `--content`, such as `app/javascript/**/*.js`.

A class has to appear in a file as one whole word. `class="btn primary"`, `class: "btn primary"`, and `classes = ["btn", "primary"]` all work, and so does a class written before a colon or after one, as in Svelte's `class:primary={isPrimary}` or a Ruby hash's `btn: true`. A word that only looks like a class also counts: a comment that says "card" adds the card's full rules to the stylesheet, which makes the file larger and changes nothing on the page.

A class name your code assembles while rendering never appears whole in any file, so the build cannot find it. In `class="btn <%= @order.priority %>"`, `btn` is found, but the intent is whatever `priority` holds at render time; if that is `destructive`, the button renders without its red. Two ways out:

- **Write class names whole.** Map each value to a complete class name in a file the build reads, such as `{ "urgent" => "destructive", "normal" => "neutral" }.fetch(@order.priority)` in a helper.
- **List them in a safelist file.** A plain text file with one class name per line, added with its own `--content`, such as `--content config/stylekit-classes.txt`. Keep it next to the code that builds the class names, so whoever changes one sees the other.

Some files a glob matches are not read for classes, because each names every class the package has and would keep the whole stylesheet: a file that starts with the package's `/*! @codenhub/styles` comment, which every stylesheet the command writes does, so two builds over one folder never read each other; a list of class names copied from the package's `dist/purge/classes.json`, which 0.9.0 to 0.11.0 shipped; a copy of either of its tables, `dist/utilities.json` and `dist/classes.json`, from any version; and a file that is the same, byte for byte, as one the installed version ships in `dist/`, such as the copies `collectstatic` or Propshaft makes of it. A copy from another version of the package that does not start with that comment, such as an aesthetic or `theme.css` left in `STATIC_ROOT` by an earlier deploy, is still read, so keep your globs to your templates and scripts rather than the folder your static files are collected into.

A folder a glob has to look in and that you are not allowed to list fails the build, naming the folder, rather than leaving its files out.

### Variants

An intent, presentation, or modifier class can take one of ten prefixes, written as in Tailwind: `sm:`, `md:`, `lg:`, `xl:`, and `2xl:` apply it from that breakpoint up, `hover:`, `focus:`, `focus-visible:`, and `active:` while the element is in that state, and `dark:` wherever the dark theme applies, as [Theming → The dark: variant](../usage/theming.md#the-dark-variant) describes. `md:lg` makes a button large from the `md` breakpoint, and `hover:primary` gives it the primary intent on hover:

```html
<button class="btn sm md:lg ghost hover:soft">Save</button>
```

That covers intents such as `primary` and `destructive`, the fill and edge classes such as `soft` and `edged`, and modifiers such as `sm`, `lg`, `raised`, `pill`, `tight`, and `ruled`. `disabled` takes none: it is a state the element is in, so write it as the attribute or the class. Component classes such as `btn` and `card`, and the text and layout helpers, take no prefix. The [Tailwind utilities](#tailwind-utilities) take all ten, as in `md:flex`.

Each prefix is a fixed copy of those classes, built into the package, so the list is the common ones rather than all of Tailwind's. The command does not stack prefixes, as in `md:hover:primary`, and offers no other ones, such as `print:` or `group-hover:`. Such a class is not styled, and the element renders without it.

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
- **Type:** `text-left`, `text-center`, `text-right`, `text-justify`, `text-start`, `text-end`, the sizes `text-xs` to `text-9xl`, `font-sans`, `font-serif`, `font-mono`, the weights `font-thin` to `font-black`, `leading-*` and `tracking-*` by Tailwind's names, such as `leading-tight` and `leading-none`, `max-w-3xs` to `max-w-7xl`, `underline`, and `no-underline`.

A utility that reads a theme value the package does not declare, such as `--container-md` for `max-w-md`, brings that value, and only the values your utilities read are written. The utilities sit in the `utilities` layer where Tailwind sorts them among the package's own rules, so `class="btn mt-4"` resolves as it does in a project that compiles the [source entrypoint](./tailwind.md).

Anything else is not styled, and the element renders without it: color and border utilities, such as `text-red-500` and `border-2`, since the [intent and presentation classes](../concepts.md#intent-which-color) own color; a step off the list, such as `mt-13`; a negative step, such as `-mt-4`; an arbitrary value, such as `mt-[13px]`; another decimal, such as `mt-4.5`; another fraction, or one on spacing, such as `w-1/5` or `p-1/2`; and stacked prefixes, such as `md:hover:flex`.

### What it does not do

- **Not all of Tailwind.** Only the [utilities above](#tailwind-utilities) are written. For layout, StyleKit's own [layout helpers](../usage/content-and-layout.md) are in the build like any other class. A project that wants the rest of Tailwind's utilities, its other variants, or prefixes stacked runs Tailwind itself and imports the [source entrypoint](./tailwind.md), which gives all three.
- **No watch mode.** It builds once and exits. Run it again after you change a template, from a script, or from a file watcher your framework or editor already has. A class the stylesheet does not have yet leaves its element unstyled until the next build.
- **No configuration file and no custom CSS.** You cannot add your own `@theme` values, `@utility` definitions, or plugins. To change the look, override the custom properties in a stylesheet of your own loaded after this one, as [Customizing](../usage/customizing.md) describes.
- **No other commands.** `build` is the only one; `--help` and `--version` are the only flags that run without it.

### In a deploy

Build the stylesheet before whatever step collects or fingerprints your assets, such as `rails assets:precompile`, `php artisan optimize`, or `python manage.py collectstatic`. Either commit the output, so the servers need no Node.js at all at the cost of a generated file someone has to remember to rebuild, or build it on deploy, so the build machine needs Node.js 24 or newer.

Pin the version. Below 1.0 a minor release may rename or remove a class, so the same command can write a different stylesheet with a newer version. The output depends on nothing but the package's version and your templates, so commit `package.json` and the lockfile npm writes, and install with `npm ci` on the build machine, so every build uses the version you tested.

### When the build fails

Every failure prints one line starting with `chs:` to standard error and exits with status 1, without writing the output file, so a deploy script stops instead of shipping a stale or empty stylesheet. The line says what went wrong and what to do:

- **`missing --content` or `missing --output`.** Add the one it names. A `--content` or `--output` that is empty or only spaces counts as missing, as an unset variable gives in `--content "$TEMPLATES"`.
- **`EACCES` or `EPERM`, naming a folder.** A glob has to look in that folder and you are not allowed to list it. Fix its permissions, or write the glob so it does not enter the folder.
- **`--content "<glob>" matches no file in <folder>`.** Usually a typo in the path, a command run from another folder than your project root, or a glob for a place your project does not use. Building from nothing would write a stylesheet with no component classes, and the site would quietly lose its styling. When a likelier cause is known, the line names it instead of the path: a `*` or `**` that matched files only inside `node_modules`, which it does not enter, or a `[` read as the start of a set of characters, when writing it as `[[]`, which matches a bracket, would match a file.
- **`--content "<path>" is a folder in <folder>, not a file`.** Name the files in it, as in `app/views/**/*`.
- **`--content "<glob>" matches only --output <file>`.** The glob matched nothing but the stylesheet the build writes, which is never read for classes, as `public/*.css` does once the build has written `public/stylekit.css`. Name the templates instead.
- **`unexpected argument "<file>"`.** Almost always a `--content` glob without quotes, which your shell expanded into a list of files. Quote the glob.
- **`unknown option "<flag>"`.** A typo, or an option from another tool, such as `--watch` or `--config`. `--help` lists the options.
- **`option "<flag>" is missing its value or does not take one`.** A flag that takes a value was the last thing on the line, or `--no-minify` was given one, as in `--no-minify=true`. A value that starts with a dash is read as another flag, so the line says to write it after `=`, as in `--output=-app.css`, unless what follows is one of the command's own options, as in `-c -o public/stylekit.css`, where the value was left out.
- **`--output is given more than once`.** Only one stylesheet is written per build. Keep one `--output`, and run the command again for another file.
- **`unknown aesthetic "<name>"; choose from ...`.** Pick one of the names listed. They are lowercase and hyphenated, as in `chunky-tile`.
- **`missing command` or `unknown command "<name>"`.** The first word after `chs` has to be `build`.
- **`this command needs Node.js 24 or newer`.** Update Node.js on the machine that builds the CSS.
- **`ExperimentalWarning: globSync is an experimental feature`.** Node.js 24.0.0 prints it, and 24.1.0 and newer do not. The build is still written; update Node.js to drop the line.
- **`cannot write --output <file>: <reason> (<code>); <what to do>`.** `<reason>` and `<code>` are Node.js's own. `EACCES` or `EPERM` means you cannot write there, and on Windows also that the file is read-only; `ENOSPC` means the disk is full.
- **`--output <file> is a folder, not a file`**, or a device, a pipe, or a socket. Name a stylesheet file, such as one inside the folder.
- **`--output <file> holds something this command did not write`.** The file is not a stylesheet this command wrote, such as one you wrote by hand or a vendor's, so replacing it would lose it. Name another file, or move this one away. A copy of `@codenhub/styles`, `/components`, or `/native` from the package starts with the same comment, so it is replaced as one the command wrote; a copy of another entrypoint, such as `/theme` or an aesthetic, does not, and is refused.
- **`--output <file> is also a --content file`.** The output named a template, as in `--content index.html --output index.html`. Name a stylesheet to write.
- **`cannot read --output <file> to check it is a stylesheet this command wrote`.** The file exists but you cannot read it, so the command cannot tell whether replacing it would lose something. Fix its permissions or name another file.
- **`--output - would write a file named -`.** The command writes only a file, never standard output. Name a stylesheet.

## Verifying it worked

Render one styled element, as in [Integrating → Verifying it worked](./index.md#verifying-it-worked):

```html
<button class="btn primary">Save changes</button>
```

A rounded button filled with the primary color means the stylesheet loaded. If the button looks like the browser default, open the browser's network panel: a `404` on the stylesheet means the path or the static-file setup is wrong.

## Next

Return to the main path: [Building a screen](../concepts.md) adds the first card and form to the settings page. [Setup → All entrypoints](../setup.md#all-entrypoints) lists every other stylesheet you can import.

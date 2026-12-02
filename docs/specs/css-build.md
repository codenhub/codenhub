---
status: DRAFT
last_updated: 2026-12-01
scope: The public package that builds the CSS of `@codenhub/styles` and `@codenhub/icons` together, its command and its Vite and PostCSS plugins, what each package gives it, and how projects move to it.
---

# CSS build

## Purpose

A project that uses `@codenhub/styles` and `@codenhub/icons` without Tailwind runs two builds today, and each reads the project's files under its own rules. [The roadmap](../roadmap.md#current-focus) plans one public package, holding one command and one Vite and PostCSS plugin for both, designed once both packages run on the private `@codenhub/css-generator`. Both now do. This document is that design, for approval before any code. Each section gives the recommended answer, the alternatives, and what each costs; [Open questions](#open-questions) lists what the maintainer decides.

What the two packages write, and where it sits in the cascade, is settled by [CSS packages](./css-packages.md) and does not change here. This document is about reading a project's files, configuring the build, and delivering what it writes.

## What a project runs today

A Django project that uses both, with no bundler:

```sh
chs build -c "templates/**/*.html" -o static/styles.css
chi build -c "templates/**/*.html" -o static/icons.css --family lucide
```

Two commands, two files to link, and two reads of the same templates. They agree on most rules, since both read through `@codenhub/file-scanner` with its strict modes on, but `chs` keeps a wildcard out of `node_modules` and `chi` does not, so `-c "**/*.html"` reads dependencies' pages for icons and not for styles.

A Vite project that uses both:

```js
import { viteIcons } from "@codenhub/icons/vite";
import lucide from "@codenhub/icons/data/lucide";
import { viteStyles } from "@codenhub/styles/vite";

export default defineConfig({
  plugins: [viteStyles(), viteIcons({ content: ["./src/**/*.{html,ts,tsx}"], families: [lucide] })],
});
```

Here the two read different files:

| Package | Reads                                                                                                                                                     | `content` that matches nothing |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| styles  | Every file under the Vite root, less what `.gitignore` excludes, `node_modules`, build output, stylesheets, and binaries; plus `content` outside the root | Fails startup                  |
| icons   | Every module Vite transforms, a dependency's and a stylesheet included, and every HTML entry; plus `content`                                              | Contributes nothing            |

So a class in a file under the root that no page imports, such as a component not yet wired in, ships its styles rule and not its icon, and a class in a module Vite loads from outside the root, such as a linked workspace package, ships its icon and not its styles rule. The project configures each plugin differently to get one answer, which is the problem [the roadmap](../roadmap.md#current-focus) names.

Each package also delivers differently, for reasons its own documents record:

- **`@codenhub/styles` trims its own import.** `viteStyles` points `import "@codenhub/styles"` (and `/components`, `/native`, and each aesthetic) at a trimmed copy through `resolve.alias` ([Vite plugin](../../packages/styles/docs/internal/vite.md#the-import-is-swapped-by-an-alias)). It has no PostCSS plugin.
- **`@codenhub/icons` adds a stylesheet beside its import.** `@import "@codenhub/icons"` is always the base rules; `viteIcons` serves the generated rules as `virtual:icons.css` and links it from every HTML entry, and `postcssIcons` appends them to the stylesheet it processes. 0.2.0 made the import mean one thing on every route, as its changelog records, so it is never swapped.

## Package shape and name

**Recommended: the public package is named `@codenhub/css-generator`, and the private code it shares with both packages moves to a private package under another name, such as `@codenhub/css-core`.**

The public package holds only what a project runs: a `bin`, `./vite`, and `./postcss`, plus the types of what each package gives it. Everything that finds, trims, and writes stays private and inlined in all three public packages, as [A private workspace package](./packages-lifecycle.md#a-private-workspace-package) describes, so it keeps changing in one pull request with the packages that use it. [The roadmap](../roadmap.md#current-focus) settled the name `@codenhub/css-generator` so that publishing renames nothing a consumer sees; this keeps that name for the package consumers install, and pays for it with a rename of a private package, which no consumer sees.

Rejected:

- **Publishing `@codenhub/css-generator` as it is, the shared code included.** `@codenhub/styles` and `@codenhub/icons` would then install it from its release, as [Ranges](./packages-lifecycle.md#ranges) asks of a public dependency, so a change to the variants or the tree-shaker would need a release of the generator before either package could use it, and the CSS tree, the purge, and `writeCandidate` would become an API a consumer can depend on. Inlining it from the working tree while it is public would need an exception to Ranges for a package whose published and inlined copies then differ.
- **A new public package beside the private generator, under a new name.** It costs the same code and no rename, but it gives up the name the roadmap settled, and needs a naming decision of its own.

## Who owns what

The work splits by what a project would otherwise configure twice:

| Work                                                                                     | Owner                                          |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Which files are read, reading each once, watching them                                   | Private core, through `@codenhub/file-scanner` |
| Which words in a file are the package's classes                                          | Each package                                   |
| The rules for those classes, in the package's own layer                                  | Each package                                   |
| Delivering them: the trimmed import (styles), the linked or appended stylesheet (icons)  | Each package, unchanged on every route         |
| The layer statement, and putting both packages' CSS into the one file the command writes | Private core                                   |
| Finding which packages a project has, and passing them the files and the options         | `@codenhub/css-generator`                      |

This holds because [CSS packages](./css-packages.md#what-a-package-gives-the-generator) already keeps the packages apart in the cascade: classes from two packages never share a layer, so nothing has to order one package's rule against another's, and one file holding both is the layer statement followed by each package's output, in any order.

### What each package gives

Each package exports a provider on a new subpath, `@codenhub/styles/generator` and `@codenhub/icons/generator`. A provider:

- reads a file's text and adds the classes it finds to a set, by the package's own rules: `findClasses` over the known classes for styles, the icon pattern for icons;
- writes the CSS for a set of classes, with the package's options, such as the icon families or a styles aesthetic, into its own layers;
- delivers that CSS in a Vite or PostCSS build the way the package does today, given the files the shared plugin read, rather than reading its own;
- states the version of the protocol it speaks.

`@codenhub/css-generator` depends on neither package. It declares both as optional peers and loads the provider of each from the project's own install, so a project with one package installs one. A protocol it does not speak fails the build naming both versions and which to upgrade, as `@codenhub/css-generator 0.2.0 needs @codenhub/icons 0.7.0 or newer; this project has 0.6.0`.

The provider subpath is documented like any export, but as the contract with `@codenhub/css-generator`, not as a way for a third package to join: a third provider would make the protocol a plugin API, with every package outside the repository to keep working.

Rejected:

- **`@codenhub/css-generator` depending on both packages.** Every project would install both, and a styles release would reach a project only through a generator release that raises its range.
- **Each package's plugin learning about the other**, as `viteStyles` reading for icons when it finds them installed. Two entry points would do the same work, and each package would follow the other's internals.
- **`@codenhub/css-generator` reading each package's data files**, such as `dist/classes.json`, with no provider. It would hold the logic of both packages and break whenever either changes a file it never promised to keep.

### The packages' own commands and plugins

`chs`, `chi`, `viteStyles`, `viteIcons`, and `postcssIcons` stay, with their names and options, and still work alone: each becomes the private core plus the package's own provider, the same code `@codenhub/css-generator` runs with that provider alone. What `src/vite/` in `@codenhub/styles` holds today for walking the root, watching it, and rewriting on a change moves into the private core, so the shared plugin and both packages' plugins run one copy of it.

A project that uses one package keeps its command or plugin, or moves to `@codenhub/css-generator` with only that package installed and gets the same rules. Tests hold both: the shared command's rules are `chs build`'s for a project with styles alone and `chi build`'s for one with icons alone, and the shared plugin writes what `viteStyles` and `viteIcons` write from the same files.

## Configuration

### Which files are read

One rule, the one `@codenhub/styles` follows today, for both packages on every route. What differs between routes is only where the reading starts:

- **The plugins read the project root**, the Vite root or, for PostCSS, the working directory, by the rules of [Which files are read](../../packages/styles/docs/internal/vite.md#which-files-are-read): `.gitignore` with git's precedence, never `node_modules`, `.git`, build output, the cache folders, stylesheets, binaries, or a copy of a package's own files. `content` adds files outside the root, read whatever those filters say, and an entry that names no file fails startup.
- **The command reads the `--content` entries it is given**, by the rules of `chs build`: a literal path before a glob, a wildcard that does not enter `node_modules` unless the entry names it, a failure for an entry that names no file or a file that cannot be read, and never the output file or a copy of a package's own files.

The plugins no longer read the modules Vite transforms for icons. The root is read whole at startup and followed by the watcher, so the stylesheet is complete before the first page loads, where `viteIcons` today adds an icon only once a module naming it is transformed.

The PostCSS plugin reports the root and each `content` folder to the bundler as dependencies, as PostCSS plugins do, so a bundler that watches rebuilds when a template changes.

### The command

```sh
css-generator build -c "templates/**/*.html" -o static/app.css --family lucide
```

Run as `npx @codenhub/css-generator build …` outside a script. It writes one file: the head comment, the license notices of the icon families used, the layer statement, then each installed package's CSS. Its options are the union of the two commands', each meaning what it means today:

| Flag                                                                                       | From  | Without that package installed |
| ------------------------------------------------------------------------------------------ | ----- | ------------------------------ |
| `-c`, `--content`, `-o`, `--output`, `--help`, `--version`                                 | both  | —                              |
| `--aesthetic`                                                                              | `chs` | Fails, naming the package      |
| `--family`, `--default-prefix`, `--prefix`, `--stroke-width`, `--no-base`, `--attribution` | `chi` | Fails, naming the package      |
| `--no-minify`                                                                              | `chs` | —                              |

The output is minified, as `chs` writes it, icons included; `--no-minify` writes both readable. `--family` defaults to every non-brand family, as in `chi`. The command replaces an existing output only when it starts with the head comment one of the three commands writes, as `chs` does today; `chi` writes no such head yet and starts to, so a project moving from `chi` can point the new command at its old output.

### Vite

```js
import cssGenerator from "@codenhub/css-generator/vite";
import lucide from "@codenhub/icons/data/lucide";

export default defineConfig({
  plugins: [cssGenerator({ icons: { defaultPrefix: "lucide", families: [lucide] } })],
});
```

`content` sits at the top level, since it is read for both packages. Icon options sit under `icons`: `families`, `defaultPrefix`, `prefix`, `strokeWidth`, `attribution`, and `registry`, each as `viteIcons` takes it. Styles takes none: the imports a project has already say what to trim. The project keeps its imports, `import "@codenhub/styles"` and `@import "@codenhub/icons"`, and gets each package's delivery as it does today. `mode: "svg"` is not taken; see [Out of scope](#out-of-scope).

### PostCSS

```js
import cssGenerator from "@codenhub/css-generator/postcss";
import lucide from "@codenhub/icons/data/lucide";

export default { plugins: [cssGenerator({ icons: { families: [lucide] } })] };
```

Same options as the Vite plugin. It replaces `@import "@codenhub/styles"` and the other trimmed imports with their trimmed CSS, the PostCSS form of what `viteStyles` does with an alias, so it goes before `postcss-import` in the list. It appends the icon rules to the stylesheet that imports `@codenhub/icons`, and only that one, so a project with several stylesheets gets them once; `postcssIcons` appends them to every stylesheet it is given. `@codenhub/styles` gets no PostCSS plugin of its own: a project with styles alone uses this one.

### Which packages a project has

A package takes part when it resolves from the project root, the Vite root or the working directory. A project with styles alone writes the same configuration with no `icons` key, and one with icons alone gets no trimmed import, since it has none. `styles: false` or `icons: false` turns an installed package off, for a package installed only because another depends on it. The command has no import to name a package with, so the same rule serves all three routes. [Open questions](#open-questions) weighs naming each package in the configuration instead.

## Migration and versions

Nothing a project writes today stops working because `@codenhub/css-generator` exists. What changes for each:

- **`chs build` and `viteStyles`:** nothing. `@codenhub/styles` adds the `./generator` subpath, a minor release, 0.13.0, and recognizes the shared command's head comment in its own copy and output checks.
- **`chi build`:** writes a head comment, which changes its output's first line and nothing else. A minor change within the release below.
- **`viteIcons`:** moves to the reading rule above, as the [icons roadmap](../../packages/icons/docs/internal/roadmap.md#the-canonical-route-level-with-codenhubstyles) plans, so a project's icons do not change when it moves from `viteIcons` to the shared plugin. Breaking, in `@codenhub/icons` 0.6.0, with the `./generator` subpath:
  - an icon named only in a module loaded from outside the Vite root, such as a linked workspace package, disappears until `content` names that folder;
  - a `content` entry that names no file fails startup instead of adding nothing;
  - an icon named in a file under the root that no page imports, such as a test or a draft, ships, so the stylesheet can grow;
  - an icon class written in a stylesheet, such as `.ic-lucide-heart { color: red }`, no longer counts as a use.
- **`postcssIcons`:** unchanged. It keeps its `content` list and its lenient reading, which `scanFiles` promises in its TSDoc. A project that wants the walk and the one rule moves to the shared PostCSS plugin.
- **`@codenhub/css-generator`:** first published as 0.1.0, by hand, as [Who publishes](./packages-lifecycle.md#who-publishes) requires of a new name, after `@codenhub/styles` 0.13.0 and `@codenhub/icons` 0.6.0, whose providers its optional peer ranges name.

The private rename and the move of the walk-and-watch code out of `@codenhub/styles` change no output, which the existing integration tests of both packages hold; each package's changelog names them in its next release, as inlined code requires.

The Node.js floor is 24, the lowest line CI tests, as for `@codenhub/styles`. `@codenhub/icons` declares 26, and its provider checks that itself when it loads, so a project on Node.js 24 with styles alone builds.

## Out of scope

- **The Tailwind route.** `/tw` and the icons Tailwind plugin are adapters to Tailwind's own build and read files by Tailwind's rules. Nothing here changes them.
- **Icons' `mode: "svg"` and per-icon modules.** They rewrite or serve the modules Vite loads, read no file list, and so have no reading rule to share. A project that needs them keeps `viteIcons` beside the shared plugin with styles alone, or with icons turned off in it.
- **One delivery for both.** A single import that brings both packages' CSS would replace `@codenhub/icons`'s import rule, which 0.2.0 settled, and `@codenhub/styles`'s trimmed entrypoints. Each package keeps its delivery; the shared package unifies reading and configuration, which is the problem the roadmap names.
- **Composing a class of one's own (`@compose` in a project's CSS) and the final utility boundary.** Both are `@codenhub/styles` work, in [its roadmap](../../packages/styles/docs/internal/roadmap.md#the-canonical-route-without-tailwind); the PostCSS plugin is where a project's CSS would reach the generator, and nothing here closes that off.
- **A configuration file, a watch mode for the command, and other commands.** Both packages rejected them until a consumer needs them, and one package for both adds no such need.
- **A provider API for other packages**, for the reason in [What each package gives](#what-each-package-gives).
- **Moving the repository's apps to the route**, step 4 of [the roadmap](../roadmap.md#current-focus), and publishing `@codenhub/file-scanner`.

## Open questions

Each is restated in the pull request that proposes this document, with its options and costs; the recommendations above are the answers this design assumes.

1. **Package shape.** The public package named `@codenhub/css-generator` with the shared code renamed privately (recommended), the generator published whole, or a new public name beside it.
2. **The reading rule for icons.** The walk for both, `viteIcons` alone included, breaking in `@codenhub/icons` 0.6.0 (recommended); the walk in the shared plugin only, leaving `viteIcons` as it is; or the walk plus the modules Vite loads, in both.
3. **Which packages take part.** Every installed package (recommended), or only those the configuration names.
4. **Where the PostCSS plugin starts reading.** The working directory, as the Vite plugin reads its root (recommended), or only `content`, as `postcssIcons` does.
5. **The command's name.** `css-generator`, after the package (recommended), or a short name beside `chs` and `chi`, such as `chc`, checked against npm first.

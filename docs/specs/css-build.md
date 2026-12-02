---
status: DRAFT
last_updated: 2026-12-01
scope: The one public package that builds the CSS of `@codenhub/styles` and `@codenhub/icons` without Tailwind, its command and its Vite and PostCSS plugins, what each package gives it, and how projects move to it.
---

# CSS build

## Purpose

A project that uses `@codenhub/styles` and `@codenhub/icons` without Tailwind runs two builds today, each reading the project's files under its own rules, and the reading, watching, and writing code behind them is copied into five tools: `chs`, `viteStyles`, `chi`, `viteIcons`, and `postcssIcons`. [The roadmap](../roadmap.md#current-focus) plans one public package for both. This document designs it, for approval before any code.

The design follows four rules:

- **One copy of each rule.** Reading files, finding classes, applying variants and layers, and writing a stylesheet exist once, in one package.
- **Only what a project asked for.** Installing one package never installs another of this repository's packages, and a build writes only for the packages a project names.
- **Packages integrate, they do not depend.** `@codenhub/styles` and `@codenhub/icons` ship their CSS and their data; the build tool reads them from the project's install and depends on neither.
- **Less code.** The design removes more code than it adds.

What the two packages write, and where it sits in the cascade, is settled by [CSS packages](./css-packages.md) and does not change here.

## What a project runs today

A Django project that uses both, with no bundler:

```sh
chs build -c "templates/**/*.html" -o static/styles.css
chi build -c "templates/**/*.html" -o static/icons.css --family lucide
```

A Vite project that uses both:

```js
plugins: [viteStyles(), viteIcons({ content: ["./src/**/*.{html,ts,tsx}"], families: [lucide] })];
```

`viteStyles` reads every file under the Vite root, following `.gitignore`, and fails on a `content` entry that matches nothing. `viteIcons` reads every module Vite transforms, dependencies and stylesheets included, and ignores such an entry. So a class in a component no page imports yet ships its styles rule and not its icon, and a class in a linked workspace package ships its icon and not its styles rule.

## One package

**`@codenhub/css-generator`, made public, is the only build tool for both packages.** A project that builds installs it beside the packages it uses; a project that only links the CSS installs nothing more. The name is a working name, settled before the first publish ([Open questions](#open-questions)). It holds the command, the Vite plugin, and the PostCSS plugin, and everything they share. `@codenhub/styles` and `@codenhub/icons` ship no command and no build plugin of their own.

A second package, private code beside a public shell, was needed only while each CSS package kept tools of its own and inlined the shared code into them. With the tools in one package, the shared code has one consumer, so it lives there, and nothing is inlined into three places.

What changes in each package:

| Package                   | Keeps                                                                                                | Loses                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `@codenhub/styles`        | Its stylesheets, `/tw`, and the data its build writes: `dist/classes.json` and `dist/utilities.json` | `chs`, `/vite`, the trimming code in `src/trim/`, the optional `vite` peer, and `engines.node`                   |
| `@codenhub/icons`         | Family data, base CSS, the registry and its JavaScript API, the Tailwind plugin                      | `chi`, `/vite`, `/postcss`, the file scanning in its JavaScript API, and the optional `vite` and `postcss` peers |
| `@codenhub/css-generator` | The private generator's code, now public                                                             | `private: true`                                                                                                  |
| `@codenhub/file-scanner`  | Stays private, inlined into `@codenhub/css-generator`, its only user                                 | Nothing                                                                                                          |

`@codenhub/styles` becomes CSS and data only, with no JavaScript a consumer runs. That removes the two costs its tools put on every install, including a project that only links the CSS: the Node.js floor, which pnpm with `engine-strict` enforces on install, and the optional `vite` peer, which fails `npm install` on Vite 4 ([Vite plugin](../../packages/styles/docs/internal/vite.md#one-entry-one-option)).

Rejected:

- **A public shell beside a private core.** It keeps two packages to maintain and two names, for a split that only paid while the core was inlined into each CSS package's own tools.
- **Each package keeping its tools, thin over the shared code.** The shared code is then inlined into both packages and the shell, three copies on every revision, and each tool keeps an option set and a reading rule to hold equal to the others.

## What each package gives it

A package gives data and the few functions that turn its data into rules. The build tool does the reading, the variants, the layers, and the writing:

- **`@codenhub/styles`** gives files it already ships: its compiled stylesheets, `dist/classes.json`, and `dist/utilities.json`. Each JSON file states the version of its format.
- **`@codenhub/icons`** gives its family data, which it already ships, and an export that turns an icon class without a variant into its plain rules and license notice. It's the code its Tailwind plugin already runs. The build tool puts those rules under each variant and in `utilities.icons`, as [CSS packages](./css-packages.md#what-a-package-gives-the-generator) assigns, so `@codenhub/icons` no longer needs the variants or `writeCandidate`.

`@codenhub/css-generator` declares both packages as optional peers. A package manager installs neither for it, and a peer range it does not meet is reported on install. When a project names a package the build tool cannot read, the build fails naming both versions, as in `@codenhub/css-generator 0.2.0 reads @codenhub/styles 0.13.0 or newer; this project has 0.12.0`.

Rejected: **each package exporting a provider that runs its own trimming or writing.** It needs the shared code inside each package, so either each package installs the build tool, which a project that only links the CSS never asked for, or it inlines a copy, which is the duplication this design removes.

## Configuration

### Which packages take part

Only the packages the configuration names. Nothing is turned on because it is installed.

- **Vite and PostCSS:** `cssGenerator({ styles: true, icons: { families: [lucide] } })`. A project with one package names one.
- **The command:** `--styles` names styles. `--icons`, or any icon option such as `--family`, names icons.

### Which files are read

One rule, implemented once, for both packages on every route. Only the starting point differs:

- **The plugins read the project root**, the Vite root or, for PostCSS, the working directory, by the rules `viteStyles` follows today ([Which files are read](../../packages/styles/docs/internal/vite.md#which-files-are-read)). They follow `.gitignore` with git's precedence and never read `node_modules`, `.git`, build output, the cache folders, stylesheets, binaries, or a copy of a package's own files. `content` adds files outside the root, and an entry that names no file fails startup.
- **The command reads the `--content` entries it is given**, by the rules `chs build` follows today. It tries a literal path before a glob, and a wildcard does not enter `node_modules` unless the entry names it. It fails on an entry that names no file or a file it cannot read, and it never reads the output or a copy of a package's own files.

The root is read whole at startup and followed by the watcher, so the stylesheet is complete before the first page loads. Today `viteIcons` adds an icon only once a module that names it is transformed. The PostCSS plugin reports the root and each `content` folder to the bundler as dependencies, so a bundler that watches rebuilds when a template changes.

### The command

```sh
css-generator build --styles -c "templates/**/*.html" -o static/app.css --family lucide
```

Run as `npx @codenhub/css-generator build …` outside a script. It writes one minified file: the head comment, the license notices of the icon families used, the layer statement, then each named package's CSS, in any order, since [the layers](./css-packages.md#cascade-layers) order them. Its options are those of `chs` and `chi`, each meaning what it means today: `--aesthetic` and `--no-minify` from `chs`, and `--family`, `--default-prefix`, `--prefix`, `--stroke-width`, `--no-base`, and `--attribution` from `chi`. It replaces an existing output only when that file starts with a head comment `chs` or this command wrote; `chi` wrote none, so its old output is replaced only once it is deleted or moved.

### Vite

```js
import cssGenerator from "@codenhub/css-generator/vite";
import lucide from "@codenhub/icons/data/lucide";

export default defineConfig({
  plugins: [cssGenerator({ styles: true, icons: { defaultPrefix: "lucide", families: [lucide] } })],
});
```

`content` sits at the top level, since it is read for every package. Icon options sit under `icons`, as `viteIcons` takes them, `mode: "svg"` and the per-icon `virtual:@codenhub/icons/<name>` modules included, so a project that inlines icons runs the same one plugin. Neither reads a file list, so the reading rule does not touch them; their code moves here from `@codenhub/icons` unchanged. Each package keeps the delivery its documents record, now implemented here:

- **`@codenhub/styles`:** `import "@codenhub/styles"`, `/components`, `/native`, and the aesthetics resolve to trimmed copies ([Vite plugin](../../packages/styles/docs/internal/vite.md#the-import-is-swapped-by-an-alias)).
- **`@codenhub/icons`:** `@import "@codenhub/icons"` stays the base rules, and the generated rules arrive as `virtual:icons.css`, linked from every HTML entry.

### PostCSS

```js
import cssGenerator from "@codenhub/css-generator/postcss";

export default { plugins: [cssGenerator({ styles: true, icons: { families: [lucide] } })] };
```

The options are the Vite plugin's. The plugin replaces `@import "@codenhub/styles"` and the other trimmed imports with their trimmed CSS, so it goes before `postcss-import`. It appends the icon rules to the stylesheet that imports `@codenhub/icons`, and only to that one, so a project with several stylesheets gets them once.

## Migration and versions

The CSS packages lose their tools in the release that the build tool's first release reads, and nothing is kept twice in between. A project moves in two lines: install `@codenhub/css-generator`, and replace `chs build`/`chi build` with one `css-generator build`, or `viteStyles()`/`viteIcons()`/`postcssIcons()` with one `cssGenerator()`.

- **`@codenhub/styles` 0.13.0**, breaking: removes `chs` and `/vite`, and states its data format's version. Its stylesheets and `/tw` do not change.
- **`@codenhub/icons` 0.6.0**, breaking: removes `chi`, `/vite`, and `/postcss`. It removes `scanFiles` and `scanIconClasses` from its JavaScript API, and changes `generateIconSetCss` to give the plain rules the build tool reads. A project that used the Vite plugin also gets the new reading rule:
  - an icon named only in a module loaded from outside the Vite root, such as a linked workspace package, is missing until `content` names that folder;
  - a `content` entry that names no file fails startup;
  - an icon named in a file under the root that no page imports, such as a test, ships;
  - an icon class written in a stylesheet no longer counts as a use.
- **`@codenhub/css-generator` 0.1.0** is published by hand, as [Who publishes](./packages-lifecycle.md#who-publishes) requires of a new name, on the same day. Its optional peer ranges name the two releases above.

Its Node.js floor is 24, the lowest line CI tests.

## Out of scope

- **The Tailwind route.** `/tw` and the icons Tailwind plugin are adapters to Tailwind's own build and read files by Tailwind's rules.
- **One delivery for both packages.** One import bringing both packages' CSS would undo the icons import rule settled in 0.2.0 and the trimmed entrypoints of styles. The build tool unifies the code, the reading, and the configuration, not what a project imports.
- **`@compose` in a project's CSS and the final utility boundary.** Both are work for `@codenhub/styles`, in [its roadmap](../../packages/styles/docs/internal/roadmap.md#the-canonical-route-without-tailwind). The PostCSS plugin is where a project's CSS would reach the build tool, and nothing here closes that off.
- **A configuration file, a watch mode for the command, and other commands.** Both packages rejected them until a consumer needs them.
- **A way for other packages to plug in.** The build tool reads two packages it knows. A third would make what they give it a plugin API.
- **Moving the repository's apps to the route**, which is step 4 of [the roadmap](../roadmap.md#current-focus).

## Implementation notes

- **`@codenhub/file-scanner` stays a separate private package.** It holds nothing about CSS, so keeping it apart lets it serve another tool, or be published, without a rename, as its README records. With one user it is inlined once, so keeping it separate costs a folder, not a copy.
- **No workspace cycle.** `@codenhub/styles`'s build scripts use the generator's tree and variants, and the build tool's tests need both packages' data. Before implementation, settle which way these run: the scripts keep what they need, or the tests read fixtures.

## Open questions

1. **The package's name and its command's name.** `@codenhub/css-generator` and `css-generator` are working names. The package is meant to grow past these two packages, toward a general CSS generator, and a project types the command often, so both need a name that is short and does not tie the package to today's scope. They are settled before the first publish, since a published name can only be deprecated, and every name in this document changes with them.

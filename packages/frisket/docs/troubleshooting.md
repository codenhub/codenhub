---
title: Troubleshooting
description: A rule that is missing, a rule that should be gone, a content entry that matches nothing, and where each error is explained.
order: 11
---

# Troubleshooting

Something shipped that should not have, or did not ship that should. This page starts from the symptom and works back to the cause, since the symptom is what you have. Each route's own page lists its error messages in full: [the command](command.md#errors), [the Vite plugin](vite.md#errors), and [the PostCSS plugin](postcss.md#errors).

## A class has no rule

Start with [`frisket why .card`](command.md#why-a-rule-stayed-or-went), giving it the same config, stylesheets and content as your build. It shows who claimed the class and what each dropped selector lacked. If the rule never made it that far, check, in order:

1. **Is the file read?** Every route but `frisket/browser`, which reads only the `files` it is given, and `build()` given `files`, which reads only those and `content` unless the configuration sets `scan: true`, reads the project root but skips what `.gitignore` excludes, `node_modules`, stylesheets, and everything outside the root, and reads what `content` names besides; with `scan: false` or `--no-scan`, it reads only what `content` names, and a template folder you forgot is invisible to it. Add the file or its folder to `content`. [How frisket decides](finding-classes.md#the-routes-read-different-files) lists every rule.
2. **Is the name written out whole?** A class assembled at runtime, such as `` `btn-${size}` ``, is never found, because `frisket` reads text and runs nothing. The build says so when it sees such code, as [How frisket decides](finding-classes.md#names-built-at-runtime) shows, and `frisket why .btn-lg` names the file. Name the sizes in [`keep`](configuration.md#keep), such as `keep: [".btn-{sm,lg}"]`, or write each full name in your files.
3. **Is the preset in `presets`?** Installing a package does nothing until the configuration lists its preset.
4. **Is it a variant `css(file)` cannot write?** `md:card` gets a rule from a plain stylesheet only when that stylesheet compiles `.md\:card` itself. [Configuration](configuration.md#what-it-does-not-do) explains why.
5. **Is it inside a nested rule?** A rule nested in another needs the outer rule's classes too: `.card { .title { … } }` is `.card .title`, so a template naming only `title` keeps nothing. That is what the browser does too; the rule could never apply.
6. **Under PostCSS, is the import there when `frisket` runs?** If `postcss-import` runs first, it inlines the full stylesheet and `frisket` finds nothing to replace. Put `frisket(config)` first in `plugins`.
7. **Under Vite, does your own alias map the import?** The plugin warns once at startup, `resolve.alias already maps …`, and leaves that import untrimmed. Remove the alias.

## An element's, id's, or attribute's rule is missing

Try [`frisket why table`](command.md#why-a-rule-stayed-or-went), `frisket why "#main"` or `frisket why "[data-state]"` first, with your build's inputs. To bring the rule back, name it in [`keep`](configuration.md#keep), such as `keep: ["table", "#main", "[data-state]"]`, or write it as a string beside the code that renders it.

A rule such as `table { … }`, `#main { … }`, or `[data-state] { … }` ships only when a file `frisket` reads shows the name in its role: a `<table>` tag or a `"table"` string, an `id="main"`, a `data-state` attribute. HTML that only reaches the page at runtime, from a CMS, a database, or a component inside `node_modules`, is never read, and neither is an attribute set through `setAttribute` with a name built at runtime. A comment or prose does not count, as [How frisket decides](finding-classes.md#each-file-by-its-language) explains.

When your files render components, such as `<Link>` or `<router-link>`, template code that prints, such as `{{ form }}`, or HTML set from a string, such as `v-html`, your own stylesheets keep their element and attribute rules, as [Components and template output](finding-classes.md#components-and-template-output) explains, so a rule missing there lacked a class or id. A package's stylesheet still loses them, and the build names the rules in a notice, as below.

## A package's stylesheet lost rules a component or template may render

```text
frisket: node_modules/kit/kit.css lost 2 rules that need elements or attributes no file shows, as img, a[aria-current=page], though the project renders markup frisket does not read, as <ChevronDown>, <Link>. If they render any of them, add those to keep, as "img", "a", "[aria-current]".
```

Add the names your components and templates render to [`keep`](configuration.md#keep), such as `keep: ["a", "[aria-current]"]`, and leave out those they never render; `frisket why a` shows each rule that needs one. A component's markup sits inside `node_modules`, which `frisket` does not read, so it cannot tell whether `<Link>` renders the `<a>` the rule needs, and what `{{ form }}` prints is known only when the page is served. The notice is printed on each build until nothing it names is lost.

## A rule is missing only on the built site

If a CMS or a component writes HTML your templates never mention, [check the built pages](command.md#checking-the-built-pages). With `stylesheets` and `content` in your config, run:

```sh
npm install -D htmlparser2 css-select
npx frisket check --pages "dist/**/*.html"
```

If it lists `.article table` and says to keep `"table"`, open the page it names. If the table belongs there, add `"table"` to [`keep`](configuration.md#keep) and rebuild. If the check passes but the rule is still missing, look at the HTML on disk. A table a script inserts after the page loads needs `keep` too; under Vite, [the dev server names it](vite.md#catching-what-a-script-adds) when the script runs.

## A rule ships that nothing uses

Start with [`frisket why .card`](command.md#why-a-rule-stayed-or-went) with your build's inputs. Follow the file and line it gives you, or check the `keep` entry it names. For a long guest list, ask about one selector, such as `frisket why ".nav .dropdown-menu"`.

`frisket` keeps a rule whenever it cannot prove the rule unused. The usual reasons:

- **A file shows the name.** A string that happens to be `"card"` keeps `.card`, a test fixture's `<table>` keeps `table { … }`, and any Markdown file keeps the elements Markdown renders, `table` and `pre` among them. A file read as words, such as `.json`, `.yaml`, or `.py`, shows every word it holds. That is the price of reading without running: an extra rule, never a missing one. Leave the file out with a `!` entry in `content`, such as `"!**/*.stories.*"` for stories, or narrow your `--content` globs.
- **Build output is read back.** Under PostCSS, a build folder that `.gitignore` does not exclude is read like any other, and it names every class your last build kept. Ignore it. The command never reads its own output, and skips any file that starts with `/*! frisket */`.
- **A copy of a package's stylesheet is read.** A copy the preset does not recognize, such as one you edited, names every class it holds. Leave that folder out of `--content`, or leave it out with a `!` entry, such as `"!vendor/**"`.
- **The rule needs nothing `frisket` checks.** `body`, `:root`, `[open]`, `@font-face`, `@keyframes`, and `@property` always stay, since every page has a body and a root, and the browser sets `open` itself.
- **A class inside `:not()` or `:where()`.** `.card:not(.flush)` needs only `card`. A rule is dropped only when a class it requires is missing.
- **The import misses the preset.** Import a package by the name its preset replaces, such as `@codenhub/styles`. A path into its `dist/` folder misses it. Under PostCSS, Sass compiles in what a `@use` loads before the plugin runs, so list your Sass file itself, or write a plain CSS `@import` with `.css` there, as [the PostCSS plugin](postcss.md#which-imports-it-replaces) explains. For `css(file)`, check that the import reaches that same file. If PostCSS processes the file directly, pass its path as `from` so the plugin can match it.

## A listed stylesheet ships whole under Vite

```text
frisket/vite: no import reached node_modules/bootstrap/dist/css/bootstrap.css, so nothing was trimmed for it; import the file stylesheets lists, as an import of another copy of it, such as a .min.css, ships whole.
```

Import the file you list, and let Vite minify it. The plugin trims the file `stylesheets` lists and nothing else, so an import of `bootstrap.min.css` with `bootstrap.css` listed reaches another file, which ships whole. If nothing imports the stylesheet at all, it was never part of the build: remove it from `stylesheets`. [The Vite plugin](vite.md#when-no-import-reaches-a-listed-stylesheet) has the rest. Under PostCSS, the same import ships whole without a warning, so check which file the stylesheet imports.

```text
frisket/vite: no import reached src/scss/_buttons.scss, so nothing was trimmed for it; list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.
```

List the stylesheet your script or page imports, such as `src/styles.scss`, in place of the partial. A Sass partial is compiled into the stylesheet that `@use`s it, and only that stylesheet reaches Vite.

```text
frisket/vite: node_modules/bootstrap/dist/css/bootstrap.css ships whole, all 280620 bytes of it, as stylesheets does not list it; to trim it, add "./node_modules/bootstrap/dist/css/bootstrap.css" to stylesheets.
```

Add the entry the line gives to `stylesheets`. The project imports a package's stylesheet that `stylesheets` does not list, so Vite ships all of it. [A package's stylesheet `stylesheets` does not list](vite.md#a-packages-stylesheet-stylesheets-does-not-list) has the rest.

## A build says nothing was trimmed

```text
frisket/vite: no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in stylesheets.
```

With no `stylesheets` or `presets`, the plugins trim the stylesheets of your project an import reaches, and this build reached none. Look at how the stylesheet arrives:

- **It comes from a package,** as Bootstrap's does. A package's stylesheet is trimmed only once listed: add it to `stylesheets` by its path, such as `"./node_modules/bootstrap/dist/css/bootstrap.css"`.
- **It sits in `public/`,** which Vite copies as it is, without an import. Move it beside your scripts and import it, such as `import "./app.css";`.
- **It is Sass, Less, or Stylus.** With no `stylesheets` or `presets`, only a `.css` file is trimmed. List your stylesheet, such as `stylesheets: [css("./src/app.scss")]`, and the plugin trims the CSS it compiles to, as [A Sass, Less, or Stylus stylesheet](configuration.md#a-sass-less-or-stylus-stylesheet) describes.

PostCSS never learns that a build ended, so it says `the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in stylesheets.` only when the folder it runs in holds no `.css` file, leaving out `node_modules` and what `.gitignore` excludes. Run the build from the project root, or list the stylesheet.

## A stylesheet in stylesheets is refused or cannot be read

```text
css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.
```

List the `.css` file it compiles to, or the package's compiled stylesheet. Or keep the file and run the [Vite](vite.md#a-sass-less-or-stylus-stylesheet) or [PostCSS](postcss.md#a-sass-less-or-stylus-stylesheet) plugin, which trims the CSS your build compiles from it. The command and `build()` read a stylesheet as it is on disk, and a Sass, Less, or Stylus file is not CSS until your build compiles it.

```text
css(./src/card.module.scss): frisket trims a CSS module only as a .module.css file; leave this one out of stylesheets, and it ships whole.
```

Leave it out of `stylesheets`. The step that compiles a CSS module written in Sass, Less, or Stylus also renames its classes, before any plugin sees them.

```text
css(./src/app.scss): text is CSS, so it names a .css file; the CSS of a Sass, Less, or Stylus file is the one its build compiles.
```

`css(file, { text })` takes CSS. Name the stylesheet held in memory by a `.css` file, such as `css("./src/app.css", { text })`.

```text
cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …
```

Write the path from the config file's folder, starting with `./node_modules/`. A path in `stylesheets` is read from there, as [Relative paths](configuration.md#relative-paths) says, not resolved as a package name.

## A config lists no stylesheets or presets

```text
frisket.config.mjs lists no stylesheets or presets, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.
```

Name the stylesheet your layout links, such as `frisket build src/app.css`, and add `--bundle` to trim the stylesheets of your project it imports as well. The command found no stylesheet to trim: the config's `stylesheets` and `presets` are missing or empty, none was named after `build`, and no page it read links a `.css` file of the project by a written-out path. A link written with template code, as Django's `{% static 'app.css' %}`, names no file the command can find, nor does a page it does not read, outside `content`. A package's stylesheet is trimmed only once listed in `stylesheets`, as [With no stylesheets or presets](configuration.md#with-no-stylesheets-or-presets) explains. `build()` and `frisket/browser` fail with `build() lists no stylesheets or presets` instead, since nothing names them a stylesheet: pass `stylesheets`.

## The command will not build what a page links

```text
the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.
```

With no stylesheet named and no `stylesheets` or `presets`, the command builds each stylesheet your pages link, each to its own file, so `-o` names the folder that holds them, such as `-o dist`, rather than one file. Set `output` in the configuration to that folder to stop passing it.

```text
--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.
```

A report covers one stylesheet, and your pages link several. Name the stylesheet to report on after `build`, or give each its own config, with its own `report`, in [a list of configs](configuration.md#several-stylesheets).

```text
the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.
```

The command writes each stylesheet your pages link under the output folder, at its path in the project, so it passes over a stylesheet that already lies inside that folder: writing it would replace the file it reads. Here every stylesheet your pages link lies inside the output folder, as `css/app.css` does with `-o css` or `-o .`. Name a folder that holds none of them, such as `-o dist`.

## A plugin refuses the config file

`frisket()`, with no config, loads `frisket.config.js`, `.mjs`, `.ts`, or `.mts` from the Vite root, or, for PostCSS, from the folder the build runs in. It fails, naming the file:

- **`exports a list of configs, which only the frisket command builds`.** A plugin trims one set of stylesheets, so it takes one config. Pass the one it is for, such as `frisket(configs[0])`, or export one object. [Several stylesheets](configuration.md#several-stylesheets) explains the list.
- **`no frisket.config.js, … in /home/me/app`.** The file is in another folder, or not written yet. Move it to the folder the message names, or pass the config.

## A key in the config is unknown

```text
frisket: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

Rename the key to the one the message suggests. Every route, the command, `build()`, and both plugins, stops on a key the configuration does not hold, rather than ignore it: a misspelled `keep` would keep nothing, and a misspelled `dropUnreferenced` would drop nothing, both without a word. It suggests one that differs only in case, such as `Content`, or by a letter or two, such as `dropUnrefrenced`. When none is close, the message lists every key a config holds instead.

`guard` is not one of them, and the message says where it goes instead: it is the Vite plugin's own option and goes in its second argument, such as `frisket(config, { guard: false })`, since the command and the PostCSS plugin have no use for it.

## A keep entry is refused

```text
frisket: frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …
```

Write each name as its own entry, such as `"table", "td"` for `"table td"`, or `".prose *"` to keep everything inside `.prose`. A [`keep`](configuration.md#keep) entry is one name a file could show: an element, a class, an id, an attribute without a value, or a custom property, such as `"table"`, `".prose"`, `"#app"`, `"[data-theme]"`, or `"--brand"`.

[`--keep`](command.md#options) takes the same entries, and its message starts `--keep: keep holds`. It refuses a pattern:

```text
frisket: --keep "/^modal-/" is a pattern, which the command line cannot give; …
```

Name each class instead, with braces for several, such as `--keep ".modal-{open,backdrop}"`, or put the pattern in the config's `keep`, such as `keep: [/^modal-/]`. The shell hands `frisket` text, which `keep` would read as a name.

## A content entry matches no file

Every route fails rather than build without the files you named, and the message names the entry. When `frisket` can tell why, it says so instead of the generic "check the path":

- **`is a folder … not a file; name the files in it, as in "templates/**/*"`.** An entry names files, not folders. Add a glob for the files inside.
- **`a * or ** does not enter node_modules, so name the folder to read one`.** A wildcard never wanders into `node_modules`, so a dependency's demo pages cannot keep classes. Name the folder in the entry: `"node_modules/@acme/ui/dist/**/*.js"`.
- **`a [ in a glob starts a set of characters, so write [[] for a bracket in a name`.** A route file such as `src/routes/[slug]/page.svelte` reads as a glob. Write `src/routes/[[]slug]/page.svelte`, or name the file exactly, since an existing literal path is read as it is.
- **`matches only files a ! entry leaves out`.** Every file the entry names, a `!` entry leaves out, so it reads nothing. Remove the entry, or narrow the `!` entry.
- **`is a folder, and leaves out no file`**, for a `!` entry. A glob names files, so `!stories` matches none of the files inside the folder. Write `!stories/**`.
- **`check the path, or run from the project root`**, from the command, and **`check the path, which is read from the Vite root`** or **`… the working directory`**, from the plugins. A `content` entry in a config file is relative to the file's folder, and one on the command line to the folder the command runs in, as [Relative paths](configuration.md#relative-paths) says. Fix the path, or, for the command, run it from the folder the entry starts at.

Under Vite, an entry that matched at startup and later matches nothing, because its last file was deleted, does not stop the server; it reads nothing until a file appears.

## A block is never closed

```text
frisket: src/widgets.css:4: a block opened here is never closed; frisket closed it at the end of the file.
```

Look for the opening `{` on line 4 of `src/widgets.css`. Add the matching `}` where the block should end. If the block is a `@media` query, for example, the rules that follow it may now apply only when the query matches.

The build continues. For each open block in a [`css(file)` stylesheet](configuration.md#a-stylesheet-of-your-own-cssfile), the command prints a notice on stderr and [`build()`](command.md#from-code-build) returns it in `notices`. Vite logs a warning and PostCSS includes it in `result.warnings()`. The line refers to the original file, even if the rule is trimmed.

## A stylesheet nests too deep

```text
frisket: src/widgets.css:1001: nests more than 1000 levels deep
```

Look at line 1001 of `src/widgets.css` for what a tool generated there, such as a rule nested in itself over and over, or many blocks opened and never closed. frisket reads a stylesheet up to 1,000 levels deep. Every block counts one level, whether a rule, an at-rule such as `@media`, or a rule nested in another. The selectors nested in one another's parentheses, such as `:is(:not(.a))`, count on their own, up to 1,000 in one selector. A stylesheet a person writes stays far below both.

The build stops and writes nothing. The Vite and PostCSS plugins fail with the same message, after `frisket/vite:` or `frisket/postcss:`. When a package's preset writes CSS that nests too deep, the message names the source in place of a file, such as `@acme/ui:1: nests more than 1000 levels deep`; report it to the package.

The command counts the blocks an import's conditions write too, since it writes what `@import "./theme.css" layer(theme) screen` imports inside `@media screen{@layer theme{…}}`, two levels deeper than the file nests. Past the limit it names the import, or the file it imports:

```text
frisket: src/s500.css: @import "./s501.css" has conditions (layer(a) screen) that, with those of the imports that reach it, nest its rules more than 1000 levels deep; import some of them plainly.
frisket: src/theme.css: nests more than 1000 levels deep inside the conditions of @import "./theme.css" in src/app.css and the imports that reach it; import it plainly.
```

Import some of them without conditions, or put the rules of the chain in fewer files. Only a chain of imports that each add conditions reaches it.

## A nested selector is too long

```text
frisket: src/widgets.css: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out
```

Look in `src/widgets.css` for a selector list nested in itself over and over. Write those rules without nesting the list in itself, or remove them if a tool generated them. Only a hostile or generated stylesheet reaches this limit.

`frisket why`, `frisket check`, the [report](configuration.md#report), and the Vite plugin's [guard](vite.md#catching-what-a-script-adds) show a removed nested selector with its parents written in: each `&` stands for the parent's selectors, and a selector with no `&` follows them. Each selector list nested in another multiplies the length of that text. `.a,.b{` nested in itself 20 levels deep is 149 bytes, and its selectors written out pass 1,000,000 characters at the 18th level, so past that length frisket stops rather than write them.

The trim itself has no such limit: it judges each nested rule by its parents' selectors without writing them in, so `frisket build` and the plugins trim the stylesheet as usual when nothing asks for the selectors written out.

The command stops and writes nothing. The Vite and PostCSS plugins fail with the same message, after `frisket/vite:` or `frisket/postcss:`. When a package's preset writes such CSS, the message names the source in place of a file, such as `@acme/ui: a nested selector, with its parents written in, passes 1,000,000 characters, too long to write out`; report it to the package.

## A keep comment has no start or no end

```text
frisket: src/widgets.css:12: /* frisket keep start */ has no end; frisket kept every rule after it to the end of its block.
frisket: src/widgets.css:30: /* frisket keep end */ has no start; frisket ignored it.
```

Add the missing `/* frisket keep end */` where the kept rules end, or remove the end left over from an earlier edit. A [keep comment](configuration.md#keeping-a-rule-from-its-stylesheet) start and end pair only at the same level: a start inside a `@media` block or a rule ends at the first end inside that same block. Until then, a start keeps every rule after it to the end of its block, the safe way to be wrong, and an end does nothing.

The build continues, and the notice reaches you as for [a block never closed](#a-block-is-never-closed): on stderr from the command, in `notices` from `build()`, as a Vite warning, or in PostCSS's `result.warnings()`.

## `@compose` refuses a variant

```text
frisket/vite: src/app.css:4: no preset gives the variant "sm" in "sm:primary"
frisket/vite: src/app.css:4: "md:md:btn" names the variant "md" twice
```

A class inside `@compose` takes the variants your presets list in their `variants` table, stacked as in your markup. For the first, check the spelling, and that the preset that lists `sm` is in `presets`: a [`css(file)`](configuration.md#a-stylesheet-of-your-own-cssfile) stylesheet lists none. For the second, remove the repeated variant. [Composing classes](composing.md#errors) lists every `@compose` error.

## The command will not write the output

`holds something this command did not write` means the file at `--output` does not start with the head `frisket build` writes, and is not empty. The command will not replace a file it cannot tell is its own build, so a mistyped path never wipes a template. If it is another tool's old build, such as the output of `chs build` or `chi build`, delete or move it once.

## An import is ignored or refused under PostCSS

`follows @import …, which frisket replaces with rules` and `has conditions (…), which frisket cannot keep` are the plugin protecting you from CSS's own rule that an `@import` after a rule is silently ignored. [PostCSS plugin](postcss.md#the-import-order-rules) shows each with its fix: move the other import above, and drop the condition from a package's import.

`which frisket cannot write around the @import "…"` means a listed stylesheet you import with a condition, such as `layer(vendor)`, starts with an `@import` of its own, which would land inside `@layer vendor { … }`, where browsers ignore it. On the command, list that file in `stylesheets` too, so its rules go there instead. On PostCSS, import the stylesheet plainly, or import the file it imports yourself, above it, with the same condition.

## A bundle stops at an import

`names no file frisket can find to bundle` means that with [`bundle`](configuration.md#bundle) on, an `@import` reaches nothing on disk, and the command won't write a stylesheet whose import would 404. Check the path, which is relative to the stylesheet that holds the import, or install the package it names. An import of a URL, such as `https://…`, or of a path from your site's root, such as `/print.css`, is never looked for, so it isn't the one failing.

`would follow the rules of src/base.css in the output … import src/fonts.css before src/base.css` means a file the bundle writes in holds an `@import` of a URL, and the files imported before it bring their rules first, so the browser would skip it. Import the file that holds it first, or move the URL's `@import` to the top of your first stylesheet. With a condition on the outer import, such as `@import "./fonts.css" print`, the URL's import would land inside `@media print { … }`, where browsers ignore it too: import that file plainly.

`names a file outside its package` means that with [`bundle`](configuration.md#bundle) on, a stylesheet in `node_modules` imports a file outside its own package, and `resolves to …, outside the package` means that a package's `style`, `exports`, or `main` leads outside the package. The bundle would write that file into your stylesheet, so the command stops and writes nothing. Report it to the package. `is not a .css file; the bundle imports only CSS` means an `@import` reaches a file that doesn't end in `.css`, which the bundle doesn't write in. Import the stylesheet itself.

## A copy in assets/ is refused

`cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes` means that with [`bundle`](configuration.md#bundle) on, a file a `url()` names would be copied over a different file already in `assets/` beside the output. A copy is named by its bytes, so an old copy never clashes with a new one: the file there was written by something else, or edited after the build copied it. The command never replaces it, since it may be yours, and writes nothing. Move or rename that file, or delete it if you know it's an old copy.

`url() names src/img/missing.png, which is no file, so the bundle leaves it as written` is a notice, not a failure: the path is rewritten to reach the same place from the output, and nothing is copied. That's right when your server serves the path from somewhere else, as a folder Django's `collectstatic` gathers; otherwise fix the path in the stylesheet.

`node_modules/kit/kit.css: url(../../.env) names a file outside its package node_modules/kit` means that with `bundle` on, a stylesheet in `node_modules` names in a `url()` a file outside its own package, which the bundle would copy to where your site serves it. The command stops and writes nothing. Your own stylesheets may name any file, and a package's only its own, so report it to the package.

`src/app.css: @compose btn from node_modules/kit/kit.css: url(../../.env) names a file outside its package node_modules/kit` means the same for a rule `@compose` copies out of a package's stylesheet into yours. Your stylesheet may name any file, so the `url()` is judged from the package's file it was written in, and only in a rule the trim keeps. The command stops and writes nothing. Stop composing that class from the package, or report it to the package.

## An error names a file frisket cannot read

`cannot read "…" (EACCES); fix its permissions or add it to .gitignore.` Every route that reads from disk reads the whole project unless `scan` is off, so an unreadable file anywhere in it, such as a database volume or a socket a container left behind, stops the build rather than leave its classes out silently. Fix its permissions, or add it to `.gitignore` so it is not read. For a `content` file the advice is to remove it from `content`, and for an unreadable `.gitignore`, which is read before any rule applies, to remove the file.

## Node.js is too old

`needs Node.js 24 or newer; this is Node.js …` comes from the command and both plugins alike, before anything else runs. Vite 5 still runs on Node.js 18, so a project can meet Vite's floor and miss `frisket`'s. Upgrade Node.js.

## Still stuck

Write a [report](configuration.md#report), such as `frisket build --report frisket-report.json`: it lists each selector removed and the names it lacks, so searching it for the rule's selector says which name to show in a file or add to `keep`. Or build with `frisket build --no-minify` and read the output: it holds exactly what was kept, one declaration to a line, which shows whether a class was found. The [API reference](reference/index.md) has the exact signature of every export.

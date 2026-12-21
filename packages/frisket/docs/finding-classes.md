---
title: Finding classes
description: How frisket reads each file by its language, and a language of your own, which words count as classes, elements, ids, and attributes, and which files each route reads and skips.
order: 2
---

# Finding classes

A rule ships when a class it needs is found in your project's files. This page explains what "found" means: how each file is read, which words count, and which files are read at all. When a rule is missing or one is kept that you expected gone, the answer is almost always here.

## Each file by its language

`frisket` reads each file as text and never runs it. It picks a reader by the file's extension, or by the [`languages`](configuration.md#languages) you configure, and each reader counts a word only in the role it plays: a tag name is an element, an attribute name an attribute, an `id` value an id, and a `class` value holds classes. So `<table>` keeps `table { … }` but not `.table`, and prose, comments, and keywords keep nothing.

```html
<button class="btn md:btn-lg px-1.5" id="save" data-state="idle">Save</button>
```

This shows the element `button`, the attribute names `class`, `id`, and `data-state`, the id `save`, and the class words `btn`, `md:btn-lg`, and `px-1.5`. `idle`, the value of `data-state`, counts as a class word too, as every other attribute's value does below, while `Save`, the text, shows nothing.

- **Markup** includes `.html`, `.htm`, `.vue`, `.svelte`, `.astro`, and the [templates below](#html-templates). Vue's `:class`, Svelte's `class:active`, Astro's `class:list`, and Angular's `[ngClass]` and `[class.active]` hold classes too, and so does every other attribute's value unless HTML defines it as something else, such as `role`, `aria-*`, `href`, `src`, `alt`, `title`, `type`, or `style`, so a component's prop such as Vue's `enter-active-class` or Headless UI's `enterFrom` keeps its classes. Alpine's `x-transition:enter` holds classes, not script. Vue's `<Transition name="fade">` and `<TransitionGroup>` show the classes Vue builds from the name, as `fade-enter-active` and `fade-leave-to`, or `v-enter-active` with no name, and React Transition Group's `<CSSTransition classNames="fade">` shows `fade-enter`, `fade-enter-active`, and the rest, as long as the name is written as text rather than set by code. A tag that starts with a capital letter in a component file, as `<DataTable>`, is a component and names no element. A table's row, cell, or column also shows what the browser adds around it, so `<table><tr>` shows `tbody` and `<col>` shows `colgroup`. `<script>` is read as script and `<style>` is skipped.
- **Script**: `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`, and `.tsx`. A string counts in every role, since `"table"` may be `createElement("table")` or `classList.add("table")`. An object key holds a class, as in `clsx({ active: isOn })` or the shorthand `clsx({ disabled })`, and so does a property after a dot, as a CSS module's `styles.card`. `el.dataset.state` and `el.dataset["state"]` show the attribute `data-state`, and a few properties show the attribute they set: `el.hidden` shows `hidden`, `el.inert` shows `inert`, `el.className` and `el.classList` show `class`, `el.readOnly` shows `readonly`, `el.popover` shows `popover`, and an ARIA property such as `el.ariaDisabled` shows `aria-disabled`. Other properties, such as `el.disabled` and `el.checked`, show no attribute, since a stylesheet matches those states with `:disabled` and `:checked`. A JSX tag is read as markup, in any of these files, and the text between JSX tags shows nothing. Comments, regular expressions, and other identifiers show nothing.
- **Markdown**: `.md`, `.markdown`, and `.mdx`. A Markdown file shows every element Markdown can render, `table`, `pre`, `code`, and `blockquote` among them, since `| a | b |` never writes `<table>`. HTML in it is read as markup, and prose shows nothing.
- **Words**: every other file, `.json`, `.yaml`, `.pug`, `.haml`, `.py`, and `.rb` among them. Every word counts in every role, since Pug's `table.data` writes an element and a class without markup. A reader of [your own](#a-language-of-your-own) can read such a language by its roles.

### HTML templates

`frisket` reads these files as markup. The longest matching ending wins, so `base.html.j2` is Jinja and `card.blade.php` is Blade.

| Templates                                    | File endings                                    |
| -------------------------------------------- | ----------------------------------------------- |
| Django                                       | `.html`, `.htm`                                 |
| Jinja                                        | `.jinja`, `.jinja2`, `.j2`                      |
| Nunjucks, Handlebars, Liquid, Twig, Mustache | `.njk`, `.hbs`, `.liquid`, `.twig`, `.mustache` |
| PHP and Blade                                | `.php`, `.blade.php`                            |
| ERB, EJS, JSP                                | `.erb`, `.ejs`, `.jsp`                          |
| Razor                                        | `.cshtml`, `.razor`                             |
| Go                                           | `.gohtml`, `.tmpl`                              |
| Phoenix HEEx and EEx                         | `.heex`, `.eex`, `.leex`                        |

Template code can print anything. Its words count in every role, whether the code stands between tags, inside a tag, or inside an attribute value. This includes `{{ }}`, `{% %}`, `<% %>`, `<?php ?>`, Blade's `@class([...])`, JSP's `${…}`, and HEEx expressions such as `class={["btn", @active && "active"]}`. Anything unfamiliar inside a tag is read as words too.

A component still shows its attributes. In HEEx, `<.input class="field" />` shows the class `field`. Only the component knows whether it will render an `<input>`.

In this Razor link, the comparison and quotes inside `@(…)` leave the tag and its class value open. Both `many` and `single` count, as does `link`. The word `table` in the link text keeps no rule.

```html
<a asp-action="Index" class="@(Model.Count > 1 ? "many" : "single") link">View table</a>
```

If you used prose or HTML comments to list classes added at runtime, move those names into `keep` or write them in a string in your code. A comment is written for the next person who reads the code, and `frisket` is not that person.

### A language of your own

[`languages`](configuration.md#languages) maps a file name ending to a language `frisket` reads, as `{ ".tpl": "HTML" }`, or to a reader of your own. A reader is a function that takes a file's text and name and returns the classes, elements, ids, and attributes it shows. Read as words, a Pug template keeps the rules of the words in its prose too; a reader built on Pug's own lexer counts each word only in its role.

`frisket` ships no Pug reader and needs no Pug package. This one uses `pug-lexer`, which you install yourself:

```js
// frisket.config.mjs
import lex from "pug-lexer";

// `table#main.data(data-state=state)` shows the element `table`, the id `main`, the class `data`, and the attribute `data-state`.
function readPug(text, file) {
  const shown = { classes: [], elements: [], ids: [], attributes: [] };

  for (const token of lex(text, { filename: file })) {
    if (token.type === "tag") {
      shown.elements.push(token.val);
    } else if (token.type === "id") {
      shown.ids.push(token.val);
    } else if (token.type === "class") {
      shown.classes.push(token.val);
    } else if (token.type === "attribute") {
      shown.attributes.push(token.name);
      // A class attribute's value is code, as `class=active ? "on" : "off"`, whose strings may be classes.
      if (token.name === "class" && typeof token.val === "string") {
        shown.classes.push(token.val);
      }
    } else if (token.type === "code" || token.type === "interpolated-code") {
      // Code may build a class, as `- const kind = "btn-lg"`.
      shown.classes.push(token.val);
    }
  }

  return shown;
}

export default {
  stylesheets: ["./src/app.css"],
  languages: { ".pug": readPug },
};
```

The prose in `p Save the table` shows nothing, and a mixin call such as `+card` names no element. A template the lexer cannot read fails the build with the lexer's message, naming the file. A reader may be `async`, as one that calls a compiler in another process would be.

### Words and their parts

Each run of text between spaces is tried whole first, without the quotes, commas, semicolons, and braces around it, as a `class` attribute separates its classes, so `w-[calc(100%-2rem)]`, `!mt-0`, `@lg:flex`, and `café` are found. Otherwise a word is a run of the characters a class name commonly holds: letters, digits, `_`, `-`, `:`, `.`, and `/`. Each source then says which class words are its classes, and each source gets only the words it claimed. A `css("./src/widgets.css")` source claims the classes `widgets.css` defines; `@codenhub/styles` claims its own classes and the utilities it knows.

A word no source claims is read again by its parts:

- **Around each colon.** A Ruby hash's `active: true` in a view finds `active`.
- **Around each dot and slash.** A word such as `px-1.5` or `w-1/2` stays whole when a source claims it, so a dot inside a class is never mistaken for punctuation.
- **A dot or slash at either end is dropped first**, since no class starts or ends with one.

Because nothing runs, two things follow:

- **A class assembled at runtime is never found.** `` `btn-${size}` `` names `btn-` and `size`, not `btn-lg`. Write each whole name in a string somewhere in your files, even in a lookup table: `const sizes = { lg: "btn-lg", sm: "btn-sm" }`, or name them in `keep`. The build tells you when it sees such code, as [below](#names-built-at-runtime).
- **A string that only looks like a class keeps its rule.** A label `"card"` keeps `.card` when a source defines it. The cost is a few extra rules, never a missing one.

## Names built at runtime

Sooner or later, a project builds a class name from parts. `frisket` notices where code builds a class name from a start and something only known at runtime: a template literal, as `` `btn-${size}` ``; a string added to, as `"btn-" + size`; or template code inside an attribute value, as `class="btn-{{ size }}"` or Svelte's `class="btn-{size}"`. The start must touch the code and end in `-`, `_`, or `:`, so `` `card ${extra}` `` is not one.

When the classes of a `css(file)` stylesheet that start with it lost their rules, because no file writes them whole, the build prints a warning naming the file, the classes, and the [`keep`](configuration.md#keep) entry that brings them back:

```text
frisket: src/Button.tsx builds class names that start with "btn-" at runtime, and no file writes .btn-lg, .btn-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".btn-{lg,sm}".
```

The command prints it on stderr and returns it among `build()`'s `notices`, the Vite plugin logs it once, after the build or, in `vite dev`, once a page loads the stylesheet, and the PostCSS plugin adds it to its result's warnings once. The plugins say it only of a stylesheet they trimmed: when your app imports `bootstrap.min.css` and `stylesheets` lists `bootstrap.css`, the copy you import ships whole, nothing was dropped, and the Vite build warns of that instead. Past eight classes, it names three, puts them in the `keep` entry, and gives a pattern with the count, to add only when the code can build any of them. It names first the classes whose rest the file that builds them writes as a string, then the others in order. With Bootstrap 5.3 and a component that writes `` `btn btn-${variant}` `` with `variant = "secondary"`:

```text
frisket: src/Button.js builds class names that start with "btn-" at runtime, and no file writes 27 classes, as .btn-secondary, .btn-check, .btn-close whole, so their rules were dropped. If the code builds some of them, add those to keep, as ".btn-{secondary,check,close}"; the pattern /^btn-/ keeps all 27, so add it only if the code can build any of them.
```

When the files build names from starts that overlap, as `d-` and `d-md-`, one warning names the shortest start and every class under it, rather than one warning for each. The warning ends once no class it is about is dropped, so keep the pattern, or every such class, not only the examples a long warning names; keeping only the ones the code builds leaves it naming the rest, which is safe to ignore once you have checked them. `frisket` cannot tell which of the classes the code builds, so it names them all; list only those it can build. It says nothing about a package source's classes, since a source writes only the classes it is asked about.

A component library that builds its names inside `node_modules`, as react-bootstrap's `<Button variant="primary">` builds `btn-primary`, gets no warning, since `frisket` never reads that code; [Component libraries](frameworks/bootstrap.md#component-libraries) shows what to keep.

## Classes a framework adds

Some frameworks add classes from their own code, which sits in `node_modules`, an installed Python package, a gem, or a `vendor` folder, so `frisket` never sees the names and no warning says so. Name in [`keep`](configuration.md#keep) the ones your stylesheet styles:

- **Angular forms** add `ng-valid`, `ng-invalid`, `ng-pending`, `ng-pristine`, `ng-dirty`, `ng-touched`, and `ng-untouched` to each control and its form, and `ng-submitted` to a submitted form: `".ng-{valid,invalid,pending,pristine,dirty,touched,untouched,submitted}"`.
- **Vue Router's `<RouterLink>`**, and Nuxt's `<NuxtLink>`, add `router-link-active` to a link whose route is the current one or holds it, and `router-link-exact-active` to a link to the current route itself: `".router-link-{active,exact-active}"`. A link that sets `active-class` or `exact-active-class` writes its own names, which are found.
- **Django forms** put `errorlist` on a list of errors, with `nonfield` beside it for the errors of the whole form and `nonform` for those of a formset, and `helptext` on a field's help text: `".errorlist"`, `".nonfield"`, `".nonform"`, `".helptext"`.
- **Rails** wraps a form field that has errors in `<div class="field_with_errors">`: `".field_with_errors"`.
- **htmx** adds `htmx-request` while a request runs, and `htmx-swapping`, `htmx-settling`, and `htmx-added` while it swaps new content in: `".htmx-{request,swapping,settling,added}"`. You write `htmx-indicator` yourself, so it is found.

Laravel's `$users->links()` renders its pagination from views in `vendor/laravel/framework`, which a Laravel project's `.gitignore` leaves out, so their classes are not read. Name the view your pages use in `content`, as `"vendor/laravel/framework/src/Illuminate/Pagination/resources/views/tailwind.blade.php"` for the default, or `bootstrap-5.blade.php` in the same folder after `Paginator::useBootstrapFive()`. Or run `php artisan vendor:publish --tag=laravel-pagination`, which copies the views into `resources/views/vendor/pagination`, where they are read like your own.

## The routes read different files

Every route reads the whole project and lets you name more in `content`. `scan: false`, or the command's `--no-scan`, reads only what you name.

### The command

`frisket build` reads the files its `--content` entries and the configuration's `content` name, less those a `!` entry leaves out. An entry that matches no file, or a file it cannot read, fails the build, naming it.

It reads the project too: every file under the folder it runs in, with the same files left out as [the plugins](#the-plugins) leave out, and its own output and report too. The report names every selector the build removed, so reading it would keep them all. Like the PostCSS plugin, it knows no build output but its own: ignore yours in `.gitignore`, as Django's `STATIC_ROOT`, or its classes keep their rules. A file or folder it cannot read stops the build the same way, naming it. A file both name is read once. With `scan: false` in the configuration, or `--no-scan`, it reads only the files `content` names, which must name one. `frisket why` and `frisket check` read what `build` reads.

### The plugins

`frisket/vite` reads every file under the Vite root, and `frisket/postcss` every file under the working directory, each the same way. They leave out:

- **What `.gitignore` excludes**, with git's own rules: the `.gitignore` in the root, in every folder below it, and in every folder above it up to the one that holds `.git`, each relative to its own folder; the last matching line wins, and a deeper file overrides a higher one. The root itself is always read, even when a `.gitignore` above it ignores its folder. `.git/info/exclude` and your global excludes file are not read, so a build writes the same stylesheet on every machine. Matching is case-sensitive everywhere.
- **`node_modules` and `.git`**, at any depth.
- **Stylesheets**: `.css`, `.less`, `.sass`, `.scss`, `.styl`, `.stylus`, `.pcss`, `.postcss`, and `.sss`. A property value is a word too, and `border: 1px solid` would keep a `.solid` rule. The `<style>` block of a Vue or Svelte file is skipped for the same reason. With [`dropUnreferenced`](configuration.md#dropunreferenced), on by default, both are read too, for the custom properties and animation and font names they mention, never for classes.
- **Binary files**: a file with a NUL byte in its first 8,000 bytes, unless it starts with a UTF-16 byte order mark. Only those bytes are read, so a video in `public/` costs nothing.
- **Under Vite only, the build output and the cache**: `build.outDir` (and each environment's on Vite 6 and newer), Vite's cache folder, and the plugin's own. The PostCSS plugin has no way to know your build output, so it leaves it out only when `.gitignore` does. Ignore your build output, or its classes keep their rules.

A link to a file is read; a link to a folder is not followed, so a link cycle cannot hang the read. A file or folder the plugin cannot read stops the build, naming it, rather than ship a stylesheet without its classes. The message says to fix its permissions or add it to `.gitignore`.

`content` adds files on top. A file it names is read whatever the rules above say, a stylesheet or a file `.gitignore` excludes included. An entry that starts with `!`, as `!**/*.stories.*`, leaves files out instead, for files a project commits that no page uses, such as stories and tests; [Leaving files out](configuration.md#leaving-files-out) has the rules.

## Copies are skipped

A copy of a file a source ships names every class that source has, so reading it would keep them all. Django's `collectstatic`, for one, copies each package's stylesheets into a static folder that is easy to point `--content` at. Every route skips two kinds of copy:

- **A file `frisket build` wrote**, recognized by the comment it starts with, `/*! frisket */`. Reading last build's output would keep last build's classes forever. The command also never reads its own `--output`, however a glob reaches it.
- **A file a source recognizes as its own**, through the source's `isCopy`. `css(file)` recognizes a file whose text is exactly the stylesheet's; `@codenhub/styles` recognizes its stylesheets and tables.

A copy that a source does not recognize, such as a stylesheet you edited after copying it, is read like any other file.

## Next

[The command](command.md) puts this to work: `frisket build`, its options, and what it writes.

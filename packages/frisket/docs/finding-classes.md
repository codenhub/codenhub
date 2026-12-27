---
title: How frisket decides
description: What frisket reads in each file, by language and role, when it keeps a rule, what keep and dropUnreferenced change, and how a preset differs from a stylesheet.
order: 2
---

# How frisket decides

`frisket` drops a rule only when it is sure the rule cannot match. When it cannot tell, it keeps the rule, since a few bytes too many cost less than a broken page.

The shop from [Getting started](getting-started.md) kept `.card-title`, dropped `.nav`, and lost `.dropdown-menu.show` until `keep` named `.show`. This page explains each of those calls. It covers what `frisket` reads in your files, when a rule stays, what `keep` and `dropUnreferenced` change, and how a preset differs from a stylesheet. When a rule is missing, or one stays that you expected gone, the answer is almost always here.

## Asking about one rule

`frisket why` prints the decision for one name, with the file and line behind it. In the shop, run from the project root:

```sh
npx frisket why .card-title
```

```text
.card-title found in templates/index.html:23
Claimed by node_modules/bootstrap/dist/css/bootstrap.css
node_modules/bootstrap/dist/css/bootstrap.css: .card-title kept
  .card-title from templates/index.html:23
```

The rest of this page explains the parts of that answer. [`why` and `check`](why-and-check.md) covers the command itself.

## What it reads

### Each file by its language

`frisket` reads each file as text and never runs it. It picks a reader by the file's extension, or by the [`languages`](configuration.md#languages) you configure. Each reader counts a word only in the role it plays:

- a tag name is an element;
- an attribute name is an attribute;
- an `id` value is an id;
- a `class` value holds classes.

So `<table>` keeps `table { … }` but not `.table`. Prose, comments, and keywords keep nothing, except the `className` in a [WordPress block](build-tools/wordpress.md#what-to-know), whose settings are written as an HTML comment.

Take the shop's dropdown button:

```html
<button class="btn btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown">Account</button>
```

It shows the element `button`, the attributes `class`, `type`, and `data-bs-toggle`, and the classes `btn`, `btn-outline-secondary`, and `dropdown-toggle`. `dropdown`, the value of `data-bs-toggle`, counts as a class word too, since most attribute values can hold classes, as the Markup item below explains. The text, `Account`, shows nothing. That is why `.nav` was dropped although the page has a `<nav>`:

```sh
npx frisket why nav
```

```text
nav found in templates/index.html:9
nav appears in no stylesheet, as an element; .nav does, so ask about it, as in frisket why .nav.
```

Each kind of file has its own reader:

- **Markup** covers `.html`, `.htm`, `.vue`, `.svelte`, `.astro`, and the [templates below](#html-templates).
  - Vue's `:class`, Svelte's `class:active`, Astro's `class:list`, and Angular's `[ngClass]` and `[class.active]` hold classes.
  - So does every other attribute's value, unless HTML defines it as something else, such as `role`, `aria-*`, `href`, `src`, `alt`, `title`, `type`, or `style`. A component's prop, such as Vue's `enter-active-class` or Headless UI's `enterFrom`, keeps its classes this way. Alpine's `x-transition:enter` holds classes, not script.
  - Vue's `<Transition name="fade">` and `<TransitionGroup>` show the classes Vue builds from the name, such as `fade-enter-active` and `fade-leave-to`, or `v-enter-active` with no name. React Transition Group's `<CSSTransition classNames="fade">` shows `fade-enter`, `fade-enter-active`, and the rest. A name set by code shows the classes of each name written whole in it, so `:name="back ? 'slide-right' : 'slide-left'"` keeps both transitions and `:name="kind"` keeps none. Nuxt's `<NuxtPage :transition="{ name: 'page' }">` shows the same classes.
  - A tag that starts with a capital letter in a component file, such as `<DataTable>`, is a component and names no element. A project whose files render one keeps the element and attribute rules of its own stylesheets, as [Components and template output](#components-and-template-output) explains.
  - A character written as HTML encodes it is read as the browser reads it, so `class="[&amp;_p]:mt-0"` shows the class `[&_p]:mt-0`.
  - A table's row, cell, or column also shows what the browser adds around it, so `<table><tr>` shows `tbody` and `<col>` shows `colgroup`. A script that writes `"<tr>"` into a table shows it too.
  - `<script>` is read as script, and `<style>` is skipped. In Vue and Svelte files, a `<template lang="pug">` is read as words, as a `.pug` file is, and so is one in any language but HTML. A `<Transition name="fade">` written in Pug shows `fade` and not the classes Vue builds from it, so name those in [`keep`](#what-no-file-shows-keep).
- **Script** covers `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`, and `.tsx`.
  - A string counts in every role, since `"table"` may be `createElement("table")` or `classList.add("table")`.
  - An object key holds a class, such as `active` in `clsx({ active: isOn })` or the shorthand `clsx({ disabled })`. So does a property after a dot, such as a CSS module's `styles.card`.
  - `el.dataset.state` and `el.dataset["state"]` show the attribute `data-state`.
  - A property or an object key also shows the attribute of its name, since setting one often sets the other: `document.documentElement.dir = "rtl"` and `Object.assign(el, { dir: "rtl" })` show `dir`, `el.disabled` shows `disabled`, and `el.readOnly` shows `readonly`. Where the two are spelled differently, it shows the attribute: `el.className` and `el.classList` show `class`, `label.htmlFor` shows `for`, and `el.ariaDisabled` shows `aria-disabled`.
  - A call that makes an element shows it: `table.insertRow()` shows `tr` and the `tbody` a browser adds, `row.insertCell()` shows `td`, `table.createTHead()` shows `thead`, and `new Image()` shows `img`.
  - A transition set in script shows the classes Vue builds from its name, as `<Transition>` does: Nuxt's `pageTransition: { name: "page" }` and `layoutTransition`, a middleware's `to.meta.pageTransition.name = "page"`, and `h(Transition, { name: "fade" })`. With the name in a variable, it shows only `v-enter-active` and the rest of the set Vue uses with no name.
  - A JSX tag is read as markup, in any of these files, and the text between JSX tags shows nothing.
  - Comments, regular expressions, and other identifiers show nothing. A `/` after an operator or expression-start keyword is still a regular expression, so a quote inside it does not hide later literal classes on the same line or in a sibling expression.
- **Markdown** covers `.md`, `.markdown`, and `.mdx`. A Markdown file shows every element Markdown can render, `table`, `pre`, `code`, and `blockquote` among them, since `| a | b |` never writes `<table>`. HTML in it is read as markup, and prose shows nothing.
  - An attribute list shows its classes, ids, and attributes: `{.lead}` and `{#intro .lead}`, as Hugo and markdown-it-attrs read them, and `{: .lead}`, as Jekyll does.
  - A container such as `::: warning` shows the class `warning`, with `custom-block` and `custom-block-title`, which VitePress puts around it, and the `<div>`, or for `::: details` the `<details>` and `<summary>`, it writes.
  - A fenced code block shows its language as renderers write it: ` ```js ` shows `language-js`. The classes a highlighter puts on each word, such as `token` or `hljs-keyword`, need [`keep`](#what-no-file-shows-keep).
  - GitHub's `> [!NOTE]` shows `markdown-alert`, `markdown-alert-note`, and the classes other renderers give it, with the `<div>` and icon they write.
  - A footnote, `[^1]`, shows the classes renderers give its link and its list, such as `footnotes` and `footnote-ref`, with the `<sup>` and `<section>` around them.
- **Words** covers every other file, such as `.json`, `.yaml`, `.pug`, `.haml`, `.py`, and `.rb`. Every word counts in every role, since Pug's `table.data` writes an element and a class without markup. A reader of [your own](#a-language-of-your-own) can read such a language by its roles.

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

Template code can print anything, so its words count in every role, and code that prints between tags, such as `{{ form.as_p }}`, keeps your own stylesheets' element rules, as [Components and template output](#components-and-template-output) explains. That holds whether the code stands between tags, inside a tag, or inside an attribute value. It covers `{{ }}`, `{% %}`, `<% %>`, `<?php ?>`, Blade's `@class([...])` and `@php … @endphp`, Angular's `@let`, Razor's `@{ … }` and `@code { … }`, JSP's `${…}`, and HEEx expressions such as `class={["btn", @active && "active"]}`. Anything unfamiliar inside a tag is read as words too.

A component still shows its attributes. In HEEx, `<.input class="field" />` shows the class `field`, since only the component knows whether it renders an `<input>`.

In this Razor link, the comparison and quotes inside `@(…)` leave the tag and its class value open. `many`, `single`, and `link` all count. The word `table` in the link text keeps no rule.

```html
<a asp-action="Index" class="@(Model.Count > 1 ? "many" : "single") link">View table</a>
```

If you listed runtime classes in prose or in HTML comments, move those names into `keep`, or write them in a string in your code. A comment is written for the next person who reads the code, and `frisket` is not that person.

### A language of your own

[`languages`](configuration.md#languages) maps a file name ending to a language `frisket` reads, such as `{ ".tpl": "HTML" }`, or to a reader of your own. A reader is a function that takes a file's text and name and returns the classes, elements, ids, and attributes it shows. Read as words, a Pug template keeps the rules of the words in its prose too. A reader built on Pug's own lexer counts each word only in its role.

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
      // A class attribute's value is code, such as `class=active ? "on" : "off"`, whose strings may be classes.
      if (token.name === "class" && typeof token.val === "string") {
        shown.classes.push(token.val);
      }
    } else if (token.type === "code" || token.type === "interpolated-code") {
      // Code may build a class, such as `- const kind = "btn-lg"`.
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

The prose in `p Save the table` shows nothing, and a mixin call such as `+card` names no element. A template the lexer cannot read fails the build with the lexer's message, naming the file. A reader may be `async`, for example one that calls a compiler in another process.

### Words and their parts

Each run of text between spaces is tried whole first, without the quotes, commas, semicolons, and braces around it, the way a `class` attribute separates its classes. So `w-[calc(100%-2rem)]`, `!mt-0`, `@lg:flex`, and `café` are found. Otherwise a word is a run of the characters a class name commonly holds: letters, digits, `_`, `-`, `:`, `.`, and `/`.

Each stylesheet and preset then says which class words are its own, and each gets only the words it claimed. That is the `Claimed by` line in `frisket why`. A stylesheet claims the classes its selectors name. `@codenhub/styles` claims its own classes and the utilities it knows.

A word nobody claims is read again by its parts:

- **Around each colon.** A Ruby hash's `active: true` in a view finds `active`.
- **Around each dot and slash.** A word such as `px-1.5` or `w-1/2` stays whole when something claims it, so a dot inside a class is never mistaken for punctuation.
- **A dot or slash at either end is dropped first**, since no class starts or ends with one.

Because nothing runs, two things follow:

- **A class assembled at runtime is never found.** `` `btn-${size}` `` names `btn-` and `size`, not `btn-lg`. Write each whole name in a string somewhere in your files, even in a lookup table such as `const sizes = { lg: "btn-lg", sm: "btn-sm" }`, or name them in `keep`. The build tells you when it sees such code, as [Names built at runtime](#names-built-at-runtime) shows.
- **A string that only looks like a class keeps its rule.** A label `"card"` keeps `.card` when a stylesheet defines it. The cost is a few extra rules, never a missing one.

## When a rule stays

A stylesheet's rule stays when every name its selector requires was found. Each of these needs nothing, or less than it seems:

- **Every name, in its role.** `.card .card-title` needs the classes `card` and `card-title`. `table td` needs the tags `table` and `td`, `#main` needs `id="main"`, and `[data-state=open]` needs a `data-state` attribute, never its value. In the shop, `[type=button]` stayed because the button writes `type`. Elements and attributes match without regard to case, so JSX's `readOnly` shows `[readonly]`.
- **`:not()` requires nothing.** A class inside it is never needed. For `:is()`, `:where()`, and `:has()`, one of the selectors inside is enough.
- **What the browser supplies requires nothing.** `*`, `html`, `body`, `:root`, a pseudo-class or pseudo-element such as `:hover` or `::before`, and `[open]`, which the browser sets on an opened `<details>` or `<dialog>`, need no file. So `body { … }` and `:root { … }` always stay.
- **A selector that excludes itself goes**, whatever is used. `.btn:not(.btn, .primary)` matches no element.
- **A selector list keeps the selectors that can match**, so `.a, .b` becomes `.b` when only `b` is used. A list whose rule keeps a nested rule stays whole, since `&` takes the specificity of the whole list.
- **A nested rule is judged as the browser reads it**, with its outer rule's selector in place of `&`, or in front of it when it has no `&`. In `.card { color: red; .title { … } &:hover { … } }`, the `.title` rule needs `card` and `title`, and goes when `title` is not used while the rest of `.card` stays. An outer rule left with no declaration and no nested rule goes too. The copy keeps the nesting as written.
- **Inside `@media`, `@supports`, `@layer`, or `@container`**, each rule is judged the same way. A `@layer` block left empty stays, because where a layer first appears fixes its place in the cascade.
- **An at-rule it does not look inside stays whole**, such as `@page`. `@font-face`, `@keyframes`, and `@property` stay too, unless [`dropUnreferenced`](#what-nothing-reads-dropunreferenced) finds nothing reads them.

### Components and template output

Some markup never appears in your files, because something else writes it: a component from a package, a form your framework prints, or an article your page fetches. When your files hold any of these, `frisket` treats every element and attribute as found for your own stylesheets, those outside `node_modules`. A class or id no file shows still drops a rule:

```css
a { color: inherit; }                  /* stays */
[data-theme="dark"] .card { … }        /* stays while a file uses .card */
.card a { … }                          /* stays while a file uses .card */
.nope a { … }                          /* goes: no file uses .nope */
```

A component's markup is out of sight: `<Link href="/">` in a Next.js page renders an `<a>`, lucide's `<ChevronDown />` an `<svg>`, and next-themes sets `data-theme` on `<html>`, all from code inside `node_modules`, which `frisket` never reads. Django's `{{ form.as_p }}` prints `<p>`, `<label>`, and `<input>`, and Rails's `<%= link_to "Home", root_path %>` an `<a>`, from code outside your templates.

These count:

- **A tag that starts with a capital letter** in a component file, such as a `.jsx`, `.tsx`, `.vue`, `.svelte`, or `.astro` file: `<Link>`, or HEEx's `<.input>`.
- **A tag with a `-` or a `:` in its name**, in any markup: `<router-link>`, Angular's `<mat-slide-toggle>`, Blade's `<x-input>`, a custom element in plain HTML, and Vue's `<component>`. It counts as an element too, so `mat-slide-toggle { … }` stays.
- **A `<template>` in a language other than HTML**, such as Vue's `<template lang="pug">`, since its words do not tell a component from an element.
- **Template code that prints between tags**: `{{ }}` and `<%= %>`, a tag of your own such as Django's `{% crispy form %}`, PHP's `<?=` and `echo`, Blade's `{!! !!}` and a `@php` block that echoes, Razor's `@Html.Raw(…)`, JSP's `${…}`, and HEEx's `{…}`. Whether `{{ title }}` prints a word or a table is known only when it runs, so it counts either way.
- **HTML set from a string**: Vue's `v-html`, Svelte's `{@html}`, React's `dangerouslySetInnerHTML`, Angular's `[innerHTML]`, Astro's `set:html`, Alpine's `x-html`, and `innerHTML` as Solid writes it.

These do not, since what they write is text, or is in files `frisket` reads:

- **Tags that render nothing of their own**: `<Fragment>`, `<StrictMode>`, `<Suspense>`, `<Profiler>`, `<KeepAlive>`, `<Teleport>`, Angular's `<ng-container>`, `<ng-template>`, and `<ng-content>`, and Svelte's `<svelte:head>` and its siblings.
- **Control flow, includes, and links**: `{% if %}`, `{% include %}`, `{% url %}`, `{% csrf_token %}`, `<% if %>`, and `@if`.
- **Code that prints escaped text**: `{{ }}` in Vue, Svelte, Astro, and Mustache files, and `<%= %>` in EJS.
- **Code inside a tag**, such as `<a href="{{ url }}">`.
- **The text of a `<script>` or a `<style>`** set from a string, such as a page's JSON-LD.

A project with none of them, such as one of plain HTML, trims element rules by the tags and attributes its files write.

A class a component writes is still one no file shows, but for [those `frisket` knows](#classes-a-framework-adds), such as Django's `.errorlist`: `.mdc-switch`, which Angular Material puts inside `<mat-slide-toggle>`, needs [`keep`](#what-no-file-shows-keep). So does an element only a script writes, as `el.innerHTML = html` does with `html` from a server, in a project where nothing above counts.

A package's stylesheet, such as `bootstrap.css`, and a preset, are still trimmed by the elements and attributes your files show. When one loses a rule that markup may need, the build says so once, naming a few of the rules and the [`keep`](#what-no-file-shows-keep) entries that bring them back:

```text
frisket: node_modules/kit/kit.css lost 2 rules that need elements or attributes no file shows, as img, a[aria-current=page], though the project renders markup frisket does not read, as <ChevronDown>, <Link>. If they render any of them, add those to keep, as "img", "a", "[aria-current]".
```

It goes where the [names built at runtime](#names-built-at-runtime) warning goes. Add the names your components and templates render to `keep`; the notice ends once nothing it names is lost.

When a name is missing, `frisket why` says which one, as it did for `.nav`:

```text
node_modules/bootstrap/dist/css/bootstrap.css: .nav dropped (missing .nav)
```

## What no file shows: `keep`

`keep` names what to treat as found though no file shows it, such as `keep: [".show"]`. These are the names `frisket` takes on your word.

Some names never appear in your files. Bootstrap's script adds `show` to an open dropdown, a CMS writes `<div class="prose">` around an article, and a theme switcher from another package sets `data-theme`. `frisket` cannot read any of those, so their rules go until `keep` names them. The shop's config keeps `.show`, and `why` now gives the config file and line as the reason:

```sh
npx frisket why .show
```

```text
.show found in frisket.config.mjs:4
.show from keep ".show"
Claimed by node_modules/bootstrap/dist/css/bootstrap.css
node_modules/bootstrap/dist/css/bootstrap.css: .btn.show kept
  .btn from templates/index.html:13
  .show from frisket.config.mjs:4
…
node_modules/bootstrap/dist/css/bootstrap.css: .dropdown-menu.show kept
  .dropdown-menu from templates/index.html:14
  .show from frisket.config.mjs:4
```

An entry keeps a rule only when the page already uses everything else the rule needs. `.show` keeps `.dropdown-menu.show`, because the page has a dropdown, and nothing of the carousel, because it has none. In the shop, it cost 68 bytes of the minified output.

An entry is one name, written as a selector writes it: an element (`table`), a class (`.show`), an id (`#app`), an attribute (`[data-theme]`), or a custom property (`--brand`). It can also be braces for several names, such as `.col-{1..12}`, a name with ` *` after it to keep everything inside it, such as `.prose *`, or a regular expression, such as `/^modal-/`. [`keep`](configuration.md#keep) gives the rules of each form. A rule can also be kept from its own stylesheet, with a `/* frisket keep */` comment, as [Keeping a rule from its stylesheet](configuration.md#keeping-a-rule-from-its-stylesheet) shows.

Finding what to keep is the hard part. Three things help:

- [CSS frameworks](frameworks/index.md) lists the names Bootstrap's and Bulma's scripts add.
- In `vite dev`, [the guard](vite.md#catching-what-a-script-adds) prints a removed selector the first time an element on the page matches it.
- [`frisket check`](why-and-check.md#frisket-check) tests the built pages against what the trim removed, before you deploy.

## What nothing reads: `dropUnreferenced`

`dropUnreferenced` drops the custom properties, `@property`, `@keyframes`, and `@font-face` rules that nothing reads. It is on by default. A stylesheet declares more than rules: Bootstrap's `:root` declares custom properties such as `--bs-blue`, which the shop never reads.

In the shop, it dropped 143 custom properties and 5 `@keyframes` rules. With `dropUnreferenced: false`, the output grows from 10,163 to 15,506 bytes.

A custom property or a keyframes name stays when something still mentions it:

- **A project file mentions it.** `var(--brand)`, or the name `--brand` anywhere, keeps `--brand`. The word `spin` keeps `@keyframes spin` and a font family named `spin`.
- **CSS that stays reads it.** A kept `.loader { animation: spin 1s }` keeps `@keyframes spin`. What stays reads in turn, so `--brand: var(--blue-600)` keeps `--blue-600`.
- **The project's own stylesheets read it.** They count here, though never for classes, and so do `<style>` blocks. All the stylesheets and presets are judged together, so a token one declares and another reads stays.
- **A package's stylesheet your files import reads it.** With `import "swiper/css"` in a component, `:root { --swiper-theme-color: purple }` in your own stylesheet stays, since Swiper reads it. This holds for an import in a script or a stylesheet, a `<link>` to a path below `node_modules`, and the stylesheets a package's stylesheet imports in turn. `frisket/browser`, and `build()` given `files` without `scan: true`, read only what you give them, so there you give the package's stylesheet too, as one of the `files`, or name the property in `keep`.

What reads a token can be out of sight: a stylesheet a package's own script loads or an alias of your bundler names, a CMS's inline style, or a name a script builds, such as `` `--${tone}` ``. Name those in `keep`, such as `"--tone-info"` or `/^--tone-/`, or turn the option off for that kind. [`dropUnreferenced`](configuration.md#dropunreferenced) gives the forms.

## Presets and stylesheets

A config lists two kinds of thing to write CSS from, and they decide differently.

- **A stylesheet** is a CSS file that already holds its rules: yours, Bootstrap's, or a third party's. `frisket` trims it, and never extends it. It claims each class its selectors name, and writes only the rules that can match what your files show. It writes no variant the file does not hold: `md:card` is found when the stylesheet has a `.md\:card` rule, and never invented from `.card`. Bootstrap in the shop is a stylesheet.
- **A preset** is a package's set of rules that writes CSS on demand, only for the classes your files name. A rule such as `mt-*` writes `mt-4` when a file says `mt-4`, and nothing for the hundreds of values no file names. [Writing a preset](writing-a-preset.md) shows how a package gives one.

Both are judged the same way for elements, ids, and attributes, after the CSS is written. Classes stay each one's own to judge, since a package knows which of its classes a script outside your project sets.

A word that two presets both claim goes to both, and each writes its rules for it. The CSS is written presets first, then stylesheets, as [`stylesheets` and `presets`](configuration.md#stylesheets-and-presets) describes.

`frisket` finds no preset on its own. Installing a package does nothing until the configuration lists its preset in `presets`.

## Names built at runtime

A class name built from parts at runtime is never found, so its rules go, unless another file or [`keep`](configuration.md#keep) names the class. `frisket` notices code that builds a class name from a start and something only known at runtime, and warns when a stylesheet lost rules to it:

- a template literal, such as `` `btn-${size}` ``;
- a string added to, such as `"btn-" + size`;
- template code inside an attribute value, such as `class="btn-{{ size }}"` or Svelte's `class="btn-{size}"`.

The start must touch the code and end in `-`, `_`, or `:`, so `` `card ${extra}` `` is not one.

When the classes of a stylesheet that start with it lost their rules, because no file writes them whole, the build prints a warning. It names the file, the classes, and the [`keep`](configuration.md#keep) entry that brings them back:

```text
frisket: src/Button.tsx builds class names that start with "btn-" at runtime, and no file writes .btn-lg, .btn-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".btn-{lg,sm}".
```

Where it goes depends on the route:

- The command prints it on stderr, and `build()` returns it among its `notices`.
- The Vite plugin logs it once, after the build or, in `vite dev`, once a page loads the stylesheet.
- The PostCSS plugin adds it to its result's warnings once.

The plugins say it only of a stylesheet they trimmed. When your app imports `bootstrap.min.css` and `stylesheets` lists `bootstrap.css`, the copy you import ships whole, nothing was dropped, and the Vite build warns of that instead.

Past eight classes, the warning names three, puts them in the `keep` entry, and gives a pattern with the count, to add only when the code can build any of them. It names first the classes whose rest the file that builds them writes as a string, then the others in order. With Bootstrap 5.3 and a component that writes `` `btn btn-${variant}` `` with `variant = "secondary"`:

```text
frisket: src/Button.js builds class names that start with "btn-" at runtime, and no file writes 27 classes, as .btn-secondary, .btn-check, .btn-close whole, so their rules were dropped. If the code builds some of them, add those to keep, as ".btn-{secondary,check,close}"; the pattern /^btn-/ keeps all 27, so add it only if the code can build any of them.
```

When the files build names from starts that overlap, such as `d-` and `d-md-`, one warning names the shortest start and every class under it. The warning ends once no class it is about is dropped. So keep the pattern, or every such class, not only the examples a long warning names. Keeping only the ones the code builds leaves it naming the rest, which is safe to ignore once you have checked them. `frisket` cannot tell which of the classes the code builds, so it names them all; list only those it can build. It says nothing about a preset's classes, since a preset writes only the classes it is asked about.

A component library that builds its names inside `node_modules` gets no warning, since `frisket` never reads that code. react-bootstrap's `<Button variant="primary">`, for example, builds `btn-primary` there. [Component libraries](frameworks/bootstrap.md#component-libraries) shows what to keep.

## Classes a framework adds

Some classes reach the page only from a framework's own code, in `node_modules`, an installed Python package, a gem, or a `vendor` folder, which `frisket` never reads. For the frameworks here it knows the names, and keeps their rules when a file it reads shows what adds them:

| Framework                                 | What a file shows                                                                          | Classes kept                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Vue Router and Nuxt                       | `RouterLink` or `NuxtLink`, as a tag in either spelling or a name in script                | `router-link-active`, `router-link-exact-active`                                                                                    |
| React Router                              | `NavLink`, as a tag or a name in script                                                    | `active`, `pending`, `transitioning`                                                                                                |
| TanStack Router for React, Solid, and Vue | `@tanstack/react-router`, `@tanstack/solid-router`, or `@tanstack/vue-router` in an import | `active`                                                                                                                            |
| Solid Router                              | `@solidjs/router` in an import                                                             | `active`, `inactive`                                                                                                                |
| Angular forms                             | A form directive, such as `[(ngModel)]`, `[formGroup]`, or `formControlName`               | `ng-valid`, `ng-invalid`, `ng-pending`, `ng-pristine`, `ng-dirty`, `ng-touched`, `ng-untouched`, `ng-submitted`                     |
| Django forms                              | The name `django` in code, as `manage.py` has it                                           | `errorlist`, `nonfield`, `nonform`, `helptext`                                                                                      |
| Rails                                     | `form_with` or `form_for`                                                                  | `field_with_errors`                                                                                                                 |
| htmx                                      | An attribute that starts with `hx-` or `data-hx-`                                          | `htmx-request`, `htmx-swapping`, `htmx-settling`, `htmx-added`                                                                      |
| Phoenix LiveView                          | An attribute that starts with `phx-`                                                       | `phx-connected`, `phx-loading`, `phx-error`, `phx-client-error`, `phx-server-error`, and `phx-click-loading` and its seven siblings |

One file that shows it is enough for the project, as with any class, so a React Router project with one `<NavLink>` keeps every rule that needs only `.active`. A name you give yourself, such as `active-class="current"` on a `<RouterLink>`, is found where you write it. `npx frisket why .router-link-active` names the file that showed it.

Name these in [`keep`](configuration.md#keep) yourself, when your stylesheet styles them:

- **The classes above, when no file read shows the framework.** That is the case with [`scan: false`](configuration.md#scan) and a `content` that lists only a Django project's templates, or in an app whose every form comes from a package: `".router-link-{active,exact-active}"`, `".errorlist"`.
- **The classes any other library adds**, such as `.swiper-slide-active`, and what your own packages in `node_modules` write. Nothing warns about these, since nothing `frisket` reads names them.

Laravel's `$users->links()` renders its pagination from views in `vendor/laravel/framework`, which a Laravel project's `.gitignore` leaves out, so their classes are not read. Name the view your pages use in `content`. The default is `"vendor/laravel/framework/src/Illuminate/Pagination/resources/views/tailwind.blade.php"`, and after `Paginator::useBootstrapFive()` it is `bootstrap-5.blade.php` in the same folder. Or run `php artisan vendor:publish --tag=laravel-pagination`, which copies the views into `resources/views/vendor/pagination`, where they are read like your own.

## The routes read different files

Every route reads the whole project, and `content` names more files to read, but for `frisket/browser`, which reads only the `files` it is given, and `build()` given `files`, which reads only those and `content` unless the configuration sets `scan: true`. `scan: false`, or the command's `--no-scan`, reads only what `content` names.

### The command

`frisket build` reads every file under the folder it runs in, with the same files left out as [the plugins](#the-plugins) leave out. It also leaves out its own output and report. The report names every selector the build removed, so reading it would keep them all.

Like the PostCSS plugin, the command knows no build output but its own. Ignore yours in `.gitignore`, such as Django's `STATIC_ROOT`, or its classes keep their rules.

On top of the project, it reads the files its `--content` entries and the configuration's `content` name, less those a `!` entry leaves out. A file both name is read once. An entry that matches no file, or a file or folder it cannot read, fails the build, naming it. With `scan: false` in the configuration, or `--no-scan`, it reads only the files `content` names, which must name one. `frisket why` and `frisket check` read what `build` reads.

### The plugins

`frisket/vite` reads every file under the Vite root, and `frisket/postcss` every file under the working directory, each the same way. They leave out:

- **What `.gitignore` excludes**, with git's own rules. That is the `.gitignore` in the root, in every folder below it, and in every folder above it up to the one that holds `.git`, each relative to its own folder. The last matching line wins, and a deeper file overrides a higher one. The root itself is always read, even when a `.gitignore` above it ignores its folder. `.git/info/exclude` and your global excludes file are not read, so a build writes the same stylesheet on every machine. Matching is case-sensitive everywhere.
- **`node_modules` and `.git`**, at any depth.
- **Stylesheets**: `.css`, `.less`, `.sass`, `.scss`, `.styl`, `.stylus`, `.pcss`, `.postcss`, and `.sss`. A property value is a word too, and `border: 1px solid` would keep a `.solid` rule. The `<style>` block of a Vue or Svelte file is skipped for the same reason. With [`dropUnreferenced`](#what-nothing-reads-dropunreferenced), both are read too, for the custom properties and the animation and font names they mention, never for classes.
- **Binary files**: a file with a NUL byte in its first 8,000 bytes, unless it starts with a UTF-16 byte order mark. Only those bytes are read, so a video in `public/` costs nothing.
- **Under Vite only, the build output and the cache**: `build.outDir` (and each environment's, on Vite 6 and newer), Vite's cache folder, and the plugin's own. The PostCSS plugin has no way to know your build output, so it leaves it out only when `.gitignore` does. Ignore your build output, or its classes keep their rules.

A link to a file is read. A link to a folder is not followed, so a link cycle cannot hang the read. A file or folder the plugin cannot read stops the build, naming it, rather than ship a stylesheet without its classes. The message says to fix its permissions or add it to `.gitignore`.

`content` adds files on top. A file it names is read whatever the rules above say, including a stylesheet or a file `.gitignore` excludes. An entry that starts with `!`, such as `!**/*.stories.*`, leaves files out instead. That suits files a project commits that no page uses, such as stories and tests. [Leaving files out](configuration.md#leaving-files-out) has the rules.

## Copies are skipped

Every route skips two kinds of copy of a stylesheet, since a copy names every class the stylesheet has, and reading it would keep them all. Django's `collectstatic`, for one, copies each package's stylesheets into a static folder that is easy to point `--content` at.

- **A file `frisket build` wrote**, recognized by the comment it starts with, `/*! frisket */`. Reading last build's output would keep last build's classes forever. The command also never reads its own `--output`, however a glob reaches it.
- **A file a stylesheet or preset recognizes as its own copy.** A stylesheet recognizes a file whose text is exactly its own. A preset recognizes its copies through its [`isCopy`](writing-a-preset.md#iscopytext-optional), and `@codenhub/styles` recognizes its stylesheets and tables this way.

A copy nothing recognizes, such as a stylesheet you edited after copying it, is read like any other file.

## Next

[Configuration](configuration.md) lists every key the config holds, with its type, its default, and the routes that read it.

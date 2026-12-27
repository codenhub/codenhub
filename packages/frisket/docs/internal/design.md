---
status: IMPLEMENTED
last_updated: 2026-12-24
scope: "The design of `frisket`: how it judges which rules a project needs, how it reads files, `@compose`, the configuration, the command, `build()`, bundling, and the Vite and PostCSS plugins."
---

# Design

The rules `frisket` follows and why, with the alternatives each rejected. The contract with package sources is [CSS build](../../../../docs/specs/css-build.md); the public pages explain each behavior to a user, with its messages and examples, and [Architecture](architecture.md) maps the code.

**When `frisket` cannot tell, it keeps the rule.** It keeps more, never less: a rule nothing uses costs bytes, a rule dropped that a page uses breaks the page. Every rule below that says "keeps more" applies this.

## Trimming

### What a selector needs

A rule stays when its selector can match what the project's files show:

- **Elements**: each type selector, compared without case.
- **Classes**: each class.
- **Ids**: each id.
- **Attributes**: the name of each attribute selector, compared without case as HTML does, so JSX's `readOnly` shows `[readonly]`. Its value is never required, since a script sets values.

Nothing else is required, so it never removes a rule: `*`, `html`, `body`, `:root`, `:host`, the attribute `open` the browser sets itself, every pseudo-class and pseudo-element that takes no selector, and anything unrecognized. Inside `:not()` nothing is required; inside `:is()`, `:where()`, and `:has()`, one selector is enough.

**Combinators are not checked**: `.menu > li` requires `menu` and `li`. Rejected: matching structure, which needs the rendered page, and the plugins trim before one exists.

A compound that requires and excludes the same thing, where an argument of `:not()` is exactly one of the simple selectors the compound requires, as `.btn:not(.btn, .primary)`, matches nothing and goes.

Rejected: trimming classes only, which kept `.table` for `<table>`, `.switch` for the keyword `switch`, and every element rule, and kept a nested rule whose own class no file names ([#869](https://github.com/codenhub/codenhub/issues/869)).

**A project with component files, such as `<Link>` rendering `<a>`, keeps the element and attribute rules of its own stylesheets, which are written for what those components render, and a package's stylesheet that loses such a rule says so in a notice.** A component's markup is a package's, inside `node_modules`, which no route reads, so a fresh Next.js app lost `a { color: inherit }`, `svg`, `img`, and `button` from its `globals.css`, and `[data-theme=dark] .card` from next-themes, with no word (decided 2026-12-21). #869's class judging stands: only elements and attributes are let through.

- **Lowercase components and template output count too**, since the maintainer's decision of 2026-12-23. The rule above first took capitalised tags alone, so `<router-link>` lost what `<RouterLink>` kept, and a Django project lost `input` and `label`, which `{{ form.as_p }}` prints, with no word: the same loss from the same cause, markup no route reads. It weighed only component files, not server templates.
  - **A lowercase component** is a tag whose name holds a `-` or a `:`, or Vue's `<component>`, in any markup. HTML defines none of them, but the browser keeps a custom element on the page, so each shows its element as well. Vue's `<keep-alive>`, Angular's `<ng-container>`, `<ng-template>`, and `<ng-content>`, and Svelte's `<svelte:head>` and its siblings render no element and do not count.
  - **Template output** is code of a template language that stands between tags and prints. Each language says which of its code does (`TemplateCode.prints`): `{{ }}`, `<%= %>`, a `{% %}` tag or Blade or Razor directive that is not a known statement, PHP's `<?=`, `echo`, or leading call, and what prints unescaped, as `{!! !!}`. Control flow, includes of the project's own files, links, tokens, and comments do not count, nor does code that always escapes: a component file's `{{ }}`, Mustache's, and EJS's `<%=`. An unknown tag or directive counts, since a project registers its own.
  - Whether `{{ title }}` prints a word or a form is known only when it runs, so it counts either way, and most template projects keep their own stylesheets' element rules. Rejected: a list of the values that print markup, as `form` and `content`, which a project names as it likes. Rejected: leaving templates to `keep`, which each project finds only once its form has lost its styles.
  - **HTML set from a string** counts for the same reason: `v-html`, `{@html}`, `dangerouslySetInnerHTML`, `[innerHTML]`, `set:html`, `x-html`, and `innerHTML` as an attribute (`HTML_ATTRIBUTES`), but not on a `<script>` or a `<style>`, whose text is no markup, since many React pages write their JSON-LD so. A script's `el.innerHTML = html` does not count: it is a property any script may set, often from a string the script writes, whose tags are read already.
- **A project with component files**: a file the readers read with a component syntax (JSX and TSX, Vue, Svelte, Astro, MDX, Razor, HEEx) renders a tag that starts with a capital letter, or a `.` in HEEx. React's `Fragment`, `StrictMode`, `Suspense`, and `Profiler`, and Vue's `KeepAlive` and `Teleport`, render no element of their own and do not count; every other such tag does, `<Transition>` too, which Headless UI renders as a `<div>`, since a project can give a component any name. The readers note each during the read every route already makes, among the names a file shows, marked `^Link`, so it is cached with them and recounted on a change. A `languages` reader returns no components.
- **Its own stylesheets**: each `css(file)` stylesheet whose path, as the build names it, is outside every `node_modules` folder. A package's stylesheet is one inside one, and a package's source, such as a preset, counts as a package's.
- **Element and attribute rules**: an own stylesheet is judged as if every element and attribute were found, so a selector goes only for a class or id no file shows, or for excluding itself. `.card a` stays while `card` is found, `[data-theme=dark] .card` too, `:is(.nope, svg) path` stays, since one branch is enough, and `.nope a`, `#nope a`, and `a.nope` go. A nested rule composes with its parent as before. The report then lists only the class or id a dropped rule lacks.
- **The notice**: a package's stylesheet or source is trimmed as before; once per build, and once per message on the plugins, each that lost a rule a component may render, one whose elements and attributes alone no file shows, gets one notice naming three of its selectors, three of the components, and the `keep` entries that bring the rules back, past eight names three of them and the count, as the [names built at runtime](#names-built-at-runtime) warning does. The engine notes those rules in each emit, so every route asks after its emit. `why` says a rule stayed for the components, or went though a component may render what it needs.
- Rejected: keeping a package's element rules too, which ships Bootstrap's reboot of `abbr`, `kbd`, and `legend` to every React project that lists it; the notice names them instead. Rejected: reading `node_modules` for what each component renders, a parser for every library's build output. Rejected: counting only components imported from a package, which a re-export or an alias hides.

### Nesting

- A nested rule is judged as its selector composes with its parent's: each `&` matches what one of the parent's selectors matches, and a selector with no `&` is judged relative to the parent, a descendant unless it starts with a combinator, as a browser reads it. The parent keeps its declarations while it can match and loses each nested rule that cannot. A nested `@media` or `@supports` is judged by the rules inside it; one that holds only declarations applies them to the parent's elements, so it goes with a parent that cannot match, unless `frisket keep` keeps it. A class only a nested selector names is claimed like any other.
- A parent that keeps a nested rule keeps its whole selector list, since `&` takes the highest specificity in it. An escaped `\&` is part of a name. The output keeps the nesting as written.
- **Depth limit: 1,000 levels.** Blocks, rules and at-rules alike, count together; selectors nested in one another's parentheses count on their own. Past it the build fails naming the file and line, rather than overflowing the stack. The blocks an import's conditions write count too, as the command writes them around what it imports, so a chain of imports with conditions fails naming the import that passes the limit, or the file it nests past it, rather than handing Lightning CSS an output that overflows its stack ([#1109](https://github.com/codenhub/codenhub/issues/1109)). Rejected: any depth, which needs the parser and matching rewritten without recursion for stylesheets nobody writes. The file readers take no limit, since they never fail.
- **Writing a selector out: 1,000,000 characters.** `why`, `check`, the report, and the Vite guard show a removed nested selector with its parents written in, printed when asked for. Selector lists nested in one another multiply that text, `.a,.b{` nested in itself 30 levels deep a billion selectors, which no string holds, so past 1,000,000 characters they fail naming the file. The trim itself takes no length limit: judging by composition reads each parent's selectors once, however many selectors they stand for. Rejected: cutting the text, which `check` would then test as a selector it is not.
- Judging by composition reverses the earlier "Rejected: judging without writing parents in, which rewrites the matching the trim, `check`, `why`, and the report share". That weighed the rewrite against a length limit, but not that the limit, and the parsing of each selector again at every level, came from writing the parents in as text: with the selector tree, the matching walks the parent's selectors in place, and the four still get the text, printed from the same tree.
- Rejected: flattening nesting first, with Lightning CSS (a native runtime dependency) or our own code; either way the output no longer looks like what the author wrote.

### At-rules

An unclosed block in a `css(file)` stylesheet is closed at the end of its file, on every route, with a notice naming the opening brace's line.

`@keyframes`, `@font-face`, `@property`, and custom properties stay unless [`dropUnreferenced`](#unreferenced-at-rules-and-tokens) drops them. `@layer`, `@media`, `@supports`, and `@container` are kept, and each rule inside is judged on its own. An emptied `@layer` block stays where it first stands, since that fixes the layer's order.

### Where the judging runs

On every route, after a source returns its CSS, `frisket` drops the rules whose elements, ids, or attributes are not found. Classes stay the source's to judge, since only it knows which of its classes a script outside the project sets, as `dark` on the root element for `@codenhub/styles`. `css(file)` judges its own classes with `purge`. This needed no change to `Source`.

## Reading files

`frisket` reads each file by its language and counts a word only in the role it plays. Rejected: every word of every file as a class, which is how `<table>` kept `.table`.

Each reader is a tolerant tokenizer: it never fails, and template syntax inside markup reads as text. It reads a file in time that grows linearly with the file however deep its code nests, as unclosed `` `${ `` or `<a :class="{` repeated thousands of times, since a file of the project, or one in it written to stall a build, should not stall the build. JSX expressions sit in braces, so a parenthesis in a JSX attribute name never starts a search for its closing parenthesis. Repeating `(<b>x<a (` used to start that search at each tag, taking four times as long at twice the length ([#1109](https://github.com/codenhub/codenhub/issues/1109)). Rejected: real parsers (parse5, a JavaScript parser, a Markdown parser), which add dependencies and fail on the template syntax projects mix into markup. `frisket check` is the exception: by the time pages are built the template syntax is gone, so a parser meets clean HTML, and its parsers are optional peers only `check` loads.

| Files                                                                                                                                         | Reader   |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `.html`, `.htm`, `.vue`, `.svelte`, `.astro`, `.razor`, `.cshtml`, `.heex`, `.eex`, `.leex`                                                   | Markup   |
| `.njk`, `.hbs`, `.liquid`, `.erb`, `.twig`, `.php`, `.blade.php`, `.ejs`, `.jsp`, `.jinja`, `.jinja2`, `.j2`, `.mustache`, `.gohtml`, `.tmpl` | Markup   |
| `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`, `.tsx`                                                                                  | Script   |
| `.md`, `.markdown`, `.mdx`                                                                                                                    | Markdown |
| Anything else, `.json`, `.yaml`, `.pug`, `.haml`, `.slim`, `.py`, and `.rb` among them                                                        | Words    |

What a reader finds in a file holds whatever the sources define: its runs of class-role text, the elements, ids, and attributes it names, and what it reads from each CSS module it imports. Each run is then claimed once for the whole project, by the sources as they stand, so a stylesheet that changes is claimed again without reading a file again. A file a source takes for a copy of its own is the exception, since that verdict depends on the sources, and so is a stylesheet that composes, whose `@compose` copies rules. Rejected: asking the sources in each file, which read every file again for each stylesheet edit and asked about the same word once per file.

### Markup

For a lowercase tag with no attributes or just a literal `class`, the reader can record the element and class text directly. It still adds implied table elements. Components, transitions, scripts, styles, character references, and template expressions go through the full reader.

- A tag name is an element; a component such as `<DataTable>` or HEEx's `<.input>` names none, but its attributes count.
- A character reference in an attribute's value is read as the browser reads it, by number or as `&amp;`, `&lt;`, `&gt;`, `&quot;`, and `&apos;`, since a formatter or an engine writes `class="[&amp;_p]:mt-0"`. Rejected: the full table of named references, 2,231 of them, for characters no class name is written with.
- A table's cell, row, or column shows the elements the HTML parser inserts around it: `<tr>` shows `tbody`, `<td>` and `<th>` show `tr` and `tbody`, `<col>` shows `colgroup`. A row in `<thead>` shows `tbody` too, which keeps more.
- An attribute name is an attribute, and `id`'s value an id. An attribute selector that names a namespace, as `[xlink|href]`, or any, as `[*|href]`, is not judged by its name, since markup writes the namespace with a prefix of its own, as `xlink:href`, which the stylesheet's `@namespace` prefix need not equal; `[|href]` names none, as `[href]` does.
- Class values hold classes: `class`, `className`, Vue's `:class`/`v-bind:class`, Astro's `class:list`, Angular's `[ngClass]` and `[class.name]`, and Svelte's `class:name`. An expression value is read by the script reader.
- **Every other attribute's value holds classes too**, unless HTML, SVG, or JSX defines it as something else (`role`, `aria-*`, `href`, `src`, `alt`, `title`, `type`, `name`, `value`, `style`, `d`, ASP.NET's `asp-*`), since a component prop may carry classes under any name. Alpine's `x-transition:*` hold classes. Such a word keeps a rule only when a stylesheet defines the class. Rejected: only the named class attributes, which silently dropped every class a transition or active-link prop carried.
- **A transition component shows the classes it builds from its name**: Vue's `<Transition>`/`<TransitionGroup>` (`-enter-from`, `-enter-active`, `-enter-to`, the `leave` set, `-move`, `v-` with no name, Vue 2's `-enter`/`-leave`) and React Transition Group's `<CSSTransition classNames>` (`-enter`, `-enter-active`, `-enter-done`, and the same for `appear` and `exit`). A name set by code shows the classes of each name written whole in the expression, as `back ? 'slide-right' : 'slide-left'`; a name in a variable shows none. Nuxt's `<NuxtPage :transition>` takes the name in an object, which may leave it out, so it always shows the `v-` set too. Rejected: a configured list of components, which leaves every project to find the loss first.
- **Template code is read as words, in every role, wherever it stands**, and a `>` or quote inside it ends nothing ([#960](https://github.com/codenhub/codenhub/issues/960)): `<% %>`, `<?php ?>`, `{{ }}`, `{% %}`, `{# #}` (with `{{- -}}`), Mustache's `{{{ }}}`, JSP's `<%-- --%>` and `${…}`, Blade's `{!! !!}`, `@php … @endphp`, and directives with arguments, Angular's `@let … ;` in an HTML file, Razor's `@{…}`, `@(…)`, implicit expressions, blocks, `@code` and `@functions`, and `@* *@`, and the `{…}` expressions of Vue, Svelte, Astro, and HEEx.
- What a tag holds that no attribute syntax explains is read as words, and the tag goes on after it, since guessing where it ends would drop later classes.
- `<script>` and Astro's `---` front matter hold script; a `<script>` whose `type` is not JavaScript is read as words. `<style>` is skipped, since a property value is a word too.
- **A `<template>` whose `lang` is not `html` is read as words** in Vue and Svelte files, where `lang` names a language to compile, as Pug. Elsewhere it names one people speak, and the content is markup. The project then renders markup `frisket` does not read, since a word such as `router-link` tells no component from an element.
- Event handlers and directives (`onclick`, `@click`, `v-if`, `x-data`, `(click)`, `*ngIf`) hold script.
- Text between tags shows nothing, and neither does a comment, except a WordPress block's.
- **The `className` in a WordPress block's settings holds classes** ([#1195](https://github.com/codenhub/codenhub/issues/1195)). A block theme writes a block as a comment, `<!-- wp:post-title {"className":"big-title"} /-->`, which may be the only place the class stands. The settings are searched for the key, not parsed as JSON, since a pattern's PHP may write part of them. Rejected: the classes WordPress makes from other settings, as `alignwide` from `"align":"wide"`, since each block names its own and the guide's `keep` patterns cover them.

### Script

- A string, and a template literal's text outside `${…}`, shows every role.
- An object key, including a shorthand key, shows a class, and an attribute as a property does; an identifier passed or listed shows nothing.
- A property after a dot shows a class, as `styles.card`.
- `dataset.state` and `dataset["state"]` show `data-state` ([#895](https://github.com/codenhub/codenhub/issues/895)).
- A property, or an object key, shows the attribute of its name in lowercase, or the one it sets under another, as `className` (`class`), `htmlFor` (`for`), and ARIA properties ([#892](https://github.com/codenhub/codenhub/issues/892)). The names that differ were found by setting every property of every element in Chromium, Firefox, and WebKit. It holds for any property, not only those HTML defines, since a custom element may reflect one of its own, which no list can know. Rejected: a list of properties, as through 0.8.0, which dropped `[dir="rtl"] .card` where a script sets `dir`. Rejected: leaving out `disabled` and `checked` because stylesheets match those with pseudo-classes, since many match `[disabled]`.
- A call that makes an element shows it, with what a browser adds around it: `insertRow`, `insertCell`, `createTHead`, `createTBody`, `createTFoot`, `createCaption`, and `new Image`, `Option`, and `Audio`. A string that names a row or a cell shows what a browser adds around it too, since it may be written through `innerHTML`.
- A `<` where an expression starts, and every `</`, is read as a tag in every script file, since JSX appears in `.js`. A comparison read as a tag keeps more. An opening tag's children are JSX text, showing nothing, with each `{…}` read as script; an opening tag never closed is read alone.
- A `/` where an expression starts opens a regular expression, which shows nothing: after an operator, a keyword such as `return` or `case`, or the parentheses of an `if`, `while`, `for`, or `with`. After any other `)`, or a `}`, it divides. The search for the `}` that closes an expression skips one only when a `/` closes it on the same line, since it also passes JSX text, where a `/` is a word.
- **A transition set in script shows the classes Vue builds from its name**: each string that could be a name, in the value of a `pageTransition` or `layoutTransition` key or assignment, and in the argument after a `Transition` or `TransitionGroup` passed first to any call, as `h(Transition, { name })`. It shows the `v-` set too, since whether a name is given is not told apart. Rejected: reading the `name` key alone, which misses `isBack ? { name: "left" } : options("right")` to save a few classes no stylesheet defines.
- Comments and other identifiers show nothing.

### Markdown

A Markdown file shows every element CommonMark and GitHub's tables, task lists, and strikethrough can render, since a fixed list is simpler and safer than reading which syntax each file uses. HTML, and in `.mdx` JSX, is read as markup; front matter as words; prose shows nothing.

An attribute list shows its classes, ids, and attributes, in the forms of Hugo and markdown-it-attrs (`{.lead}`) and of Jekyll's kramdown (`{: .lead}`), and a container (`::: warning`) shows its name, VitePress's `custom-block` and `custom-block-title`, and the element VitePress makes of it, a `<div>` or, for `::: details`, a `<details>` with its `<summary>`.

What a renderer adds for syntax a file writes shows too, since the maintainer's decision of 2026-12-23: a footnote's classes, elements, and attributes, a `> [!NOTE]` alert's, and `language-js` for a fenced block of `js`. A file never says which renderer reads it, so the names are those of GitHub, remark, markdown-it's plugins, goldmark, kramdown, and Python-Markdown together, and a word no stylesheet defines keeps nothing. Each generator writes other classes of its own, as MkDocs for `!!! note` and Docusaurus for its admonitions, and highlighters write one per token, which `keep` names until a project asks.

### Words

Any other file: every word, and its parts around `:`, `.`, and `/`, counts in every role, with `dataset.*` and ARIA properties read as in a script, since data files, Pug, Haml, and server views write classes and elements in their own syntax. Rejected: plain text with no roles, which keeps no element they write.

### Classes a framework adds

A framework's own code adds classes no file writes, as Vue Router's `router-link-active`, and nothing a build prints says their rules went. `ADDED_CLASSES` and `ADDED_BY_PREFIX` (`src/readers.ts`) hold those names by what shows the framework at work: a component's name, an import's path, an Angular directive, a Rails helper, `django`, or how an attribute starts. A file that shows one shows its classes, whichever reader read it, a reader of the project's own included, and [`docs/finding-classes.md`](../finding-classes.md#classes-a-framework-adds) lists each. The maintainer's decision of 2026-12-24 for 0.8.1, which until then left them to `keep`: a rule dropped here breaks a page with no warning, while a name a later major stops adding keeps a few bytes at worst.

A framework is listed when its published code adds the class by itself and a file names something only its users write. Its names are read from that code, and a case in `fixtures/breakage` or a row in `src/readers.test.ts` holds each.

- Rejected: always keeping these names. `active` and `pending` are names of a project's own too, and a project without the framework would keep their rules.
- Rejected: telling from each call which classes it can add, as a `className` function on React Router's `<NavLink>`, which replaces them. A mistake drops a rule, and the gain is three names.
- Rejected: `{{ form }}` in a template as Django's sign. A template prints a form under any name, and a formset's or a package's form under none, while every project has `manage.py`.
- Rejected: Rails's older `f.text_field` and the like as its sign, since `form_with` or `form_for` opens every such form.
- Left to `keep`: a component library's classes, as Swiper's and Angular Material's, hundreds per library that change with its releases; and WordPress's, most of which carry an id or a slug from the database, for which its [guide](../build-tools/wordpress.md) gives patterns.

### `languages`

Maps a file ending to a built-in language by name, `"words"`, or a project reader that returns, or resolves to, `{ classes, elements, ids, attributes }` (class-role text, then names), so a project's reader is judged exactly as the built-in ones are. Rejected: a list of words with no roles, as PurgeCSS's extractors return.

- The longest matching ending wins, configured and built-in together, and a configured ending replaces the same built-in one. Endings are lowercase with their dot; anything else fails at startup, as an unknown language name does.
- A reader that throws, rejects, or returns another shape fails the build, naming the file and ending, rather than read the file as words and hide the broken reader.
- No reader for Pug, Haml, or Slim, since each needs its own parser, whose tokens change with its majors. Rejected: shipping those readers.

## `keep`

What `frisket` cannot see, a component in `node_modules`, HTML from a CMS, another package's script, is named in `keep`, as simple selectors.

- An entry names one element, class, id, attribute, or custom property, or one of the first four with ` *` after it.
- **Braces** expand as Tailwind's `@source inline` does: lists, integer ranges including both ends, in either direction with leading zeros kept, a step whose sign the ends override and that stops at the last number not past the far end, nesting, empty choices, and escapes. A malformed pair, a zero or fractional step, an invalid name, or more than 10,000 results from one entry fails at startup; the limit bounds the work of ranges multiplied together.
- **`.prose *`** keeps the name and everything after a descendant or child combinator following a compound that holds it, including through an `:is()` or `:where()` branch ending in it. Sibling combinators are judged as usual. A package source is asked about the name alone, so the classes it writes inside are named in full. Only a space before the `*` counts, since a CMS's content is rarely one level deep.
- **A regular expression** keeps every element, id, and attribute it matches, and every class a `css(file)` stylesheet defines that it matches, tested against the bare name. It keeps no class of a package source, which claims words rather than listing them.
- Rejected: a pattern matched against the whole selector, as PurgeCSS's `greedy` safelist, which keeps `.nav .modal-open` for `/modal/` with no `nav` shown.
- Rejected: a full selector per entry, which keeps one rule where a project means everything a missing name held back.
- Rejected: a list per role, four keys for what `.`, `#`, and `[ ]` say.
- Rejected: a blocklist, as PurgeCSS's, which removes a rule a file shows every name for and breaks the page that uses it.

### Keeping a rule from its stylesheet

In a `css(file)` stylesheet, `/* frisket keep */` keeps the rule or at-rule after it whole (only whitespace and comments between), and `/* frisket keep start */` … `/* frisket keep end */` keeps every rule between them at that level. A start with no end keeps to the end of its block; an end with no start does nothing; each is a notice with file and line. The trimmed comment text must be exactly one of the three. A kept rule keeps what it reads under `dropUnreferenced`, and `why` names the comment as the reason.

- Rejected: a comment listing names to keep, `keep` in a second place with a second grammar.
- Rejected: reading PurgeCSS's `ignore` comments until a project moving from PurgeCSS asks, which ties the syntax to another tool's.
- Rejected: a comment inside the rule's block, which formatting or a preprocessor may move or drop.

## Unreferenced at-rules and tokens

With `dropUnreferenced` on, the default, a custom property, `@property`, `@keyframes`, or `@font-face` goes when nothing reads it; `false` keeps them all, and a list drops only the kinds it names. On by default since the maintainer's decision of 2026-12-20, as Tailwind CSS v4 writes only the theme variables a project uses. A reader can be out of sight, as a stylesheet a package's script injects, a CMS's inline style, or a name a script builds, so `keep` names it, or `false` turns the option off. Rejected: opt-in, as through 0.7, which left the tokens of every project that never learned of the option.

- A custom property is read by `var(--name)` or the name written in any project file; a keyframes name or font family by the word, in any case, in a project file or CSS that stays, every word of a multi-word family required. CSS escapes are decoded before comparison, terminating whitespace is consumed, and comments are ignored, so quoted or escaped names such as `font-family: Inter /* brand */ Sans` and `--theme-\31 0` are matched by their actual names.
- CSS that stays reads too, until nothing changes; a dropped rule's declarations read nothing.
- Project stylesheets are read for this alone, for custom properties and words, never for classes, since `border: 1px solid` would keep `.solid`. The `css(file)` stylesheet's own declarations keep nothing of theirs.
- **A package's stylesheet the project imports is read too**, since `import "swiper/css"` beside `:root{--swiper-theme-color:purple}` sets a property only the package reads. Each project file's imports, a `<link>` or other quoted path below `node_modules`, and those of the listed stylesheets are resolved as an `@import` is, and each stylesheet reached is read, with those it imports in turn, for custom properties and words alone. An import a source replaces is not read, since the package's file is not on the page, nor is a file a source lists. It reads the project's text, not a bundler's graph, so the PostCSS plugin and the command see a package a script imports. Out of reach: a stylesheet a package's own script imports or injects, an alias of the bundler, `frisket/browser`, which has no file system, and `build()` given `files` without `scan: true`, which reads nothing its caller did not name. An import with a binding, such as `import styles from "@acme/ui/theme"`, counts only when its path ends in `.css`: `import * as bootstrap from "bootstrap"` loads the package's script, and resolving it as a stylesheet would count all of `bootstrap.css`. The Vite plugin writes every copy again when one a workspace links changes in the dev server. Rejected: asking a bundler which stylesheets it loaded, which only Vite can answer, and only after the stylesheet is trimmed.
- Every source is judged together, so a token one package declares and another reads stays.
- `keep` keeps one by name, and a pattern each it matches. A plain word keeps the keyframes and font family of that name, since a file would mention it the same way; a class or id entry does not. Rejected: an entry such as `"@keyframes spin"`, a sixth form for what the word already says.
- A list of kinds drops only those: `"property"` (custom properties and `@property` together, since one registers the other), `"keyframes"`, `"font-face"`. An unknown, empty, or repeated kind fails. Rejected: an `"all"` kind, a second spelling of `true`; `true` takes in each kind added later, and a list does not.
- An emptied rule goes with its last declaration; an emptied `@layer` block stays.

## CSS modules

A listed stylesheet ending in `.module.css` is judged by its importers, since its classes are local to them; only `.module.css` is a module, as a `.module.scss` reaches `frisket` compiled under another name.

- An importer is a script with a static `import` of it, by a relative path that reaches it or any specifier whose last segment is its file name, which may count a same-named module and keeps more.
- The importer shows a class by reading it from the imported object (`styles.primary`, `styles["btn-primary"]`, destructuring, a named import), and also the class whose dashes the name writes in camel case.
- Any other use of the object (a computed key, passing, spreading, storing, `import * as`, dynamic `import()`, re-export, rest destructuring) keeps every class of the module.
- A module no read file imports is judged against the whole project, since its importer may be unread.
- `composes` keeps what it names, in the module or from another; `:global(.x)` is judged against the whole project, and elements, ids, and attributes as usual.
- Rejected: judging every module by the whole project, which defeats modules' local names.
- Rejected: trimming every module without listing it; listing is the opt-in, and a glob lists them all.
- Rejected: following the import graph through the bundler alone, which would judge modules differently on the command and PostCSS.

## Names built at runtime

The readers note the start of a name that touches code: the text before a template literal's `${`, a string followed by `+`, and in markup the text before template code in a value. A start ends in `-`, `_`, or `:`. When classes of a `css(file)` stylesheet start with it, are longer, are not found, and the trim removed a selector naming them, every route warns once per message with the `keep` entry that brings them back (braces, or a pattern past eight classes, with three examples, first those whose rest a file building the start writes as a string, as `secondary` beside `` `btn-${variant}` ``); `why` says the same for a class not found. The warning asks what the trim removed, not which classes were not found, since a class not found can still keep its rule. The command prints it as a notice and never fails on it. Only `css(file)` stylesheets are checked, since a package source lists nothing it was not asked about, and on the plugins only those the run trimmed, since a listed stylesheet no import reached lost nothing. The Vite plugin warns once the build is done, after Vite's banner, and in dev once an import reaches a trimmed stylesheet and after each change, since which stylesheets an import reaches is known only then. Rejected: warning as Vite starts, before its banner, where the tail of the output, which someone reads, does not show it.

- Rejected: keeping every class that starts with a noted start, which keeps all of Bootstrap's `.col-` for one `` `col-${n}` ``.
- Rejected: an option to silence the warning, which `keep` already does while stating the classes.

## What a build reports

### The report

`report` writes what a build removed as JSON: each selector removed, its source, and every name in it the files do not show, plus what `dropUnreferenced` removed, with a summary line. A file, since trimming Bootstrap removes thousands of selectors. It starts with `"frisket": "report"`, so no route reads it back as content, and a build replaces only a file with that mark.

- A name is listed when it was not found, whether or not finding it alone would keep the rule; a matched `:is()` leaves out its other branches' names, and `:not()` lists none. Rejected: one name per selector, which blames `.a` in `:is(.a,.b) td` while `td` is missing.
- A package source's report lists what `frisket` trimmed from its CSS, never what it did not write. Rejected: asking each source what it left out, a new method for a list as long as its class list.

**`kept` lists each selector a build kept, by source, and what kept it**: the names it needed, each with the first file that shows it and the count of the rest, the `keep` entry, or why it needs no file; the `frisket keep` comment and its line; or no name, for a selector that needs none (decided 2026-12-21). The playground built the trim again without markup, without each `keep` line, and without each file to tell why a rule stayed, up to a build per file; the report already holds what decided it.

- The reasons are `why`'s, from one function (`neededNames` in `src/core/kept.ts`), so the two agree, without the line, which only `why` reads the file again for. Each is a string, as in `why --json`, rather than a field per kind.
- A selector is listed as its rule writes it, as `why` lists a kept one. Rejected: with its parents written in, as `selectors` lists a dropped one, which fails a build whose kept nesting passes a million characters and took two minutes on a thousand levels, where the trim takes none of that; `why` and `check` fail on such a stylesheet as before.
- The reasons are read only for a report: the command and the plugins with `report`, and `build()` and `frisket/browser`, which always return one. A build without a report reads no reason. On `build()` with Bootstrap and 2,000 pages, measured with the [timing scripts](../comparison.md#timing-scripts) on 2026-12-21, they took the median cold call from 587 to 653 ms, against the same build reading none, and left its output byte-identical.
- In the Vite dev server, a stylesheet a rebuild does not write again keeps the files its last write named. Rejected: reading every source's reasons again on each change, a rebuild of the whole report for a count of files.
- The default text output does not change.

### Why a rule stayed or went

`frisket why <query>` takes `build`'s inputs, runs the same scan and trim, prints plain text, and writes nothing, an output only being left out of the files read. `--watch` is refused. Finding nothing exits 0; a bad query or failing input fails as a build does.

- A single name, written as in a selector, gives up to three files that show it in that role with the first line in each and the count of the rest, or the `keep` entry, or `not found`, and for a class each source that claims it; then each selector naming it, including inside `:not()`. Anything else is a whole selector, matched after normalizing whitespace, in each `css(file)` stylesheet and each source's CSS.
- Each selector gives its source, whether it stayed, the names it needed with their first file and line or `keep` entry, or the same missing names as the report, and whether it can never match. A query with no whitespace, combinator, or bracket that matches nothing says how to write it as a class, since `.md:flex` is a class with a pseudo-class.
- `why` claims the runs each file showed, as the build does, and rereads only the few files it prints, since the readers record no positions. The report's [`kept`](#the-report) reverses "Rejected: a `kept` list in the report, thousands of entries for Bootstrap and the cost of tracking origins in every build": that weighed tracking origins in every build, but the reasons need only what the scan already keeps, read once a report is asked for, and not the playground, which built the trim again once per file to tell them.

### Checking the built pages

`frisket check --pages <glob>` takes `build`'s inputs, runs the same trim in memory, and asks whether an element of a built page matches a selector the report lists, since HTML from a CMS or a component in `node_modules` reaches pages without appearing in a file the trim reads. It refuses `--output`, `--report`, `--watch`, and `--no-minify`; `build` refuses `--pages`. Pages follow `--content` rules, at least one is required, each entry must name a file, a page counts once, and pages are read one at a time. Checked pages are removed from the project scan and explicit `content`; an entry left with no files fails and names that entry.

**How a removed selector is read**, here and by the Vite guard: nesting resolved; enclosing conditions (`@media`, `@container`, `@supports`) and pseudo-elements dropped; structure kept (combinators, attribute values, `:not()`, `:is()`, `:where()`, `:has()`, the `:nth-*`, `-child`, and `-of-type` pseudo-classes, `:empty`, `:root`, and form attributes the HTML holds such as `:disabled` and `:required`); browser-implied `tbody` and `colgroup` parents are accepted when a page omits them. Every other pseudo-class, a state a reader can change or one not known, taken as true, and as false inside a negation, so `.note:not(:hover)` reads as `.note`. A state among the counted siblings of `:nth-child(… of …)` leaves the argument out whole. A selector the matcher cannot read counts as a match, with its reason. An extra match can be inspected; a missed one breaks a page silently. No script runs.

Each match gives the selector, its source, the first page, the count of pages, and the missing names for `keep`; a match exits 1 so CI can stop a deploy. Only `check` loads the optional peers `htmlparser2` and `css-select`, failing with the install command without them, so a project that only trims installs no HTML parser.

## `@compose`

`.btn-save { @compose btn primary soft sm; }` in a project's stylesheet is replaced by the rules of each named class, in the order written, with `.btn-save` in place of that class wherever it is the subject, and the declarations beside `@compose` after them, so they override. It is the equivalent of Tailwind's `@utility … { @apply … }` for any source that composes. No option names the file; every route already passes the project's CSS through `frisket`. **Its aim is that an element with the composing class gets what an element with the composed classes gets**; the limit cases below are where it cannot.

- Only a top-level rule whose selector is one class holds it, as `@utility` takes a name; anything else fails with file and line. Rejected: any selector, which needs `&` nesting and gives the copies `:is()`'s specificity.
- A class composed in the same stylesheet can be composed, in any order, and comes with every rule it has there: its `@compose` expanded where its rule stands, the declarations beside it, and its other rules such as `.btn-save:hover` in stylesheet order. A cycle fails naming its classes and the closing rule; a class composed by two rules fails; a composed class from another stylesheet cannot be composed, since each is expanded alone. Rejected: the rule holding `@compose` alone, which loses `.btn-save:hover` ([#1100](https://github.com/codenhub/codenhub/pull/1100)).
- A rule that reaches a composing class more than once is written once, at its last place, since the later copy wins every tie. Exception: a named layer takes its order where the page first names it, so dropping the earlier copy can reorder layers a page never declared. Rejected: a budget on expansion size, a limit to freeze for output that only repeats rules. Rejected: writing `@layer x;` where a layered copy was dropped, code for a case a declared order avoids.
- A class no preset or stylesheet composes fails, naming it and the file, and the class the presets suggest closest to it, such as `did you mean "mt-4"?`; when a preset suggests the class itself, it writes the class for a page but does not compose it, and the message names that preset instead. A class of a preset with `css`, such as `ic-heart` of `@codenhub/icons`, fails saying the preset writes it from its own stylesheet and cannot compose it, since its rules only claim.
- A composed copy the trim drops leaves no empty `@layer x {}` behind, unless that block is the first to name `x`, whose place fixes the layer's order; the copies a variant form wrote are trimmed without a word in the report, since no one wrote those rules. Rejected: keeping every emptied block, as the trim keeps a stylesheet's own, which wrote one empty `@layer` per dropped copy.

### Where it is expanded

- **Vite**: in a `transform` after Vite's CSS handling has compiled the stylesheet and inlined its imports, so imported files are expanded too, and an edit updates the page as any CSS edit does.
- **PostCSS**: in each stylesheet the plugin runs on, after every plugin has run, so files `postcss-import` inlines are expanded whatever the order.
- **The command**: a project stylesheet is a `css(file)` input, expanded before it is trimmed, so a composed class no page names is trimmed. Read alone, outside the command and plugins, a `css(file)` whose file holds `@compose` fails, having no sources to ask.
- Rejected: an option of a package's source naming the files that compose, with a hook naming files to watch, a hand-kept list that composes only that package's classes.

### A plain stylesheet's classes

`css(file)` gives `compose(name)` every rule of its whole file, before any trim, whose selector names `.name` outside `:not()`, with `&` for each `.name`, in file order:

- Every position counts: `.btn:hover`, `.btn-check:checked + .btn`, `.btn .icon`, `.form:has(.btn)`. Each selector of a list is judged alone, and inside `:is()`, `:where()`, and `:has()` an alternative not naming the class is dropped, so the copy never matches an element without it.
- `:not()` is left alone, since `.card:not(.flush)` is not `flush`'s; a rule that also names the class outside `:not()` replaces it inside too.
- At-rules come along in order (`@media`, `@supports`, `@container`, `@layer`, `@scope`), so a copy in a named layer weighs what the original does. A class in an `@scope` root counts as in each rule inside, one in its limit as inside `:not()`. A nested rule rides along with its parent; a class named only in a nested selector makes nothing composable.
- Relative paths in a copied `url()` or `@import` are rewritten from its file to the stylesheet that composes, where `frisket` expands it, the one place that knows both; on Vite the plugin then resolves each as Vite would have.
- What a copy reads counts as read by the project's stylesheet for `dropUnreferenced`.
- A rule that holds `@compose` gives nothing; a class no rule names outside `:not()` gives `undefined`, so the next source is asked.

### The stylesheet's own classes

The stylesheet that holds `@compose` offers its own classes on every route, listed or not.

- A class composed in the same stylesheet comes from its rules alone. Any other class gets the first composing source's rules, then the stylesheet's, as markup gives the framework's rules then the override. Rejected: the source's alone, which drops the project's override. Rejected: the stylesheet's first, which loses the source's rules.
- A listed stylesheet is not asked in its place among the sources for its own classes; its rules come after the first source that composes the class, wherever the list puts it. Rejected: by its place in `sources`, which gives its rules alone or twice, and differs between routes for an unlisted file.
- Under a variant, both parts are wrapped. Rejected: the source's part alone under a variant.
- The stylesheet is read as the route is handed it, not as compiled, since the compiled text holds trimmed copies whose rules depend on the pages: so a class of a file it `@import`s is not its own (list that file instead), a `@compose` in an imported file reaches the importer's classes, and on Vite a Sass, Less, or Stylus stylesheet offers none unless listed. Its own copies keep their relative paths, resolved on Vite.

### Classes of one stylesheet together

The classes one rule composes, without a variant and not composed in the same stylesheet (which come from their own rules), from one plain stylesheet (a `css(file)` source, by which source answers each first, or the stylesheet's own, whether or not a source gives them too) compose together, so `.button.is-primary` gives `&&` and weighs what it weighs, and `.button:not(.is-primary)` gives `&:not(&)`. A selector comes once, with the last class of the set it names outside `:not()`. Copies still come class by class. Rejected: one `&` per compound, which weighs less than the rule copied. Rejected: one copy of the set in file order, which changes every two-class composition. Rejected: a set of classes under one variant, which a project's own class composed under the variant covers.

A package source's classes compose one at a time, since `compose(name)` takes one class and no package writes a rule needing two; `@codenhub/styles` gives `@apply`'s rules, which name one class.

### A composed class under a variant

`md:btn-save` gets every rule of `btn-save` with `.md\:btn-save` for the class, wrapped as the variant says. A word is such a form when the text before its first `:` is a variant of any source's `variants` table and the rest a class composed in a stylesheet that takes part.

- Only forms a page names are written, on every route, since writing every variant multiplies the cost; in Vite dev the composing stylesheet is expanded again when the scan first finds one.
- Two tables that give one variant different CSS fail on use; a form the variant cannot wrap fails only when a page names it.
- Forms come after the stylesheet's rules, in their rules' layers, in table order.
- Variants stack, since the maintainer's decision of 2026-12-21: `md:hover:btn-save` gets `btn-save`'s rules under `md`, then `hover` inside it, read as a preset reads a stacked class: split at each `:` outside brackets and parentheses, outermost first, at most eight, and a variant named twice is no form. Stacks come after the single forms, sorted as a preset sorts them. The answer it replaces, one variant, weighed that no page had asked for more, not that a page naming `md:hover:btn-save` got no rule and no error.
- This is not the renaming [CSS build](../../../../docs/specs/css-build.md#a-css-file) rejects: a composed class's rules are exactly what composing gives.
- Rejected: only the tables of the sources a class composes from, which gives a project-only class no variant. Rejected: a `variants` option in the configuration, a copy of tables packages hold.

### A variant inside `@compose`

`@compose btn md:primary` gives `primary`'s rules under `md`, from the same tables.

- The variant is the text before the first unescaped `:`; `md\:p-4` is Tailwind's class with no variant. Rejected: splitting at any colon. A cycle through a variant is a cycle.
- A variant no table gives fails. Rejected: composing without it, which applies `sm` rules from the smallest screen.
- A rule the variant cannot wrap fails whether or not a page names the composing class, since the stylesheet asks for it.
- Variants stack, since the maintainer's decision of 2026-12-21: `md:hover:btn` gives `btn`'s rules under `md`, then `hover` inside it, outermost first as Tailwind CSS v4 reads them, and as a preset's class reads them. The decision that refused a stack weighed no order to follow; Tailwind CSS v4's left-to-right order is one projects already write. A variant named twice, or more than eight, fails: the first is a typo, and each variant may double the rules a class writes.
- A composed class a page names under variants, `md:hover:btn-save`, stacks them too, as [A composed class under a variant](#a-composed-class-under-a-variant) says.

### Where composing differs from markup

- A selector needing two classes not composed together, as `.button.is-small` with `is-small` composed through another class, matches nothing; name both in one rule.
- A selector naming the class twice, `.btn + .btn`, needs two composing elements.
- A rule naming the class only inside `:not()` gives nothing.
- Two classes setting one property tie by `@compose` order, not stylesheet order; name them in stylesheet order.
- An `:is()` whose dropped alternatives were more specific weighs less.
- A class a nested rule names stays as written.
- A rule in an anonymous `@layer { }` lands in a new layer after every declared one; name the layer.

### Not done

- A package source's classes composed together, through an optional method taking the list, for a package that writes such a rule.
- Trimming a plain composed class on the plugins, which write it whether or not a page names it: it needs the stylesheet rebuilt whenever the scan first finds one of its classes, for a few KB.

## Presets

A package gives its classes as a preset, a list of rules, and `frisket` reads, orders, and writes them, since the maintainer's decision of 2026-12-20. Before it, each package parsed its class names, sorted its rules, merged them into its stylesheet, and wrote its variants and theme values, so `@codenhub/styles` and `@codenhub/icons` held two copies of that code and a third package would have held another. [Writing a preset](../writing-a-preset.md) is the contract; [CSS build](../../../../docs/specs/css-build.md#a-preset) records it as an exception to its **Less code** rule.

### Reading a class

A word is read once per preset, and the answer kept:

1. **Variants.** With a `variants` table, the word splits at each `:` outside brackets and parentheses, and each part before the last names a variant of the table, or the word is not the preset's. A variant named twice, or more than eight, is not the preset's either.
2. **Static rule** by the rest, exactly.
3. **Dynamic rule** by root, longest first: the whole rest, then the text before each `-` that comes before any `[`, from the right. A leading `-` is stripped for a rule with `negative`. Rules sharing a root are asked in order, and the first that writes a string claims the word.
4. **Value.** What follows `root-` is named, or arbitrary in brackets for a rule with `arbitrary`; a rule with `modifier` splits at the last `/` outside brackets first.

Variants stack, as `md:hover:mt-4`, since the maintainer's decision of 2026-12-21, which reversed the rejection of 2026-12-20. That rejection weighed that no package wrote one, not that projects write them from Tailwind CSS, where a preset that refuses them leaves such a class unwritten. The leftmost variant is outermost, as Tailwind CSS v4 reads them: each template is applied in turn, so `md:hover:flex` writes `@media (width>=48rem){.md\:hover\:flex:hover{display:flex}}`, and an at-rule of a later variant nests inside an earlier one's. `frisket why` describes such a class as its plain class under each variant, outermost first, unless the preset's `describe` answers for the whole word.

Rejected: Tailwind's `!` for `!important` and its `(--var)` shorthand. No package of this repository writes them, and each is grammar every preset would inherit; `mt-[var(--x)]` writes the second.

Rejected: a regular expression per rule, as UnoCSS takes. Roots make claiming a map lookup per `-` in the word, where a pattern list is tried in full on every word of every file, and a root says which rules a word can reach, for a suggestion.

### Arbitrary values

A bracketed value is checked before `write` sees it, and refused when it is empty or holds `;`, `{`, or `}` outside a string, brackets, parentheses, or quotes that do not pair, a comment, `</`, `<!--`, `-->`, a control character, or a backslash that ends it. What is left cannot end its declaration, its rule, or the `<style>` element the CSS may be inlined in, so a class from any project file, a user's markdown included, writes inside its own rule. `_` is a space and `\_` an underscore, as in Tailwind.

Inside a math function, `calc()`, `min()`, `max()`, `clamp()`, and the other functions of CSS Values 4, a vendor prefix or any case allowed, a `+` or `-` between two values gets a space on each side, since the maintainer's decision of 2026-12-21: `w-[calc(100%-1rem)]` writes `calc(100% - 1rem)`, which a browser reads, where `calc(100%-1rem)` is invalid. Tailwind CSS v4 writes them so. A sign after `(`, `,`, an operator, or an exponent's `e` stays, as in `calc(1px*-2)` and `1e-3px`; a name, as in `var(--a-b)`, and a string or a value outside a math function, as in `url(a-b.png)`, are left as written. It runs after `_` becomes a space and the check, so the check sees the value as written.

A rule takes such values only with `arbitrary: true`, since the maintainer's decision of 2026-12-20: the check is one place to get right, and a package with a fixed scale, as `@codenhub/styles`, offers none. `frisket` does not check that a value suits its property, which only the rule knows.

### Order

Within a layer, a class sorts by `(variant index + 1) × stride + rank`, where `stride` is one more than the highest rank and a class without a variant has index −1 (ranks below 0 count from the lowest, so `stride` spans them all), then by name by code unit, so the output does not depend on the order files were read. It is the key `@codenhub/styles` sorted by before 0.8, so its output stays the same bytes, and the one Tailwind uses: a variant overrides every plain class, and later variants override earlier ones. `sort` replaces the key, for a preset whose stylesheet keeps its own, and gets the stack in `variants`.

A stacked class sorts as Tailwind CSS v4 sorts one: after every class whose highest variant is the same alone, and before the classes of the next variant, then by its other variants as the bits of a number, so `md:hover:flex` follows `md:flex` and precedes `dark:flex` when the table lists `hover`, `md`, `dark` in that order. Its key stays between those of the single variants, so a stack changes no single-variant class's place.

A preset that ships a stylesheet gives, for each layer, the sort key of each node of that layer, or `null` for one a written rule never stops at, and the written rules are merged in by key, in place. Rejected: appending them after the stylesheet's rules, which changes which rule wins when a utility and a shipped rule tie in weight.

### What a preset writes

Its layers, declared first after a leading `/*!` comment; then each stylesheet it ships, trimmed, with the written rules merged in, and the theme values they read added to the first rule of its first layer, unless that layer declares them already; or, with no stylesheet, the theme values in its first layer and each layer's rules. A preset with `css` writes that alone, and its rules only claim: `@codenhub/icons` lays out its artwork by hand.

- `@compose` takes a preset's class from its `compose` first, and from the rule that writes it when `compose` gives `undefined` or the preset has none, since the maintainer's decision of 2026-12-21, so `@compose flex mt-4` composes with `@codenhub/styles`. The refusal it replaces weighed that every utility became composable, not that composing adds output only where an `@compose` failed before: no output a 0.7 project builds changes. A preset with `css` writes its classes from its own stylesheet, whose rules only claim, so none of them composes.
- A composed class whose rule reads a theme value writes that value with the composing stylesheet, since the maintainer's decision of 2026-12-21: once per stylesheet, in a `:root` rule in the preset's first layer, after the stylesheet's leading `@charset`, `@import`, and `@layer` statements, leaving out what the preset's own stylesheets declare. The refusal it replaces weighed that the value is written only for a class a page names, not that the composing stylesheet can carry it; a project composing `text-brand` had to write the custom property itself. A stylesheet composing no such class is unchanged; a class the preset's `compose` gives answers for itself and gets none, as does every class of a preset with `css`.
- Rejected: `preflight` and `base` members for CSS that ships whole, which `stylesheets` with no `classes` already gives.
- Rejected: `presets` inside a preset. A package that builds on another lists it in its documentation, and a project lists both, so the order is the project's.
- Rejected: finding a preset from a stylesheet's `@import`, which would run a package's JavaScript at build time because a CSS file names it ([CSS build → Out of scope](../../../../docs/specs/css-build.md#out-of-scope)).
- Rejected: keeping `Source` public. Its `css(found)` left each package to sort and merge, which is what the engine replaces; the internal `Source` every route reads stays, and a preset compiles to it. A source written for 0.7 is read until 1.0, so a package moves on its own release.

## Configuration

A configuration holds `stylesheets`, `presets`, `content`, `scan`, `keep`, `languages`, `dropUnreferenced`, `report`, `output`, `bundle`, and `pages`. A string in `stylesheets` is `css(file)` of it, so a project that only trims imports nothing into its config; an empty string fails.

### Stylesheets and presets

`stylesheets` lists what is trimmed, by path or `css(file)`, and `presets` lists the package [presets](#presets) that write CSS for the classes found, since the maintainer's decision of 2026-12-20. Each key holds one kind and fails on the other, naming the right key; `sources` fails, saying how it was split.

- The CSS is written presets first, in their order, then the stylesheets, in theirs, whichever key the configuration writes first; a preset a listed stylesheet imports is written where the import is. A preset sets up what a stylesheet builds on, as `@codenhub/styles`' layers and tokens do.
- A preset may leave out `delivery`, as a project's own does, `presets: [{ name: "app", rules: [...] }]`, since the maintainer's decision of 2026-12-21, and is written with the first stylesheet, at the top of its output, after its leading `@charset`, `@import`, and `@layer` statements: on every route, once, so a plugin run that does not write that stylesheet writes no copy. The command, `build()`, and the browser wrote it first with the other presets until the maintainer's decision of 2026-12-21, which weighed what that did not: when the first stylesheet imports another preset's delivery, the command put the project's preset, and its layers, ahead of the imported preset, and the plugins after it. Vite writes the same order, though its inliner moves an `@layer` statement among a stylesheet's leading imports above the CSS it inlines: the plugin ends those imports with a rule and blanks it once Vite has inlined them ([Delivery](architecture.md#delivery)). Listing presets so with no stylesheet fails, since the plugins would drop the CSS. `{ replaces: [] }` means the same, since it replaces nothing and would otherwise write nothing on the plugins. Rejected: a `rules` key in the configuration, a second shape of the same preset.
- Rejected: one `sources` list, as through 0.7, which named two inputs with different rules, one trimmed and one generated, under a word the documentation had to explain was not Tailwind CSS's `@source`.
- An `@import` that stays, as of a URL, in a stylesheet that only presets' rules precede in the output moves to the top of it, after its `@charset`, its leading `@layer` statements, and the imports already there, and before its first `@namespace` or rule, with its conditions. A browser ignores an `@import` after a rule, and the config cannot put a stylesheet before a preset, so the import has nowhere else to stand. The imported CSS comes before the preset's, as it did through 0.7 with the stylesheet listed first; it is the one place the output departs from the presets-first order. When the import names a layer, an `@layer` statement before it names each layer the rules above its old place declared, in their order, so the layers rank as they would have. An import after a stylesheet's own rules, or a preset's after another preset's, still fails, since listing the other first fixes it.
- Rejected: failing, as 0.8 did before, which left a stylesheet that imports a web font no order to fix it with.
- Rejected: a `@layer` statement for every hoisted import, which names layers an unlayered import never needs.

### Relative paths

Every relative path of a configuration starts at its config file's folder, since the maintainer's decision of 2026-12-21: each entry of `stylesheets`, `content`, and `pages`, `output`, `report`, and a `css(file)` path. A configuration from no file starts at the route's folder: Vite's root, PostCSS's working directory, the command's working directory, or `build()`'s `cwd`. The Vite plugin finds the config file in its root, so the two agree there; a configuration passed to a plugin, wherever it was written, starts at the plugin's folder. The command's flags start at its working directory, as a shell's paths do, and a config's paths are rebased onto it to join them. The project the command walks stays its working directory.

- `css(file)` called with a relative path learns its folder when the configuration is checked, so the same config file reads the same file on every route. Rejected: resolving it against the working directory, as through 0.7, which read another file when the command ran from elsewhere, and made `css("src/app.css")` and `"src/app.css"` in `stylesheets` disagree under `build({ cwd })`.
- Rejected: the working directory for every path, as through 0.7, which made `frisket --config web/frisket.config.mjs` read `web`'s paths from the folder above it.
- The Vite plugin loads the config file in Vite's `config` hook, once the root is known, which also lets it await at its top level. Rejected: loading it as `require` does when `frisket()` is called, as through 0.7, which reads the working directory before Vite has a root and refuses a top-level `await`.

### A key no configuration holds

Every route refuses any other key, naming it and the closest known key (any case, edit distance within a third of the known key's length and at least one), or listing the keys. An ignored key fails in the direction that breaks a page, as `keeps` keeping nothing. A key some route ignores is still a key, since routes share one file. `guard` is refused with a message saying it is the Vite plugin's second argument. An empty object, as Next.js and Angular pass, loads the config file. The options of `build()` and `css(file)` are checked the same way.

- Rejected: a warning, which scrolls past while the page ships broken.
- Rejected: listing every unknown key at once, for the one-typo case every other message of the check also names one mistake for.

### Which files are read

One rule, for every input on every route; only the starting point differs.

- **Every route reads the project root** whole: Vite's root, PostCSS's working directory, the command's working directory, and `build()`'s `cwd`. The plugins read it at startup and follow it, so the stylesheet is complete before the first page loads. [Architecture → Which files are read](architecture.md#which-files-are-read) records the walk. The command and `build()` leave out their output and report (which names every removed selector and would keep them).
- **`content` adds to the project's files on every route**, since the maintainer's decision of 2026-12-20: a literal path before a glob, a wildcard not entering `node_modules` unless named; an entry naming no file or an unreadable file fails; a file both name is read once; the command never reads its output. `build()`'s `files` add to `content` the same way, and one held in memory replaces the same file on disk; given `files`, `build()` walks nothing unless `scan` is `true`. Rejected: `content` replacing the walk on the command and `build()`, as through 0.7, which read different files on different routes for one configuration and made `build()` with no `content` fail.
- **`scan: false` reads `content` alone**, or `--no-scan` for every config of the command, for a large tree whose classes sit in a few folders; it then needs `content`, or `build()`'s `files`, to name a file. `frisket/browser` refuses `scan`, since it walks nothing. Rejected: a calling tool getting no walk of `cwd` unless it asks, which `scan: false` gives the tool that needs it.
- **A `!` entry leaves files out, on every route** ([#1059](https://github.com/codenhub/codenhub/issues/1059)), matched with `path.matchesGlob` from the folder entries are read from, whatever its position. An entry whose every file it leaves out fails, as does one naming a folder; one matching nothing does not. Rejected: a key of its own, as PurgeCSS's `skippedContentGlobs`. Rejected: `.gitignore`'s order, where position changes meaning.
- **A glob in `stylesheets`** lists each file it matches, in path order, as its own `css(file)`, and fails when it matches none; a name that is a file is that file, as Next.js's `app/[slug]/page.module.css`. A trimmed module keeps its `.module.css` ending.

### A Sass, Less, or Stylus stylesheet

Listed by its own path, it is trimmed only by the plugins, from the CSS the build compiles where the build hands it over; the source is never read. The command and `build()` compile nothing, so they refuse it when they build, naming the plugins or the compiled `.css` file.

- Its classes are those of the CSS last compiled; trimmed before then, a stylesheet is trimmed without them, which keeps more. For `dropUnreferenced`, its source is read for the names it mentions. Rejected: reading the source as CSS, blind to imports, variables, and nesting.
- Its `@compose` expands from the sources and its own compiled rules; no other stylesheet composes its classes, which would depend on build order.
- `css(file, { text })` refuses it; a CSS module compiled from one (`card.module.scss`) is refused, since Vite renames a module's classes before plugins see them. Stylus is accepted on the same terms, untested beyond Sass, since every preprocessor reaches the plugins through the same hook. `frisket/browser` reads any `text` as CSS.

## The command

- It reads the first of `frisket.config.js`, `.mjs`, `.ts`, `.mts`, or `--config`. A config file, not flags, because a family is a JavaScript import. A file may export a list, one stylesheet per config, which the plugins refuse.
- `--content` adds to each config's `content`. It has no short form: `-c` is the config file in other tools, and is refused with a message naming `--content` and `--config`. `-o` ending in `/` or `\` names a folder and fails as an existing folder does, rather than writing a file every `href` misses.
- It writes a head comment, then each input's CSS, the presets then the stylesheets, each in configuration order, a preset without `delivery` inside the first stylesheet, as [Stylesheets and presets](#stylesheets-and-presets) says, and no layer statement of its own: each source states its order, and a project's stylesheet keeps its own. Rejected: stating the four layers atop every output, which imposes this repository's order on a project's own CSS.
- It replaces an output only when it starts with the head this command writes, or holds only whitespace. Rejected: replacing the output of the retired `chs build` of `@codenhub/styles` too, by its head, which put one package's banner in `frisket`, against [the CSS build's design rules](../../../../docs/specs/css-build.md#design-rules); a project moving from it deletes the old file once.
- After a build it prints a kept line per `css(file)` stylesheet; both sizes are UTF-8 bytes of the stylesheet as its file lays it out, `@compose` expanded, the second after `dropUnreferenced`, before paths are rewritten and before minifying, so the share measures the trim alone and every route that reports sizes reports the same ones, rounded down so a stylesheet that kept a rule never reads 100% trimmed. A package source gets none, having no original. Rejected: both sizes as the output writes it, minified or laid out, as 0.6 and 0.7 measured: the command gave one figure with Lightning CSS, another without it or with `--no-minify`, and the Vite plugin, which minifies nothing itself and rewrites paths for its cache folder, a third, all for the same stylesheet; matching the command there would run Lightning CSS twice more per stylesheet in every build.
- `--keep` adds entries after each config's `keep`, checked before any config loads; a value starting with `/` is refused, naming the configuration's `keep`. Rejected: `/…/` as a regular expression, a second pattern syntax with shell-specific escapes. Rejected: replacing the configuration's `keep`, which drops its framework entries.
- Only `build`, `why`, and `check` exist; each other command, as `init`, waits for a consumer that needs it.

### Minifying

The command minifies with Lightning CSS, an optional peer loaded from the project only when it writes. Without it, each input's CSS is written as returned, with a one-line notice on every build naming the package. `--no-minify` lays out one declaration per line and skips the notice. The plugins never minify; Vite and PostCSS pipelines have their own.

- Rejected: no minifier, which leaves a site with no build needing a second tool.
- Rejected: Lightning CSS as a dependency, a native binary in every install, the plugin projects' included.
- Rejected: minifying silently when installed, where two machines write different bytes with no reason given.
- Rejected: minifying only when asked, an option named `minify` that is on by default.

### Source maps

With `sourceMap: true` or `--source-map`, the command writes `<output>.map` beside the output and ends the output with a `sourceMappingURL` comment naming it; `build()` returns the map as `map`. It is off by default: a map is a second file to deploy, and its `sourcesContent` carries every stylesheet's text. Each rule, at-rule, and declaration maps to its file and line through every step: the trim prints each stylesheet with a mapping to its file, `place` records where each piece it copies came from, a file the bundle writes whole maps line for line, and the steps that rewrite the CSS after, the assets' paths and the layout, are followed node by node, since each keeps the nodes in order. Lightning CSS chains its map through the build's. A rule `@compose` wrote maps to the rule that asked for it, as on the plugins; a preset's rules map to nothing, since no file wrote them, but for a preset with no `delivery`, whose rules map to where they are written at the top of the first stylesheet. The map names each source from its own folder and holds its text, so it resolves wherever the output is served. The map is replaced only when it is one this command wrote, marked by its `x_frisket` key, or empty, as the output is.

- Rejected: a virtual source for each preset, such as `frisket:preset/styles`, which a browser shows as a file that cannot be opened, and which the output already shows.
- Rejected: marking each rule's origin with a comment and reading the marks back after the minify, which a minifier is free to drop or move.
- Rejected: a map on by default, which deploys every stylesheet's source text with the site.
- Rejected: a map inline in the output, which every visitor downloads with the stylesheet.

### Watching

`frisket build --watch` rebuilds when a file it read changes, and unless `scan` is off only for a file the walk reads: a `content` file, a `css(file)` stylesheet, a file the bundle read or copied, or a new file a glob matches. It watches each `content` entry's start folder and each stylesheet's folder recursively, and with `bundle` the folder of each file the last build read or copied, `node_modules` included, and waits for changes to settle. A failed build prints its error and keeps the last stylesheet; only a failure before the first build exits. Without `bundle` a stylesheet's `@import`s are rewritten, never read, so not watched. The config is loaded once, and a change to it asks for a restart; a change to a module it imports goes unseen, since Node.js does not say which a config imported. Its own output and report never trigger it. `Ctrl+C` exits 0.

A watched folder that is deleted builds once and moves the watch to its nearest existing folder, as a folder missing at the start is watched: Windows otherwise reports the deletion without end, so changes never settle, and Linux no longer sees the folder when it comes back ([#1141](https://github.com/codenhub/codenhub/issues/1141)). A folder that cannot be watched stops the watch with an error naming it, and closes every config's watch so the command exits.

An unreadable folder inside a watched one is left out, through the `ignore` option of Node.js's `watch`, and one that turns unreadable starts the watch afresh without it. On Linux, Node.js's recursive watch otherwise fails as a whole on it, though `.gitignore` leaves it out, as the build's own error advises for a container's data folder. The build fails on an unreadable folder the walk reads, so the watch hides none of those; a `content` glob passes over one in silence, with or without `--watch`. Node.js before 24.14 has no `ignore`, so there the folder still stops the watch. Rejected: a notice for each folder left out, which repeats at every start what the project already chose to ignore.

A rebuild reads again only the files whose size, change times, or inode changed since the last read, and one changed within 2 seconds of that read, the coarsest common filesystem tick, since a write in the same tick leaves the times as they were. Rejected: a hash of each file's content, which costs the read it would save.

- Rejected: no watch mode, since a project without a bundler has no other watcher that knows what a build read.
- Rejected: reloading the config, which reloads the file but not what it imports, so a source's options would silently stay stale.

### `build()`

The command's build without the command line or the write, for a script or another tool's plugin. It takes `content`, `cwd`, `output`, `minify`, and `files` (`{ path, text }` read by their path's language), and returns `{ css, report, notices, map }`, `map` only with `sourceMap`. It takes the configuration's `output` when not given, resolves every relative path against `cwd`, and throws for an `output` ending in a separator. Given `files`, it reads them and `content` alone, unless the configuration sets `scan: true`, since the maintainer's decision of 2026-12-21; with each stylesheet as `css(file, { text })` and no `content`, it then reads nothing from disk.

- Rejected: walking `cwd` beside `files`, as before, which reads a whole project a tool holding its pages in memory never asked for, and keeps classes of files it did not pass.

- Rejected: files only, with stylesheets still read from disk.
- Rejected: returning the stylesheet alone, which hides why a rule went or that it is unminified.

### In the browser

`frisket/browser` exports `build()` and `css()` from text alone: `files` is required, `content` and `scan` are no options, `css(file)` requires `text`, and a string in `stylesheets` fails. It never minifies, since Lightning CSS's WebAssembly build weighs megabytes and a playground reads better unminified. A source runs when its own code can. It imports nothing from Node.js, which a test that bundles it holds, and no source-map code, which the command hands the shared build.

- Rejected: a `browser` export condition on the root, whose Node.js types TypeScript would still show.
- Rejected: the browser build as the root, making every Node.js caller pass text it has on disk.

## Bundling

The aim is that a project hands `frisket` all its CSS: with Vite or PostCSS the plugin trims and the tool bundles; with neither, the command writes one stylesheet a page links. `frisket` bundles CSS only.

- **A listed input goes where an import reaches it**, once, on every route. The command writes it at its place, the presets before the stylesheets, only when no listed stylesheet imports it, and fails on an `@import` that would land after another input's rules.
- **Bundling is asked for**: `bundle: true` or `--bundle` (for every config of a list) follows every `@import` the output writes, resolved as the PostCSS plugin resolves one, inside the blocks its conditions name. The plugins ignore it, as their tools bundle; `frisket/browser` refuses it. Rejected: bundling by default, which changes every project's output to save one line.
- A bundle trims only what `stylesheets` lists; an unlisted file it reaches is written whole, its paths rewritten, and with `dropUnreferenced` counts as a reader. It follows each file it writes, and writes a file two imports reach under the same conditions once, at the last, and once more for each other set of conditions, so the output cascades as the page would with the imports left in. Chrome, Firefox, and Safari apply every copy an import loads, so the last of each wins every tie; checked with Playwright 1.63 on 2026-12-20, for `x, y, x`, for two files that each import `x`, and for `x` imported plain and with `layer()`, where only writing both copies matched. A layer takes its place in the order where the page first names it, so where it drops an earlier copy, an `@layer` statement there names, in order, each layer that copy named before anything else did: by a block or statement, or its import's `layer()`, in the files it imports too, under the blocks of conditions that named it. Nothing is written where the copy names no new layer, so a stylesheet without layers comes out as before, and an anonymous layer, which no name reaches, is not named; the statement can repeat what the later copy names next, when nothing between names a layer. Rejected: leaving the order to a statement the author writes at the top, since a dropped copy reordered layers silently where none was written. Rejected: the first copy, which lost to the rules between the copies. Rejected: the last copy whatever its conditions, as Lightning CSS's bundler writes it, which drops the plain copy that beats every layer. A package source's CSS keeps its `@import`s as written.
- An import of a URL or a root path stays an `@import` and keeps the placement rules. Rejected: fetching a URL, a build depending on the network. Rejected: moving it to the top, as `postcss-import` does, which reorders the cascade silently.
- An import that names no file fails, naming the stylesheet and the import.

### A package's stylesheet reaches only its own package

The bundle publishes what a stylesheet names, and a dependency's CSS is code the project did not write: without a bound, a package's `url(../../.env)` copies the project's `.env` beside the public stylesheet, and its `@import "../../.env"` writes the file's text into it.

- A file inside a package (its path, after links and junctions are followed, under a `node_modules` folder) may name in an `@import` or `url()` only files inside its own package, the folder after the last `node_modules`, as `node_modules/kit` or `node_modules/@acme/kit`. An import of a package by name may name any package, and must resolve inside the package it names, whether `style`, `exports`, or `main` names the file.
- The same holds for a rule `@compose` copies out of a package's stylesheet: each `url()` may name, from the package file it was written in, only files inside that package; otherwise the copy would reach the output through a project file, which may name anything. The failure names both files.
- The bundle follows an import only to a `.css` file, from any stylesheet.
- Anything else fails the build before it writes the output, naming the stylesheet and the reference. A project's own stylesheets may name any file.
- Rejected: documenting that a bundle publishes whatever a dependency names, as Vite does with `data:` URLs; a project without a bundler has nothing else between a dependency and its site.
- Rejected: only the `.css` rule, which still copies any file a `url()` names. The cost, a package reaching into a sibling by relative path, has no case, since the sibling's folder depends on installation.

### Assets

With `bundle`, the command copies each file a kept rule's `url()` names to `assets/` beside the output and points the `url()` at the copy, since a deployed site does not serve `node_modules`. A query or fragment stays. A URL, `data:` URL, root path, or fragment alone stays as written.

- A copy is named `<name>-<hash><ext>`, the first 8 hexadecimal digits of the SHA-256 of its bytes, so a site may cache it forever, an edit gets a new name, and same-named files with different bytes do not clash. Rejected: the file's own name, which clashes. Rejected: the hash alone, unreadable in a network panel. Rejected: a longer hash, which only has to separate files that share a name.
- A copy never replaces a file holding other bytes; the build fails before writing, naming both, since the file may be the project's. The build never deletes from `assets/`, since it cannot tell its copies from the project's files.
- A `url()` naming no file stays, with a notice, since a framework may serve the path from elsewhere. Rejected: failing, which breaks a build for a path that works deployed. Rejected: silence, which ships a broken image unannounced.
- `--watch` watches the folders of copied files. `build()` copies nothing, and each `url()` reaches the file from `output`.

### With no stylesheets or presets

**A project's own stylesheets are trimmed**, and a package's only once listed, since every file using a project stylesheet is read while a package's stylesheet often serves classes its own unread scripts write. A build that trims nothing says so in one line. Rejected: trimming every stylesheet an import reaches, which breaks a component library's widgets on the first build.

- "No stylesheets or presets" is both keys missing or empty. A stylesheet named on the command line counts as trimmed but not as listed, so `frisket build src/app.css --bundle` also trims the project stylesheets it imports.
- The plugins list each `.css` file their walk finds as `css(file)` at startup, so one an import reaches is trimmed and one none reaches stays unwarned; a stylesheet added while a dev server runs is listed from the next start. Rejected: listing a new stylesheet as it appears, which rebuilds every source's claims for a case a restart covers.
- Vite says nothing was trimmed after a build that delivered no listed stylesheet, and its dev server never says so. PostCSS, which never learns a build ended, says it once, on its first run, when the project holds no `.css` file outside `node_modules`. Rejected: saying it on each PostCSS run, which fires for every package stylesheet.
- The command with `bundle` follows each given stylesheet's imports before the scan, on every build, and lists each project file they reach: a `.css` file named by its path outside `node_modules`. An import by package name is a package's stylesheet even when a workspace links it from elsewhere. Rejected: judging by where the link leads, which trims a workspace package unasked.
- Without `bundle`, the command trims the stylesheets it is named and keeps their imports; with none named, it follows links (below), then fails naming a stylesheet and `--bundle`. `build()` and `frisket/browser` still require a stylesheet or a preset.

### Following the pages' links

With no stylesheet named, no stylesheets or presets, and one config, each stylesheet the project's pages link is built as if named.

- A page is a file the build reads that `frisket` reads as markup. Rejected: every file read, which follows example `<link>`s in READMEs and strings in scripts.
- A link is a `<link>` whose `rel` holds `stylesheet` and whose `href` is a written-out path, relative to the page or, starting with `/`, to the working directory, query and fragment dropped; a scheme, `//`, or template code names no file. Rejected: looking in served folders such as `public/`, a guess that can trim the wrong file.
- The file must be a `.css` file inside the working directory, outside `node_modules` and the output folder.
- `-o` names a folder, each stylesheet written at its path from the working directory, so the same `href` finds it; each is built alone from one read of the project. Rejected: joining them into one file, which loads every page's rules everywhere. Rejected: a file for one and a folder for several, which changes `-o` when a page gains a link. With no folder, `build` fails; `why` and `check` need none. `report` fails with several stylesheets.
- `--watch` builds the stylesheets the first build found. Rejected: starting an output for a link as it appears, a watcher per stylesheet for a case a restart covers.

## The Vite plugin

After a production build the plugin logs the kept line per `css(file)` stylesheet once, with paths from Vite's root; the dev server logs none.

It also warns once per stylesheet in a package that the build loads as it is, by a script's import or a plain CSS `@import`, with its size and the `stylesheets` entry to add, named through the `node_modules` folder the working directory finds the package in, so pnpm's store does not show. Not for a listed stylesheet, a package a preset's delivery names, a server-only build, or a package with a listed stylesheet no import reached, whose warning already says what to import; with no stylesheets or presets, it takes the place of the warning that nothing was trimmed. Rejected: no warning, which shipped an unlisted Bootstrap at 230 kB with only the kept line of the project's own stylesheet.

### A compiled stylesheet under Vite

A listed Sass, Less, or Stylus file cannot be served through the alias a `.css` file uses, since Vite would compile the copy as Sass again. The plugin's own `transform`, with no `enforce`, takes the CSS after Vite has compiled it, run PostCSS, inlined imports, and resolved `url()`s, and returns the trimmed copy.

- Each compile that differs is read again for classes, and the project reread when they change. `?raw`, `?url`, and worker imports are not CSS by then; `?inline` is trimmed.
- In dev a change to a scanned file that changes its trimmed CSS updates its module; the copies, modules, and guard data a compile changes go through Vite's module graph.
- A build trims it when Vite compiles it; a partial no import reached is warned of as an unreached `.css` file is.
- Rejected: compiling ahead with `preprocessCSS`, which compiles twice, resolves no `url()`, and imports Vite itself.
- Rejected: trimming in Vite's own PostCSS run, which needs `css.postcss` (replacing the project's config), does not run under `css.transformer: "lightningcss"`, and leaves the guard and report behind.

### Catching what a script adds

A class a script adds while a page runs, as Bootstrap's `show`, is written in no file, so its rules go. In `vite dev`, the guard reports an element that matches a selector the trim removed, with the `keep` entry, the first time the developer opens the dropdown rather than after a deploy.

- It runs in dev alone and ships nothing; `frisket(config, { guard: false })` turns it off. The second argument holds what only the Vite plugin reads, so the shared configuration gains no ignored key.
- It tests the report's selectors, read as [`check`](#checking-the-built-pages) reads them.
- It tests at load and on each change (an element added, or an attribute set). A selector is tested once any missing name has appeared, then after each later change, throttled to once per 100 ms, since a match can follow from a change elsewhere in the selector; one whose missing names never appear is never tested.
- Each selector is reported once across all dev servers one plugin serves, as Nuxt's two, through Vite's logger and the page's console. It changes nothing, so dev matches what a build ships.
- It reaches every page that loads a trimmed stylesheet: imported by every stylesheet module Vite serves (a trimmed one often arrives inside another), and as a module script in each HTML page's `<head>` for a `<link>`.
- When Vite forwards the page's console, as Vite 8 does for an AI agent, the plugin prints no line of its own, so each match shows once.
- It sees only what someone does; `keep`, the framework pages, and `check` cover the rest.
- Rejected: off by default, which never reaches the project that has not learned what its framework adds.
- Rejected: putting a reported rule back, which works in dev and breaks in production.
- Rejected: a `guard` key in the configuration, which other routes would accept and ignore.
- Rejected: a guard for PostCSS or the command's `--watch`, which have no channel to a page; those projects run `check`.

## The PostCSS plugin

The options are the Vite plugin's. It goes before `postcss-import`, so the imports it replaces are still there.

- It logs no kept line. Rejected: a PostCSS warning, which Next.js shows as a problem to fix.
- A file PostCSS processes that is listed as `css(file)`, matched by real path, is trimmed in place from the rules PostCSS hands over, earlier plugins' changes included. A listed file and the listed files it imports share one scan, report, and `dropUnreferenced`.
- A listed Sass, Less, or Stylus file is trimmed from the CSS `postcss-loader` hands over; it replaces no import. Turbopack names the processed file with `.css` appended, a file that does not exist, so a name ending in `.scss.css`, `.sass.css`, `.less.css`, `.styl.css`, or `.stylus.css` also matches the listed file without the last `.css`, after an exact match is tried. Rejected: telling Next.js projects to use `--webpack`.
- Rejected: an option to trim every stylesheet PostCSS processes, as PurgeCSS's plugin does, which trims modules and dependencies nobody chose; listing is the opt-in.
- A replaced import becomes plain CSS where it stood. An `@import` after a replaced one fails, naming it, since it would be ignored. Layers order packages, so moving an import below changes no weight.
- An import inliner after the plugin inlines nested imports the plugin never saw, so at the end the plugin finds each listed input's rules by their PostCSS source file and, as a bundle does, writes the last copy under each set of conditions trimmed, each rule in the run it came from, inside the inliner's blocks, removing earlier copies, with the `@layer` statement a bundle writes where one stood. A copy is the runs of one read of the file, which the rules of the imports it holds split, as a `@layer` statement before its first import. Its conditions are the blocks around it and those the inliner wrote around its rules, which `postcss-import` 16 gives the file's source as it gives the rules, so copies under different conditions differ by those blocks alone: the rules are trimmed once and go inside each copy's own. With `postcss-import`'s default `skipDuplicates`, only copies under different conditions reach the plugin. An inlined copy of a stylesheet `Once` wrote is removed only under the same conditions. Removing every indirect copy overlooked a direct print import and an indirect screen import of the same file, which need their own rules. Rejected: the first copy, which lost to the rules between the copies, and dropped a copy under other conditions. Rejected: documenting `postcssImport({ plugins: [frisket(config)] })`, which changes every setup and leaves the default shipping whole. Rejected: a warning, which ships the same CSS.
- With no argument, or `{}`, it loads the config file on its first run, since Next.js and Angular pass options as JSON. `require("frisket/postcss")` returns the plugin.
- On its first run it checks that each listed file can be read, failing on the first that cannot with `css(file)`'s message, since an unreferenced typo otherwise ships whole silently; a compiled stylesheet is opened, never read. It runs on the first run, not when `frisket(config)` is called, since a dev server may keep a config that failed to load. A failed check repeats on the next run; a passed one does not. Rejected: checking every run, for every stylesheet a bundler hands over. Rejected: a warning, which ships the stylesheet whole.
- It keeps its scan across runs and rereads only files whose size, modification or change time, or inode changed, or that changed within two seconds of the scan (FAT's tick), since PostCSS says nothing of which file changed. A change to a listed stylesheet rereads the project only when the classes it defines change, here and in the Vite plugin, since with no `sources` every stylesheet is listed. It leaves out only what `.gitignore` does, knowing no output folder; a project should ignore its build output.
- It reports each `content` folder and each top-level folder holding a file it read to the bundler as dependencies, never the root, which holds the output and `node_modules`.
- **Import conditions.** A listed stylesheet's import with `layer()`, `supports()`, or a media query writes the trimmed rules inside `@media`, then `@supports`, then `@layer`, as `postcss-import` and Lightning CSS nest them and as a browser reads the native import; the command does the same. A package source's import with conditions fails, since nesting would change the layer order [CSS packages](../../../../docs/specs/css-packages.md#one-order-stated-first) settles. A listed stylesheet that keeps an `@import` fails under conditions, naming it. Rejected: moving the inner import above with merged conditions. A stylesheet two imports reach is written as a bundle writes it, once for each set of conditions, at the last, by the command and by the plugin with an inliner after it.
- Rejected: writing each replaced copy to a cache file and importing it, which ships an import into `node_modules/.cache` without an inliner.
- Rejected: moving later imports above a replaced one, which lets an import's layers fix their order before the packages' statement.

## Imports through a tool's prefix

Parcel's `npm:` and a Sass `pkg:` URL name a package as a bare import does, so a source replaces them where the route sees them. PostCSS drops `npm:` as it drops webpack's `~`. The Vite plugin rewrites a `pkg:` URL before Sass compiles, to the file Sass's package importer would load, in the order Sass documents: by `exports`, the first of the `sass`, `style`, and `default` conditions the package lists; else its `sass` field, `style` field, or index file; else the file below the package, a Sass file of the same name first; one naming a `{ replaces }` package becomes that source's alias. Under PostCSS, Sass has already loaded a `pkg:` URL into the stylesheet, so a listed `.css` file it loads ships whole unless the Sass file itself is listed; the one `pkg:` URL that reaches PostCSS, a plain CSS `@import` of a `.css` file, is resolved as Sass would. A `pkg:` URL the Vite plugin does not resolve to the listed file leaves it unreached, with that warning.

- Rejected: warning under PostCSS for a `pkg:` URL, which would read `.scss` files from disk for one spelling of a limit every Sass import shares.
- Rejected: finding inlined stylesheets by the source map, which needs a map and checks every import.
- Rejected: asking Sass's own importer, which makes `sass` a dependency.

## Build tools

Each tool named as supported has a public page with a working configuration, tested and naming the version it was tried with: through Vite, Astro, SvelteKit, Nuxt, Remix and React Router, Qwik, and Vite; through PostCSS, Next.js (Turbopack or webpack), webpack and Rspack through `postcss-loader`, Rsbuild, Angular, Parcel, and `postcss-cli`; through the command, Django, Eleventy, and WordPress. A tool without a page takes the route its build gives it.

- Rejected: a webpack and Rspack plugin of its own, since `postcss-loader` already runs the PostCSS plugin and rebuilds on `dir-dependency` messages.
- Rejected: `unplugin`, a first runtime dependency for bundlers the two plugins reach.

## Out of scope

- Theme, contrast, and motion settings a project never sets; telling an unused `[data-theme=dark]` from one a switcher sets is an option of the `@codenhub/styles` source.
- What `@codenhub/styles` and `@codenhub/icons` ship; each package's issues cover it.
- Reading built pages to trim, since they exist only after a build; only `check` reads them, to test the trim.

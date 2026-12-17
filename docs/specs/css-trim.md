---
status: IMPLEMENTED
last_updated: 2026-12-16
scope: "How `frisket` decides which rules of a stylesheet a project needs: what it reads from the project's files, how it judges a selector against that, what it assumes it cannot see, and the `keep` and `languages` options."
---

# Trimming CSS

`frisket` trims a stylesheet to what a project uses: a rule stays when its selector can match something the project's files show. When `frisket` cannot tell, it keeps the rule, since shipping a rule nothing uses costs bytes, while dropping one a page uses breaks the page.

Rejected: **trimming classes only**, where a rule stays when every class its selector names is a word somewhere in the project's files, and a rule that names no class always stays. `<table>` keeps a `.table` class, the JavaScript keyword `switch` keeps `.switch`, the word "surface" in a blog post keeps `.surface`, `table { … }`, `code { … }`, and `h6 { … }` stay on a site with no table, no code, and no sixth-level heading, and in `.card { .title { … } }` the nested rule stays with `.card` though no file names `title` ([#869](https://github.com/codenhub/codenhub/issues/869)).

## What a selector needs

A selector stays when everything it requires is found in the project:

- **Elements**: each type selector, as `table` in `table td`. Compared without regard to case, since HTML's own elements match that way and a custom element is written in lowercase anyway.
- **Classes**: each class.
- **Ids**: each id, as `#main`.
- **Attributes**: the name of each attribute selector, as `data-state` in `[data-state=open]`, compared without regard to case as HTML compares it, so JSX's `readOnly` shows `[readonly]`. Its value is never required, since scripts set values, and a page that writes `data-state="closed"` will hold `open` a click later.

The rest requires nothing, so it never removes a rule: `*`, `html`, `body`, `:root`, `:host`, the attribute `open`, which the browser sets itself on a `<details>` or `<dialog>` the reader opens, every pseudo-class and pseudo-element that takes no selector (`:hover`, `::before`, `:lang(fr)`), and anything `frisket` does not recognize. Inside `:not()`, nothing is required. Inside `:is()`, `:where()`, and `:has()`, one of the selectors is enough.

Combinators are not checked. `.menu > li` requires `menu` and `li`, not that the `li` sits directly inside `.menu`. Rejected: **matching structure**, which needs the rendered page, and the plugins trim before any page exists.

### A selector that can never match

A compound selector that requires something and also excludes it, as `.btn:not(.btn, .primary)`, matches no element, and goes. The check is narrow: an argument of `:not()` that is exactly one of the simple selectors the compound requires.

### Nesting

A nested rule is judged on its own, with its parent's selector in place of `&`, and in front of it when the rule has no `&`: `.card { .title { … } }` is judged as `.card .title`. The parent keeps its own declarations while its selector can match, and loses each nested rule that cannot. A nested `@media` or `@supports` is judged by the rules inside it. A class only a nested selector names is claimed like any other. A parent that keeps a nested rule keeps its whole selector list, since `&` takes the highest specificity in it: dropping `#unused.foo` from `.title, #unused.foo { & .label { … } }` would let a less specific rule win. An escaped `\&`, as in the class `.a\&b`, is part of a name. The output keeps the nesting as written.

A stylesheet nested more than 1,000 levels deep fails, naming the file and the line where it passes the limit. The limit counts blocks, rules and at-rules alike, and on its own the selectors nested in one another's parentheses, as `:is(:not(.a))`. No stylesheet a person or a tool writes comes near it, and past a few thousand levels the trim otherwise crashed with a stack overflow that named no file. Rejected: **any depth**, which needs the parser and the selector matching rewritten without recursion, for stylesheets nobody writes. The readers of [What a file shows](#what-a-file-shows) take no limit: a file of any depth is read, as their promise never to fail requires.

A nested rule whose selector, with its parents written in, passes 1,000,000 characters fails too, naming the file and the line of the rule. Each selector list nested in another multiplies the length of the selectors under it: `.a,.b{` nested in itself 20 levels deep is 149 bytes, and its selectors pass the limit at the 18th level. Trimming it otherwise took about 3 s at 20 levels, 45 s at 24, and most of an hour at 30. The limit holds in the command, the plugins, `build()`, and `frisket/browser` alike. No stylesheet a person or a tool writes comes near the limit; the case is hostile input, as a stylesheet pasted into a playground or a package's CSS. Rejected: **no limit**, leaving a playground's Worker and its timeout to stop the trim, which leaves the command, the plugins, and `build()` with no bound. Rejected: **judging a nested rule without writing its parents in**, which rewrites the selector matching the trim, `check`, `why`, and the report share, for stylesheets nobody writes.

Rejected: **flattening nesting first**, with Lightning CSS or code of our own. Lightning CSS would be the package's first runtime dependency, and a native one. Either way, the copy would no longer look like the stylesheet the author wrote.

### At-rules

- **`@keyframes`, `@font-face`, `@property`, and custom properties** stay, unless the config sets `dropUnreferenced`, as [Unused at-rules and tokens](#unreferenced-at-rules-and-tokens) describes.
- **`@layer`, `@media`, `@supports`, `@container`**: unchanged. Each rule inside is judged on its own, and an emptied `@layer` block stays where it first stands.

## What a file shows

`frisket` reads each file by its language and counts a word only in the role it plays: a tag name is an element, a `class` value holds classes. Rejected: **every word of every file as a class**, which is how `<table>` kept `.table`: a tag name, a JavaScript keyword, and a word of prose are all words.

Each reader is a tolerant tokenizer, not a parser. It never fails on a file it does not fully understand, and template syntax inside HTML, such as Django's `{% if %}` or Svelte's `{#each}`, reads as text. Rejected: **real parsers** (parse5, a JavaScript parser, a Markdown parser), which add dependencies and fail on exactly the template syntax projects mix into their markup.

[`frisket check`](./css-build.md#checking-the-built-pages) is the exception, and the rejection's two reasons do not reach it. By the time a site has written its HTML, the template syntax is gone, so a parser no longer meets the markup it would fail on. A parser can then tell whether a removed `.menu > li` matches a child of a menu, even when only the CMS wrote that list. And the dependencies stay out of the trim: `htmlparser2` and `css-select` are optional peers that only `check` loads, so `build`, the plugins and `build()` install and load nothing new. The check reads the built pages after the trim and never decides which rules stay.

| Files                                                                                                                                         | Reader   |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `.html`, `.htm`, `.vue`, `.svelte`, `.astro`, `.razor`, `.cshtml`, `.heex`, `.eex`, `.leex`                                                   | Markup   |
| `.njk`, `.hbs`, `.liquid`, `.erb`, `.twig`, `.php`, `.blade.php`, `.ejs`, `.jsp`, `.jinja`, `.jinja2`, `.j2`, `.mustache`, `.gohtml`, `.tmpl` | Markup   |
| `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`, `.tsx`                                                                                  | Script   |
| `.md`, `.markdown`, `.mdx`                                                                                                                    | Markdown |
| Anything else, `.json`, `.yaml`, `.pug`, `.haml`, `.slim`, `.py`, and `.rb` among them                                                        | Words    |

### Markup

- **A tag name is an element**, as in `<table>` and `</table>`. A component such as `<DataTable>` in Razor or `<.input>` in HEEx names no element. Its attributes still count.
- **A table's cell, row, or column shows the elements the browser adds around it**: `<tr>` shows `tbody`, `<td>` and `<th>` show `tr` and `tbody`, and `<col>` shows `colgroup`, since the HTML parser inserts them when the markup leaves them out, so `<table><tr>` still matches Bootstrap's `.table-striped>tbody>tr`. A row inside a `<thead>` shows `tbody` too, which keeps more, never less.
- **An attribute name is an attribute**, and `id`'s value is an id.
- **Class values hold classes**: `class`, `className`, Vue's `:class` and `v-bind:class`, Astro's `class:list`, and Angular's `[ngClass]` and `[class.name]`. Svelte's `class:name` directive names `name`. A value that is an expression, as `:class="{ active: isOn }"`, is read by the script reader.
- **Every other attribute's value holds classes too**, unless HTML, SVG, or JSX defines it as something else, as `role`, `aria-*`, `href`, `src`, `alt`, `title`, `type`, `name`, `value`, `style`, `d`, or ASP.NET's `asp-*` tag helpers. A component's prop may carry classes under any name: Vue's `<Transition enter-active-class>`, Vue Router's `active-class`, Headless UI's `enterFrom`, Livewire's `wire:loading.class`, Angular's static `ngClass`, or a `data-` attribute a script reads. Alpine's `x-transition:enter` and its siblings hold classes, not script. A word read this way keeps a rule only when a stylesheet defines the class, so `data-bs-toggle="tooltip"` keeps Bootstrap's `.tooltip`, which its script adds anyway. Rejected: **only the attributes named above as class attributes**, which dropped every class a component prop carried, so a transition or an active link silently lost its styles; a missing class breaks a page, while an extra one costs its rule's bytes.
- **A transition component shows the classes it builds from its name.** Vue's `<Transition name="fade">` adds `fade-enter-from`, `fade-enter-active`, `fade-enter-to`, and their `leave` counterparts, `<TransitionGroup>` adds `-move` too, and with no `name` both use `v-`; Vue 2's `-enter` and `-leave` are shown as well. React Transition Group's `<CSSTransition classNames="fade">` adds `fade-enter`, `fade-enter-active`, `fade-enter-done`, and the same for `appear` and `exit`. The name is read only when it is written as text; a name code sets, as `:name="kind"`, shows none of them. No file writes these names whole, so every rule a named Vue transition is styled with was dropped until the [breakage benchmark](#testing) found it. Rejected: **a list of components a project configures**, which leaves every project to find the loss first, when the two libraries that build classes this way are known.
- **Template code is read as words, in every role, wherever it stands** between tags, inside a tag, or in an attribute value. It may print a class from a variable, as `<%= tag.div class: "card" %>`. A `>` or a quote inside it ends nothing, so `<input <?php checked($on); ?> class="form-check-input">` still shows `form-check-input` ([#960](https://github.com/codenhub/codenhub/issues/960)).
  - HTML templates use `<% %>`, `<?php ?>`, `{{ }}`, `{% %}`, and `{# #}`. These cover EJS and EEx output, Django and Jinja tags, Mustache sections, and Go actions with whitespace trimming (`{{- -}}`). Mustache also uses `{{{ }}}` and JSP uses `<%-- --%>` and `${…}`.
  - Blade adds `{!! !!}` and directives with arguments, as `@class(['p-4', 'font-bold' => $on])`. Razor uses `@{…}`, `@(…)`, implicit expressions such as `@Model.Title`, blocks such as `@if (…) {…}`, and `@* *@`.
  - Vue, Svelte, Astro, and HEEx use `{…}` expressions. In HEEx the words of an attribute expression such as `class={["btn", @active && "active"]}` count in every role.
- **What a tag holds that no attribute syntax explains is read as words, in every role**, and the tag goes on after it. Skipping it, or guessing where it ends, would drop the classes written after it.
- **`<script>` and Astro's `---` front matter hold script**, read by the script reader. A `<script>` whose `type` is not JavaScript, as `text/x-template` or `application/json`, holds a template or data and is read as words. **`<style>` is skipped**, as stylesheets are, since a property value is a word too.
- **An event handler or a directive holds script**: `onclick`, Vue's `@click` and `v-if`, Alpine's `x-data`, Angular's `(click)` and `*ngIf`, read by the script reader, since `x-bind:class="open ? 'menu' : ''"` may name a class.
- **Text between tags shows nothing.** Prose keeps no rule.

### Script

- **A string shows every role.** `"table"` may be `createElement("table")` or `classList.add("table")`, so it counts as an element, a class, an id, and an attribute. A template literal's text outside `${…}` counts too.
- **An object key shows a class**, as `switch` in `clsx({ switch: isOn })`, and so does a shorthand key, as `disabled` in `clsx({ active: on, disabled })`. An identifier passed as an argument or listed in an array shows nothing.
- **A property after a dot shows a class**, as `card` in a CSS module's `styles.card`. It also counts `log` in `console.log`, which keeps a rule only when a source claims `log`.
- **`dataset.state` shows the attribute `data-state`**, with camel case turned into dashes as the DOM does, and so does `dataset["state"]`, with the name quoted in brackets ([#895](https://github.com/codenhub/codenhub/issues/895)).
- **A property that sets an attribute shows it**: `el.hidden` shows `hidden`, `el.inert` shows `inert`, `el.className` and `el.classList` show `class`, `el.readOnly` shows `readonly`, `el.popover` shows `popover`, and an ARIA property such as `el.ariaValueNow` shows `aria-valuenow`, as the DOM names it. A script hides an element with `el.hidden = true` as often as with `setAttribute`, and a reset's `[hidden] { display: none !important }` is what keeps it hidden under a class that sets `display` ([#892](https://github.com/codenhub/codenhub/issues/892)). `readonly` and `popover` are in the list because a stylesheet matches them by attribute: `@codenhub/styles` rests a field with `[readonly]`, since `:read-only` also matches every element that is not a form control, and hides a closed popover surface with `[popover]:not(:popover-open)`. Other reflected properties, such as `disabled` and `checked`, are left out: a stylesheet matches those states with `:disabled` and `:checked`, which need nothing.
- **A tag is read by the markup reader**: a `<` where an expression starts, as after `return`, `(`, `=`, or `,`, and every `</`. This holds in every script file, not only `.jsx` and `.tsx`, since a React project may write JSX in `.js`. A comparison read as a tag keeps more, never less. An opening tag's children, to the tag that closes it, are JSX text: they show nothing, and the code in each `{…}` is read as script, so the apostrophe in `<p>Don't</p>` opens no string. An opening tag never closed, as TypeScript's `<T,>(x: T) => x`, is read alone.
- **A regular expression shows nothing**: a `/` where an expression starts opens one, so the quote in `/["']/` opens no string.
- **Comments and other identifiers show nothing**, so the keyword `switch` and a variable named `progress` keep no rule.

### Markdown

- **A Markdown file shows every element CommonMark and GitHub's tables, task lists, and strikethrough can render**: headings, paragraphs, lists, `table`, `pre` and `code`, `blockquote`, `hr`, `img`, `a`, `em`, `strong`, `del`, and `input`. A file rendered from `| a | b |` never writes `<table>`, and a fixed list is simpler and safer than reading which syntax each file uses.
- **HTML, and in `.mdx` JSX, is read by the markup reader.** Front matter is read as words.
- **Prose shows nothing.**

### Words

A file of any other type is read as words: every word, read again by its parts around `:`, `.`, and `/`, counts in every role, and `dataset.state` shows `data-state` and `el.ariaDisabled` shows `aria-disabled`, as in a script. A CMS export or a site's YAML may hold the classes a template prints, unquoted as often as quoted, so data files are read this way too. Pug's `table.data` and Haml's `%table.data` write elements and classes without markup, and a Python or Ruby view may build HTML in its own syntax, so a reader that guessed would drop what they use. Rejected: **reading them as plain text with no roles**, which would keep no element they write.

### A language of your own

`languages` maps a file name ending to how a file is read: a language in the table above by its name, as `{ ".tpl": "HTML" }`, `"words"`, or a reader of the project's own, a function given the file's text and name that returns, or resolves to, `{ classes, elements, ids, attributes }`, each a list of strings. `classes` holds text in the class role, read as a `class` value's words are; the others hold names. That is what the built-in readers produce, so a project's reader is judged exactly as theirs are. Rejected: **a list of words with no roles**, as PurgeCSS's extractors return, which would read a Pug `table` as a class too, the mistake roles exist to avoid.

- **The longest matching ending wins**, among configured and built-in endings together, and a configured ending takes the place of the same built-in one. `".php": "words"` leaves `.blade.php` to Blade. Endings are lowercase with their dot, matched against a file name in any case, so a key in capitals, without its dot, or holding a space or a slash fails at startup, as an unknown language name does.
- **A reader that throws or rejects, or returns another shape, fails the build**, naming the file and the ending, with the reader's own message. Reading the file as words instead would hide a broken reader behind a stylesheet that keeps too much.
- **`frisket` ships no reader for Pug, Haml, or Slim.** Each needs the language's own parser, a dependency every project would install for a language few use, and a project that uses one has it already. Rejected: **readers in this package for those languages**, for that reason, and since each parser's tokens change with its own major versions.

### Unreferenced at-rules and tokens

With `dropUnreferenced: true`, a custom property, `@property`, `@keyframes`, or `@font-face` goes when nothing reads it. A list of kinds, as `dropUnreferenced: ["keyframes", "font-face"]`, drops only those, and every rule of a kind it leaves out stays:

- **What reads one.** A custom property is read by `var(--name)`, or by the name written anywhere in a project file, so a script's `style.setProperty("--accent", …)` keeps it. A keyframes name and a font family are read by the word, in any case, in a project file or in CSS that stays. A family of several words, as `"Fira Code"`, needs every word.
- **CSS that stays reads too, until nothing changes.** `.btn { color: var(--brand) }` keeps `--brand`, and `--brand: var(--blue-600)` then keeps `--blue-600`. A declaration of a dropped keyframes or property reads nothing.
- **Project stylesheets are read for this alone.** The plugins read every stylesheet the walk finds, and the command every `content` file, for custom properties and words, never for classes, since `border: 1px solid` would keep `.solid`. The stylesheet a `css(file)` source reads is skipped, so its own declarations keep nothing of theirs.
- **Every source is judged together**, so a token `@codenhub/styles` declares and `@codenhub/icons` reads stays.
- **`keep`** keeps one by name, as `"--brand"`, and a pattern keeps each custom property, keyframes name, and font family it matches. A plain word, as `"spin"`, is the word a file would mention as well as an element, so it keeps the keyframes and the font family of that name, as when a CMS's inline style sets `animation: spin 1s`. A class or an id does not, as `".spin"`: it keeps rules, and a kept rule keeps the keyframes and fonts it reads already, so its name would only keep one that shares it and that nothing uses. Rejected: **an entry of its own**, as `"@keyframes spin"`, a sixth form to parse and document for what the word already says in a file.

An emptied rule goes with its last declaration; an emptied `@layer` block stays where it first stands, as for the rules above.

It is opt-in because what reads a token can be out of sight: a stylesheet in `node_modules`, a CMS's inline style, or a name a script builds, as `` `--${tone}` ``. A project that has such a reader names it in `keep`, leaves the option off, or lists only the kinds it can vouch for.

The kinds are named as the report names a dropped `kind`: `"property"`, which covers custom properties and `@property` rules together, since an `@property` registers the custom property of the same name, `"keyframes"`, and `"font-face"`. A list is checked when the config is read: an unknown kind, an empty list, or a kind named twice fails naming the option. There is no `"all"`: `true` already means it, and takes in each kind `frisket` learns to drop later, as `@counter-style` or `@position-try`, so a project that wants an upgrade to drop no new kind lists its kinds instead. Rejected: an `"all"` value, a second spelling of `true`.

This reverses an earlier rejection, which kept every `@keyframes` because `frisket` read no project stylesheet, so `.loader { animation: anim-skeleton 1s }` in one would lose `@codenhub/styles`' `@keyframes anim-skeleton` with no error, and because `@codenhub/styles` ships only three, 296 bytes. It weighed `frisket` as a helper for the `@codenhub` packages alone: a stylesheet as Bootstrap's declares hundreds of custom properties and several `@keyframes`, and reading project stylesheets for names closes the case that would have broken silently.

### What claims a class

A source's `isClass` is asked only about words in the class role, so `<table>` no longer offers `table` to any source. The rest of [CSS build](./css-build.md#a-source) is unchanged: each source gets only the words it claimed, and a word no source claims is read again by its parts.

### CSS modules

A CSS module's classes are local to the files that import it: `Button.module.css`'s `.ghost` can be used only through the object `Button.tsx` imports, so a `ghost` written in any other file says nothing about it. A stylesheet whose file name ends in `.module.css` is judged that way when it is listed:

```js
export default { sources: ["src/**/*.module.css"] };
```

```tsx
// Button.tsx
import styles from "./Button.module.css";

export const Button = () => <button className={styles.primary} />;
```

`.primary` stays, and `.ghost` goes even when another file writes `ghost`.

- **An importer is a script file with a static `import` of the module**, by a relative path that reaches it, or by any other specifier whose last segment is the module's file name, as `@/components/Button.module.css`. Matching that second kind by name alone may count a file that imports another module of the same name, which keeps more, never less.
- **The importer shows a class by reading it from the imported object**: `styles.primary`, `styles["btn-primary"]`, `const { primary, ghost: g } = styles`, and a named import, `import { primary } from "./Button.module.css"`. Each name also shows the class whose dashes it writes in camel case, so `styles.btnPrimary` shows `.btn-primary`, as Vite's and css-loader's `localsConvention` options export it.
- **An importer that uses the object any other way keeps every class of the module**: a computed key, as `styles[variant]`, the object passed, returned, spread, or stored, `import * as`, a dynamic `import()`, a re-export, or a destructuring with a rest element. `frisket` cannot tell which classes those reach, and it keeps a rule whenever it cannot tell.
- **A module no read file imports is judged as any other stylesheet**, against the whole project, since its importer may be a file `frisket` was not given or a specifier it does not read, such as a Sass `@use` or a path built at runtime.
- **`composes` keeps what it names.** A kept class keeps each class its `composes` names in the same module, and `composes: x from "./other.module.css"` shows `x` in that module, as an importer would.
- **`:global(.x)` is not local**: a class inside it is judged against the whole project, as in any stylesheet. An element, id, or attribute in a module's selector is judged as usual too, since a module scopes classes alone.

Everything else is as for a listed stylesheet: `keep`, keep comments, the report, and `frisket why`, which names the importers it read a class from. Only `.module.css` is a module: a `.module.scss` reaches `frisket` compiled, under the name the build gives it, and the plugins see that name. Rejected: **judging every module by the whole project**, as before: the reason to use a module is that its names need not be unique, so the `ghost` of one component keeps every other module's. Rejected: **trimming every module without listing it**, as the [PostCSS plugin](./css-build.md#postcss) already rejects for any stylesheet: listing it is the opt-in, and a glob lists them all at once. Rejected: **following the import graph through the bundler alone**, as the Vite plugin could, which leaves the command and the PostCSS plugin judging modules differently from the same files.

## What `frisket` cannot see

Some of what a page holds is written nowhere in the project:

- a component inside `node_modules` that renders a `<table>` or a class;
- HTML from a CMS or a database;
- a script from another package, such as a theme switcher that sets `data-theme`.

`keep` names what to treat as found, as simple selectors:

```js
export default {
  sources: [styles(), css("./src/app.css")],
  keep: ["table", ".prose", "#app", "[data-theme]"],
};
```

Each string names one element, class, id, attribute, or custom property (`--brand`), or one of the first four and a `*` after it. A class built at runtime, as `` `btn-${kind}` ``, appears nowhere in full. Braces in a string give every name to treat as found, including the classes to ask each package source about:

- A list gives each choice, as `.btn-{primary,danger}`.
- An integer range includes both ends, as `.col-{1..12}`, in either direction and with leading zeros kept, as `.col-{03..01}`. A third number is a step, as `.w-{100..900..100}`, as Tailwind CSS's `@source inline` reads one: the ends give the direction, so the step's sign is ignored, and the range stops at the last number that does not pass the far end.
- Several pairs give every combination, as `.gap-{x,y}-{0..4}`. A choice can itself hold braces, as `.btn-{plain,tone-{1..3}}`, or be empty, as `.btn{,-lg}`. An escaped `\{`, `\}`, or `\,` is literal, as in a selector.

Each result is read as an entry of its own. A malformed pair, as `{a` or `{}`, a step that is zero or not a whole number, an invalid name, or more than 10,000 results from one entry fails at startup, naming the entry. The limit bounds the work a few ranges multiplied together can ask of a build.

A name and a `*` after it, as `.prose *`, keeps that name and everything inside it, for content written elsewhere under a wrapper the project names, as a CMS article inside `<div class="prose">`. In a selector where a compound holding the name is followed by a descendant or child combinator, nothing after that combinator is required: `.prose h2` and `.prose > ul .tag[data-x]` stay. The compound itself and what comes before it are judged as usual, and so is what follows a sibling combinator, as `.prose + .aside`, since a sibling is not inside. A compound holds the name also through an `:is()` or `:where()` one of whose selectors ends in it, which is what a rule nested in `.prose { … }` is judged as. A `css(file)` stylesheet keeps the classes after it too. A package source is asked about the name alone, since it writes only the classes it is asked about, so the classes it writes inside are named in full or with braces; the elements, ids, and attributes inside are kept for every source. The entry is written as the universal selector reads, so it says what it keeps. Only a space before the `*` is read: `.prose > *` would keep what is directly inside alone, and a CMS's content is rarely one level deep.

A regular expression keeps every element, id, and attribute name it matches, and every class a `css(file)` stylesheet defines that it matches, as `/^modal-/` keeps Bootstrap's `.modal-backdrop`, which its script adds when a dialog opens. It is tested against the bare name, in every role. It keeps no class of a package source: a source claims a word it is asked about rather than listing what it can write, so a pattern has nothing to match there, and such a class is named in full. Rejected: **a pattern matched against the whole selector**, as PurgeCSS's `greedy` safelist matches, which keeps `.nav .modal-open` for `/modal/` even when no file shows `nav`, where a name pattern keeps only what the missing name was holding back. Rejected: **a full selector per entry, kept whole**, which keeps one rule where a project usually means everything a missing element or class would have kept. Rejected: **a separate list per role** (`keep: { elements, classes }`), which says in four keys what CSS already says with `.`, `#`, and `[ ]`. Rejected: **a blocklist**, as PurgeCSS's `blocklist`, which removes a rule even when a file shows every name it needs: a page that uses the rule then loses it with no error, the break `frisket` exists to prevent, and a project that does not want a rule removes it from its own stylesheet or does not import it.

### Keeping a rule from its stylesheet

A rule only a script uses can be kept where it is written, beside its reason, instead of in `keep`:

```css
/* frisket keep */
.tooltip.show {
  opacity: 1;
}

/* frisket keep start */
.toast.showing { … }
.toast.hiding { … }
/* frisket keep end */
```

- **`/* frisket keep */`** keeps the rule or at-rule that follows it whole, with every selector in its list and every rule nested in it. Only whitespace and other comments may stand between the comment and the rule.
- **`/* frisket keep start */` and `/* frisket keep end */`** keep every rule and at-rule between them, at the level where they stand. A start with no end keeps to the end of its block, and an end with no start does nothing; each is a notice naming the file and line, as for [a block never closed](./css-build.md#a-css-file), since keeping too much is the safe way to be wrong.
- **The comment is read as written**: its text, trimmed, is exactly `frisket keep`, `frisket keep start`, or `frisket keep end`. Any other text, as `frisket: keep` or `FRISKET KEEP`, is an ordinary comment.
- **Only a `css(file)` stylesheet is read for them.** A package source writes its own CSS for the classes it is asked about.
- **What a kept rule reads stays too**, as for any rule that stays: its custom properties, keyframes, and font families, under `dropUnreferenced`.
- **`frisket why`** names the comment and its line as the reason a rule stayed, as it names a `keep` entry. The report lists what was removed, so a kept rule is absent from it, as one `keep` holds is.

Rejected: **a comment that lists names to keep**, as `/* frisket keep .show .fade */` at the top of a stylesheet. It is `keep` in a second place, with a second grammar to keep equal to the first; a name belongs in the configuration, a rule beside itself. Rejected: **reading PurgeCSS's `/* purgecss ignore */` and `start ignore` comments**, until a project moving from PurgeCSS asks: it ties `frisket`'s syntax to another tool's, to maintain beside its own. Rejected: **keeping a rule by a comment inside its block**, which the rule's own formatting or a preprocessor may move or drop, where a comment before it stays put.

### Names built at runtime

A class built at runtime is the one break `frisket` can point at without running anything. The readers note the start of a name that touches code: the text before a template literal's `${`, a string followed by `+`, and in markup the text before template code inside a value, as `class="btn-{{ size }}"`. A start ends in `-`, `_`, or `:`, so `` `card ${extra}` `` notes nothing. When classes of a `css(file)` stylesheet start with it, are longer, no file shows them, and the trim removed a selector that names them, every route warns once per message, naming the files, the classes, and the `keep` entry that brings them back, as `".btn-{lg,sm}"`, or a pattern, as `/^btn-/`, past eight classes. `frisket why` gives the same for a class not found. A class no file shows can still keep its rule, as `.prose .tone-red` under a `keep` of `.prose *`, or `:is(.tone-red, .card)` while `card` is found, so the warning asks the trim what it removed rather than which classes were not found. The command prints the warning as a notice and never fails on it, since the code may build none of those classes.

Only `css(file)` stylesheets are checked: a package source writes the classes it is asked about and lists none it was not, so there is nothing to compare. `keep` silences the warning by making the classes found, so a project fixes it the way it fixes the break. Rejected: **keeping every class that starts with a noted start**, which keeps all of `.col-` in Bootstrap for one `` `col-${n}` `` and grows the output without the project asking. Rejected: **an option to silence the warning**, which adds surface where adding the `keep` entry, or writing the names whole, already does it and states which classes the code builds.

## The report

`report` in the configuration, or the command's `--report`, writes what a build removed as JSON: each selector removed, with its source and every name in it the files do not show, and what `dropUnreferenced` removed, with a one-line summary the command also prints. It is a file rather than console output, since trimming Bootstrap for one page removes thousands of selectors. It starts with `"frisket": "report"`, so no route reads it back as a project file, where the selectors it lists would keep their own rules. The same mark lets a build replace an earlier report and refuse any other file, as the command refuses to write a stylesheet over a file it did not write: a `report` that names a page by mistake would otherwise turn it into JSON.

A name is listed when it was not found, whether or not finding it alone would keep the rule: `table td` lists both names when neither is found. An `:is()` that matched leaves out the names of its other branches, and `:not()` requires nothing, so neither lists a name the rule did not need. Rejected: **one name per selector, the first missing**, which in `:is(.a,.b) td` would blame `.a` while `td` is the one missing.

A package source writes only the classes it claimed, so the report lists what `frisket` trims from its CSS and never the classes it did not write. Rejected: **asking each source what it left out**, which needs a new method on `Source` that every source implements, for a list as long as the package's class list.

## Why a rule stayed or went

The report answers what a build removed. [`frisket why`](./css-build.md#asking-about-a-rule) answers both ways for one name or selector. Rejected: **a `kept` list in the report**, which runs to thousands of entries for Bootstrap and makes every build that writes a report track where names came from. Only `why` keeps what each file showed; `build` and the plugins pass no hook for it and pay nothing. The readers record no positions: `why` finds a line by reading the file again, cut at line ends, for the few files it prints.

- One name is written as in a selector, with escapes read as in `keep`. For `.table`, `table`, `#main`, or `[data-state]`, show the first line in each of up to three files that show the name in that role and the number of further files, the `keep` entry that supplies it, or `not found`. For a class, name each stylesheet or package source that claims it.
- List each selector that names it, including inside `:not()`. Anything else is a whole selector, as in `.nav .dropdown-menu`, matched after normalizing whitespace. Look in each `css(file)` stylesheet and in the CSS each package source wrote. Say when none matches.
- Give the source, the selector as written and whether it stayed or went. For a selector kept, give the names it needed and the first file and line or `keep` entry for each, or that its source kept a class no file shows. For one dropped, give the same missing names as the report. Say when a selector can never match.
- `.md:flex` is a selector, the class `md` with a pseudo-class. When a query with no whitespace, combinator, or bracket matches nothing, say how to write it as a class.

## Where the judging runs

On every route, after a source returns its CSS, `frisket` drops the rules whose elements, ids, or attributes are not found. Classes stay the source's to judge. `@codenhub/styles` keeps classes that a script outside the project may set, such as `dark` on the root element, and only the source knows which of its classes those are. `css(file)` judges its classes with `purge`.

The `Source` interface does not change, so `@codenhub/styles`, `@codenhub/icons`, and any other source keep working without a release.

## Compatibility

This changes what a stylesheet holds, so it ships in a minor release while `frisket` is below 1.0, with the release notes leading on it:

- **A class written only in a comment, a word of prose, or an identifier no longer keeps its rule.** A project that listed classes built at runtime in a comment moves them to a string, as `const sizes = ["btn-lg", "btn-sm"]`, or into `keep`.
- **Element, id, and attribute rules are trimmed.** A project that renders markup `frisket` cannot see names it in `keep`.
- **`purge` and `canMatch` judge nested rules and never-matching selectors.** A source that calls them gets the same answers for flat CSS whose selectors can match.

## Testing

- **Each reader**, against fixtures of each file type, including what it must not miss: `clsx({ switch: on })`, `createElement("table")`, `dataset.state`, Svelte's `class:active`, Vue's `:class`, Astro's `class:list`, a Django template, a Markdown table, and Pug.
- **The `languages` option**: its validation, the longest ending winning among configured and built-in ones, a built-in language by name, a reader that returns a promise, a reader failure naming the file, and a build that reads a file with a reader of its own.
- **The judging**, with selectors of every kind, nesting, and never-matching selectors.
- **The breakage benchmark**: a project per stack in `packages/frisket/fixtures/breakage`, written the way that stack writes classes, with the HTML its pages render in each state they reach. A build fails a test when it removes a selector an element of those pages matches, as `frisket check` tests one. `src/breakage/compare.ts` runs PurgeCSS on the same cases for the [comparison page](../../packages/frisket/docs/comparison.md#what-each-breaks).
- **The reproduction in [#869](https://github.com/codenhub/codenhub/issues/869)**, as a build test: the outputs it lists shrink, and a nested rule goes when its own class is not found, even while its parent stays.

## Out of scope

- **Theme, contrast, and motion settings a project never sets.** Telling an unused `[data-theme=dark]` from one a switcher will set needs the project to say so, which is an option of the `@codenhub/styles` source.
- **What `@codenhub/styles` and `@codenhub/icons` ship**, such as selectors in their `dist` that can never match and the icon base rules. The judging here drops the first kind anyway; each package's own issue covers the rest.
- **Reading the built pages to trim**, since they exist only after a build, never in the dev server. Only `frisket check` reads them to test the trim.

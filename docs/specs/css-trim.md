---
status: IMPLEMENTED
last_updated: 2026-12-10
scope: "How `frisket` decides which rules of a stylesheet a project needs: what it reads from the project's files, how it judges a selector against that, what it assumes it cannot see, and the `keep` option."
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

Rejected: **flattening nesting first**, with Lightning CSS or code of our own. Lightning CSS would be the package's first runtime dependency, and a native one. Either way, the copy would no longer look like the stylesheet the author wrote.

### At-rules

- **`@keyframes`** stays. Rejected: **dropping one whose name no kept rule or project file names**, since `frisket` reads neither the project's own stylesheets nor a component's `<style>` block, and trims each source's CSS on its own: a project's `.loader { animation: anim-skeleton 1s }` would lose `@codenhub/styles`' `@keyframes anim-skeleton` and stop animating, with no error. Reading stylesheets for animation names would fix that, but `@codenhub/styles` ships three `@keyframes`, 296 bytes, which is not worth a new reading on every route.
- **`@font-face`, `@property`, and custom properties** stay. A custom property nothing reads through `var()` could go, but project stylesheets, framework `<style>` blocks, and scripts read tokens `frisket` never sees.
- **`@layer`, `@media`, `@supports`, `@container`**: unchanged. Each rule inside is judged on its own, and an emptied `@layer` block stays where it first stands.

## What a file shows

`frisket` reads each file by its language and counts a word only in the role it plays: a tag name is an element, a `class` value holds classes. Rejected: **every word of every file as a class**, which is how `<table>` kept `.table`: a tag name, a JavaScript keyword, and a word of prose are all words.

Each reader is a tolerant tokenizer, not a parser. It never fails on a file it does not fully understand, and template syntax inside HTML, such as Django's `{% if %}` or Svelte's `{#each}`, reads as text. Rejected: **real parsers** (parse5, a JavaScript parser, a Markdown parser), which add dependencies and fail on exactly the template syntax projects mix into their markup.

| Files                                                                                                                 | Reader   |
| --------------------------------------------------------------------------------------------------------------------- | -------- |
| `.html`, `.htm`, `.vue`, `.svelte`, `.astro`, and HTML templates (`.njk`, `.hbs`, `.liquid`, `.erb`, `.twig`, `.php`) | Markup   |
| `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`, `.tsx`                                                          | Script   |
| `.md`, `.markdown`, `.mdx`                                                                                            | Markdown |
| Anything else, `.json`, `.yaml`, `.pug`, `.haml`, `.slim`, `.py`, and `.rb` among them                                | Words    |

### Markup

- **A tag name is an element**: `<table>` and `</table>`. A name that starts with a capital letter, as `<DataTable>`, is a component and names no element.
- **An attribute name is an attribute**, and `id`'s value is an id.
- **Class values hold classes**: `class`, `className`, Vue's `:class` and `v-bind:class`, Astro's `class:list`, and Angular's `[ngClass]` and `[class.name]`. Svelte's `class:name` directive names `name`. A value that is an expression, as `:class="{ active: isOn }"`, is read by the script reader.
- **Template code is read as words, in every role**: `<% %>`, `<?php ?>`, `{{ }}`, `{% %}`, and a `{…}` expression in `.vue`, `.svelte`, or `.astro`. It may print a class from a variable, as `<%= tag.div class: "card" %>`, in a language the reader does not know.
- **`<script>` and Astro's `---` front matter hold script**, read by the script reader. A `<script>` whose `type` is not JavaScript, as `text/x-template` or `application/json`, holds a template or data and is read as words. **`<style>` is skipped**, as stylesheets are, since a property value is a word too.
- **An event handler or a directive holds script**: `onclick`, Vue's `@click` and `v-if`, Alpine's `x-data`, Angular's `(click)` and `*ngIf`, read by the script reader, since `x-bind:class="open ? 'menu' : ''"` may name a class.
- **Text between tags shows nothing.** Prose keeps no rule.

### Script

- **A string shows every role.** `"table"` may be `createElement("table")` or `classList.add("table")`, so it counts as an element, a class, an id, and an attribute. A template literal's text outside `${…}` counts too.
- **An object key shows a class**, as `switch` in `clsx({ switch: isOn })`.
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

### What claims a class

A source's `isClass` is asked only about words in the class role, so `<table>` no longer offers `table` to any source. The rest of [CSS build](./css-build.md#a-source) is unchanged: each source gets only the words it claimed, and a word no source claims is read again by its parts.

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

Each entry is one element, class, id, or attribute name, and an entry that is anything else fails at startup, naming it. Rejected: **a full selector per entry, kept whole**, which keeps one rule where a project usually means everything a missing element or class would have kept. Rejected: **a separate list per role** (`keep: { elements, classes }`), which says in four keys what CSS already says with `.`, `#`, and `[ ]`.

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
- **The judging**, with selectors of every kind, nesting, and never-matching selectors.
- **The reproduction in [#869](https://github.com/codenhub/codenhub/issues/869)**, as a build test: the outputs it lists shrink, and a nested rule goes when its own class is not found, even while its parent stays.

## Out of scope

- **Custom properties and `@property` nothing reads**, as [At-rules](#at-rules) explains.
- **Theme, contrast, and motion settings a project never sets.** Telling an unused `[data-theme=dark]` from one a switcher will set needs the project to say so, which is an option of the `@codenhub/styles` source.
- **What `@codenhub/styles` and `@codenhub/icons` ship**, such as selectors in their `dist` that can never match and the icon base rules. The judging here drops the first kind anyway; each package's own issue covers the rest.
- **Reading the built pages**, which would see everything a page holds but only after a build, never in the dev server.

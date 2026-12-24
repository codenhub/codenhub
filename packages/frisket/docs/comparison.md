---
title: Compared with PurgeCSS
description: What frisket and PurgeCSS each break on projects written the way twenty-five common stacks write classes, what each keeps and drops from Bootstrap, Bulma, and a stylesheet of edge cases, how long each takes on 200 and 2,000 files, where each is the better choice, and how UnCSS, Lightning CSS, UnoCSS, and Tailwind CSS differ, with the inputs and commands to check it yourself.
order: 15
---

# Compared with PurgeCSS

PurgeCSS is the trimmer most projects already run, so it is the one to measure `frisket` against. This page runs both on the same stylesheets and the same files, and lists what each kept, what each dropped, and how long each took. A comparison written by one of the two sides deserves a raised eyebrow, so every input and command is at the [end of the page](#inputs), and you can run it again with the versions you have.

Measured with `frisket` 0.8.1 for [What each breaks](#what-each-breaks) and [on Linux](#on-linux), and 0.8.0 for the rest, PurgeCSS 9.1.0 through its own command, Bootstrap 5.3.9, and Bulma 1.0.4, on Node.js 26.13.1 and Windows 11 where a section does not say otherwise. Outside [What each breaks](#what-each-breaks) and [Time](#time), neither output is minified, so the sizes compare the rules each kept.

## How each decides

The difference behind almost every row below is what counts as a use.

- **PurgeCSS** splits each file into words, by default every run of letters, digits, `-`, and `_`, and keeps a selector when its classes, tags, and ids are among the words. A word counts wherever it stands: a tag name, an id, an attribute's name or value, or prose.
- **`frisket`** reads each file by its language and counts a word only in its role: a tag name is an element, a `class` value holds classes, an attribute name is an attribute, as [How frisket decides](finding-classes.md) describes. The value of an attribute that may hold classes, such as `class`, a `data-` attribute, or a component's `enter-active-class`, holds classes, and the value of one HTML defines otherwise, such as `role`, `href`, or `type`, holds none. An attribute selector's value is never required, since a script can change it.

So PurgeCSS keeps more where a class shares its name with a tag, an id, or an attribute, and `frisket` keeps more where a stylesheet matches an attribute's value.

## What each breaks

Twenty-five small projects, each written the way one stack writes classes, with the HTML its pages render in each state they reach: a menu while it opens and while it closes, a modal open, a table as the browser builds it. A rule is needed when one of its selectors matches an element of those pages, and lost when the trimmed stylesheet no longer holds that selector. Each cell gives the needed selectors lost, out of those the pages need, and the size of the output, minified by Lightning CSS for both. Both tools run with the setup their documentation gives, PurgeCSS with its default extractor, and the Bootstrap case gives both the names of the [Bootstrap](frameworks/bootstrap.md) page, as `keep` and as `safelist`.

| Stack                                                                                        | `frisket`                   | PurgeCSS                    |
| -------------------------------------------------------------------------------------------- | --------------------------- | --------------------------- |
| Vue's `<Transition>`, by its classes and by its name                                         | 0 of 29 lost, 964 bytes     | 17 of 29 lost, 434 bytes    |
| Nuxt's page transitions, and Vue's `h(Transition)`                                           | 0 of 13 lost, 359 bytes     | 10 of 13 lost, 51 bytes     |
| Next.js's `<Link>` and `<Image>`, lucide-react, a Radix trigger, and next-themes in React    | 0 of 8 lost, 270 bytes      | 6 of 8 lost, 46 bytes       |
| React Transition Group's `<CSSTransition classNames>`                                        | 0 of 5 lost, 279 bytes      | 4 of 5 lost, 37 bytes       |
| A table written without `<tbody>`                                                            | 0 of 4 lost, 156 bytes      | 3 of 4 lost, 31 bytes       |
| Django's `{{ form.as_p }}`                                                                   | 0 of 9 lost, 226 bytes      | 8 of 9 lost, 25 bytes       |
| Rails's `form_with` and `link_to`                                                            | 0 of 8 lost, 225 bytes      | 6 of 8 lost, 47 bytes       |
| Angular Material's `<mat-slide-toggle>` in Angular                                           | 0 of 5 lost, 165 bytes      | 3 of 5 lost, 54 bytes       |
| Markdown with `{.lead}`, `{: .note}`, `::: warning`, `> [!NOTE]`, footnotes, and fenced code | 0 of 9 lost, 285 bytes      | 7 of 9 lost, 57 bytes       |
| A script that sets `dir` and `disabled` and builds a table                                   | 0 of 6 lost, 196 bytes      | 3 of 6 lost, 89 bytes       |
| Vue Router's `<RouterLink>` and `<RouterView>` in Vue                                        | 0 of 6 lost, 213 bytes      | 4 of 6 lost, 44 bytes       |
| Vue Router's `<router-link>` and `<router-view>` in Vue, in lowercase                        | 0 of 6 lost, 213 bytes      | 4 of 6 lost, 44 bytes       |
| React Router's `<NavLink>` in React                                                          | 0 of 4 lost, 95 bytes       | 3 of 4 lost, 20 bytes       |
| Angular's reactive forms, by `[formGroup]` and `formControlName`                             | 0 of 3 lost, 113 bytes      | 2 of 3 lost, 24 bytes       |
| htmx's `hx-post` and `hx-swap` in HTML                                                       | 0 of 5 lost, 141 bytes      | 4 of 5 lost, 15 bytes       |
| Phoenix LiveView's `phx-submit` and `phx-click` in HEEx                                      | 0 of 3 lost, 81 bytes       | 2 of 3 lost, 17 bytes       |
| Headless UI's `<Transition enterFrom>` in React                                              | 0 of 11 lost, 406 bytes     | 0 of 11 lost, 405 bytes     |
| Alpine's `x-transition` and `:class`                                                         | 0 of 13 lost, 477 bytes     | 0 of 13 lost, 476 bytes     |
| Livewire's `wire:loading.class` and Blade's `@class`                                         | 0 of 6 lost, 194 bytes      | 0 of 6 lost, 193 bytes      |
| Classes a Blade `@php` block sets in Laravel                                                 | 0 of 10 lost, 330 bytes     | 0 of 10 lost, 329 bytes     |
| Classes an Angular `@let` sets                                                               | 0 of 6 lost, 161 bytes      | 0 of 6 lost, 160 bytes      |
| Vue with its template in Pug                                                                 | 0 of 10 lost, 269 bytes     | 0 of 10 lost, 268 bytes     |
| `clsx` with shorthand keys, in React                                                         | 0 of 7 lost, 243 bytes      | 0 of 7 lost, 242 bytes      |
| Bootstrap 5.3.9 and its script, with the `keep` list of the Bootstrap page                   | 0 of 137 lost, 24,832 bytes | 0 of 137 lost, 31,746 bytes |
| Bulma 1.0.4 and the script of its documentation                                              | 0 of 76 lost, 21,008 bytes  | 0 of 76 lost, 142,871 bytes |

- **Vue's named transitions.** `<Transition name="fade">` makes Vue add `fade-enter-active`, `fade-leave-to`, and four more while an element enters or leaves, and `v-enter-active` and the rest with no name. No file writes those names, so PurgeCSS drops the rules, and the element appears and vanishes at once. `frisket` reads the name, and each one written in `:name="back ? 'slide-right' : 'slide-left'"`, and keeps them. Both keep the classes written in `enter-active-class` and its siblings.
- **Nuxt's page transitions.** `pageTransition: { name: "page" }` in `nuxt.config.ts` or `definePageMeta()`, and `h(Transition, { name: "fade" })` in a component written without a template, make Vue add the same classes, so PurgeCSS drops them too.
- **React Transition Group.** `<CSSTransition classNames="alert">` adds `alert-enter`, `alert-enter-active`, `alert-exit`, and `alert-exit-active`; PurgeCSS keeps only `.alert`.
- **Components.** Next.js's `<Link>` renders an `<a>`, lucide's `<ChevronDown>` an `<svg>`, a Radix trigger a `<button data-state>`, Vue Router's `<RouterLink>`, or `<router-link>`, an `<a aria-current>`, and Angular Material's `<mat-slide-toggle>` a `<button>` and a `<label>`, but the project's files show only the components. PurgeCSS drops `a`, `svg`, `img`, `button`, and the rules on their attributes. `frisket` keeps the element and attribute rules of a project's own stylesheets when its files render components, as [How frisket decides](finding-classes.md#components-and-template-output) explains.
- **Template output.** Django's `{{ form.as_p }}` prints the `<p>`, `<label>`, `<input>`, and `<textarea>` of a form, and Rails's `form_with` and `link_to` the `<input>`, `<textarea>`, and `<a>`, while the template names none of them. PurgeCSS drops their rules, and the form loses its styles. `frisket` keeps them, as for components.
- **Classes a framework adds.** Vue Router puts `router-link-active` on a link to the current page, React Router's `<NavLink>` puts `active`, Angular's forms `ng-invalid`, Django's `errorlist`, Rails `field_with_errors`, htmx `htmx-request`, and LiveView `phx-submit-loading`, all from code the project's files do not hold. PurgeCSS drops the rules, and a menu stops marking the current page or a form its errors. `frisket` knows the names, and keeps them when a file shows what adds them, as [Classes a framework adds](finding-classes.md#classes-a-framework-adds) lists.
- **A table without `<tbody>`.** The browser adds `<tbody>` around rows written straight in a `<table>`, and `<colgroup>` around a `<col>`, so `tbody tr:nth-child(odd)` stripes them. PurgeCSS finds no `tbody` in the file and drops the rule. A script's `table.insertRow()` adds the same `<tbody>`, and names neither it nor the `<tr>`.
- **Markdown.** VitePress turns `::: warning` into `<div class="warning custom-block">` with a title of its own, and any Markdown table gets its cells from the renderer, so PurgeCSS drops `.custom-block`'s rules and `.wide td`. It drops the classes renderers write for GitHub's `> [!NOTE]`, for footnotes, and for the language of a fenced code block too. `frisket` keeps them all, and both tools keep the classes written in Hugo's `{.lead}` and Jekyll's `{: .note}`.

`frisket` keeps those rules without knowing which elements a component or a template writes, so in such a project it also keeps the element rules of your own stylesheets that no page needs.

Where neither loses anything, the sizes differ by a byte or two, but for Bootstrap and Bulma: there `frisket` also drops the custom properties, keyframes, and fonts no rule that stays reads, as [`dropUnreferenced`](configuration.md#dropunreferenced) does by default, which PurgeCSS keeps unless its `variables`, `keyframes`, and `fontFace` options are on. Where PurgeCSS is smaller, it is smaller by the rules the pages needed. The Bootstrap case caught us too: it found one name missing from the Bootstrap page's list, `h3`, which the popover's header is; the page now lists it.

The projects are in [`fixtures/breakage`](https://github.com/codenhub/codenhub/tree/main/packages/frisket/fixtures/breakage), and every change to `frisket` runs them as tests that fail when it loses a needed rule. `node src/breakage/compare.ts`, run in `packages/frisket` of the repository, prints this table.

## Bootstrap

A page with a navbar, a dropdown, a modal, a collapse, a tooltip, a popover, an offcanvas, a toast, a carousel, two headings, and a disabled button, against the full `bootstrap.css`, 280,620 bytes.

| What                                                                 | `frisket`    | PurgeCSS     | Why                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Output size                                                          | 28,082 bytes | 29,007 bytes |                                                                                                                                                               |
| `.h1`, `.h5`                                                         | dropped      | kept         | The page has `<h1>` and `<h5>` tags and no class `h1` or `h5`. Both keep `h1` and `h5`, the elements.                                                         |
| `.btn.disabled`, `.nav-link.disabled`, `.dropdown-item.disabled`     | dropped      | kept         | The page has a `disabled` attribute and no class `disabled`.                                                                                                  |
| `.nav`                                                               | dropped      | kept         | The page has a `<nav>` tag and no class `nav`.                                                                                                                |
| `.alert`                                                             | dropped      | kept         | The page has `role="alert"` and no class `alert`.                                                                                                             |
| `.tooltip`, `.popover`                                               | kept         | kept         | Both read `data-bs-toggle="tooltip"` as a possible class. Bootstrap does add these classes at runtime, so the page needs them, though neither tool knows why. |
| `[type=submit]`, `[type=reset]`, `[type=search]`, and three variants | kept         | dropped      | The page has a `type` attribute, only ever `button`. `frisket` never requires an attribute's value.                                                           |
| `.dropdown-menu.show`, `.modal-backdrop`                             | dropped      | dropped      | Bootstrap's script adds `show` and `modal-backdrop`; no file names them. Both need them listed, or the dropdown never opens.                                  |

Every other selector was the same in both outputs. With its default `dropUnreferenced`, which also drops the custom properties, keyframes, and fonts nothing reads, `frisket` wrote 19,988 bytes. The runtime classes in the last row are the ones the [Bootstrap](frameworks/bootstrap.md) page lists, for `keep` in `frisket` and the same names in PurgeCSS's `safelist`.

## Edge cases

A stylesheet of the selectors where trimmers differ, and one element that uses some of them:

| Selector                                        | Used by the page        | `frisket` | PurgeCSS                                                                       |
| ----------------------------------------------- | ----------------------- | --------- | ------------------------------------------------------------------------------ |
| `.sm\:flex`, `.w-1\/2`, `.md\:grid` in `@media` | yes                     | kept      | dropped; kept with a custom extractor, shown under [Inputs](#edge-case-inputs) |
| `.card { &:hover { … } }`                       | yes, `card`             | kept      | kept                                                                           |
| `.card { .title { … } }`                        | yes, `card` and `title` | kept      | kept                                                                           |
| `.card { .badge { … } }`                        | no `badge`              | dropped   | dropped                                                                        |
| `.btn:not(.btn)`, which can match no element    | `btn` is used           | dropped   | kept                                                                           |
| `.gadget`                                       | no                      | dropped   | dropped                                                                        |

PurgeCSS's default extractor stops a word at `:` and `/`, so `sm:flex` reads as `sm` and `flex`, and `w-1/2` as `w-1` and `2`. A `defaultExtractor` of your own that keeps `:` and `/` in a word, shown under [Inputs](#edge-case-inputs), keeps the three rules. PurgeCSS 7.0.2 also dropped the nested `&:hover` rule; 9.1.0 keeps it.

## Bulma

A page with a navbar burger, a modal, and a dropdown, and the script from Bulma's documentation that opens them, against the full `bulma.css`, 763,923 bytes. Both read the script, so both keep `.is-active`.

| What                                                                           | `frisket`                              | PurgeCSS                                            |
| ------------------------------------------------------------------------------ | -------------------------------------- | --------------------------------------------------- |
| Output size                                                                    | 155,979 bytes                          | 156,037 bytes                                       |
| Output size, dropping unused custom properties, `@keyframes`, and `@font-face` | 24,501 bytes, `dropUnreferenced: true` | 24,597 bytes, `--variables --keyframes --font-face` |
| Selectors only one of them kept                                                | none                                   | `dd`, from the id `dd-menu`                         |

Most of what stays without the second row is Bulma's custom properties: it declares hundreds on `:root`, and both tools keep every one unless told to drop those nothing reads.

## Time

Generated projects of 200 and 2,000 pages, each of 40 elements with one to four classes, picked from 15% of the stylesheet's classes, and a script naming ten of them for every ten pages, so 220 and 2,200 files. `frisket` ran with its defaults in the folder of pages, reading every file there, and again with `--no-scan` and `--content "pages/**/*"`, the 0.7 way. PurgeCSS read the same `.html` and `.js` files, once with its defaults and once with `--font-face --keyframes --variables`, its options closest to [`dropUnreferenced`](configuration.md#dropunreferenced). Each command ran 12 times, alternating among the five, counting the whole process from start to exit, Node.js's own start included. Before each run, the script waited until every core together had been under 12% busy for two seconds in a row, and it ran again, up to six times, a run during which they were over 22% busy, the run's own share included. The first run of each is left out, and the table gives the median and range of the other 11, in milliseconds.

| Project                | `frisket` 0.8   | 0.8, `--no-scan`  | `frisket` 0.7         | PurgeCSS 9.1.0  | PurgeCSS, `-f -K -v` |
| ---------------------- | --------------- | ----------------- | --------------------- | --------------- | -------------------- |
| Bootstrap, 200 pages   | 270, 262 to 282 | 271, 264 to 282   | 401, 388 to 426       | 298, 294 to 364 | 305, 296 to 322      |
| Bootstrap, 2,000 pages | 557, 548 to 719 | 538, 520 to 1,013 | 1,293, 1,235 to 1,424 | 487, 463 to 691 | 499, 466 to 9,681    |
| Bulma, 200 pages       | 331, 322 to 520 | 343, 329 to 3,583 | 660, 634 to 2,613     | 365, 355 to 382 | 382, 367 to 13,506   |
| Bulma, 2,000 pages     | 660, 632 to 826 | 624, 617 to 835   | 1,560, 1,492 to 1,774 | 552, 534 to 685 | 553, 539 to 593      |

On 200 pages, `frisket` 0.8 was the fastest, taking 0.87 to 0.91 of PurgeCSS's time. On 2,000, PurgeCSS was, and 0.8 took 1.12 to 1.20 times as long. `frisket` starts sooner, `frisket --version` taking 77 ms where `purgecss --version` takes 149, but each further file costs it more: 145 to 166 µs, where PurgeCSS takes 86 to 98, since it reads each file by its language rather than splitting it into words. Against 0.7, 0.8 took 0.42 to 0.67 times as long on every project. Reading the whole folder and reading only `content` took the same time, within 6%. A range that reaches seconds holds one run the machine slowed despite the wait, which the median leaves out.

Both versions of `frisket` minified their output with Lightning CSS 1.33.0, and PurgeCSS does not minify, so its output is given as written and as Lightning CSS 1.33.0 minifies it. Each wrote, for 200 pages:

| Stylesheet | Original      | `frisket` 0.8 | `frisket` 0.7 | PurgeCSS, minified              | PurgeCSS, `-f -K -v`, minified |
| ---------- | ------------- | ------------- | ------------- | ------------------------------- | ------------------------------ |
| Bootstrap  | 280,620 bytes | 27,194 bytes  | 35,407 bytes  | 45,316 bytes, 36,743 minified   | 35,827 bytes, 28,011 minified  |
| Bulma      | 763,923 bytes | 68,608 bytes  | 178,597 bytes | 205,897 bytes, 186,438 minified | 85,530 bytes, 74,135 minified  |

0.8 writes less mostly through [`dropUnreferenced`](configuration.md#dropunreferenced), on by default since 0.8, which drops the custom properties, keyframes, and fonts nothing reads. PurgeCSS's three options drop them too, and its output, minified, is then 1.03 times 0.8's for Bootstrap and 1.08 times for Bulma. On 2,000 pages, 0.8's output grew by under 30 bytes.

Measured on an AMD 4700S 8-Core Processor Desktop Kit with 16 GB of memory, Windows 11 Home, and Node.js 26.13.1. The figures are one machine's, and the ratios are what carries over. The scripts are under [Timing scripts](#timing-scripts).

### On Linux

`frisket` 0.8.1 waits for each small file outside Windows instead of handing it to Node.js's thread pool, which costs less there. The same projects on Linux, `frisket` with its defaults and PurgeCSS with its own, 9 runs of each, alternating and with the first left out, in milliseconds:

| Project                | `frisket` 0.8.1       | `frisket` 0.8.0       | PurgeCSS 9.1.0        |
| ---------------------- | --------------------- | --------------------- | --------------------- |
| Bootstrap, 200 pages   | 650, 579 to 842       | 890, 653 to 1,374     | 811, 670 to 1,024     |
| Bootstrap, 2,000 pages | 1,294, 1,102 to 1,452 | 2,776, 2,425 to 3,277 | 1,613, 1,451 to 1,993 |
| Bulma, 200 pages       | 1,078, 821 to 1,171   | 1,028, 892 to 1,348   | 1,101, 844 to 1,481   |
| Bulma, 2,000 pages     | 1,972, 1,746 to 2,264 | 3,173, 2,700 to 3,692 | 1,790, 1,478 to 2,170 |

On 2,000 pages, 0.8.1 took 0.47 of 0.8.0's time for Bootstrap and 0.62 for Bulma. Against PurgeCSS on those pages, it took 0.80 of the time for Bootstrap and 1.10 times for Bulma. The ranges on Bulma and on 200 pages overlap, so read those rows as about even. 0.8.0 and 0.8.1 wrote the same number of bytes.

Measured on a virtual server whose hardware other servers share, with 8 cores of an AMD EPYC processor and 23 GB of memory, Ubuntu 24.04, and Node.js 26.15.1. It is slower and less steady than the Windows machine, so its times do not compare with the table above. The script is [`time.mjs`](#timing-scripts) with these three commands, and without its rule that repeats a run on a busy machine.

## Where PurgeCSS is the better choice

A fair comparison owes the other side a section. This is PurgeCSS's:

- **It plugs into more tools.** PurgeCSS publishes plugins for PostCSS, webpack, Rollup, Gulp, Grunt, and Vue CLI, and from 9.1.0 its webpack plugin runs under Rspack and its Rollup plugin under Rolldown and Vite 8. `frisket` has a Vite plugin, a PostCSS plugin, and a command, and reaches webpack, Rspack, and Next.js through PostCSS, as [Build tools](build-tools/index.md) shows.
- **It trims CSS modules unlisted.** From 9.1.0, PurgeCSS keeps the classes of a CSS module that the code uses, when its PostCSS plugin runs after `postcss-modules`, as in Vite, or through its webpack plugin. `frisket`'s plugins trim a component's `.module.css` unlisted only when the configuration lists no stylesheets or presets at all, as [With no stylesheets or presets](configuration.md#with-no-stylesheets-or-presets) describes. Once it lists one, and always on the command, a module ships whole until `stylesheets` lists it, for example with `"./src/**/*.module.css"`. A listed module is then judged by the files that import it, as [CSS modules](configuration.md#css-modules) describes.
- **It publishes extractors.** An extractor is a function you give PurgeCSS for a file type, and it publishes extractors for HTML, Pug, JSX, and TSX. `frisket` reads the languages [How frisket decides](finding-classes.md) lists, and takes a reader of your own for any other through [`languages`](configuration.md#languages), but publishes none, so a Pug project writes its own, as [A language of your own](finding-classes.md#a-language-of-your-own) shows.
- **Its safelist does more.** PurgeCSS's `safelist` keeps any selector a pattern matches anywhere in it (`greedy`), and `blocklist` removes selectors even when they are used. `frisket`'s `keep` takes names, patterns of names, braces that expand to names, such as `.col-{1..12}`, and a name with ` *` after it, such as `.prose *`, which keeps everything inside it much as PurgeCSS's `deep` does, as [Configuration](configuration.md#keep) describes. It leaves out the other two on purpose: a pattern over the whole selector keeps rules whose other names no file shows, and a blocklist removes rules a page uses.
- **It checks attribute values.** PurgeCSS drops `[type=submit]` when no file writes `submit`; `frisket` keeps it whenever a `type` attribute appears, on purpose, since a script can change the value.
- **It is faster on large projects on Windows.** On the 2,000 pages of [Time](#time), PurgeCSS took 0.84 to 0.87 of `frisket`'s time, since each file costs it less to read; on 200, `frisket` was the faster. [On Linux](#on-linux), 0.8.1 beat it on Bootstrap and about matched it on Bulma.
- **It runs on older Node.js.** PurgeCSS 9.1.0 runs on Node.js 22 from 22.12 on, while `frisket` needs Node.js 24 or newer.
- **It is established.** PurgeCSS has been published since 2017 and is at its ninth major version; `frisket` is below 1.0, and its options can still change between minor versions.

## Other tools

UnCSS and DropCSS read the built pages to decide which rules stay. `frisket` trims from source files, then [`frisket check`](why-and-check.md#frisket-check) can test the removed selectors against the HTML your build wrote.

- **UnCSS** loads each page in jsdom and runs its scripts before it looks at the stylesheet, so it sees classes a script adds while the page loads, which neither PurgeCSS nor `frisket` can. Its own documentation notes that it cannot see what a script adds on a click, so a dropdown's `.show` still needs its `ignore` list. It needs the built pages or their URLs, so it runs after a build rather than inside one. Its latest release, 0.17.3, is from February 2020. Given the 200 pages of [Time](#time) and the stylesheet's text, in one run each, it took 22.3 seconds for Bootstrap and 41.5 for Bulma, about 85 and 130 times as long as `frisket`, and wrote 35,943 and 170,691 bytes once minified. Those pages load no script, so UnCSS kept none of the classes only the scripts beside them name, and its sizes are not the others' like for like.
- **prunecss** is a newer trimmer written in Rust and run as a command. It reads files as lists of words, as PurgeCSS does, and takes PurgeCSS's options. It is below 1.0 and was not measured here.
- **DropCSS** takes HTML and CSS as strings and matches selectors against the HTML. Like `frisket check`, it runs no scripts.
- **Lightning CSS** parses, transforms, minifies, and bundles CSS, as [its documentation](https://lightningcss.dev/docs.html) says, and does not look for unused rules. Its `unusedSymbols` option removes the class names, ids, `@keyframes`, and custom properties you list, [when you know they are unused](https://lightningcss.dev/minification.html). Finding those names is the part `frisket` does, and the command hands its output to Lightning CSS to minify when the project has installed it.
- **UnoCSS** generates CSS rather than trimming it. It [searches your code for the utilities it uses](https://unocss.dev/guide/extracting), in the files that go through Vite, webpack, or Rollup, or in files you name, and generates CSS for those alone. A stylesheet you add beside it, such as Bootstrap, is one `frisket` can trim, as beside Tailwind CSS below.
- **Tailwind CSS** does not trim a stylesheet: it [scans your files](https://tailwindcss.com/docs/detecting-classes-in-source-files) and generates only the utilities they name. A project that uses only Tailwind has nothing for a trimmer to do. A project that adds Bootstrap or a stylesheet of its own beside Tailwind can trim those with `frisket`, which keeps Tailwind-style names such as `md:grid` without an extractor.

## What `frisket` does not do

- **See what a script adds.** No file names `show` until Bootstrap's script runs, so it needs `keep`, as in PurgeCSS. The [CSS frameworks](frameworks/index.md) pages list the names for Bootstrap and Bulma.
- **Trim by structure.** A page with an empty `<ul class="menu">` and an `<li>` in an `<ol>` keeps `.menu > li`. PurgeCSS keeps it too. The check tests structure only for selectors the trim removed.
- **Change the stylesheet after a build.** If a CMS writes the only `<table>` on the site, the check can flag a removed `table` rule. Add `"table"` to `keep` and rebuild to put it back.

## Inputs

Each case runs in an empty folder with the packages installed:

```sh
npm install -D frisket purgecss@9.1.0 bootstrap@5.3.9 bulma@1.0.4
```

and a `frisket.config.mjs` naming the stylesheet, such as `css("./node_modules/bootstrap/dist/css/bootstrap.css")` for Bootstrap, and keeping every custom property, keyframes, and font, as PurgeCSS does by default:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  dropUnreferenced: false,
};
```

Each `frisket build` below passes `--no-scan`, so it reads only the files named, as PurgeCSS does, and `--no-minify`, so its output is laid out as PurgeCSS's is.

### Bootstrap inputs

`index.html`, the page both read. It loads Bootstrap's script, which neither tool is given:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <nav class="navbar navbar-expand-lg bg-body-tertiary">
      <div class="container-fluid">
        <ul class="navbar-nav">
          <li class="nav-item dropdown">
            <a id="nav-toggle" class="nav-link dropdown-toggle" href="#" role="button" data-bs-toggle="dropdown" aria-expanded="false">Menu</a>
            <ul id="nav-menu" class="dropdown-menu">
              <li><a class="dropdown-item" href="#">Action</a></li>
            </ul>
          </li>
        </ul>
      </div>
    </nav>
    <main class="container">
      <h1>Components</h1>
      <h5>Buttons</h5>
      <button type="button" class="btn btn-primary" disabled>Saved</button>
      <div class="dropdown">
        <button id="dd-toggle" class="btn btn-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">Dropdown</button>
        <ul id="dd-menu" class="dropdown-menu">
          <li><a class="dropdown-item" href="#">Action</a></li>
        </ul>
      </div>

      <button id="modal-open" type="button" class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#dialog">Open modal</button>
      <div class="modal fade" id="dialog" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog">
          <div class="modal-content">
            <div class="modal-body">Hello</div>
          </div>
        </div>
      </div>

      <button id="collapse-toggle" class="btn btn-primary" type="button" data-bs-toggle="collapse" data-bs-target="#more" aria-expanded="false">Toggle</button>
      <div class="collapse" id="more"><div class="card card-body">More</div></div>

      <button id="tip" type="button" class="btn btn-secondary" data-bs-toggle="tooltip" data-bs-title="A tooltip">Hover</button>

      <button id="pop" type="button" class="btn btn-secondary" data-bs-toggle="popover" data-bs-title="Title" data-bs-content="Body">Popover</button>

      <button id="oc-open" class="btn btn-primary" type="button" data-bs-toggle="offcanvas" data-bs-target="#side">Offcanvas</button>
      <div class="offcanvas offcanvas-start" tabindex="-1" id="side">
        <div class="offcanvas-body">Side</div>
      </div>

      <div id="toast" class="toast" role="alert" aria-live="assertive" aria-atomic="true">
        <div class="toast-body">Saved</div>
      </div>

      <div id="slides" class="carousel slide">
        <div class="carousel-inner">
          <div class="carousel-item active">One</div>
          <div class="carousel-item">Two</div>
        </div>
      </div>
    </main>
    <script src="bootstrap.bundle.min.js"></script>
    <script src="init.js"></script>
  </body>
</html>
```

```sh
npx frisket build --no-scan --no-minify --content index.html -o frisket.css
npx purgecss --css node_modules/bootstrap/dist/css/bootstrap.css --content index.html --output purgecss.css
```

### Edge case inputs

`edge.css`, named in `frisket.config.mjs` as `css("./edge.css")`:

```css
.sm\:flex {
  display: flex;
}
.w-1\/2 {
  width: 50%;
}
@media (min-width: 768px) {
  .md\:grid {
    display: grid;
  }
}
.card {
  padding: 1rem;
  &:hover {
    color: red;
  }
  .title {
    font-weight: bold;
  }
  .badge {
    color: blue;
  }
}
.btn:not(.btn) {
  color: green;
}
.gadget {
  color: tomato;
}
```

`index.html`:

```html
<div class="sm:flex w-1/2 md:grid card">
  <h2 class="title">Hello</h2>
  <button class="btn">Go</button>
</div>
```

```sh
npx frisket build --no-scan --no-minify --content index.html -o frisket.css
npx purgecss --css edge.css --content index.html --output purgecss.css
```

The extractor that keeps the escaped names, run through PurgeCSS's API, since its command could not load a config file on Windows:

```js
// purge-extractor.mjs
import { PurgeCSS } from "purgecss";
const [result] = await new PurgeCSS().purge({
  content: ["index.html"],
  css: ["edge.css"],
  defaultExtractor: (content) => content.match(/[\w-/:]+(?<!:)/g) || [],
});
console.log(result.css);
```

### Bulma inputs

`index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <nav class="navbar" aria-label="main navigation">
      <div class="navbar-brand">
        <a class="navbar-item" href="/">Home</a>
        <a id="burger" role="button" class="navbar-burger" aria-label="menu" aria-expanded="false" data-target="menu">
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
        </a>
      </div>
      <div id="menu" class="navbar-menu">
        <div class="navbar-start"><a class="navbar-item">Docs</a></div>
      </div>
    </nav>
    <section class="section">
      <button id="open" class="button js-modal-trigger" data-target="dialog">Open modal</button>
      <div id="dialog" class="modal">
        <div class="modal-background"></div>
        <div class="modal-content"><div class="box">Hello</div></div>
        <button class="modal-close" aria-label="close"></button>
      </div>

      <div id="dd" class="dropdown">
        <div class="dropdown-trigger">
          <button id="dd-toggle" class="button" aria-haspopup="true" aria-controls="dd-menu">Dropdown</button>
        </div>
        <div class="dropdown-menu" id="dd-menu" role="menu">
          <div class="dropdown-content"><a href="#" class="dropdown-item">Item</a></div>
        </div>
      </div>
    </section>
    <script src="app.js"></script>
  </body>
</html>
```

`app.js`, the scripts of Bulma's documentation, shortened:

```js
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".navbar-burger").forEach((el) => {
    el.addEventListener("click", () => {
      el.classList.toggle("is-active");
      document.getElementById(el.dataset.target).classList.toggle("is-active");
    });
  });
  document.querySelectorAll(".js-modal-trigger").forEach((trigger) => {
    trigger.addEventListener("click", () => {
      document.getElementById(trigger.dataset.target).classList.add("is-active");
      document.documentElement.classList.add("is-clipped");
    });
  });
  document.querySelectorAll(".dropdown-trigger button").forEach((button) => {
    button.addEventListener("click", () => button.closest(".dropdown").classList.toggle("is-active"));
  });
});
```

```sh
npx frisket build --no-scan --no-minify --content index.html --content app.js -o frisket.css
npx purgecss --css node_modules/bulma/css/bulma.css --content index.html app.js --output purgecss.css
```

For the second size, `frisket.config.mjs` sets `dropUnreferenced: true`, and PurgeCSS takes `--variables --keyframes --font-face`.

### Timing scripts

In a folder of its own, with no `frisket.config.mjs`, install the packages, and `frisket` 0.7.0 beside them in `f07`:

```sh
npm install -D frisket purgecss@9.1.0 bootstrap@5.3.9 bulma@1.0.4 lightningcss@1.33.0
npm install --prefix f07 frisket@0.7.0
```

`gen.mjs` writes a project:

```js
// gen.mjs: node gen.mjs <stylesheet> <folder> <pages>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const [sheet, folder, pages] = [process.argv[2], process.argv[3], Number(process.argv[4])];
let seed = 42;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const css = readFileSync(sheet, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const names = new Set();

for (const match of css.matchAll(/\.((?:\\.|[\w-])+)/g)) {
  const name = match[1].replace(/\\(.)/g, "$1");

  if (!/^\d/.test(name)) names.add(name);
}
// A site uses some of a framework: 15% of its classes, picked the same way on every run.
const used = [...names].filter(() => random() < 0.15);
const pick = () => used[Math.floor(random() * used.length)];
const tags = ["div", "section", "span", "a", "button", "ul", "li", "p", "h2", "table", "input", "nav"];

rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (let page = 0; page < pages; page++) {
  let body = "";

  for (let element = 0; element < 40; element++) {
    const tag = tags[Math.floor(random() * tags.length)];
    const classes = Array.from({ length: 1 + Math.floor(random() * 4) }, pick).join(" ");

    body += `<${tag} class="${classes}">Lorem ipsum ${page}-${element}</${tag}>\n`;
  }
  // One script for every ten pages, naming ten classes in strings.
  if (page % 10 === 0) {
    const strings = Array.from({ length: 10 }, () => JSON.stringify(pick())).join(", ");

    writeFileSync(`${folder}/c${page}.js`, `export const classes = [${strings}];\n`);
  }
  writeFileSync(`${folder}/p${page}.html`, `<!doctype html><html><head><title>p${page}</title></head><body>\n${body}</body></html>\n`);
}
```

`time.mjs` runs the five commands on it, each on a quiet machine:

```js
// time.mjs: node time.mjs <runs> <stylesheet> <folder>
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const [runs, sheet, folder] = [Number(process.argv[2]), process.argv[3], process.argv[4]];
const cli = path.resolve("node_modules/frisket/dist/cli.js");
// PurgeCSS reads --css as a pattern, so the stylesheet is given relative, with forward slashes.
const purgecss = ["node_modules/purgecss/bin/purgecss.js", "--css", sheet, "--content", `${folder}/**/*.html`, `${folder}/**/*.js`];
// Each command: the folder it runs in, and its arguments.
const commands = {
  "frisket 0.8": [folder, [cli, "build", path.resolve(sheet), "-o", path.resolve("out/frisket-0.8.css")]],
  "0.8, --no-scan": [".", [cli, "build", sheet, "--no-scan", "--content", `${folder}/**/*`, "-o", "out/frisket-no-scan.css"]],
  "frisket 0.7": [".", ["f07/node_modules/frisket/dist/cli.js", "build", sheet, "--content", `${folder}/**/*`, "-o", "out/frisket-0.7.css"]],
  PurgeCSS: [".", [...purgecss, "--output", "out/purgecss.css"]],
  "PurgeCSS, -f -K -v": [".", [...purgecss, "-f", "-K", "-v", "--output", "out/purgecss-fkv/"]],
};
const sample = () => os.cpus().map((cpu) => cpu.times);
// The share of all cores that was busy between two samples, in percent.
const busy = (before, after) => {
  let idle = 0;
  let total = 0;

  before.forEach((times, core) => {
    for (const key of Object.keys(times)) {
      const spent = after[core][key] - times[key];

      total += spent;
      if (key === "idle") idle += spent;
    }
  });

  return 100 * (1 - idle / total);
};
// Waits until the cores have been under 12% busy for two seconds in a row.
const quiet = async () => {
  for (let streak = 0; streak < 2;) {
    const before = sample();

    await new Promise((resolve) => setTimeout(resolve, 1000));
    streak = busy(before, sample()) < 12 ? streak + 1 : 0;
  }
};
const times = Object.fromEntries(Object.keys(commands).map((name) => [name, []]));

rmSync("out", { recursive: true, force: true });
mkdirSync("out/purgecss-fkv", { recursive: true });
for (let run = 0; run < runs; run++) {
  for (const [name, [cwd, args]] of Object.entries(commands)) {
    // A run during which the cores were over 22% busy, its own share included, runs again, up to six times.
    for (let attempt = 1; ; attempt++) {
      await quiet();
      const before = sample();
      const start = process.hrtime.bigint();

      if (spawnSync("node", args, { cwd }).status !== 0) throw new Error(`${name} failed`);
      const ms = Number(process.hrtime.bigint() - start) / 1e6;

      if (busy(before, sample()) < 22 || attempt === 6) {
        times[name].push(ms);
        break;
      }
    }
  }
}
// The first run of each warms the disk cache, so it is left out.
for (const [name, list] of Object.entries(times)) {
  const warm = list.slice(1).sort((a, b) => a - b);

  console.log(`${name}: median ${warm[Math.floor(warm.length / 2)].toFixed(0)} ms, ${warm[0].toFixed(0)} to ${warm.at(-1).toFixed(0)}`);
}
for (const file of ["frisket-0.8.css", "frisket-no-scan.css", "frisket-0.7.css", "purgecss.css", `purgecss-fkv/${path.basename(sheet)}`]) {
  console.log(`${file}: ${statSync(`out/${file}`).size} bytes`);
}
```

```sh
node gen.mjs node_modules/bootstrap/dist/css/bootstrap.css pages/bootstrap-200 200
node time.mjs 12 node_modules/bootstrap/dist/css/bootstrap.css pages/bootstrap-200
```

Run the same pair with `2000` pages, and with `node_modules/bulma/css/bulma.css`, for the other rows.

The minified sizes of PurgeCSS's output are the length of the code Lightning CSS's `transform` returns with `minify: true`. UnCSS 0.17.3, installed with `npm install -D uncss@0.17.3`, ran through `uncss.cjs`, timed as one whole process; it is given the stylesheet's text, since a `file://` path to it failed on Windows:

```js
// uncss.cjs: node uncss.cjs <stylesheet> <folder> <output>
const { readdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const uncss = require("uncss");

const [sheet, folder, output] = process.argv.slice(2);
const pages = readdirSync(folder)
  .filter((file) => file.endsWith(".html"))
  .map((file) => path.join(folder, file));

uncss(pages, { raw: readFileSync(sheet, "utf8"), timeout: 0 }, (error, css) => {
  if (error) throw error;
  writeFileSync(output, css);
});
```

## Next

[Moving from PurgeCSS](moving-from-purgecss.md) turns a PurgeCSS config into a `frisket` one, option by option. [CSS frameworks](frameworks/index.md) has the `keep` lists that the Bootstrap row above asks for. [Build tools](build-tools/index.md) shows where `frisket` joins your build.

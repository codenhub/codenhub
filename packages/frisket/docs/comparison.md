---
title: Compared with PurgeCSS
description: What frisket and PurgeCSS each break on projects written the way nine common stacks write classes, what each keeps and drops from Bootstrap, Bulma, and a stylesheet of edge cases, how long each takes, and where each is the better choice, with the inputs and commands to check it yourself.
order: 11
---

# Compared with PurgeCSS

PurgeCSS is the trimmer most projects already run, so it is the one to measure `frisket` against. This page runs both on the same stylesheets and the same files, and lists what each kept, what each dropped, and how long each took. A comparison written by one of the two sides deserves a raised eyebrow, so every input and command is at the [end of the page](#inputs), and you can run it again with the versions you have.

Measured with `frisket` at the version these pages ship with, PurgeCSS 9.1.0 through its own command, Bootstrap 5.3.9, and Bulma 1.0.4, on Node.js 26.13.1 and Windows 11. Outside [What each breaks](#what-each-breaks), neither output is minified, so the sizes compare the rules each kept.

## How each decides

The difference behind almost every row below is what counts as a use.

- **PurgeCSS** splits each file into words, by default every run of letters, digits, `-`, and `_`, and keeps a selector when its classes, tags, and ids are among the words. A word counts wherever it stands: a tag name, an id, an attribute's name or value, or prose.
- **`frisket`** reads each file by its language and counts a word only in its role: a tag name is an element, a `class` value holds classes, an attribute name is an attribute, as [Finding classes](finding-classes.md) describes. The value of an attribute that may hold classes, such as `class`, a `data-` attribute, or a component's `enter-active-class`, holds classes, and the value of one HTML defines otherwise, such as `role`, `href`, or `type`, holds none. An attribute selector's value is never required, since a script can change it.

So PurgeCSS keeps more where a class shares its name with a tag, an id, or an attribute, and `frisket` keeps more where a stylesheet matches an attribute's value.

## What each breaks

Nine small projects, each written the way one stack writes classes, with the HTML its pages render in each state they reach: a menu while it opens and while it closes, a modal open, a table as the browser builds it. A rule is needed when one of its selectors matches an element of those pages, and lost when the trimmed stylesheet no longer holds that selector. Each cell gives the needed selectors lost, out of those the pages need, and the size of the output, minified by Lightning CSS for both. Both tools run with the setup their documentation gives, PurgeCSS with its default extractor, and the Bootstrap case gives both the names of the [Bootstrap](frameworks/bootstrap.md) page, as `keep` and as `safelist`.

| Stack                                                                      | `frisket`                   | PurgeCSS                    |
| -------------------------------------------------------------------------- | --------------------------- | --------------------------- |
| Vue's `<Transition>`, by its classes and by its name                       | 0 of 25 lost, 790 bytes     | 13 of 25 lost, 434 bytes    |
| React Transition Group's `<CSSTransition classNames>`                      | 0 of 5 lost, 279 bytes      | 4 of 5 lost, 37 bytes       |
| A table written without `<tbody>`                                          | 0 of 4 lost, 156 bytes      | 3 of 4 lost, 31 bytes       |
| Headless UI's `<Transition enterFrom>` in React                            | 0 of 11 lost, 406 bytes     | 0 of 11 lost, 405 bytes     |
| Alpine's `x-transition` and `:class`                                       | 0 of 13 lost, 477 bytes     | 0 of 13 lost, 476 bytes     |
| Livewire's `wire:loading.class` and Blade's `@class`                       | 0 of 6 lost, 194 bytes      | 0 of 6 lost, 193 bytes      |
| `clsx` with shorthand keys, in React                                       | 0 of 7 lost, 243 bytes      | 0 of 7 lost, 242 bytes      |
| Bootstrap 5.3.9 and its script, with the `keep` list of the Bootstrap page | 0 of 137 lost, 24,832 bytes | 0 of 137 lost, 31,746 bytes |
| Bulma 1.0.4 and the script of its documentation                            | 0 of 76 lost, 21,008 bytes  | 0 of 76 lost, 142,871 bytes |

- **Vue's named transitions.** `<Transition name="fade">` makes Vue add `fade-enter-active`, `fade-leave-to`, and four more while an element enters or leaves, and `v-enter-active` and the rest with no name. No file writes those names, so PurgeCSS drops the rules, and the element appears and vanishes at once. `frisket` reads the name and keeps them. Both keep the classes written in `enter-active-class` and its siblings.
- **React Transition Group.** `<CSSTransition classNames="alert">` adds `alert-enter`, `alert-enter-active`, `alert-exit`, and `alert-exit-active`; PurgeCSS keeps only `.alert`.
- **A table without `<tbody>`.** The browser adds `<tbody>` around rows written straight in a `<table>`, and `<colgroup>` around a `<col>`, so `tbody tr:nth-child(odd)` stripes them. PurgeCSS finds no `tbody` in the file and drops the rule.

Where neither loses anything, the sizes differ by a byte or two, but for Bootstrap and Bulma: there `frisket` also drops the custom properties, keyframes, and fonts no rule that stays reads, as [`dropUnreferenced`](configuration.md#dropunreferenced) does by default, which PurgeCSS keeps unless its `variables`, `keyframes`, and `fontFace` options are on. Where PurgeCSS is smaller, it is smaller by the rules the pages needed. The Bootstrap case caught us too: it found one name missing from the Bootstrap page's list, `h3`, which the popover's header is; the page now lists it.

The projects are in [`fixtures/breakage`](https://github.com/codenhub/codenhub/tree/main/packages/frisket/fixtures/breakage), and every change to `frisket` runs them as tests that fail when it loses a needed rule. `node src/breakage/compare.ts`, run in `packages/frisket` of the repository, prints this table.

## Bootstrap

A page with a navbar, a dropdown, a modal, a collapse, a tooltip, a popover, an offcanvas, a toast, a carousel, two headings, and a disabled button, against the full `bootstrap.css`, 280,620 bytes.

| What                                                                 | `frisket`    | PurgeCSS     | Why                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Output size                                                          | 28,124 bytes | 29,007 bytes |                                                                                                                                                               |
| `.h1`, `.h5`                                                         | dropped      | kept         | The page has `<h1>` and `<h5>` tags and no class `h1` or `h5`. Both keep `h1` and `h5`, the elements.                                                         |
| `.btn.disabled`, `.nav-link.disabled`, `.dropdown-item.disabled`     | dropped      | kept         | The page has a `disabled` attribute and no class `disabled`.                                                                                                  |
| `.nav`                                                               | dropped      | kept         | The page has a `<nav>` tag and no class `nav`.                                                                                                                |
| `.alert`                                                             | dropped      | kept         | The page has `role="alert"` and no class `alert`.                                                                                                             |
| `.tooltip`, `.popover`                                               | kept         | kept         | Both read `data-bs-toggle="tooltip"` as a possible class. Bootstrap does add these classes at runtime, so the page needs them, though neither tool knows why. |
| `[type=submit]`, `[type=reset]`, `[type=search]`, and three variants | kept         | dropped      | The page has a `type` attribute, only ever `button`. `frisket` never requires an attribute's value.                                                           |
| `.dropdown-menu.show`, `.modal-backdrop`                             | dropped      | dropped      | Bootstrap's script adds `show` and `modal-backdrop`; no file names them. Both need them listed, or the dropdown never opens.                                  |

Every other selector was the same in both outputs. The runtime classes in the last row are the ones the [Bootstrap](frameworks/bootstrap.md) page lists, for `keep` in `frisket` and the same names in PurgeCSS's `safelist`.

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
| Output size                                                                    | 156,017 bytes                          | 156,037 bytes                                       |
| Output size, dropping unused custom properties, `@keyframes`, and `@font-face` | 24,539 bytes, `dropUnreferenced: true` | 24,597 bytes, `--variables --keyframes --font-face` |
| Selectors only one of them kept                                                | none                                   | `dd`, from the id `dd-menu`                         |

Most of what stays without the second row is Bulma's custom properties: it declares hundreds on `:root`, and both tools keep every one unless told to drop those nothing reads.

## Time

Each command run 15 times, alternating between the two, counting the whole process from start to exit, Node.js's own start included. The figures are one machine's; the ratio is what carries over.

| Stylesheet | `frisket`, median and range | PurgeCSS, median and range |
| ---------- | --------------------------- | -------------------------- |
| Bootstrap  | 129 ms, 127 to 148          | 290 ms, 285 to 312         |
| Bulma      | 171 ms, 168 to 191          | 345 ms, 340 to 351         |

`frisket` took about half the time on both. A second session, run from the inputs below in a fresh folder, gave medians of 142 and 340 ms for Bootstrap and 182 and 357 ms for Bulma: single figures move by a tenth between sessions, and the ratio stays.

## Where PurgeCSS is the better choice

A fair comparison owes the other side a section. This is PurgeCSS's:

- **It plugs into more tools.** PurgeCSS publishes plugins for PostCSS, webpack, Rollup, Gulp, Grunt, and Vue CLI, and from 9.1.0 its webpack plugin runs under Rspack and its Rollup plugin under Rolldown and Vite 8. `frisket` has a Vite plugin, a PostCSS plugin, and a command, and reaches webpack, Rspack, and Next.js through PostCSS, as [Build tools](build-tools/index.md) shows.
- **It trims CSS modules unlisted.** From 9.1.0, PurgeCSS keeps the classes of a CSS module that the code uses, when its PostCSS plugin runs after `postcss-modules`, as in Vite, or through its webpack plugin. `frisket` trims only the stylesheets you list, so a component's `.module.css` ships whole until `stylesheets` lists it, as `"./src/**/*.module.css"` does. A listed module is then judged by the files that import it, as [CSS modules](configuration.md#css-modules) describes.
- **It publishes extractors.** An extractor is a function you give PurgeCSS for a file type, and it publishes extractors for HTML, Pug, JSX, and TSX. `frisket` reads the languages [Finding classes](finding-classes.md) lists, and takes a reader of your own for any other through [`languages`](configuration.md#languages), but publishes none, so a Pug project writes its own, as [A language of your own](finding-classes.md#a-language-of-your-own) shows.
- **Its safelist does more.** PurgeCSS's `safelist` keeps any selector a pattern matches anywhere in it (`greedy`), and `blocklist` removes selectors even when they are used. `frisket`'s `keep` takes names, patterns of names, braces that expand to names, as `.col-{1..12}`, and a name with ` *` after it, as `.prose *`, which keeps everything inside it much as PurgeCSS's `deep` does, as [Configuration](configuration.md#keep) describes. It leaves out the other two on purpose: a pattern over the whole selector keeps rules whose other names no file shows, and a blocklist removes rules a page uses.
- **It checks attribute values.** PurgeCSS drops `[type=submit]` when no file writes `submit`; `frisket` keeps it whenever a `type` attribute appears, on purpose, since a script can change the value.
- **It runs on older Node.js.** PurgeCSS 9.1.0 runs on Node.js 22 from 22.12 on, while `frisket` needs Node.js 24 or newer.
- **It is established.** PurgeCSS has been published since 2017 and is at its ninth major version; `frisket` is below 1.0, and its options can still change between minor versions.

## Other tools

UnCSS and DropCSS read the built pages to decide which rules stay. `frisket` trims from source files, then [`frisket check`](command.md#checking-the-built-pages) can test the removed selectors against the HTML your build wrote.

- **UnCSS** loads each page in jsdom and runs its scripts before it looks at the stylesheet, so it sees classes a script adds while the page loads, which neither PurgeCSS nor `frisket` can. Its own documentation notes that it cannot see what a script adds on a click, so a dropdown's `.show` still needs its `ignore` list. It needs the built pages or their URLs, so it runs after a build rather than inside one. Its latest release, 0.17.3, is from February 2020.
- **prunecss** is a newer trimmer written in Rust and run as a command. It reads files as lists of words, as PurgeCSS does, and takes PurgeCSS's options. It is below 1.0 and was not measured here.
- **DropCSS** takes HTML and CSS as strings and matches selectors against the HTML. Like `frisket check`, it runs no scripts.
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

and a `frisket.config.mjs` naming the stylesheet, as `css("./node_modules/bootstrap/dist/css/bootstrap.css")` for Bootstrap, and keeping every custom property, keyframes, and font, as PurgeCSS does by default:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  dropUnreferenced: false,
};
```

Each `frisket build` below passes `--no-scan`, so it reads only the files named, as PurgeCSS does.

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
npx frisket build --no-scan -c index.html -o frisket.css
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
npx frisket build --no-scan -c index.html -o frisket.css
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
npx frisket build --no-scan -c index.html -c app.js -o frisket.css
npx purgecss --css node_modules/bulma/css/bulma.css --content index.html app.js --output purgecss.css
```

For the second size, `frisket.config.mjs` sets `dropUnreferenced: true`, and PurgeCSS takes `--variables --keyframes --font-face`.

### Timing script

```js
// time.mjs: node time.mjs <runs> <stylesheet> <content>...
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [runs, sheet, ...content] = [Number(process.argv[2]), process.argv[3], ...process.argv.slice(4)];
// Both tools trim the same stylesheet: frisket reads it from a config, PurgeCSS from --css.
writeFileSync("time.config.mjs", `import { css } from "frisket";\nexport default { stylesheets: [css(${JSON.stringify(`./${sheet}`)})], dropUnreferenced: false };\n`);
const commands = {
  frisket: ["node_modules/frisket/dist/cli.js", "build", "--no-scan", "--config", "time.config.mjs", ...content.flatMap((file) => ["-c", file]), "-o", "frisket.css"],
  purgecss: ["node_modules/purgecss/bin/purgecss.js", "--css", sheet, "--content", ...content, "--output", "purgecss.css"],
};
const times = { frisket: [], purgecss: [] };

for (let run = 0; run < runs; run++) {
  for (const [name, args] of Object.entries(commands)) {
    const start = process.hrtime.bigint();

    if (spawnSync("node", args).status !== 0) throw new Error(`${name} failed`);
    times[name].push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
for (const [name, list] of Object.entries(times)) {
  list.sort((a, b) => a - b);
  console.log(`${name}: median ${list[Math.floor(list.length / 2)].toFixed(0)} ms, ${list[0].toFixed(0)} to ${list.at(-1).toFixed(0)}`);
}
```

```sh
node time.mjs 15 node_modules/bootstrap/dist/css/bootstrap.css index.html
node time.mjs 15 node_modules/bulma/css/bulma.css index.html app.js
```

## Next

[CSS frameworks](frameworks/index.md) has the `keep` lists that the Bootstrap row above asks for. [Build tools](build-tools/index.md) shows where `frisket` joins your build.

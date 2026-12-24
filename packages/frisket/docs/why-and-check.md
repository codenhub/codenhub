---
title: Why and check
description: Ask frisket why a rule stayed or went, and test what a trim removed against the HTML your site built, before a visitor finds the missing rule for you.
order: 5
---

# Why and check

A trimmer earns trust when it can explain itself. `frisket` comes with two commands for that. `frisket why` answers for one name or selector: which file showed it, and what happened to each rule that names it. `frisket check` tests every removed selector against the HTML your site built, and fails when one would have matched. This page runs both on the shop from [Getting started](getting-started.md), with its config of `keep: [".show"]`.

## `frisket why`

Ask about a class, with the same inputs you gave `build`. With a config file, that is the name alone:

```sh
npx frisket why .card-title
```

```text
.card-title found in templates/index.html:23
Claimed by node_modules/bootstrap/dist/css/bootstrap.css
node_modules/bootstrap/dist/css/bootstrap.css: .card-title kept
  .card-title from templates/index.html:23
```

The answer reads top to bottom:

1. **Where the name showed.** Up to three files, each with the line where it first shows the name, then how many more files did. Or the [`keep`](configuration.md#keep) entry that supplied it, or `not found`. A file counts only where it shows the name in that role, so `id="btn"` does not count for `.btn`. A file read with a reader of your own, through [`languages`](configuration.md#languages), is listed without a line, since a reader may fail on part of a file.
2. **Who claims it.** The stylesheet or preset that writes rules for the class.
3. **Each selector that names it**, `:not()` included, with what happened to it.

A selector that stayed reads `kept`, followed by each name it needed and where that came from:

- `kept by` and a preset's name, such as `kept by @codenhub/styles`, means the preset kept the class itself, as `@codenhub/styles` keeps the classes a script outside your project sets.
- A name after one that a `keep` entry such as `".prose *"` names shows that entry, such as `td from keep ".prose *"`.
- An element or attribute of your own stylesheet's rule that no file shows, in a project whose files render components, print markup from template code, or set HTML from a string, reads `kept, since the project renders markup frisket does not read, as <Link>, which may hold it`, as [Components and template output](finding-classes.md#components-and-template-output) explains.
- A rule a [keep comment](configuration.md#keeping-a-rule-from-its-stylesheet) kept shows that comment and its line instead, such as `kept by /* frisket keep */ at src/widgets.css:12`.
- A class of a [CSS module](configuration.md#css-modules) shows the files that import it and read the class, such as `.primary read in src/Button.jsx`. `(the whole object)` follows a file that uses the object in a way that keeps every class. The name's own lines start with `.primary read from src/Button.module.css in src/Button.jsx`.

A selector that went reads `dropped (missing .nav)`, with the names no file showed, as the [report](configuration.md#report) lists them, or `dropped (can never match)`, for a selector such as `.btn:not(.btn)`. A package's rule that lost only elements or attributes a component or template may render adds a line naming what may render them and the `keep` entries that bring it back. When removing the last unused property leaves a rule empty, `why` reports `dropped (dropUnreferenced emptied the rule)`. Its JSON `reason` gives the same explanation. The shop has no navigation links, so Bootstrap's `.nav` went:

```sh
npx frisket why .nav
```

```text
.nav not found
Claimed by node_modules/bootstrap/dist/css/bootstrap.css
node_modules/bootstrap/dist/css/bootstrap.css: .nav dropped (missing .nav)
```

The class the config keeps names its `keep` entry. The config file is a file of the project too, so it shows `.show` at its line. The answer is long, and its start is the part that matters:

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
...
node_modules/bootstrap/dist/css/bootstrap.css: .dropdown-menu.show kept
  .dropdown-menu from templates/index.html:14
  .show from frisket.config.mjs:4
node_modules/bootstrap/dist/css/bootstrap.css: .fade:not(.show) dropped (missing .fade)
...
```

### Asking about a selector

Write a name as a selector does. `table` asks about the element, `.table` the class, `"#main"` the id, and `"[data-state]"` the attribute. To ask about one selector, quote it, so the shell hands it over in one piece. The answer then prints only its rules:

```sh
npx frisket why ".navbar-nav .dropdown-menu"
```

```text
node_modules/bootstrap/dist/css/bootstrap.css: .navbar-nav .dropdown-menu dropped (missing .navbar-nav)
```

A whole selector matches with whitespace normalized. An attribute selector asks about its rules too, and shows that an attribute counts by its name, never its value:

```sh
npx frisket why "[type=button]"
```

```text
node_modules/bootstrap/dist/css/bootstrap.css: [type=button] kept
  [type] from templates/index.html:13
```

Escape punctuation as in CSS. Unescaped, `.md:flex` is the class `md` with a `:flex` pseudo-class, and `.btn:hover` asks about that whole selector. When a selector like that matches nothing, `why` prints how to ask about the class instead:

```text
No selector matches .md:flex. To ask about the class md:flex, write '.md\:flex'.
```

A bare word is the element. `nav` shows in the shop's template, but no stylesheet styles the element, so `why` points at the class:

```text
nav found in templates/index.html:9
nav appears in no stylesheet, as an element; .nav does, so ask about it, as in frisket why .nav.
```

### What it reads

`why` checks each stylesheet and the CSS each preset actually wrote, so it cannot show a rule a package never sent. It reads the same config, stylesheets, and content as `build`, including `--config`, extra `--content` globs, and a stylesheet named on the command line, such as `npx frisket why .dropdown-menu bootstrap.css --content "templates/**/*.html"`. It leaves the output out of the files it reads, as `build` does. It writes no file, even with `output` and `report` in the config, and ignores `--report` and `--no-minify`. Whatever the answer, it exits with `0`.

With a config file that exports [a list of configs](configuration.md#several-stylesheets), `why` answers for each config, under its label, each line indented:

```text
frisket.config.mjs, config 1:
  .b not found
  Claimed by src/site.css
  src/site.css: .b dropped (missing .b)
frisket.config.mjs, config 2:
  .b not found
  .b appears in no stylesheet.
```

## `frisket check`

`frisket check --pages "dist/**/*.html"` tests every selector the trim removed against the HTML your site built, and exits with `1` when one would match an element, so CI can stop the deploy. Install its two optional peers once:

```sh
npm install -D htmlparser2 css-select
```

Then, after your site has written its HTML, give `check` the same stylesheets, config, and `--content` entries as `build`, and the built pages separately. The shop's dropdown opens when Bootstrap's script adds `show` to its menu. No template names `show`, so without `keep` the trim drops `.dropdown-menu.show`, and the menu never appears. Here `dist/index.html` is the page as a visitor's browser holds it once the menu opens, with `class="dropdown-menu show"`. Without `keep` in the config:

```sh
npx frisket check node_modules/bootstrap/dist/css/bootstrap.css --pages "dist/**/*.html"
```

```text
.dropdown-menu.show (node_modules/bootstrap/dist/css/bootstrap.css) matches dist/index.html (1 page). Add to keep: [".show"]
Checked 1 page: 1 removed selector matches an element.
To keep every selector above, add to keep: [".show"]
```

It exits with `1`. With `keep: [".show"]` in the config, the same check passes and exits with `0`:

```text
Checked 1 page: 0 removed selectors match an element.
```

- **Each line names the first page and counts every page** that matches. A selector a stylesheet repeats, such as in each of its media queries, is listed once.
- **The last line gathers every name** the matches need into one `keep` list, to copy into the configuration when each match is one you want to keep.
- **Repeat `--pages`** for another folder, or name them in the config's [`pages`](configuration.md#pages), which take the place of `--pages` for it. Each glob must match a file.
- **Checked pages are excluded from the project scan and `content` automatically**, so generated markup cannot keep the rules `check` is meant to test. If a `content` entry matches only checked pages, `check` fails and names that entry.
- **It writes nothing.** `check` trims in memory, even with `output` and `report` in the config, and refuses `--output`, `--report`, `--watch`, and `--no-minify`.
- **With [a list of configs](configuration.md#several-stylesheets)**, `check` tests each config's removed selectors against its own `pages`, or against `--pages` when it names none. It prints each config's lines under its label, as `why` does, and exits with `1` if any config has a match.

`check` reads files, not URLs. For a site whose server renders each page, such as Django or Rails, save the pages you want checked first, such as with `curl -o dist/post.html http://localhost:8000/blog/post/`, and give `check` the folder you saved them in. For a page whose script adds a class, save the page after the script ran, such as from your browser's developer tools, or name the class in `keep` from the start.

### What it tests

`check` tests the selectors in [the report](configuration.md#report), with nesting resolved, and tests each only against the pages that name its classes. It accounts for the `tbody`, `colgroup` and `tr` elements a browser inserts around rows, columns and cells. It checks children, attribute values, `:not()`, `:has()`, `:nth-child()` and other structure, and form attributes such as `:disabled`.

It ignores what a page's HTML cannot settle: conditions such as `@media`, pseudo-elements, states a visitor can change, such as `:hover` and `:checked`, and pseudo-classes it does not know. It ignores them in the direction that lets the selector match, so `.note:not(:hover)` is checked as `.note`. A selector it cannot read counts as a match, and says why.

A match is a reason to look at the page. A clean check covers only the HTML you gave it: it runs no scripts, and cannot test a class a preset never wrote a rule for.

## `--json`

Give `why` or `check` `--json` and it writes its answer as one JSON document on standard output, with nothing else there, so a script can read it. Notices still go to standard error, and [the exit codes](command.md#exit-codes) are the same. A failure writes nothing to standard output. Every document names its command in `frisket`, and holds one entry in `configs` for each config, in order. `config` is the config's label when the file exports [a list of configs](configuration.md#several-stylesheets), such as `"frisket.config.mjs, config 1"`, and `null` otherwise. A field with nothing to say is `null` or an empty list, never left out.

`npx frisket check node_modules/bootstrap/dist/css/bootstrap.css --pages "dist/**/*.html" --json` writes, for the dropdown above:

```json
{
  "frisket": "check",
  "configs": [
    {
      "config": null,
      "summary": "Checked 1 page: 1 removed selector matches an element.",
      "pages": 1,
      "matches": [
        {
          "source": "node_modules/bootstrap/dist/css/bootstrap.css",
          "selector": ".dropdown-menu.show",
          "missing": [".show"],
          "pages": ["dist/index.html"],
          "reason": null
        }
      ],
      "keep": [".show"]
    }
  ]
}
```

- `matches` lists each removed selector that matches a page, with `source`, `selector`, and `missing` as [the report](configuration.md#report) writes them, and the `pages` it matches. A selector `check` cannot read has `pages: []`, and its `reason` says why; `reason` is `null` otherwise.
- `keep` gathers the names every match needs, as the text's last line does. `summary` is the text's summary line, and `pages` counts the pages checked.

`npx frisket why .btn --json` writes `"frisket": "why"`, the `query` as asked, and for each config:

```json
{
  "config": null,
  "name": {
    "name": ".btn",
    "foundIn": ["templates/index.html:13"],
    "moreFiles": 0,
    "keep": null,
    "readFrom": [],
    "always": null,
    "built": [],
    "claimedBy": ["node_modules/bootstrap/dist/css/bootstrap.css"],
    "descriptions": []
  },
  "selectors": [
    {
      "source": "node_modules/bootstrap/dist/css/bootstrap.css",
      "selector": ".btn",
      "kept": true,
      "keptBy": null,
      "names": [{ "name": ".btn", "reason": "from templates/index.html:13" }],
      "missing": [],
      "reason": null
    }
  ],
  "unmatched": null
}
```

- `name` says where the project shows the name: up to three files in `foundIn`, each as `file:line` when the line is known, and how many `moreFiles`; the `keep` entry that keeps it; for a class, the CSS modules it is `readFrom` with the files that read them, the files that `built` names it starts with, and the sources that `claimedBy` it with their `descriptions`; and `always`, why an element needs no file. It is `null` for a whole selector, such as `why ".nav .item"`.
- `selectors` lists each selector naming the query, with whether the build `kept` it. A kept selector gives the `frisket keep` comment that kept it in `keptBy`, and why each name is there in `names`; a dropped one lists the names no file shows in `missing`, empty when it can never match or the rule was emptied. `reason` gives `dropUnreferenced emptied the rule` in the latter case. For a package rule that lost only elements or attributes a component or template may render, it names what may render them and the `keep` entries that bring it back. Otherwise it is `null`.
- `unmatched` is what `why` says when no selector names the query, such as `"No selector matches .nav .item."`, and `null` otherwise.

## Next

[Troubleshooting](troubleshooting.md) has a fix for each thing `why` and `check` can turn up, from a `content` entry that matches nothing to a class a framework adds. For the command's other options, see [The command](command.md).

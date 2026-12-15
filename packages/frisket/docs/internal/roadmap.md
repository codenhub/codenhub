---
status: APPROVED
last_updated: 2026-12-14
scope: Where `frisket` is going, what its next release holds, and what it does not plan to do.
---

# Roadmap

## Purpose

`frisket` started as the build behind `@codenhub/styles` and `@codenhub/icons`, and is meant to stand on its own: a tool a project picks up for any stylesheet, whether or not it uses either package. It is meant to be the engine and nothing else: to trim, bundle, and generate CSS, so a project hands it its CSS without depending on Vite, PostCSS, or another tool for any of the three, as `@codenhub/styles` made Tailwind CSS an adapter rather than a dependency. Today it trims; this roadmap records that direction and the work that gets it there.

## Current Focus

**The CSS trimmer that does not break your pages, in every build a project runs; sources stay the advanced route.** `frisket` presents itself as a trimmer of its own, not as the build behind this repository's packages: a project with Bootstrap, Bulma, or a stylesheet of its own is the first user to serve, and the README, the package description, and the documentation overview lead with that user. What sets `frisket` apart there is that it does not break pages: it reads each file by its language, and it judges nesting, escaped class names, `:has()`, and selectors that can never match correctly, where the common trimmer, PurgeCSS, drops the rules of `.sm\:flex` and `.w-1\/2` with its default extractor and keeps a selector that can never match, such as `.btn:not(.btn)`. Being correct is not enough on its own: a project picks a trimmer that runs where it builds, with a command finished enough to use without a second tool, and with evidence it can check. So the gaps that keep a PurgeCSS user from moving are named below, and so are the build tools, the command, and the comparison that make the case.

Sources already generate CSS, as `@codenhub/styles` writes its utilities through one. Making that a generator engine, and `frisket` a CSS bundler of its own, are [planned](#planned) after 0.6.0.

0.6.0 carries all of the following, as [Versioning](../../../../docs/specs/packages-lifecycle.md#versioning) asks of planned work:

- **No codenhub-specific output.** The command stops writing the four-layer statement of [CSS packages](../../../../docs/specs/css-packages.md#one-order-stated-first) into every stylesheet: a project trimming Bootstrap never asked for it, and it fixes that project's layer order. The packages that need the statement already state it in their own CSS. The variants, `LAYERS`, and `LAYER_ORDER` leave the root export for the private `@codenhub/style-system`, and `splitVariant` and `sortKey` move into `@codenhub/styles`, the one package that sorts by them, and `writeCandidate` takes the variant table as an argument, so the root export holds nothing of this repository's CSS model.
- **`keep` by pattern.** A regular expression in `keep`, as `/^modal-/`, keeps every class it matches, for classes a third-party script adds at runtime, such as Bootstrap's `.collapsing` and `.modal-backdrop`.
- **Unused `@keyframes`, `@font-face`, and custom properties**, dropped when the project turns it on.
- **A report** of what a build removed and why, so "where did my rule go?" has an answer other than the troubleshooting page.
- **`frisket why`**, which answers for one name or selector both ways: where the files show it, and which of its rules stayed or went and why.
- **Starting from code and TypeScript**: `build()` to run a build from a script or another tool's plugin, returning the stylesheet with what it removed, `defineConfig()`, and `frisket.config.ts`, as [CSS build](../../../../docs/specs/css-build.md#build) designs.
- **A finished command**: `--watch` for a project with no bundler during development, and minifying with Lightning CSS when the project installs it, as [CSS build](../../../../docs/specs/css-build.md#the-command) designs.
- **Every common build tool**, each with a documentation page and a configuration tried with the version it names, as [CSS build → Build tools](../../../../docs/specs/css-build.md#build-tools) lists: Next.js, webpack and Rspack, Angular, and Parcel through PostCSS, which loads the config file when it is given no argument and answers `require()`; and Astro, SvelteKit, Nuxt, and the rest through Vite.
- **Trimming Bootstrap and Bulma without breaking them**: a documentation page per framework with the `keep` entries for the classes and attributes its scripts add at runtime, such as Bootstrap's `.show` and `.modal-backdrop`, without which a trimmed modal never opens.
- **A comparison page**, with its cases as test fixtures: what `frisket` and PurgeCSS each keep and drop from the same stylesheets and files, and how long each takes, so the claim that `frisket` keeps what a page needs can be checked.
- **Leading with the trimmer**: the README, the package description, and the documentation overview start from a project trimming its own or a third party's stylesheet, and name `@codenhub/styles` and `@codenhub/icons` as sources among others.
- **Template code read wherever it stands**: a WordPress `<?php checked($on); ?>` or a Blade `@class([...])` inside a tag no longer hides the classes after it, and the languages `frisket` reads are one table, so a new one is an entry and a test page rather than a reader of its own ([#960](https://github.com/codenhub/codenhub/issues/960)).
- **A command with no config**: `frisket build bootstrap.css -c "templates/**/*.html" -o app.css`, each stylesheet named on the command line trimmed as `css(file)` would be, for the first try and the one-off trim.
- **The source-author helpers apart**: the tree, the tree-shaker, `findClasses`, and the rule writers move to `frisket/source`, so the root export holds only what a project's configuration and scripts use.
- **A build from text in memory**: `build()` taking files and stylesheets as text, for a tool or a test that has no files on disk to point it at.
- **Class names read whole**: a class whose name holds brackets, parentheses, `!`, `@`, or a letter outside ASCII, as `.w-[10px]` or `.café`, is found where it stands rather than split into words that miss it ([#969](https://github.com/codenhub/codenhub/issues/969)).
- **More template languages read by role**: EJS, Jinja, Razor, Mustache, JSP, Go templates, HEEx, and EEx.
- **Choosing how a file is read**: a `languages` option that reads an ending as a built-in language, as `".tpl": "HTML"`, or with a reader the project writes, as one for Pug.
- **`keep` that names many classes at once**: brace expansion, as `.btn-{primary,secondary}` and `.col-{1..12}`, and everything inside an element, as `.prose *`, for the content a CMS writes.
- **Choosing which kinds `dropUnreferenced` drops**, as `dropUnreferenced: ["keyframes", "font-face"]`, beside `true`. The same option takes the list, so no config breaks, and there is no `"all"`: `true` already means it, and an `"all"` that grows with each kind `frisket` learns, as `@counter-style` or `@position-try`, would drop CSS a project never chose on an upgrade.
- **Why a rule was kept or removed**: `frisket why <name or selector>` shows, for each name, the files that showed it, or the `keep` entry or source that claimed it, and for each rule whether it stayed and which names it lacked. A stylesheet larger than expected is a more common question than a missing rule, and the report answers only the second.
- **A check against built pages**: `frisket check --pages <glob>` reports each removed selector an element of the built pages matches, for a project that builds HTML, as a static site or rendered templates. It tests the trim rather than choosing rules, so the dev server and the plugins still trim before any page exists, and it catches what reading source files misses: a component inside `node_modules`, a CMS's HTML, a class a script builds. It loads an HTML parser and a selector matcher as optional peers, which [Trimming CSS](../../../../docs/specs/css-trim.md#what-a-file-shows) rejects for reading files and accepts for checking alone.
- **The PostCSS plugin trims the stylesheet it is given** when that file is listed as `css(file)`, not only the stylesheets it imports, so a Next.js or webpack project lists its own CSS as it lists a framework's.
- **Source maps from the plugins** that point at the lines a project wrote, in Vite's dev server and in PostCSS.
- **Readable output when not minifying**: one declaration per line, no gaps where rules were dropped, and a notice when a stylesheet leaves a block unclosed.
- **A benchmark of what each trimmer breaks**, with its cases as test fixtures: projects written the way each common stack writes classes, as Vue's `<Transition enter-active-class>` and `<Transition name>`, React Transition Group's `<CSSTransition classNames>`, Headless UI's `enterFrom`, Alpine's `x-transition`, Livewire, `clsx` with shorthand keys, a table without `<tbody>`, and Bootstrap's and Bulma's scripts, each with the HTML its pages render. For `frisket` and PurgeCSS it counts the removed rules an element of those pages matches, and the bytes each keeps, and the comparison page publishes both. "Does not break your pages" is the claim `frisket` leads with, and a count makes it checkable: the readers dropped the classes of each of those stacks until a review in December 2026 found them by hand, and a fixture fails on the next such loss. The fixtures are in `fixtures/breakage`, and `src/breakage/compare.ts` prints the comparison page's table.
- **A warning for class names built at runtime**: a build that drops the rules of classes a file may build, as `` `btn-${size}` ``, names the file, the classes, and the `keep` entry that brings them back, as [Trimming CSS](../../../../docs/specs/css-trim.md#names-built-at-runtime) designs.
- **A stylesheet listed by its path**: `sources: ["./src/app.css"]` reads as `css("./src/app.css")`, so a config that only trims stylesheets imports nothing.
- **What a build saved**: the command prints, and the Vite plugin logs after a build, how much of each stylesheet the trim kept, as `src/site.css: kept 5210 of 48900 bytes, 89% trimmed`.
- **A quick start in one command**: the README and the documentation overview open with `frisket build` on Bootstrap with no config, and what it prints.
- **An Angular page** among the build tools, through the PostCSS plugin.
- **Keeping a rule from its stylesheet**: `/* frisket keep */` before a rule, or `start` and `end` comments around several, for a rule only a script uses, kept where its reason is written, as [Trimming CSS](../../../../docs/specs/css-trim.md#keeping-a-rule-from-its-stylesheet) settles.
- **CSS modules judged by their importers**: `sources: ["src/**/*.module.css"]` lists every module, and each keeps the classes the files importing it read from it, as `styles.primary`. PurgeCSS 9.1 trims modules this way, and judging them by the whole project keeps one component's `ghost` for another's. [Trimming CSS](../../../../docs/specs/css-trim.md#css-modules) settles it.
- **`frisket/browser`**: `build()` from text, with no Node.js, for a playground, as [CSS build](../../../../docs/specs/css-build.md#in-the-browser) settles. The playground page itself follows the release.
- **Catching what a script adds, in `vite dev`**: when an element of the page matches a selector the trim removed, as Bootstrap's `.dropdown-menu.show` once the dropdown opens, the terminal names the selector and the `keep` entry that brings it back, on by default and off with `frisket(config, { guard: false })`, as [CSS build](../../../../docs/specs/css-build.md#catching-what-a-script-adds) settles. A trimmer that reads files cannot see a class a script adds, and until now the first sign was a broken page.
- **`@compose` from a plain stylesheet**: a class in a `css(file)` stylesheet composes the rules of a class from another stylesheet listed in `sources`, as [Composing classes](../../../../docs/specs/css-compose.md#a-plain-stylesheet) settles.
- **PostCSS 8.1 as the floor** of the PostCSS plugin, which does nothing on 8.0 ([#972](https://github.com/codenhub/codenhub/issues/972)).

## Toward 1.0

1.0 makes the trimmer stable: the configuration, the command and its options, the Vite and PostCSS plugins and how they deliver CSS, and `build()`. A project that only trims stylesheets then upgrades within a major without reading the changelog for breaks.

`frisket/source` stays experimental after 1.0: the `Source` interface and the helpers can change in a minor release, and a package that writes a source caps its peer range at the next minor. Rejected: holding 1.0 until the source interface is settled, which ties the trimmer's stability to generator work that no project outside this repository has asked for; and stabilizing both together, which would freeze an interface only two packages, both in this repository, have written against.

## Planned

Both follow from `frisket` being the engine alone, which applies to it the stance the project holds for every package, to depend on as few other tools as it can ([Few dependencies](../../../../docs/guidelines/code.md#few-dependencies)), and that `@codenhub/styles` and `@codenhub/icons` already hold toward Tailwind CSS ([repository roadmap](../../../../docs/roadmap.md)). Neither ships in 0.6.0, by the maintainer's decision of 2026-12-15: each widens `frisket` from a trimmer into an engine, while 0.6.0 finishes the trimmer, so each is planned after that release rather than held for it.

- **A standalone CSS bundler.** An easy bundling step for CSS that works alone, from the command, or inside another tool, so a project hands `frisket` its CSS and nothing else, with no Vite, PostCSS, or other tool to install. Today the command trims and joins its sources but leaves each `@import` for a bundler to follow, and each plugin needs its tool. Roughly a week of work for the command.
- **The generator as an engine.** The generator the `Source` protocol already carries, through which `@codenhub/styles` writes its utilities, becomes an engine of its own: `@codenhub/styles` is its preset, and Tailwind CSS stays a preset too. Rejected before: keeping a generator engine, as UnoCSS is, out of scope, because it needs an ecosystem of sources and presets that no project outside this repository has written, and every preset is an interface to keep across releases. That decision weighed the engine as a product to win outside users with; it did not weigh the project's stance of not depending on other tools, which now applies to `frisket` as it does to the CSS packages: without an engine of its own, a project that generates its CSS depends on another tool to do it. The presets the engine starts with are the two the repository already keeps.

## Not Planned

- **A Node.js floor below the `.node-floor` line.** [Node.js support](../../../../docs/specs/packages-lifecycle.md#nodejs-support) rejects the oldest maintained LTS as a floor, for a second CI runtime in every run, and Node.js 22 reaches its end of life in April 2027.
- **Lightning CSS as a dependency**, which [CSS build](../../../../docs/specs/css-build.md#minifying) rejects for a native binary in every install.
- **A plugin of its own for webpack, Rollup, or another build tool.** The Vite and PostCSS plugins reach every tool [CSS build → Build tools](../../../../docs/specs/css-build.md#build-tools) lists, and `build()` lets a tool's own plugin call `frisket`; each plugin of its own is one more surface to test against every release of its tool, for no project it serves that those two do not.
- **Presets of `keep` entries**, as `keep: presets.bootstrap`. A preset is an export to keep in step with every release of the framework it names, and the framework pages, with brace expansion and `.prose *`, already give a project the entries in a few lines it can read and change.
- **Trimming every stylesheet the PostCSS plugin is given**, as PurgeCSS's PostCSS plugin does. It trims CSS a project never chose to trim, such as a widget's stylesheet whose classes a script adds, while listing a stylesheet as `css(file)` costs one line.
- **A blocklist**, as PurgeCSS's `blocklist`, that removes rules whose classes a file shows. It breaks the page that uses them, the one failure `frisket` is built to avoid, and a class a project wants gone is removed from its files instead.

## References

- [CSS build](../../../../docs/specs/css-build.md), [Trimming CSS](../../../../docs/specs/css-trim.md), [Composing classes](../../../../docs/specs/css-compose.md), and [CSS packages](../../../../docs/specs/css-packages.md) own the design.
- [Architecture](architecture.md) maps the code to them.

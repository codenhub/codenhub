---
status: APPROVED
last_updated: 2026-12-16
scope: Where `frisket` is going, what its next release holds, and what it does not plan to do.
---

# Roadmap

## Purpose

`frisket` started as the build behind `@codenhub/styles` and `@codenhub/icons`, and is meant to stand on its own: a tool a project picks up for any stylesheet, whether or not it uses either package. It is meant to be the engine and nothing else: to trim, bundle, and generate CSS, so a project hands it its CSS without depending on Vite, PostCSS, or another tool for any of the three, as `@codenhub/styles` made Tailwind CSS an adapter rather than a dependency. Today it trims; this roadmap records that direction and the work that gets it there.

## Current Focus

**The CSS trimmer that does not break your pages, in every build a project runs; sources stay the advanced route.** `frisket` presents itself as a trimmer of its own, not as the build behind this repository's packages: a project with Bootstrap, Bulma, or a stylesheet of its own is the first user to serve, and the README, the package description, and the documentation overview lead with that user. What sets `frisket` apart there is that it does not break pages: it reads each file by its language, and it judges nesting, escaped class names, `:has()`, and selectors that can never match correctly, where the common trimmer, PurgeCSS, drops the rules of `.sm\:flex` and `.w-1\/2` with its default extractor and keeps a selector that can never match, such as `.btn:not(.btn)`. Being correct is not enough on its own: a project picks a trimmer that runs where it builds, with a command finished enough to use without a second tool, and with evidence it can check, which the build tool pages, the command, and the comparison with PurgeCSS give.

0.8 widens `frisket` toward the rest of its purpose and closes what the trimmer still leaves a project to work around. The command bundles: it follows every `@import`, copies the files a stylesheet's `url()` names, puts a package's CSS where a stylesheet imports it, and finds the stylesheets a page links. The Vite and PostCSS plugins trim a stylesheet compiled from Sass, Less, or Stylus. `@compose` takes a variant, the classes of the stylesheet that composes, and a selector that needs two of the classes. The generator follows, as [Planned](#planned) records.

## Toward 1.0

1.0 makes the trimmer stable: the configuration, the command and its options, the Vite and PostCSS plugins and how they deliver CSS, and `build()`. A project that only trims stylesheets then upgrades within a major without reading the changelog for breaks.

`frisket/source` stays experimental after 1.0: the `Source` interface and the helpers can change in a minor release, and a package that writes a source caps its peer range at the next minor. The root exports the types `Source` and `Delivery` too, for a configuration's types, and they carry the same status there: the generator engine will change them. Rejected: holding 1.0 until the source interface is settled, which ties the trimmer's stability to generator work that no project outside this repository has asked for; and stabilizing both together, which would freeze an interface only two packages, both in this repository, have written against.

## Planned

The bundler and the generator follow from `frisket` being the engine alone, which applies to it the stance the project holds for every package, to depend on as few other tools as it can ([Few dependencies](../../../../docs/guidelines/code.md#few-dependencies)), and that `@codenhub/styles` and `@codenhub/icons` already hold toward Tailwind CSS ([repository roadmap](../../../../docs/roadmap.md)). The bundler, and the stylesheets found from a page's links that follow it, ship in 0.8. The generator does not, by the maintainer's decision of 2026-12-16: it widens `frisket` from a tool that trims and bundles a project's CSS into an engine that writes it, whose presets are interfaces to keep across releases, and it builds on the bundler, so it is planned after the release that ships the bundler rather than held with it.

- **A standalone CSS bundler.** An easy bundling step for CSS that works alone, from the command, or inside another tool, so a project hands `frisket` its CSS and nothing else, with no Vite, PostCSS, or other tool to install. Today the command trims and joins its sources but leaves each `@import` it does not replace for a bundler to follow, and each plugin needs its tool. Bundling is asked for, with `bundle: true` or `--bundle`, and it comes with defaults that make a config optional: with no `sources`, a project's own stylesheets are trimmed, and with no `content`, the command reads the project as the plugins do. [CSS build → Bundling](../../../../docs/specs/css-build.md#bundling) settles what the design must hold. Roughly a week of work for the command.
- **The generator as an engine.** The generator the `Source` protocol already carries, through which `@codenhub/styles` writes its utilities, becomes an engine of its own: `@codenhub/styles` is its preset, and Tailwind CSS stays a preset too. Rejected before: keeping a generator engine, as UnoCSS is, out of scope, because it needs an ecosystem of sources and presets that no project outside this repository has written, and every preset is an interface to keep across releases. That decision weighed the engine as a product to win outside users with; it did not weigh the project's stance of not depending on other tools, which now applies to `frisket` as it does to the CSS packages: without an engine of its own, a project that generates its CSS depends on another tool to do it. The presets the engine starts with are the two the repository already keeps. It builds on the bundler: a package that declares its source in its manifest is found through the project's own `@import` of it, so `@import "@codenhub/styles"` in a stylesheet is all the setup a project writes.
- **Stylesheets found from a page's links**, after the bundler: `frisket build -o dist` with no stylesheet named follows each `<link rel="stylesheet">` whose `href` is a written-out path to a file in the project, and stops asking for the stylesheet when it finds none, rather than guess. A template that builds the path at runtime, as Django's `{% static %}`, names no file, so naming the stylesheet stays the route that always works.

## Not Planned

- **A Node.js floor below the `.node-floor` line.** [Node.js support](../../../../docs/specs/packages-lifecycle.md#nodejs-support) rejects the oldest maintained LTS as a floor, for a second CI runtime in every run, and Node.js 22 reaches its end of life in April 2027.
- **Lightning CSS as a dependency**, which [CSS build](../../../../docs/specs/css-build.md#minifying) rejects for a native binary in every install.
- **A plugin of its own for webpack, Rollup, or another build tool.** The Vite and PostCSS plugins reach every tool [CSS build → Build tools](../../../../docs/specs/css-build.md#build-tools) lists, and `build()` lets a tool's own plugin call `frisket`; each plugin of its own is one more surface to test against every release of its tool, for no project it serves that those two do not.
- **Presets of `keep` entries**, as `keep: presets.bootstrap`. A preset is an export to keep in step with every release of the framework it names, and the framework pages, with brace expansion and `.prose *`, already give a project the entries in a few lines it can read and change.
- **Trimming every stylesheet the PostCSS plugin is given**, as PurgeCSS's PostCSS plugin does. It trims CSS a project never chose to trim, such as a widget's stylesheet whose classes a script adds, while listing a stylesheet as `css(file)` costs one line.
- **A blocklist**, as PurgeCSS's `blocklist`, that removes rules whose classes a file shows. It breaks the page that uses them, the one failure `frisket` is built to avoid, and a class a project wants gone is removed from its files instead.
- **Dropping a rule for an attribute value no file writes**, as PurgeCSS drops `[type=submit]` when no file writes `submit`. A script can set the value, so the rule stays whenever the attribute appears, as [Compared with PurgeCSS](../comparison.md) says.
- **Extracting critical CSS**, the rules a page needs before it first paints, as Beasties does. That is a judgment about one rendered page at one viewport, which takes a browser, while `frisket` judges what any page of the project can use from its files; a project that wants both runs Beasties on what `frisket` wrote.
- **Trimming CSS written in a script or in a component's `<style>` block.** A component's own styles target what it renders, so they hold little to trim, and listing a stylesheet is how a project chooses what is trimmed, which a block inside a component file cannot be.
- **Reading standard input or writing standard output.** The path of the output decides how each relative `url()` is rewritten, so the command writes a file it is named, and `--output -` fails saying so.
- **An `init` command** that writes a config file. The config a project starts with is the three keys the README shows, and [CSS build](../../../../docs/specs/css-build.md#out-of-scope) keeps each command but `build`, `why`, and `check` waiting for a project that needs it.
- **A config file in JSON or another format, or a key in `package.json`.** A config holds `css()` calls, package sources, and patterns, which JSON cannot write, and where a tool passes a plugin's options as JSON, as Next.js and Angular do, the PostCSS plugin loads the config file itself.
- **Source maps for the command's output.** Its rules are the sources' own, in their order, so a rule seen in the browser is found in its source by its selector, and `--no-minify` writes them readable; the plugins pass source maps through Vite and PostCSS.
- **`check` fetching pages from a URL or a sitemap.** It reads the pages a build writes to disk; fetching them brings a network client, signing in, and pages a script renders, which a test in a browser covers better.
- **A folder of its own for the PostCSS plugin to read**, for a workspace with several apps under one root. A `!` entry in `content`, as `"!projects/admin/**"`, leaves another app's files out, so the option would be a second way to say the same thing.
- **Catching what a script adds outside Vite.** [CSS build](../../../../docs/specs/css-build.md#catching-what-a-script-adds) rejects a guard for the PostCSS plugin and the command's `--watch`, which have no channel to a page; a project on them runs `check` on its built pages.

## References

- [CSS build](../../../../docs/specs/css-build.md), [Trimming CSS](../../../../docs/specs/css-trim.md), [Composing classes](../../../../docs/specs/css-compose.md), and [CSS packages](../../../../docs/specs/css-packages.md) own the design.
- [Architecture](architecture.md) maps the code to them.

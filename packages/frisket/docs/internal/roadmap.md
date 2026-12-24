---
status: APPROVED
last_updated: 2026-12-24
scope: Where `frisket` is going, what its next release holds, and what it does not plan to do.
---

# Roadmap

## Purpose

`frisket` started as the build behind `@codenhub/styles` and `@codenhub/icons`, and is meant to stand on its own: a tool a project picks up for any stylesheet, whether or not it uses either package. It is meant to be the engine and nothing else: to trim, bundle, and generate CSS, so a project hands it its CSS without depending on Vite, PostCSS, or another tool for any of the three, as `@codenhub/styles` made Tailwind CSS an adapter rather than a dependency. Today it trims; this roadmap records that direction and the work that gets it there.

## Current Focus

**0.8 finished the foundation: one engine that trims, bundles, and generates, as hard to break as it is today and about as fast as PurgeCSS: faster on 200 pages and 1.12 to 1.20 times as long on 2,000 on Windows, and 0.80 to 1.10 times on Linux since 0.8.1, as [Time](../comparison.md#time) measures.** The maintainer's decisions of 2026-12-20, after a review against PurgeCSS, Tailwind CSS v4, UnoCSS, and Lightning CSS, held 0.8.0, released 2026-12-22, for all of it:

- **One engine.** The command, `build()`, `frisket/browser`, and both plugins run one pipeline in `src/core/` and only read, write, and deliver; a test matrix holds every route to the same CSS and report. Until now the trim was written out once per route, and the routes drifted.
- **Reading a file once.** Each reader records every candidate a file shows, cached per file and independent of the sources, so an edit to a stylesheet rereads nothing, `--watch` is incremental, and `why` has its lines without reading again. With 2,000 files, 0.8.0 as first prepared took 1.4 s where PurgeCSS took 0.5 s.
- **A CSS tree with positions.** A tokenizer that follows CSS Syntax Level 3 feeds a lossless tree whose nodes keep their spans and whose selectors are parsed once, so nested rules are judged without writing their parents in, and one printer writes the text and its source map.
- **The configuration says what it holds.** `stylesheets` lists the stylesheets to trim and `presets` the generators, in place of `sources`; `content` adds to the project's files on every route, and `scan: false` reads `content` alone; `dropUnreferenced` is on unless set to `false`.
- **The generator engine.** Rules, variants, theme tokens, sort keys, and layers move into `frisket`; `@codenhub/styles` and `@codenhub/icons` become its presets and write the bytes they wrote. Arbitrary values are parsed and validated by the engine and stay off for a rule that does not opt in. A preset can describe a class, suggest names, and give a sort key, for editor tooling built later. `@compose` takes every class a preset writes.
- **A playground** on `frisket/browser` shows what a trim keeps and why. It is served by the demo site, linked from the documentation; now that 0.8.0 is released, its build can be copied into the documentation site, which serves each package's newest release and would have run 0.8 beside 0.7's pages before; decided 2026-12-21.
- **The documentation follows the product**: a front page that says who it is for, getting started per route, one page on how a rule is judged, and a configuration reference that opens with its keys, each section giving its short answer before its details.

The maintainer's decisions of 2026-12-21, after an audit of the package against the same tools, added to 0.8.0:

- **A rule a component library renders the element for stays.** A project with component files, such as `<Link>` rendering `<a>`, keeps the element and attribute rules of its own stylesheets, which are written for what those components render, and a package's stylesheet that loses such a rule says so in a notice. Before it, `a { color: inherit }` in a Next.js project's `globals.css` went with no notice, since `node_modules` is never read.
- **Stacked variants in presets**, as `md:hover:mt-4`, outermost first as Tailwind CSS reads them, and in `@compose`. The rejection it reverses weighed only this repository's packages, which could not write a stacked variant while the engine refused it, and not a preset written outside it.
- **A preset in the configuration**: a preset's `delivery` is optional, so a project adds a rule of its own as `presets: [{ name: "app", rules: [...] }]`, written with the first stylesheet.
- **`calc()` in an arbitrary value** gets spaces around `+` and `-`, as Tailwind CSS writes them, so `w-[calc(100%-1rem)]` writes valid CSS.
- **`@compose` takes a class whose rule reads a theme value**, writing the theme values it reads, as the generator engine above promises every class.
- **Relative paths start at the config file's folder**, or at Vite's root or `cwd` with no file, on every route, where `stylesheets` started at the working directory and `content` at Vite's root.
- **`frisket/source` is `frisket/preset`**, and messages name presets and stylesheets, not sources.
- **The command takes no `-c`**: `--content` is spelled out, since `-c` names the config file in Vite, ESLint, and `postcss-cli`.
- **`build()` given `files` reads only those**, unless `scan: true`, so a script or test is not judged by the files around it.
- **`check` exits 2 on a usage or configuration error**, and 1 only when a removed selector matches a page; **`why` and `check` take `--json`**.
- **Source maps for the command's output**, with `sourceMap`, off by default, since a bundle, `@compose`, and presets mean a rule is no longer found by its selector in one source.
- **One file reader** for the command and the plugins, whose reads `why` uses too, and a codebase split by responsibility: configuration checking, `keep` patterns, and the command's parts in modules of their own.
- **Readers that stay linear** on code nested without end, held by property tests beside a round-trip test of random CSS, and the timing scripts checked in.

## Toward 1.0

1.0 makes the trimmer stable: the configuration, the command and its options, the Vite and PostCSS plugins and how they deliver CSS, and `build()`. A project that only trims stylesheets then upgrades within a major without reading the changelog for breaks.

The `Preset` contract and `frisket/preset` stay experimental after 1.0: the preset's types, exported from the root with `Delivery`, and the helpers can change in a minor release, and a package that writes a preset caps its peer range at the next minor. 1.0 stops reading a source written for 0.7, which 0.8 still reads beside presets. Rejected: holding 1.0 until the preset contract is settled, which ties the trimmer's stability to generator work that no project outside this repository has asked for; and stabilizing both together, which would freeze an interface only two packages, both in this repository, have written against.

1.0 is released once each of these holds, decided 2026-12-22:

- The losses the audit of that day found are fixed in a release: [0.8.1](../changelog/0.8.1.md) holds them.
- One real project outside this repository ships a stylesheet `frisket` trims, since every consumer so far is a site of this repository, written by the people who wrote the trimmer. A project of the maintainer's own does not count, wherever it is kept, for the same reason, decided 2026-12-23.
- `--watch` is checked on Linux, where Node.js watches folders another way than on Windows and macOS ([#1141](https://github.com/codenhub/codenhub/issues/1141)): tests on real folders, which CI runs there, cover a deleted folder and one the user may not read.

## Planned

Nothing beyond 0.8 is planned yet; [Current Focus](#current-focus) holds the generator, which the maintainer's decision of 2026-12-16 had planned after 0.8 for its presets being interfaces to keep across releases. That decision did not weigh that `frisket/preset` stays experimental after 1.0, as [Toward 1.0](#toward-10) settles, so a preset's interface can still change in a minor release.

## Not Planned

- **A Node.js floor below the `.node-floor` line.** [Node.js support](../../../../docs/specs/packages-lifecycle.md#nodejs-support) rejects the oldest maintained LTS as a floor, for a second CI runtime in every run, and Node.js 22 reaches its end of life in April 2027.
- **Lightning CSS as a dependency**, which [Design](design.md#minifying) rejects for a native binary in every install.
- **A plugin of its own for webpack, Rollup, or another build tool.** The Vite and PostCSS plugins reach every tool [Design → Build tools](design.md#build-tools) lists, and `build()` lets a tool's own plugin call `frisket`; each plugin of its own is one more surface to test against every release of its tool, for no project it serves that those two do not.
- **A framework's `keep` list as an export**, as `keep: frameworks.bootstrap`. Such a list is an export to keep in step with every release of the framework it names, and the framework pages, with brace expansion and `.prose *`, already give a project the entries in a few lines it can read and change. The few classes `frisket` keeps by itself, as [Design](design.md#classes-a-framework-adds) lists, need no entry in a configuration, since each list there is a few names, and a stale one costs a few bytes at worst.
- **Finding a preset through a stylesheet's `@import`**, as `@import "@codenhub/styles"` alone setting up its generator. A preset is JavaScript, so the import of a stylesheet would run a package's code at build time, which no CSS dependency can do today; the configuration lists a preset in one line, as `presets: [styles()]`. Decided 2026-12-20; the plan of 2026-12-16 did not weigh running code from an import.
- **Reporting a class no stylesheet defines**, as a typo check. A class a script reads as a hook, never styled, would flood it, and a lint rule in an editor answers the typo where it is written.
- **Nesting the command's keys**, as `build: { output, bundle }`. One config file serves every route, and the plugins leave `output`, `bundle`, and `pages` to the command, as they do today.
- **Trimming every stylesheet the PostCSS plugin is given**, as PurgeCSS's PostCSS plugin does. It trims CSS a project never chose to trim, such as a widget's stylesheet whose classes a script adds, while listing a stylesheet as `css(file)` costs one line.
- **A blocklist**, as PurgeCSS's `blocklist`, that removes rules whose classes a file shows. It breaks the page that uses them, the one failure `frisket` is built to avoid, and a class a project wants gone is removed from its files instead.
- **Dropping a rule for an attribute value no file writes**, as PurgeCSS drops `[type=submit]` when no file writes `submit`. A script can set the value, so the rule stays whenever the attribute appears, as [Compared with PurgeCSS](../comparison.md) says.
- **Extracting critical CSS**, the rules a page needs before it first paints, as Beasties does. That is a judgment about one rendered page at one viewport, which takes a browser, while `frisket` judges what any page of the project can use from its files; a project that wants both runs Beasties on what `frisket` wrote.
- **Trimming CSS written in a script or in a component's `<style>` block.** A component's own styles target what it renders, so they hold little to trim, and listing a stylesheet is how a project chooses what is trimmed, which a block inside a component file cannot be.
- **Reading standard input or writing standard output.** The path of the output decides how each relative `url()` is rewritten, so the command writes a file it is named, and `--output -` fails saying so.
- **An `init` command** that writes a config file. The config a project starts with is the three keys the README shows, and [CSS build](../../../../docs/specs/css-build.md#out-of-scope) keeps each command but `build`, `why`, and `check` waiting for a project that needs it.
- **A config file in JSON or another format, or a key in `package.json`.** A config holds `css()` calls, package sources, and patterns, which JSON cannot write, and where a tool passes a plugin's options as JSON, as Next.js and Angular do, the PostCSS plugin loads the config file itself.
- **An editor extension or language server**, and an inspector in Vite's DevTools, in 0.8. A preset's `describe` and `suggest` give one what it needs, and either is a package of its own, decided 2026-12-21 as no part of the foundation.
- **Safelist entries written in a stylesheet**, as Tailwind CSS's `@source inline()`. `/* frisket keep */` marks a rule in its stylesheet, and `keep` names the rest; decided 2026-12-21.
- **`check` fetching pages from a URL or a sitemap.** It reads the pages a build writes to disk; fetching them brings a network client, signing in, and pages a script renders, which a test in a browser covers better.
- **A folder of its own for the PostCSS plugin to read**, for a workspace with several apps under one root. A `!` entry in `content`, as `"!projects/admin/**"`, leaves another app's files out, so the option would be a second way to say the same thing.
- **Catching what a script adds outside Vite.** [Design](design.md#catching-what-a-script-adds) rejects a guard for the PostCSS plugin and the command's `--watch`, which have no channel to a page; a project on them runs `check` on its built pages.

## References

- [CSS build](../../../../docs/specs/css-build.md) and [CSS packages](../../../../docs/specs/css-packages.md) own the contract with sources, and [Design](design.md) the rest.
- [Architecture](architecture.md) maps the code to them.

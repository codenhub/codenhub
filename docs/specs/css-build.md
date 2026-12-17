---
status: APPROVED
last_updated: 2026-12-16
scope: "`frisket`, the public package that builds a project's CSS without Tailwind: its inputs, its command, `build()`, its Vite and PostCSS plugins, the build tools they reach, the source interface through which `@codenhub/styles` and `@codenhub/icons` take part, and how projects move to it."
---

# CSS build

## Purpose

A project that uses `@codenhub/styles` and `@codenhub/icons` without Tailwind runs two builds today, each reading the project's files under its own rules, and the reading, watching, and writing code behind them is copied into five tools: `chs`, `viteStyles`, `chi`, `viteIcons`, and `postcssIcons`. [The roadmap](../roadmap.md#notes) records one public package for both. This document designs it.

The design follows four rules:

- **One copy of each rule.** Reading files, finding classes, and writing and delivering a stylesheet exist once, in one package.
- **The build tool knows no package.** `frisket` turns inputs into CSS. Which rules a class of `@codenhub/styles` or `@codenhub/icons` writes is that package's code, run through an interface any package can implement, so a release of either package never needs a release of `frisket`.
- **Only what a project asked for.** Installing one package never installs another of this repository's packages, and a build writes only for the inputs a project names.
- **Less code.** The design removes more code than it adds.

What the two packages write, and where it sits in the cascade, is settled by [CSS packages](./css-packages.md) and does not change here.

## What a project runs today

A Django project that uses both, with no bundler:

```sh
chs build -c "templates/**/*.html" -o static/styles.css
chi build -c "templates/**/*.html" -o static/icons.css --family lucide
```

A Vite project that uses both:

```js
plugins: [viteStyles(), viteIcons({ content: ["./src/**/*.{html,ts,tsx}"], families: [lucide] })];
```

`viteStyles` reads every file under the Vite root, following `.gitignore`, and fails on a `content` entry that matches nothing. `viteIcons` reads every module Vite transforms, dependencies and stylesheets included, and ignores such an entry. So a class in a component no page imports yet ships its styles rule and not its icon, and a class in a linked workspace package ships its icon and not its styles rule.

## One package

**`frisket`, made public, builds CSS from a project's files and the inputs it is given.** It holds reading the project's files, finding the classes they name, watching them, the command, the Vite plugin, the PostCSS plugin, and the CSS helpers an input uses to write its rules. It holds nothing about any one package: no data file, no class name, no option of theirs. It is named after the frisket of a printing press, the sheet cut open only where the page should print, so ink reaches only those parts as only the CSS a project's classes use reaches its stylesheet. The name is unscoped, so installing it and typing its command stay short.

A project that builds installs `frisket` beside the packages it uses; a project that only links the CSS installs nothing more.

What changes in each package:

| Package                  | Keeps                                                                                                | Gains                                              | Loses                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@codenhub/styles`       | Its stylesheets, `/tw`, and the data its source reads, `dist/classes.json` and `dist/utilities.json` | `/frisket`, its source; `frisket` as optional peer | `chs`, `/vite`, the optional `vite` peer, and `engines.node`                                               |
| `@codenhub/icons`        | Family data, base CSS, the registry and its JavaScript API, the Tailwind plugin, svg mode in `/vite` | `/frisket`, its source; `frisket` as optional peer | `chi`, `/postcss`, the mask mode of `/vite`, and `scanFiles` and `scanIconClasses` from its JavaScript API |
| `frisket`                | Its tree, finder, and writers; the variants moved to `@codenhub/style-system` in 0.6                 | The command and the Vite and PostCSS plugins       | `private: true`                                                                                            |
| `@codenhub/file-scanner` | Stays private, inlined into `frisket`, its only user                                                 | Nothing                                            | Nothing                                                                                                    |

Each package's data files stop being a contract: only its own source reads them, so their format changes with the package and needs no version of its own.

Rejected:

- **`frisket` reading both packages' data itself**, with `--styles` and `--icons` options and both packages as its optional peers. `frisket` would hold each package's rules, and every change to `dist/classes.json`, `dist/utilities.json`, or the icon export it reads would need a `frisket` release that the package's own release waits on, with a check that fails a build on a version pair it cannot read. That design treated the data formats as free; they are three contracts between packages that each change on their own schedule.
- **Each package keeping its own command and plugins, thin over `frisket`.** A project that uses both then runs two commands or two plugins again, reading its files twice, which is the problem this design exists to remove.
- **A public shell beside a private core.** It keeps two packages to maintain and two names, for a split that only paid while the core was inlined into each CSS package's own tools.
- **`@codenhub/css-generator`, the working name.** It says what the package does, but a project types it at every install and every run, and the scope alone adds ten characters.
- **`gampi`, the name 0.1.0 was first cut under.** npm refused to publish it as too similar to `hapi`, a rule it applies to new unscoped names near popular packages and checks only at publish time (#779). `frisket` was published first as placeholders, `0.0.0-stage` and `0.0.0`, to prove npm accepts it before the rename; both are deprecated and have no release tag. Rejected with it: `@codenhub/gampi`, which npm accepts but which lengthens every install and import, the cost this name exists to avoid.

## Inputs

`frisket` writes CSS from two kinds of input. CSS is the common one; a source covers rules that cannot be read from a stylesheet.

### A CSS file

`frisket` trims a stylesheet to what the project's files show, by the rules [Trimming CSS](./css-trim.md) settles: a rule stays when its selector can match the elements, classes, ids, and attributes found. It writes no variant from a CSS file. A stylesheet whose classes take variants ships those rules compiled, as `md:card` beside `card`, and they are trimmed like the others.

Rejected: **writing a class's variants from the rules that name it**, by renaming the class in each selector and wrapping the rule in the variant. A selector does not say which class a rule belongs to. `:where(.card:not(.flush))` is a rule of `card` that names `flush`, so `md:flush` would gain a rule `flush` does not have; and an intent such as `destructive`, listed in the `:not()` of every component's default, would rewrite those defaults. For the classes `@codenhub/styles` ships under variants, most come out unlike what Tailwind compiles from the same source. The rules of a utility, which name only their own class, are safe to write this way, which is what a source does for them.

When a block in a `css(file)` stylesheet is still open at the end of the file, `frisket` closes it there and reports the file and line of the opening brace. Otherwise a missing brace can leave later rules inside a block without telling the author. The command prints a notice, `build()` returns it, and the plugins warn through Vite or PostCSS. The location comes from the original stylesheet, before expanding `@compose` or trimming rules.

A string in `sources` that names no file but holds a glob, as `"src/**/*.module.css"`, lists each file it matches, in path order, as a `css(file)` of its own; a name that is a file, as Next.js's `app/[slug]/page.module.css`, is that file. A glob that matches no file fails, as a `content` entry does, so a typo never trims nothing in silence. `css(file)` itself takes one file, since its `text` option is one file's. Globs exist for [CSS modules](./css-trim.md#css-modules), which a project has one of per component; the trimmed copy of a module keeps the `.module.css` ending, so a bundler still treats it as one.

A stylesheet compiled from Sass, Less, or Stylus is listed by its own path, as `css("./src/app.scss")`, and only the Vite and PostCSS plugins trim it: each trims the CSS the build compiles from it, where the build hands that CSS over, and never reads the source. The command and `build()` compile nothing, so they refuse it when they build, naming both routes that work: a plugin, or the compiled `.css` file listed in its place. 0.6.0 refused it when the config loads, since `frisket` then read the file as CSS, blind to its imports, variables, and nesting. That reason holds against reading the source; it did not weigh trimming the compiled CSS, which has none of them and which a plugin is handed once the preprocessor has run.

- **Its classes are those of the CSS last compiled.** Until the build compiles it, it claims and writes nothing, and a stylesheet trimmed before then is trimmed without its classes. That keeps more, never less: a word it would claim is read by its parts instead, as an unclaimed word is. For `dropUnreferenced`, its source is read for the names it mentions, as any project stylesheet is, so a custom property another source declares and it reads by name stays; a name Sass builds, as `--#{$prefix}primary`, counts only once compiled. Rejected: **reading the source as CSS until then**, which is what 0.6.0 refused.
- **`@compose` in it expands** from the sources and its own compiled rules, as in a `.css` file. No other stylesheet composes its classes: whether the build has compiled it when another expands depends on the order the build runs, so a composition would work in one build and fail in the next.
- **`css(file, { text })` refuses it**, since `text` is CSS and the file is not; a stylesheet held in memory is named by a `.css` file.
- **A CSS module compiled from one, as `card.module.scss`, is refused** on every route. Vite renames a module's classes in the step that compiles it, before any plugin sees its CSS, and both plugins read a module's uses in scripts only from imports of a `.module.css` file. Left out of `sources`, it ships whole, as before.
- **Stylus is accepted on the same terms as Sass and Less.** The plugins never read the source, so it costs no code of its own. The Vite plugin's tests compile Sass only, the one preprocessor the package installs, since every preprocessor reaches the plugin through the same hook.
- **`frisket/browser` keeps reading `css(file, { text })` as CSS** whatever the file is named, as it always has: the text is all it reads, and a page that compiles Sass itself can pass the result under the source's name.

### A source

A source is a package's code that writes the CSS for the classes a project names, where a stylesheet alone cannot say what they are: `@codenhub/icons` makes a rule from an icon's SVG data, and an icon class such as `ic-heart/1.5` names a stroke width no stylesheet can list ahead; `@codenhub/styles` places each Tailwind utility among its own rules by Tailwind's order, which needs sort keys a stylesheet does not hold. A source is an object:

```ts
interface Source {
  /** Named in messages, as `@codenhub/icons`. */
  readonly name: string;
  /** Where its CSS is delivered; see Delivery. */
  readonly delivery: { readonly replaces: readonly string[] } | { readonly module: string; readonly after: string };
  /** Whether `word` is one of its classes, as `px-1.5` or `md:ic-heart/1.5`. */
  isClass(word: string): boolean;
  /** Whether `text`, a project file's, is a copy of a file it ships, which names every class it holds. */
  isCopy?(text: string): boolean | Promise<boolean>;
  /**
   * The CSS for `found`, the classes it claimed in the project's files. For a source that replaces
   * imports, `entry` is the one to write, and without it the stylesheet the command writes.
   */
  css(found: ReadonlySet<string>, entry?: string): string | Promise<string>;
  /** The rules of `name`, for `@compose`; see [Composing classes](./css-compose.md#what-a-source-gives). */
  compose?(name: string): string | undefined | Promise<string | undefined>;
  /** The variants a composed class takes, by name; see [Composing classes](./css-compose.md#a-composed-class-under-a-variant). */
  readonly variants?: Readonly<Record<string, string>>;
}
```

A package exports a function that takes its options and returns its source, as `icons({ families: [lucide] })`. The source writes its rules into its own layer, states its own sublayers, and applies the variants of [CSS packages](./css-packages.md#what-a-package-gives-frisket) through `writeCandidate`, which `frisket` exports with the rest of its helpers. `frisket` calls it, and checks only what it returns.

**`frisket` finds classes by asking the sources.** It reads each file by its language, as [Trimming CSS](./css-trim.md#what-a-file-shows) settles, and keeps a word in the class role when a source's `isClass` claims it. A word no source claims is read again by its parts around each `:`, `.`, and `/`, as [Generator → Decimals and fractions](../../packages/styles/docs/internal/generator.md#decimals-and-fractions) records, so `class:primary` finds `primary` while `px-1.5` stays one class. Each source gets only the words it claimed. A CSS file's source claims the classes the file defines. Rejected: handing every source every word and every part of one, which needs no method but keeps the rule of `px-1` on a page that names only `px-1.5`, since the split cannot know which whole words are classes.

**A copy of a file a source ships is not read.** It names every class it holds, so read as content it keeps them all: Django's `collectstatic` copies a package's `dist/` into a folder the command may be told to read. `frisket` skips a file that starts with its own head comment, which an earlier build wrote, and one that a source's `isCopy` claims, as `@codenhub/styles` claims its stylesheets and tables. Rejected: skipping only `frisket`'s own output, which leaves a project that reads such a folder with an untrimmed stylesheet and no message.

Since a source imports `frisket`'s helpers, each package declares `frisket` as an optional peer. A package manager installs nothing for it, and reports a `frisket` outside the range a package names. A breaking release of `frisket`'s helpers or of this interface needs a release of each package that widens its range; one that keeps both needs none.

Rejected: **sources only, with no CSS file input.** A project's own or a third party's stylesheet would need a source written for it, when trimming it needs none.

## Configuration

### Which inputs take part

Only the inputs the configuration names, or, when it names none, a project's own stylesheets, as [Bundling](#bundling) records. Nothing is turned on because it is installed.

```js
import styles from "@codenhub/styles/frisket";
import icons from "@codenhub/icons/frisket";
import lucide from "@codenhub/icons/data/lucide";

const config = { sources: [styles(), icons({ defaultPrefix: "lucide", families: [lucide] })] };
```

A project with one package names one. `frisket`'s own `css(file)` makes the source of a plain stylesheet, as `css("./src/vendor/widgets.css")`, and a string in `sources` is read as that call, so `sources: ["./src/vendor/widgets.css"]` lists the same stylesheet: a project that only trims stylesheets imports nothing into its config. `css(file)` stays for its options, as the `text` a tool hands it. An empty or blank string fails the config check, as a source of any other wrong shape does.

### Which files are read

One rule, implemented once, for every input on every route. Only the starting point differs:

- **The plugins read the project root**, the Vite root or, for PostCSS, the working directory, by the rules `viteStyles` follows today ([Which files are read](../../packages/styles/docs/internal/vite.md#which-files-are-read)). They follow `.gitignore` with git's precedence and never read `node_modules`, `.git`, build output and the cache folders (under PostCSS, only once ignored, as [PostCSS](#postcss) records), stylesheets, binaries, or a copy of an input's own files. `content` adds files outside the root, and an entry that names no file fails startup.
- **A `!` entry in `content` leaves files out, on every route**, as `!**/*.stories.*`: from the files the plugins find and from those the other entries name, so stories, tests, and fixtures a project commits do not keep rules no page uses ([#1059](https://github.com/codenhub/codenhub/issues/1059)). Its glob is matched, as Node.js's `path.matchesGlob` matches it, against each file's path from the folder entries are read from. It applies whatever the order of the entries, and an entry whose every file it leaves out fails, as does a `!` entry that names a folder; one that matches no file does not, so one config serves a project with no such files yet. Rejected: **a key of its own**, as PurgeCSS's `skippedContentGlobs`, which adds a key to the configuration for what one more entry says in the form `.gitignore` and globs already use. Rejected: **`.gitignore`'s order**, where a later entry brings back a file an earlier `!` left out, which makes the meaning of an entry depend on where it stands for a case no project has asked for.
- **The command reads the `--content` entries it is given**, or the project as the plugins read it when it is given none, as [Bundling](#bundling) records, by the rules `chs build` follows today. It tries a literal path before a glob, and a wildcard does not enter `node_modules` unless the entry names it. It fails on an entry that names no file or a file it cannot read, and it never reads the output or a copy of an input's own files.

The root is read whole at startup and followed by the watcher, so the stylesheet is complete before the first page loads. Today `viteIcons` adds an icon only once a module that names it is transformed. The PostCSS plugin reports each `content` folder and each top-level folder of the root that holds a file it read to the bundler as dependencies, so a bundler that watches rebuilds when a template changes. It never reports the root itself, which holds the build output and `node_modules`.

### A key no configuration holds

A configuration holds `sources`, `content`, `keep`, `languages`, `dropUnreferenced`, `report`, `output`, `bundle`, and `pages`. Every route refuses any other key when it checks the configuration: the command, `build()`, `frisket/browser`, and both plugins, whether given the configuration or loading the file. The message names the key and the one it likely meant, as `frisket.config.mjs: unknown key "keeps"; did you mean "keep"?`, or lists the keys when none is close. A key is close when it matches in any case within an edit distance of a third of the known key's length, and at least one, so `Content`, `keeps`, and `dropUnrefrenced` each name their key.

An ignored key fails silently, and in the direction that breaks a page: `keeps: [".show"]` keeps nothing, so Bootstrap's dropdown never opens, and `dropUnrefrenced: true` drops nothing. A key some route ignores, as the plugins ignore `output` and `bundle` and every command but `check` ignores `pages`, is still a key a configuration holds, since the routes share one file. The Vite plugin's `guard` stays out, in its second argument, as [Catching what a script adds](#catching-what-a-script-adds) records, so a `guard` in the configuration fails too, and its message says where it goes instead, as `frisket.config.mjs: unknown key "guard"; it is the Vite plugin's own option, so pass it as frisket(config, { guard: false }).`: it is the key a Vite user is likeliest to put in the shared file, and the list of keys would not say where it belongs. An empty object, which Next.js and Angular pass the PostCSS plugin, holds no key and loads the config file, as [PostCSS](#postcss) records.

The options `build()` takes, from the root and from `frisket/browser`, and those `css(file, options)` takes, are checked the same way, with the function's name in place of the file, as `build(): unknown option "Content"; did you mean "content"?`. A typo there failed silently in the same direction: `build(config, { Content: ["index.html"] })` returned an empty stylesheet, and `css("x.css", { txt })` read the file from disk. A caller who spreads a larger object into the options passes only the keys they hold.

Rejected: **a warning instead of a failure**, which scrolls past in a build log while the page ships broken, the outcome the check exists to prevent. Rejected: **listing every unknown key at once**, which a configuration with one typo, the usual case, does not need; each other message of the check names one mistake too.

### The command

```sh
frisket build -c "templates/**/*.html" -o static/app.css
```

Run as `npx frisket build …` outside a script. It reads its inputs from the first of `frisket.config.js`, `.mjs`, `.ts`, and `.mts` in the working directory, or the file `--config` names. The file exports one configuration, as the plugins take it, or a list of them, for which the command writes one stylesheet each and which the plugins refuse. A configuration holds `sources`, which only `build()` and `frisket/browser` require, as [Bundling](#bundling) records, and, optionally, `content`, `keep`, `languages`, `dropUnreferenced`, `report`, `output` and `bundle`, which the plugins ignore, and `pages`, which only `frisket check` reads. `-c` adds to each configuration's `content`. When it writes one stylesheet, `-o` or `output` names that file, and a value that ends in `/` or `\`, as `-o static/`, names a folder, so it fails with the message an existing folder gets, rather than write a file named `static` that every page's `/static/app.css` misses. It writes one file: a head comment, then each input's CSS, in the order the configuration lists them, since the layers order them in the cascade. It writes no layer statement of its own: each package's source states the order of [CSS packages](./css-packages.md#one-order-stated-first) in its CSS, and a project's own stylesheet keeps the order it gives its layers. Rejected: **the command stating the four layers at the top of every output**, as it did up to 0.5, which a project trimming a stylesheet of its own never asked for, and which fixes that project's layers in this repository's order. It replaces an existing output only when that file starts with a head comment `chs` or this command wrote; `chi` wrote none, so its old output is replaced only once it is deleted or moved.

On success it prints the output's path and size, then the report's line when it writes one, then a line for each `css(file)` stylesheet: its path from the working directory and how much the trim kept, as `src/site.css: kept 5210 of 48900 bytes, 89% trimmed`. Both sizes are the stylesheet as the output writes it, its paths rewritten and minified by Lightning CSS when it is installed, or laid out with `--no-minify`: the first before the trim, with each `@compose` expanded, and the second after it, so what the minifier saves is in both and the share measures the trim alone; it rounds down, so a stylesheet that kept a rule never reads as 100% trimmed. A package's source gets no line, since it generates its CSS and has no original size.

`--keep` adds entries to the configuration's `keep`, after its own, for every command and every config of a list, so a one-off build, or a project with no config file, keeps what a script adds: `frisket build bootstrap.css -c "templates/**/*.html" --keep .show --keep ".modal-{backdrop,static}" -o app.css`. It repeats, and each value is one entry as a string in `keep` is: a name, with braces or ` *`, checked before any config loads. A value that starts with `/` is refused, naming the configuration's `keep` as the place for a pattern. Rejected: **reading `/…/` as a regular expression**, which gives the command line a second syntax for patterns, with flags to parse and escapes each shell quotes its own way, for names braces already cover; the configuration holds a pattern as JavaScript writes one. Rejected: **`--keep` replacing the configuration's `keep`**, as `--output` replaces `output`: a list is added to, as `-c` adds to `content`, and a replacement would drop the framework entries a project's config already holds.

The options of `chs` and `chi` become options of the sources: `aesthetic` as `aesthetics` of `styles()`, a list since the flag repeats, and `families`, `defaultPrefix`, `prefix`, `strokeWidth`, `injectBase`, and `attribution` of `icons()`, each meaning what it means today. A family is a JavaScript import, which is why the command reads a configuration file rather than flags.

#### Asking about a rule

`frisket why <query>` takes the same inputs as `build`, including the config lookup, `--config`, positional stylesheets and each `-c` or `--content`. It runs the same scan and trimming, then prints [why a rule stayed or went](./css-trim.md#why-a-rule-stayed-or-went) as plain text on stdout. It needs no output path and writes neither a stylesheet nor a report, even when the configuration names them; an output, given or configured, is only left out of the files read, as in a build. `--watch` is refused. Finding nothing is an answer and exits with 0. A missing or malformed query, or a build input that fails, gives the same error on stderr and nonzero exit as a failed build.

#### Checking the built pages

```sh
frisket check -c "src/**/*.njk" --pages "dist/**/*.html"
```

HTML from a CMS or a component inside `node_modules` can reach a page without ever appearing in a file the trim reads. After the site builds, `check` takes the same config, stylesheet arguments and `--content` entries as `build` and runs the same trim in memory. It writes neither stylesheet nor report, so it refuses `--output`, `--report`, `--watch` and `--no-minify`, and `build` refuses `--pages`. Each `--pages` names built HTML files, by the rules of `--content`. At least one is required, each must name a file, and a page counts once however many entries name it. Pages are read one at a time.

For each selector in [the report](./css-trim.md#the-report), the check asks whether an element on any page matches the selector with nesting resolved. It drops enclosing conditions such as `@media`, `@container` and `@supports`, and pseudo-elements. It keeps structure: combinators, attribute values, `:not()`, `:is()`, `:where()`, `:has()`, the `:nth-*` and `-child` and `-of-type` pseudo-classes, `:empty`, `:root`, and the form attributes the HTML holds, such as `:disabled` and `:required`. Every other pseudo-class, a state such as `:hover`, `:focus` or `:checked`, which a reader can change, or one the check does not know, is left out in the direction that lets the selector match: taken as true, and as false inside a negation. `.note:not(:hover)` reads as `.note`, never as `.note:not(*)`, which no element matches, and `:nth-child(2 of .tab:hover)` is left out whole, since a state among the counted siblings moves each one's index. An extra match can be inspected; a missed one breaks a page silently. For the same reason, a selector `css-select` cannot read counts as a match, with its reason. No script runs.

Each match gives the full selector, its source, the first matching page, the number of matching pages and the names the report found missing, for `keep`. The last line reads `Checked 3 pages: 2 removed selectors match an element.`, in the singular for one. A match exits with 1 so CI can stop the deploy. No matches exits with 0.

Only `check` loads the optional peers `htmlparser2` to parse each page and `css-select` to match its elements. Without either it fails naming `npm install -D htmlparser2 css-select`. A project that trims during development needs neither a built page nor an HTML parser.

#### Minifying

The command minifies what it writes with Lightning CSS, which `frisket` lists as an optional peer, `lightningcss`, and loads from the project only when it writes. A project that has not installed it gets each input's CSS as the input returns it, minified for both packages' sources and as written for a CSS file's, and the command says so in one line on stderr, naming the package to install, on every build: the output is still correct, only larger. `--no-minify` formats the whole stylesheet one declaration to a line instead, for reading what was kept, and skips the notice about a missing `lightningcss`. The plugins do not minify: Vite minifies a build itself, and a PostCSS pipeline has its own minifier.

Rejected: **writing the CSS as the inputs return it, with no minifier**, as up to 0.6. It assumed a project's own stylesheet goes through a build that minifies it, but the command serves the projects that have none, as a Django or Rails site, which then needed a second tool for every stylesheet it writes. Rejected: **Lightning CSS as a dependency**, which installs a native binary for every project, the Vite and PostCSS ones that never use it among them. Rejected: **minifying only when `lightningcss` is installed, without a word otherwise**, where the same command writes different bytes on two machines and nothing says why. Rejected: **minifying only when asked**, as `minify: "lightningcss"`, which leaves the default output unminified though the option is named `minify` and is on by default.

#### Watching

`frisket build --watch` builds, then builds again each time a file it read changes: a `content` file, a `css(file)` stylesheet, a file the bundle read or copied, or a new file a `content` glob matches. Without `bundle`, a stylesheet's `@import`s are rewritten, never read, so they are not watched. It is for a project with no bundler during development, run beside the framework's own server, as `python manage.py runserver`.

- It watches the folder each `content` entry starts from and each stylesheet's folder, with the folders in them, and waits for changes to settle for a moment before it builds, so saving several files builds once. With `bundle` it also watches the folder of each file the last build read or copied, one inside `node_modules` included, so a file an edit starts to import is watched from the build that reaches it.
- A build that fails prints its error and keeps watching, leaving the last stylesheet it wrote in place, so a typo in a template does not stop the session. Only a failure before the first build exits, as without `--watch`.
- The config file is loaded once. A change to it prints a line asking for a restart, since Node.js keeps a loaded module and a source may hold state. A change to a module it imports goes unseen: Node.js does not say which modules a config imported.
- It never builds again for its own output or report, so an output inside a watched folder does not loop.
- It ends on `Ctrl+C` with status 0.

Rejected: **no watch mode**, which the packages it replaced held until a consumer needed one: the command's users, projects without a bundler, have no other watcher that knows which files a build read, and the framework's reloader restarts the server rather than the build. Rejected: **reloading the config on change**, which reloads the file but not what it imports, so a source's own options would keep their old values with no sign of it.

#### `build()`

`build(config, options)`, exported from the root, is the command's build without the command line or the write, for a script or another tool's plugin. It takes the command's options (`content`, `cwd`, `output`, `minify`), and `files`, each a `{ path, text }` held in memory and read beside `content` by the language its path names, and returns an object rather than the stylesheet alone. It reads the configuration as the command does: without an `output` option it takes the configuration's `output`, so each `url()` reaches its file from where a script that writes `css` to `config.output` puts it, and it resolves a string in `sources` against `cwd`, as it resolves `content`. Up to 0.7 it ignored the configuration's `output` and read string `sources` from the process's working directory, so such a script shipped broken image paths, and `cwd` reached `content` alone. An `output` that ends in `/` or `\`, given or in the configuration, throws as the command's `-o static/` fails, since resolving it drops the separator and every `url()` would be rewritten from a file named after the folder. `frisket/browser`'s `build()` takes the configuration's `output` the same way, and refuses one that ends in a separator too. The object holds:

- `css`: the stylesheet, as the command would write it.
- `report`: what the build removed and why, in the shape of the [report](./css-trim.md#the-report) file, whether or not the configuration names `report`, which `build()` does not write.
- `notices`: the lines the command prints on stderr without failing, such as the one for a missing `lightningcss`, so a caller decides where they go.

With `files`, and each stylesheet given as `css(file, { text })`, a build reads nothing from disk, for a playground, a test, or a tool whose files are in memory. The path still names each file, so the reader and every message follow it as they would on disk. Rejected: **files only, with stylesheets still read from disk**, which leaves those same callers writing a stylesheet to a temporary file to trim it.

Rejected: **returning the stylesheet alone**, as `build()` did before its first release, which leaves a tool built on it no way to say why a rule went, or that the stylesheet is not minified.

#### In the browser

`frisket/browser` exports `build()` and `css()` for a page that trims CSS with no Node.js, such as a playground: the same build, from text alone.

```js
import { build, css } from "frisket/browser";

const { css: trimmed, report } = await build({ sources: [css("widgets.css", { text: stylesheet })] }, { files: [{ path: "page.html", text: markup }] });
```

- **It takes text only.** `files` is required and `content` is not an option; `css(file)` requires `text`; a string in `sources` fails, since it names a file to read. Each path still names its file in every message, and `output` still rewrites relative paths, read as POSIX paths.
- **It does not minify.** The stylesheet is laid out as `minify: false` lays it out, and `minify` is not an option: Lightning CSS's WebAssembly build would add megabytes to every page that loads it, and a playground shows what was kept, which reads better unminified.
- **A source runs in the browser when its own code does.** A package source that reads files with Node.js fails there with its own error.
- **It returns what `build()` returns**: `css`, `report`, and `notices`.
- **It imports nothing from Node.js**, and a test bundles it for the browser and fails on any `node:` import, so the root's code it shares stays free of one.

Rejected: **a `browser` export condition on the root**, so bundlers pick the browser build of `frisket` by themselves. TypeScript does not read that condition by default, so an editor would show the Node.js types, with `content` and file paths, for a build that accepts neither. Rejected: **the browser build as the root**, with Node.js reading the files around it, which makes every Node.js caller pass text it already has on disk.

Rejected: **each source declaring command-line flags that `frisket` passes through**, such as `--family`. Every source would carry a second, string-typed form of its options to document and keep equal to the first, and a flag could not name a family a project built itself.

### Bundling

The aim is that a project hands `frisket` all of its CSS: with Vite or PostCSS, the plugin trims and the tool bundles; with neither, the command writes one stylesheet a page links, with nothing left for another tool to follow. `frisket` bundles CSS and nothing else.

- **A listed input goes where an import reaches it.** On every route, a listed stylesheet or a package's source replaces the stylesheet wherever an import reaches it, once. The command writes it at its place in `sources` only when no listed stylesheet imports it, and fails on an `@import` that would land after another input's rules, where a browser ignores it. The plugins and the command already place it so. The generator follows the same rule: `@import "@codenhub/styles"` in a project's stylesheet becomes the CSS its source writes.
- **Bundling is asked for.** `bundle: true` in the config, or `--bundle`, makes the command follow every `@import` it writes, of a file or of a package, resolved as the PostCSS plugin resolves one, and write the imported CSS in its place, inside the blocks the import's conditions name, as [PostCSS](#postcss) records for a listed stylesheet. `--bundle` turns it on for every config of a list: it names no file, so it belongs to all of them, as `--no-minify` does. Without it the output keeps each import it does not replace, as it does now. The plugins ignore the key, as they ignore `output`, since Vite and a PostCSS pipeline bundle on their own, and `frisket/browser` refuses it, since it reads no file. Rejected: **bundling by default**, which changes the output of every project that hands it to another tool, to save a line a project writes once.
- **A bundle trims what `sources` lists, when it lists anything.** A stylesheet the bundle reaches and `sources` does not list is written whole, for the reason [the roadmap](../../packages/frisket/docs/internal/roadmap.md#not-planned) gives against trimming every stylesheet the PostCSS plugin is given: its rules are not trimmed, and its relative paths are rewritten to reach the same files from the output, as a listed stylesheet's are. With `dropUnreferenced`, what it mentions stays in the other stylesheets, as what a project's file mentions does, and nothing is dropped from it, since it is written whole.
- **A bundle follows each stylesheet it writes.** The imports of a file it bundles are followed as a listed stylesheet's are, so a listed stylesheet that an unlisted one imports is trimmed and written there, and a file two imports reach is written once, at the first. A package's source writes its own CSS, and an `@import` in it stays as written: no source writes one, and it has no file to resolve one from.
- **An import of a URL stays.** An import of a URL, as `https://fonts.googleapis.com/…`, or of a path from the site's root, as `/print.css`, names no file on disk, so it stays an `@import` and keeps the rule every kept import keeps: the build fails when it would land after a rule, and when conditions would wrap it. Rejected: **fetching a URL**, which makes a build depend on the network and on a server's answer that day. Rejected: **moving such an import to the top of the output**, as `postcss-import` does, which moves its rules earlier in the cascade without a word.
- **An import that names no file fails**, naming the stylesheet and the import, rather than ship an `@import` a browser gets a 404 for. Without `bundle` the same import stays, as it does now.
- **A package's stylesheet reaches only its own package.** The bundle publishes what a stylesheet names, and a dependency's CSS is code the project did not write: without a bound, a package's `url(../../.env)` copies the project's `.env` beside the public stylesheet, and its `@import "../../.env"` writes the file's text into it.
  - A file inside a package, one whose path after links are followed lies under a `node_modules` folder, may name in an `@import` or a `url()` only files inside its own package: the folder after the last `node_modules`, as `node_modules/kit` or `node_modules/@acme/kit`, after links are followed, junctions included. An import of a package by name may name any package, and the file it resolves to must lie inside the package it names, whether `style`, `exports`, or `main` names it.
  - The same holds for a rule `@compose` copies out of a package's stylesheet into another: each `url()` in it may name, from the package's file it was written in, only files inside that package. `app.css` composing `btn` from `node_modules/kit/kit.css`, whose rule names `url(../../.env)`, fails, naming both files. Otherwise the copied rule reaches the output through `app.css`, a file of the project, which may name any file, and the bundle copies the project's `.env` beside the output.
  - The bundle follows an import only to a `.css` file, from a project's own stylesheet as from a package's.
  - Anything else fails the build before it writes the output, naming the stylesheet and the reference. A project's own stylesheets name any file, as they do now.
  - Rejected: **documenting that a bundle publishes whatever a dependency names**, as Vite does when it inlines such a file as a `data:` URL. A project with no bundler has no other tool between a dependency and the deployed site. Rejected: **only the `.css` rule**, which still copies any file a `url()` names. What this costs is a package whose CSS reaches into a sibling package by a relative path, which no package does, since the sibling's folder depends on how it was installed.
- **The files a stylesheet's `url()` names belong to the bundle**, as fonts and icons. With `bundle`, the command copies each file a kept rule's `url()` names to `assets/` beside the output and points the `url()` at the copy, rather than at a path into `node_modules`, which a deployed site does not serve. A query or a fragment stays, as in `url(./assets/icons-1a2b3c4d.svg#home)`.
  - Only a kept rule's `url()` counts, so a font whose `@font-face` the trim or `dropUnreferenced` removed is not copied.
  - A `url()` of a URL, a `data:` URL, a path from the site's root, or a fragment stays as written: it names no file on disk, or one the site already serves.
  - A copy is named by its file's name and bytes, `<name>-<hash><ext>`, as `assets/dot-1a2b3c4d.png`, where `<hash>` is the first 8 hexadecimal digits of the SHA-256 of the file's bytes. A file that changes gets a new name, so a site may cache each copy for good and a rebuild never meets its last copy holding other bytes; two files that share a name but not their bytes, as two packages' `icon.svg`, get a copy each, and two with the same bytes share one. Rejected: **the file's own name**, under which an edited image clashes with its last copy, and two packages' `icon.svg` with each other. Rejected: **the hash alone**, as `1a2b3c4d.png`, which says nothing in a browser's network panel. Rejected: **a longer hash**: it only has to tell apart files that also share a name.
  - A copy never replaces a file that holds other bytes: the build fails before writing the output, naming both, since that file may be the project's own, as a `public/assets/logo.png` a framework serves. A file with the same bytes is left as it is. The build never deletes from `assets/` either, since it cannot tell its copies from the project's files there, so the copies of a file's earlier bytes stay until the project clears them.
  - A `url()` that names no file stays as written, with a notice, as Vite leaves one. A path a framework serves from elsewhere still works, as one into another app's static folder that Django's `collectstatic` gathers beside it. Rejected: **failing on it**, which breaks such a project's build for a path that works once deployed. Rejected: **leaving it in silence**, which ships a broken image nobody hears about.
  - `--watch` watches the folder of each file the last build copied.
  - `build()` writes no file, so with `bundle` it copies none, and each `url()` reaches the file itself from `output`, as without `bundle`.
- **With no `sources`, a project's own stylesheets are trimmed.** The plugins, and the command when it bundles, trim each stylesheet an import reaches outside `node_modules`, and a package's stylesheet only once listed; a build that trims nothing says so in one line. Every file that uses a project's own stylesheet is read, so the trim sees all of its uses, while a package's stylesheet often serves classes its own scripts write inside `node_modules`, which nothing reads, as a date picker's. This amends [Which inputs take part](#which-inputs-take-part) for a config that names no sources, and the rejection of trimming every stylesheet [PostCSS](#postcss) processes, which kept a dependency's stylesheet whole, as this does; neither weighed a project that wants `frisket` with no setup. Rejected: **trimming every stylesheet an import reaches by default**, which breaks a component library's widgets on the first build.
  - "No `sources`" is a config whose `sources` is missing or empty. A stylesheet named on the command line still counts as one the command trims, as it does today, but not as a listed one: `frisket build src/app.css --bundle` with no config trims the stylesheets `app.css` imports too.
  - The plugins list each `.css` file their walk of the project finds as `css(file)` when they start, so each one an import reaches is trimmed as a listed stylesheet is, and one none reaches stays as it is, without the warning a listed one gets. When no import reached any, the build says so in one line. A stylesheet added while a dev server runs is listed from its next start, and ships whole until then. Rejected: **listing a new stylesheet as it appears**, which rebuilds every source's claims for a case a restart covers in development.
    - Each walks the folder it reads the project from: Vite its `root`, PostCSS the working directory. Vite says that nothing was trimmed after a build that delivered no listed stylesheet; its dev server, which never ends a build, says nothing. PostCSS processes one stylesheet at a time and never learns that a build ended, so it says it once, on its first run, when the project holds no `.css` file outside `node_modules`. Rejected: **saying it on each PostCSS run that trims nothing**, which shows for every package stylesheet a bundler hands it, even after the project's own was trimmed.
  - The command, with `bundle`, follows the imports of each stylesheet it is given, before the scan, and lists each file outside `node_modules` they reach as `css(file)`, so it is trimmed and written where its import was. A package's stylesheet is written whole, as any file a bundle reaches unlisted.
    - A file of the project is one an import names by its path, as `./base.css`, that lies outside `node_modules`, and only a `.css` file, since `css(file)` refuses the others. An import of a package's name, as `@import "ui"`, names a package's stylesheet even when a workspace links it from a folder outside `node_modules`, since the scripts that write its classes lie beside it, unread. Rejected: **judging by where the file lies once its link is followed**, which trims a workspace package's stylesheet unasked.
    - The search runs on every build, `--watch`'s included, so a stylesheet an import starts to reach is trimmed, and watched, from the build that reaches it.
  - The command without `bundle` trims the stylesheets it is named and keeps their imports, as it does today. With none named, it fails, naming the stylesheet to give and `--bundle`, since there is nothing to start from. `build()` and `frisket/browser` fail with no sources as before: neither is named a stylesheet, and the browser reads no file.
- **With no stylesheet named and no `sources`, the command follows the project's pages' links**, rather than fail: each stylesheet a page links is built as if named on the command line. A config with sources, a config of a list, and a stylesheet named keep the command as it is. When no page links one, it fails, naming the stylesheet to give and `--bundle`, rather than guess.
  - A page is a file the build reads, by its walk or `content`, that `frisket` reads as markup, by its ending or `languages`: HTML, the templates, Vue, Svelte, and Astro. Rejected: **every file the build reads**, which follows an example `<link>` in a README or a string in a script, which no browser loads.
  - A link is a `<link>` whose `rel` holds the word `stylesheet`, and its `href` names a file when it is written out: a path relative to the page, or from the working directory when it starts with `/`, with its query and fragment dropped, as in `css/app.css?v=3`. An `href` with a scheme, as `https:`, or starting with `//`, names no file of the project. Template code, as Django's `{% static %}`, names no file once read as a path, so it is passed over, and naming the stylesheet stays the route that always works. Rejected: **looking for a root-relative path in a served folder, as `public/` or `static/`**, which every framework names differently, and a guess that finds a stylesheet of the same name trims the wrong file.
  - The file must be a `.css` file that exists inside the working directory, outside `node_modules` and the output folder: a package's stylesheet is trimmed only once listed, as with no sources, and a page another tool copies into the output folder links a stylesheet this command wrote.
  - `-o`, or `output`, names a folder, and each stylesheet is written under it at its path from the working directory, as `css/app.css` to `dist/css/app.css`, so a page served from the folder finds it by the same `href`. Each is built on its own, from the same read of the project, as each config of a list is, so a stylesheet several pages link is built once. The folder is a folder even for one stylesheet. Rejected: **joining them into one file**, which loads every page's rules on every page and puts stylesheets no page loads together in one cascade; and **a file for one stylesheet and a folder for several**, which changes what `-o` means when a page gains a link. With no folder, `build` fails, naming `-o`; `why` and `check` write nothing and need none.
  - `report` names one file, so with several stylesheets found it fails, naming the stylesheet to give, as a config of a list refuses `--report`.
  - Each stylesheet found counts as one named: `--bundle` trims the project's stylesheets it imports too and copies its `url()` files beside its output; without it, its imports are kept, and rewritten to reach the same files.
  - The links are read on every build, and `--watch` builds each stylesheet the first build found. A link added while it watches is followed from its next start. Rejected: **starting an output for each link as it appears**, which needs a watcher per stylesheet the command did not start with, for a case a restart covers.
- **With no `content`, the command reads the project** as the plugins do: every file under the working directory but what `.gitignore` excludes, `node_modules`, `.git`, stylesheets, binaries, the output, and the report. Scripts are files like any other, so a class a script adds by name is read without naming the script. A `!` entry still leaves files out of it. `why` and `check` read the same, and `--watch` watches the working directory and builds again only for a file the walk reads.
  - `content`, or `-c`, replaces the walk rather than adding to it. Rejected: **adding to the walk, as the plugins' `content` does**, which changes what every config that names its content reads today, and keeps rules for every template it never named.
  - The report is left out because it names every selector the build removed, which would keep each of them on the next build.
  - `build()` reads no project: with neither `content` nor `files`, it fails as before. Rejected: **walking `cwd`**, since a script or another tool's plugin knows what it reads and passes it, and a walk it did not ask for would read files it never meant, from whatever folder the process runs in.

### Vite

```js
import frisket from "frisket/vite";

export default defineConfig({ plugins: [frisket(config)] });
```

After a production build, the plugin logs the command's line for each `css(file)` stylesheet through Vite's logger, once however many environments the build has, with paths from Vite's root. The dev server logs none, since it trims again on every change.

#### A stylesheet compiled from Sass, Less, or Stylus

The alias that serves a listed `.css` file's trimmed copy cannot serve a listed `.scss`: the copy would be the CSS Vite compiles from the file, which exists only once Vite has compiled it, and Vite would compile a copy reached through an alias as Sass again. The plugin's own `transform`, which has no `enforce`, runs after Vite's CSS plugin has compiled the file, run the project's PostCSS, inlined its imports, and resolved its `url()`s, and before Vite makes it a JavaScript module. It takes the CSS Vite hands over as the stylesheet's and returns the trimmed copy.

- **Each compile is read again.** When the CSS handed over differs from the last, the stylesheet's classes are read from it, and the project's files read again when those classes changed, as when a listed `.css` file changes, and every copy whose CSS changes is written again. An import with `?raw`, `?url`, or as a worker is not CSS by then, so it is left alone; `?inline` is trimmed.
- **The dev server updates it as it updates a copy.** Vite compiles it again when it or a file it imports changes. A change to a file the scan reads that changes its trimmed CSS updates its module, which Vite compiles again and the plugin trims by the classes found. The copies, own modules, and guard data its compile changes are updated through Vite's module graph, so the guard tests what its trim removed.
- **A build trims it when Vite compiles it.** A copy Vite read before then was written without its classes, as [A CSS file](#a-css-file) records, which keeps more. The build logs its kept line and the report lists what it dropped. One that no import reached, as a partial that another stylesheet's `@use` compiles into its own CSS, is warned of as an unreached `.css` file is.

Rejected: **compiling it ahead with Vite's `preprocessCSS`**, so its classes are known before any module loads. Every listed stylesheet would compile twice, its output resolves no `url()`, so the CSS judged would not be the CSS that ships, and the plugin, which imports only Vite's types, would import Vite itself. Rejected: **trimming it in Vite's own PostCSS run**, as the PostCSS plugin trims a file. The plugin would have to set `css.postcss`, which takes the place of the project's PostCSS config file; Vite runs no PostCSS with `css.transformer: "lightningcss"`; and the dev guard, the kept line, and the report live in the Vite plugin.

#### Catching what a script adds

A class a script adds while a page runs, such as the `show` Bootstrap's script puts on an open dropdown, is written in no file, so the trim drops its rules and the dropdown never opens. `keep` brings them back, once someone knows to write it. The dev server is where the page runs against a trimmed stylesheet first, so the plugin watches it there: when an element of the page matches a selector the trim removed, the terminal says so and names the `keep` entry, the first time the developer opens the dropdown rather than after a deploy.

```text
frisket/vite: .dropdown-menu.show (bootstrap.css) matched an element at /docs; add to keep: [".show"]
```

- **It runs in `vite dev` alone.** A build ships no part of it, and the dev server trims as a build does, so what it reports is what a build would drop. `frisket(config, { guard: false })` turns it off. The second argument holds what only the Vite plugin reads, so the configuration the command and the PostCSS plugin share gains no key they ignore.
- **It tests the selectors of [the report](./css-trim.md#the-report)**, with nesting resolved, each read as [`check`](#checking-the-built-pages) reads it: conditions such as `@media` and pseudo-elements left out, and a state such as `:hover`, or a pseudo-class it does not know, taken as true, and as false inside a negation. A selector the browser cannot parse once read that way counts as a match, with its reason, since a missed match breaks a page silently.
- **It tests an element when the page loads and whenever it changes**: an element added, or its `class`, `id`, or another attribute set. A selector is tested once any name the report found missing has appeared on the page, since one branch of `:is(.show, .open)` matches without the other, and again after each later change, at most once every tenth of a second: a match can follow from a change elsewhere in the selector, as a `.card` rendered inside a `.dark` that was already there. A selector none of whose missing names the page shows is never tested. The scan at load catches what reaches the page without a script of the project's: a component inside `node_modules`, HTML from a CMS.
- **Each selector is reported once across all the dev servers one plugin serves**, as Nuxt's two, from whichever page first matches it, through Vite's logger and in the page's console, with the source, the path of the page, and the names the report found missing, as `check` writes them. It reports, and changes nothing: the rule stays dropped until `keep` names it, so the page in dev matches the page a build ships.
- **It reaches every page that loads a trimmed stylesheet.** The plugin imports the guard from the module Vite serves for each stylesheet, which every page that uses the stylesheet loads, through a framework's own pages too, as in Nuxt, SvelteKit, and Astro. Every stylesheet imports it, not only those the plugin trims, since a trimmed one often reaches the page inside another, through an `@import` Vite inlines. For a stylesheet that only an HTML page's `<link>` loads, each HTML page gets the guard as a module script in its `<head>`. A page loads it once, however many import it.
- **Vite prints the page's warning instead, when it forwards the page's console.** Vite 8 does when it detects an AI agent, and the plugin then prints no line of its own, so the terminal shows each match once.
- **It sees only what someone does.** A state no one reaches in a session is never tested, so `keep`, the [CSS frameworks](../../packages/frisket/docs/frameworks/index.md) pages, and `check` still cover the rest. A class a package source never wrote has no rule to report, as in `check`.

The report's selectors reach the page once per change of the trim, as data the guard's module imports: a few hundred kilobytes for all of Bootstrap, in dev alone.

Rejected: **the guard on by choice**, `guard: true`. The project that needs it most is the one that has not yet learned which classes its framework's script adds, and a guard it has to know to turn on never reaches it. Rejected: **putting a reported rule back in the page**, which makes the dropdown work in dev and break in production. Rejected: **a `guard` key in the configuration**, which the command and the PostCSS plugin would accept and ignore. Rejected: **a guard for the PostCSS plugin or the command's `--watch`**, which have no channel to a page or a server to report through; a project on them runs `check` on its built pages.

### PostCSS

```js
import frisket from "frisket/postcss";

export default { plugins: [frisket(config)] };
```

The options are the Vite plugin's. The plugin goes before `postcss-import`, so the imports it replaces are still there to replace.

It logs no line of what it kept. Rejected: **reporting it as a PostCSS warning**, the only channel a plugin has, since Next.js and other tools show warnings as problems to fix; `frisket build` with the same config prints the figures.

When PostCSS processes a file listed as `css(file)`, the plugin trims it in place. A Next.js layout can keep its `import "./globals.css"` and list `css("./app/globals.css")`. The plugin matches the file PostCSS names by its real path, as it matches an import. It judges the rules it receives from PostCSS, including changes earlier plugins made. If the file imports another listed stylesheet, each source writes its own rules once, with one project scan, one report and `dropUnreferenced` judging both together.

A listed stylesheet compiled from Sass, Less, or Stylus is trimmed the same way, from the CSS PostCSS is handed: `postcss-loader`, and with it webpack, Next.js's webpack build, and Angular, runs PostCSS after the preprocessor and names the source file as the one processed. Its classes are those of the CSS last handed over, so a stylesheet processed before it is trimmed without them, which keeps more. It replaces no import, since a stylesheet PostCSS processes imports CSS, and the preprocessor has compiled in what the source uses.

Turbopack, the bundler `next build` and `next dev` use unless told `--webpack`, names the source file with `.css` added, as `app/globals.scss.css` for `app/globals.scss`, a file that does not exist; Next.js 16.5.2 with `sass` 1.109.0 hands that name over relative to the project, and PostCSS resolves it from the working directory as it resolves any relative name. Matched by its real path as it stands, the name matches nothing, and the plugin left the stylesheet whole without a word. So a name that ends in `.scss.css`, `.sass.css`, `.less.css`, `.styl.css`, or `.stylus.css` is also the listed Sass, Less, or Stylus file it names without the last `.css`, matched by its real path as above. A name that matches a listed file as it stands is matched that way first, so a real `theme.scss.css` listed as itself is that file, and no other name ending in `.css` matches a file it did not match before. Rejected: **telling a Next.js project to build with `--webpack`**, which leaves Next.js's default bundler shipping the stylesheet whole, in `next build` and `next dev` alike, with no warning.

Rejected: **an option to trim every stylesheet PostCSS processes**, as PurgeCSS's plugin does. A project that wants to trim its global stylesheet would also trim a component's CSS module or a dependency's stylesheet it never chose to trim. Listing a file is the opt-in.

A replaced import becomes the source's rules where it stood, so the output is plain CSS whether or not an import inliner runs after it. An `@import` after a rule is ignored, by `postcss-import` and by browsers alike, so the plugin fails naming an `@import` that follows a replaced one and the import to move it above. Layers fix the cascade of both packages' rules, so moving a replaced import below the others changes no rule's weight. An unlisted stylesheet that imports nothing a source replaces or follows is left untrimmed and needs no project scan.

An import inliner that runs after the plugin, as `postcss-import` in the order above, also writes in what each stylesheet it inlines imports, a level down or more, where the plugin never saw an `@import`. So once every plugin has run, the plugin finds the rules each listed input's file wrote, by the file PostCSS records as their source, matched by its real path as an import is, and replaces them with its trimmed rules, inside whatever blocks the inliner wrapped them in. An input an import already reached is removed there instead, so each is written once, at the first place an import reaches it, at any depth. Up to 0.7, such a stylesheet shipped whole, and a package imported both at the top and a level down shipped twice, once whole. Rejected: **documenting `postcssImport({ plugins: [frisket(config)] })`**, which runs the plugin on each file the inliner reads: it works, but changes the setup every page shows, and a project that keeps the order above still ships the CSS whole without a word. Rejected: **a warning**, which ships the same CSS.

With no argument, `frisket()` from `frisket/postcss` loads the config file the command reads, from the working directory, when it first runs. Next.js and Angular take a PostCSS plugin only by its name, with options from JSON or from an object they pass on, as `{ "frisket/postcss": {} }`, where a configuration that holds sources cannot be written. `require("frisket/postcss")` returns the plugin, as `postcss-load-config` and Next.js's webpack build call it, besides the ES module's default export.

On its first run, the plugin checks that each file `sources` lists can be read, and fails naming the first that cannot, with the message `css(file)` gives when it cannot read its file, after `frisket/postcss:`, as `frisket/postcss: cannot read ./app/global.scss: ENOENT: …`, the hint a package's stylesheet named by its package gets included. A run whose stylesheet is not listed and imports nothing a source replaces reads no listed file, so without the check a typo, as `./app/global.scss` for `./app/globals.scss`, shipped the stylesheet whole without a word, and a Sass, Less, or Stylus file, which no stylesheet imports as CSS, always took that path. For a `.css` file this is the error the Vite plugin and the command give when they start; the Vite plugin never reads a Sass, Less, or Stylus file, and says after a build that no import reached it, a moment PostCSS never sees. A Sass, Less, or Stylus file is opened, never read. `css(file, { text })` reads no file, so it is not checked, and a glob lists only the files it matched and fails when it matches none, as on every route.

- **It runs on the first run, not when `frisket(config)` is called.** A config file is read only then, and Vite 8.4.2 keeps a PostCSS config that failed to load for as long as its server runs, so an error thrown while the config loads would outlast the fix until a restart.
- **A check that fails is made again on the next run**, as a config file that failed to load is read again, so creating the file needs no restart. One that passed is not repeated: a run that reads a listed file deleted since fails reading it, as before.
- Rejected: **checking on every run**, which repeats the check for every stylesheet a bundler hands over, a Next.js project's CSS modules among them, for a file deleted while the build runs, which the run that reads it reports. Rejected: **a warning in place of the error**, which ships the stylesheet whole all the same, where the other routes stop for a `.css` file.

The plugin keeps its scan between runs and stylesheets, and on each run lists the project's files again and reads only those whose size, modification and change times, or inode differ from when it last read them. PostCSS tells a plugin nothing about which file changed, so the files' metadata does; a file changed less than two seconds before the scan that read it is read again on the next, since a write in the same clock tick to the same size leaves the metadata alone, and FAT's two-second tick is the coarsest common one. A change to a `css(file)` stylesheet's text reads every file again only when it changes the classes the stylesheet defines, which decide which words are classes, here and in the Vite plugin alike; a change that leaves them as they were, as a new color, reads no file again. Two earlier choices rested on the reasoning that a project lists one or two such stylesheets. Reading the whole project on every run did not weigh that `postcss-loader` and Next.js's dev server run the plugin on every rebuild, so each edit cost a read of the whole project. Reading every file on any change to a listed stylesheet's text did not weigh that, with no `sources`, every stylesheet of a project is listed: in a project of 10,000 files, each save of one took about 5 s to reach the page in `vite dev`. The working directory has no build output or cache folder the plugin knows of, as Vite's `outDir` and `cacheDir` are, so it leaves out only what `.gitignore` does: a project whose build output is not ignored has the classes in it read, and should ignore it.

An import of a listed stylesheet with conditions, such as `layer(vendor)`, `supports(display: grid)`, or a media query, writes the trimmed rules inside the blocks they name: `@media` outermost, then `@supports`, then `@layer`, the nesting `postcss-import` and Lightning CSS's bundler write for the same import, so the output reads as theirs would. For a plain stylesheet that is what a browser does with the native import, the layers the stylesheet declares nested under `vendor` included. Failing on every condition, as up to 0.7, reasoned that wrapping would nest the layers the rules declare; it weighed a package's rules alone, and not that for a plain stylesheet the nesting is the import's own meaning. The command places an import the same way.

- **An import a package's source replaces still fails with conditions.** The source states the order of its layers for the cascade [CSS packages](./css-packages.md#one-order-stated-first) settles, which nesting them under a project's layer would change, and no project has asked for it.
- **A listed stylesheet that keeps an `@import` fails under conditions**, naming that import, since an `@import` inside a block is ignored. On the command, listing the file it imports writes its rules there instead. Rejected: **moving the inner import above the block with the conditions merged into its own**, which reorders it against the imports around it and needs a rule for nesting one layer name in another.
- **A stylesheet two imports reach is written once**, at the first, inside that import's blocks, as one without conditions is written once at the first import.

Rejected: **writing each replaced copy to a cache file and pointing the import at it**, as the Vite plugin does. Any import order would work, but without an inliner after it, as with plain `postcss-cli`, the shipped stylesheet would import a file under `node_modules/.cache`. Rejected too: **moving the later imports above the replaced one**, which would let an import that declares layers fix their order before the packages' own statement does.

### Build tools

A build tool reaches `frisket` through one of the two plugins or the command, and each tool `frisket` names as supported has a page in the package's documentation with a working configuration, tried with the version it names:

- **Through Vite**: Astro, SvelteKit, Nuxt, Remix and React Router, Qwik, and Vite itself.
- **Through PostCSS**: Next.js, with Turbopack or webpack; webpack and Rspack through `postcss-loader`, and Rsbuild; Angular; Parcel; and `postcss-cli`.
- **Through the command**: Django and Eleventy.

A tool without a page is not named as supported, and takes the route its build gives it: Laravel takes the Vite plugin through `laravel-vite-plugin`, and a project with no bundler, as a Rails or Hugo site, takes the command.

Rejected: **a webpack and Rspack plugin of `frisket`'s own.** `postcss-loader` already runs `frisket/postcss` in both, and the `dir-dependency` messages it sends make a watching build run again when a template changes, so such a plugin would repeat the PostCSS plugin's delivery for no case it misses. Rejected: **`unplugin`, one plugin for every bundler**, which would be `frisket`'s first runtime dependency, for bundlers the two plugins already reach. A plugin of its own for a tool waits for a case neither plugin serves.

## Delivery

Each package keeps the delivery its documents record; the plugins implement both kinds once, for any source:

- **In place of an import,** `{ replaces }`: each import a source names resolves to the CSS the source writes for it. Vite resolves it through an alias to a file the plugin writes under its cache folder ([Vite plugin](../../packages/styles/docs/internal/vite.md#the-import-is-swapped-by-an-alias)). PostCSS replaces the `@import`. `@codenhub/styles` names `@codenhub/styles`, `/components`, `/native`, and the aesthetics, so each resolves to a trimmed copy. A CSS file's source replaces imports of that file and trims the file itself when PostCSS processes it directly. A stylesheet compiled from Sass, Less, or Stylus replaces no import: each plugin trims the CSS compiled from it where the build hands it over, as [A CSS file](#a-css-file) records.
- **Beside an import,** `{ module, after }`: the source's CSS is a stylesheet of its own. Vite serves it as the virtual module the source names and links it from every HTML entry; PostCSS appends it to the stylesheet that imports `after`, and only to that one, so a project with several stylesheets gets it once. `@codenhub/icons` names `virtual:icons.css` after `@codenhub/icons`, which stays the base rules.

**svg mode stays in `@codenhub/icons`.** `viteIcons({ mode: "svg" })` rewrites `<i>` tags into inline SVG and serves each icon as `virtual:@codenhub/icons/<name>`. It writes no CSS and reads no file list, so it is not a source; it stays the one thing `@codenhub/icons/vite` does, and keeps the optional `vite` peer.

Rejected: **svg mode in `frisket`**, through Vite hooks a source could give. `frisket` would then hold a markup transform for one package, and the source interface would grow a Vite hook for every package to keep stable.

**An import through a tool's prefix is the same import.** Parcel's `npm:`, as `@import "npm:bootstrap/dist/css/bootstrap.css"`, and a Sass `pkg:` URL, as `@use "pkg:bootstrap/dist/css/bootstrap"`, name a package as a bare import does, so a source replaces them like any other import, where the route sees them:

- **PostCSS drops `npm:`** as it drops webpack's `~`. Parcel runs the project's PostCSS config before its own resolver reads the prefix.
- **Vite resolves a `pkg:` URL as Sass does.** Sass's own package importer loads the URL without asking Vite, so the plugin rewrites it before Sass compiles, to the file that importer would reach: by `exports`, the first of the `sass`, `style`, and `default` conditions the package lists; else, for the package itself, its `sass` field, its `style` field, or its index file; else the file below the package, where a path without an extension reaches a Sass file of the same name first. These are the conditions and the order Sass's documentation gives, checked against Sass 1.109.0: `{ "style", "sass" }` in `exports` loads the CSS, and `{ "sass", "style" }` the Sass entry, which no source lists. A `pkg:` URL of a name a `{ replaces }` source names, as `pkg:@codenhub/styles`, becomes the file that source's alias reaches.
- **Under PostCSS, Sass has loaded a `pkg:` URL already.** What it loads is compiled into the stylesheet before PostCSS runs, so there is no import left to replace: a listed `.css` file Sass loads ships whole, as it does through any Sass import. Listing the Sass file itself trims everything compiled into it, the package's rules included, as [A CSS file](#a-css-file) records for a stylesheet compiled from Sass. The one `pkg:` URL that reaches PostCSS is a plain CSS `@import` of a `.css` file, which Sass leaves as written; the plugin resolves it as Sass would and replaces it. The package's documentation gives a Sass project on PostCSS both routes, listing the Sass file first.
- **A `pkg:` URL the Vite plugin does not resolve to the listed file,** as a folder's index file, `pkg:kit/dist` for `dist/index.css`, leaves the listed stylesheet unreached, and the build's warning that no import reached it applies, naming the stylesheet.

Rejected: **warning under PostCSS when a Sass file loads a listed stylesheet by `pkg:`.** The plugin could see the URL only by reading the `.scss` file from disk, which misses one in a partial the file loads, and it would warn for one spelling of a limit every Sass import shares, as `@use "bootstrap/dist/css/bootstrap"` through a load path. Rejected: **finding any listed stylesheet an earlier tool inlined, by the sources of the source map PostCSS receives**, which works only when the build passes a map, and is a check for every import rather than for these prefixes. Rejected: **asking Sass's own importer where a URL leads**, which would make `sass` a dependency of `frisket`.

## Migration and versions

A project moves in two lines: install `frisket` and write its configuration, and replace `chs build`/`chi build` with one `frisket build`, or `viteStyles()`/`postcssIcons()` and the mask mode of `viteIcons()` with one `frisket()`.

- **`frisket` 0.1.0** is published first and by hand, as [Who publishes](./packages-lifecycle.md#who-publishes) requires of a new name. Its Node.js floor is 24, the lowest line CI tests.
- **`@codenhub/styles` 0.13.0**, breaking, the same day: removes `chs` and `/vite`, adds `/frisket`. Its stylesheets and `/tw` do not change.
- **`@codenhub/icons` 0.6.0**, breaking, the same day: removes `chi`, `/postcss`, and the mask mode of `/vite`, adds `/frisket`, and removes `scanFiles` and `scanIconClasses` from its JavaScript API. A project that used the Vite plugin's mask mode also gets the new reading rule:
  - an icon named only in a module loaded from outside the Vite root, such as a linked workspace package, is missing until `content` names that folder;
  - a `content` entry that names no file fails startup;
  - an icon named in a file under the root that no page imports, such as a test, ships;
  - an icon class written in a stylesheet no longer counts as a use.

Each package's optional peer range names `frisket` 0.1.

## Out of scope

- **The Tailwind route.** `/tw` and the icons Tailwind plugin are adapters to Tailwind's own build and read files by Tailwind's rules.
- **One delivery for both packages.** One import bringing both packages' CSS would undo the icons import rule settled in 0.2.0 and the trimmed entrypoints of styles. `frisket` unifies the code, the reading, and the configuration, not what a project imports.
- **The final utility boundary**, work for `@codenhub/styles` that shipped in its 0.14.0.
- **Other commands than `build`, [`why`](#asking-about-a-rule), and [`check`](#checking-the-built-pages).** Each waits for a consumer that needs it.
- **Finding sources.** A project names its sources; `frisket` looks for none in `node_modules`. A package that declares its own source, reached by the project's own `@import` of it, is planned with the generator engine ([roadmap](../../packages/frisket/docs/internal/roadmap.md#planned)): the import is the project naming it.
- **Moving the repository's apps to the route**, done since, as [the roadmap](../roadmap.md#notes) records.

## Implementation notes

- **`@codenhub/file-scanner` stays a separate private package.** It holds nothing about CSS, so keeping it apart lets it serve another tool, or be published, without a rename, as its README records. With one user it is inlined once, so keeping it separate costs a folder, not a copy.
- **No workspace cycle.** `@codenhub/styles` and `@codenhub/icons` depend on `frisket`, for their sources and for the styles build scripts; `frisket` depends on neither, and its tests use fixture sources. The tests that build a project with both packages live in the packages.
- **Releases from CI take an unscoped tag.** The publish workflow lists `frisket@*` beside `@codenhub/*@*`. The placeholder put the name on npm, so `frisket` can be registered as a trusted publisher before 0.1.0, letting the workflow publish it from its tag like any later release.

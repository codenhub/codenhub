---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: "The contract between `frisket`, the public package that builds a project's CSS, and the packages that take part in it through a source, `@codenhub/styles` and `@codenhub/icons` among them: the design rules, the `Source` interface, delivery, and versioning."
---

# CSS build

`frisket` builds a project's CSS: it trims stylesheets and runs package sources, through its command, `build()`, and its Vite and PostCSS plugins. How it does so is `frisket`'s own design, in [its design notes](../../packages/frisket/docs/internal/design.md) and public documentation; this document holds only what packages rely on. What the CSS packages write, and where it sits in the cascade, is [CSS packages](./css-packages.md).

## Design rules

- **One copy of each rule.** Reading files, finding classes, and writing and delivering a stylesheet exist once, in `frisket`.
- **The build tool knows no package.** `frisket` holds no data file, class name, or option of any package. Which rules a package's class writes is that package's code, run through the interface below, so a release of a package never needs a release of `frisket`.
- **Only what a project asked for.** Installing one package never installs another of this repository's packages, and a build writes only for the inputs a project's configuration names, or, when it names none, for the project's own stylesheets. Nothing takes part because it is installed.
- **Less code.** A change to the design removes more code than it adds.

`frisket` is unscoped so installing it and typing its command stay short; it is named after the printing-press sheet cut open only where ink should reach.

- Rejected: `frisket` reading each package's data files itself, which makes three data formats contracts and every package release wait on a `frisket` release.
- Rejected: each package keeping its own command and plugins over `frisket`, so a project using both reads its files twice again.
- Rejected: a public shell beside a private core, two packages and two names for a split nothing needs.
- Rejected: `@codenhub/css-generator`, which a project types at every install and run.
- Rejected: `gampi`, which npm refuses as too similar to `hapi` ([#779](https://github.com/codenhub/codenhub/issues/779)), and `@codenhub/gampi`, which lengthens every install and import.

A package's data files, such as `dist/classes.json` of `@codenhub/styles`, are not a contract: only its own source reads them, so their format changes with the package.

## A CSS file

`frisket` trims a stylesheet to what the project's files show and writes no variant from it: a stylesheet whose classes take variants ships those rules compiled, as `md:card` beside `card`, and they are trimmed like the others.

**A selector does not say which class a rule belongs to.** `:where(.card:not(.flush))` is a rule of `card` that names `flush`, and an intent such as `destructive` appears in the `:not()` of every component's default. Anything that needs a class's own rules, such as a variant or a composition, asks the code that wrote them, or reads them under the precise rule `frisket`'s `@compose` uses.

- Rejected: writing a class's variants by renaming it in every rule that names it, which gives `md:flush` rules `flush` does not have and rewrites every component default under an intent's variant. A utility's rules name only their own class, so a source writes those under a variant safely.

## A source

A source is a package's code that writes the CSS for the classes a project names, where a stylesheet cannot say what they are: an icon class such as `ic-heart/1.5` names a stroke width no stylesheet can list ahead, and each Tailwind utility of `@codenhub/styles` sits among its rules by sort keys a stylesheet does not hold.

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
  /** The rules of `name`, for `@compose`. */
  compose?(name: string): string | undefined | Promise<string | undefined>;
  /** The variants a composed class takes, by name. */
  readonly variants?: Readonly<Record<string, string>>;
}
```

A package exports a function that takes its options and returns its source, as `icons({ families: [lucide] })`. The source writes its rules into its own layer, states its own sublayers, and applies the variants of [CSS packages](./css-packages.md#what-a-package-gives-frisket) through `writeCandidate`, which `frisket` exports with its other helpers. `frisket` checks only the shape of what a source returns.

- **Claiming.** `frisket` reads each file by its language and asks each source's `isClass` about the words in the class role. A word no source claims is read again by its parts around each `:`, `.`, and `/` ([Generator → Decimals and fractions](../../packages/styles/docs/internal/generator.md#decimals-and-fractions)), so `class:primary` finds `primary` while `px-1.5` stays one class. Each source gets only the words it claimed, and a word two sources claim goes to both. Rejected: handing every source every word and part, which keeps `px-1` on a page that names only `px-1.5`.
- **Copies.** A file that starts with `frisket`'s own head comment, or that a source's `isCopy` claims, is not read, since a copy of a shipped stylesheet, as Django's `collectstatic` makes, names every class. Rejected: skipping only `frisket`'s own output, which leaves such a project untrimmed with no message.
- **`compose(name)`** gives the rules of one of its classes, each with `&` for the class wherever it is the subject and inside the `@layer` it belongs in, or `undefined` when `name` is not a class it composes. `frisket` asks the sources in configuration order and takes the first answer. The source decides which rules are a class's own, since the selector cannot.
- **`variants`** is the table `writeCandidate` takes: each variant's CSS by name, with `$s` for the selector and `$b` for the body. `frisket` writes a composed class, and a class inside `@compose`, under a variant any source's table gives, and fails where two sources give one variant different CSS.
- **Options are JavaScript.** Rejected: a source declaring command-line flags that `frisket` passes through, a second, string-typed form of its options that could not name a family a project built itself.

`compose` and `variants` are optional, so a source written for an earlier `frisket` keeps working and adding either is a minor release of the package.

Rejected: sources only, with no CSS file input, which needs a source written for every stylesheet a project wants trimmed.

## Delivery

The plugins implement both kinds once, for any source:

- **In place of an import,** `{ replaces }`: each import the source names resolves to the CSS the source writes for it, through an alias under Vite and in place of the `@import` under PostCSS. The command writes the CSS where a listed stylesheet imports it, or at the source's place in `presets`, before the stylesheets. `@codenhub/styles` names `@codenhub/styles`, `/components`, `/native`, and the aesthetics.
- **Beside an import,** `{ module, after }`: the CSS is a stylesheet of its own. Vite serves it as the virtual module named and links it from every HTML entry; PostCSS appends it to the stylesheet that imports `after`, and only that one. `@codenhub/icons` names `virtual:icons.css` after `@codenhub/icons`, which stays its base rules.

svg mode stays in `@codenhub/icons/vite`: it rewrites `<i>` tags into inline SVG, writes no CSS, and reads no file list, so it is not a source. Rejected: svg mode in `frisket`, which would hold a markup transform for one package and grow the interface a Vite hook per package.

## Versioning

A source imports `frisket`'s helpers, so each package declares `frisket` as an optional peer: a package manager installs nothing for it and reports a `frisket` outside the range. A breaking release of `frisket`'s helpers or of this interface needs a release of each package that widens its range; a release that keeps both needs none.

There is no workspace cycle: the packages depend on `frisket`, for their sources and build scripts, and `frisket` depends on neither; its tests use fixture sources, and the tests that build a project with both packages live in the packages. `@codenhub/file-scanner` stays a separate private package, inlined into `frisket`, since it holds nothing about CSS. The publish workflow takes `frisket@*` tags beside `@codenhub/*@*`.

## Out of scope

- **The Tailwind route.** `/tw` and the icons Tailwind plugin are adapters to Tailwind's build and read files by Tailwind's rules.
- **One delivery for both packages.** One import bringing both packages' CSS would undo the icons import rule and the trimmed entrypoints of styles; `frisket` unifies code, reading, and configuration, not what a project imports.
- **Finding sources.** A project names its sources; `frisket` looks for none in `node_modules`. A package that declares its own source, reached by the project's `@import` of it, is planned with the generator engine ([roadmap](../../packages/frisket/docs/internal/roadmap.md#planned)).

---
status: IMPLEMENTED
last_updated: 2026-12-23
scope: "The contract between `frisket`, the public package that builds a project's CSS, and the packages that take part in it through a preset, `@codenhub/styles` and `@codenhub/icons` among them: the design rules, the `Preset` contract, delivery, and versioning."
---

# CSS build

`frisket` builds a project's CSS: it trims stylesheets and writes the classes of package presets, through its command, `build()`, and its Vite and PostCSS plugins. How it does so is `frisket`'s own design, in [its design notes](../../packages/frisket/docs/internal/design.md) and public documentation; this document holds only what packages rely on. What the CSS packages write, and where it sits in the cascade, is [CSS packages](./css-packages.md).

## Design rules

- **One copy of each rule.** Reading files, finding classes, and writing and delivering a stylesheet exist once, in `frisket`.
- **The build tool knows no package.** `frisket` holds no data file, class name, or option of any package. Which rules a package's class writes is that package's code, given through the contract below, so a release of a package never needs a release of `frisket`.
- **Only what a project asked for.** Installing one package never installs another of this repository's packages, and a build writes only for the inputs a project's configuration names, or, when it names none, for the project's own stylesheets. Nothing takes part because it is installed.
- **Less code.** A change to the design removes more code than it adds.

The generator engine of 0.8 is an exception to **Less code**, by the maintainer's decision of 2026-12-20: before it, each package parsed its class names, ordered its rules, merged them into its stylesheet, and wrote its variants and theme values itself, so a third package doing the same would have copied all of it, against **One copy of each rule**. The engine adds 650 lines to `frisket`'s source, its candidate parsing, ordering, arbitrary-value check, and layout, and its tests 250; the net change across `frisket`, `@codenhub/styles`, and `@codenhub/icons`, source and scripts without tests, is recorded with the ports of the two packages.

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

- Rejected: writing a class's variants by renaming it in every rule that names it, which gives `md:flush` rules `flush` does not have and rewrites every component default under an intent's variant. A utility's rules name only their own class, so a preset writes those under a variant safely.

## A preset

A preset is what a package gives `frisket` for the classes a project names, where a stylesheet cannot say what they are: an icon class such as `ic-heart/1.5` names a stroke width no stylesheet can list ahead, and each Tailwind utility of `@codenhub/styles` sits among its rules by sort keys a stylesheet does not hold. A preset lists rules; `frisket` reads each class into the rule that writes it, orders the rules, and writes them, so no package parses a class name or sorts its rules.

```ts
interface Preset {
  /** Named in messages, as `@codenhub/icons`. */
  readonly name: string;
  /** Where its CSS is delivered; see Delivery. Left out, it is written with the first stylesheet the project lists. */
  readonly delivery?: { readonly replaces: readonly string[] } | { readonly module: string; readonly after: string };
  /** Its layers, in order, declared first. */
  readonly layers?: readonly string[];
  /** Each variant's CSS by name, with `$s` for the selector and `$b` for the body. */
  readonly variants?: Readonly<Record<string, string>>;
  /** `{ name, css, layer?, rank? }` for one class, or `{ root, write(value, candidate), layer?, rank?, negative?, arbitrary?, modifier? }`. */
  readonly rules?: readonly Rule[];
  /** The custom properties its rules read, written when a written rule reads one. */
  readonly theme?: Readonly<Record<string, string>>;
  /** The classes of its stylesheets a page must name to keep them. */
  readonly classes?: Iterable<string>;
  /** The stylesheets it ships for `entry`, each `{ css, keys? }`, with the sort keys its written rules go in by. */
  stylesheets?(entry?: string): readonly PresetStylesheet[] | Promise<readonly PresetStylesheet[]>;
  /** Its whole CSS for `found`, in place of what `frisket` writes from its rules and stylesheets. */
  css?(found: ReadonlySet<string>, entry?: string): string | Promise<string>;
  /** Whether `text`, a project file's, is a copy of a file it ships, which names every class it holds. */
  isCopy?(text: string): boolean | Promise<boolean>;
  /** The rules of one of its stylesheets' classes, for `@compose`. */
  compose?(name: string): string | undefined | Promise<string | undefined>;
  /** What a class does, for `frisket why`; classes starting with `prefix`, for a hint; a sort key in place of the rank's. */
  describe?(name: string): string | undefined;
  suggest?(prefix: string): readonly string[];
  sort?(candidate: Candidate, rank: number): number;
}
```

A package exports a function that takes its options and returns its preset, as `icons({ families: [lucide] })`. The preset writes its rules into its own layers and states them, and its variants are the ones of [CSS packages](./css-packages.md#what-a-package-gives-frisket). `frisket` checks the shape of the preset when the configuration is read, and of its rules the first time it asks about a class. [Writing a preset](../../packages/frisket/docs/writing-a-preset.md) is the full reference.

- **Reading a class.** A class is its variants, each before a top-level `:`, outermost first, at most eight and none twice; then a static rule by name; or a dynamic rule by its longest matching root, with `-` before it when the rule takes `negative`, a named value or one in brackets when it takes `arbitrary`, and `/modifier` when it takes `modifier`. A rule's `write` returns its CSS, a declaration list or rules naming the class `&`, or `undefined` for a value it does not take. No `!important` prefix and no `(--var)` shorthand, matching what `@compose` refuses. Variants stack since the maintainer's decision of 2026-12-21 ([Design](../../packages/frisket/docs/internal/design.md)): each template is applied in turn, so `md:hover:flex` writes `hover` inside `md`.
- **Arbitrary values.** `frisket` checks a bracketed value before any rule sees it, and refuses one that could end its declaration, rule, or `<style>` element, so a class from a project file never writes CSS outside its rule. A rule takes such values only with `arbitrary: true`, by the maintainer's decision of 2026-12-20, so a package that offers none needs no check of its own.
- **Order.** Within a layer, a class sorts by its variant's place in `variants` plus one, times one more than the highest rank, plus its rule's rank, as `@codenhub/styles` sorted before 0.8, then by name, by code unit. So every class without a variant comes before every class with one, and a class under a variant listed later in `variants` after one under a variant listed earlier, which it overrides at equal specificity, as `lg:mt-2` overrides `md:mt-4` when `lg` follows `md`. A class under stacked variants comes after every class under the last-listed of them alone, and before the classes of the next variant. `sort` replaces that key. A shipped stylesheet's `keys` place each written rule among its own.
- **Claiming.** `frisket` reads each file by its language and asks each preset about the words in the class role. A word no preset claims is read again by its parts around each `:`, `.`, and `/` ([Generator → Decimals and fractions](../../packages/styles/docs/internal/generator.md#decimals-and-fractions)), so `class:primary` finds `primary` while `px-1.5` stays one class. Each preset gets only the words it claimed, and a word two presets claim goes to both. Rejected: handing every preset every word and part, which keeps `px-1` on a page that names only `px-1.5`.
- **Copies.** A file that starts with `frisket`'s own head comment, or that a preset's `isCopy` claims, is not read, since a copy of a shipped stylesheet, as Django's `collectstatic` makes, names every class. Rejected: skipping only `frisket`'s own output, which leaves such a project untrimmed with no message.
- **`@compose`.** A class a rule writes composes, its rule's CSS inside its layer. `compose(name)` gives the rules of a class of the preset's stylesheets, each with `&` for the class wherever it is the subject and inside the `@layer` it belongs in, or `undefined`. `frisket` asks the presets in configuration order and takes the first answer. The preset decides which rules are a class's own, since the selector cannot.
- **`variants`** applies to the classes the rules write, and to a composed class and a class inside `@compose`; `frisket` fails where two presets give one variant different CSS.
- **Options are JavaScript.** Rejected: a preset declaring command-line flags that `frisket` passes through, a second, string-typed form of its options that could not name a family a project built itself.

Every member but `name` is optional, so adding one is a minor release of the package. A source written for 0.7, with `isClass` and `css` in place of rules, is still read until 1.0, so a package keeps working until a release of it moves to a preset.

Rejected: presets only, with no CSS file input, which needs a preset written for every stylesheet a project wants trimmed. Rejected: keeping the raw source interface public beside presets, which would keep two contracts for one purpose and every helper a source needs to sort and merge its rules.

## Delivery

The plugins implement both kinds once, for any preset. One that leaves `delivery` out, as a project's own preset in its configuration does, is written with the first stylesheet `stylesheets` lists, on every route.

- **In place of an import,** `{ replaces }`: each import the preset names resolves to the CSS written for it, through an alias under Vite and in place of the `@import` under PostCSS. The command writes the CSS where a listed stylesheet imports it, or at the preset's place in `presets`, before the stylesheets. `@codenhub/styles` names `@codenhub/styles`, `/components`, `/native`, and the aesthetics.
- **Beside an import,** `{ module, after }`: the CSS is a stylesheet of its own. Vite serves it as the virtual module named and links it from every HTML entry; PostCSS appends it to the stylesheet that imports `after`, and only that one. `@codenhub/icons` names `virtual:icons.css` after `@codenhub/icons`, which stays its base rules.

svg mode stays in `@codenhub/icons/vite`: it rewrites `<i>` tags into inline SVG, writes no CSS, and reads no file list, so it is not a preset. Rejected: svg mode in `frisket`, which would hold a markup transform for one package and grow the interface a Vite hook per package.

## Versioning

A preset is typed with `frisket`'s `Preset`, and may import its helpers, so each package declares `frisket` as an optional peer: a package manager installs nothing for it and reports a `frisket` outside the range. A breaking release of `frisket`'s helpers or of this contract needs a release of each package that widens its range; a release that keeps both needs none.

There is no workspace cycle: the packages depend on `frisket`, for their presets and build scripts, and `frisket` depends on neither; its tests use fixture presets, and the tests that build a project with both packages live in the packages. `@codenhub/file-scanner` stays a separate private package, inlined into `frisket`, since it holds nothing about CSS. The publish workflow takes `frisket@*` tags beside `@codenhub/*@*`.

## Out of scope

- **The Tailwind route.** `/tw` and the icons Tailwind plugin are adapters to Tailwind's build and read files by Tailwind's rules.
- **One delivery for both packages.** One import bringing both packages' CSS would undo the icons import rule and the trimmed entrypoints of styles; `frisket` unifies code, reading, and configuration, not what a project imports.
- **Finding presets.** A project lists its presets in `presets`; `frisket` looks for none in `node_modules` and finds none from a stylesheet's `@import`, by the maintainer's decision of 2026-12-20: finding one from an import would run a package's JavaScript at build time because a CSS file names it, which a project never asked for, against **Only what a project asked for**.

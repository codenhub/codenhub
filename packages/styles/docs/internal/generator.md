---
status: APPROVED
last_updated: 2026-11-29
scope: Decisions on a build step that writes, rather than trims, the rules a project's files use.
---

# Generator

## Purpose

A project that does not run Tailwind gets StyleKit's components and its layout and content helpers, such as `stack`, `cluster`, and `auto-grid`, and nothing finer: `class="flex gap-4 mt-6 text-center"` does nothing there. The generator closes that gap. It writes, for the classes a project's files name, the rules of a closed set of utilities, and later the package's own classes too, through the same two routes a project without Tailwind already has: the Vite plugin and `chs build`. It moves from [Roadmap → Possible](./roadmap.md#possible) to Planned by the decisions below, taken by the maintainer on 2026-11-25.

## Decisions

### Which utilities

Layout and spacing (`flex`, `grid`, `gap-*`, alignment, padding, margin), sizing and display (`w-full`, `max-w-*`, `hidden`, `block`, positioning, overflow), and type (size, weight, alignment, line height). That covers most of what a page writes between components.

Left out: colour and border utilities. Colour is what the intent and presentation classes, such as `primary` and `soft`, already own; with both on one page, a `text-red-500` on a `.btn.primary` has no clear owner, and every colour utility would be one more value to keep in step with Tailwind's palette and test.

### Names and values are Tailwind's

A utility the generator writes has Tailwind's name and Tailwind's value: `mt-4` is 1rem here, as in a project that runs Tailwind. The same markup then looks the same on both paths, and a project moves between them without editing a template. A utility whose value cannot be matched exactly is left out rather than approximated.

Rejected: Tailwind's names on the package's own scale, which makes a move between the paths silently change spacing; and names of the package's own, such as `stack-gap-md`, which nobody can bring their Tailwind habits to.

### Variants

The fixed list that the package's axis classes take under `chs build` today, one at a time: `sm`, `md`, `lg`, `xl`, `2xl`, `hover`, `focus`, `focus-visible`, `active`, and `dark`. `md:flex` and `hover:underline` work; `md:hover:underline` does not. No arbitrary values, such as `mt-[13px]`. Past those two limits the generator would be a second Tailwind, and stacking is where the size grows: all 52 of Tailwind's variants measured 197 KB, and the breakpoints stacked on the states another 845 KB ([Build command → No Tailwind utilities, ten variants](./cli.md#no-tailwind-utilities-ten-variants)).

### Delivery

No new command, option, or configuration file. The Vite plugin and `chs build` find utility names the way they find the package's classes, and write their rules into the same stylesheet. A configuration file for look stays [Not Planned](./roadmap.md#not-planned): the generator writes only what the content names, and the same markup renders the same in every project.

### The package's own classes, second

In the same release as the utilities, 0.12.0, the generator also writes the package's own classes, in place of trimming `dist/purge/index.css`. For the same classes its output is the trimmed stylesheet byte for byte, which a test holds. It retires `dist/purge/` (about 324 KB in every install), and it trims the entrypoints that trimming cannot reach without a second data file: `/components` and `/native`.

As built, the package ships each complete stylesheet as it did and one table, `dist/classes.json` (97,046 bytes, 7,120 gzipped), of what the ten variants add to them: the variant rules Tailwind compiles from `/tw`, at the end of the nested `families` layer and at one place in each stylesheet's utilities layer, which the table records ([Build command](./cli.md#the-command-tree-shakes-it-does-not-compile)). `src/trim/own.ts` puts in the variants of the classes a stylesheet defines, and the trim then runs on the result as it ran on `dist/purge/index.css`. `tests/integration/own.test.ts` holds each of the three, so put together, to Tailwind's compile of its `/tw` entry with every class a trim may drop, which is how `dist/purge/index.css` was built. `scripts/build-classes.mjs` fails when what the variants add is not one run of rules at one place, which only a change to `tw/` brings. Utilities are written into the complete stylesheet only: the sort keys of the table below are for its utilities layer.

## What this reverses

[Build command → No Tailwind utilities, ten variants](./cli.md#no-tailwind-utilities-ten-variants) rejects utilities as a fixed subset of Tailwind compiled in advance, wrong for some project whatever it holds. It did not weigh a step that writes only what the content names, which is this one. The rest of that section, the fixed list of variants and the rejection of all of Tailwind's, stands and is adopted above.

## The list, and how it is checked

Tailwind 4 accepts any spacing number, so `mt-13` compiles there; the generator writes a closed list the package chooses, kept in one file, `scripts/lib/utilities.mjs`, 1,395 classes:

- **Keywords** from [Which utilities](#which-utilities), each with Tailwind's names: display (`block`, `inline-block`, `inline`, `flex`, `inline-flex`, `grid`, `hidden`), flex and grid layout (`flex-row`, `flex-col`, `flex-wrap`, `flex-1`, `grow`, `shrink-0`, `grid-cols-1` to `grid-cols-12`, `col-span-1` to `col-span-12`), alignment (`items-*`, `justify-*`, `justify-items-*`, `justify-self-*`, `self-*`, `place-*`, and the `align-content` forms of `content-*`, each with every keyword Tailwind gives it, the `-safe` forms included), sizing (`w-full`, `w-auto`, `w-screen`, `h-full`, `h-auto`, `h-screen`, `min-w-0`, `min-h-screen`), position (`static`, `relative`, `absolute`, `fixed`, `sticky`), overflow (`overflow-*`, `overflow-x-*`, `overflow-y-*`), and text alignment (`text-left`, `text-center`, `text-right`, `text-justify`).
- **Spacing** (padding, margin, gap, the position offsets `inset-*`, `top-*`, `right-*`, `bottom-*`, and `left-*`, and the sizing utilities that take a spacing value): the steps 0 to 12, then 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, and 96, plus `px` and the halves 0.5, 1.5, 2.5, and 3.5 as Tailwind writes them. Margin also takes `auto`, as in `mx-auto`.
- **Type and width** by Tailwind's theme keys: `text-*` for each size, `font-*` for each weight and family, `leading-*`, `tracking-*`, `max-w-*` for each container size, and `underline` and `no-underline`, which the type family takes so that `hover:underline` works.
- **Left out:** a utility that sets a `--tw-*` property other than the nine `tw/theme.css` registers ([Cascade layers](./model.md#cascade-layers)), such as `space-x-*`, since the generator would have to ship its registration too.

The build fails on a name Tailwind does not compile, a name listed twice, one that is a class of the package's own, and one that sets an unregistered `--tw-*` property or nests a rule. `tests/integration/utilities.test.ts` compiles each class, plain and under each of the ten variants, with Tailwind, and compares the declarations with the generator's, after that release's minifier, so a value it only spells another way is not a difference. It loads the compiler through `@tailwindcss/cli` (`tests/integration/tailwind.ts`), as `tests/browser/tw-consumer.spec.ts` does, not through `@tailwindcss/node`, which pins its own `tailwindcss` exactly and so never runs the release the Tailwind workflow installs.

### Decimals and fractions

Until 0.12.0, classes were found as words of letters, digits, `:`, and `-` (`src/trim/classes.ts`), so `px-1.5` and `w-1/2` were never found. Words now take `.` and `/` too, and a word that is not a class is read again by its parts around each, as the words were before, so a class without a dot or a slash, which every class of the package's own is, is found where it was: a project's trimmed stylesheet changes only where a file names a half step, which gains its rule, and loses the rule of the whole step written before the dot, `px-1` in `px-1.5`. Read both ways, the 207 files of the repository's apps and docs gave the same classes. No fraction is on the list yet. It ships in 0.12.0, the release that first ships the generator, as the maintainer decided on 2026-11-29. That reverses a decision of 2026-11-26 to leave them out of that release because adding them later breaks no page. It did not weigh "Versioning" in `docs/specs/packages-lifecycle.md`, which rejects deferring a feature because it is additive, and the change to every trimmed stylesheet only moves to a later release, after projects have adopted the narrower scan.

## Where a utility sits in the cascade

The generated rules go in the `utilities` layer, never `utilities.families`, so they keep beating the family classes, and are merged into the trimmed layer in Tailwind's order: variants, then property order, then property count, then name, the sort `scripts/lib/sort.mjs` already copies from Tailwind 4.3.4. `class="btn mt-4"` then resolves as it does in a project that compiles `/tw`, where a component that sorts later and sets the same property wins. The order is Tailwind's own, read when the package is built: `getClassOrder` ranks the package's classes and the utilities together as Tailwind sorts them when it compiles `/tw`, and the table ships a sort key for each utility and for each rule of the complete stylesheet's utilities layer with its variants put in, about 7 KB together. A key is one number: the class's rank, plus, under a variant, the variant's place in Tailwind's order times the number of ranked classes, so every class under a variant sorts after every class without one, as in Tailwind. A rule's selector does not say which class wrote it, since `.input-group .ipt` is written by `ipt`, so the build compiles each class alone and keys a rule by the class whose output holds its selector; a rule no class writes, such as the plain rules `tw/` always emits, and the nested `utilities.families` layer, which no utility joins, carry none, and the generator leaves them where they stand. Nor does a rule that sets nothing a utility could meet: its place relative to a utility changes no element, so only the rules that set a property a utility sets carry a key, a shorthand and its longhands, such as `margin` and `margin-top`, counted as one property, as are a physical property and its logical twin, such as `width` and `inline-size`. That leaves the nodes Lightning CSS merges, such as two rules of one body under two selectors, and the breakpoint blocks that hold many classes, with nothing to split: a key holds a node whole, and the build fails on a node a utility would sort inside, which only a change to `tw/` brings. The generator, `src/trim/generate.ts`, writes into the untrimmed tree before it is trimmed, so `chs build` and the Vite plugin share it, each utility before the first keyed node that sorts after it, and the rest at the end of the layer. `tests/integration/utilities.test.ts` holds the keys of the utilities to the order the Tailwind workflow's release writes them in. Rejected: moving `scripts/lib/sort.mjs` into `src/` and sorting where the generator runs, which needs each rule's properties at run time, from a second copy of Tailwind's sort that could disagree with it. `getClassOrder` is on `__unstable__loadDesignSystem`, which Tailwind may change in any release; it runs only at the package's build, on the catalog's pinned release, and the test catches a release that sorts another way. A test compiles `/tw` and a mixed page, such as `btn mt-4`, `md:flex`, and `md:primary`, with Tailwind, and holds the order `chs build` writes to it, as `adapter.test.ts` holds the compiled entries.

Rejected: appending the generated rules after the package's, which is cheaper but makes a utility always beat a component of equal specificity, so the same markup would render differently on the two paths.

## Tailwind changing a value

The values are frozen to `TAILWIND_VERSION` in `scripts/lib/compile.mjs`, the release `src/base/` is copied from. The step that extracts them fails when the installed Tailwind is another release, so moving the catalog's Tailwind is one change that copies `src/base/` again and takes the new values on purpose. A changed value changes what a page renders, so it ships in a minor release, as [Roadmap → Versioning](./roadmap.md#versioning) asks. Rejected: following in patches, which a patch may not do; and never following, which lets the two paths drift apart, the thing [Names and values are Tailwind's](#names-and-values-are-tailwinds) rules out.

## What the consumer installs

A JSON table under `dist/`, read through `readPackageFile` as `classes.json` is, so it is not copied into both `cli.js` and `vite.js`: each class's body and sort key, the theme values it reads, and the ten variant wrappers and their order. Measured on Tailwind 4.3.4, `dist/utilities.json` is 78,123 bytes, 12,952 gzipped, under the estimate of 110 to 130 KB made from a draft of the list, since each body is stored once, as declarations, and its selector is written when the generator runs; the code in each bundle is still estimated at 8 to 15 KB. The table also ships the theme values the utilities read that `dist/index.css` does not declare, such as `--container-md`, and the build fails when one it does declare is not Tailwind's value. A body keeps Tailwind's references to the theme, so `mt-4` is `margin-top: calc(var(--spacing) * 4)` on both paths, and every step follows the one `--spacing` token the components read too. The variants are applied when the generator runs: every class compiled ahead under all ten measured 1,366,411 bytes, the size [Build command → No Tailwind utilities, ten variants](./cli.md#no-tailwind-utilities-ten-variants) already rejected. [The package's own classes](#the-packages-own-classes-second) ship in the same release and retire `dist/purge/`, so the table does not add to an install that drops it. The work is string handling and JSON, so the Node.js floor stays at 24.

## How it is built

The package's own build already compiles its source without Tailwind (since 0.10.0), and `scripts/build-classes.mjs` still runs `@tailwindcss/node` when the package is built. `scripts/build-utilities.mjs` runs after it, compiles the list once with the catalog's Tailwind, and writes the table above; it fails when `@tailwindcss/node` resolves a Tailwind other than `TAILWIND_VERSION`. Rejected: a table typed by hand, which repeats Tailwind's values and drifts from them unseen.

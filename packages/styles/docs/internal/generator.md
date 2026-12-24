---
status: IMPLEMENTED
last_updated: 2026-12-21
scope: Decisions on a build step that writes, rather than trims, the rules a project's files use.
---

# Generator

## Purpose

A project that does not run Tailwind gets the package's components and its layout and content helpers, such as `stack`, `cluster`, and `auto-grid`, but `class="flex gap-4 mt-6 text-center"` would do nothing there. The generator closes that gap: for the classes a project's files name, it writes the rules of a closed set of utilities and the package's own classes, through the routes a project without Tailwind already has, `frisket build` and `frisket`'s plugins.

## Decisions

### Which utilities

Layout and spacing (`flex`, `grid`, `gap-*`, alignment, padding, margin), sizing and display (`w-full`, `max-w-*`, `hidden`, `block`, positioning, overflow), type (size, weight, alignment, line height, `truncate`, `whitespace-*`, italics, text transforms), `aspect-*`, and `cursor-*`. That covers most of what a page writes between components. A negative step exists only on margin and the offsets, as in `-mt-4`; `-translate-x-4` and other negative utilities are outside these families.

A utility added after a release is a breaking change, since a project's own class of the same name, such as `.table` or `.truncate`, starts getting Tailwind's rule.

Rejected: colour and border utilities, because the intent and presentation classes own colour, a `text-red-500` on a `.btn.primary` has no clear owner, and each would be one more value to keep in step with Tailwind's palette.

### Names and values are Tailwind's

A utility has Tailwind's name and value: `mt-4` is 1rem here, as under Tailwind, so the same markup looks the same on both paths and a project moves between them without editing a template. A utility whose value cannot be matched exactly is left out rather than approximated.

Rejected: Tailwind's names on the package's own scale, because moving between paths would silently change spacing. Rejected: names of the package's own, such as `stack-gap-md`, because nobody can bring their Tailwind habits to them.

### Variants

The generator uses the same fourteen variants as the precompiled axis classes. They are `group-hover`, `focus-within`, `hover`, `focus`, `focus-visible`, `active`, `disabled`, `motion-reduce`, `sm`, `md`, `lg`, `xl`, `2xl`, and `dark`. `group-hover:` reads the `group` class, a marker that writes no CSS, which a trim keeps on every rule naming it. Generated utilities can stack variants, as in `md:hover:flex`. Precompiled axis classes take one variant at a time. The list, its order, and what each variant writes are held for both CSS packages by the private `@codenhub/style-system`, as [CSS packages → Variants](../../../../docs/specs/css-packages.md#variants) records, and the package's build fails when Tailwind writes one otherwise. No arbitrary values, such as `mt-[13px]`.

Supporting every Tailwind variant and arbitrary value would duplicate Tailwind. Precompiling stacked variants for axis classes would multiply the shipped rules. For generated utilities, only combinations the project uses are written ([The frisket preset → Tailwind utilities and fourteen variants](./frisket.md#tailwind-utilities-and-fourteen-variants)).

### Delivery

No command, option, or configuration file of its own. The trimmed routes find utility names as they find the package's classes and write their rules into the same stylesheet. A configuration file for look stays [Not Planned](./roadmap.md#not-planned): the generator writes only what the content names, so the same markup renders the same in every project.

### The package's own classes, second

The generator also writes the package's own classes. The package ships each complete stylesheet and one table, `dist/classes.json`, of what the variants add to them: the variant rules Tailwind compiles from `/tw`, at the end of the nested `families` layer and at one place in each stylesheet's utilities layer. `src/trim/own.ts` puts in the variants of the classes a stylesheet defines, and the trim runs on the result. `tests/integration/own.test.ts` holds each of `dist/index.css`, `dist/components.css`, and `dist/native.css`, so put together, to Tailwind's compile of its `/tw` entry with every class a trim may drop. `scripts/build-classes.mjs` fails when what the variants add is not one run of rules at one place, which only a change to `tw/` brings. This trims `/components` and `/native` as well as the complete stylesheet.

The rules ship already under their variants rather than plain, because written at run time the breakpoint blocks Lightning CSS merges across many classes would come apart, and the trimmed stylesheet would grow and change order inside a breakpoint ([CSS packages → What a package gives `frisket`](../../../../docs/specs/css-packages.md#what-a-package-gives-frisket)). Utilities are written into all three stylesheets, and the table keys the utilities layer of each, since `/components` holds fewer rules; otherwise a page importing `/native` and writing `mt-4` would silently get no rule.

## The list, and how it is checked

Tailwind 4 accepts any spacing number, so `mt-13` compiles there; the generator writes a closed list the package chooses, kept in `scripts/lib/utilities.mjs`:

- **Keywords** from [Which utilities](#which-utilities), each with Tailwind's names: display and visibility (`block`, `inline-block`, `inline`, `flex`, `inline-flex`, `grid`, `inline-grid`, `contents`, `flow-root`, `table`, `hidden`, `visible`, `invisible`), flex and grid layout (`flex-row`, `flex-col`, and their `-reverse` forms, `flex-wrap`, `flex-wrap-reverse`, `flex-nowrap`, `flex-1`, `flex-auto`, `flex-initial`, `flex-none`, `grow`, `grow-0`, `shrink`, `shrink-0`, `order-1` to `order-12`, `order-first`, `order-last`, `order-none`, `grid-cols-1` to `grid-cols-12`, `grid-rows-1` to `grid-rows-12`, each with `-none`, `col-span-1` to `col-span-12` and `row-span-1` to `row-span-12`, each with `-full`, `col-start-*`, `col-end-*`, `row-start-*`, and `row-end-*` from 1 to 13 and `auto`, and `grid-flow-*`), alignment (`items-*`, `justify-*`, `justify-items-*`, `justify-self-*`, `self-*`, `place-*`, and the `align-content` forms of `content-*`, each with every keyword Tailwind gives it, the `-safe` forms included), sizing (`w-full`, `w-auto`, `w-screen`, `h-full`, `h-auto`, `h-screen`, `h-dvh`, `fit`, `min`, and `max` on `w-*`, `h-*`, and `size-*`, `size-full`, `size-auto`, `min-w-full`, `min-h-full`, `min-h-screen`, `min-h-dvh`, `max-w-full`, `max-w-none`, `max-w-prose`, `max-h-full`, `max-h-screen`), position and stacking (`static`, `relative`, `absolute`, `fixed`, `sticky`, `auto` on each offset, as in `inset-auto`, and `z-0`, `z-10` to `z-50` by tens, and `z-auto`), overflow (`overflow-*`, `overflow-x-*`, `overflow-y-*`), and text alignment (`text-left`, `text-center`, `text-right`, `text-justify`, `text-start`, `text-end`).
- **Spacing** (padding, margin, gap, the offsets `inset-*`, `top-*`, `right-*`, `bottom-*`, and `left-*`, the sizing utilities that take a spacing value, `size-*` among them, and `basis-*`): the steps 0 to 12, then 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, and 96, plus `px` and the halves 0.5, 1.5, 2.5, and 3.5 as Tailwind writes them. Margin also takes `auto`, as in `mx-auto`, and `basis-*` takes `auto`, `full`, and the fractions below. Margin and the offsets also take each step but 0, and the offsets each fraction, negative, as in `-mt-4` and `-top-1/2`.
- **Type and width** by Tailwind's theme keys: `text-*` for each size, `font-*` for each weight and family, `leading-*`, with `leading-none`, `tracking-*`, `max-w-*` for each container size, `underline` and `no-underline`, so that `hover:underline` works, then `truncate`, `whitespace-*`, `italic`, `not-italic`, `uppercase`, `lowercase`, `capitalize`, and `normal-case`.
- **Aspect ratio and cursor:** `aspect-auto`, `aspect-square`, and `aspect-video`, and `cursor-*` with each of Tailwind's keywords.
- **Left out:** a utility that sets a `--tw-*` property other than the nine `tw/theme.css` registers ([Cascade layers](./model-cascade.md#cascade-layers)), such as `space-x-*`, since the generator would have to ship its registration too.

The build fails on a name Tailwind does not compile, a name listed twice, one that is a class of the package's own, and one that sets an unregistered `--tw-*` property or nests a rule. `tests/integration/utilities.test.ts` compiles each class, plain and under each of the fourteen variants, with Tailwind, and compares declarations after that release's minifier, so a value spelled another way is not a difference. It loads the compiler through `@tailwindcss/cli` (`tests/integration/tailwind.ts`), not through `@tailwindcss/node`, which pins its own `tailwindcss` and so never runs the release the Tailwind workflow installs.

### Decimals and fractions

Class words take `.` and `/` (`findClasses`, in `frisket`), so `px-1.5` and `w-1/2` are found. A word that is not a class is read again by its parts around each `.` and `/`, so a class with neither, which every class of the package's own is, is found as before; a page naming a half step or fraction also loses the rule of the whole step before it, `px-1` in `px-1.5` and `w-1` in `w-1/2`. The offsets, sizes, `size-*`, and `basis-*`, the utilities Tailwind takes a fraction on, take 1/2, 1/3, 2/3, 1/4, and 3/4; padding, margin, and gap take none in Tailwind. Rejected: Tailwind 3's set, because its twelfths and fifths are about three times as many classes for values seldom written.

## Where a utility sits in the cascade

The generated rules go in the `utilities` layer, never `utilities.families`, so they keep beating the family classes, and are merged into the trimmed layer in Tailwind's order: variants, then property order, then property count, then name. `class="btn mt-4"` then resolves as it does when compiling `/tw`, where a component that sorts later and sets the same property wins.

The order is read when the package is built: `getClassOrder` ranks the package's classes and the utilities together as Tailwind sorts them, and the table ships a sort key for each utility and for each rule of each complete stylesheet's utilities layer with its variants put in. A key is one number: the class's rank, plus, under a variant, the variant's place in `VARIANTS`, counted from one, times `stride`, the number of ranked classes, which the preset's `sort` computes, so every class under a variant sorts after every class without one, as in Tailwind. A rule's selector does not say which class wrote it, since `.input-group .ipt` is written by `ipt`, so the build compiles each class alone and keys a rule by the class whose output holds its selector. Rules no class writes, such as the plain rules `tw/` always emits, and the nested `utilities.families` layer carry no key and stay where they stand. Only rules that set a property a utility sets carry a key, since another rule's place relative to a utility changes no element; a shorthand and its longhands, such as `margin` and `margin-top`, count as one property, as do a physical property and its logical twin, such as `width` and `inline-size`. That leaves the nodes Lightning CSS merges, such as one body under two selectors and the breakpoint blocks, with nothing to split: a key holds a node whole, and the build fails on a node a utility would sort inside, which only a change to `tw/` brings.

The preset gives each utility to frisket as a static rule, `{ name, css, layer: "utilities", rank }`, and each complete stylesheet with its keys, `keys: { utilities }`; frisket writes each utility before the first keyed node that sorts after it and the rest at the end of the layer. `src/trim/utilities.ts` only reads the table. `tests/integration/utilities.test.ts` holds the utilities' keys to the order the Tailwind workflow's release writes them in, and `tests/integration/generate.test.ts` holds a mixed page, such as `btn mt-4`, `md:flex`, and `md:primary`, to Tailwind's compile of `/tw`.

`getClassOrder` is on `__unstable__loadDesignSystem`, which Tailwind may change in any release; it runs only at the package's build, on the catalog's pinned release, and the tests catch a release that sorts another way.

Rejected: sorting where the generator runs, with `scripts/lib/sort.mjs` moved into `src/`, because it needs each rule's properties at run time and is a second copy of Tailwind's sort that could disagree with it. Rejected: appending the generated rules after the package's, because a utility would always beat a component of equal specificity, so the same markup would render differently on the two paths.

## Tailwind changing a value

The values are frozen to `TAILWIND_VERSION` in `scripts/lib/compile.mjs`, the release `src/base/` is copied from. The step that extracts them fails when the installed Tailwind is another release, so moving the catalog's Tailwind is one change that copies `src/base/` again and takes the new values on purpose. A changed value changes what a page renders, so it ships in a minor release, as [Roadmap → Versioning](./roadmap.md#versioning) asks. Rejected: following in patches, which a patch may not do. Rejected: never following, which lets the two paths drift apart, which [Names and values are Tailwind's](#names-and-values-are-tailwinds) rules out.

## What the consumer installs

`dist/utilities.json`, read through `readPackageFileSync` as `classes.json` is: each class's body and sort key, and the theme values it reads. A body is stored once, as declarations, and its selector is written when frisket writes the rule. It also ships, for each complete stylesheet, the theme values the utilities read that the stylesheet does not declare, such as `--container-md`, or `--font-sans` for `/components`; the preset's `theme` is their union, sorted by name, and frisket writes a value into a stylesheet that reads it and does not declare it. The build fails when one it does declare is not Tailwind's value. A body keeps Tailwind's references to the theme, so `mt-4` is `margin-top: calc(var(--spacing) * 4)` on both paths, and every step follows the one `--spacing` token the components read too. The variants are applied when frisket writes a utility, because every class compiled ahead under every variant is the size [The frisket preset → Tailwind utilities and fourteen variants](./frisket.md#tailwind-utilities-and-fourteen-variants) rejects. A ceiling in `tests/integration/size.test.ts` holds the table. The work is string handling and JSON, so the Node.js floor stays at 24.

## How it is built

`scripts/build-utilities.mjs` runs after `scripts/build-classes.mjs`, compiles the list once with the catalog's Tailwind, and writes the table; it fails when `@tailwindcss/node` resolves a Tailwind other than `TAILWIND_VERSION`. Rejected: a table typed by hand, because it repeats Tailwind's values and drifts from them unseen.

---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: How `@codenhub/styles`' frisket source makes the package's classes composable with `frisket`'s `@compose`.
---

# Composing the package's classes

[`frisket`'s design](../../../frisket/docs/internal/design.md#compose) adds `@compose` to `frisket`, so a project on the canonical route writes `.btn-save { @compose btn primary soft sm; }` where a Tailwind project writes `@utility btn-save { @apply btn primary soft sm; }`. `frisket` asks each source for a class's own rules through the source's `compose` method. This document is what that method returns for this package's classes. Rejected: leaving composition to Tailwind, because the canonical route would then be a way to use this design system and not to build one on it.

## What a composed class must hold

Under Tailwind, with `/tw`, `@apply btn primary soft sm` in `.btn-save` compiles to:

- every rule of each utility's body, with the utility's class replaced by `.btn-save` where it is the subject, as `&` is: `.btn-save:disabled,.btn-save.disabled,…`, `@media (hover:hover){.btn-save:not(…):hover{…}}`, and `.btn-save>*`;
- the zero-specificity resets `btn` carries, with the class inside `:not()` kept: `:where(.btn-save:not(.btn,.primary,…))`;
- `primary`'s contrast rules, and the custom properties `primary`, `soft`, and `sm` set, in `@layer families`, where they are on the shipped classes.

It does not hold rules written outside a utility that name the class, such as `:where(.btn,.ipt,…)` in `components`, `.hint:is(.primary,…)`, or the forced-colours block. A `.btn-save` without `.btn` on the element does not get them under Tailwind either ([Registry](./model-registry.md)).

`compose` returns the same rules, with `&` for the subject, so that moving a project between the two routes changes nothing on the page. `tests/integration/compose.test.ts` holds that against the Tailwind release the package is built with: each composable class alone writes the bytes `@apply` writes, and so does `btn primary soft sm`. A recipe can differ in bytes and not on the page: Tailwind writes every class `@apply` names into one rule, and its minifier drops a declaration the rule repeats, as `ipt`'s `width: 100%`, which `field` sets again, where `@compose` keeps each class's rules apart. The test holds such recipes to the value each property ends with, for each selector.

The order differs too. `@apply` writes the classes in the order Tailwind sorts them, whatever order they are named in; `@compose` writes them in the order named, as [`frisket`'s design](../../../frisket/docs/internal/design.md#compose) defines. The two give the same page whenever no two of the classes set one property on one selector in one layer, which holds for `btn primary soft sm` written in the two other orders checked, `sm soft primary btn` and `btn soft primary sm`.

Only the classes that are `@utility` in `/tw` are composable: the components, the intent, presentation, and modifier classes, and the text and layout helpers. `compose` returns `undefined` for any other name.

## What it needs

- **A table of each utility's owned rules**, built when the package is built from `tw/`, as `dist/classes.json` is. The expansion reads the body of each `@utility`, never `dist/index.css`, where rules owned by other classes name it too. Finding a class's rules by searching the selectors that name it would copy `.input-group>…:not(.btn)` and the forced-colours block, which are not `btn`'s.
- **The subject written as `&`.** `frisket`'s `renameClass`, which `writeCandidate` uses for variants, replaces every occurrence of a class, inside `:not()` and `:is()` too, so `:where(.btn:not(.btn,.primary,…))` would become `:where(&:not(&,…))`, which matches nothing once `frisket` substitutes it. The table writes only the subject as `&`.
- **The layer split.** `btn`'s rules go in `utilities` and the axis classes' in `utilities.families`, as on the shipped classes, or the resets stop working against them. `compose` returns each rule inside its `@layer`.
- **No theme of its own.** `@apply` also writes the theme variables a class reads into `@layer theme`. The table leaves them to the stylesheet the project imports, so `scripts/build-compose.mjs`, which writes `dist/compose.json`, fails on a variable `dist/index.css` does not define, on any CSS `@apply` adds outside the `utilities` and `theme` layers, and on a selector list that names anything beside the class.

## Cost

Each composed class costs what Tailwind's `@apply` writes, about 11 KB minified for a button recipe, paid only by a project that writes one.

The table, `dist/compose.json`, ships in every install, expanded: `box`, `surface`, and `text-control` are written out again under every component that composes them. Rejected for now: a table kept unexpanded, as `@compose box` is in `src/`, and expanded when `compose` is called, because it adds an expansion step to the source for a saving not measured; it can come later without breaking anything.

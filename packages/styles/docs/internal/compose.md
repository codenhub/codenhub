---
status: APPROVED
last_updated: 2026-12-06
scope: How `@codenhub/styles`' frisket source makes the package's classes composable with `frisket`'s `@compose`.
---

# Composing the package's classes

[Composing classes](../../../../docs/specs/css-compose.md) adds `@compose` to `frisket`, so a project on the canonical route writes `.btn-save { @compose btn primary soft sm; }` where a Tailwind project writes `@utility btn-save { @apply btn primary soft sm; }`. `frisket` asks each source for a class's own rules through the source's `compose` method. This document is what that method returns for this package's classes. [The roadmap](./roadmap.md#the-canonical-route-without-tailwind) rejects leaving composition to Tailwind, since the canonical route would then be a way to use this design system and not to build one on it.

## What a composed class must hold

Under Tailwind, with `/tw`, `@apply btn primary soft sm` in `.btn-save` compiles to 21 rules, 177 declarations, about 11.2 KB minified, measured on Tailwind 4.3.4 and 0.13.0:

- every rule of each utility's body, with the utility's class replaced by `.btn-save` where it is the subject, as `&` is: `.btn-save:disabled,.btn-save.disabled,…`, `@media (hover:hover){.btn-save:not(…):hover{…}}`, and `.btn-save>*`;
- the zero-specificity resets `btn` carries, with the class inside `:not()` kept: `:where(.btn-save:not(.btn,.primary,…))`;
- `primary`'s contrast rules, and the custom properties `primary`, `soft`, and `sm` set, in `@layer families`, where they are on the shipped classes.

It does not hold rules written outside a utility that name the class, such as `:where(.btn,.ipt,…)` in `components`, `.hint:is(.primary,…)`, or the forced-colours block. A `.btn-save` without `.btn` on the element does not get them under Tailwind either ([Registry](./model-registry.md)).

`compose` returns the same rules, with `&` for the subject, so that moving a project between the two routes changes nothing on the page. `tests/integration/compose.test.ts` holds that against the Tailwind release the package is built with: each composable class alone writes the bytes `@apply` writes, and so does `btn primary soft sm`. A recipe can differ in bytes and not on the page: Tailwind writes every class `@apply` names into one rule, and its minifier drops a declaration the rule repeats, as `ipt`'s `width: 100%`, which `field` sets again, where `@compose` keeps each class's rules apart. The test holds such recipes to the value each property ends with, for each selector.

The order differs too. `@apply` writes the classes in the order Tailwind sorts them, whatever order they are named in; `@compose` writes them in the order named, as [Composing classes](../../../../docs/specs/css-compose.md) defines. The two give the same page whenever no two of the classes set one property on one selector in one layer, which holds for `btn primary soft sm` written in the two other orders checked, `sm soft primary btn` and `btn soft primary sm`.

Only the classes that are `@utility` in `/tw` are composable: the components, the intent, presentation, and modifier classes, and the text and layout helpers. `compose` returns `undefined` for any other name.

## What it needs

- **A table of each utility's owned rules**, built when the package is built from `tw/`, as `dist/classes.json` is. The expansion reads the body of each `@utility`, never `dist/index.css`, where rules owned by other classes name it too. Finding a class's rules by searching the selectors that name it would copy `.input-group>…:not(.btn)` and the forced-colours block, which are not `btn`'s.
- **The subject written as `&`.** `frisket`'s `renameClass`, which `writeCandidate` uses for variants, replaces every occurrence of a class, inside `:not()` and `:is()` too, so `:where(.btn:not(.btn,.primary,…))` would become `:where(&:not(&,…))`, which matches nothing once `frisket` substitutes it. The table writes only the subject as `&`.
- **The layer split.** `btn`'s rules go in `utilities` and the axis classes' in `utilities.families`, as on the shipped classes, or the resets stop working against them. `compose` returns each rule inside its `@layer`.
- **No theme of its own.** `@apply` also writes the theme variables a class reads into `@layer theme`. The table leaves them to the stylesheet the project imports, so `scripts/build-compose.mjs`, which writes `dist/compose.json`, fails on a variable `dist/index.css` does not define, on any CSS `@apply` adds outside the `utilities` and `theme` layers, and on a selector list that names anything beside the class.

## Cost

Each composed class costs what Tailwind's `@apply` writes, about 11 KB minified for a button recipe, paid only by a project that writes one.

The table ships in every install. Measured on 2026-12-06 with a prototype of `scripts/build-compose.mjs`, which compiles `@utility probe { @apply <name>; }` against `tw/index.css` for each of the 88 utilities in `tw/` outside the aesthetics and keeps the rules that name the probe, with `&` for its class (Tailwind 4.3.4, the 0.14.0 source):

| What                                     | Size     |
| ---------------------------------------- | -------- |
| The table, as JSON                       | 219.2 KB |
| The table, gzip, as the tarball holds it | 13.0 KB  |
| The table, Brotli                        | 9.1 KB   |
| `btn`, `primary`, `soft`, `sm` together  | 11.0 KB  |
| For scale: `dist/classes.json`           | 146.2 KB |
| For scale: `dist/index.css`              | 243.6 KB |

The last of the four agrees with the 11.2 KB Tailwind writes for the recipe, so the prototype finds the same rules. Most of the table is `box`, `surface`, and `text-control` written out again under every component that composes them; the largest entries are `input-group` (13.7 KB), `data-table`, `switch`, and `checkbox`. Kept unexpanded, as `@compose box` is in `src/`, and expanded when `compose` is called, the table would be smaller, at the cost of an expansion step in the source; it is not measured. The maintainer chose on 2026-12-06 to ship the table expanded, as measured, since the smaller form can come later without breaking anything.

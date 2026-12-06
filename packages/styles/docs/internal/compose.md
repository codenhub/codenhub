---
status: DRAFT
last_updated: 2026-12-06
scope: `@codenhub/styles` design for a project's own component classes without Tailwind.
---

# Composing classes without Tailwind

A project that runs Tailwind names a recipe once, as [Presets → Your own component classes](../usage/presets.md#your-own-component-classes) shows:

```css
@utility btn-save {
  @apply btn primary soft sm;
}
```

A project on the canonical route, `frisket` with the package's [source](./frisket.md), has no equivalent: it writes `class="btn primary soft sm"` wherever the button appears, or copies the CSS by hand. [The roadmap](./roadmap.md#the-canonical-route-without-tailwind) rejects leaving composition to Tailwind, since the canonical route would then be a way to use this design system and not to build one on it. This document designs the equivalent. The maintainer chose on 2026-12-06 to design it as a composed class that takes no variant, settled here before any code.

## What a composed class must hold

Under Tailwind, with `/tw`, `@apply btn primary soft sm` in `.btn-save` compiles to 21 rules, 177 declarations, about 11.2 KB minified, measured on Tailwind 4.3.4 and 0.13.0:

- every rule of each utility's body, with the utility's class replaced by `.btn-save` where it is the subject, as `&` is: `.btn-save:disabled,.btn-save.disabled,…`, `@media (hover:hover){.btn-save:not(…):hover{…}}`, and `.btn-save>*`;
- the zero-specificity resets `btn` carries, with the class inside `:not()` kept: `:where(.btn-save:not(.btn,.primary,…))`;
- `primary`'s contrast rules, and the custom properties `primary`, `soft`, and `sm` set, in `@layer families`, where they are on the shipped classes.

It does not hold rules written outside a utility that name the class, such as `:where(.btn,.ipt,…)` in `components`, `.hint:is(.primary,…)`, or the forced-colours block. A `.btn-save` without `.btn` on the element does not get them under Tailwind either ([Registry](./model-registry.md)).

A composed class on the canonical route must write the same rules, so that moving a project between the two routes changes nothing on the page. `tests/integration/` can hold that the way `own.test.ts` holds the trimmed stylesheet to Tailwind's compile.

## Proposed shape

The project writes the recipe in a stylesheet of its own, with the package's directive:

```css
/* src/app.css */
.btn-save {
  @compose btn primary soft sm;
}
```

and names that stylesheet to the source:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default { sources: [styles({ compose: "src/app.css" })] };
```

The source writes each composed class into the stylesheet it writes, as Tailwind would, and keeps the rules of the classes after `@compose` that the composed class needs, whether or not a page names them. `@compose` in the project's file is replaced by nothing there, so the file still works as plain CSS for everything else in it.

Only the package's classes can be composed, and only the ones that are `@utility` in `/tw`: the components, the intent, presentation, and modifier classes, and the text and layout helpers. A composed class takes no variant: `md:btn-save` is not written. Composing a composed class, as `@compose btn-save destructive`, is open below.

## What it needs

- **A table of each utility's owned rules**, built when the package is built from `tw/`, as `dist/classes.json` is. The expansion reads the body of each `@utility`, never `dist/index.css`, where rules owned by other classes name it too. Finding a class's rules by searching the selectors that name it would copy `.input-group>…:not(.btn)` and the forced-colours block, which are not `btn`'s.
- **A subject rewrite.** `frisket`'s `renameClass`, which `writeCandidate` uses for variants, replaces every occurrence of a class, inside `:not()` and `:is()` too, so `:where(.btn:not(.btn,.primary,…))` would become `:where(.btn-save:not(.btn-save,…))`, which matches nothing. The expansion replaces only the subject, as `&` does. `writeUnder`, which wraps a rule in its at-rules, is reusable.
- **The layer split.** `btn`'s rules go in `utilities` and the axis classes' in `utilities.families`, as on the shipped classes, or the resets stop working against them.
- **A way to read the project's stylesheet.** The `Source` interface hands a source the classes found and its import name, nothing else, and `frisket` does not scan stylesheets for classes. This is the one change outside this package; see the decisions below.

## Open decisions

1. **How the source gets the stylesheet.** (a) An option on `styles()`, `compose: "src/app.css"`, read by the source itself: no change to `frisket`, but the Vite plugin does not know to rebuild when that file changes, so a watch hook is needed anyway. (b) A `frisket` hook, `Source.watch?(): string[]`, naming the files a source reads, which the plugins and the command use to rebuild: a minor `frisket` addition that `@codenhub/icons` could use too. (c) A general `@compose` in `frisket` for every source: the largest change, and no other source needs it. Leaning (a) with (b) for watching.
2. **Composing a composed class**, as `@compose btn-save destructive`. Tailwind allows it. Leaning yes, expanded in the order written, with a cycle an error.
3. **Where the composed rules go when the project imports more than one entry**, such as `/components` beside an aesthetic: into the stylesheet that defines the composed classes, the complete one or `/components`, as the utilities do.

## Cost

Each composed class costs what Tailwind's `@apply` writes, about 11 KB minified for a button recipe, paid only by a project that writes one. The table of owned rules ships in every install; its size is to be measured before this document is approved.

---
status: IMPLEMENTED
last_updated: 2026-11-25
scope: `@codenhub/styles` styling model: increased contrast, print, and direction.
---

# Increased contrast, print, and direction

## Increased contrast

Several lines rest below 3:1 on purpose: a field's line at 60% so hover and focus have somewhere to go, the surface line at `--color-border`, a progress track with no edge, an intent's line faded by the soft fill under it, glass's white hairline. `prefers-contrast: more` is the reader saying that trade is the wrong one for them, so under it each of those lines is drawn at 3:1 or more against both its own fill and the page. `tests/browser/contrast.spec.ts` measures every one in both themes; [Accessibility](../accessibility.md#increased-contrast) is the consumer-facing list.

- **A field rests at its whole line.** `--_line-rest` goes to 100% in a `@media` nested in the text control's body, so `@apply ipt` carries it. Hover and focus still move the tone, to the intent's hover and base colours, which are lighter than its strong tone; each measured at 3:1 or more against the page in both themes, the lowest a focused `.info` field on the dark page at 3.06:1. The focus ring is untouched.
- **The neutral line is one slot.** `--color-border` is `var(--_contrast-border, …)`, and the slot is set only under the preference, to neutral-600 in light and neutral-400 in dark. The control grey, neutral-500, is not enough: `box` fades a line by the fill under it, and a neutral `.badge.soft.edged` landed at 2.9:1 against its own tint. A slot the token reads, rather than the token restated in a `@media`, so a consumer's own `--color-border` replaces both and is kept whatever order the sheets load in.
- **An intent's line is its strong tone.** Each intent utility sets `--intent-border` to `--color-<intent>-strong` under the preference. With the resting tone, a `.soft.edged` warning drew at 2.4:1 in light and success at 2.9:1 in dark.
- **A progress track draws its edge.** `--_d-border` goes to 100%; `--ui-border` is still read first, so `.edgeless` wins.
- **Glass goes opaque,** by joining the reduced-transparency and forced-colours branch, and its hairline becomes the control grey: white on an opaque light page is 1.03:1. Its rule ink, which dividers and tables read ahead of the line ink, takes the same grey, or its 20% hairline stays under 2:1. Chunky tile's tile grey, about 2.5:1 in both themes, takes its controls' grey.

Each of these rules has two triggers: the media query, guarded by `:not(:where(:root[data-contrast="standard"] *))`, and the attribute, as `:where(:root[data-contrast="more"] *)`. Both sit inside `:where()`, so the guard adds no specificity and the cascade between rules is what it was with the query alone. Motion follows the same pattern with `data-motion`: a component's rule that stops movement applies under the query unless `full` is set, and under `reduce` or `none`; a rule that also ends its fades applies under `none` only, since the query now means `reduce`. The guard reaches the root itself, as `:where(:root[…], :root[…] *)`, only where the class can sit on `<html>`: the reset, and an aesthetic's region class.

Left alone: text, solid fills, and focus rings, which meet their ratios without it; a border the consumer removed with `.edgeless`; a `.panel`, which draws no line by default and is a region, not a control; and `prefers-contrast: less`, which nothing reads.

The nested `@media` blocks sit last in their rule, and chunky tile's is a rule of its own: `registry.test.ts` reads those blocks' declarations with patterns that stop at the first nested brace.

The attributes are read on `<html>` only, like the media queries they stand in for: a setting the reader made applies to the whole page, and a region that could opt out would take it back from them. Where an attribute value means what a query keyword means, it is that keyword: `data-contrast="more"` for `prefers-contrast: more`, and `data-motion="reduce"` for `prefers-reduced-motion: reduce`, so the value an app copies from the query works. The values with no keyword are words of their own: `standard` and `full` for an app's explicit "no", since the query's `no-preference` would read as "let the system decide", which is what leaving the attribute out does, and `none` for the level below `reduce` that no query has. A value outside these does nothing, and the query decides. Rejected: accepting `reduced` beside `reduce`, a second spelling to keep forever for a typo the matching keyword already prevents.

Rejected: a `.high-contrast` class or a token the consumer sets in place of the preference. The preference is the reader's, stated to the browser, and a class would leave it to each application to wire up. The attributes above do not reverse this: the query still decides when no attribute is set, so no application has to wire anything up, and one with its own settings screen can pass them on, which a page cannot do through a media query. Rejected too: raising the lines for everyone. The quiet resting line is a decision of the default look ([Presentation](./model-presentation.md#presentation)), and the preference is what lets both readers have theirs.

## Print

Paper is the light ground. A browser leaves backgrounds off a printed page unless told otherwise, so a dark page printed its near-white text on no ground, and a filled box printed its contrast label, white, on nothing. Two declarations answer it:

- `theme.css` sets `color-scheme: light` under `@media print` on `:root` and the dark-theme selectors. Every token resolves through `light-dark()`, so this re-resolves all of them, a forced-dark region's included. It is in `theme`, after the scheme selectors and at their specificity, so it beats them and a consumer's utility still beats it. It does not reach a `dark:` utility, which keys on the class and not on the scheme.
- `box` and `.progress` set `print-color-adjust: exact`, so a box prints as drawn. It inherits, so everything inside a box keeps its paint too. `.progress` states it itself because it composes none of `box`, and its bar is nothing but two backgrounds.

## Direction

A component's own left/right is written as a logical property -- `inset-inline-start`, `border-inline-start-width`, `ps-*`/`border-s` and their Tailwind equivalents -- so it mirrors under `dir="rtl"` for free, with no opt-in class. `transform-origin` and `translate` have no logical form; a component whose geometry depends on one mirrors it explicitly under `:dir(rtl)` instead.

This does not apply to a class or attribute that is itself a direction choice an author makes on purpose, such as a tooltip's `data-tooltip-position`. Those name a visual side, not a text direction, and stay physical.

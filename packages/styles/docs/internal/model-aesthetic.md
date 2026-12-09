---
status: IMPLEMENTED
last_updated: 2026-12-09
scope: `@codenhub/styles` styling model: aesthetic.
---

# Aesthetic

An aesthetic declares material: lengths, shadows, shapes, font family, the neutral ink, and the colour depth is cast in. It cascades, and a component resolves each token at its own root with the `var()` fallback that is its default.

## What enters the material contract

The material contract is built for structure, not for a look. A token enters it because it names a real part of what a component is made of -- a part the component already draws, whose material is fixed today -- and because more than one thing can use it: several components resolve it, and more than one look can be made from it. It never enters because one aesthetic asked for it. An aesthetic is a composition of what the contract exposes; one that the contract cannot yet express waits, rather than bending the model to fit.

A token enters only in a form that keeps composition intact -- the axes stay orthogonal, elevation keeps reaching what it scales, a consumer's own utility still beats the families under [Cascade layers](./model-cascade.md#cascade-layers) -- and the rules below. A capability that can only be exposed by breaking one of those is not exposed. Ambient motion is one: a CSS-only package cannot ship the pause control WCAG 2.2.2 requires for motion lasting more than five seconds, so resting animation is not a material token and a consumer who adds it owns its pause mechanism.

Beyond composition, the package strives for three things, in this order: that it **looks good**, that it **works**, and that it is **accessible**. The order settles a conflict; it is not a ranking of what matters. A look is not made worse to buy a contrast ratio, and accessibility is not given away where the look does not need it -- contrast, forced colours, reduced motion and transparency, and focus visibility are kept wherever keeping them costs the look nothing, and each decision that trades one of the three records the trade. A field's resting line is the example: it rests under 3:1 so that hover and focus have somewhere to move it, because a line that rests at full strength leaves both states without a visible change, which costs the look and the function together.

## Material tokens

| Token                     | Fallback                           | Meaning                                                                     |
| ------------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `--ui-corner`             | `--radius-control`                 | Control corner at scale 1; `box` scales it by the step.                     |
| `--ui-corner-surface`     | `--radius-surface`                 | Surface corner at scale 1; `surface` scales it.                             |
| `--ui-corner-tl`          | `1`                                | `0` or `1`: whether the top-left takes the corner.                          |
| `--ui-corner-tr`          | `1`                                | The same, top-right.                                                        |
| `--ui-corner-br`          | `1`                                | The same, bottom-right.                                                     |
| `--ui-corner-bl`          | `1`                                | The same, bottom-left.                                                      |
| `--ui-radius`             | _computed_                         | A complete control radius, taken as written, unscaled.                      |
| `--ui-radius-surface`     | _computed_                         | A complete surface radius, taken as written, unscaled.                      |
| `--ui-scale`              | _the step_                         | Override for the size step the modifiers publish.                           |
| `--ui-corner-shape`       | `round`                            | What the radius draws: an arc, a `bevel` cut, or a `squircle`.              |
| `--ui-radius-pill`        | `--ui-radius`, `--ui-corner`, full | Corner for what is fully round; `.btn.pill` and `.radio` fall back to full. |
| `--ui-radius-tight`       | _small computed_                   | Complete chip radius, used as written when set.                             |
| `--ui-line-style`         | `solid`                            | `solid`, `dashed`, `dotted`, or `double` (3px and up).                      |
| `--ui-rule-style`         | `--ui-line-style`                  | Divider and table rules without changing box edges.                         |
| `--ui-border-width`       | `--border-width`                   | Edge thickness.                                                             |
| `--ui-border-max`         | `100px`                            | Ceiling on the computed edge width.                                         |
| `--ui-ink`                | `--color-border`                   | Neutral line color when no intent is set.                                   |
| `--ui-control-ink`        | `--ui-ink`                         | Neutral line color for controls; read ahead of `--ui-ink`.                  |
| `--ui-rule-ink`           | `--ui-ink`                         | Neutral line color of a table's frame and rules; read ahead of `--ui-ink`.  |
| `--ui-rule`               | _unset_                            | Lines inside a table: unset, head and foot only; `0%` none; `100%` all.     |
| `--ui-shadow-x`           | `0px`                              | Shadow offset, colorless so it inherits safely.                             |
| `--ui-shadow-y`           | `0px`                              | Shadow offset.                                                              |
| `--ui-shadow-blur`        | `0px`                              | Shadow blur.                                                                |
| `--ui-shadow-spread`      | `0px`                              | Shadow spread.                                                              |
| `--ui-shadow-inset`       | _empty_                            | The `inset` keyword, when the edge is an inner ring.                        |
| `--ui-hover-shadow-x`     | `--ui-shadow-x`                    | Shadow offset while hovered.                                                |
| `--ui-hover-shadow-y`     | `--ui-shadow-y`                    | Shadow offset while hovered.                                                |
| `--ui-active-shadow-x`    | `--ui-shadow-x`                    | Shadow offset while pressed.                                                |
| `--ui-active-shadow-y`    | `--ui-shadow-y`                    | Shadow offset while pressed.                                                |
| `--ui-active-transform`   | `scale(0.97)`                      | Transform while pressed; kept under reduced motion, without its transition. |
| `--ui-active-translate-x` | `0px`                              | Press travel into the depth, `-y` too; scaled like it.                      |
| `--ui-shadow-ink`         | `0%`                               | How much of the shadow is the intent's own ink.                             |
| `--ui-halo-blur`          | `0px`                              | Halo blur; `--ui-halo-spread` beside it.                                    |
| `--ui-halo-ink`           | _undefined_                        | Halo's share of the intent colour; undefined, no halo.                      |
| `--elevation-color`       | _theme_                            | The base that ink mixes toward; depth's own colour.                         |
| `--ui-shadow-edge`        | _undefined_                        | Declared, even empty, when the shadow is the edge.                          |
| `--ui-elevation`          | `1`                                | Unitless multiplier over the shadow geometry.                               |
| `--ui-surface-shadow`     | _unset_                            | Complete value; resolved by surfaces only.                                  |
| `--ui-surface-ground`     | `--color-background`               | Ground a surface or a table sits on; how glass goes translucent.            |
| `--ui-bg-alpha`           | `1`                                | Multiplier over fill. No shipped aesthetic thins one.                       |
| `--ui-backdrop`           | `none`                             | Backdrop filter; resolved by surfaces and the data table only.              |
| `--ui-surface-image`      | `none`                             | Painted layer; resolved by surfaces only.                                   |
| `--ui-hover-transform`    | `none`                             | Transform applied on interactive hover.                                     |
| `--ui-clip`               | `none`                             | Silhouette for controls and the tooltip bubble; surfaces take none.         |
| `--ui-clip-tight`         | `--ui-clip`                        | Silhouette for chips.                                                       |
| `--ui-focus-inset`        | _undefined_                        | Inset focus layer width, with a page-colour line inside. Undefined: none.   |
| `--ui-label-weight`       | per component                      | Label weight; `.btn` and `.badge`.                                          |
| `--ui-label-tracking`     | _undefined_                        | Label tracking; undefined is `normal`.                                      |
| `--ui-label-case`         | per component                      | `text-transform`; `.btn` falls back to `none`.                              |
| `--ui-label-shadow`       | per component                      | `text-shadow` with no colour, so it takes the label's.                      |

Tracking stops at a control. `/native` sets body copy's wider tracking on `body`, and Preflight passes `letter-spacing` on to fields under `/tw`, so `.btn` and `.badge` fall back to `normal` and `text-control` sets it: neither the page's tracking nor a container's reaches a label or typed text. The cost is that a container's `tracking-*` does not reach its buttons; a region changes its labels' tracking through `--ui-label-tracking`, which inherits.

The text styles' tracking is also off in a language whose script joins its letters, such as Arabic, where spacing breaks the joins and ligatures, and in one whose script hangs its letters from a headstroke: Devanagari, Bengali, and Gurmukhi, where 0.05em cut the headstroke of every word measured in Chromium and WebKit, and WebKit set a vowel sign apart from its consonant (the evidence is in `typography.rules.css`). Each text style reads `--_script-tracking` before its own value, and a `:lang()` rule sets it to `normal`; the property is registered without inheritance, so a Latin passage inside an Arabic page keeps its tracking. A nested `:lang()` rule in each style was rejected: `@compose` copies the styles into eleven rules, and the fourteen-language list it then had added about 2 KB in each. `/native` also sets `letter-spacing: normal` on such an element, so it does not inherit body copy's. `.label`, `.hint`, `.btn`, and `.badge` read the property ahead of their own tracking too, the last two ahead of `--ui-label-tracking`, so an aesthetic's label tracking is off there as well. Chunky tile's solo class ships without the components, so it carries the language list itself.

`registry.json` records under `material` which utilities read each of the corner, line, halo, surface image, and label tokens, and the surface ground, surface shadow, fill alpha, and backdrop beside them: the tokens a region nested inside glass would otherwise inherit. Every aesthetic names or clears every one of them, and every token any other aesthetic declares, `--elevation-color` and `--ui-focus-inset` included: a token one aesthetic sets is one a region nested inside it inherits. `registry.test.ts` checks the declarations, and `aesthetics.spec.ts` checks that every aesthetic nested inside every other paints a focused button and a card exactly as it does alone.

On a checkbox, key cap, or code chip, an unset `--ui-radius-tight` computes the small default as `min(--ui-radius or --ui-corner, --radius-small)`; an explicit `--ui-radius-tight` is a whole radius, including slash-separated elliptical values, and is not capped. A material that asks for a large chip corner gets one.

The size modifier, `.sm` and `.lg`, is on `.btn`, the three text controls, and `.input-group`, with the button's heights (2rem and 3rem) and text sizes, so a small field and a small button line up; a textarea's height is its rows, and keeps its floor. A size step does not cascade from a container: each element names its size. Density, which does, is [Density](./density.md). Corner scale uses the tighter of a size and padding modifier on the same element; their private steps are restated on each box so a small card does not shrink its children. `.p-xs` sets a step of `0.5`, `.sm` and `.p-sm` `0.75`, and `.lg` and `.p-lg` `1.25`. Depth follows the step down, never up. A public `--ui-scale` overrides the step. A complete `--ui-radius` overrides the computed corner and is not scaled. Four `--ui-corner-*` switches let `.cut-diagonal` and `.cut-diagonal-reverse` place that computed corner; a whole surface radius (as in cyber) bypasses the pattern. A `double` line needs at least 3px to show two strokes. The surface image does not reach controls, where it could obscure a select's chevron or its label. Label shadows take the label's own `currentColor`, rather than an unrelated hue.

Colour-bearing depth and halo are parts rather than completed shadows: a completed value declared on an ancestor would resolve its intent colour there instead of on the nested component. `--ui-halo-ink` is a presence switch; undeclared, the whole layer disappears. Depth scales with elevation while the halo does not, so `.flat` removes depth without extinguishing the glow. In forced colours, the halo, surface image, label shadow, and non-solid line styles reset to the plain treatment. So do the clip, the border ceiling, and the shadow-edge switch: forced colours remove every box shadow, so an edge drawn as an inset ring with the border taken out (`.pixel`) left every box without a boundary. With the ceiling lifted the border is drawn at `--ui-border-width` and the system colours it.

`--elevation-color` is the one row that is not a `--ui-*` slot, and it is here because an aesthetic legitimately names it. The theme declares it, every elevation composes from it, and `--ui-shadow-ink` says how far a component's own intent walks away from it -- so between the two they are the whole colour of depth, and an aesthetic that owns shadows owns both ends of that mix. It is deliberately the depth colour and not the palette. `--color-*` is hue, hue is intent's, and an aesthetic that repaints it reaches components it never meant to -- which is R1, and [R8](#rules-for-aesthetics) enforces the namespace.

The shadow is split so the ink resolves against the component's own intent. A custom property resolves its `var()` references on the element that declares it, so a complete shadow declared on `.neobrutalism` would resolve the container's intent and inherit down already-resolved. Colorless geometry inherits safely, and the component supplies the color -- see [Indirect tokens resolve once](#indirect-tokens-resolve-once):

```css
box-shadow: var(--ui-shadow-x, 0px) var(--ui-shadow-y, 0px) var(--ui-shadow-blur, 0px) var(--ui-shadow-spread, 0px) var(--intent-border);
```

`--ui-surface-shadow` is the complete-value override for the multi-layer case glass needs, where the color is fixed rather than intent-derived. It is scoped to surfaces deliberately: glass's 18px drop shadow given through an unscoped slot would land under every button and chip on the page, the same reach-one-kind-of-component problem `--ui-backdrop` solves, solved the same way.

`--ui-focus-inset` draws focus as an inset layer where a clip removes the outline, and the layer is two tones: the ring in `--focus-ring`, and a 2px line of `--color-background` inside it. `--focus-ring` is the primary colour, so on a `.solid.primary` box the ring alone was painted over its own colour and a focused button was pixel for pixel a resting one. One of the two tones always differs from the fill. The ring follows the box's size step down, as depth does, and the line stays 2px: at the full nine pixels a side, a `.p-xs` icon button kept a two-pixel hole and its icon, drawn over a ring of its own ink, was a quarter in sight.

The outline `reset.css` draws for everything else has the same problem: it sits over the box's own edge, and on a box filled with the ring's colour that part of it vanished. Under a two-pixel line one pixel of ring was left, and neobrutalism's slab covered it on two sides. So `box`'s `:focus-visible` adds a 2px inset line of `--color-background` under the outline, `--_focus-gap`, and `.input-group` does the same under `:focus-within`. It is stepped from the capped fill and drawn only on a box filled past half: on an unfilled one the outline already reads against the page, and a line of the page colour inside a soft field is a stray mark.

`--ui-shadow-inset` carries the `inset` keyword, without which pixel's ring would have to be a complete value and lose the component's own intent. `--ui-shadow-edge` says the inset ring is not a shadow at all but a border drawn where a `clip-path` cannot cut it, so it answers the edge axis the way a real border does. Pointing it at `--_edge` is the whole implementation, because `--_edge` already carries P3's blend and the edge amount as its alpha. It is read for its presence rather than its value, and that is a measured constraint. As a percentage -- `color-mix(in oklab, var(--_edge) var(--ui-shadow-edge), var(--_depth-color))` -- both ends of the mix are themselves `color-mix()` results, and WebKit resolves that nesting as though the percentage were zero: every ring comes out in `--elevation-color` at 8% alpha, in that engine alone. Declaring the token empty and selecting between two single mixes with the guaranteed-invalid fallback idiom keeps all three engines in agreement. An aesthetic nested inside one that declares it clears it with `initial`.

`--ui-hover-shadow-x` and `-y` let an aesthetic move or hold its shadow between rest and hover without the `:hover` selector R3 forbids. `--ui-surface-ground` exists because `--ui-bg-alpha` multiplies the _fill_, and a surface's default fill is 0%: with no ground token a glass card keeps an opaque background and its own blur is invisible behind it.

## Rules for aesthetics

The numbering is stable; R4 and R5 are not used.

- **R1.** An aesthetic declares only material tokens. No aesthetic sets a presentation token, a palette entry, or an intent slot other than `--ui-ink`. Material cascades and is meant to; hue is not, and an aesthetic that writes `--color-*` or `--intent-*` repaints components it never meant to reach.
- **R2.** A component resolves a material token unconditionally. A no-op material value is free -- see [The cost of a no-op](#the-cost-of-a-no-op).
- **R3.** An aesthetic never names a component. It sets tokens. A treatment that genuinely cannot be a token -- an extra painted layer, a text transform -- is a selector list the aesthetic owns, recorded in the registry as `selectors` with a `selectorReason`, so the exception is countable rather than invisible.
- **R6.** An aesthetic declares the whole shadow geometry -- all four parts, or a complete value. The parts resolve independently, so an omitted part can come from another aesthetic in scope or fall through to component- or foundation-owned geometry. That produces mixed material the aesthetic did not author; declaring every part makes its shadow self-contained.
- **R7.** A shadow length is written with a unit, `0px` and not `0`. Elevation multiplies each part, and `calc(0 * 1)` is a number where a length is required: the whole `box-shadow` becomes invalid at computed-value time, which for a non-inherited property means `none`. One unitless zero in an aesthetic removes every shadow it reaches.
- **R8.** An aesthetic declares only what it owns the namespace of: `--ui-*`, its own `--_*` privates, and `--elevation-color`. A knob it publishes to consumers is _read_ with its default as the `var()` fallback, never declared. A declaration beats an inherited value whatever the specificity, so a knob declared on the aesthetic's own class outranks every ancestor including `:root` -- which is where an application themes something, and so is the only place the knob was ever going to be set from.

Where an aesthetic must reach one kind of component and not another, the way to say so is a token only that kind resolves. A surface resolves `--ui-backdrop` and `--ui-surface-shadow`, and a data table resolves the backdrop and the surface ground, because it is a pane of content; nothing else does. That is why glass blurs cards, panels, and tables while controls stay solid, and why its two-layer drop shadow does not land under every button on the page. Adding such a slot costs one line in the components that accept it, and it is visible in those components rather than inferred from a table somewhere else.

A region whose panes show the page behind them grounds a control placed straight in it, too, through a private `--_region-ground` that `box` reads as its default ground. Without it a ghost button in a `.glass` region rested on the page itself, and over a black backdrop a light page's label printed at 1.17:1. Only the outermost box takes it: `box` clears it for everything it holds, so a field in an `.input-group`, a badge in a button, or a control in a card does not lay the pane twice, and glass clears it on every other aesthetic's region, which `registry.test.ts` holds to the registry's list, so the nearest region decides at any depth. Glass's is 69% of the page colour, thicker than a pane's 59%, because a control tints its ground: on 59% a default badge printed at 3.99:1 and a `.solid` field at 3.48:1 in dark over white. It is unblurred, for the layer cost above, and opaque in every arm that makes a pane opaque. `contrast.spec.ts` reads every painted component in the registry over a black and a white backdrop in each arm.

## The cost of a no-op

`clip-path` and `backdrop-filter` can be resolved unconditionally on every component, because applying either at its no-op value costs nothing. Measured in Chromium, Firefox, and WebKit, literal and behind a `var()` fallback:

| Declaration on the host                     | Containing block | Stacking context | Chromium layers, 400 hosts |
| ------------------------------------------- | ---------------- | ---------------- | -------------------------- |
| _(none)_                                    | no               | no               | 4                          |
| `clip-path: none`                           | no               | no               | 4                          |
| `clip-path: var(--ui-clip, none)`           | no               | no               | 4                          |
| `backdrop-filter: none`                     | no               | no               | 4                          |
| `backdrop-filter: var(--ui-backdrop, none)` | no               | no               | 4                          |
| `clip-path: inset(4px)`                     | no               | **yes**          | 4                          |
| `backdrop-filter: blur(2px)`                | **yes**          | **yes**          | **119**                    |

The last two rows are controls: without them the probe would report "no cost" for a broken measurement.

`corner-shape` was measured the same way, with `backdrop-filter: blur(2px)` as the control (a containing block, a stacking context, and 407 Chromium layers for 400 hosts against a baseline of 5). `corner-shape: round`, `corner-shape: var(--ui-corner-shape, round)`, and an active `border-radius: 8px; corner-shape: bevel` all report no containing block, no stacking context, and the baseline 5 layers, in all three engines -- in Firefox and WebKit because neither parses the property yet. Unlike a clip, even the active value costs nothing, so every radius site reads the token unconditionally (R2). `clip-path` never establishes a containing block, even active -- only a stacking context. `backdrop-filter` is the property that does both, and the only one that costs layers. The reason to keep an _active_ clip off every component is different and real: it establishes a stacking context in all three engines and clips descendants, backgrounds, borders, shadows, and the focus outline.

## Indirect tokens resolve once

A `var()` reference inside a custom property's value resolves against the element that **declares** the custom property, not against the element that uses it. A child overriding the referenced token is ignored. Measured identically in Chromium, Firefox, and WebKit, with `--unit: 8px` on the parent and `--unit: 1px` on the child:

| Declaration                                                   | Child override honored? | Result |
| ------------------------------------------------------------- | ----------------------- | ------ |
| `--shape: inset(var(--unit))`, then `clip-path: var(--shape)` | no                      | `8px`  |
| `clip-path: inset(var(--unit))` directly                      | **yes**                 | `1px`  |

This is the mechanism behind every case in this model where a value is declared per component rather than once on a container: `.neobrutalism`'s offset shadow, `.pixel`'s ring thickness, and `--ui-ink` all have to resolve against the component's own intent, so a token carrying one has to be read at the component, not written above it.

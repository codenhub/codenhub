---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: `@codenhub/styles` styling model: axes and presentation.
---

# Axes and presentation

## The axes

**Intent** is what a thing means: a delete button and a save button are the same control doing opposite things. It is a meaning, not a color, which is why `.destructive` is the name and `.red` is not. Two vocabularies share its one slot: semantic (`.success` `.warning` `.destructive` `.info`) says what is _true_ of the thing, and emphasis (`.primary` `.secondary`) how much it _matters here_. Exactly one applies, and semantic outranks emphasis: a delete confirmation's main button is `.destructive`, because losing the warning costs more than losing the emphasis.

**Presentation** is how much of that meaning it shows: how much of the intent fills the element, and whether it draws an edge. The same destructive action is a filled red slab in a dialog and a quiet red word in a settings row.

**Aesthetic** is what it is made of: radius, edge thickness, shadow, silhouette, typography, motion. Swap it and the same markup, intents, and presentations become a visibly different product.

Intent is _what it says_, presentation _how loudly_, aesthetic _in what voice_.

| Axis         | Answers                      | Owns                           | Cascades | Classes                                                                         |
| ------------ | ---------------------------- | ------------------------------ | -------- | ------------------------------------------------------------------------------- |
| Intent       | What does this mean?         | Hue only                       | No       | `.neutral` `.primary` `.secondary` `.success` `.warning` `.destructive` `.info` |
| Presentation | How much of it does it show? | Unitless ratios only           | Yes      | `.solid` `.soft` `.ghost` and `.edged` `.edgeless`                              |
| Aesthetic    | What is it made of?          | Lengths, shadows, shapes, type | Yes      | `.neobrutalism` `.glass` `.pixel` `.chunky-tile` `.cyber` `.sketch`             |

The "Owns" column keeps the axes orthogonal: intent produces only color, so it never changes a shape; presentation only unitless numbers, so it inherits without dragging a resolved color; aesthetic only material, so it restyles a page without knowing what anything means.

Presentation and aesthetic inherit; intent is redeclared by every component at its own root. A container saying "everything below me is quiet and glassy" is useful; one saying "everything below me is a success" would turn a nested destructive button green.

### What makes something an axis rather than a modifier

> **An axis interacts with the other axes in the composition. A modifier composes independently.**

Edge blends against fill: `--_line` fades out by the fill amount (P3), which is why `.solid.edged` and `.solid.edgeless` render one box. Two things that interact inside one expression are one question with two dimensions, not one question and one bolt-on. Elevation multiplies shadow geometry nothing else touches; `.pill` sets a radius nothing else touches; `.sm` sets lengths ([Size](./model-elevation-size-modifiers.md#size)). None of them can change what another axis produces.

So edge stays inside presentation, size and elevation are modifiers, and a new candidate is argued against this sentence.

There is no fourth layer deciding which axes reach which component. Each component reads the axes through the shared composition ([Shared composition](./model-composition.md#shared-composition)) and the registry records which of them it reads.

## Presentation

Presentation answers two independent questions. Each is its own closed set, and exactly one value from each set applies.

### Fill: how much of the intent color fills the box

| Class    | `--ui-fill` | `--ui-fg-on-fill` | Reads as                                                   |
| -------- | ----------- | ----------------- | ---------------------------------------------------------- |
| `.solid` | `100%`      | `100%`            | Filled with the intent color; text is the contrast tone.   |
| `.soft`  | `12%`       | `0%`              | Tinted with the intent color; text is the intent color.    |
| `.ghost` | `0%`        | `0%`              | No fill at rest; text is the intent color. Tints on hover. |

`.ghost` names a fill and only a fill. It is not `.edgeless`: an author who wants no border must not get no background.

A fill class never decides an edge (P5). The line fades toward `transparent` by the fill amount (P3), so a translucent plate shows through its own border as one coat rather than ringed in a second.

### Edge: whether the box draws a line at its boundary

| Class       | `--ui-border` | Reads as                                                       |
| ----------- | ------------- | -------------------------------------------------------------- |
| `.edged`    | `100%`        | A line in the intent color, at the aesthetic's material width. |
| `.edgeless` | `0%`          | No line.                                                       |

The edge is the silhouette and nothing else. Rules inside a component that has an inside are a component modifier, not part of this axis: `.ruled` and `.ruleless` on `.data-table`, backed by `--ui-rule`, a token a container can set to rule a region without classing each table.

Two lines are not decoration and hold at every presentation without `.ruled`: the one under a table head and the one above a foot. They separate the parts of a table from each other. The foot draws its own upward line rather than leaning on the last body row drawing downward, because with rules off that row paints nothing.

Three presentation tokens total. Every value is a percentage, so presentation inherits without carrying a resolved color, and a container sets the look for a subtree while any element opts out.

### What the combinations are for

```text
<button class="btn primary">              solid            primary action
<span   class="badge success">            soft   edgeless  tinted chip
<button class="btn soft edged">           soft   edged     the common web button
<button class="btn primary ghost edged">  ghost  edged     outline button
<button class="btn ghost">                ghost  edgeless  toolbar button
<input  class="ipt soft edgeless" />      soft   edgeless  field sunk into the page
```

Five distinct boxes out of six spellings, none degenerate on a component that draws both a fill and a line. `.solid` collapses the edge question: the line fades out by the fill amount, so at a full fill `.edged` and `.edgeless` render alike, and the playground renders one `Solid` row for the pair.

### The ink is gated by the plate, not tied to the fill

`--ui-fg-on-fill` is what the presentation asks for. What it gets is bounded by how much ink the plate can carry:

```
on-fill = min(asked, max(0%, capped fill * 2 - 100%))
```

Contrast ink is for a plate dark enough to need it. Past a half fill it comes in and reaches full at a full fill; below that the foreground stays `--intent-strong`, the tone chosen to be read on a page. Legibility is not linear in the fill, so the gate is not `min(asked, --intent-fill-max)`. Only neutral caps, and it is the most common intent: a neutral `.solid` button prints `--intent-strong` where a fill-proportional ink would print a weaker mid tone.

`--ui-fg-on-fill` stays the ceiling rather than becoming the result, so the presentation token still decides; derived from the fill alone it would be declared and unread.

The tooltip bubble is off this ramp. `--color-tooltip` and `--color-tooltip-contrast` state the plate and ink of each theme, and `intent.css` resolves the tooltip's no-intent case onto them, lifting the neutral cap with it because the token is a plate rather than an ink. One derivation cannot serve both directions: 20% of the page's ink over the surface tone steps lighter than the surface on a dark page and darker on a light one.

### A capped fill rests on the page

The cap stops the ink, not the plate. A neutral `.solid` fills to 20% of the page's ink, and that 20% needs a ground of its own or it shows whatever is behind it -- glass's backdrop, an image, a filled card around it -- and reads as a tint. So wherever the intent's cap stops the fill short, `box` paints it over the page background:

```
plate  = 100% when the intent's cap stopped the fill, else 0%
ground = color-mix(--color-background plate, the component's own ground)
```

It is a step rather than a ramp, because the two percentages cannot be divided in every engine, and a fill the cap stopped is one the presentation asked to be full. The component's own cap is taken out first, so what it reinterprets stays a tint: a text control's 20% `.solid` wash and a neutral `.card.soft`'s 0% are the same at every intent. A toggle lifts the intent cap, through `--_cap-lift`, so its plate never takes this ground. `.quote` composes its own fill and takes the same step. The generated palette follows: neutral `.solid` is ground-independent like every other `.solid`.

The same kind of step decides the quiet neutral surface. A neutral `.card.soft`, `.panel`, and `.alert` rest untinted on `--color-foreground` rather than on 12% of the page's ink, and `surface` names when: `--_quiet` is 100% for a neutral intent (its cap below 100%) and a resolved fill above 0% and below that cap, else 0%. The three components read it into their `--_fill-cap` and their ground. It is stepped from the resolved fill, not keyed on classes on the element, because presentation cascades: a container's `.soft` and the surface's own are one request and render one plate, and a container's `.ghost` or `.solid` is not mistaken for the quiet default.

Every other step a component takes on presentation is built the same way, from resolved values rather than class keys. `.kbd`, `.code`, and `.pre` drop the neutral wash with `--_fill-cap` stepped from the intent's cap and the resolved fill; `.data-table` rests on its quiet plate by `--_table-quiet`, 100% for a resolved fill above nothing and below full. Rejected: keying them on classes, because a container's `.solid` then reaches a chip's ink and line while its plate stays capped, and a table's head while its body keeps the quiet plate. The one part still keyed on a class is the table's backdrop blur, on `:not(.solid, .ghost)`: a filter cannot be stepped from a percentage, so a table under a container's `.ghost` in a glass region still blurs what is behind it.

### The ink of the plate beneath

Intent does not cascade, so a component with none prints the page's ink, and on a filled parent that ink sits on the parent's fill rather than on the page, where a neutral badge in a `.primary` button is unreadable. So a box whose fill is a plate hands its ink down, and a neutral box inside it prints that ink instead of its own:

```
through = 100% when the box is neutral (its cap below 100%), was handed an ink, holds none, and fills less than half; else 0%
fg      = color-mix(handed ink through, own ink)
```

Whether a fill is a plate is a space toggle the fill classes write beside their numbers: `.solid` sets `--_holds-ink` empty, `.soft` and `.ghost` set it `none`, and a component names its resting answer as `--_d-holds-ink` -- `none` from `box`, empty from `.btn`. `box` turns it into three registered properties (`presentation.css`): `--_held-ink`, the ink handed down; `--_held-on`, whether one was handed; and `--_own-hold`, whether this box holds one. Where the box holds none, the toggle makes their declarations invalid, and an invalid declaration of a registered property that inherits computes to the inherited value, so the ink passes through a box with no plate -- an `.input-group` to the field inside it -- and reaches the next neutral box. `--_own-hold` does not inherit, so the same invalid declaration reads `0%`, which is how a box tells an ink it was handed from one it holds. The toggle is not the fill itself because a percentage cannot make a declaration invalid.

A box that rests on a ground of its own blocks the ink: `surface`, `.kbd`, `.code`, `.pre`, and `.tooltip-icon` restate `--_held-ink` as their own ink and `--_held-on` as their own hold after `@apply box`, so a surface hands ink down only where its fill is a plate and nothing from above passes through it. A text control is never a plate: it restates the two as inherited and its own hold as `0%`, so a field prints the ink handed to it. `box` reads the same ink first in its line, `--_line-ink`, so an edged neutral box on a filled parent draws its line in the parent's ink too. `text-control` draws its own line, so it mixes the ink into its line tone at rest, on hover, and on focus, and an unchecked toggle and a field draw their line in it, the field at its resting fraction until hover, focus, or increased contrast takes it whole.

`.data-table` blocks it for its sections alone: it passes the pair from above through itself, restates it on each child but the `<caption>`, and sets its own hold to 100% so its own text stays off it. Chromium and WebKit lay the caption out beside the plate, on the ground the table stands on, so the caption takes that ground's ink.

Text that is not a box reads the pair as well, wherever the page's grey or the primary ring would land on a plate: a placeholder, a `.hint` with no intent, an `.input-group`'s adornments, a table caption, and `.quote-inline` mix `--_held-ink` into `--color-text-secondary` by `--_held-on`, and the reset's default focus ring mixes it in by `min(--_held-on, 100% - --_own-hold)`, so a box that holds the ink itself keeps the primary ring; on a solid intent surface the grey and the ring would fall under 3:1. A ring a control draws for itself, a toggle's shadow ring and an `.input-group`'s outline, reads `--_plate-ring`, the same mix by `--_held-on` that `box` writes. A box that holds the ink draws the line inside its ring, `--_focus-gap`, in its own ink rather than the page colour, which a neutral `.btn.solid` is filled close to, so its focus shows on any plate without reading the plate's ink. A consumer's `--focus-ring` is not mixed. The reset's `::selection` inverts the plate by `--_held-on`: `--_held-ink` as the highlight and `--_held-plate`, a fourth registered property `box` writes beside the ink, as the selected text. `--_held-plate` is the capped intent over `--color-background`, opaque, rather than `--_bg`, which an aesthetic's alpha thins; under such an aesthetic the selected text is the colour the plate would have on an opaque page. A brand-coloured highlight would vanish on a `.solid.primary` button. Rejected: a `.selection-contrast` class a consumer puts on a solid primary area, because it fixes one intent and only where someone remembers it, while the plate already knows its own ink and colour. An invalid control sets `--intent-fill-max: 100%` with its destructive slots, so it is no longer neutral and keeps its red on a plate; the field inside an `.input-group` restates the neutral 20% on its own `[aria-invalid]` at 0-3-0, since Tailwind emits the control's state after the group's child rule, and prints the plate's ink as an `.input-group.destructive` field does.

The limits, recorded rather than worked around:

- Only a neutral box takes the ink. An intent keeps its own ink, as it keeps its own colour, so its light `-strong` tone is chosen against the one plate every intent lands on, a neutral `.solid` surface at 20% of the page's ink, as well as against the page: at `-950`, every intent's soft, ghost, and hint text holds 4.5:1 there at rest and on hover, which `-800` does not. Stepping the intent's ink toward the plate's instead would have recoloured an intent on a neutral surface, and the same tone on the page and on the plate is the predictable one.
- A `.ghost` table blocks like every table, so on a filled parent it prints the page's ink on that fill: the block is unconditional because a toggle cannot be stepped from the fill.
- A `.hint` with an intent keeps its `--intent-strong`, chosen against the page, so on a solid surface of another intent it can fall to 1.0:1. A placeholder keeps the plate's ink whole rather than a step toward the fill: typed text on a held field barely clears 4.5:1 on a dark `.card.solid.success`, so no step that reads as distinct keeps 4.5:1 on every intent.
- A fill set straight through `--ui-fill`, rather than by a fill class, does not flip the toggle, so it hands nothing down.
- A `.soft` tint is not a plate, so nothing on it is re-inked.

The ink stops at a surface, but the plate still shows through a translucent one: a neutral `.card.ghost` or `.card.soft` on glass inside a `.card.solid.primary` prints over a mix of the page and the plate, where neither the page's ink nor the plate's reaches 4.5:1 on every intent. So a surface on a plate takes an opaque ground. `box` writes a fourth registered property beside the three, `--_on-plate`, from the same toggle and with the same pass-through, and a surface does not restate it, so it still says whether a plate lies beneath after the surface has blocked the ink. `surface` mixes the page background into `--ui-surface-ground` by it:

```
ground = color-mix(--color-background on-plate, --ui-surface-ground)
```

Where no public ground is set the mix is invalid and the component's own default stands, which is already the page background or a quiet tint over it, so only a public ground changes: glass's, liquid's, or a consumer's. The pane is opaque on a plate and frosted everywhere else, and its text keeps the contrast it has on the page, at every intent and in both themes (`contrast.spec.ts`). Rejected: thickening glass's ground everywhere, which removes the material from the case that has no plate under it. The cost, documented in `customizing.md`: a consumer's own ground is replaced too, even an opaque one, so a `.card.ghost` with `--ui-surface-ground: #ffeecc` inside a `.card.solid.primary` takes the page background. Rejected: raising only the ground's alpha, because it needs relative color syntax with a `light-dark()` ground as its origin, unverified at the floor `setup.md` names (Chrome 123, Safari 17.5), and where it fails to resolve the declaration falls back to the component's default.

The same line carries one more ink: that of a neutral box with no fill. An aesthetic whose line is a highlight on a plate has nothing to draw on without one: glass's hairline vanishes from a `.ghost.edged` button on a light page. So `box` mixes `--_bare-ink` into the line by `--_bare`, 100% for a neutral intent resolving to no fill, stepped from the resolved values so a container's `.ghost` counts and an intent's own line is never swapped. `box` clears `--_bare-ink` with `initial` so a nested box does not inherit it; `.btn` and `.badge` point it at `--_unfilled-ink`, a private the region names. Only glass names one, the theme's ink at 55% that is also its control line, and it clears it again on a region of any other aesthetic nested inside, so the nearest region decides.

### Hover is derived, never declared

```
hover fill  = min(100%, resting fill + 14%)
hover color = --intent-hover, always
hover edge  = --intent-hover at the same width
```

One formula, no branches, no tokens beyond `--hover-step`. `ghost` picks up a 14% tint, which makes it a fill name rather than an absence, `soft` deepens to 26%, and `solid` stays full and darkens because the base color changed. An outline button tints on hover; it does not fill.

The hover tones of the four status intents are baked per theme, as `tokens.css` records, each 82% of the base toward its `-strong`. Dark success is the exception: lightened toward its `-300`, the plate either drops the neutral-50 label under 4.5:1 or moves too little to read, so it darkens instead, halfway to `emerald-900`. A solid label holds 4.5:1 under the pointer for every intent, in both themes and under every aesthetic (`contrast.spec.ts`).

Every fill, edged or not, steps visibly from rest to hover in both themes; `soft` in light is the smallest step.

### The edge is never scaled

The edge width comes from the aesthetic and nothing else; no presentation class scales it. Small components need no ceilings, because nothing doubles a border on a 10px progress track.

### What presentation may not do

- **P1.** Presentation declares only unitless numbers and percentages.
- **P2.** Presentation modulates what a component already draws. It never gives a component a part it does not otherwise have.
- **P3.** Any component that draws a line fades it out by the fill amount, toward `transparent` rather than toward its plate -- the plate already runs under the border -- so a filled component has a seamless edge rather than a stray ring, of another colour or of its own tint painted twice.
- **P4.** A component bounds a presentation token only when the composition itself produces a broken result -- not to protect a consumer from a combination they chose. Any bound that survives that test is published. See [the bounds that survive](./model-composition.md#the-bounds-that-survive-and-the-test-for-keeping-one).
- **P5.** A fill class never decides an edge, and an edge class never decides a fill. The axes are independent everywhere, with no exceptions.
- **P6.** A component may bound an axis **input**. It may never rewrite the composed **result**. See [Seams, not rewrites](#seams-not-rewrites).

### Seams, not rewrites

P6 is stated because breaking it is invisible: a component that replaces a composed result drops every term it was composed from, everything still resolves and renders, and two documented classes silently do nothing.

A bound written on an input leaves the axis live:

```css
/* box */
--_edge-amount: max(var(--ui-border, var(--_d-border)), var(--_edge-floor, 0%));
--_edge: color-mix(in oklab, var(--_line) var(--_edge-amount), transparent);

/* text-control */
--_edge-floor: var(--_own-edge);
```

`--_fill-cap`, `--_line-rest`, `--_edge-floor`, `--_line-tone`, `--_bare-ink`, and the held ink (`--_d-holds-ink`, and `--_held-ink`, `--_held-on`, and `--_own-hold` restated after `@apply box`) are the seams. A component that needs something they cannot express needs a new seam, which is one line in `box` and visible there.

**The test that enforces it.** `registry.json` records the axes each component reads, and `tests/browser/axes.spec.ts` asserts it in both directions: an axis the registry calls live must change what the component computes, and an axis it leaves off must not.

### Element or cascade

The surviving edge bounds, and the text control's fill cap, turn on one distinction, the one [the bounds test](./model-composition.md#the-bounds-that-survive-and-the-test-for-keeping-one) draws:

- **A class on a container** is our own cascade reaching something nobody classed. A bound may answer it.
- **A class on the element** is a consumer describing what they want. A bound may not answer it.

CSS has no selector for "this class reached the element by inheritance", so the fill and edge classes record the request themselves. Beside `--ui-fill` and `--ui-border` they write `--_own-fill` and `--_own-edge`, registered in `presentation.css` as not inheriting: a container's class reaches the element through the public tokens and leaves these at their initial values, `0%` and `100%`. A bound reads them:

```css
@utility text-control {
  --_fill-cap: max(6%, min(var(--_own-fill), 20%));
  --_edge-floor: var(--_own-edge);
}
```

The floor is full unless the element's own `.edgeless` lowers it, and the cap is 6% unless the element's own `.soft` or `.solid` raises it to 12% or 20%. `.checkbox` and `.radio` restate the floor as `100%` after `@compose`, and the tooltip bubble reads `--_own-edge` for its floor the same way.

Rejected: rules nested in the utility and keyed on the element's class -- `&.soft`, `&.solid`, and `&.edgeless:where(:not(.checkbox, .radio))` -- because they see only the class. `.my-field { @apply ipt soft }` carries `soft`'s declarations but not the class, so it keeps the 6% cap a container's `.soft` gets, and a variant such as `md:edgeless` writes no `.edgeless`. Written by the utilities, the request travels wherever the utility's body does; see [What `@apply` carries](./model-registry.md#what-apply-carries).

So a `.edgeless` toolbar cannot erase the line of a field inside it, and `.ipt.edgeless` gets exactly the borderless field it asked for. That field does not meet WCAG 1.4.11 at rest -- a 12% tint is 1.31:1 against the page where a control boundary is asked for 3:1 -- which is a consumer's opt-in rather than a default. Recorded in [Accessibility](../accessibility.md).

`.checkbox` and `.radio` do not read `--_own-edge`. An unchecked checkbox is a transparent square and an unchecked radio a transparent circle: removing the line removes the control, so their floor is absolute in both directions and `.edgeless` on them is published as unsupported. They are the only two components that read one presentation axis and not the other.

`.switch.ghost.edgeless` keeps its line too, since without it nothing but the knob marks the track; it renders as `.switch.ghost.edged` and is published unsupported as a distinct look.

### A state declares inputs and lifts bounds; it does not write results

S1 says a state re-declares an input rather than a painted property, and P6 adds the same discipline one level down: an input, not a composed result. `:checked` is the state that exercises both:

```css
&:checked {
  --ui-fill: 100%;
  --ui-fg-on-fill: 100%;
  --_fill-cap: 100%;
}
```

The checked fill is `100%` whatever presentation the element or a container asks for, so a checkbox, a radio, and a switch each have one "on" identity. Presentation instead separates the _unchecked_ plate: `checkbox`/`radio` raise their own resting cap to `40%` (see [the bounds that survive](./model-composition.md#the-bounds-that-survive-and-the-test-for-keeping-one)), matching `.switch`'s, so `.ghost` (0%), `.soft` and the unclassed default (12%), and `.solid` (the cap) read as three distinct plates instead of three shades of one wash. All three toggles rest at `.soft`'s pair (`--_d-fill: 12%`, `--_d-fg-on-fill: 0%`), so an unclassed toggle sits at the quiet tint and `.solid` is what a consumer reaches for to ask for the louder plate.

`:checked` declares full contrast ink beside the full fill: a checked `.ghost` or `.soft` toggle with an opaque plate and an ink still asking for none would render a mark almost the colour of its own background.

It writes the inputs, not private floors, because of the layer map ([Cascade layers](./model-cascade.md#cascade-layers)): `:checked` in `utilities` at 0-2-0 beats every fill class, whose bodies are in `utilities.families`, and a state is the one kind of rule the map lets write a public token from `utilities`, so a consumer's own `[--ui-fill:...]` loses to it, as it loses to `aria-invalid`. A toggle is a void `<input>`, so the inputs reach nothing but its own mark.

Two properties of `box` make that safe. `text-control` does not restate `box`'s fill and ink formulas, because `box`'s ramp sees `--_fill-cap`; the ink ramps in one place. And `box` ramps the ink against the bounded fill _before_ `--ui-bg-alpha` thins it, so a checked toggle under a region that sets it keeps full contrast ink on a thinned plate; `forms.spec.ts` asserts it.

`--_fill-cap` is a private seam. A component writing `--ui-fill` from `utilities` would beat a consumer's utility, which the layer map reserves for state; and `--ui-fill` cascades, so a neutral panel writing `0%` would turn every badge inside it ghost, where a cap bounds the component and stops there.

One intent slot moves with this. `--intent-fill-max` stops neutral at 20% everywhere else, because a neutral fill is the page's own ink and a full one is a slab -- true of a badge, and false of a toggle at rest, where the common case carries no intent class at all and still has to look like a present, interactive control. So each of the three toggles lifts it unconditionally, `--_cap-lift: 100%` in its own body, and `@apply checkbox` carries it. `box` caps the fill by the larger of `--intent-fill-max` and `--_cap-lift`, a private restated `0%` on every box. Rejected: writing `--intent-fill-max: 100%` on the toggles, because it also reads as an intent, so [the ink of the plate beneath](#the-ink-of-the-plate-beneath) passes them by and an unchecked toggle on a solid surface draws its line in the page's ink. The lift keeps a toggle neutral, and `--_through`'s half-fill term keeps a checked one, whose full plate is its own, on its own ink.

### Unsupported values

`.ghost` is not supported on `.kbd`, `.code`, or `.pre`. Those three rest on a ground, which draws the plate whatever the fill says, so `.ghost` changes nothing visible. What is left is `--intent-subtle` alone, a near-page tint that barely tells one intent from another. All three rest at `soft`, which puts a real 12% of the intent over the same ground and separates them.

`.data-table` supports `.ghost`: its plate is a head tone rather than a chip ground, so a ghost table is boundaries and type alone.

`unsupported` is a third thing a component can say about an axis, beside reading and bounding it, recorded in the registry with its reason. The playground, the support surface, does not render those rows, and `axes.spec.ts` drops them from its probe. Unsupported is not unreachable: a container can still cascade `.ghost` onto `.kbd`/`.code`/`.pre`, which is why each keeps its ground, clamping the combination to the nearest supported thing rather than rendering it broken.

`.solid` is unsupported on `.progress`: the value fill is always `--intent-color` at full strength, so a filled track hides how much of it is filled. `.ghost.edgeless` on `.progress` leaves the track with no frame at rest, but it is a degenerate _pair_ a consumer chose, not a whole axis value, so it is documented in prose rather than recorded as `unsupported`. The supported track pairs are `.soft.edged`, the default `.soft.edgeless`, and `.ghost.edged`; `.ghost.edgeless` renders but is discouraged.

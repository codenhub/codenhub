---
status: IMPLEMENTED
last_updated: 2026-11-25
scope: `@codenhub/styles` styling model: precedence, cascade layers, and defaults.
---

# Precedence, cascade layers, and defaults

## Precedence

1. **Aesthetic** supplies the base material.
2. **Presentation** decides how much fill and whether there is an edge.
3. **Intent** colors both.

Modifiers -- [size](./model-elevation-size-modifiers.md#size), and [elevation](./model-elevation-size-modifiers.md#elevation) -- sit above the three, being per-element choices rather than axis membership. State sits above the modifiers: a control that is `:disabled` or `aria-invalid` reads as such regardless of every axis and modifier applied to it. State is a condition rather than a choice, so it is not an axis, but it wins when it collides with one. There is no fourth step: a component does not clamp the composed result, and the bounds it places on inputs are stated where they apply.

**S1. A state re-declares an input, never a painted property.** It sets `--ui-fill`, `--ui-border`, or an intent slot, and lets `box` paint. It does not write `background-color`, `border-color`, or `box-shadow` of its own.

State is where a design system usually grows escape hatches: `:checked`, `:indeterminate`, `.active`, `[data-state]`, selected rows each have an obvious wrong answer -- paint the property directly -- that works in isolation and then ignores the aesthetic, ignores elevation, and loses the hover derivation. S1 closes that. `aria-invalid` and `:checked` follow it; a state that painted `border-color` would look fine in isolation and fail under an aesthetic that draws its edge as an inset ring.

S1 says what a state may declare. It does not say where, and where decides whether the state wins at all. The intent resets are in `components` and the intent classes in `utilities.families`; a state written as `&[aria-invalid="true"]` inside `@utility` lands in `utilities` itself, which beats both, and the class with the attribute gives it 0-2-0 so it also outranks its own component's utility. **A state that writes an intent slot is declared above the intents: in `utilities`, at a specificity that beats its own component.** A consumer's utility setting an intent slot on an invalid field loses to it too, because state wins over every choice.

The cost of the rule is that a state can only express itself in the vocabulary the axes already have. That is the point: if a state needs something the vocabulary cannot say, the vocabulary is missing a slot, and adding the slot fixes it for every state at once rather than for that one.

## Cascade layers

CSS shipped by the package is placed across Tailwind's four cascade layers, in Tailwind's order (with documented unlayered exceptions), on every entrypoint, and every entrypoint states that order before it uses a layer -- a browser orders layers by the first time it meets each name, so a sheet opening `components` first would rank it lowest. This applies to standalone `/components`, `/native`, `/theme`, `/palette`, and aesthetic entries as well as the aggregate: loading an aesthetic before components does not change which layer wins. Built-file browser probes cover Tailwind utilities, plain consumer CSS, and raw entries in Chromium, Firefox, and WebKit.

| Layer                | Holds                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`              | Tailwind's theme, the `:root` foundation tokens, the colour-scheme selectors and the print rule, and `./palette`.                                                                           |
| `base`               | The reset, the native element styles, and the `[hidden]` rule.                                                                                                                              |
| `components`         | The intent floor and both intent resets, and every aesthetic's token class.                                                                                                                 |
| `utilities.families` | The class families as utility bodies: intent, presentation, elevation, corner, size, and the component modifiers. Beside them, the `.neutral` arms and the neutral resets components carry. |
| `utilities`          | Every component, and the seams that must beat their own component.                                                                                                                          |
| _unlayered_          | The `forced-colors` overrides, the closed-`<dialog>` and closed-popover restatements, solo classes, and `@property`.                                                                        |

`utilities.families` is a sublayer of `utilities`, and a layer's own rules beat the rules of every layer nested in it. So every rule written straight into `utilities` -- a component's, or a consumer's own utility -- beats a family class on the same element whatever the specificity, and so does a consumer's unlayered CSS. A consumer's utility and a component contest one layer, by specificity and then source order: components cannot sit below `utilities`, because `@apply` reaches only `@utility` rules and `box`, `surface`, and `text-control` are applied that way.

The families are utilities, with their bodies wrapped in `@layer families` (`presentation.css`, `intent.css`, `elevation.css`, `corner.css`, `size.css`), so that `@apply btn soft` and a variant -- `hover:soft`, `md:lg`, `focus:primary`, `dark:edged`, `md:raised` -- reach them; `exports.test.ts` compiles those five against `./tw`. Rejected: keeping them as plain classes in `components`, where they sat before. A plain class is not a utility, so `@apply` could not name one, and each of those variants compiled to nothing, with no error. Also rejected: bodies written straight into `utilities`, where a family class would contest a consumer's own utility on specificity and source order instead of losing to it.

A component that carries the neutral reset for `@apply` -- `.btn`, `.badge`, `.kbd`, `.code`, `.pre`, `.quote`, `.data-table`, `surface`, `text-control` -- writes it as `@layer families { :where(&:not(<its own classes>, <the six intents>)) {...} }`, beside the intent classes, so an intent applied with it, `@apply text-control info`, wins there on specificity. Left in the component's own layer, the reset would beat every intent applied with it. The tooltip bubble's no-intent plate sits there for the same reason, and the `.neutral` arm that outranks the controls', the table's, and the bubble's `:where()` defaults sits there because the `.neutral` class it answers does.

Where a rule goes follows from what it writes. A rule writing a property or a public token a consumer may set goes in `components` or `utilities.families` (or `theme`, for a foundation token), where a consumer's utility beats it. A rule writing only package privates, or a state, goes in `utilities` at the specificity it needs to beat its own component. State is the deliberate exception to a utility's override: `aria-invalid` and `:checked` win over normal intent and fill classes. Chunky tile's heavier label is a slot (`--ui-label-weight`) because a selector writing its painted weight could neither beat the component in `components` nor yield to a consumer's `font-*` in `utilities`. Inside `utilities`, a default that a consumer's utility on the same element should beat is written at zero specificity: `.label`'s type at `:where(&)`, and `.data-table`'s cell padding and alignment at `:where(& :is(th, td))` and `:where(& th)`. Tailwind emits its own utilities before the package's, so at 0-1-0 `.label.text-sm` stayed 16px, and at 0-1-1 `p-0` or `text-center` on a cell lost.

Neutral soft surfaces use a private `--_d-surface-ground` instead of writing the public `--ui-surface-ground` in a component utility: the latter would overrule `.glass` on the same element and leak its inherited ground into nested ghost cards. Under glass, neutral soft cards, panels, and alerts therefore become glass too. `surface` resets the private at each component root. Form seams that must beat their own utility share `utilities` at greater specificity. Solo classes stay unlayered to beat foreign components' unlayered zero-specificity rules; consumer Tailwind utilities do not override them, while the presentation, intent, and elevation classes reach them through the tokens those classes set. Accessibility overrides and the closed-dialog and closed-popover restatements stay unlayered because they must beat components regardless of layer. Centring an open dialog is a default rather than behaviour, so `surface` carries it at zero specificity, in `utilities` for the package's surfaces: it beats a `base` reset such as Preflight's `margin: 0`, and a consumer's margin utility or unlayered CSS beats it, so a dialog can still be placed.

`integration/exports.test.ts` holds every built entrypoint to the order and to the unlayered allowlist, and `browser/layers.spec.ts` asserts a consumer's override on the raw files a non-Tailwind consumer links.

## Defaults

Every component declares its resting pair in the registry. There is no "plain" and no implicit default: a component with no presentation class renders the pair the registry names for it, and that pair is published.

| Component                    | Default        |
| ---------------------------- | -------------- |
| `.btn`                       | solid edgeless |
| `.ipt` `.textarea` `.select` | ghost edged    |
| `.input-group`               | ghost edged    |
| `.checkbox` `.radio`         | soft edged     |
| `.switch`                    | soft edged     |
| `.card`                      | ghost edged    |
| `.panel`                     | soft edgeless  |
| `.alert`                     | soft edged     |
| `.data-table`                | soft edgeless  |
| `.tooltip`                   | solid edged    |
| `.pre` `.code`               | soft edgeless  |
| `.kbd`                       | soft edged     |
| `.badge`                     | soft edgeless  |
| `.quote`                     | ghost edged    |
| `.progress`                  | soft edgeless  |
| `.skeleton` `.divider`       | n/a            |

Four of those name a ground as well. `.pre`, `.code` and `.kbd` are not transparent at rest -- each is a quiet tinted block -- and that tone is not a fill of the component's intent, it is `--intent-subtle`. They rest at `soft` over `--_d-ground: var(--intent-subtle)`, the mechanism `surface` uses for its own ground, so the plate is 12% of the intent over that tone and `.solid` fills with the intent. The tooltip bubble names one too, and reads `--ui-surface-ground` ahead of it so a glass tooltip stays glass. The registry records the ground beside the pair.

Everything else rests on nothing, and `box` says so on itself: it declares `--_d-ground: transparent` rather than leaving the value to the `var(--_d-ground, transparent)` fallback in its fill blend. The token inherits like any custom property, so a `surface` setting it to an opaque plate would reach every box nested inside -- a `.ghost` button in a card would blend its zero fill over the page colour and paint an opaque slab where it asked for no fill. An own declaration on `box` beats the inherited one, so a nested control keeps its own ground; the four components above restate theirs after `@apply box` for the same reason.

These authored defaults are decisions, not derivations -- there is no rule that produces them. Each is stated in one place rather than hidden as a `var()` fallback in the middle of a component.

### Resting defaults

`box` states what a box rests as when nothing says otherwise: `--_d-fill: 0%`, `--_d-fg-on-fill: 0%`, `--_d-border: 0%`, `--_d-elevation: 1`, and `--_d-holds-ink: none` -- no fill, no line, the ordinary depth, and no ink handed down. They are stated on the element rather than left to the `var()` fallbacks, for the reason `--_d-ground` is: `--_d-*` inherit like any custom property, so a bare `box` inside a `.btn` rested as the button did, with a full fill and the button's line.

A component writes its own after `@compose box`. The `@compose` inlines `box`'s declarations at that point, and the later declaration in one rule wins, so a value written above the `@compose` is overridden by the very utility it was meant to specialise. The no-op restatements of `--_fill-cap`, `--_edge-floor`, `--_bare-ink`, and the scale steps in `box` are there for the same inheritance, so a nested box reads its own presentation rather than its container's reinterpretation of one.

### `.input-group` owns the box; the control inside gives it up

`.input-group` is the composition that carries an icon or affix. It is a wrapper that takes the whole of `box` through `text-control`: the group draws the border, radius, fill, focus treatment, invalid and disabled state. The control inside it switches its own paint off -- `--_fill-cap: 0%`, `border: none`, no background, no shadow, and its `:focus-visible` ring suppressed -- so the boundary is drawn once, by the group. A one-row control gives up its height too, stretching to the group's inside with no block padding, so the group is `--control-height` like a lone field rather than that plus its own line. It reads the same axes and the same bounds a lone `.ipt` does, so `.input-group.soft.edgeless` is the sunk field and a `.solid` container is still capped at `6%`. The one paint the control keeps is its typed text, and that is the group's intent: the control's `--intent-strong` inherits from the group rather than resetting to neutral, so `.input-group.success` and an invalid group print their text as a lone `.ipt.success` and a lone invalid field do, and an intent class on the control inside does not reach it. Icons are the consumer's: the package paints none, because a `data:` URI resolves no custom property and could not follow the theme or fit every aesthetic.

The package ships no icon or spinner artwork at all; `@codenhub/icons` owns that. A spinner is composed like an alert or field icon. Rejected: drawing loader variants as `data:` masks, with still copies for reduced motion, which is about 9 KB of source duplicating the `svg-spinners` family `@codenhub/icons` already ships, and a second place to maintain the same artwork. The cost: `svg-spinners` artwork keeps moving under reduced motion, where a still copy would show a still frame; `ic-anim-spin` on a static glyph does stop. The checkbox tick and indeterminate dash are the one exception, because an `<input>` cannot hold a child element and its mark can only come from the stylesheet.

Two deviations from a lone field, both because a `<div>` is not a control. `:focus-within` stands in for `:focus-visible`, so the ring also shows on a mouse click. And `:has()` bridges an inner control's `aria-invalid` or `disabled` to the group, because a wrapper cannot see a descendant's state otherwise. Focus on any other child -- the clear button, a toggle -- is focus on that control, so it keeps its own ring and the group drops its own. The field is a text control: every rule that bridges an inner control's state names the text controls and leaves out the toggles and the button-type inputs, so a checkbox beside the field neither dims, reddens, nor rings the group as its field would: Enter presses the button rather than typing into the field, and the ring marks what a key reaches. The drop is a separate `:has()` rule rather than a `:not(:has())` on the ring, so an engine without `:has()` keeps the ring and shows two. Under forced colours the field's own `Highlight` ring is unlayered, so the group suppresses it in the same unlayered block. The group draws that ring itself instead, `2px solid Highlight` two pixels outside its border, nested in its `:focus-within`. `:has(:focus-visible)` is not used for the ring: the inner control only matches `:focus-visible` while the document itself has focus, which makes the ring flicker out whenever focus leaves the page.

### Components that do not take the whole of `box`

Five of them, and the registry says which rather than leaving it to be found by reading CSS. Two are indicators: `.divider` is a line rather than a box with an inside, and `.skeleton` is a single placeholder gradient. None has a track separate from a value and none reads box presentation. `.progress` alone has a frame holding a measured value: its track takes fill and edge while the value stays at full-strength intent colour. Its `--ui-border-width` override reaches the track just as it reaches other edged components.

`.quote` and `.progress` each compose none of `box`, but both still read `fill` and `edge` -- they reimplement the formula rather than taking it whole. `.quote` cannot take it because `box` draws a border on four sides and a quotation wants one; a radius, a clip and a shadow are inert on a left bar as well, so what is left of `box` after removing the border is not worth composing. `.progress` cannot because its value fill is a `::after`, not the element's own background, so there is nowhere for `box`'s single `--_bg` to land without also painting behind the value it measures. Only the track -- the element's own box -- composes the formula; the value fill stays `--intent-color` at full strength, the same contract `.skeleton` has.

The cost is that each reimplements the fill and the edge blend, and every copy has to agree with `box`. Each registry entry says so, so an edge change knows how many places it has: `box`, `.quote`, and `.progress`.

`.data-table` takes the frame -- border and plate, with a surface's corner rather than a control's, since it is a pane of content -- and paints its head, cell rules and row hover from private tokens, because none of those have an equivalent on the three axes. Nothing clips it. Chromium and WebKit lay a `<caption>` out inside the table's own box while painting the plate and the frame around the rows alone, so anything acting on the whole box spans the caption: an `overflow: hidden` would round the caption's corners and leave the head's square, and cut the caption's first letter. The corner cells take the table's corners instead -- each section and row inherits them, and each corner cell takes its own as a longhand -- and the head plate and row hover are painted on cells, which those corners round. A cell spanning rows into a corner is not reached. Glass's backdrop and liquid glass's layers act on the whole box, so under either a caption sits on the pane in those two engines; that is recorded rather than worked around.

Both carry the reason in `registry.json` next to the decision, so a further exception has to be argued for in the same place rather than appearing quietly in a stylesheet.

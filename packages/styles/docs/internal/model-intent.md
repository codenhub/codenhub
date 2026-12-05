---
status: IMPLEMENTED
last_updated: 2026-11-25
scope: `@codenhub/styles` styling model: intent.
---

# Intent

Seven slots, seven classes, no cascade, and a zero-specificity reset that lets an element's own intent class win over an inherited value. The neutral values are also declared at `:root`; see [The root floor](#the-root-floor).

| Token               | Meaning                                                   |
| ------------------- | --------------------------------------------------------- |
| `--intent-color`    | The intent's base color. What a fill is made of.          |
| `--intent-contrast` | Readable color on top of a filled `--intent-color`.       |
| `--intent-hover`    | The intent's hovered base color.                          |
| `--intent-strong`   | The intent printed on a page, wherever a fill is partial. |
| `--intent-subtle`   | Low-emphasis tone; tinted surfaces and tracks.            |
| `--intent-fill-max` | How far a fill of this intent may go. 100% but neutral.   |
| `--intent-border`   | Line color; the quiet border gray with no intent set.     |

The shared reset declares:

```css
--intent-border: var(--ui-ink, var(--color-border));
```

An aesthetic sets `--ui-ink` to substitute its own neutral line color, and an intent class still overrides the whole slot, so a destructive control keeps its red edge under any aesthetic. A bare `<input>` under `.pixel` gets the silhouette and the ink, because the ink resolves against the component's own intent.

Controls -- the text controls, `.input-group`, and the toggles -- read `--ui-control-ink` ahead of it (`var(--ui-control-ink, var(--ui-ink, var(--color-control-border)))`), because the theme keeps a control border apart from a surface border and an aesthetic's surface line is not always a control's boundary. Glass's hairline leaves a light-theme unchecked checkbox at 1.45:1 against the page, and chunky tile's surface grey leaves a field below 3:1. Their separate control inks preserve their surface treatment while making controls visible. The ink aesthetics -- neobrutalism, pixel, cyber, and sketch -- name the theme's `--color-control-border` there: their ink is near-black on light and near-white on dark, which is `--color-primary` in both themes, and a resting neutral toggle or field drawn in it reads as loudly as a primary one. Every aesthetic names the token rather than clearing it, so a region nested inside glass or chunky tile does not inherit theirs. The rule is `:where()` for the unclassed case and `.neutral` beside it at 0-2-0, as the tooltip bubble's is: `.neutral` alone carries 0-1-0 and would beat the `:where()`, so a `.neutral` field under glass would draw the hairline an unclassed one does not.

Typed text in `.ipt`, `.textarea`, and `.select` is `--intent-strong`, not `--intent-color`. A field's plate is at most a wash -- a ghost field shows the page through, and `.solid` caps at 20% -- so the text is printed on a page, which is what the strong slot is for. The base colour is a fill colour and fails WCAG 1.4.3's 4.5:1 as text there: a ghost `.warning` field measured 3.06:1 in the light theme, and ghost `.success`, `.destructive` (so an invalid field), and `.info` 3.69:1, 3.27:1, and 3.07:1 in the dark one, lower still on the soft and solid washes. The invalid state redirects `--intent-strong` with the other slots so an invalid field's text stays destructive, and `--intent-contrast` and `--intent-subtle` too, so an invalid toggle is a destructive one in every part: left neutral, a checked invalid checkbox in the dark theme drew the near-black neutral mark on its red plate at 3.28:1. The line, ring, and fill still read `--intent-color` and `--intent-border`; only the ink moved. A `.hint` with a named intent prints `--intent-strong` for the same reason: it is text on the page, and `.hint.destructive` printing `--intent-color` measured 3.28:1 in the dark theme. Every named intent is wired, so a hint can confirm (`.success`) or warn (`.warning`) as well as report an error; a hint is not a component, so only a class on the hint colors it.

A table's lines read `--ui-rule-ink` the same way, ahead of `--ui-ink`, because they are drawn on a plate rather than at a pane's edge against the backdrop. Glass's hairline vanishes on a table's light plate, so glass names a rule ink, the theme's ink at a fifth; every other aesthetic clears it, and a bare `<table>` reads it as `.data-table` does.

The resting text-field line stays partially blended: making it full strength would push the measured rest-to-hover colour step on most hued fields below a visibly distinct change. `.progress` keeps its quiet `.soft.edgeless` track rather than a heavy outline; its measured value, not the track, conveys the quantity. `.ghost.edged` is available for a stronger frame. Neither default makes a blanket 3:1 boundary promise under every aesthetic; [Accessibility](../accessibility.md) records the limits.

## What intent may not do

- **I1.** Intent declares color and nothing else. No intent class may set a length, a ratio, a shadow, or a shape.
- **I2.** Exactly one intent applies, and semantic outranks emphasis.
- **I3.** Intent does not cascade **into a component**. Every component redeclares the neutral defaults at its own root, at zero specificity, so an element's own intent class wins and an inherited one loses. The neutral values also sit at `:root` as the floor for everything else; the per-component redeclaration is what keeps that floor -- and any ancestor intent -- out of a component. See [The root floor](#the-root-floor).
- **I4.** An intent class is never also a component. `.destructive` says destructive; it must not additionally mean "helper text". Where a component needs both, the component carries its own class and takes the intent alongside it.

One deliberate exception to I3: table rows inherit their table's intent rather than resetting it, because a row is part of a table rather than an independent component. A row carrying its own intent class still wins.

## The root floor

`box` reads `var(--intent-color)` and the other slots except `--intent-border` with no fallback, so an element that resolves none of them composes from an undefined value -- and an undefined `var()` inside `color-mix()` invalidates the whole declaration, so the element paints nothing. Every registered component is in one of the two resets, so this only bites a component reached another way: `@apply code` on a consumer's own `.prose code`, a bare `<code>` with no native stylesheet loaded, anything the package's selector lists do not name.

The neutral values are declared at `:root` to close that. It is a floor, not a barrier, and the distinction is why it does not reopen I3:

- **A floor** is an inherited value. It applies only where nothing sets the slot on the element itself.
- **A barrier** is a rule matching the element. `.neutral`, the two `:where()` resets, and every intent class are barriers -- each sets the slots _on the component_, which beats any inherited value whatever its specificity, floor and ancestor intent alike.

So a registered component is unaffected: its own reset still fires, and `.success` on a container still cannot reach it. An unnamed `@apply` target composes neutral instead of nothing, or picks up an ancestor's _explicit_ intent if one is in scope.

The floor leaves one slot out: `--intent-border`. Neutral's line is `var(--ui-ink, var(--color-border))`, and an aesthetic sets `--ui-ink` on its own class, never on `:root`, so the floor would resolve it to the theme's grey before any aesthetic was in scope and hand that grey down. A bare `box` under `.neobrutalism` drew a grey line and a grey slab beside a `.neutral` sibling's black ink. Its readers -- `box`'s line, depth colour, and halo, `.quote`'s bar, and `.data-table`'s rules -- write the same chain as their `var()` fallback instead, so it resolves on the element, where the aesthetic is. The other slots read `--color-*` tokens, which a consumer may also set below `:root`; an unnamed `@apply` target composes those from the root values. Moving them off the floor too would need the same fallback at every reader, including the components that read a slot directly.

The cost is a fourth copy of the neutral mapping, after `.neutral` and the two resets. CSS has no "use the root value, ignore what's inherited" primitive, so the barriers cannot reference the floor -- they restate it. `registry.test.ts` holds all four copies to the same slots, the floor to all but `--intent-border`, and fails the build on drift.

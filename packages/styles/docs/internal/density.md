---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: "Density in `@codenhub/styles`: the few inherited tokens every component size derives from, how `.sm` and `.lg` are ratios of them, and the `.compact` and `.density-default` presets."
---

# Density

## Purpose

An app interface used all day, such as a settings screen, an admin table, or a sidebar, wants smaller controls, text, and padding than a page a visitor reads once. A dense UI is the same components at smaller sizes, not a second design, so density is not a variant or an aesthetic: it is three inherited tokens every component size derives from, and a preset that sets them, on `:root` for a whole app or on one region. Shipping the preset, rather than documenting its values, keeps a family of apps at the same density without each overriding the package's internals ([#759](https://github.com/codenhub/codenhub/issues/759)).

Out of scope: layout patterns, such as a sidebar shell or settings rows, which are each app's own; corner radius, depth, and line width, which scale with the size step through `--_scale-size` ([Size](./model-elevation-size-modifiers.md#size)); page typography, the `--text-*` scale, which a project sets itself. Treatments such as muted table headings or negative tracking on titles are looks, not sizes, and are decided on their own.

## The tokens

Every component size derives from one of three inherited tokens, at every size step, so setting them on an element resizes every component inside it. They are the density contract, documented in [Theming → Density](../usage/theming.md#density).

| Token              | Default   | What derives from it                                                                                                                                                                                                                           |
| ------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--spacing`        | `0.25rem` | Padding, gaps, and the size of marks: checkbox, radio, switch, badge, progress, skeleton. Every padding is a multiple of it.                                                                                                                   |
| `--control-height` | `2.5rem`  | The height of `.btn`, `.ipt`, `.select`, `.input-group`, and an icon button's side.                                                                                                                                                            |
| `--control-text`   | unset     | The text of a control and of the parts that label it: a button's label, a field's value and placeholder, `.label`, and `.hint` and a badge as steps below it. Unset, the default step inherits and the other steps take their ratio of `1rem`. |

A size step is a ratio of the token, not a value of its own:

| Step  | Height                          | Text                                   |
| ----- | ------------------------------- | -------------------------------------- |
| `.sm` | `--control-height` × 0.8 (2rem) | `--control-text` × 0.875 (`--text-sm`) |
| `.lg` | `--control-height` × 1.2 (3rem) | `--control-text` × 1.0625 (1.0625rem)  |

Padding is a multiple of `--spacing` at every step and padding class: a button's inline padding is 4 units, 3 at `.sm`, and 5 at `.lg`; a card's is 5, and 2, 3, and 8 at `.p-xs`, `.p-sm`, and `.p-lg`. The block padding of `.sm` is 1 unit against the default's 2, less the line, so the floor, not the content, sets the height of a `.btn.sm`.

A button's height is its content's, with `--control-height` as a floor. With `--control-text` set, its block padding at each step is what the height leaves after the label's line and the line `box` draws, `(height − 1lh) / 2 − line`, so the label fills the step at any text size and leading; spacing-based padding alone would leave a compact button taller than the field beside it. While the token is unset the button keeps the spacing-based padding. A padding class and an icon button keep their own padding ahead of it. `lh` is below the browser floor ([Browser support](./browser-support.md)).

Inside an `.input-group` the group is the field and sets the text size, its step included. Every child restates `--control-text` as `initial` at zero specificity, so the control and an in-field button inherit the group's text, and an `.input-group.sm` in a compact region does not hold full-size text. The group carries the height inside its border on a private property, `--_group-h`, which an in-field button takes as its floor and fills with padding worked out from it; without it, the restatement would hide from the button whether a density is set, and a button would stand taller than the group's field ([#863](https://github.com/codenhub/codenhub/issues/863)). A size class on the button itself still wins.

Fixed on purpose: line width, radius, and depth; layout widths such as the tooltip's 18rem maximum and the `--layout-*` tokens; a textarea's 7rem minimum height; the scrollbar. The layout helpers' gaps follow `--layout-gap`, and their `.tight` and `.loose` steps stay fixed: layout belongs to the page, not to a control's size.

A project's own spacing utilities, such as `gap-4`, read `--spacing` too, so they shrink inside `.compact`: 0.8rem in a compact sidebar. In a dense region that is usually wanted; a fixed value, or `--spacing` set back on an inner element, opts out.

## The presets

`.compact` sets `--spacing: 0.2rem`, `--control-height: 2rem`, and `--control-text: 0.875rem`. A default button is then 2rem tall with 0.875rem text and 0.8rem of inline padding, and a `.sm` one 1.6rem with about 0.766rem text. Tokens inherit, so it applies wherever it sits: on `<html>` for a whole app, or on a sidebar or a table's container. It is not a size step, which reaches only its own element ([Size](./model-elevation-size-modifiers.md#size)): density is a choice about a region, size about one control.

`.density-default` sets the three tokens back to `0.25rem`, `2.5rem`, and `initial`, so a region inside a compact one, such as a form, can be full size. It restores the package's values, not the page's, since a custom property cannot read what an ancestor held before a region overrode it; a project with its own `--spacing` writes its own class, as the public documentation says.

Both are modifiers, utilities in `utilities.families` (`modifiers.css`) like `.ruled`, in `registry.json`'s `density` modifier group. So each is one class on both routes: `@compose compact` and `md:compact` through `frisket`, and `@apply compact` and `md:compact` through Tailwind, so a breakpoint can choose density by screen.

The layer decides what a preset beats. `utilities.families` comes after `theme`, so on the same element `.compact` wins over a project's `--spacing` in its Tailwind `@theme` or a layered rule. A project's unlayered rule beats it, as it beats every layered one: `<html class="compact">` with an unlayered `:root { --spacing: 0.3rem }` keeps that spacing and takes only the compact height and text. The public documentation says so.

Density per kind of component, such as compact buttons beside full-size fields, is a rule on the component's selector that sets the tokens, as a `--color-*` on `.btn` recolors every button. [Theming → Density](../usage/theming.md#density-on-some-components-only) documents it with two recipes `tests/browser/density.spec.ts` holds, and the two things a project gets wrong otherwise: a button inside an `.input-group` follows the group, and the default text is `initial`, not a length.

`tests/browser/density.spec.ts` also holds the computed height, padding, and text of each component at each step with no token set.

## Decisions

- **One spacing token, `--spacing`**, the unit a project's utilities read too, so a compact region tightens the project's own layout with the components. Rejected: a component-only unit, `--ui-spacing`, because it is a second unit to explain and badges and checkboxes would stop following a project's `--spacing`.
- **The preset is named `.compact`**, a class because density scopes a region. Rejected: `data-density="compact"`, because the package's attributes, `data-contrast` and `data-motion`, carry a reader's preference and work only on `<html>`, and an attribute is neither a utility nor composable.
- **The presets are modifier utilities**, so `@compose` and the variants reach them. Rejected: a plain class, as the aesthetics are, which `@compose` and `md:` would not reach.
- **The text token is `--control-text`**, beside `--control-height`; [CSS packages](../../../../docs/specs/css-packages.md#custom-properties) lists `--control-*` among the package's namespaces. Rejected: `--ui-control-text`, which fits the namespaces but not its sibling.
- **The opt-out is `.density-default`.** Rejected: `.regular`, a generic name the package may want for something broader.
- **Density per component is documented, not built.** Rejected: classes or tokens per component, such as `.compact-controls` or `--btn-height`, because each pairing of component and density is one more to keep and nobody has asked for one. Rejected: a configuration file, which [the roadmap](./roadmap.md#not-planned) rejects for look.
- **The tokens are the concept, and one preset ships.** Rejected: a scale, `.compact`, `.comfortable`, and `.spacious`, because nobody has asked beyond compact and the default is already the roomy end. Rejected: one multiplier, `--density: 0.8`, because compact is not one ratio: its spacing and height are 0.8 of the default and its text 0.875, so one number either shrinks text to 0.8rem or needs a ratio per token, which is three tokens again.

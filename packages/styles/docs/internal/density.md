---
status: IMPLEMENTED
last_updated: 2026-12-09
scope: "A density preset for `@codenhub/styles`: the few inherited tokens every component size derives from, how `.sm` and `.lg` become ratios of them, and the compact values a dense app interface sets."
---

# Density

## Purpose

An app interface used all day, such as a settings screen, an admin table, or a sidebar, wants smaller controls, text, and padding than a marketing page or a form a visitor fills in once. [#759](https://github.com/codenhub/codenhub/issues/759) reports Symbolon overriding about 150 lines of the package's own components to get there, against the package's class names and internals, so a release can change them quietly and the next app that wants the same density derives it again.

The package's goal is a UI that is quick to build. A dense UI is not a second design: it is the same components at smaller sizes. So density is not a variant or an aesthetic. It is a handful of inherited tokens, which every component size derives from, and a preset that sets them, on `:root` for a whole app or on one region such as a sidebar.

Out of scope: layout patterns, such as a sidebar shell, settings rows, or a centered sign-in sheet, which are each app's own; corner radius, depth, and line width, which already scale with the size step through `--_scale-size` ([Size](./model-elevation-size-modifiers.md#size)); page typography, the `--text-*` scale the typography classes read, which a project sets itself.

## What a component's size reads today

Measured on the source at 0.15.1, counting the live sizing declarations of `src/components/`, `src/utilities/`, the reset, and the typography helpers: height, padding, gap, font size, line height, tracking, and the size of marks such as a checkbox box.

- **About 86 follow a token**: `--spacing` (0.25rem, `src/base/theme.css`), a `--text-*` size, or a component variable such as `--table-cell-padding` or `--switch-height`. The badge, checkbox, radio, switch, alert, tooltip, progress, skeleton, table, and the content helpers are built this way.
- **About 20 are fixed**: the padding of `.ipt`, `.textarea`, and `.select`, of `.card` and `.panel` and their padding steps; a `.label`'s 1rem text and its tracking; the select arrow's place and size; the alert icon's 1.25rem.
- **About 19 are mixed**, following a token at the default step and a fixed value at `.sm` or `.lg`: the height, padding, and text of `.btn`, `.ipt`, `.select`, and `.input-group`, and the `.tight` and `.loose` gaps of the layout helpers.

So lowering `--spacing` alone, the first thought, shrinks a badge and a checkbox but not a button, a field, or a card: their padding is fixed. `.btn`, `.ipt`, and `.textarea` declare a `calc(var(--spacing) * n)` padding, and later in the same rule a fixed one that wins, so the first is dead code. Height is `--control-height` (2.5rem, `src/theme.css`) at the default step only: `.sm` is a fixed 2rem and `.lg` a fixed 3rem, so a `--control-height` of 2rem makes a default control as tall as a `.sm` one while `.lg` stays put. Text in a control inherits the page's at the default step and is a fixed size at the others.

`--spacing` also reaches what a preset should not shrink: every spacing utility a project writes in its own markup, `p-4`, `gap-6`, `mt-8`, whether frisket or Tailwind builds it; a tooltip's 18rem maximum width, which is a layout width; a textarea's 7rem minimum height; and the scrollbar.

## Design

### The tokens

Three inherited tokens carry density. Every component size derives from one of them, at every size step, so setting them on an element resizes every component inside it.

| Token              | Default   | What derives from it                                                                                                                                                                                                                                                                  |
| ------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--spacing`        | `0.25rem` | Padding, gaps, and the size of marks: checkbox, radio, switch, badge, progress, skeleton. Already the package's spacing unit; its fixed paddings are rewritten as multiples of it.                                                                                                    |
| `--control-height` | `2.5rem`  | The height of `.btn`, `.ipt`, `.select`, `.input-group`, and an icon button's side. Already public.                                                                                                                                                                                   |
| `--control-text`   | new       | The text of a control and of the parts that label it: a button's label, a field's value and placeholder, `.label`, and `.hint` and a badge as steps below it. Unset, the default step inherits, as today, and the other steps take their ratio of `1rem`, so `.sm` stays `--text-sm`. |

A size step is a ratio of the token, not a value of its own. The ratios are today's values divided by today's defaults, so nothing renders differently:

| Step  | Height                          | Text                                   |
| ----- | ------------------------------- | -------------------------------------- |
| `.sm` | `--control-height` × 0.8 (2rem) | `--control-text` × 0.875 (`--text-sm`) |
| `.lg` | `--control-height` × 1.2 (3rem) | `--control-text` × 1.0625 (1.0625rem)  |

Padding is a multiple of `--spacing` at every step and padding class, at today's values: a button's inline padding is 4 units, 3 at `.sm`, and 5 at `.lg`; a card's is 5, and 2, 3, and 8 at `.p-xs`, `.p-sm`, and `.p-lg`. The block padding of `.sm` is not 0.75 of the default's: 1 unit against 2, less the line, so the floor and not the content sets the height of a `.btn.sm`, as it did.

A button's height is its content's, with `--control-height` as a floor, and at the default step the content fills the floor exactly only for 16px text at a 1.5 leading. At the compact values a label's line is 21px and the spacing-based padding 2 × (0.4rem − 1px), so a compact button measured 33.8px beside a 32px field. With `--control-text` set, a button's block padding at each size step is what its height leaves after the label's line and the line `box` draws, `(height − 1lh) / 2 − line`, so the label fills the step at any text size and leading. While the token is unset the button keeps the spacing-based padding, so nothing renders differently. A padding class and an icon button keep their own padding ahead of it. `lh` is below the browser floor ([Browser support](./browser-support.md)).

Inside an `.input-group` the group is the field and sets the text size, its step included. Every child of the group restates `--control-text` as `initial` at zero specificity, so the control and an in-field button inherit the group's text, as they do with the token unset, and an `.input-group.sm` in a compact region does not hold full-size text. The group also carries the height inside its border on a private property, `--_group-h`, which an in-field button takes as its floor and fills with padding worked out from it, as it does from `--control-text` on its own. Without it, the restatement hid from the button whether a density is set, so it stood 33.8px tall in a compact group around a 32px field, and a button's own size step, which reaches only its own element, left it at its default height in an `.input-group.sm` ([#863](https://github.com/codenhub/codenhub/issues/863)). A size class on the button itself still wins.

What stays fixed on purpose: line width, radius, and depth; layout widths such as the tooltip's 18rem and the `--layout-*` tokens; the scrollbar. Those that read `--spacing` today and are layout or chrome rather than a control's size, the tooltip's maximum width and the scrollbar's width, take a value of their own, at today's size, as does a textarea's 7rem minimum height. The layout helpers' gaps follow `--layout-gap` and their `.tight` and `.loose` steps stay fixed: layout belongs to the page, not to a control's size.

### The preset

One class sets the three tokens to the compact values. Tokens inherit, so it applies wherever it sits: on `<html>` for a whole app, or on a sidebar or a table's container for one region. It is not a size step, which deliberately reaches only its own element ([Size](./model-elevation-size-modifiers.md#size)): density is a choice about a region, size a choice about one control.

```html
<html class="compact">
  …
  <aside class="compact">…</aside>
</html>
```

Compact values, from what Symbolon chose ([#759](https://github.com/codenhub/codenhub/issues/759)): `--spacing: 0.2rem`, `--control-height: 2rem`, `--control-text: 0.875rem`. A default button is then 2rem tall with 0.875rem text and 0.8rem of inline padding, and a `.sm` one 1.6rem with about 0.766rem text. The maintainer reviewed them against the playground's screens on 2026-12-08 and kept them.

`.compact` is a modifier, a utility in `utilities.families` (`modifiers.css`) like `.ruled`, which writes the public `--ui-rule` the same way: it raises no flag and sets the three tokens directly. `registry.json` lists it under its own modifier group, `density`. That makes it one class on both routes: `@compose compact` and `md:compact` through `frisket`, which writes its variants as it does every registered modifier's, and `@apply compact` and `md:compact` through Tailwind. A breakpoint chooses density by screen, such as dense on a desktop and full-size touch targets on a phone.

Its layer decides what it beats. `utilities.families` comes after `theme`, so on the same element `.compact` wins over a project's `--spacing` set in its Tailwind `@theme` or in a layered rule. A project's own unlayered rule beats it there, as an unlayered rule beats every layered one: `<html class="compact">` with an unlayered `:root { --spacing: 0.3rem }` keeps that spacing and takes only the compact height and text. The public documentation says so.

The three tokens are the density contract, documented with the other public tokens in [Theming → Density](../usage/theming.md#density); the preset is one set of values for them. A project that wants its own density sets the three tokens itself, and a later preset is one more class that sets them, with no new mechanism.

### Back to the default, and density per component

The cascade sets density by region, and a region inside a compact one may need full size again, such as a form in a dense app. `.density-default` sets the three tokens to the package's defaults, `0.25rem`, `2.5rem`, and `initial`, through the same modifier group as `.compact`. It restores the package's values, not the page's: a custom property cannot read what an ancestor held before a region overrode it, so a project that set its own `--spacing` writes its own class with its values, and the public documentation says so.

Density by kind of component, such as compact buttons beside full-size fields, needs no mechanism of its own. Each component reads the tokens on its own element, so one rule on a component selector sets its density wherever it is, as a `--color-*` set on `.btn` recolors every button. [Theming → Density](../usage/theming.md#density-on-some-components-only) documents it as the route, with two recipes `density.spec.ts` holds, and the two things a project gets wrong otherwise: a button inside an `.input-group` follows the group, and the default text is `initial`, not a length.

### What changes for a project

- **No class, no change.** With none of the tokens set, every computed size is today's. The browser suite holds the sizes it already measures, and `tests/browser/density.spec.ts` compares the computed height, padding, and text of each component at each step with the values before the change, which the same test passed against the source before it.
- **A project that changed `--spacing`**, such as a Tailwind project with `--spacing: 0.3rem` in its `@theme`, sees its buttons, fields, cards, and panels follow it, where today only badges, checkboxes, and the like do. That is the inconsistency this removes, but it is a visible change for that project, so the changelog says so.
- **A project's own spacing utilities shrink inside `.compact`**, because they read `--spacing` too: a `gap-4` in a compact sidebar is 0.8rem. In a dense region that is usually wanted; a utility with a fixed value, or `--spacing` set back on an inner element, opts out.

Versioning: a minor. It adds a token and a class, and changes what renders for a project that set `--spacing`, which [the roadmap](./roadmap.md#versioning) counts as a minor below 1.0.

## Decisions

The maintainer decided on 2026-12-08:

- **One spacing token, `--spacing`**, the unit a project's utilities read too, so a compact region tightens the project's own layout with the components. Rejected: a component-only unit, `--ui-spacing` defaulting to `0.25rem`, which would leave a project's utilities alone at the cost of a second unit to explain, and of badges and checkboxes no longer following a project's `--spacing`, as they do today.
- **The preset is named `.compact`.** It was an alias of `.p-sm` until 0.5.0 removed it, so a project still on 0.4 that upgrades gets a different meaning from the same class; nobody is known to be on 0.4. Rejected: `data-density="compact"`, which avoids the reuse. The package's attributes, `data-contrast` and `data-motion`, carry a reader's preference and work only on `<html>`; density scopes a region, as a class does, and an attribute is neither a utility nor composable.
- **The package ships the preset**, rather than documenting the three values: shipping it is what keeps a family of apps at the same density, the reason #759 gives.
- **The preset is a modifier utility**, composable through `frisket` and through Tailwind, and takes the variants, as [The preset](#the-preset) describes. Rejected: a plain class, as the aesthetics are, which `@compose` and `md:` would not reach.
- **The text token is `--control-text`**, beside `--control-height`, and [CSS packages](../../../../docs/specs/css-packages.md#custom-properties) lists `--control-*` among the package's namespaces. Rejected: `--ui-control-text`, which fits the listed namespaces but not its sibling.
- **An opt-out ships, as `.density-default`** (2026-12-08), so a region of a compact page can be full size without restating the defaults. Rejected: `.regular`, a generic name the package may want for something broader.
- **Density per component is a rule on the component's selector**, documented rather than built (2026-12-08). Rejected: classes or tokens per component, such as `.compact-controls` or `--btn-height`, a pairing of component and density to keep for each, which nobody has asked for; and a configuration file, which the roadmap rejects for look.
- **The tokens are the concept, and one preset ships.** Rejected: a scale shipped now, `.compact`, `.comfortable`, and `.spacious`, which nobody has asked for beyond compact, against a default that is already the roomy end, and which is the alias family 0.5.0 removed. Rejected too: one multiplier, `--density: 0.8`, since compact is not one ratio: Symbolon's spacing and height are 0.8 of today's and its text 0.875, so one number either shrinks text to 0.8rem or needs a ratio per token, which is three tokens again.

The compact values were reviewed and kept on 2026-12-08; nothing is open.

## What #759 asked for besides density

The issue lists treatments beside the sizes. What the package already offers, at 0.15.1:

- A hairline secondary button is `.btn.ghost.edged`, with `.raised` for its drop line; a quiet secondary at rest is `.btn.ghost`.
- A quiet destructive button is `.btn.destructive.ghost.edged`. Its light-theme text is rose-950 by a decision of 2026-11-22, so that every intent's soft and ghost text holds 4.5:1 on a neutral `.solid` plate at rest and on hover ([The ink of the plate beneath](./model-presentation.md#the-ink-of-the-plate-beneath)); rose-700 fails there.
- A badge is already a pill; the label weight is `--ui-label-weight`.
- `.alert-icon` sizes a leading icon to the alert's first line.
- `.data-table.ghost` drops the header's background; `--table-hover` sets the row hover; `--table-cell-padding` the cell padding.

Not offered: muted, smaller table headings, no line under the last row, links in cells that underline only on hover, and negative tracking on titles. Each is a look rather than a size, decided on its own and not part of this design.

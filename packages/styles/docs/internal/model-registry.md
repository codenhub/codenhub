---
status: IMPLEMENTED
last_updated: 2026-12-08
scope: `@codenhub/styles` styling model: the registry.
---

# The registry

`registry.json` at the package root is the source of truth for what the package supports, with `registry.schema.json` beside it. It exists as data rather than prose because four separate things have to agree about the same facts, and prose lets them drift.

It carries the closed sets first -- the fill and edge classes with the tokens each declares, the hover step, the intents and their color families, the modifiers, and the box states (`disabled` and the three hover and press classes) -- then every component, composition helper, helper, and aesthetic. A composition helper is one a consumer builds a component from (`box`, `surface`, `text-control`, and `box-hover` and `box-active`, which extend `box`), so it lists what it accepts as a component does.

Per component: class name, default fill/edge/elevation, the axes it reads, the modifiers and intents it accepts, the ground it rests on where it has one, native element selectors, and -- where one applies -- a rename, a partial composition, or a bound, each with its reason.

```json
{
  "class": "btn",
  "default": { "fill": "solid", "edge": "edgeless", "elevation": 1 },
  "axes": ["fill", "edge"],
  "modifiers": ["flat", "raised", "floating", "sm", "lg", "..."],
  "intents": ["primary", "secondary", "success", "warning", "destructive", "info"],
  "native": ["button", "input[type=\"submit\"]", "input[type=\"reset\"]"]
}
```

`axes` is what makes a dead axis findable. It is the registry's claim about the component, and the browser suite holds it to it. A bound narrows an axis input without removing it, so a component that bounds one still lists the axis -- and a bound may also clamp a piece of material geometry a chip cannot spend in full, `--ui-shadow-spread` or `--ui-border-width`, which `registry.test.ts` holds against the `min()` seam in the component's own block:

```json
{
  "class": "checkbox",
  "axes": ["fill"],
  "bounds": [
    {
      "token": "--ui-border",
      "kind": "floor",
      "value": "100%",
      "escape": null,
      "reason": "An unchecked checkbox is a transparent square with nothing outside its line, so removing the line removes the control."
    }
  ]
}
```

An `escape` of `null` is the register of what nothing lifts: the edge floor that is absolute on `.checkbox` and `.radio`, and the chip geometry caps -- the inset-ring spread on all three toggles and the checked line width on `.radio` -- which are clamped by their nature rather than against a cascade.

**It describes the stylesheet; it does not produce it.** The CSS is written by hand, and the registry is read by things that need the list and checked against that CSS:

- `pnpm generate` writes the public class and token tables and the LLM files.
- The preview builds its matrix from it, so an unsupported combination cannot be rendered.
- Browser tests assert every declared combination resolves, and that nothing undeclared is claimed.
- The integration tests check the registry against the stylesheet, which is what keeps hand-writing safe.

## What validation enforces

These checks fail the build:

1. No duplicate class name anywhere in the package.
2. No collision with a Tailwind static utility.
3. Every component's default names a fill and an edge that exist, unless its composition is explicitly `none`.
4. A rename carries its reason.
5. Every component appears in one of the two hand-maintained intent resets. A component missing from one reads an undefined `--intent-*`, which makes every `color-mix()` referencing it invalid and drops the declaration -- so it renders as nothing rather than as an error.
6. Every implemented component declares the resting values the registry publishes for it.
7. Every component declares the axes it reads and the modifiers and intents it accepts, each one the registry defines, and every bound it places on one carries the composition of ours that earns it and what lifts it.
8. Every `--ui-shadow-spread` or `--ui-border-width` bound in the registry has a matching `min()` seam in the component's own block, and every such seam in the stylesheet has a bound -- so a chip geometry cap cannot be added to the CSS without being published, and cannot be published without existing.

Check 7's axis half is enforced in the browser rather than against the stylesheet text, in `tests/browser/axes.spec.ts`, because it is the only one whose answer is a computed value. It asserts both directions: an axis the registry calls live must change what the component computes, and an axis it leaves off must not. The modifiers and intents are held the same way, in Chromium only, since an engine without a property a modifier sets (Firefox has no `corner-shape`) would report it dead; `disabled` is probed in every engine. `.neutral` is listed only on `box`, which takes the nearest intent: every component already rests neutral, so the class changes nothing on one. `.compact` and `.density-default` are listed on none and left out of the probe: they set the density tokens every component reads, so they resize a region rather than being modifiers a component accepts, and `density.spec.ts` holds what they do. Check 8 is a text check in `registry.test.ts`, because a `min()` seam is a stylesheet fact rather than a computed one.

## Names that avoid a collision

The table component is `.data-table`, not `.table`: an `@utility table` would replace Tailwind's `display: table` utility for every consumer that imports the package, and check 2 makes that impossible. For the same reason the visually-hidden helper is `.visually-hidden`, not `.sr-only`.

## The composition API

`@utility` does not make a private helper. Every name below is a class a consumer can type, whether or not it is documented, so they are published as a small composition API.

| Utility        | What applying it gives an element                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `box`          | The whole painted box: `border-box` sizing, fill, foreground, edge, radius, shadow, clip, focus, disabled.                                         |
| `box-hover`    | The derived hover tone, for something you press rather than type into. `btn`, and the `interactive` / `hoverable` utilities.                       |
| `box-active`   | The `:active` press: the base `scale(0.97)`, or the aesthetic's active shadow and transform. `btn`, and the `interactive` / `pressable` utilities. |
| `surface`      | `box` plus the surface-only slots: ground, backdrop, surface shadow.                                                                               |
| `text-control` | `box` plus the fill cap, the edge floor, and the field affordances all six text controls share.                                                    |

They are the seam the components are built from, and a consumer composing a component the package does not ship is better served by them than by copying a component's declarations. What they are not is a taxonomy: applying `box` says how an element is painted, not what kind of thing it is.

### What `@apply` carries

`@apply` copies a utility's body, nested rules included, under the consumer's selector, and nothing else. A rule that names the class from outside the utility -- `:where(.text-control, ...)` in `intent.css`, `:is(.text-control, ...).soft` beside it -- never reaches `.my-control { @apply text-control }`. So whatever the helper's contract includes lives inside the utility:

- **The neutral reset.** Every component a consumer may apply under a selector of their own carries it -- `.btn`, `.badge`, `.kbd`, `.code`, `.pre`, `.quote`, `.data-table`, `surface`, and `text-control`, the last with the control line -- as `:where(&:not(<the package's own classes that apply the utility>, <the six intent classes>))` in `@layer families`. Zero specificity, so every rule writing an intent slot on the element wins over it, and never on an element with an intent class, so it cannot overrule one. `registry.test.ts` holds each list to the stylesheet: it fails on a package utility that applies the helper, directly or through another, and is missing from the list, and on a listed class that no longer applies it. `box` carries none: it takes the nearest intent, as documented. On the class itself the reset excludes the class it requires, as `:where(.btn:not(.btn,…))`, so no element matches it: the compiled stylesheets leave it out, and with them the `frisket` source; a `/tw` consumer's Tailwind writes it, unused, for each such class a page names.
- **The request on the element.** The fill and edge utilities write `--_own-fill` and `--_own-edge` beside their public tokens, so `@apply ipt soft` lifts the 6% cap and `@apply ipt edgeless` lowers the edge floor as the classes on the element do ([Element or cascade](./model-presentation.md#element-or-cascade)). The size flags travel the same way ([Size](./model-elevation-size-modifiers.md#size)).
- **The dialog and popover rules `surface` owns.** `&:is(dialog):not([open])` hides a closed dialog at 0-2-1 and `&[popover]:not(:popover-open)` a closed popover at 0-3-0, both above a display utility, because the user agent's own hide loses to the surface's `display`; `:where(&:is(dialog)[open])` centres an open dialog at zero specificity, below a consumer's margin. Each lands in the layer the helper is applied in. `.card`, `.panel`, and `.surface` also keep the unlayered dialog hide in `components/surface.rules.css`, and those three and `.alert` the unlayered popover hide beside it, a toast being the surface most often given `popover`, so for them it beats any layered rule.
- **The seams `text-control` owns.** `&[aria-invalid="true"]` at 0-2-0, the read-only state, `[readonly]` off the toggles, which grounds the field on `--color-foreground` and is excluded from hover with the disabled states, and the forced-colours focus ring, `outline: 2px solid Highlight !important` as the reset's is, kept off the field inside an `.input-group` by a `:where(:not())` naming it, because an important ring cannot be suppressed by the group; a toggle beside the field keeps it, since the group drops its own ring for one. Each toggle carries `--intent-fill-max: 100%` and its forced-colours colours in its body, and `.input-group` its `:has()` bridges for an inner control's `aria-invalid` and `disabled`.
- **The tooltip bubble's states.** Its resting state inside a tooltip -- the position, the hidden fade, and the scale -- is written in its body as `:where(.tooltip) &`, and its open and dismissed states as `.tooltip:hover &` and its siblings, so an applied bubble rests, opens, and closes inside a `.tooltip` as the class does. On the bubble itself those states kept a positioning library's popover hidden and shrunk to nothing while it was open; outside a `.tooltip` the class is the look alone.

The reset excludes the package's own classes because it beats the `intent.css` reset, which is in `components`. On `.ipt` it would beat a consumer's own intent class declared in `components` ([Theming → Your own intent](../usage/theming.md#your-own-intent)); a consumer's applied element carries that cost instead, since nothing else reaches it. An intent class of the consumer's own on such an element has to be unlayered or a utility to win.

**A component's modifiers are carried.** Each is a utility that raises a flag the component's body reads, and the body `@apply` copies includes the reset that keeps the flag off a nested component ([Modifiers](./model-elevation-size-modifiers.md#modifiers)).

Not carried, because it names the applied element from somewhere else: `.input-group`'s rules for the control inside it, which match the package's control classes and the native fields, so they reach an applied `<input>`, `<textarea>`, or `<select>` and nothing else.

## Public component variables

Eighteen component-scoped custom properties are supported consumer inputs, documented in one table in `docs/usage/customizing.md`: `--progress-value`, `--progress-color`, `--progress-surface`, `--progress-edge`, `--input-group-gap`, `--input-group-padding`, `--field-gap`, `--switch-width`, `--switch-height`, `--tooltip-gap`, `--tooltip-linger`, `--divider-color`, `--divider-width`, `--skeleton-base`, `--skeleton-sheen`, `--quote-width`, `--table-cell-padding`, and `--table-hover`. Every other variable a component declares or reads, such as every `--_*` private, is internal wiring that may change in any release.

A component never declares a public variable. It reads it with its default, `var(--switch-width, 2.5rem)`, or resolves it into a private, `--_switch-width: var(--switch-width, 2.5rem)`, so a value set on any ancestor reaches it and the nearest one wins. Declared on the component, the default hid every value set above it, and the docs had to tell consumers that a value on a parent is ignored.

The first six are public for different reasons. `--input-group-gap` and `--tooltip-linger` are taught in the published docs, so consumers may rely on them, and each meets a need nothing else does: `--input-group-gap: 0` glues a text affix to its value, and `--tooltip-linger` is the hover timing WCAG 1.4.13 asks for. The progress trio is the override path [Pseudo-element budget](./model-adding-an-aesthetic.md#pseudo-element-budget) already gives an aesthetic or a consumer into `.progress`, and `--progress-value` is the bar's only input.

Rejected: keeping only `--progress-value` public. It would silently withdraw two inputs published docs teach, breaking those consumers without a release note, and leave the progress override path without a contract.

The other twelve are public too. Each is a size or a colour a consumer sets once for a page, a form, or a table, and each is a single named input in its component, so publishing it adds no mechanism. What those components derive from them are `--_*` privates: the switch's knob geometry, the tooltip's position set, and the quotation's fill and edge chain, as are the plain-page elevation geometry and the rest of the table's palette.

`box` declares `box-sizing: border-box` on itself. A box sizes itself as `min-height`/`min-width: var(--control-height)` plus its own padding and the composed `border` shorthand, so its geometry only resolves correctly under `border-box`. `reset.css` sets that on `*`, but the reset ships only with `.`, `/native`, and `/reset/tw`; `/components` and the granular `/*/tw` component entrypoints carry neither it nor Preflight. A component's own geometry is not an external reset's responsibility; the universal rule in `reset.css` covers only the consumer's own markup.

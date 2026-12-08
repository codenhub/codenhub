---
status: IMPLEMENTED
last_updated: 2026-12-08
scope: `@codenhub/styles` styling model: elevation, size, and modifiers.
---

# Elevation, size, and modifiers

## Elevation

Depth is not uniform within an aesthetic. In the chunky-tile look, white option cards sit on a darker slab while the blue promo panel beside them is flat, the word-bank chips are raised, and the disabled submit button is flat. Same aesthetic, same components, different depth -- decided per element by whoever builds the screen.

So elevation is a **modifier**, not a fourth axis. It sits with size, above the three axes:

| Class       | `--ui-elevation` | Means                                        |
| ----------- | ---------------- | -------------------------------------------- |
| `.flat`     | `0`              | No part-based depth; complete values remain. |
| _(default)_ | `1`              | The aesthetic's depth as authored.           |
| `.raised`   | `1`              | The same, said explicitly.                   |
| `.floating` | `2`              | Twice it, for menus and popovers.            |

The names say what the class does rather than a scale step; bare `sm`/`md`/`lg` are not available because `sm` and `lg` are the size modifier's class names. A fourth level is not shipped: three covers what the modifier needs.

One unitless number, multiplied into the aesthetic's shadow geometry where the component composes it:

```css
--_sy: calc(var(--ui-shadow-y, var(--_d-shadow-y, 0px)) * var(--ui-elevation, var(--_d-elevation, 1)));
```

Offset and blur are scaled; **spread is not**. An aesthetic that draws its edge as an inset ring spends spread on it -- `.pixel` does -- and scaling that would erase the edge of every component the registry rests at zero. Elevation is depth, and spread is not depth.

The division of labor is the point. **The aesthetic decides what depth looks like** -- a hard bottom slab, a soft ambient blur, a stepped ring -- and **elevation decides how much part-based geometry this element gets**. Neither needs to know the other. `.flat` on a chunky-tile card removes a 4px slab, but it does not reach glass's complete `--ui-surface-shadow`; under no aesthetic at all it removes nothing, because there was nothing.

`--ui-elevation` and the plain-page fallback geometry it multiplies (`--_elevation-y`, `--_elevation-blur`) are registered non-inheriting (`@property`, `inherits: false`, no `initial-value`), so a class sets them on the element it is written on and nothing else picks them up. Depth is not the same kind of thing as color or material: a button inside a raised card is not itself more raised, it is resting normally inside an already-raised surface, and an inherited multiplier would double the shadow of every unclassed button in a `.floating` dialog. There is no way to lift a whole unclassed subtree at once; each element that wants depth takes its own elevation class. `--ui-shadow-*`, what an aesthetic supplies, is a separate mechanism and cascades normally -- an aesthetic reaches every nested component.

Zero lengths are written `0px` rather than `0` in the fallbacks, because `calc(0 * 1)` produces a number and a shadow position requires a length.

The registry gives each component its default level, and the level says how much depth a component takes _when depth is drawn_ -- not that it rests above the page. Nothing is raised until an aesthetic draws depth, or `.raised` or `.floating` asks for it, and no component is exempt, the tooltip bubble included: it rests at `0`, and its boundary is its floored edge. `.tooltip-bubble.raised` and `.tooltip-bubble.floating` add depth the same way they do anywhere else. An aesthetic in scope still shapes and shadows the bubble as the surface it is.

Depth is a property of the element and the aesthetic, not of the component's structure: `surface` carries no shadow geometry, so a plain card and a plain panel render identically until something asks for depth. Giving every registry rest level real fallback geometry with no aesthetic and no modifier was considered and not done, to avoid a visual change to every unclassed component.

This modifier system is separate from the `--elevation-none/-sm/-md/-lg` tokens in `theme.css`: those are raw shadow values for a consumer's own elements, read by nothing else in `src/`. A `.raised` card and `--elevation-sm` written on your own element mean roughly the same weight of depth, but one multiplies an aesthetic's shadow parts and the other is a fixed value, so they will not always paint identically. They also differ in where they read `--elevation-color`: the modifiers on the element, the tokens once at `:root`, so only the modifiers follow a container that sets its own. Re-resolving the tokens per element would mean declaring them on every element, which would hide a container's own `--elevation-sm` from everything inside it.

### The one limitation

An aesthetic setting `--ui-surface-shadow` as a complete multi-layer value opts out of the elevation scale on surfaces, because there is nothing for the multiplier to reach. That hole is kept small deliberately, and it is the only one: there is no general `--ui-shadow` slot, because a complete value reaching every component would take `.flat` away from all of them at once. Shipped aesthetics express depth with the parts, and the complete value stays a surface-only escape hatch for shadows that cannot be described as one layer. An aesthetic taking it declares it in the registry, so `.flat` not reaching its surfaces is documented rather than discovered.

## Size

`.sm` and `.lg` are the size modifier, and a modifier for the reason elevation is one. Like the fill classes they are utilities in `utilities.families` (`size.css`), so `@apply btn sm` and `md:lg` reach them. A size cannot say what it changes, because each component has its own steps, so it raises a flag and the component reads it:

```css
/* size.css */
@utility sm {
  @layer families {
    --_size-sm: ;
  }
}

/* btn */
--_sm-h: var(--_size-sm) calc(var(--control-height, 2.5rem) * 0.8);
min-height: var(--_sm-h, var(--_lg-h, var(--control-height)));
```

The flag is a space toggle. Unset, it is guaranteed-invalid, so `--_sm-h` is invalid too and the reader takes its fallback, the next step and then the default; set, it is empty, and the same line computes to 0.8 of `--control-height`, `2rem` by default ([Density](./density.md)). `--_size-sm` and `--_size-lg` are registered non-inheriting with no initial value, as `--ui-elevation` is and for its reason: a size is a choice about one element, and inherited, a `.sm` form would shrink every control inside it. Where both are set, `sm` wins, because each reader names it first.

`.btn`, `.ipt`, `.textarea`, `.select`, and `.input-group` read the flags, each in its own body. A component that reads neither ignores the class. The step `box` scales corners and depth by, `--_scale-size`, is read from the same flags.

Rejected: `&.sm` and `&.lg` nested in each component, which is what the flag replaced. The class was no utility, so `@apply btn sm` could not be written and `md:lg` produced nothing; and at 0-2-0 the nested rule beat a consumer's `min-h-*` or `px-*`, where the default step loses to them. Written in the body, the step is one more default.

## Modifiers

The classes that belong to one component -- `.tight`, `.loose`, `.vertical`, `.horizontal`, `.between`, `.narrow`, `.wide`, `.p-xs`, `.p-sm`, `.p-lg`, `.flush`, `.icon`, `.pill`, `.active`, `.indeterminate` -- are utilities in `utilities.families` (`modifiers.css`), as the size classes are and by the same mechanism. `@apply stack tight`, `@apply btn icon pill`, and `md:tight` work, so a consumer's component takes a modifier the way a shipped one does.

```css
/* modifiers.css */
@utility tight {
  @layer families {
    --_m-tight: ;
  }
}

/* stack */
:where(&:not(.tight)) {
  --_m-tight: initial;
}
--_tight-gap: var(--_m-tight) 0.5rem;
gap: var(--_loose-gap, var(--_tight-gap, var(--layout-gap)));
```

A modifier cannot say what it changes: `p-xs` is 0.5rem on a card and 0.25rem on a panel. So it raises a space-toggle flag, as [Size](#size) describes, and each component reads it in its own body. On an element that reads no flag the class sets a custom property nothing uses, so a page's own `.active` or `.wide` is not restyled.

**The flags are not registered.** The two size flags are `@property` rules, non-inheriting. A `@property` rule cannot be tree-shaken: nested in an `@utility` it is not hoisted, and at the top level it ships in every `/tw` build, used or not. Fifteen of them would add to the floor of every build for modifiers most pages use a few of. The flags inherit instead, and every component that reads one restates it `initial` on itself, as `:where(&:not(.<name>))` in `@layer families`: zero specificity, so a flag raised on the element wins over it, whether by the class, by a variant such as `md:tight`, or by a consumer's `.my-stack { @apply stack tight }`, each at 0-1-0 or above. That keeps what 0.7.0 fixed -- a `.card.p-xs` does not shrink a card inside it, a `.stack.tight` does not tighten a stack inside it -- for a component of the consumer's own too, since the reset is in the body `@apply` copies.

**`ruled` and `ruleless` raise no flag.** They write `--ui-rule`, a public token that already cascades, as `edged` writes `--ui-border`. On a container they rule every table inside it; before, they reached only the `.data-table` carrying them.

**`interactive`, `hoverable`, and `pressable` are aliases.** `interactive` applies `box-hover`, `box-active`, and the pointer cursor; the other two are its halves. They are not nested in `.card`, so they answer on anything painted by `box`. The hover half raises `--_m-hover`, which `.card` reads for its quiet hover ground.

**Hover answers only `(hover: hover)`.** `box-hover`, the card's quiet hover ground, a table's row hover, and a form control's hover line sit inside that query, as Tailwind's `hover:` variant does. A touch screen leaves a tapped element in `:hover` until something else is tapped, so outside that query a tapped button, card, or row would keep its hover tint. The form control needs the guard too: its hover line gives way only to `:focus-visible`, which a tapped checkbox, switch, select, or input group does not match. A tooltip still opens on `:hover`, because a tap is how a touch reader opens one.

**`disabled` is not a utility.** It is a state, written beside `:disabled`, `[aria-disabled="true"]`, and `[data-disabled]` in the selectors that read it, and those rules have to match the attributes whether or not a class exists. A utility could only add a fifth way to say it.

**`.sketch-rounded` and `.glass-liquid` are not utilities** either: they modify an aesthetic, and aesthetics are plain CSS, emitted always.

Rejected: `&.tight` nested in each component, which is what the flags replaced, and for the reasons under [Size](#size): `@apply stack tight` could not be written, `md:tight` compiled to nothing, and at 0-2-0 the nested rule beat a consumer's `gap-*` or `p-*`, where the default loses to them. Rejected too: a utility that declares the property itself, such as `tight { gap: 0.5rem }`. It would restyle any element with that class, and it cannot hold a value that differs per component.

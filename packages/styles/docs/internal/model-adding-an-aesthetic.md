---
status: IMPLEMENTED
last_updated: 2026-11-25
scope: `@codenhub/styles` styling model: solo classes and adding an aesthetic.
---

# Solo classes and adding an aesthetic

## Solo classes

Every aesthetic ships a second class, `.<aesthetic>-solo`, which paints the aesthetic's material directly onto the element carrying it -- for an element this package does not style, where the token class changes nothing because nothing reads the tokens. A cascading aesthetic cannot also paint its scope element without turning themed regions into panels. Solo classes are unlayered to beat foreign components' zero-specificity rules; they read their own knobs and theme colors with standalone fallbacks, and no material `--ui-*` or `--elevation-color` token from the aesthetic around them. Only actions press, and only actions take the press's `transition`: `transition` is one list, so a solo class writing it on every element replaced a container's own. The press moves the element through the individual `translate` and `scale` properties, so the element's own `transform` stays its own. Under reduced motion every solo press still happens, at once, as the aesthetic classes' do. A solo element is not a region: a modifier beside a solo class (`.glass-liquid`, `.sketch-rounded`) keeps its tokens off that element, because a token declared there would inherit into the components it holds.

A solo class is not an aesthetic in the sense the rules above govern. It names no component, but it writes painted properties rather than tokens, and it is unlayered so it beats a foreign component's own rules. `registry.json` records each one as the aesthetic's `solo`.

**A solo class composes with presentation, intent, and elevation; only material is its own.** Rejected: painting material alone -- "no intent, no fill amount" -- and reading no `--ui-*` or `--intent-*` token at all, so that it looks the same inside any aesthetic. That weighs the aesthetic around the element and nothing else, not an element that has a presentation and an intent of its own: `.pixel-solo.edgeless` would keep its ring, and a toast could not be liquid glass and `.solid.success` at once. The three axes are orthogonal for a solo element as for a component, so the aesthetic follows the other two instead of overriding them:

| Input                                         | Read from                  | Why                                                                                                                                                                                                               |
| --------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--ui-fill`, `--ui-border`, `--ui-fg-on-fill` | the element or a container | Presentation cascades; that is the model's ([Presentation](./model-presentation.md#presentation)).                                                                                                                |
| The intent slots                              | the element's intent class | Intent does not cascade ([Intent](./model-intent.md#intent)). The slots inherit, and the `:root` floor defines all but one, so a `var()` fallback cannot tell an own intent from an inherited one. The class can. |
| `--ui-elevation`                              | the element                | Registered non-inheriting ([Elevation](./model-elevation-size-modifiers.md#elevation)).                                                                                                                           |
| Material `--ui-*`, `--elevation-color`        | never                      | They belong to whichever aesthetic an ancestor carries; a solo element is its own aesthetic inside any of them.                                                                                                   |

The intent is copied into privates by a rule naming the six hue intent classes on the element, each private restated `initial` in the base rule so a nested solo element does not inherit an outer one's. `.neutral` is not named: the neutral line is the aesthetic's own ink, where `--intent-border` under `.neutral` reads `--ui-ink`, the ink of the aesthetic around it. A consumer's own class that writes the intent slots is therefore not seen; it is the cost of not reading an inherited slot.

**The fill is an inset shadow layer, not a background**, on every solo class but glass. A solo class that wrote `background-color` from a 0% fill would paint transparent over a foreign component's own background, and it cannot leave the property alone conditionally: a declaration that is invalid at computed-value time is `unset`, not skipped. A layer over the element's background needs no condition -- at 0% it is nothing -- and it is what a fill is: paint over a ground, here the element's own. The line of a bordered solo class therefore blends toward the fill rather than toward `transparent`, the reverse of `box`: nothing runs under the border here, so the fill colour on the line is its one coat. Pixel's ring sits over the fill and glass's plate runs under its border, so those two fade to `transparent` as `box` does. Glass owns its background, its ground being material, and mixes the fill over the ground.

**The text colour is written only where a fill or an intent is asked for**, on the element or by a container's fill class, for the same reason: unconditional, it would repaint a dark toast's light text. `color` inherits, so it cannot be a layer, and the condition is a selector.

Two things `box` does are left out. A capped neutral fill is a tint, not a plate on the page background: the plate is a second `color-mix()` under the fill, which puts three levels over a `light-dark()` in the line -- the depth that crashed WebKit in `box-hover`. And there is no derived hover: a solo element is not known to be pressable.

Each aesthetic file is a standalone entrypoint, so each carries its own copy of the composition, as `.quote` and `.progress` carry `box`'s. `registry.test.ts` holds the copies to one text, and holds that a solo rule reads no material token.

## Adding an aesthetic

Aesthetic is the axis most likely to grow, so it gets the most deliberate extension story. Each new aesthetic wants something material tokens alone may not offer: a button that behaves differently from a card. Two tiers, and an aesthetic reaches for the second only when the first cannot express it.

A new aesthetic is added to sketch's and glass's exclusion lists, clears every token the other aesthetics declare (`--ui-rule-ink` included), and needs a solo class, compiled and `/tw` exports, a registry entry, public documentation, playground coverage, and cross-browser tests.

### Tier 1 -- material tokens

Set tokens, touch nothing else. This tier cascades, needs no knowledge of any component, and reaches bare `<button>` and `<input>` elements carrying no class at all. Most of an aesthetic lives here.

An aesthetic entrypoint carries no Tailwind directive and must not add `@reference "tailwindcss"`. A `@reference` in a file imported into a full build switches the whole build to reference mode: `@theme` stops emitting `:root`, and every foundation token such as `--border-width` is inlined with a fallback instead -- which invalidates the `calc()` built around them and drops whole `border` shorthands.

#### Publishing a knob

An aesthetic built out of one number -- pixel's grid unit, neobrutalism's offset, the tile's lift -- publishes that number so a consumer can scale the whole look at once. Read it, do not declare it (R8). The shape is always this:

```css
.chunky-tile {
  --_tile-lift: var(--tile-lift, 4px);

  --ui-shadow-y: var(--_tile-lift);
  --ui-active-translate-y: var(--_tile-lift);
}
```

The private is not decoration. Writing `var(--tile-lift, 4px)` at each of the places that need it repeats the default, and two of them drifting apart is a bug nothing catches; resolving once into `--_tile-lift` puts the default in one place. The name mirrors the knob so the pair is obvious at a glance, and the underscore keeps it out of a namespace a component might later want.

The knob is read rather than declared because a declared custom property beats an inherited one whatever the specificity -- so it would outrank `:root`, a themed wrapper, and every other ancestor, which is the entire population of places a consumer sets it from. Undeclared, an ancestor's value inherits in and a value on the element itself still wins over it.

The trade: these resolve on the aesthetic's own class and inherit already-resolved, so a _descendant_ setting one changes nothing. The shared material tokens are the tool for that direction -- `--ui-radius` on a card works, because `box` reads it at whichever element draws. Knobs reach the element and above; material reaches the element and below. Neither replaces the other.

### Tier 2 -- a slot, or a selector list you own

Some aesthetics want a treatment that is not a value: a specular highlight on surfaces, a scanline background, uppercase actions. Two ways to get one, in this order.

**Add a slot.** If several components should accept the treatment, give them a token to resolve, the way surfaces resolve `--ui-backdrop`. One line in each component that accepts it, visible in that component, and every aesthetic gets the capability rather than just the one that asked.

**Write the selector list.** If it really is "buttons in this aesthetic are uppercase", write `.chunky-tile :is(.btn, button)`. It is a rule an aesthetic should have to spell out, because it is the thing R3 exists to discourage, and spelling it out is how a reviewer sees it.

A selector list works only for a property the components it names do not write themselves, and a list that writes tokens is placed by the rule [Cascade layers](./model-cascade.md#cascade-layers) gives. A painted property the component already writes -- anything `box` sets: `background-color`, `color`, `border`, `border-radius`, `corner-shape`, `box-shadow`, `clip-path`, `transform` -- has no layer that works: in `components` the list loses to the component, and in `utilities` it beats the consumer's own utility. A treatment on one of those properties is a slot.

### Pseudo-element budget

A treatment neither of Tier 2's options reaches -- a specular highlight, a scanline, a corner fold that is not a value at all -- sometimes wants a `::before` or `::after` of its own, and CSS caps every element at two. Most components spend neither: `.alert`, `.btn`, `.badge`, `.card`, `.panel`, `.kbd`/`.code`/`.pre`, `.quote`, `.data-table`, `.tooltip-bubble`, `.skeleton`, and the divider all reach an aesthetic through tokens or a real child element, so both slots are open.

Three cannot host one at all. `.ipt`, `.textarea`, and `.select` are fields on `<input>`, `<textarea>`, and `<select>`, and none of the three generates a `::before` or `::after` in any engine -- measured in Chromium, Firefox, and WebKit, where a checkbox or radio `<input>`, a `<button>`, an `<hr>`, and a `<table>` all do. A treatment that needs a pseudo-element does not reach a field, and says so where it ships; `.input-group` is a `<div>` with both slots open, so a grouped field is reachable through its group.

Two groups spend theirs:

| Component                        | Spends                                                                                   | Free       |
| -------------------------------- | ---------------------------------------------------------------------------------------- | ---------- |
| `.checkbox`, `.radio`, `.switch` | `::after` -- the checkmark, dot, or knob                                                 | `::before` |
| `.progress`                      | `::before` (the `.active` shimmer) and `::after` (the fill, reused for `.indeterminate`) | none       |

The three toggles keep `::before` free because an `<input>` is a void element: composing a mark in as a real child would mean wrapping every checkbox, radio, and switch in a span whether or not anything ever reaches for the freed slot -- a cost paid by every consumer of the package's most common form control. Their `::after` is spoken for by the checked state itself, generated by the control rather than authored by a consumer, which is what a pseudo-element is for. An aesthetic wanting a treatment on a toggle writes it to the open `::before`.

`.progress` has no free slot: the fill's width and the shimmer are the bar's only visible state, so a real child would still need a wrapper around it and would not be a consumer's own content. An aesthetic reaching `.progress` goes through `--progress-color`/`--progress-surface`/`--progress-edge` ([Tier 1](#tier-1----material-tokens)) or a selector rule on the track itself, `.my-aesthetic .progress` -- never a third pseudo-element, because there is not one to spend.

`.glass-liquid` spends both slots of every surface, and of a default or `.soft` table, for its blur and lens layers, and only inside a liquid region. It spends both of a `.btn` too, where the button carries the modifier itself.

### Worked example: the chunky-tile look

Rounded slabs sitting on a darker shade of themselves, pressed flat on click:

```css
.chunky-tile {
  --_tile-radius: var(--tile-radius, 0.75rem);
  --_tile-lift: var(--tile-lift, 4px);

  --ui-corner: var(--_tile-radius);
  --ui-corner-surface: var(--_tile-radius);
  --ui-border-width: 2px;
  --elevation-color: rgb(0 0 0);
  --ui-shadow-ink: 72%;
  --ui-shadow-y: var(--_tile-lift);
  --ui-active-shadow-y: 0px;
  --ui-active-translate-y: var(--_tile-lift);
}
```

**The two colour lines make the bar a shade.** `--intent-border` _is_ `--intent-color` for all six hue intents, so at a full `--ui-shadow-ink` the bar equals the plate exactly (`.btn.success` would print `#007a55` on `#007a55`, an sRGB distance of 0) and the press would read as the button spontaneously shortening. Lowering the ink alone does not rescue it, because the other end of the mix is `--elevation-color`, which the theme declares as `rgb(15 23 42 / 0.08)`: the mix runs toward something nearly transparent, composites against the page, and the bar comes out _lighter_ than the plate. Naming the depth colour opaque points the same mix at black, and one value darkens on both palettes -- `#007a55` on `#004c34`, `#e17100` on `#914600`, `#4f39f6` on `#30219f`.

That is also the answer to "which token darkens a shadow": `--elevation-color` is the base the ink mixes toward, so an aesthetic names its own depth colour and `--ui-shadow-ink` says how far the intent walks away from it. No second token, and no nested `color-mix()` -- nesting two is what [`--ui-shadow-edge`](./model-aesthetic.md#material-tokens) found WebKit resolving as though the percentage were zero.

`--ui-shadow-ink` generalizes to "a shade of whatever this thing already is". An amount is a plain percentage carrying no intent, so it inherits safely and the mix happens where the intent lives. It is a base colour plus an amount of the component's own ink; an aesthetic wanting a third colour under there declares `--ui-surface-shadow` or its own `box-shadow`, which is Tier 2 and says so.

Depth in that aesthetic is not uniform, and it does not have to be: the promo panel that should not sit on a slab carries `.flat`, and the aesthetic never learns about it.

```html
<div class="card soft edgeless info flat">Promo panel, deliberately flat</div>
```

Eight tokens and no component modified. The result holds across intents: a success button sits on a dark green edge, a neutral card on a dark gray one, a selected `.soft.edged.info` card on a dark blue one -- because the shadow composes against each component's own intent at the component, not at the container.

Uppercase actions are not part of it. Casing is how a label is worded, and silently recasing one breaks acronyms, proper nouns, and the case rules of languages the package does not get to know about. Weight and tracking carry the same emphasis and are material.

### Where this leaves native elements

Tier 1 reaches a bare `<button>` because tokens travel through the cascade, and because `native.css` maps the element to the same utility the class carries. `<dialog>` is a floating card (`@apply card floating`), the one surface with an element of its own. `<progress>` takes `.progress`'s track; its value is painted in the engine's own pseudo-element, so the fill is restated on `::-webkit-progress-value` and `::-moz-progress-bar`, one rule each, because a selector list naming a pseudo-element an engine does not know drops the whole rule. With no `value` it is indeterminate, and the sweep is drawn on the track's own background, because an engine paints that pseudo-element empty or full and neither can be moved; it rests under reduced motion and takes system colours under forced colours. An aesthetic staying in Tier 1 works everywhere. An aesthetic writing its own selector list works wherever it remembered to look, which is the cost of writing one and the reason to prefer a slot.

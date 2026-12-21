---
status: IMPLEMENTED
last_updated: 2026-12-21
scope: The CSS that `@codenhub/styles` and `@codenhub/icons` write, wherever both can sit on one page, and what each gives `frisket`, which builds it.
---

# CSS packages

A project gets the same result from `@codenhub/styles`, `@codenhub/icons`, or both, with or without Tailwind ([roadmap](../roadmap.md#notes)); this document holds only what the two packages must agree on for that. What each draws, and how, is in [the styles model](../../packages/styles/docs/internal/model.md) and [the icons registry](../../packages/icons/docs/internal/registry-architecture.md).

## Cascade layers

### One order, stated first

Both packages use Tailwind's four layers in Tailwind's order. Every stylesheet either package ships, and the CSS each package's preset writes for `frisket`, names the four in that order before using any other layer, with this statement or by first using them in that order:

```css
@layer theme, base, components, utilities;
```

A browser ranks layers in the order it first meets their names, so an icons stylesheet that opened with `@layer utilities` alone and loaded first would rank every utility below every component. Naming the four first makes the order independent of load order. Lightning CSS drops the statement from a minified stylesheet whose blocks already meet the four in order, as in `dist/index.css` of `@codenhub/styles`; the browser ranks them the same. [Cascade layers](../../packages/styles/docs/internal/model-cascade.md#cascade-layers) records the same rule for the styles entrypoints.

### What each package writes where

| Layer                | `@codenhub/styles`                                                                    | `@codenhub/icons`                                                                               |
| -------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `theme`              | Tokens, colour schemes, the palette.                                                  | Nothing.                                                                                        |
| `base`               | The reset and the native element styles.                                              | Nothing.                                                                                        |
| `components`         | Intent floors and aesthetic token classes.                                            | Nothing.                                                                                        |
| `utilities.families` | The class families: intent, presentation, elevation, corner, and size.                | Nothing.                                                                                        |
| `utilities.icons`    | Nothing.                                                                              | The base rules for `<i>`, `<svg>`, and `.ic`, the size axis, the motion classes, and each icon. |
| `utilities`          | Every component, and every utility, such as `hidden` and `mt-4`.                      | Nothing.                                                                                        |
| _unlayered_          | Forced-colours overrides, closed dialog and popover rules, solo classes, `@property`. | The motion keyframes.                                                                           |

Every stylesheet `@codenhub/icons` ships, and its `frisket` preset, states the two sublayers after the four layers, families first, so their order does not depend on load order either:

```css
@layer utilities.families, utilities.icons;
```

A stylesheet of `@codenhub/styles` alone does not state it: it names `utilities.families` before it could meet `utilities.icons`, so the order holds either way, and stating it would change bytes without changing any page's cascade.

The shared four-layer statement names no sublayer: a sublayer it named would be placed before any a preset states, so a third package could not put `utilities.acme` before ours. Each package that writes into a sublayer states that sublayer's place itself.

An icon's reduced-motion rules keep their `!important`, which beats every normal declaration in any layer, so layering them changes nothing for a reader who asked for reduced motion.

### Why a sublayer of `utilities`

A layer's own rules beat the rules of every layer nested in it. So with icons in `utilities.icons`, `md:hidden` and `size-6` on an icon win, a styles component that sizes the icons inside it wins and can set their `width`, and a project's unlayered CSS wins as it does over every layered rule.

It is under `utilities`, not `components`, because Tailwind's variants and `@apply` reach only utilities, so the icons plugin registers icon classes as utilities, and a utility body wrapped in `@layer icons` lands in `utilities.icons`, as the families land in `utilities.families`.

Consequence: a project's unlayered CSS that styles an icon with lower specificity than the icon's rule, such as `nav i { width: 2rem }`, wins.

- Rejected: leaving icons unlayered, where `hidden`, `size-6`, and a component's sizing lose to the icon's base rule.
- Rejected: `utilities` itself, since the icon base rule `i[class^="ic-"]` at 0-1-1 still beats `.hidden` at 0-1-0, and ordering icon rules among styles' rules would need sort keys across the two packages.

## Variants

Both packages take one list, the one `@codenhub/styles` ships on every route: `sm`, `md`, `lg`, `xl`, `2xl`, `hover`, `focus`, `focus-visible`, `active`, `dark`, `disabled`, `group-hover`, `focus-within`, and `motion-reduce`, one at a time. `md:ic-lg` and `hover:ic-anim-spin` work on every route, as `md:flex` does, so the icons plugin registers the size classes as utilities too; `md:hover:ic-anim-spin` does not, as `md:hover:underline` does not. [Generator → Variants](../../packages/styles/docs/internal/generator.md#variants) records why the list is closed and variants do not stack; those reasons hold whichever package's class a variant wraps.

Each variant means the same in both packages:

- The breakpoints are Tailwind's.
- `dark` matches `.dark` on the root, `.theme-dark` and `[data-theme="dark"]` on an ancestor, and the dark OS preference outside a `.theme-light` or `[data-theme="light"]` subtree.
- `motion-reduce` matches `data-motion="reduce"` or `data-motion="none"` on the root, and the reduced-motion OS preference unless the root has `data-motion="full"`.
- `group-hover` applies while an ancestor with the class `group` is hovered. `group` is a marker: neither package writes a rule for it, so a project's own `.group` gains none.

A package adds no variant of its own; the list and what each variant writes come from `@codenhub/style-system`, as [What a package gives `frisket`](#what-a-package-gives-frisket) says.

## Names

### Classes

`@codenhub/styles` owns unprefixed class names: its components, its families, such as `sm` and `primary`, and the Tailwind utility names its generator writes, such as `mt-4`. `@codenhub/icons` owns `ic` and every class starting with `ic-`, or with the prefix a project chose instead.

- `@codenhub/styles` never adds a class named `ic` or starting with `ic-`, including through a utility its generator writes.
- `@codenhub/icons` never ships an unprefixed class.

### Custom properties

Each package declares or reads custom properties only in its own namespaces:

- `@codenhub/styles`: `--ui-*`, `--intent-*`, `--palette-*`, `--color-*`, `--elevation-*`, `--text-*`, `--motion-*`, `--control-*`, `--radius-*`, `--layout-*`, `--border-width`, `--focus-ring`, `--focus-ring-width`, `--focus-ring-offset`, `--hover-step`, `--z-popover`, the public component variables [Model registry](../../packages/styles/docs/internal/model-registry.md#public-component-variables) lists, such as `--switch-width` and `--table-cell-padding`, which it reads with a default rather than declares, the Tailwind theme names its utilities read, such as `--spacing` and `--container-*`, the nine `--tw-*` properties `tw/theme.css` registers, and private names starting with `--_`.
- `@codenhub/icons`: `--ic-*`, or the chosen prefix's.

A package may set another package's public property where that property is documented as a knob for consumers, such as `--ic-size`; the setting package says so where it does it, and accepts that it reaches only the default prefix. A project that picks another icon prefix owns that choice, including one that falls into a styles namespace, such as `ui`.

### The two size scales

`sm` and `lg` in `@codenhub/styles` resize the element they sit on and scale its padding and corners; `ic-xs` to `ic-xl` set an icon's size in `rem`. They are separate scales, and neither package reads the other's. An icon at its default size, `1em`, follows the font size around it, so an icon inside a `.sm` button follows the button's text with no class. A component that wants its icons at another size sets it itself.

## What a package gives `frisket`

- **A preset.** Each package exports what a project lists in [`presets`](./css-build.md#a-preset), which writes the CSS for the classes a project names. `frisket` reads the project's files, hands each preset the words it claimed, and writes what the presets give; it knows neither package.
- **Shared primitives live in `@codenhub/style-system`**, a private package both presets take them from: the variant table and what each variant writes, and the four-layer statement above. A convention two packages share is a default there, never one package's choice the other must follow, and each package takes only the primitives its job needs, so its consumers receive nothing else.
  - Rejected: `@codenhub/site` as the home, which depends on both packages, a cycle.
  - Rejected: `@codenhub/theme` as the home, a public runtime helper whose installers would gain build exports they never use.
  - Rejected: `frisket` as the home, which would ship this repository's `dark` and `[data-theme]` model to every project `frisket` trims.
- **Each package writes into its own layer**, since only it knows which of its rules stay outside any layer, as the icons' keyframes do. `frisket`'s `writeCandidate` writes a class under a variant from its plain rules and the table it is given; what a package does with the result is its own code.
  - `@codenhub/icons` passes an icon class's plain rules to `writeCandidate`, wraps the result in `@layer utilities.icons`, and states the sublayer order.
  - `@codenhub/styles` merges utilities into its layers by Tailwind's sort keys, and ships its own classes already compiled under each variant, since [a selector does not say which class a rule belongs to](./css-build.md#a-css-file).
- **Layers order packages, `frisket` does not.** Classes from two packages never share a layer, so `frisket` never orders one package's rule against another's.

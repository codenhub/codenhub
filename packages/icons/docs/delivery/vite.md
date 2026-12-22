---
title: Inline SVG
description: The Vite plugin, which rewrites icon tags into inline SVG at build time and serves one module per icon.
order: 4
---

# Inline SVG

When you would rather ship icons as `<svg>` elements than as CSS masks, the Vite plugin rewrites each `<i class="ic-...">` tag into an inline `<svg>` at build time, and serves any single icon as a module of its own. It writes no mask rules: for those, use the [frisket preset](frisket.md).

```ts
// vite.config.ts
import lucide from "@codenhub/icons/data/lucide";
import viteIcons from "@codenhub/icons/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [viteIcons({ mode: "svg", defaultPrefix: "lucide", families: [lucide] })],
});
```

```css
@import "@codenhub/icons";
```

| Option          | Purpose                                                                          |
| --------------- | -------------------------------------------------------------------------------- |
| `mode`          | `"svg"`, required. It is the only mode; any other value, or none, fails at once. |
| `families`      | Families to resolve against. Nothing is bundled by default.                      |
| `defaultPrefix` | Family an unqualified name resolves against. There is no default.                |
| `prefix`        | Class prefix. Defaults to `ic`.                                                  |
| `strokeWidth`   | Default for stroke-based families whose classes carry no modifier.               |
| `colorOverride` | `false` leaves out the `--ic-color` styles. See [CSP](#content-security-policy). |
| `attribution`   | `auto`, `file`, or `off`. See [Licensing](../licensing.md).                      |
| `registry`      | A prepared `IconRegistry`, replacing `families`.                                 |

Keep `@import "@codenhub/icons";` in a stylesheet: the base rules size and color the inlined `<svg>` as they do an `<i>`.

The plugin serves `virtual:icons.css` as an empty module, so a layout that imports it for the [frisket preset](frisket.md#where-the-css-lands) still builds. Use the plugin instead of the frisket preset, not beside it: both answer `virtual:icons.css`, and the plugin's empty module wins.

## What it rewrites

The plugin rewrites `<i>` tags and nothing else: an icon class on another element — or `.ic` on a `<span>` — renders nothing, because there is no stylesheet to supply its mask. The plugin warns at build time when it finds an icon class on an element it will not rewrite, naming the class and the file.

Animated SVG artwork keeps its SMIL animation, including when reduced motion is requested: CSS cannot stop SMIL. The static Line MD fallback, and `ic-on-hover` holding artwork at rest, apply only to CSS masks; glyph motion classes work in both. The optional `@codenhub/icons/play` helper restarts an inline SVG with `setCurrentTime(0)`; it skips restarts under reduced motion but does not stop existing SMIL animation. See [Animated families](../concepts.md#animated-families) for timing and browser limits.

Switching an existing project from CSS masks takes more than a config change, because the element reaching the browser changes from `<i>` to `<svg>`. Check two details your old `<i>` handled quietly:

- **Size.** The rendered `<svg>` carries a `1em` box as a presentation attribute, so an icon renders at text size with no stylesheet at all. CSS still wins over that: keep `@import "@codenhub/icons"` in a stylesheet and the base rules size the inlined `<svg>` from `--ic-size` exactly as they size an `<i>`, so setting `--ic-size` on an ancestor and the `ic-xs`–`ic-xl` classes both work. Without that import an icon is fixed at `1em`.
- **`hidden`.** `[hidden] { display: none }` is a user-agent rule for HTML elements, and an inlined icon is in the SVG namespace, so the attribute no longer hides it. Script that toggles an icon needs an explicit `[hidden] { display: none }` rule, and a guard written as `instanceof HTMLElement` stops matching — an SVG element is not one.

One limitation is new to logos. About 400 `logos` icons draw with gradients, masks, or clip paths, which they reach by `id`. Each logo's ids are prefixed with its name, so two different logos never collide, but two copies of the same logo share them, and the browser draws both copies from the first. If that first copy is inside an element hidden with `display: none`, as in a collapsed mobile menu, every later copy renders blank (seen in Chromium). Keep a visible copy ahead of the hidden one, hide with `visibility: hidden` instead, or use CSS masks for a logo that appears more than once, since each mask image there is a document of its own. The same applies to `renderSvg` and [one module per icon](#one-module-per-icon).

Rewriting covers `.html`, `.js`, `.jsx`, `.ts`, `.tsx`, `.vue`, `.svelte`, and `.astro`. An `.astro` file is rewritten in both halves, its frontmatter escaped as JavaScript and its template left as markup; `.vue` and `.svelte` files split the same way, with the template read as markup and `<script>` as JavaScript. An icon written as a JSX element receives React's attribute names, such as `strokeWidth`, and a `style` object when the project uses `@vitejs/plugin-react` or `@vitejs/plugin-react-swc`; Solid, Preact, and Vue JSX receive the HTML names, which they pass straight to the DOM.

Write every icon class out in full as a literal string so the plugin can spot it: a class assembled at runtime, such as `` `ic-${name}` ``, is invisible at build time, and with no stylesheet to fall back on, the element renders nothing. Whenever the icon name comes from state or data at runtime, use [one module per icon](#one-module-per-icon).

## Content Security Policy

`--ic-color` reaches a brand mark or a multicolor logo through a `style` attribute on the inlined markup, which a Content Security Policy blocks unless it allows `style-src-attr 'unsafe-inline'`. Under such a policy the icon still shows its own colors, from the presentation attributes beside each `style`, but the browser reports every blocked attribute as a violation.

Set `colorOverride: false` to leave those `style` attributes out:

```ts
viteIcons({ mode: "svg", families: [simpleIcons, logos], colorOverride: false });
```

Brand marks and multicolor logos then always render in their own colors, and `--ic-color` no longer recolors them; icons without colors of their own still follow it. A stylesheet rule can still repaint a brand mark, whose color sits on a `<g color="#hex">` around its body: `.nav g[color] { color: inherit; }` paints the marks in `.nav` in the text color. About 40 `logos` and `line-md` icons carry `style` attributes in their own artwork, such as `mix-blend-mode` or `transform-origin`, and keep them; the same policy drops those declarations. `renderSvg` takes the same option.

## Attribution

Inline SVG has no stylesheet to carry a license comment, so with `attribution: "auto"`, the default, or `"file"`, the build emits the notices of the families it used as the asset `icons-attribution.txt`. With `"off"` it emits nothing, and warns when a family it used requires a notice. [Licensing](../licensing.md) explains what each family requires.

## One module per icon

When an icon is chosen dynamically at runtime, import a virtual module for that icon instead of shipping a whole family:

```ts
const { svg } = await import("virtual:@codenhub/icons/lucide/heart");
element.innerHTML = svg;
```

The module exports the rendered markup as both `svg` and its default export, alongside the resolved icon object as `icon`. The `<svg>` carries the icon's qualified class (such as `ic-lucide-heart` under the configured `prefix`) just like a rewritten tag, so the base rules size and color it via `--ic-size`, `--ic-color`, and the `ic-xs`–`ic-xl` classes. It carries no `aria-hidden` attribute: add it yourself for a decorative icon, or give a meaningful icon `role="img"` and a label. Each import becomes its own module, letting the bundler code-split and tree-shake down to single icons. An unqualified path such as `virtual:@codenhub/icons/close` resolves through your configured default prefix like any other bare name, and an unknown icon fails the build loudly rather than shipping a blank element.

## See also

- [Delivery methods](index.md) — how the methods compare.
- [frisket](frisket.md) — CSS masks for only the icons you use.
- [Frameworks](../frameworks/index.md) — next on the reading path.
- [JavaScript API](../javascript-api.md) — preparing a `registry` by hand.

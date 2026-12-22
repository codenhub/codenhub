---
title: Troubleshooting
description: Why an icon renders as nothing, as a solid square, at the wrong width, or without its license notice, and how to fix each.
order: 6
---

# Troubleshooting

Most icon failures are silent: the build succeeds and the missing or broken icon shows up only in the browser. Jump to the symptom that matches what you see.

## The icon renders as nothing

No base rule matched the element, so it has no size — or, with inline SVG, no SVG replaced it or an ID collision hid it.

- **No base rules.** Plain CSS and a declared Tailwind `@plugin` need `@import "@codenhub/icons";` in a stylesheet. `@codenhub/icons/tw`, the output of `frisket build`, and the `frisket` preset's stylesheet include the base rules already, unless the preset sets `injectBase: false`. Inline SVG renders without base rules, though adding `@import "@codenhub/icons"` supplies `--ic-size`, the size classes, and `--ic-color` for icons without a color of their own.
- **The element is not an `<i>` and has no `.ic`.** The base rules match `<i class="ic-…">`, or any element that also carries `.ic`. A `<span class="ic-lucide-heart">` without `.ic` matches neither.
- **An inlined logo whose first copy is hidden.** With inline SVG, two copies of the same `logos` icon share gradient, mask, and clip-path ids. If the first copy sits inside a `display: none` element, every later copy renders blank (seen in Chromium). Move a visible copy ahead of the hidden one, hide with `visibility: hidden`, or use CSS masks; see [Inline SVG](delivery/vite.md#what-it-rewrites).

## The icon renders as a solid square

The base rules sized and colored the element, so it appears as a box — but no mask rule matched it, leaving the entire box painted in the icon color.

- **The name does not exist in the family.** Names are upstream names: Material Symbols writes `check_circle`, Lucide writes `circle-check`, and Lucide has no `close` (it is `x`). Check the exact name in the family; see [Finding an icon's name](concepts.md#finding-an-icons-name).
- **An unqualified name with no default family.** `ic-heart` resolves only where you set a default: `defaultPrefix` in the `frisket` preset and the Vite plugin, `default:` in the Tailwind plugin, or the last core family stylesheet imported in plain CSS. Write the qualified `ic-lucide-heart`, or configure a default. See [Names](concepts.md#names).
- **The family is not loaded.** The `frisket` preset and the Vite plugin resolve only the families listed in `families`, or, for the Vite plugin, registered in the `registry` passed in its place.
- **A brand icon through `@codenhub/icons/tw`.** `/tw` never resolves `simple-icons` or `logos`. Declare the plugin with `families` naming the brand family; see [Tailwind CSS](delivery/tailwind.md#configuring-the-plugin).
- **The class is assembled at runtime.** A build step finds a class only when it is written out in full: `` `ic-${name}` `` is invisible at build time. Write each class literally, or load the icon as a [module](delivery/vite.md#one-module-per-icon).
- **The class is in a file `frisket` does not read.** Its plugins read every file under the project root except what `.gitignore` excludes, `node_modules`, and stylesheets; `frisket build` reads only the files `--content` and `content` name. A file outside the root needs a `content` entry. See [Finding classes](https://docs.codenhub.dev/frisket/finding-classes/).
- **Astro, SvelteKit, or another framework that writes its own HTML.** `frisket/vite` links `virtual:icons.css` only from the HTML pages Vite serves or builds, so import it explicitly from a shared layout. See [Frameworks](frameworks/index.md).
- **Inline SVG, on an element it does not rewrite.** The Vite plugin replaces `<i class="ic-…">` tags and emits no mask rules, so `.ic` on any other element has no rule behind it. The build warns, naming the class and the file. Under Astro, `.md` and `.mdx` are not rewritten and nothing warns; wrap the icon in a component for `.mdx`, or use CSS masks for `.md`. See [Inline SVG](delivery/vite.md#what-it-rewrites) and [Astro § Inline SVG](frameworks/astro.md#inline-svg).

## The stroke width does not change

- **Plain CSS.** Family stylesheets carry each icon at its authored width; `ic-lucide-heart/1.5` needs Tailwind, `frisket`, or inline SVG. See [Stroke width](concepts.md#stroke-width).
- **A family drawn with fills.** Only `lucide` and `line-md` are stroke-based. Every other bundled family ignores the modifier.

## The color does not change

Set `--ic-color` on the icon or an ancestor, or `--<prefix>-color` under a custom class prefix. Plain `color` reaches only icons without a color of their own: a brand icon keeps its brand color until `--ic-color` overrides it. Setting `background-color` on the icon element itself replaces its paint, because CSS mask icons paint through their `background`. With inline SVG under a Content Security Policy that blocks `style` attributes, or with `colorOverride: false`, a brand icon keeps its brand color and ignores `--ic-color`. See [Color](concepts.md#color).

## A brand icon is invisible in dark mode

Its brand color is near-black, as GitHub's, X's, and Vercel's are. Set `--ic-color` to a light color on those classes inside your dark theme. See [Color](concepts.md#color).

## The license notice is missing from the output

A minifier configured with `legalComments: "none"` strips `/*! … */` comments. Configure your minifier to keep legal comments. See [Licensing](licensing.md).

## Next

Return to the [Overview](index.md) for the full reading path, or look up individual exports and options in the [API reference](reference/index.md).

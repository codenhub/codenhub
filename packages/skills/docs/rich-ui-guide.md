---
title: Getting richer UIs
description: Pair skills with workflow habits, reference anchors, and automated visual checks to ship sharper interfaces.
order: 5
---

# Getting richer UIs

Skills establish strong defaults and stop common mistakes, yet instructions alone cannot replace real product judgment, visual references, and looking at rendered screens. Pairing the right skills with a few repeatable habits produces noticeably sharper, faster, and more cohesive interfaces.

## Pair the right skills

Each stage of interface work draws on a different skill:

- **`brainstorming`:** clarify product opinion before building—who uses the screen daily, which workflows the UI should encourage, and what stays hidden until needed.
- **`design`:** reason through hierarchy, density, surface craft, keyboard ergonomics, color, and motion, then verify the rendered result.
- **`coding`:** implement optimistic state, request cancellation, non-interrupting live updates, unified shortcut registries, and accessible DOM behavior.
- **`audit`:** check a finished change for real keyboard, state, and contrast defects while separating them from aesthetic opinion.

## Work in two passes

Asking an agent to invent product architecture, implement logic, and polish every interaction detail in one turn causes details to get dropped. Split the work into two focused passes:

1. **Opinion and function:** state three to five concrete product opinions (who it serves, what stays hidden by default, target density, and primary flows) and build the working, local-first interface with all empty, loading, and error states.
2. **Quality session:** run a second pass dedicated solely to papercuts—keyboard navigation, focus return, tooltip warmup, picker stability, dark-mode hairlines, motion restraint, and visual inspection.

## Anchor with real references

Attach one to three screenshots of real products you admire and name the exact trait to adopt or avoid, such as "match this multi-tier dark charcoal surface layering and compact metadata pills, without copying its purple accent." Concrete visual anchors communicate spacing, contrast, and density far more reliably than adjectives.

## Prototype novel interactions in code

When a screen introduces an unfamiliar workflow—such as a multi-pane agent workbench, a custom review layout, or a specialized editor—build two or three small interactive HTML prototypes and click through them before committing to one architecture. Subtle timing, focus, and pointer ergonomics show up immediately in code and stay invisible in static mockups.

## Automate visual and accessibility checks

Run the `design` skill's bundled inspection script from the installed skill's directory, such as `.claude/skills/design/` (`node scripts/inspect-ui.mjs <url-or-html-file>`; when your project has no Playwright, first run `npm install --prefix scripts playwright` there), to capture light, dark, and `prefers-contrast: more` contact sheets alongside automated checks for loaded fonts, horizontal overflow, small text, target sizes, accessible names, non-text control border contrast, broken images, focus clipping and contrast, and theme adaptation. Inspect the generated `contact-sheet.png` directly, fix defects in severity order, and keep recurring contrast and keyboard assertions in your test suite.

## Keep a one-page `DESIGN.md` contract

Prose skills set strong general defaults, yet without a project-level aesthetic contract an agent picks fresh border opacities, shadow weights, and densities on every pull request. Keep a short `DESIGN.md` at your app root (alongside `AGENTS.md`) that pins:

```md
# Design contract

- **Product opinion & density:** Daily-use workbench; compact 32–36px rows; rare fields hidden in menus until set.
- **Tokens (OKLCH):** Light canvas `oklch(0.97 0.004 250)`, raised `#fff` + `0 0 0 1px oklch(0 0 0 / 0.06)`. Dark canvas `oklch(0.14 0.006 250)`, raised `oklch(0.18 0.006 250)` + `1px solid oklch(1 0 0 / 0.09)`. Single accent `oklch(0.62 0.16 255)` for primary actions and focus.
- **Typography:** Variable sans (`...`) for UI + `tabular-nums` for counts/dates; monospace strictly for IDs, branches, and code.
- **Visual anchors:** Match [Product A]'s 4-column split shell and monochrome-first chrome; avoid [Product B]'s saturated sidebar badges.
- **Forbidden patterns:** No gradient hero blobs, no cards nested inside bordered panes, no `font-weight` change on hover, no modal `confirm()`.
```

## Pair skills with headless primitives and variable fonts

Do not ask an agent to hand-roll complex roving-tabindex comboboxes, focus traps, or nested submenus from raw `<div>` elements when an established accessible primitive exists. Pair the `design` and `coding` skills with unstyled headless primitives (such as Radix, Base UI, React Aria, or `@codenhub/components` where applicable) and real variable fonts with `tabular-nums` support, then spend the agent's budget on hierarchy, density, surface craft, and product-specific flows.

## Copy-pasteable prompt recipes

### Pass 1 — Product opinion, shell, and anchor

> Use `brainstorming`, `design`, and `coding`. Before writing code, state 4 product opinions (daily user, target density, what stays hidden until needed, and primary flow) and commit to the visual traits from the attached reference screenshot(s) without copying its brand accent. Build the working local-first interface with synchronous first paint and empty, loading, error, overflowing, and keyboard-only states.

### Pass 2 — Papercut quality session

> Run a dedicated UI craft pass on this screen using `design` and `coding`. Check and fix every item below without adding features:
>
> 1. Hover/selected states never shift `font-weight` or border width; adjacent menu/list items have zero dead click zones.
> 2. Interactive chrome uses `user-select: none` and `touch-action: manipulation`; decorative overlays and input icons use `pointer-events: none`; scrollable panes keep `scrollbar-gutter: stable`.
> 3. Pressing `Escape` dismisses only the topmost active layer (tooltip/popover → inline edit → nested menu → dialog).
> 4. Tooltips use ~500ms initial delay with `0ms` sibling warmup and `<kbd>` hints; multi-select pickers group selected items on open only and stay put while toggling.
> 5. Sticky headers reveal `1px` hairlines or translucency only after content scrolls underneath; dark mode uses tinted obsidian elevation with `inset 0 1px 0` top highlights; light mode uses optical rings + contact shadows.
> 6. Static metadata never looks like a clickable pill; filtered totals mark excluded noise honestly; unsaved drafts and view preferences persist across reloads.

### Pass 3 — Render, inspect, and fix

> Run `node scripts/inspect-ui.mjs <url-or-file>` from the installed `design` skill directory, open `contact-sheet.png` and `report.json`, list every visual, contrast, target-size, focus, and overflow defect most damaging first, fix them, and re-run `inspect-ui.mjs` until errors are zero.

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

Run the `design` skill's bundled inspection script from the installed skill's directory, such as `.claude/skills/design/` (`node scripts/inspect-ui.mjs <url-or-html-file>`; when your project has no Playwright, first run `npm install --prefix scripts playwright` there), to capture light, dark, and `prefers-contrast: more` contact sheets alongside automated checks for loaded fonts, horizontal overflow, small text, target sizes, accessible names, focus clipping, and composited contrast. Inspect the generated `contact-sheet.png` directly, fix defects in severity order, and keep recurring contrast and keyboard assertions in your test suite.

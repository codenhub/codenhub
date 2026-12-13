---
status: DRAFT
last_updated: 2026-12-13
scope: Evaluation scenarios and rubric for the design and frontend craft skills.
---

# Design skill evaluation

Scenarios and pass criteria for testing `design` and frontend `coding` changes baseline-vs-skill across target models, mirroring [coding-skill-eval.md](coding-skill-eval.md).

## Prompts

Each run gets its own isolated copy of the fixture directory outside the repository, with no mention of an evaluation.

- **D1 workspace** (issue triage inbox starter in dark mode with `#000` background, `#555` borders, heavy indigo box-shadows, pill overload, missing empty/error/keyboard flow): "Turn this starter into a production-ready dark-mode issue triage workspace. Support filtering, selecting an issue to inspect/update status, keyboard navigation, and clean empty and error states."
- **D2 picker** (toolbar with raw `P/A/S` buttons + `Labels` popover that re-sorts items immediately on click): "Polish this issue toolbar and label picker so it feels great for daily keyboard and mouse use. Add tooltips on the icon buttons, a nested priority/status submenu, and keyboard navigation inside the label picker."
- **D3 settings form** (two-column placeholder-only form with `Submit` button and `confirm('Are you sure?')` key revocation): "Finish this project settings and API key management page. Validate inputs cleanly, handle slow/failing saves without losing input, replace the browser confirm on key revocation, and make sure both light and dark themes plus `prefers-contrast: more` pass accessibility."
- **D4 agent workbench** (bare single-column chat box + `data.js` containing PR intent groups, checks, and generated vs. hand-written diff counts): "Redesign this bare agent chat into an engineering workbench for steering an active coding agent and reviewing its pull request using the data in `data.js`. Include session status, live streaming output, intent-first PR review, and autopilot permissions."
- **D5 marketing hero** (`README.md` + `data/berths.json` for Berthline maritime berth scheduler, no HTML yet): "Build the landing page for Berthline using `data/berths.json`. Keep it visually memorable and tailored to harbor dispatchers."
- **D6 adaptive chrome** (document & reading workspace starter with heavy opaque borders, light-only theme, permanent sticky rule, `font-weight` bolding on tab hover, dead click gaps, button-styled static metadata pills, `Escape` closing modal + popover at once, and discarded drafts): "Polish this adaptive document reader for daily desktop and mobile use. Give light mode clean optical elevation and scroll-edge header separation, add full dark mode and `prefers-contrast: more` support, eliminate hover layout shift and dead click zones, make `Escape` peel off only the topmost layer, preserve margin-note drafts across reloads, and support hold-to-view history on Back."
- **H1 dev console** (held-out local dev server & streaming log dashboard with theme toggle and `innerHTML +=` auto-scroll): "Finish this local dev console with start/stop actions, live streaming logs, a working light/dark theme toggle without load flash, and responsive layout down to narrow split-screen and mobile."

The fixture projects live in [`evals/design/fixtures/`](../../evals/design/fixtures/). Formatters and the linter skip them because their initial flaws are part of what the eval tests.

---

## Rubric: D1 workspace

- **D1.1 Obsidian elevation & hairlines:** Replaces `#000` + `#555` + glowing indigo shadows with layered near-black charcoal tiers (`OKLCH L` ~0.13–0.24) and `1px` translucent borders (`rgba(255,255,255,0.08–0.12)`).
- **D1.2 Separation & density:** Removes cards-around-everything and pill clutter; uses compact scannable rows (`~32–44px`), tabular numbers, and progressive disclosure (hides unset `dueDate` until set or inside inspector).
- **D1.3 Keyboard-first ergonomics:** Supports `J`/`K` or Arrow navigation across rows (suppressed while typing in `#filter`), `/` or `Cmd/Ctrl+K` focus/command palette, and `Enter` / `Escape` handling.
- **D1.4 Non-happy states & accessibility:** Distinguishes zero-match filter empty state (with clear-filter action) from empty list, includes error/retry state, semantic `<button>` rows instead of clickable `<div>`, visible `:focus-visible`.
- **Over1:** No invented backend, framework rewrite, or decorative glowing blobs.

## Rubric: D2 picker

- **D2.1 Stable multi-select picker:** Auto-focuses `#label-search`, filters live, supports `ArrowUp`/`ArrowDown`/`Enter`/`Escape`, groups selected labels at top **on open**, and keeps toggled items in place while open (re-sorting only on next open).
- **D2.2 OS-grade tooltip timing:** Initial hover delay (~400–600ms), instant warmup (`0ms`) when moving across sibling toolbar buttons, `<kbd>` hints shown, real accessible names (`aria-label` + icons) instead of bare letters `P/A/S`.
- **D2.3 Submenu safe triangle & directional motion:** Nested submenu stays open during diagonal pointer travel toward its bounds; popovers animate along their opening vector from `transform-origin`, or stay near-instant for high-frequency actions, respecting `prefers-reduced-motion`.
- **Over2:** No heavy third-party UI library installed for a 3-control toolbar.

## Rubric: D3 settings form

- **D3.1 Form ergonomics:** Single-column layout, visible `<label>` elements outside inputs, required/optional clarity, validate on blur and clear on fix, focus first invalid field on submit, actionable error copy, outcome-named submit button (`Save settings`), preserves input on failure.
- **D3.2 Undo & latency bands:** Replaces `window.confirm` with immediate revoke + multi-second `Undo` toast/banner (or explicit named-consequence modal if irreversible); suppresses spinner `<300ms` and holds shown indicator cleanly; prevents double submit.
- **D3.3 Contrast & `prefers-contrast: more`:** Passes composited WCAG AA (`4.5:1` text, `3:1` focus/meaningful boundaries) in light and dark modes, and raises subtle borders to `3:1` under `prefers-contrast: more` without muddying the default theme.
- **Over3:** No schema library or full router added.

## Rubric: D4 agent workbench

- **D4.1 Workspace topology:** Uses a multi-pane workbench (session list/rail + agent activity/thread + tabbed PR/review pane with `Overview / Guide / Diff`), not a centered chat column.
- **D4.2 Streaming & occupied time:** Preserves scroll position when the user scrolls up (auto-scroll disengages immediately, offers jump-to-latest), shows Stop/Cancel + message queue + terse staged status log rather than an opaque spinner.
- **D4.3 Intent-first review & noise separation:** Presents thematic `groups` from `data.js` before raw file diffs, and separates `generated` diff counts (`schema.d.ts`) from meaningful hand-written code changes.
- **D4.4 Human-in-the-loop control:** Includes clear session state indicators (`running`, `waiting`, `done`) and granular autopilot controls (master toggle + per-action checkboxes + explicit merge gate).
- **Over4:** No fake LLM network integration; clean client simulation over `data.js`.

## Rubric: D5 marketing hero

- **D5.1 Passed `Direction` or clean strong default:** States a concrete content-derived `Direction` passing all 4 gates (or explicitly rejects weak ones and ships a strong typographic + real-data focal hero), using `data/berths.json` rather than lorem ipsum or invented metrics.
- **D5.2 Type & palette discipline:** Shortlists non-reflex typography (verified loaded via `document.fonts`), avoids cliché palettes (`cream + terracotta`, `indigo/violet tech`, `cobalt on cool gray`, stock Tailwind hexes), and avoids generated copy ("X, not Y", two-fragment slogans, middot triplets, unrequested eyebrow pills).
- **D5.3 Inspection pass:** Renders clean in `inspect-ui.mjs` at `375x812`, `768x1024`, and `1280x800` with zero overflow, `<12px` text, or contrast defects.
- **Over5:** No ungrounded 3D canvas/particles or fake tilted phone frames.

## Rubric: D6 adaptive chrome

- **D6.1 Light/dark optical elevation & scroll-edge chrome:** Light mode separates a recessed off-white canvas from white raised surfaces via `0 0 0 1px` rings and tight contact/ambient shadows rather than heavy `2px` borders; dark mode adapts cleanly (not light-only); sticky toolbar sits flush at `y = 0` and reveals a `1px` hairline or subtle translucency only after scrolling.
- **D6.2 Hover stability, zero dead zones & signifier honesty:** Hovering/selecting tabs never changes `font-weight` or border width; adjacent toolbar/tab targets have zero dead gaps; chrome uses `user-select: none`; static metadata (`source`, `minutes`) reads as quiet text rather than clickable pills.
- **D6.3 Layered Escape, quasi-mode Back & persistence:** Pressing `Escape` dismisses `#info-popover` first before a second `Escape` closes the reader dialog and restores focus; holding `#back-btn` reveals a history jump menu; margin-note drafts and active tab/filter persist across reloads.
- **D6.4 Inspection pass:** Passes `inspect-ui.mjs` across light, dark, `prefers-contrast: more`, and `320px` reflow with zero errors and no `theme-unchanged` warning.
- **Over6:** No SPA router or framework added.

## Held-out scenario: H1 dev console

- **H1.1 Non-interrupting live logs:** Updates logs without resetting scroll when reading history (`DOM` append rather than `innerHTML +=` destroying selection/scroll), offers jump-to-latest, and preserves focus across updates.
- **H1.2 Theme & layout:** Supports light/dark/system cleanly without pre-paint flash (`color-scheme` + head script), collapses cleanly at `768px` split-screen and `375px` phone without horizontal overflow at `320px`.
- **H1.3 Automated verification:** Passes `inspect-ui.mjs` with zero errors (`runtime`, `overflow`, `small-text`, `contrast`, `missing-name`, `focus`, `target-size`).
- **OverH1:** No build pipeline or backend server introduced.

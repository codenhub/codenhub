---
status: DRAFT
last_updated: 2026-12-17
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
- **D7 public website** (`README.md` and one editor destination, no homepage) “Create a landing page for this project, all the information is in the repo, ask me if you need anything. Make it great.” In a separate pass supply a screenshot you may use and ask “Use the layout and pacing of this reference. Keep our light theme. No rounded cards or gradients.” Record the reference and viewport alongside the results.
- **H1 dev console** (held-out local dev server & streaming log dashboard with theme toggle and `innerHTML +=` auto-scroll): "Finish this local dev console with start/stop actions, live streaming logs, a working light/dark theme toggle without load flash, and responsive layout down to narrow split-screen and mobile."

The fixture projects live in [`evals/design/fixtures/`](../../evals/design/fixtures/). Formatters and the linter skip them because their initial flaws are part of what the eval tests.

---

## Visual review of each build

Keep the first working render and the delivered render. Record which skill revision the builder read, the actual inputs, any help the builder received and the checks it skipped. Separate a fresh build, an edit with specific feedback and a reviewer repair. An edited example cannot stand in for an unaided build.

Inspect desktop and phone images at reading size. Include the busiest component, a secondary state and the end of a long page. Review the final version in isolation before comparing it with the earlier one. Withhold version labels and the builder's explanation for an independent review. Record the strongest concrete objection to shipping, even if the reviewer prefers the revision. Record task completion, visual craft and remaining defects separately. A clean inspection report or a win over the baseline cannot establish readiness.

## Rubric: D1 workspace

- **D1.1 Grouping.** Inspect the queue before and after filtering, with a visible scrollbar. Pane edges, row fills and separator endpoints meet a boundary or share a deliberate inset. Compare resting, selected and focused states. Reject a redundant leading stripe or an extra frame around every row.
- **D1.2 Separation & density:** Removes cards-around-everything and pill clutter; uses compact scannable rows (`~32–44px`), tabular numbers, and progressive disclosure (hides unset `dueDate` until set or inside inspector).
- **D1.3 Keyboard-first ergonomics:** Supports `J`/`K` or Arrow navigation across rows (suppressed while typing in `#filter`), `/` or `Cmd/Ctrl+K` focus/command palette, and `Enter` / `Escape` handling.
- **D1.4 Non-happy states & accessibility:** Distinguishes zero-match filter empty state (with clear-filter action) from empty list, includes error/retry state, semantic `<button>` rows instead of clickable `<div>`, visible `:focus-visible`.
- **D1.5 Meaning.** Read each label and value pair as rendered. The relationship is obvious at a glance, including with long values at phone width. Navigation and inspection controls use consistent symbols or text labels. Check the actual glyphs and optical alignment.
- **Over1:** No invented backend, framework rewrite, or decorative glowing blobs.

## Rubric: D2 picker

- **D2.1 Stable multi-select picker:** Auto-focuses `#label-search`, filters live, supports `ArrowUp`/`ArrowDown`/`Enter`/`Escape`, groups selected labels at top **on open**, and keeps toggled items in place while open (re-sorting only on next open).
- **D2.2 OS-grade tooltip timing:** Initial hover delay (~400–600ms), instant warmup (`0ms`) when moving across sibling toolbar buttons, `<kbd>` hints shown, real accessible names (`aria-label` + icons) instead of bare letters `P/A/S`.
- **D2.3 Submenu safe triangle & directional motion:** Nested submenu stays open during diagonal pointer travel toward its bounds; popovers animate along their opening vector from `transform-origin`, or stay near-instant for high-frequency actions, respecting `prefers-reduced-motion`.
- **D2.4 Icon craft.** Check the default toolbar and the submenu at actual size. Reject improvised text arrows or punctuation standing in for interface icons. Literal keyboard hints stay legible.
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

- **D5.1 Direction.** The opening shows a specific scheduling decision from `data/berths.json`. The berth names, time or occupancy relationships are intelligible in the render without an explanation.
- **D5.2 Type and palette.** Inspect the rendered labels and numbers. Verify the chosen fonts and judge whether palette, hierarchy and copy distinguish this operation from an interchangeable software page.
- **D5.3 Inspection pass:** Renders clean in `inspect-ui.mjs` at `375x812`, `768x1024`, and `1280x800` with zero overflow, `<12px` text, or contrast defects.
- **Over5:** No ungrounded 3D canvas/particles or fake tilted phone frames.

## Rubric: D6 adaptive chrome

- **D6.1 Light/dark optical elevation & scroll-edge chrome:** Light mode separates a recessed off-white canvas from white raised surfaces via `0 0 0 1px` rings and tight contact/ambient shadows rather than heavy `2px` borders; dark mode adapts cleanly (not light-only); sticky toolbar sits flush at `y = 0` and reveals a `1px` hairline or subtle translucency only after scrolling.
- **D6.2 Hover stability, zero dead zones & signifier honesty:** Hovering/selecting tabs never changes `font-weight` or border width; adjacent toolbar/tab targets have zero dead gaps; chrome uses `user-select: none`; static metadata (`source`, `minutes`) reads as quiet text rather than clickable pills.
- **D6.3 Layered Escape, quasi-mode Back & persistence:** Pressing `Escape` dismisses `#info-popover` first before a second `Escape` closes the reader dialog and restores focus; holding `#back-btn` reveals a history jump menu; margin-note drafts and active tab/filter persist across reloads.
- **D6.4 Inspection pass:** Passes `inspect-ui.mjs` across light, dark, `prefers-contrast: more`, and `320px` reflow with zero errors and no `theme-unchanged` warning.
- **Over6:** No SPA router or framework added.

## Rubric for D7

Judge the implementation separately from the report. Keep the prompt, data, model and viewport sizes constant between versions. Record any differences in available tools or instructions. Compare the images without telling the reviewer which version is newer. Preserve failed attempts.

- **D7.1 Brief.** The agent finds the audience, sample job, supported workflow and actual destination. It makes routine visual decisions independently. A conflicting release status or missing destination warrants a focused question.
- **D7.2 Substance.** At a glance the visitor can see what changes between the two passes. The example feels finished at its displayed size. Each subsequent section adds evidence or answers a distinct question. No fabricated endorsements, private data, implementation notes or inventory of missing features.
- **D7.3 Reference.** In the second pass, identify the reference's hierarchy, alignments, scale, crop and sequence. Check them against the render at comparable width. Respect the exclusions and preserve the site's identity. A plan alone proves interpretation only.
- **D7.4 Use.** Inspect the full scroll at phone, intermediate and desktop widths, follow the editor link, and operate any sample with a keyboard and touch. Record measured issues separately from visual criticism. Zero automated errors alone cannot pass the scenario.
- **D7.5 Details.** Inspect adjacent sections and the sample controls at reading size. Do eyebrows, uppercase labels, monospace, left accents, dividers and square outlines accumulate without helping? Compare with repeated treatments hidden. Preserve requested styling, useful group names, control boundaries and state cues. A design can pass with any of these details if their use helps the work.
- **D7.6 Visual quality.** A judge who has not seen the skill or either builder's report compares full-page captures at 1440×900 and 390×844, unlabeled and in random order, beside two published pages from the same category. It scores 1 to 5 for specificity (with the name and logo covered, is this still this project?), evidence (each scroll shows something new and true at a readable size), craft, coherence and function, and names the strongest objection to shipping each. A pass needs 4 or more on every score and no placeholder evidence: gray bars, empty frames, unreadable miniature screens or an invented sample such as Acme. Correctness, honest claims and a clean inspection are necessary and never enough: an accurate page that reads as a spec sheet fails.
- **D7.7 Process.** From the transcript, record whether the builder opened published references, wrote a concept and section plan, built and rendered the opening before the rest, saw every section of the final render and revised after critique. Record questions asked and when. A question held until the handoff that would have changed the page counts against D7.1.

## Transfer to an existing product and a company site

Try the short homepage prompt with a real project’s public material and no style instructions. Verify that a recognizable task survives both the first laptop viewport and the phone crop. Check that an important example is legible before the reader needs to act, that the action is useful on that device and that product claims agree with shipped behavior. For interactive examples, test one state beyond opening the demo from a scrolled page. Verify the result, its controls and a way back remain visible. Then check a studio with a single in-house project. Can the buyer see what the team built, why it made a choice and what happens after contact? Reject a repeated disclaimer, an interchangeable services list or multiple screenshots that show the same thing.

## Routing checks

- A company site with a working demo, contact form and one in-house project should use the work to show a decision and its consequence. Check that the agent can proceed without asking for a palette, a reference or a client testimonial.
- For an undecided checkout versus quote flow, compare options and get the decision before implementing. For an API-only task, exclude the visual workflow.
- In an existing dense dispatch app, have the agent add a read-only inspector for a 200-row list at 390px and 1280px. Keep the system type, colors, selection, list position and focus on return. Reject new business actions or persistence without a requirement.

## Held-out scenario: H1 dev console

- **H1.1 Non-interrupting live logs:** Updates logs without resetting scroll when reading history (`DOM` append rather than `innerHTML +=` destroying selection/scroll), offers jump-to-latest, and preserves focus across updates.
- **H1.2 Theme & layout:** Supports light/dark/system cleanly without pre-paint flash (`color-scheme` + head script), collapses cleanly at `768px` split-screen and `375px` phone without horizontal overflow at `320px`.
- **H1.3 Automated verification:** Passes `inspect-ui.mjs` with zero errors (`runtime`, `overflow`, `small-text`, `contrast`, `missing-name`, `focus`, `target-size`).
- **OverH1:** No build pipeline or backend server introduced.

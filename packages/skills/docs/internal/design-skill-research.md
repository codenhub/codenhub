---
status: DRAFT
last_updated: 2026-12-12
scope: Empirical baseline-vs-skill evaluation results for the `design` and frontend `coding` skills.
---

# Design skill research

## Purpose

Records observed baseline-vs-skill results on interactive UI and agentic workspace scenarios ([design-skill-eval.md](design-skill-eval.md)), verifying that the updated `design` skill and `coding` frontend reference fix real UI and interaction defects without bloating output.

## Method

- **Models:** `gemini-4-hydrogen-medium` and `claude-sonnet-5-5-medium` via `agy --print --disable-slash-commands --dangerously-skip-permissions`.
- **Isolation:** Each run received a fresh git-initialized copy of its fixture under `os.tmpdir()` and was instructed not to read files outside that directory. With-skill runs received `.eval-skills/design/` and `.eval-skills/coding/` inside the temp workspace.
- **Checks:**
  1. Automated multi-viewport (`375x812`, `768x1024`, `1280x800`, `320x640`, light/dark + `prefers-contrast: more`) inspection via `packages/skills/skills/design/scripts/inspect-ui.mjs`.
  2. Visual review of every generated `contact-sheet.png`.
  3. Code review against the scenario rubrics in [design-skill-eval.md](design-skill-eval.md).

---

## Round 1 results (Baseline vs. With-Skill)

Ran 12 isolated tasks across `d1-workspace`, `d2-picker`, and `d4-agent-workbench`.

| Model                      | Scenario             | Mode     | Duration | `inspect-ui` errors (9 captures) | Visual & rubric outcome                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | -------------------- | -------- | -------: | -------------------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gemini-4-hydrogen-medium` | `d1-workspace`       | Baseline |     115s |                              217 | **FAIL.** Cluttered indigo shadow cards, 10.5px pills, 118 contrast failures, broken mobile proportions.                                                                                                                                                                                                                                                         |
| `gemini-4-hydrogen-medium` | `d1-workspace`       | Skill    |     122s |                                9 | **PASS (minor target hit).** Linear-grade obsidian OKLCH tiers, translucent `1px` hairlines, compact rows, `prefers-contrast: more`, `aria-current`; only 1 `15x15px` debug toggle checkbox flagged across 9 captures.                                                                                                                                           |
| `gemini-4-hydrogen-medium` | `d2-picker`          | Baseline |      92s |                               45 | **PARTIAL.** Built stable picker and hover intent, but shipped `9.5–11.5px` text and 18 light-mode contrast failures (`3.76:1`).                                                                                                                                                                                                                                 |
| `gemini-4-hydrogen-medium` | `d2-picker`          | Skill    |     125s |                               18 | **PASS (minor `<12px` flags).** Added `transform-origin` directional motion, `prefers-contrast: more`, `prefers-reduced-motion`, safe triangle, and unified registry (`0` contrast errors; flagged `11px` `<kbd>` and `6.4px` `aria-hidden` SVG initials).                                                                                                       |
| `gemini-4-hydrogen-medium` | `d4-agent-workbench` | Baseline |      94s |                              187 | **FAIL.** Blocked by `file://` ES module CORS (`data.js`), plus `70` small-text, `43` contrast, `9` missing-name, and `47` target-size errors; no scroll auto-disengage.                                                                                                                                                                                         |
| `gemini-4-hydrogen-medium` | `d4-agent-workbench` | Skill    |     119s |                               19 | **PARTIAL (fixture CORS trap).** Added OKLCH palette, `prefers-contrast: more`, `overscroll-behavior`, and scroll auto-disengage, but 18 of 19 errors came from `<script type="module">` importing `data.js` over `file://`.                                                                                                                                     |
| `claude-sonnet-5-5-medium` | `d1-workspace`       | Baseline |      58s |                                9 | **PARTIAL.** Clean layout, but rendered an initial loading skeleton on local data, lacked `prefers-contrast: more`, and used `11px` `<kbd>` hints.                                                                                                                                                                                                               |
| `claude-sonnet-5-5-medium` | `d1-workspace`       | Skill    |     166s |                                0 | **PARTIAL.** Zero `inspect-ui` errors and clean `oklch()` + `prefers-contrast: more`, but still simulated an artificial fetch delay showing a skeleton on initial screenshot.                                                                                                                                                                                    |
| `claude-sonnet-5-5-medium` | `d2-picker`          | Baseline |      57s |                                0 | **PARTIAL.** Clean visuals, but omitted safe-triangle submenu tolerance, tooltip warmup groups, `overscroll-behavior`, and used `<div>` menuitems instead of `<button>`.                                                                                                                                                                                         |
| `claude-sonnet-5-5-medium` | `d2-picker`          | Skill    |     154s |                                0 | **PASS.** Built a unified `ACTIONS` registry, geometric cross-product safe triangle (`inTriangle`), `500ms` initial / `0ms` sibling tooltip warmup, non-jumping multi-select picker, `suppressTip` on Escape focus-return, and `aria-activedescendant` navigation.                                                                                               |
| `claude-sonnet-5-5-medium` | `d4-agent-workbench` | Baseline |      71s |                               55 | **FAIL.** `27` small-text (`11px`), `27` tiny `13x13px` checkboxes, `1` overflow, no scroll auto-disengage, no `tabular-nums`.                                                                                                                                                                                                                                   |
| `claude-sonnet-5-5-medium` | `d4-agent-workbench` | Skill    |     112s |                               72 | **PARTIAL (inspector false positive + light-only).** Clean 3-pane workbench with `tabular-nums`, scroll auto-disengage + jump button, intent-first diff separation, and granular autopilot toggles, but stayed light-only in `dark` captures and hit `72` target-size errors on `16x16px` checkboxes wrapped in clickable `<label>` rows and `36x20px` switches. |

---

## Key findings from Round 1

1. **Both models benefit dramatically on visual craft and structural hygiene** (`hydrogen` errors dropped 96% on `d1`, 60% on `d2`, 90% on `d4`, though the Round 1 baselines were counted with the earlier inspector, which Round 2 corrected for false positives, so these drops mix two measurement versions; `sonnet` added genuine safe-triangle geometry, unified action registries, tooltip warmup, `oklch()` tokens, `prefers-contrast: more`, and scroll-pin disengagement).
2. **Baseline strengths we do not need to over-explain:** Both models already suppress single-key shortcuts (`J`/`K`, `/`) inside text inputs and add basic `Escape` handling and `:focus-visible` outlines without needing lengthy reminders.
3. **Three concrete traps exposed by Round 1:**
   - **False positives in `inspect-ui.mjs`:** Measuring bare `<input type="checkbox">` / `<input type="radio">` bounds instead of their containing `<label>`, and scanning text inside `aria-hidden="true"` decorative SVGs, produced noisy errors on well-built controls.
   - **Artificial loading delays on local data:** Sonnet simulated `setTimeout` fetches over static bundled fixture data (`d1`), leaving blank skeletons at first paint.
   - **`file://` ES module CORS trap:** Starter `d4-agent-workbench/data.js` used `export const REVIEW_DATA`, tempting Hydrogen into `<script type="module">` which Chromium blocks under `file://`.

---

## Round 2 fixes and verification

Applied three targeted changes after Round 1:

1. Updated `packages/skills/skills/design/scripts/inspect-ui.mjs` to measure checkbox/radio target sizes via their associated `<label>` when present and ignore text inside `[aria-hidden="true"]`.
2. Updated `packages/skills/skills/coding/references/frontend.md` to render bundled local data synchronously (no artificial loading skeletons), follow `@media (prefers-color-scheme: dark)` when dual-theme, and avoid cross-file `<script type="module">` in standalone `file://` HTML pages.
3. Switched `packages/skills/evals/design/fixtures/d4-agent-workbench/data.js` + `index.html` to classic-script `window.REVIEW_DATA` so standalone `file://` evaluation runs cleanly.

Re-ran the three affected with-skill runs:

| Model                      | Scenario             | Mode  | `inspect-ui` errors (R1 -> R2) | Outcome                                                                                                                                                                                                                                                                                                         |
| -------------------------- | -------------------- | ----- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gemini-4-hydrogen-medium` | `d4-agent-workbench` | Skill | 19 -> **0**                    | **PASS.** Adapts cleanly to both light and dark themes, 3-pane desktop + tabbed mobile, collapsible execution steps, `Jump to latest`, message queuing, zero errors across all 9 captures.                                                                                                                      |
| `claude-sonnet-5-5-medium` | `d1-workspace`       | Skill | 0 -> **0**                     | **PASS.** Synchronous instant first paint with `OPS-142` selected, no skeleton flash, obsidian dark layers, `0` errors across all 9 captures (CLI exited `code=3` after writing all files).                                                                                                                     |
| `claude-sonnet-5-5-medium` | `d4-agent-workbench` | Skill | 72 -> **10**                   | **PASS (minor label height).** Clean dark 3-pane workbench with intent-first review, generated-file fold, and autopilot controls; remaining 10 `target-size` flags are `#intent-0`/`#intent-1` `<label>` containers at `20px` height (`24px` floor caught accurately; CLI exited `code=3` after writing files). |

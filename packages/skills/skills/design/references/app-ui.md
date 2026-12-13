# Application UI And Workspaces

## Contents

- Surface Craft For Working Apps
- Calm Surface, Deep Power
- Application Shell And Split Views
- Keyboard-First Ergonomics
- Data-Dense Surfaces
- AI And Agentic Interfaces

## Surface Craft For Working Apps

Working applications skip expressive campaign direction, not visual refinement. Separate functional workspace craft from decorative marketing effects:

- **Elevation tiers:** build a clear stack from recessed wells (inputs, progress tracks, search boxes) to the base canvas, raised cards and panels, sticky headers, floating popovers and menus, modal dialogs and drawers, and top-level toasts.
- **Light-mode optical elevation:** pair a subtly recessed off-white canvas (`OKLCH L` ~0.96–0.98) with pure white raised surfaces framed by a `0 0 0 1px oklch(0 0 0 / 0.06)` border ring, a tight contact shadow (`0 1px 2px oklch(0 0 0 / 0.05)`), and a soft ambient shadow instead of heavy gray strokes.
- **Dimmer navigation chrome:** keep persistent rails and sidebars slightly dimmer or quieter than the active workspace canvas so working content leads.
- **Crisp hairline boundaries:** separate adjacent panes and elevated dark surfaces with `1px` translucent borders (`oklch(0 0 0 / 0.08)` in light mode, `oklch(1 0 0 / 0.08–0.12)` in dark mode) that adapt to the ground beneath them instead of heavy opaque gray strokes. These are for decorative pane edges only: the edge of an input, checkbox, or other control whose boundary is the only thing showing it still needs 3:1.
- **Scroll-edge translucency and material restraint:** let sticky headers and toolbars sit flush at `y = 0` and reveal a `1px` hairline or subtle `backdrop-filter` translucency only after content scrolls underneath; never stack translucent glass on top of translucent glass, and never apply glass effects to content cards or lists.
- **Shadow rings and top highlights:** give floating menus, popovers, and elevated controls a crisp `0 0 0 1px` border ring paired with a tight key shadow and soft ambient shadow. On dark raised surfaces and primary controls, a subtle `inset 0 1px 0 oklch(1 0 0 / 0.06)` top highlight reads as physical bevel without looking glossy.
- **No boxed cards inside bordered panes:** inside an already-bordered split pane or rail, separate stacked items (feed entries, tool runs, diff blocks, inspector groups) with space, `1px` hairlines, or a slight surface lightness step instead of wrapping every item in its own rounded bordered card.
- **Monochrome-first controls and quiet entity mentions:** keep ~95% of workspace chrome monochrome (subtle raised neutral fill plus `1px` border, with one high-contrast neutral or a single restrained accent for the primary action) and reserve chromatic fills strictly for semantic state. In repeated rows or session lists, prefer a small colored status dot plus muted text over heavy filled pill boxes on every row, and style inline entity mentions (issue IDs, filenames, document links) with subtle neutral tints and normal-to-medium weight so they do not overpower prose.
- **Optical radius scaling:** scale corner radius with element size (for example, small badges and chips tighter than inputs, inputs tighter than cards and modals) and keep nested corners concentric (`inner radius = outer radius - padding`).

## Calm Surface, Deep Power

Keep the resting interface quiet while making depth immediate for people who live in the tool all day:

- **Hide rare fields until needed:** fields most items do not need, such as due dates or secondary metadata, belong inside an action menu or inspector and remain invisible on the item until set.
- **Let control geometry guide behavior:** size and shape each input for the signal it should produce. A compact comment-sized box invites a concise update; a full document editor invites long prose. Do not add boilerplate templates where short human judgment is the point.
- **Single clear ownership and primary action:** assign one clear owner or primary action per view or item before adding secondary controls.
- **Layer depth and quasi-modes onto familiar chrome:** primary click executes or toggles persistently; hold-and-release acts as a temporary detour that restores prior state (playback, focus, or tool mode) on release; and secondary controls stay consistent across click-and-hold, context menus, universal modifier-clicks (`Cmd/Ctrl+click` across links, search results, history, and multi-select), and magnetic edge snapping that `Cmd/Ctrl+drag` overrides for free placement.
- **Non-linear expert workflows:** avoid forcing rigid sequential wizards ("start → read all → submit at the bottom") onto non-linear work; keep primary completion and review actions persistently reachable.
- **Inline object promotion and focus modes:** let people turn selected text, list items, or findings directly into tracked objects or actions with source context preserved; offer distraction-free reading or media focus modes and automatic Picture-in-Picture handoff when switching views during an active media or live process.
- **Earned, bounded micro-delight:** keep repetitive daily workflows calm; any celebratory touch belongs only on earned milestones (such as clearing a real queue) and never blocks or delays returning to work.
- **User agency over density:** in daily-use workspaces, let people collapse sidebars, toggle compact vs. comfortable density, or switch view modes (list, board, split) when their tasks differ.

## Application Shell And Split Views

- **Match shell to depth:** use a persistent narrow icon rail (`~44px`) plus a collapsible contextual sidebar (`~200–260px`) for multi-area workspaces; for complex multi-session tools, extend to a 4-column topology (icon rail + hierarchical project/session tree with collapsible `Snoozed`/`Done` drawers + active work stream + tabbed artifact inspector); use a single top bar for shallow tools and a bottom tab bar or sheet navigation on phones.
- **Collapsible navigation and tree clarity:** let the sidebar toggle icon reflect open/closed state, give parent disclosure chevrons slightly higher optical emphasis than child rows, show a subtle hover-revealed resize handle with click-to-collapse and shortcut hints, and enforce minimum pane widths so content never crushes.
- **Smart omnibox and direct drag-out:** answer quick lookups inline inside the search/command bar without navigating away, and support direct drag-and-drop of links or rows out of bars and lists where natural.
- **Session and view-adjustment persistence:** preserve active tabs, unsaved drafts, filters, collapsed panels, column widths, saved highlights, and dismissed banners across reloads and accidental closes.
- **Independent scroll regions:** contain scrolling per pane (`overscroll-behavior: contain`) so scrolling a list or chat never drags the outer window, avoid nested double scrollbars, and reveal a sticky header hairline or subtle shadow only after content scrolls beneath it.
- **Split views and inspectors:** pair a list or tree with an inline detail pane or side inspector for rapid triage instead of forcing full-page round trips or blocking modals. At tablet and split-screen widths (`768–1024px`), collapse secondary sidebars into drawers or stacked panes cleanly.
- **Platform chrome and safe areas:** align custom titlebars with OS window controls, keep drag regions clear of interactive buttons, and pad fixed bars on touch devices with `env(safe-area-inset-*)`.

## Keyboard-First Ergonomics

- **Command palette (`Cmd/Ctrl+K`):** open with focus already inside the filter input, match queries instantly across actions, navigation, and recent items, support `Arrow` keys plus section jumping, show `<kbd>` shortcut hints inline, and dismiss cleanly with `Escape`.
- **Composite widgets:** implement roving `tabindex` or `aria-activedescendant` so `Arrow` keys, `Home`, `End`, and typeahead move through lists, menus, tabs, grids, and trees rather than forcing dozens of `Tab` stops.
- **Guard single-key shortcuts:** bindings such as `J`/`K`, `/`, or `C` must stay inactive whenever focus sits inside an input, textarea, select, or `contenteditable` region, and people need a way to turn them off or remap them (WCAG 2.1.4).
- **Expose shortcuts where people look:** render `<kbd>` hints inside tooltips and menus and provide a quick shortcut reference (`?`) instead of inventing silent, unlinked bindings.
- **Power-user selection and submission:** support `Shift+Click` range selection and `Cmd/Ctrl+Click` toggling in multi-select lists, `Enter` / `Escape` for inline edits, and `Cmd/Ctrl+Enter` to submit multi-line editors and forms.

## Data-Dense Surfaces

- **Compact density metrics:** target `32–44px` row heights for scannable lists and tables; avoid padding every row like a marketing card.
- **Micro-label and pill grammar:** pair quiet micro-labels (`Status`, `Risk`, `Checks`, `Owner`) with compact semantic pills—such as a horizontal label-over-pill metadata strip on object headers—so dense operational state reads at a glance without wrapping paragraphs.
- **Honest filtered metrics:** whenever a summary count excludes noise (such as generated or test files), mark it visibly as filtered with an icon or label and keep the full total one click away.
- **Alert and badge habituation:** reserve chromatic or pulsing badges for newly changed or action-required items and let users clear or snooze them so a quiet state stays genuinely quiet.
- **Truncation with full fidelity:** truncate long single-line identifiers or titles cleanly (`text-overflow: ellipsis`) only when the full string stays reachable via tooltip, detail pane, or accessible text.
- **Numeric alignment:** set table metrics, timestamps, and diff counters with `tabular-nums` and right-align numeric columns for instant vertical scanning.
- **Spatial constancy:** never reorder, reflow, or shift action buttons out from under the user's pointer while they are interacting with a list, table, or menu.

## AI And Agentic Interfaces

- **Workspaces over bare chatbots:** when people steer ongoing work, embed the assistant inside the product's working context (a contextual rail, a split workbench beside live previews and diffs, or inline document/code actions) rather than trapping them in an isolated chat box.
- **Streaming stability and scroll autonomy:** keep message and code-block layout stable as tokens arrive so surrounding controls do not jitter. Auto-scroll only while pinned to the bottom, disengage immediately the moment the user scrolls up, and always keep a visible Stop/Cancel control active.
- **Occupied-time progress:** replace opaque spinners during multi-step runs with terse, live status lines naming the current step (_"Scanning workspace… Running checks…"_), collapsible reasoning/tool-call timelines, and elapsed duration.
- **Unified attribution and target dispatchers:** give human teammates and agents identical list hierarchy, avatar slots, reviewer pickers, and interleaved timeline cards instead of isolating AI in a separate glowing chat panel, and use compact split dispatchers (`Build ▾` → Cloud vs. Local) when work targets multiple runtimes.
- **Intent-first review and 1-click remediation:** when agents generate multi-file changes or large outputs, lead with a thematic, human-oriented summary grouped by intent before the raw file diff, distinguish meaningful changes from generated/test noise, embed `Before`/`After` visual state proofs alongside checks when UI changes, and attach 1-click executable action pills directly to review findings.
- **Human-in-the-loop control:** surface active agent sessions in navigation with clear states (`running`, `waiting for input`, `done`, `failed`), support queuing follow-up messages while a run is active, and gate irreversible or automated actions behind granular permission toggles and inspectable diff/preview cards.

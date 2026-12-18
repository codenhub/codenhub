# Application UI And Workspaces

## Contents

- Start With A Real Task
- Surface Craft For Working Apps
- Calm Surface, Deep Power
- Application Shell And Split Views
- Keyboard-First Ergonomics
- Data-Dense Surfaces
- AI And Agentic Interfaces

## Start With A Real Task

Trace the frequent path in the current product. Identify what the person needs to see together, what changes, what must stay in place and how they recover. Draw the screen around a realistic populated state. Put the working object and the next useful action in reach before adding chrome.

- For a queue, align the values that distinguish neighboring items. Show the selected item in context with recognizable details and keep the next candidate visible. At narrow widths, let detail take the space it needs and return to the same item, filters, scroll offset and focus. Check the last row and a long title. Distinguish keyboard focus, selection and urgency without relying on hue alone.
- For a reading or creation tool, prioritize the content area and a stable insertion point. Show contextual controls near their target without obscuring it. For a checkout or a form, keep the summary, what is needed next and recovery from an error clear. A single useful column may be enough.
- Preserve existing capability boundaries. “Inspect” does not imply a new “approve” action. Seek character in the product's own objects, useful previews, careful typography, informative transitions and the treatment of selection. Skip invented metrics, generic summary cards and a new app shell around an existing view.
- Try the task by keyboard and by touch. Check small, empty, slow, stale, failed and overflowing states as applicable. Look for lost work, a list jumping on refresh, a control hidden behind a keyboard, or an inspector with no clear way back.

The patterns below address specific needs. Use only those that serve the requested workflow and fit the system. A new shortcut, mode, saved preference or permission is a product decision.

## Surface Craft For Working Apps

Start with a populated screen at the intended size. Identify the object being worked on, the evidence needed and the task's stopping point. Give the most useful content the best space. In a read-only inspector, someone should be able to distinguish two records and resolve the question that brought them there. Keep navigation available without making a routine step look like the primary business action.

- **Selection and focus.** Compare a resting row, a selected row and another row with keyboard focus. Try a change of surface with an existing cue such as stronger text, paired with a separate focus ring. Reserve space so text does not jump. Avoid a leading stripe or extra badge when these already communicate selection. Verify the states in grayscale and forced colors as appropriate.
- **Edges.** Trace the row, header and scroll viewport together. For a list of short entries, try grouping by spacing alone. When a line aids scanning, align its endpoints to the content or carry it across the intended surface. A full-width border inside a scroll container can finish one scrollbar short of its header. Check a long and short list with native scrollbars. Align insets or let the surrounding surface own the boundary. Keep scrolling discoverable.
- **Information pairs.** A reason like “Awaiting inspection” can head the explanation. A collection of fields benefits from consistent term and value columns or stacked pairs. Preserve semantic associations. Check every change of layout with a short and a long value. On a narrow screen, “Delivery Next working day” reads as a fragment even if the first word is smaller. Stack the pair or write “Arrives next working day”.
- **Controls.** Group actions with what they change. Check the hit area and visible shape separately. Inspect neighboring icon shapes and their alignment with type in normal, disabled and focused states. Use a coherent icon set or a text label. A font's arrow character can look tiny, drift off center or change across platforms.
- **Depth.** Align and group on a common surface first. Reserve a change of material, fine keyline or tight shadow for a real layer, such as a floating menu. Keep control boundaries legible. Match the product's light and dark surfaces. Add a sticky edge only when something scrolls under it. Avoid nesting outlined cards inside outlined panes.
- **Density.** Check what people can recognize without opening every item. A sparse column of empty marks may work better as an attachment indicator only where evidence exists. Show two similar records. Can someone pick the right one from an identifier or distinguishing detail? Can they compare it with the source after the list collapses? Size previews for the difference that matters. Recognizing a garment and inspecting its stitching need different scales.

## Calm Surface, Deep Power

Keep the resting interface quiet while making depth immediate for people who live in the tool all day:

- **Hide rare fields until needed:** fields most items do not need, such as due dates or secondary metadata, belong inside an action menu or inspector and remain invisible on the item until set.
- **Let control geometry guide behavior:** size and shape each input for the signal it should produce. A compact comment-sized box invites a concise update; a full document editor invites long prose. Do not add boilerplate templates where short human judgment is the point.
- **Single clear ownership and primary action:** assign one clear owner or primary action per view or item before adding secondary controls.
- **Layer depth and quasi-modes onto familiar chrome:** primary click executes or toggles persistently; hold-and-release acts as a temporary detour that restores prior state (playback, focus, or tool mode) on release; and secondary controls stay consistent across click-and-hold, context menus, universal modifier-clicks (`Cmd/Ctrl+click` across links, search results, history, and multi-select), and magnetic edge snapping that `Cmd/Ctrl+drag` overrides for free placement.
- **Non-linear expert workflows:** avoid forcing rigid sequential wizards ("start → read all → submit at the bottom") onto non-linear work; keep primary completion and review actions persistently reachable.
- **Inline object promotion and focus modes:** when supported, let people turn selected text, list items, or findings directly into tracked objects or actions with source context preserved; offer distraction-free reading or media focus modes and automatic Picture-in-Picture handoff when switching views during an active media or live process.
- **Earned, bounded micro-delight:** keep repetitive daily workflows calm; any celebratory touch belongs only on earned milestones (such as clearing a real queue) and never blocks or delays returning to work.
- **User agency over density:** in daily-use workspaces, let people collapse sidebars, toggle compact vs. comfortable density, or switch view modes (list, board, split) when their tasks differ.

## Application Shell And Split Views

- **Match shell to depth:** consider a persistent narrow icon rail (`~44px`) plus a collapsible contextual sidebar (`~200–260px`) for multi-area workspaces; for complex multi-session tools, extend to a 4-column topology (icon rail + hierarchical project/session tree with collapsible `Snoozed`/`Done` drawers + active work stream + tabbed artifact inspector); use a single top bar for shallow tools and a bottom tab bar or sheet navigation on phones.
- **Collapsible navigation and tree clarity:** let the sidebar toggle icon reflect open/closed state, give parent disclosure chevrons slightly higher optical emphasis than child rows, show a subtle hover-revealed resize handle with click-to-collapse and shortcut hints, and enforce minimum pane widths so content never crushes.
- **Smart omnibox and direct drag-out:** answer quick lookups inline inside the search/command bar without navigating away, and support direct drag-and-drop of links or rows out of bars and lists where natural.
- **Session and view-adjustment persistence:** preserve position and unsaved work through the product's existing state model. For restoration across reloads, follow its privacy and retention rules.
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

- **Compact rows.** For single-line desktop tables, try 32–44px rows. Test how many neighboring entries remain visible with thumbnails, two-line copy or larger touch targets. Use shared column labels where possible. Reserve badges for states that need to stand out among peers.
- **Honest filtered metrics:** whenever a summary count excludes noise (such as generated or test files), mark it visibly as filtered with an icon or label and keep the full total one click away.
- **Alert and badge habituation:** reserve chromatic or pulsing badges for newly changed or action-required items and let users clear or snooze them so a quiet state stays genuinely quiet.
- **Truncation with full fidelity:** truncate long single-line identifiers or titles cleanly (`text-overflow: ellipsis`) only when the full string stays reachable via tooltip, detail pane, or accessible text.
- **Numeric alignment:** set table metrics, timestamps, and diff counters with `tabular-nums` and right-align numeric columns for instant vertical scanning.
- **Spatial constancy:** never reorder, reflow, or shift action buttons out from under the user's pointer while they are interacting with a list, table, or menu.

## AI And Agentic Interfaces

- **Workspaces over bare chatbots:** when people steer ongoing work, embed the assistant inside the product's working context (a contextual rail, a split workbench beside live previews and diffs, or inline document/code actions) rather than trapping them in an isolated chat box.
- **Streaming stability and scroll autonomy:** keep message and code-block layout stable as tokens arrive so surrounding controls do not jitter. Auto-scroll only while pinned to the bottom, disengage immediately the moment the user scrolls up, and always keep a visible Stop/Cancel control active.
- **Occupied-time progress:** replace opaque spinners during multi-step runs with terse, live status lines naming the current step (_"Scanning workspace… Running checks…"_), collapsible activity histories, and elapsed duration.
- **Unified attribution and target dispatchers:** give human teammates and agents identical list hierarchy, avatar slots, reviewer pickers, and interleaved timeline cards instead of isolating AI in a separate glowing chat panel, and use compact split dispatchers (`Build ▾` → Cloud vs. Local) when work targets multiple runtimes.
- **Review by intent.** For multi-file changes, lead with what changed for the person using the product. Separate generated output from substantive edits. Show the affected states beside the checks when UI changes. Keep supported actions next to their findings and retain confirmation for consequential changes.
- **Human-in-the-loop control:** surface active agent sessions in navigation with clear states (`running`, `waiting for input`, `done`, `failed`), support queuing follow-up messages while a run is active, and gate irreversible or automated actions behind granular permission toggles and inspectable diff/preview cards.

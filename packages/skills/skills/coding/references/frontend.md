# Frontend And UI Architecture

Load this file only when building or changing browser UI, components, or client-side interaction.

## Contents

- Perceived Speed And Async State
- Non-Interrupting Live Updates
- Unified Action Registry
- UI State Machines And Lifecycle
- Baseline Accessibility Floor

## Perceived Speed And Async State

- **Optimistic updates with explicit rollback:** for high-success, cheaply reversible user actions (toggling, starring, reordering, quick edits), update UI state immediately and roll back cleanly with a local error message if the write fails. When Rule 6's normal "write first" order would insert a visible lag, treat this as a documented optimistic exception and verify rollback on failure.
- **Cancel stale work:** pass an `AbortSignal` (or track a monotonic request sequence ID) on search-as-you-type, filter, and route-switch fetches so an older, slower response never overwrites newer input.
- **Avoid spinner flicker:** suppress loading indicators for operations faster than ~300ms; once shown, keep the indicator visible briefly (~300–400ms) or replace it with live staged progress rather than flashing for one frame.
- **Client cache / local-first state:** keep workspace data available in client memory or storage when people navigate back or filter so repeated views render at once and sync in the background. Render bundled or already-available local data synchronously on first paint—never invent artificial loading delays or flash a skeleton over data already in hand.
- **Explicit interaction latency budgets & atomic commits:** translate UX speed targets into hard subsystem budgets (under ~100ms local response for daily controls). Prefer fast atomic updates over streaming noisy intermediate guesses when interim errors would interrupt or distract users into correcting half-finished output.
- **Honest filtered counts:** when summary totals exclude noise (such as generated or test files), expose a visible filtered indicator alongside the count and keep the raw total accessible on demand.

## Non-Interrupting Live Updates

When a view streams logs, polls status, or applies real-time patches:

- **Preserve scroll position:** auto-scroll only when the container is already pinned near the bottom; pause auto-scroll immediately when the user scrolls up, and offer a quiet jump-to-latest cue.
- **Preserve focus, selection, and drafts:** never replace an entire DOM subtree or remount inputs on a background refresh when patching changed nodes keeps keyboard focus, active text selection, and unsaved input intact.
- **Label stale slow data:** when remote data lags behind local state, surface its age or sync status rather than pretending it is fresh.
- **Session and view-preference persistence:** persist active workspace state (open tabs/panes, filters, collapsed panels, dismissed banners, annotations) in the URL or local storage, and keep unsaved drafts out of URLs (use local storage or another client store) so reloads and accidental closes do not destroy user context.

## Unified Action Registry

- Drive toolbar buttons, context menus, command palettes, and keyboard shortcuts from one shared action registry (ID, label, shortcut, availability predicate, handler) so labels, disabled states, and behavior stay identical across surfaces.
- Scope global single-key shortcuts cleanly: ignore them whenever focus sits inside an `<input>`, `<textarea>`, `<select>`, or `[contenteditable]` element, offer a setting to turn them off or remap them (WCAG 2.1.4), and always `unregister` or remove listeners on teardown.
- Enforce **Escape stack layering** (dismiss only the topmost active tooltip/popover, inline edit, menu, or dialog), consistent **modifier-clicks** (`Cmd/Ctrl+click`, `Shift+click`), and **press-and-hold quasi-mode restoration** (returning prior playback, focus, or mode state cleanly on release).

## UI State Machines And Lifecycle

- Model async and view state as explicit discriminated unions (`idle | loading | ready | empty | error`, plus `optimistic` or `saving` where needed) instead of independent boolean flags (`isLoading && isError`) that allow impossible states.
- Tear down every DOM listener, timer, `AbortController`, `ResizeObserver`, `IntersectionObserver`, and live stream when a component or view unmounts.
- Prevent pre-paint theme flash by applying the initial theme class/attribute and `color-scheme` before first paint when supporting light and dark themes (following `@media (prefers-color-scheme: dark)` until overridden), and reserve layout dimensions for async media or panels to avoid layout shift.
- In standalone HTML files opened directly via `file://` without a dev server or bundler, avoid ES module `<script type="module">` imports across local files because browsers block `file://` module loads under CORS.
- Keep interactive chrome jitter-free: never change `font-weight` or border thickness on hover/selected, reserve width with `tabular-nums` for live counters/timers, set `user-select: none` on buttons/tabs/handles, `touch-action: manipulation` on controls, `pointer-events: none` on decorative layers and non-interactive input icons, `scrollbar-gutter: stable` on scrollable panes, and disable `spellcheck` on technical/ID inputs.

## Baseline Accessibility Floor

Even in small prototypes, demos, or internal tools, keep these baseline guarantees intact:

- Use semantic native elements (`<button>`, `<a href>`, `<label>`, `<dialog>`) instead of clickable `<div>` elements.
- Move focus into modal dialogs/drawers on open, keep focus inside while open, close on `Escape`, and restore focus to the opener on close.
- Give every icon-only control an accessible name, mark active navigation with `aria-current`, keep a visible `:focus-visible` indicator, and respect `prefers-reduced-motion`.

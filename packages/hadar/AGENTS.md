# packages/hadar

## Traps

Measured with Playwright 1.63.0, WebKit 26.6, React 19.3.1, TypeScript 6.0.3 unless a trap says otherwise; tests named are in `tests/e2e/` or `src/`.

- **WebKit fires `beforeunload` before `navigate` when leaving the document**; Chromium and Firefox fire `navigate` first. `src/blocking.ts` lets such a `navigate` through when the `beforeunload` just before it prompted; the `navigate` arrives in the same task as the confirmed `beforeunload`, before a `setTimeout(0)` set in it (20 of 20, Playwright 1.63.0), and `src/blocking.ts` forgets the prompt in that timer; keep both orders covered in `router.test.ts`.
- **WebKit breaks session history once a page cancels a traversal**: the next back or forward reloads, even without the router. Those tests are `test.fail` for WebKit; drop the marks when they start passing.
- **Playwright's auto-waiting hangs in WebKit while a navigation is held**: `click()`, `expect(locator)` and `goBack()` wait on it; `evaluate()` and `count()` do not. Use `noWaitAfter` and `evaluate` until it is released.
- **WebKit skips plain links when tabbing through the gallery**. Prefer focusing the link directly in a test that is not about Tab order; even with `tabindex="0"`, Tab missed it about 1 run in 12 in `pages.spec.ts`.
- **Vite serves the playground only at `/app/`**: `/app` gets Vite 8's "did you mean" page. `dev/redirect-to-base.ts` redirects; tests open `/app/`.
- **WebKit crashes on Back when a traversal handler calls `document.startViewTransition`**: 40 of 40 on a plain page without the router. View transition tests check traversal outside WebKit only; to recheck a newer WebKit, drop that guard and run `--project=webkit --repeat-each=60`.
- **WebKit leaves the window at the top after Back through React's `<ViewTransition>` at device scale factor 2** ("Desktop Safari"): 20 of 20 locally, none at scale 1 or without view transitions, but only some runs on Linux CI, where a `test.fail` mark passed unexpectedly (December 2026). So the test is `test.fixme` in WebKit; window scroll is also tested on the SSR page. To recheck, drop the mark and run `--project=webkit --repeat-each=20`.
- **A click before the lazy History fallback loads is a full page load**, so a later Back reloads. Shim tests wait for `history.scrollRestoration === "manual"`, which the fallback sets once listening.
- **WebKit sometimes loads a guard's redirect target in full** (about 3 runs in 10), on the right page either way; a hook that threw synchronously did it 8 in 10 until `src/router.ts` started the redirect after a microtask. The redirect test checks for the same document outside WebKit only.
- **"follows back and forward" times out about 1 run in 25 in WebKit**, on `main` too. Rerun with `--repeat-each` before blaming a change.
- **Internal reads of the default `RouterState`/`RouteView` compute the registered match union** in the registered type tests: about 170,000 more instantiations at 1,100 routes (`types.cost.test.ts`). Prefer `<AnyRouter>` inside the package.
- **`RouteBuilder` and `GroupBuilder` need explicit `in out`**: measured structurally, one route with `children` cost about 235,000 type instantiations instead of under 1,000 (`types.cost.test.ts`).
- **React streams nothing while a pending boundary sits at the stream's root**: render `RouterProvider` inside an element (`ssr.test.ts`).
- **React hydrates a pending boundary only while `document.readyState` is `"loading"`**; jsdom reports `"complete"`, so `ssr.test.ts` stubs it.
- **React's Profiler misses the filtered link update when `TimingContext` wraps only the route tree** in `RouterProvider`. The pending attributes changed but the profiler callback never ran in three runs of "keeps unrelated pathname links asleep" in `react-link.test.ts`. Prefer placing `TimingContext` above `RenderedStateContext` (`PendingPathContext` when measured), keeping the tree beside the announcer.
- **A hydrated root's late scheduler work threw `reading 'event'` in about half the runs** of a later test that stubs `window` away (scheduler 0.28.0). `ssr.test.ts`'s `afterEach` lets a few tasks pass; keep it.
- **`createElement(Outlet, { name })` fails to typecheck** under `exactOptionalPropertyTypes`; cast to `ComponentType<OutletProps>`. JSX is fine.

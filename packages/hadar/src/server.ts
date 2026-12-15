/**
 * Server rendering helpers for apps that render HTML strings: the scripts that carry a render's state and its
 * streamed `load` results to the browser. React apps get them from `RouterProvider` instead.
 *
 * @packageDocumentation
 */

import { RouterError } from "./errors";
import type { LoadEntry } from "./hydration";
import { loadEntry, scriptTag, stateEntry, streamsSlot } from "./hydration-scripts";
import { getInternals, type RenderSnapshot, type RouterInternals, type SlotView } from "./internal";
import type { AnyRouter } from "./types";

/** Options of {@link hydrationScript} and {@link loadScripts}. */
export interface ScriptOptions {
  /** The nonce the page's Content Security Policy requires on inline scripts. */
  readonly nonce?: string | undefined;
}

const renderOf = (router: AnyRouter): readonly [RouterInternals, RenderSnapshot] => {
  const internals = getInternals(router);
  const render = internals.render();
  if (!render) {
    throw new RouterError("router.no_navigation", "Nothing to send: router.load has not rendered a page.");
  }
  return [internals, render];
};

/**
 * The `<script>` element carrying the state `router.load` rendered, for the browser's router to adopt. Put it in the
 * page before the app's own scripts.
 *
 * @throws {RouterError} `router.no_navigation` when `router.load` has not rendered.
 */
export function hydrationScript(router: AnyRouter, options?: ScriptOptions): string {
  const [internals, render] = renderOf(router);
  return scriptTag(stateEntry(render, internals.serialize), options?.nonce);
}

/**
 * One `<script>` element per `load` result that is a promise, yielded as each settles, then ending; for a renderer
 * that streams the page. It ends early, yielding nothing more, when the request's `signal` aborts or a newer
 * `router.load` replaces the render.
 *
 * @throws {RouterError} `router.no_navigation` when `router.load` has not rendered.
 */
export function loadScripts(router: AnyRouter, options?: ScriptOptions): AsyncIterable<string> {
  const [internals, render] = renderOf(router);
  const nonce = options?.nonce;
  // Record completions from this call, even while the renderer is writing the shell or an earlier script.
  // Racing promises that already settled would give their declaration order instead.
  const ready: LoadEntry[] = [];
  const waiting = new Map<number, Promise<void>>();
  const collect = async (slot: SlotView): Promise<void> => {
    ready.push(await loadEntry(render.stream, slot, internals.serialize));
    waiting.delete(slot.id);
  };
  for (const slot of render.slots) {
    if (slot && streamsSlot(slot)) {
      waiting.set(slot.id, collect(slot));
    }
  }
  // The client disconnected, or a newer `router.load` replaced this render: nobody reads the rest, and a `load`
  // that ignores its signal would otherwise keep the stream, and the router, waiting forever.
  const { signal } = render;
  const aborted = signal.aborted
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
  async function* stream(): AsyncGenerator<string> {
    while (ready.length > 0 || waiting.size > 0) {
      if (ready.length === 0) {
        // oxlint-disable-next-line no-await-in-loop -- send the next script as soon as any result is ready
        await Promise.race([...waiting.values(), aborted]);
      }
      if (signal.aborted) {
        return;
      }
      yield scriptTag(ready.shift()!, nonce);
    }
  }
  return stream();
}

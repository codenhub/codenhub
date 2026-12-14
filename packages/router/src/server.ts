/**
 * Server rendering helpers for apps that render HTML strings: the scripts that carry a render's state and its
 * streamed `load` results to the browser. React apps get them from `RouterProvider` instead.
 *
 * @packageDocumentation
 */

import { RouterError } from "./errors";
import { loadEntry, scriptTag, stateEntry, type LoadEntry } from "./hydration";
import { getInternals, type RenderSnapshot, type RouterInternals } from "./internal";
import type { AnyRouter } from "./types";

/** Options of {@link hydrationScript} and {@link loadScripts}. */
export interface ScriptOptions {
  /** The nonce the page's Content Security Policy requires on inline scripts. */
  readonly nonce?: string | undefined;
}

const renderOf = (router: AnyRouter): { internals: RouterInternals; render: RenderSnapshot } => {
  const internals = getInternals(router);
  const render = internals.render();
  if (render === null) {
    throw new RouterError("router.no_navigation", "Nothing to send: router.load has not rendered a page.");
  }
  return { internals, render };
};

/**
 * The `<script>` element carrying the state `router.load` rendered, for the browser's router to adopt. Put it in the
 * page before the app's own scripts.
 *
 * @throws {RouterError} `router.no_navigation` when `router.load` has not rendered.
 */
export function hydrationScript(router: AnyRouter, options?: ScriptOptions): string {
  const { internals, render } = renderOf(router);
  return scriptTag(stateEntry(render, internals.serialize), options?.nonce);
}

/**
 * One `<script>` element per `load` result that is a promise, yielded as each settles, then ending; for a renderer
 * that streams the page.
 *
 * @throws {RouterError} `router.no_navigation` when `router.load` has not rendered.
 */
export function loadScripts(router: AnyRouter, options?: ScriptOptions): AsyncIterable<string> {
  const { internals, render } = renderOf(router);
  return stream(internals, render, options?.nonce);
}

const tagged = async (id: number, entry: Promise<LoadEntry>): Promise<readonly [number, LoadEntry]> => [
  id,
  await entry,
];

async function* stream(internals: RouterInternals, render: RenderSnapshot, nonce?: string): AsyncGenerator<string> {
  // The slots the state entry sent as promises, the ones whose results the browser waits for.
  const waiting = new Map<number, Promise<readonly [number, LoadEntry]>>();
  for (const slot of render.slots) {
    if (slot !== null && (slot.isPromise() || slot.outcome() === null)) {
      waiting.set(slot.id, tagged(slot.id, loadEntry(render.stream, slot, internals.serialize)));
    }
  }
  while (waiting.size > 0) {
    // oxlint-disable-next-line no-await-in-loop -- each result is sent as soon as it settles, in settle order
    const [id, entry] = await Promise.race(waiting.values());
    // A newer `router.load` replaced this render, and the browser will never read the old one's results.
    if (internals.render() !== render) {
      return;
    }
    waiting.delete(id);
    yield scriptTag(entry, nonce);
  }
}

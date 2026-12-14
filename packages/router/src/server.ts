/**
 * Server rendering helpers for apps that render HTML strings: the scripts that carry a render's state and its
 * streamed `load` results to the browser. React apps get them from `RouterProvider` instead.
 *
 * @packageDocumentation
 */

import type { AnyRouter } from "./types";

/** Options of {@link hydrationScript} and {@link loadScripts}. */
export interface ScriptOptions {
  /** The nonce the page's Content Security Policy requires on inline scripts. */
  readonly nonce?: string | undefined;
}

/**
 * The `<script>` element carrying the state `router.load` rendered, for the browser's router to adopt. Put it in the
 * page before the app's own scripts.
 *
 * @throws {RouterError} `router.no_navigation` when `router.load` has not rendered.
 */
export function hydrationScript(router: AnyRouter, options?: ScriptOptions): string {
  void router;
  void options;
  throw new Error("not implemented");
}

/**
 * One `<script>` element per `load` result that is a promise, yielded as each settles, then ending; for a renderer
 * that streams the page.
 *
 * @throws {RouterError} `router.no_navigation` when `router.load` has not rendered.
 */
export function loadScripts(router: AnyRouter, options?: ScriptOptions): AsyncIterable<string> {
  void router;
  void options;
  throw new Error("not implemented");
}

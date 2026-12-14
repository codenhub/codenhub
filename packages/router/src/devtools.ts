/**
 * A devtools panel for the router, built on `router.inspect()`, without a framework.
 *
 * @packageDocumentation
 */

import type { AnyRouter } from "./types";

/** Options of {@link mountDevtools}. */
export interface DevtoolsOptions {
  /** Where to mount the panel. @defaultValue `document.body` */
  readonly target?: Element | undefined;
  /** Start opened. @defaultValue `false` */
  readonly open?: boolean | undefined;
}

/**
 * Mounts a panel showing the router's state, the kept `load` results, the guards, and a log of navigations, guards,
 * and loads. Without a `document`, such as on a server, it does nothing and warns once.
 *
 * @returns A function that unmounts it.
 */
export function mountDevtools(router: AnyRouter, options?: DevtoolsOptions): () => void {
  void router;
  void options;
  throw new Error("not implemented");
}

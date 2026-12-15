import type { AnyRouter, NavigationKind, RouterState } from "./types";

/** Why a guard runs: the input it read that changed, or the kind of navigation that always asks again. */
export type GuardReason =
  | "first"
  | "params"
  | "search"
  | "query"
  | "location"
  | "traverse"
  | "reload"
  | "invalidate"
  | "submit"
  | "refresh"
  | "start"
  | "hydration";

/** Why a `load` runs: the input it read that changed, or what asked for a fresh result. */
export type LoadReason =
  | "first"
  | "params"
  | "search"
  | "query"
  | "parent"
  | "stale"
  | "refresh"
  | "invalidate"
  | "action"
  | "preload";

/** What a hook read of its context, as an inspection event shows it. */
export interface ReadsInfo {
  /** The param keys it read, or `"all"` when it enumerated them. */
  readonly params: readonly string[] | "all";
  /** The search keys it read, or `"all"` when it enumerated them. */
  readonly search: readonly string[] | "all";
  /** Whether it read `location`, which stands for the whole URL. */
  readonly location: boolean;
}

/** A `load` result the router holds, as a `snapshot` event lists it. */
export interface SlotInfo {
  /** The slot's id, unique for the router's lifetime, which load events carry too. */
  readonly slot: number;
  /** The compiled level the result belongs to: a layout and its `"/"` index share a pattern, never a level. */
  readonly level: number;
  /** The level's pattern, such as `"/users/:id"` or `"(auth)"`. */
  readonly pattern: string;
  /** The pathname and query of the page the result was loaded for. */
  readonly page: string;
  /** Where the result is kept: on screen, with a history entry, for a preload, or behind a modal. */
  readonly where: "screen" | "history" | "preload" | "background";
  /** A pending or settled promise, or a value `load` returned as is. */
  readonly status: "pending" | "fulfilled" | "rejected" | "value";
  /** Milliseconds since it settled, or `null` while it is pending. */
  readonly age: number | null;
  /** The history entry key it is kept with, or `null`. */
  readonly key: string | null;
}

// The events, without the fields every event has.
type InspectEventBody =
  | {
      readonly type: "snapshot";
      readonly state: RouterState<AnyRouter>;
      readonly slots: readonly SlotInfo[];
      readonly guards: readonly { readonly level: number; readonly pattern: string; readonly reads: ReadsInfo }[];
    }
  | {
      readonly type: "navigation-start";
      readonly url: string;
      readonly navigationType: "push" | "replace" | "reload" | "traverse" | "load";
      readonly formData: boolean;
    }
  | { readonly type: "navigation-commit"; readonly url: string; readonly kind: NavigationKind | undefined }
  | {
      readonly type: "navigation-cancel";
      readonly url: string;
      readonly reason: "blocked" | "superseded" | "stopped" | "error";
      readonly error?: unknown;
    }
  | { readonly type: "navigation-redirect"; readonly from: string; readonly to: string }
  | {
      readonly type: "guard-start";
      readonly level: number;
      readonly pattern: string;
      readonly reason: GuardReason;
      readonly keys?: readonly string[];
    }
  | {
      readonly type: "guard-end";
      readonly level: number;
      readonly pattern: string;
      readonly outcome: "pass" | "redirect" | "notFound" | "error";
      readonly error?: unknown;
    }
  | { readonly type: "guard-reuse"; readonly level: number; readonly pattern: string }
  | {
      readonly type: "load-start";
      readonly slot: number;
      readonly level: number;
      readonly pattern: string;
      readonly page: string;
      readonly reason: LoadReason;
      readonly keys?: readonly string[];
    }
  | {
      readonly type: "load-settle";
      readonly slot: number;
      readonly level: number;
      readonly pattern: string;
      readonly page: string;
      readonly ok: boolean;
      readonly error?: unknown;
    }
  | {
      readonly type: "load-reuse";
      readonly slot: number;
      readonly level: number;
      readonly pattern: string;
      readonly page: string;
      readonly from: "screen" | "history" | "preload" | "hydration" | "background";
    }
  | {
      readonly type: "load-abort";
      readonly slot: number;
      readonly level: number;
      readonly pattern: string;
      readonly page: string;
      readonly reason: "left" | "superseded" | "invalidate" | "stale" | "evicted" | "stopped";
    }
  | { readonly type: "cache-stash"; readonly key: string; readonly patterns: readonly string[] }
  | {
      readonly type: "cache-evict";
      readonly key: string | null;
      readonly slot: number;
      readonly level: number;
      readonly pattern: string;
      readonly reason: "limit" | "invalidate" | "action" | "stale" | "entry-gone";
    }
  | {
      readonly type: "cache-preload";
      readonly slot: number;
      readonly level: number;
      readonly pattern: string;
      readonly page: string;
    }
  | { readonly type: "action-start"; readonly level: number; readonly pattern: string }
  | {
      readonly type: "action-end";
      readonly level: number;
      readonly pattern: string;
      readonly outcome: "value" | "redirect" | "error";
    };

/**
 * What the router reports to `router.inspect()` listeners, such as devtools and logs: navigations, guards, `load`
 * results, the kept results, and actions. Each event is a plain object; `error` holds what a hook threw, as thrown.
 */
export type InspectEvent = {
  /** When it happened, as `performance.now()` gives it. */
  readonly time: number;
  /** The id of the navigation it belongs to, which a late settlement keeps, or 0 for none. */
  readonly navigation: number;
} & InspectEventBody;

/** An event as the router builds it, before the inspector stamps its time. */
export type InspectEventInit = { readonly navigation: number } & InspectEventBody;

/** The inspection listeners of a router. */
export interface Inspector {
  /** Whether a listener exists, so the router builds events only then. */
  has(): boolean;
  /** Stamps the event's time and calls every listener; a listener's error is reported, never thrown. */
  emit(event: InspectEventInit): void;
  /**
   * Adds a listener.
   *
   * @returns A function that removes it.
   */
  add(listener: (event: InspectEvent) => void): () => void;
}

/**
 * Reports an error nothing awaits, as an uncaught error would be: through `reportError` where the host has it, such
 * as in a browser, or else `console.error`, as on Node.
 */
export const report = (error: unknown): void => {
  if (typeof globalThis.reportError === "function") {
    globalThis.reportError(error);
  } else {
    console.error(error);
  }
};

export const now = (): number => (typeof performance === "undefined" ? Date.now() : performance.now());

/** Creates the inspection listeners of a router. */
export function createInspector(): Inspector {
  const listeners = new Set<(event: InspectEvent) => void>();
  return {
    has: () => listeners.size > 0,
    emit(init) {
      if (listeners.size === 0) {
        return;
      }
      const event = { ...init, time: now() } as InspectEvent;
      // A snapshot, so a listener added while this event is emitted waits for the next one; one removed is skipped.
      for (const listener of Array.from(listeners)) {
        try {
          if (listeners.has(listener)) {
            listener(event);
          }
        } catch (error) {
          report(error);
        }
      }
    },
    add(listener) {
      // Wrapped, so a function added twice is called twice, and each cleanup removes only its own addition.
      const own = (event: InspectEvent): void => listener(event);
      listeners.add(own);
      return () => {
        listeners.delete(own);
      };
    },
  };
}

// The payload a server-rendered page carries for the router: its encoding into script text, and the queue the
// browser reads it from. Shared by `./server`, the React provider, and the router.
import { RouterError, type RouterErrorCode } from "./errors";
import { report } from "./inspect";
import { isThenable, type Serializer, type SlotOutcome } from "./internal";
import { isNotFound, NotFound } from "./route";
import type { EncodedReadSet } from "./tracking";

/** The global array the scripts push their entries to. */
export const QUEUE_NAME = "__hadar";

/** The default serializer: JSON, which refuses a value holding a promise, since JSON would silently turn it into `{}`. */
export const jsonSerializer: Serializer = {
  stringify: (value) =>
    JSON.stringify(value, (_key, nested: unknown) => {
      if (isThenable(nested)) {
        throw new TypeError("A promise cannot be serialized.");
      }
      return nested;
    }),
  parse: (text) => JSON.parse(text) as unknown,
};

/** What a hook read, as the payload holds it. */
export type EncodedReads = EncodedReadSet;

/** An error as the payload holds it: never its stack, cause, or own properties, and a generic message unless known. */
export interface ErrorRecord {
  readonly name: string;
  readonly message: string;
  readonly notFound?: true;
  readonly code?: string;
}

/** How a `load` or action settled, with its value serialized, or `skip` when it cannot be. */
export type Outcome =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: ErrorRecord }
  | { readonly skip: true };

/** What a `load` read, including `parent`. */
export interface EncodedSlotReads {
  readonly reads: EncodedReads;
  readonly readsParent: boolean;
}

/** The first state of a render, pushed once. Level ids are named `route`. */
export interface StateEntry {
  readonly t: "state";
  readonly stream: string;
  readonly v: 1;
  readonly path: string;
  readonly routes: readonly number[];
  readonly skip: readonly number[];
  readonly guards: readonly {
    readonly route: number;
    readonly reads: EncodedReads;
  }[];
  readonly slots: readonly ({ readonly route: number } & (
    | { readonly kind: "promise" }
    | ({ readonly kind: "value"; readonly result: Outcome } & EncodedSlotReads)
  ))[];
  readonly action?: { readonly route: number; readonly result: Outcome };
}

/** A promise `load` result that settled after the state was sent. */
export type LoadEntry = {
  readonly t: "load";
  readonly stream: string;
  readonly route: number;
  readonly result: Outcome;
} & EncodedSlotReads;

/** An entry of the payload. */
export type HydrationEntry = StateEntry | LoadEntry;

// Every router code, so a record from the page revives only a code the router has.
const CODES: Readonly<Record<RouterErrorCode, true>> = {
  "router.invalid_route": true,
  "router.invalid_target": true,
  "router.invalid_search": true,
  "router.inactive_route": true,
  "router.missing_provider": true,
  "router.no_navigation": true,
  "router.running": true,
  "router.redirect_loop": true,
  "router.method_not_allowed": true,
};

// What the browser is told of an error nobody recognizes; the detail stays on the server.
const GENERIC_MESSAGE = "The server could not complete this request.";

// A load that returned `undefined` has no JSON text, so it is the one value written as nothing.
export const UNDEFINED_VALUE = "";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export const encodeError = (error: unknown): ErrorRecord => {
  if (isNotFound(error)) {
    return { name: "NotFound", message: "Not found", notFound: true };
  }
  if (error instanceof RouterError) {
    // Router messages name patterns and param names, never values, so they can reach the page.
    return { name: "RouterError", message: error.message, code: error.code };
  }
  return { name: "Error", message: GENERIC_MESSAGE };
};

const reviveError = (record: unknown): Error => {
  if (!isObject(record)) {
    return new Error(GENERIC_MESSAGE);
  }
  const { name, message, code } = record;
  if (record.notFound === true && name === "NotFound") {
    return new NotFound();
  }
  if (name === "RouterError" && typeof message === "string" && typeof code === "string" && Object.hasOwn(CODES, code)) {
    return new RouterError(code as RouterErrorCode, message);
  }
  return new Error(typeof message === "string" ? message : GENERIC_MESSAGE);
};

/** The error the browser gets when a server's `load` threw, so a server render shows the same one. */
export const browserError = (error: unknown): Error => reviveError(encodeError(error));

/** Decodes an outcome, reviving `NotFound` and `RouterError`, or `null` for `skip`. */
export function decodeOutcome(outcome: Outcome, serializer: Serializer): SlotOutcome | null {
  if (!isObject(outcome)) {
    return null;
  }
  if ("ok" in outcome && outcome.ok === false) {
    return {
      ok: false,
      error: reviveError((outcome as { error?: unknown }).error),
    };
  }
  if ("ok" in outcome && outcome.ok === true && typeof outcome.value === "string") {
    if (outcome.value === UNDEFINED_VALUE) {
      return { ok: true, value: undefined };
    }
    try {
      return { ok: true, value: serializer.parse(outcome.value) };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * A promise already settled, with the `status` and `value` or `reason` fields React's `use` reads, so it does not
 * suspend. A rejected one is observed, so it is never an unhandled rejection when no component reads it.
 */
export function settledThenable(outcome: SlotOutcome): Promise<unknown> {
  if (outcome.ok) {
    return Object.assign(Promise.resolve(outcome.value), {
      status: "fulfilled",
      value: outcome.value,
    });
  }
  const promise = Promise.reject(outcome.error as unknown);
  // oxlint-disable-next-line promise/prefer-await-to-then -- observed now, so the rejection React reads is never unhandled
  promise.catch(() => {});
  return Object.assign(promise, { status: "rejected", reason: outcome.error });
}

/** The entries a server-rendered page pushed, read in the browser. */
export interface HydrationQueue {
  /** The state entry not yet adopted, or `null`; it is adopted once. */
  take(): StateEntry | null;
  /** Drops the buffered and future records of a render the client cannot adopt. */
  discard(stream: string): void;
  /**
   * Calls `listener` with every load entry of `stream`, buffered ones first, then each one as its script runs.
   *
   * @returns A function that stops listening.
   */
  listen(stream: string, listener: (entry: LoadEntry) => void): () => void;
}

const isEntry = (value: unknown): value is HydrationEntry => {
  if (!isObject(value) || typeof value.stream !== "string") {
    return false;
  }
  if (value.t === "load") {
    return (
      typeof value.route === "number" &&
      isObject(value.result) &&
      isObject(value.reads) &&
      typeof value.readsParent === "boolean"
    );
  }
  return (
    value.t === "state" &&
    value.v === 1 &&
    typeof value.path === "string" &&
    Array.isArray(value.routes) &&
    Array.isArray(value.skip) &&
    Array.isArray(value.guards) &&
    Array.isArray(value.slots)
  );
};

const deliver = (listener: (entry: LoadEntry) => void, entry: LoadEntry): void => {
  try {
    listener(entry);
  } catch (error) {
    report(error);
  }
};

const queues = new WeakMap<object, HydrationQueue>();

const attach = (array: unknown[]): HydrationQueue => {
  const states: StateEntry[] = [];
  const buffered = new Map<string, LoadEntry[]>();
  const listeners = new Map<string, Set<(entry: LoadEntry) => void>>();

  const accept = (item: unknown): void => {
    let entry: unknown = item;
    if (typeof item === "string") {
      try {
        entry = JSON.parse(item);
      } catch {
        return;
      }
    }
    if (!isEntry(entry)) {
      return;
    }
    if (entry.t === "state") {
      states.push(entry);
      return;
    }
    const subscribed = listeners.get(entry.stream);
    // Buffer only before the first listener. An empty set means this stream was already consumed.
    if (!subscribed) {
      const list = buffered.get(entry.stream) ?? [];
      list.push(entry);
      buffered.set(entry.stream, list);
      return;
    }
    // A listener added by another listener waits for the next entry.
    for (const listener of Array.from(subscribed)) {
      deliver(listener, entry);
    }
  };

  // Scripts that ran before the client attached left their entries in the array; later ones call the new `push`.
  for (const item of array.splice(0)) {
    accept(item);
  }
  Object.defineProperty(array, "push", {
    configurable: true,
    writable: true,
    value: (...items: unknown[]): number => {
      items.forEach(accept);
      return array.length;
    },
  });

  return {
    take: () => states.shift() ?? null,
    discard(stream) {
      buffered.delete(stream);
      listeners.set(stream, new Set());
    },
    listen(stream, listener) {
      const subscribed = listeners.get(stream) ?? new Set();
      listeners.set(stream, subscribed);
      subscribed.add(listener);
      const early = buffered.get(stream);
      buffered.delete(stream);
      for (const entry of early ?? []) {
        deliver(listener, entry);
      }
      return () => {
        subscribed.delete(listener);
      };
    },
  };
};

/** The queue of the document, or `null` without one, such as on a server. */
export function drainQueue(): HydrationQueue | null {
  if (typeof document === "undefined") {
    return null;
  }
  const host = globalThis as unknown as Record<string, unknown[] | undefined>;
  const array = Array.isArray(host[QUEUE_NAME]) ? host[QUEUE_NAME] : (host[QUEUE_NAME] = []);
  let queue = queues.get(array);
  if (queue === undefined) {
    queue = attach(array);
    queues.set(array, queue);
  }
  return queue;
}

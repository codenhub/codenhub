import type { StoreDriver } from "./types";

interface PrefixCall {
  readonly prefix: string;
  readonly done: Promise<void>;
}

/** The calls still pending through one driver object. */
interface Pending {
  /** The last pending call on each full key. */
  readonly keys: Map<string, Promise<void>>;
  /** Pending `keys()` and `clear()` calls, each over every key under its prefix. */
  readonly prefixes: Set<PrefixCall>;
}

/** Keyed by the driver, so stores that share one driver, with any prefixes, wait for each other. */
const pendingByDriver = new WeakMap<StoreDriver, Pending>();

function pendingOf(driver: StoreDriver): Pending {
  let pending = pendingByDriver.get(driver);
  if (pending === undefined) {
    pending = { keys: new Map(), prefixes: new Set() };
    pendingByDriver.set(driver, pending);
  }
  return pending;
}

/** Settles when `call` does, never rejecting: the call's own caller gets its failure. */
async function quietly(call: Promise<unknown>): Promise<void> {
  try {
    await call;
  } catch {
    // Reported through the call's own promise.
  }
}

async function after<T>(waiting: readonly Promise<void>[], task: () => Promise<T>): Promise<T> {
  await (waiting.length === 1 ? waiting[0] : Promise.all(waiting));
  return task();
}

/** Starts `task` once `waiting` settles; with nothing to wait for it starts now, costing no extra turn of the event loop. */
function start<T>(waiting: readonly Promise<void>[], task: () => Promise<T>): Promise<T> {
  return waiting.length === 0 ? task() : after(waiting, task);
}

async function forgetKey(keys: Map<string, Promise<void>>, key: string, tail: Promise<void>): Promise<void> {
  await tail;
  if (keys.get(key) === tail) {
    keys.delete(key);
  }
}

async function forgetPrefix(prefixes: Set<PrefixCall>, call: PrefixCall): Promise<void> {
  await call.done;
  prefixes.delete(call);
}

/**
 * Runs `task` after every earlier call through `driver` on `key`, and every earlier `keys()` or
 * `clear()` whose prefix covers it, has settled. A call that fails does not stop the ones after it.
 */
export function onKey<T>(driver: StoreDriver, key: string, task: () => Promise<T>): Promise<T> {
  const pending = pendingOf(driver);
  const waiting: Promise<void>[] = [];
  const previous = pending.keys.get(key);
  if (previous !== undefined) {
    waiting.push(previous);
  }
  for (const call of pending.prefixes) {
    if (key.startsWith(call.prefix)) {
      waiting.push(call.done);
    }
  }
  const run = start(waiting, task);
  const tail = quietly(run);
  pending.keys.set(key, tail);
  void forgetKey(pending.keys, key, tail);
  return run;
}

/**
 * Runs `task`, one call over several keys, after every earlier call through `driver` on any of them, and
 * every earlier `keys()` or `clear()` whose prefix covers one, has settled; later calls on any of them
 * wait for it.
 */
export function onKeys<T>(driver: StoreDriver, keys: readonly string[], task: () => Promise<T>): Promise<T> {
  const pending = pendingOf(driver);
  const unique = [...new Set(keys)];
  const waiting = new Set<Promise<void>>();
  for (const key of unique) {
    const previous = pending.keys.get(key);
    if (previous !== undefined) {
      waiting.add(previous);
    }
  }
  for (const call of pending.prefixes) {
    if (unique.some((key) => key.startsWith(call.prefix))) {
      waiting.add(call.done);
    }
  }
  const run = start([...waiting], task);
  const tail = quietly(run);
  for (const key of unique) {
    pending.keys.set(key, tail);
    void forgetKey(pending.keys, key, tail);
  }
  return run;
}

/**
 * Runs `task`, a call over every key under `prefix`, after every earlier call through `driver` on such
 * a key, or over an overlapping prefix, has settled; calls made after it on those keys wait for it.
 */
export function onPrefix<T>(driver: StoreDriver, prefix: string, task: () => Promise<T>): Promise<T> {
  const pending = pendingOf(driver);
  const waiting: Promise<void>[] = [];
  for (const [key, tail] of pending.keys) {
    if (key.startsWith(prefix)) {
      waiting.push(tail);
    }
  }
  for (const call of pending.prefixes) {
    if (call.prefix.startsWith(prefix) || prefix.startsWith(call.prefix)) {
      waiting.push(call.done);
    }
  }
  const run = start(waiting, task);
  const call: PrefixCall = { prefix, done: quietly(run) };
  pending.prefixes.add(call);
  void forgetPrefix(pending.prefixes, call);
  return run;
}

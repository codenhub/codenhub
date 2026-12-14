// Records what a hook reads of its context, for guards and loads alike, and compares a hook's inputs between two
// navigations by what it read.
import type { ReadsInfo } from "./inspect";
import type { HookInputs, ReadSet } from "./internal";
import type { HookContext } from "./types";

/** A context whose reads are recorded. */
export interface Tracked<C extends HookContext> {
  /** The context to pass to the hook. */
  readonly context: C;
  /** What the hook read so far. */
  reads(): ReadSet;
  /** Whether it read `parent`, for a `load` context. */
  readsParent(): boolean;
}

/** Which input of a hook changed, and the keys of it, for an inspection event. */
export interface InputChange {
  readonly reason: "params" | "search" | "query" | "location";
  readonly keys: readonly string[];
}

/** Wraps a context, a `load` one with `parent` included, so reading its `params`, `search`, `location`, and `parent` is recorded. */
export function track<C extends HookContext>(context: C): Tracked<C> {
  void context;
  throw new Error("not implemented");
}

/**
 * The first input a hook read that differs between two navigations, comparing key presence as well as values, or
 * `null` when everything it read is unchanged.
 */
export function changeOf(reads: ReadSet, before: HookInputs, after: HookInputs): InputChange | null {
  void reads;
  void before;
  void after;
  throw new Error("not implemented");
}

/** A read set as plain data, for inspection and hydration. */
export function encodeReads(reads: ReadSet): ReadsInfo {
  void reads;
  throw new Error("not implemented");
}

/** A read set from its plain data. */
export function decodeReads(info: ReadsInfo): ReadSet {
  void info;
  throw new Error("not implemented");
}

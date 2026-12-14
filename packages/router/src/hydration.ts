// The payload a server-rendered page carries for the router: its encoding into script text, and the queue the
// browser reads it from. Shared by `./server`, the React provider, and the router.
import type { ReadsInfo } from "./inspect";
import type { RenderSnapshot, Serializer, SlotOutcome, SlotView } from "./internal";

/** The global array the scripts push their entries to. */
export const QUEUE_NAME = "__codenhubRouter";

/** What a hook read, as the payload holds it. */
export type EncodedReads = ReadsInfo;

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
  readonly href: string;
  readonly routes: readonly number[];
  readonly skip: readonly number[];
  readonly guards: readonly { readonly route: number; readonly reads: EncodedReads }[];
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

/** Encodes how a hook settled, serializing its value, or `skip` when the value cannot be serialized. */
export function encodeOutcome(outcome: SlotOutcome, serializer: Serializer): Outcome {
  void outcome;
  void serializer;
  throw new Error("not implemented");
}

/** Decodes an outcome, reviving `NotFound` and `RouterError`, or `null` for `skip`. */
export function decodeOutcome(outcome: Outcome, serializer: Serializer): SlotOutcome | null {
  void outcome;
  void serializer;
  throw new Error("not implemented");
}

/** The state entry of a render. */
export function stateEntry(render: RenderSnapshot, serializer: Serializer): StateEntry {
  void render;
  void serializer;
  throw new Error("not implemented");
}

/** The entry of a promise slot of a render once it settled. */
export function loadEntry(stream: string, slot: SlotView, serializer: Serializer): Promise<LoadEntry> {
  void stream;
  void slot;
  void serializer;
  throw new Error("not implemented");
}

/** The JavaScript that pushes an entry to the queue, safe inside an HTML `<script>`. */
export function scriptBody(entry: HydrationEntry): string {
  void entry;
  throw new Error("not implemented");
}

/** A whole `<script>` element pushing an entry, with the nonce escaped as an HTML attribute. */
export function scriptTag(entry: HydrationEntry, nonce?: string): string {
  void entry;
  void nonce;
  throw new Error("not implemented");
}

/** The entries a server-rendered page pushed, read in the browser. */
export interface HydrationQueue {
  /** The state entry not yet adopted, or `null`; it is adopted once. */
  take(): StateEntry | null;
  /**
   * Calls `listener` with every load entry of `stream`, buffered ones first, then each one as its script runs.
   *
   * @returns A function that stops listening.
   */
  listen(stream: string, listener: (entry: LoadEntry) => void): () => void;
}

/** The queue of the document, or `null` without one, such as on a server. */
export function drainQueue(): HydrationQueue | null {
  throw new Error("not implemented");
}

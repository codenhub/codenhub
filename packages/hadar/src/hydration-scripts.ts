// The server's side of hydration: it encodes the render and writes the scripts that carry it. Only `router.load`
// and `hadar/server` import this module, so the browser bundle never holds it.
import {
  encodeError,
  QUEUE_NAME,
  UNDEFINED_VALUE,
  type EncodedSlotReads,
  type HydrationEntry,
  type LoadEntry,
  type Outcome,
  type StateEntry,
} from "./hydration";
import type { RenderSnapshot, Serializer, SlotOutcome, SlotView } from "./internal";
import { encodeReads } from "./tracking";

/** Encodes how a hook settled, serializing its value, or `skip` when the value cannot be serialized. */
export function encodeOutcome(outcome: SlotOutcome, serializer: Serializer): Outcome {
  if (!outcome.ok) {
    return { ok: false, error: encodeError(outcome.error) };
  }
  if (outcome.value === undefined) {
    return { ok: true, value: UNDEFINED_VALUE };
  }
  try {
    const text: unknown = serializer.stringify(outcome.value);
    // Nothing means the serializer could not write it (JSON does this for a function); "" would read as `undefined`.
    return typeof text === "string" && text !== UNDEFINED_VALUE ? { ok: true, value: text } : { skip: true };
  } catch {
    return { skip: true };
  }
}

const encodeSlotReads = (slot: SlotView): EncodedSlotReads => {
  const { reads, readsParent } = slot.reads();
  return { reads: encodeReads(reads), readsParent };
};

/** Whether the slot needs a separate script, even when its promise has already settled. */
export const streamsSlot = (slot: SlotView): boolean => slot.isPromise() || slot.outcome() === null;

/** The state entry of a render. */
export function stateEntry(render: RenderSnapshot, serializer: Serializer): StateEntry {
  const slots: StateEntry["slots"][number][] = [];
  render.levels.forEach((route, index) => {
    const slot = render.slots[index];
    if (!slot) {
      return;
    }
    // A promise always streams, even one that already settled, so the browser's `parent` and `data` stay promises.
    const outcome = slot.outcome();
    if (slot.isPromise() || outcome === null) {
      slots.push({ route, kind: "promise" });
    } else {
      slots.push({
        route,
        kind: "value",
        result: encodeOutcome(outcome, serializer),
        ...encodeSlotReads(slot),
      });
    }
  });
  return {
    t: "state",
    stream: render.stream,
    v: 1,
    path: render.path,
    routes: render.levels,
    skip: render.skip,
    guards: render.guards.records.map((record) => ({
      route: record.level,
      reads: encodeReads(record.reads),
    })),
    slots,
    ...(render.action === null
      ? {}
      : {
          action: {
            route: render.action.level,
            result: encodeOutcome(render.action.outcome, serializer),
          },
        }),
  };
}

/** The entry of a promise slot of a render once it settled. */
export async function loadEntry(stream: string, slot: SlotView, serializer: Serializer): Promise<LoadEntry> {
  const outcome = await slot.settled();
  // Read after settlement: a load reads `parent` and its inputs while it runs.
  return {
    t: "load",
    stream,
    route: slot.level,
    result: encodeOutcome(outcome, serializer),
    ...encodeSlotReads(slot),
  };
}

/** The JavaScript that pushes an entry to the queue, safe inside an HTML `<script>`. */
export function scriptBody(entry: HydrationEntry): string {
  // A JS string literal holding the entry's JSON. Every `<` is escaped, so neither `</script>` nor `<!--` can occur;
  // U+2028 and U+2029 are escaped for engines that read them as line ends in a literal.
  const literal = JSON.stringify(JSON.stringify(entry)).replace(
    /[<\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return `(self.${QUEUE_NAME}||=[]).push(${literal})`;
}

const escapeAttribute = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** A whole `<script>` element pushing an entry, with the nonce escaped as an HTML attribute. */
export function scriptTag(entry: HydrationEntry, nonce?: string): string {
  const attribute = nonce === undefined || nonce === "" ? "" : ` nonce="${escapeAttribute(nonce)}"`;
  return `<script${attribute}>${scriptBody(entry)}</script>`;
}

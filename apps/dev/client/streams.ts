import { applyPatch, type StatePatch } from "../shared/patch.ts";
import type { AppState, FollowRequest, LinesEvent, OutputRef } from "../shared/types.ts";

// The page's live stream from the app, apart from the DOM. One events stream carries the state, as a
// whole state and then patches to it, and the output of each run or server followed, which the page
// names with `POST /api/events/follow`. `EventSource` reconnects by itself, so nothing here retries;
// the app answers a reconnection with the whole state and every line kept of each output followed.

/** What the page uses of an `EventSource`. */
export interface EventStream {
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  close: () => void;
  readonly readyState: number;
}

/** How the connection reaches the app: opens the events stream, and sends what it follows. */
export interface Transport {
  open: (url: string) => EventStream;
  /** Sends a follow request; a failure is left to the next reconnection, which sends it again. */
  post: (request: FollowRequest) => Promise<unknown>;
}

/** Lines of output a page keeps, as many as the app keeps of each run. */
export const OUTPUT_LINE_LIMIT = 5_000;

export type ConnectionStatus = "live" | "reconnecting";

/** What the events stream hands on, with each patch already applied. */
export interface EventHandlers {
  onState: (state: AppState) => void;
  onStatus: (status: ConnectionStatus) => void;
  onLines: (event: LinesEvent) => void;
  onMissing: (output: OutputRef) => void;
}

/** The events stream, open: `setFollowed` names every output it should carry, replacing those before. */
export interface Events {
  setFollowed: (outputs: OutputRef[]) => void;
  close: () => void;
}

const dataOf = (event: Event): unknown => JSON.parse((event as MessageEvent<string>).data);

export const keyOf = ({ id, kind }: OutputRef): string => `${kind}/${id}`;

/**
 * The lines kept of an output once `event` arrives: all of a reset, or those kept with the new ones.
 * `undefined` until the first reset, since lines sent before it may belong to an earlier follow.
 */
export function keepLines(kept: readonly string[] | undefined, event: LinesEvent): string[] | undefined {
  if (event.reset === true) {
    return event.lines.slice(-OUTPUT_LINE_LIMIT);
  }
  return kept === undefined ? undefined : [...kept, ...event.lines].slice(-OUTPUT_LINE_LIMIT);
}

/** Opens the events stream, handing on the state, whole, and the lines of the outputs it follows. */
export function openEvents({ open, post }: Transport, handlers: EventHandlers): Events {
  let source: EventStream;
  let stream: string | null = null;
  let state: AppState | undefined;
  let followed: OutputRef[] = [];
  // Every follow request, in order: the app keeps the last it got, so none may overtake another.
  let queue: OutputRef[][] = [];
  let isSending = false;

  async function sendFollowed(): Promise<void> {
    if (isSending) {
      return;
    }
    isSending = true;
    while (stream !== null && queue.length > 0) {
      const outputs = queue.shift()!;
      try {
        // oxlint-disable-next-line no-await-in-loop -- one request after another, in order
        await post({ outputs, stream });
      } catch {
        // The stream dropped; its reconnection sends what is followed again.
      }
    }
    isSending = false;
  }

  function start(): void {
    source = open("/api/events");
    source.addEventListener("hello", (event) => {
      stream = (dataOf(event) as { stream: string }).stream;
      // A new stream follows nothing yet, so only what is followed now matters.
      queue = followed.length === 0 ? [] : [followed];
      void sendFollowed();
    });
    source.addEventListener("state", (event) => {
      state = dataOf(event) as AppState;
      handlers.onStatus("live");
      handlers.onState(state);
    });
    source.addEventListener("patch", (event) => {
      if (state === undefined) {
        return;
      }
      try {
        state = applyPatch(state, dataOf(event) as StatePatch);
      } catch {
        // Out of step with the app: open again, for a whole state.
        source.close();
        stream = null;
        state = undefined;
        handlers.onStatus("reconnecting");
        start();
        return;
      }
      handlers.onState(state);
    });
    source.addEventListener("lines", (event) => handlers.onLines(dataOf(event) as LinesEvent));
    source.addEventListener("missing", (event) => handlers.onMissing(dataOf(event) as OutputRef));
    source.addEventListener("error", () => handlers.onStatus("reconnecting"));
  }

  start();
  return {
    close: () => source.close(),
    setFollowed: (outputs) => {
      followed = outputs;
      queue.push(outputs);
      void sendFollowed();
    },
  };
}

/**
 * What changed in a followed output. A view may render `lines` whole, or apply the change to what it
 * shows: remove the first `dropped` lines, then add the last `appended` lines of `lines`. A reconnection
 * drops every line handed on before, since the app answers it with all it kept.
 */
export interface OutputUpdate {
  /** Every line kept, oldest first: a new, frozen array with each update. */
  lines: readonly string[];
  /** How many lines at the end of `lines` are new. */
  appended: number;
  /** How many lines from the start of the last update's `lines` are no longer kept. */
  dropped: number;
}

export interface OutputHandlers {
  onLines: (update: OutputUpdate) => void;
  /** The app keeps no output by that ID. */
  onMissing: () => void;
}

/** Follows outputs, handing on what changed; `follow` returns what stops following. */
export interface Connection {
  follow: (output: OutputRef, handlers: OutputHandlers) => () => void;
  close: () => void;
}

/**
 * Keeps the lines of each output followed, from the stream's `lines` and `missing` events, and hands
 * each follower what changed. `onFollowed` runs with every output followed whenever that list changes.
 */
export function createFollowers(onFollowed: (outputs: OutputRef[]) => void): {
  follow: Connection["follow"];
  lines: (event: LinesEvent) => void;
  missing: (output: OutputRef) => void;
} {
  const outputs = new Map<string, { output: OutputRef; kept?: readonly string[]; handlers: Set<OutputHandlers> }>();
  const changed = (): void => onFollowed([...outputs.values()].map(({ output }) => output));

  return {
    follow: (output, handlers) => {
      const key = keyOf(output);
      const known = outputs.get(key);
      if (known === undefined) {
        outputs.set(key, { handlers: new Set([handlers]), output: { id: output.id, kind: output.kind } });
        changed();
      } else {
        known.handlers.add(handlers);
        if (known.kept !== undefined) {
          handlers.onLines({ appended: known.kept.length, dropped: 0, lines: known.kept });
        }
      }
      return () => {
        const entry = outputs.get(key);
        if (entry?.handlers.delete(handlers) === true && entry.handlers.size === 0) {
          outputs.delete(key);
          changed();
        }
      };
    },
    lines: (event) => {
      const entry = outputs.get(keyOf(event));
      const kept = entry === undefined ? undefined : keepLines(entry.kept, event);
      if (entry === undefined || kept === undefined) {
        return;
      }
      const shown = entry.kept?.length ?? 0;
      const appended = event.reset === true ? kept.length : Math.min(event.lines.length, kept.length);
      const dropped = event.reset === true ? shown : shown - (kept.length - appended);
      entry.kept = Object.freeze(kept);
      entry.handlers.forEach(({ onLines }) => onLines({ appended, dropped, lines: entry.kept! }));
    },
    missing: (output) => outputs.get(keyOf(output))?.handlers.forEach(({ onMissing }) => onMissing()),
  };
}

/** Follows the app's state and the outputs asked for, over one events stream of this page's own. */
export function connect(
  transport: Transport,
  handlers: { onState: (state: AppState) => void; onStatus: (status: ConnectionStatus) => void },
): Connection {
  const followers = createFollowers((outputs) => events.setFollowed(outputs));
  const events = openEvents(transport, { ...handlers, onLines: followers.lines, onMissing: followers.missing });
  return { close: events.close, follow: followers.follow };
}

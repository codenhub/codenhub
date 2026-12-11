import type { AppState } from "../shared/types.ts";

// The page's live streams from the app, apart from the DOM. `EventSource` reconnects by itself,
// so neither function retries; each hands on what arrives and says when the stream drops.

/** What the page uses of an `EventSource`. */
export interface EventStream {
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  close: () => void;
  readonly readyState: number;
}

export type OpenStream = (url: string) => EventStream;

/** `EventSource.CLOSED`: the app answered with an error or the stream was closed, and it will not reconnect. */
const CLOSED = 2;

/** Lines of output a page keeps, as many as the app keeps of each run. */
export const OUTPUT_LINE_LIMIT = 5_000;

export type ConnectionStatus = "live" | "reconnecting";

const dataOf = (event: Event): unknown => JSON.parse((event as MessageEvent<string>).data);

/** Follows the app's state; returns what closes the stream. */
export function connect(
  open: OpenStream,
  handlers: { onState: (state: AppState) => void; onStatus: (status: ConnectionStatus) => void },
): () => void {
  const source = open("/api/events");
  source.addEventListener("state", (event) => {
    const state = dataOf(event) as AppState;
    handlers.onStatus("live");
    handlers.onState(state);
  });
  source.addEventListener("error", () => handlers.onStatus("reconnecting"));
  return () => source.close();
}

/**
 * Follows the output of a run or a server the app started, handing on every line kept so far with each
 * batch; `onMissing` runs when the app has no output by that ID. Returns what closes the stream.
 */
export function followOutput(
  open: OpenStream,
  { id, kind }: { id: string; kind: "runs" | "servers" },
  handlers: { onLines: (lines: readonly string[]) => void; onMissing: () => void },
): () => void {
  const lines: string[] = [];
  const source = open(`/api/${kind}/output?${new URLSearchParams({ id })}`);
  // The app answers every connection, a reconnection too, with all it kept, so each one starts over.
  source.addEventListener("open", () => {
    lines.length = 0;
  });
  source.addEventListener("lines", (event) => {
    for (const line of dataOf(event) as string[]) {
      lines.push(line);
    }
    lines.splice(0, Math.max(0, lines.length - OUTPUT_LINE_LIMIT));
    handlers.onLines(lines);
  });
  source.addEventListener("error", () => {
    if (source.readyState === CLOSED && lines.length === 0) {
      handlers.onMissing();
    }
  });
  return () => source.close();
}

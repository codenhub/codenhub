import type { AppState, LinesEvent, OutputRef } from "../shared/types.ts";
import {
  type Connection,
  type ConnectionStatus,
  createFollowers,
  type EventHandlers,
  type Events,
  keepLines,
  keyOf,
} from "./streams.ts";

// One events stream for every tab of the page, apart from the DOM. A shared worker holds the stream
// and a hub; each tab talks to the hub over its own port. Browsers allow six connections to a host
// across all tabs, so a stream per tab would leave none for requests once a few tabs are open.

/** What a tab tells the hub: every output it follows, replacing those before, or that it is closing. */
export type TabMessage = { type: "follow"; outputs: OutputRef[] } | { type: "close" };

/** What the hub tells a tab. */
export type HubMessage =
  | { type: "state"; state: AppState }
  | { type: "status"; status: ConnectionStatus }
  | { type: "lines"; event: LinesEvent }
  | { type: "missing"; output: OutputRef };

/** What the hub and a tab use of a `MessagePort`, posting `Message`. */
export interface PortLike<Message> {
  postMessage: (message: Message) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent) => void) => void;
  start: () => void;
  close: () => void;
}

/**
 * Holds one events stream, opened with the first tab, for every tab added: hands each the state and the
 * status, follows every output any tab follows, and hands each output's lines to the tabs following it.
 * A tab that says it closes is dropped with what it followed. Posting to a port whose tab is gone does not
 * fail, so a tab that ended without saying so stays until the worker ends.
 */
export function createConnectionHub(openEvents: (handlers: EventHandlers) => Events): {
  add: (port: PortLike<HubMessage>) => void;
} {
  let events: Events | undefined;
  let state: AppState | undefined;
  let status: ConnectionStatus | undefined;
  /** Each tab's port, with the outputs it follows, by key. */
  const tabs = new Map<PortLike<HubMessage>, Map<string, OutputRef>>();
  /** Every output any tab follows, with the lines kept since the stream sent them all, or whether it has none. */
  const outputs = new Map<string, { output: OutputRef; kept?: string[]; isMissing: boolean }>();

  function post(port: PortLike<HubMessage>, message: HubMessage): void {
    try {
      port.postMessage(message);
    } catch {
      drop(port);
    }
  }

  function drop(port: PortLike<HubMessage>): void {
    if (!tabs.delete(port)) {
      return;
    }
    port.close();
    followAll();
  }

  /** Follows every output a tab follows, and only those, on the stream. */
  function followAll(): void {
    const wanted = new Map([...tabs.values()].flatMap((followed) => [...followed]));
    const isSame = wanted.size === outputs.size && [...wanted.keys()].every((key) => outputs.has(key));
    if (isSame) {
      return;
    }
    for (const key of outputs.keys()) {
      if (!wanted.has(key)) {
        outputs.delete(key);
      }
    }
    for (const [key, output] of wanted) {
      if (!outputs.has(key)) {
        outputs.set(key, { isMissing: false, output });
      }
    }
    events?.setFollowed([...outputs.values()].map(({ output }) => output));
  }

  function setFollowed(port: PortLike<HubMessage>, followed: OutputRef[]): void {
    const keys = tabs.get(port);
    if (keys === undefined) {
      return;
    }
    const next = new Map(followed.map((output) => [keyOf(output), { id: output.id, kind: output.kind }]));
    for (const [key, output] of next) {
      const known = outputs.get(key);
      if (keys.has(key) || known === undefined) {
        continue;
      }
      // Another tab follows it already, so the stream sends nothing new: hand this tab what is kept.
      if (known.kept !== undefined) {
        post(port, { event: { ...output, lines: known.kept, reset: true }, type: "lines" });
      } else if (known.isMissing) {
        post(port, { output, type: "missing" });
      }
    }
    tabs.set(port, next);
    followAll();
  }

  const handlers: EventHandlers = {
    onLines: (event) => {
      const known = outputs.get(keyOf(event));
      const kept = known === undefined ? undefined : keepLines(known.kept, event);
      if (known === undefined || kept === undefined) {
        return;
      }
      known.kept = kept;
      known.isMissing = false;
      for (const [port, keys] of tabs) {
        if (keys.has(keyOf(event))) {
          post(port, { event, type: "lines" });
        }
      }
    },
    onMissing: (output) => {
      const known = outputs.get(keyOf(output));
      if (known === undefined) {
        return;
      }
      known.kept = undefined;
      known.isMissing = true;
      for (const [port, keys] of tabs) {
        if (keys.has(keyOf(output))) {
          post(port, { output, type: "missing" });
        }
      }
    },
    onState: (next) => {
      state = next;
      [...tabs.keys()].forEach((port) => post(port, { state: next, type: "state" }));
    },
    onStatus: (next) => {
      status = next;
      [...tabs.keys()].forEach((port) => post(port, { status: next, type: "status" }));
    },
  };

  return {
    add: (port) => {
      tabs.set(port, new Map());
      port.addEventListener("message", ({ data }: MessageEvent<TabMessage>) => {
        if (data.type === "close") {
          drop(port);
        } else {
          setFollowed(port, data.outputs);
        }
      });
      port.start();
      events ??= openEvents(handlers);
      if (status !== undefined) {
        post(port, { status, type: "status" });
      }
      if (state !== undefined) {
        post(port, { state, type: "state" });
      }
    },
  };
}

/** Follows the app's state and the outputs asked for through the hub at the other end of `port`. */
export function connectThroughPort(
  port: PortLike<TabMessage>,
  handlers: { onState: (state: AppState) => void; onStatus: (status: ConnectionStatus) => void },
): Connection {
  const followers = createFollowers((outputs) => port.postMessage({ outputs, type: "follow" }));
  port.addEventListener("message", ({ data }: MessageEvent<HubMessage>) => {
    if (data.type === "state") {
      handlers.onState(data.state);
    } else if (data.type === "status") {
      handlers.onStatus(data.status);
    } else if (data.type === "lines") {
      followers.lines(data.event);
    } else {
      followers.missing(data.output);
    }
  });
  port.start();
  return {
    close: () => {
      port.postMessage({ type: "close" });
      port.close();
    },
    follow: followers.follow,
  };
}

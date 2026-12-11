import { describe, expect, it } from "vitest";

import { appState } from "../server/fixtures.ts";
import type { AppState } from "../shared/types.ts";
import { connect, followOutput, OUTPUT_LINE_LIMIT, type EventStream, type OutputUpdate } from "./streams.ts";

/** An event stream the test drives, as `EventSource` behaves: it reconnects by itself, and is closed only when told or given up. */
class FakeStream extends EventTarget implements EventStream {
  readyState = 1;

  constructor(readonly url: string) {
    super();
  }

  close(): void {
    this.readyState = 2;
  }

  emit(type: string, data: unknown): void {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }

  /** Connects, or connects again after a drop, as `EventSource` does by itself. */
  reopen(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  fail(readyState: number): void {
    this.readyState = readyState;
    this.dispatchEvent(new Event("error"));
  }
}

function opener() {
  const opened: FakeStream[] = [];
  return {
    open: (url: string): FakeStream => {
      const stream = new FakeStream(url);
      opened.push(stream);
      return stream;
    },
    opened,
  };
}

describe("connect", () => {
  it("hands each state on and says the connection is live", () => {
    const { open, opened } = opener();
    const states: AppState[] = [];
    const statuses: string[] = [];
    connect(open, { onState: (state) => states.push(state), onStatus: (status) => statuses.push(status) });
    const state: AppState = { ...appState(), attention: [] };
    opened[0]!.emit("state", state);
    expect(opened.map(({ url }) => url)).toEqual(["/api/events"]);
    expect(states).toEqual([state]);
    expect(statuses).toEqual(["live"]);
  });

  it("says it is reconnecting when the stream drops, and live again with the next state", () => {
    const { open, opened } = opener();
    const statuses: string[] = [];
    connect(open, { onState: () => {}, onStatus: (status) => statuses.push(status) });
    opened[0]!.fail(0);
    opened[0]!.emit("state", { ...appState(), attention: [] });
    expect(statuses).toEqual(["reconnecting", "live"]);
    expect(opened).toHaveLength(1);
  });

  it("stops listening when closed", () => {
    const { open, opened } = opener();
    const close = connect(open, { onState: () => {}, onStatus: () => {} });
    close();
    expect(opened[0]!.readyState).toBe(2);
  });
});

describe("followOutput", () => {
  it("opens the output of a run or a server by its ID", () => {
    const { open, opened } = opener();
    followOutput(open, { id: "a b", kind: "runs" }, { onLines: () => {}, onMissing: () => {} });
    followOutput(open, { id: "7", kind: "servers" }, { onLines: () => {}, onMissing: () => {} });
    expect(opened.map(({ url }) => url)).toEqual(["/api/runs/output?id=a+b", "/api/servers/output?id=7"]);
  });

  /** Follows output, keeping each update handed on, and the lines a view applying only what changed would hold. */
  function follow() {
    const { open, opened } = opener();
    const updates: OutputUpdate[] = [];
    let applied: string[] = [];
    followOutput(
      open,
      { id: "1", kind: "runs" },
      {
        onLines: (update) => {
          updates.push(update);
          applied = [...applied.slice(update.dropped), ...update.lines.slice(update.lines.length - update.appended)];
        },
        onMissing: () => {},
      },
    );
    return { applied: () => applied, stream: opened[0]!, updates };
  }

  it("hands on every line so far with each batch, saying which are new", () => {
    const { applied, stream, updates } = follow();
    stream.emit("lines", ["one", "two"]);
    stream.emit("lines", ["three"]);
    expect(updates).toEqual([
      { appended: 2, dropped: 0, lines: ["one", "two"] },
      { appended: 1, dropped: 0, lines: ["one", "two", "three"] },
    ]);
    expect(applied()).toEqual(["one", "two", "three"]);
  });

  it("hands on a new array with each batch, leaving the ones handed before as they were", () => {
    const { stream, updates } = follow();
    stream.emit("lines", ["one"]);
    stream.emit("lines", ["two"]);
    expect(updates[1]!.lines).not.toBe(updates[0]!.lines);
    expect(updates[0]!.lines).toEqual(["one"]);
    expect(Object.isFrozen(updates[1]!.lines)).toBe(true);
  });

  it("shows the lines the app replays after a reconnect once, in place of what it held", () => {
    const { applied, stream, updates } = follow();
    stream.reopen();
    stream.emit("lines", ["one", "two"]);
    stream.fail(0);
    stream.reopen();
    stream.emit("lines", ["one", "two", "three"]);
    expect(updates.at(-1)).toEqual({ appended: 3, dropped: 2, lines: ["one", "two", "three"] });
    expect(applied()).toEqual(["one", "two", "three"]);
  });

  it(`keeps only the last ${OUTPUT_LINE_LIMIT} lines, saying how many it dropped`, () => {
    const { applied, stream, updates } = follow();
    const lines = Array.from({ length: OUTPUT_LINE_LIMIT }, (_, index) => `line ${index}`);
    stream.emit("lines", lines);
    expect(updates.at(-1)!.lines).toHaveLength(OUTPUT_LINE_LIMIT);
    stream.emit("lines", ["next", "last"]);
    expect(updates.at(-1)).toEqual({ appended: 2, dropped: 2, lines: [...lines.slice(2), "next", "last"] });
    expect(applied()).toEqual([...lines.slice(2), "next", "last"]);
  });

  it(`counts only the lines it keeps of a batch longer than ${OUTPUT_LINE_LIMIT}`, () => {
    const { applied, stream, updates } = follow();
    stream.emit("lines", ["first"]);
    const lines = Array.from({ length: OUTPUT_LINE_LIMIT + 3 }, (_, index) => `line ${index}`);
    stream.emit("lines", lines);
    expect(updates.at(-1)).toEqual({ appended: OUTPUT_LINE_LIMIT, dropped: 1, lines: lines.slice(3) });
    expect(applied()).toEqual(lines.slice(3));
  });

  it("says the output is missing when the app closes the stream before any line", () => {
    const { open, opened } = opener();
    let missing = 0;
    followOutput(open, { id: "1", kind: "runs" }, { onLines: () => {}, onMissing: () => (missing += 1) });
    opened[0]!.fail(0);
    expect(missing).toBe(0);
    opened[0]!.fail(2);
    expect(missing).toBe(1);
  });

  it("keeps the lines it has when the stream closes after them", () => {
    const { open, opened } = opener();
    let missing = 0;
    followOutput(open, { id: "1", kind: "runs" }, { onLines: () => {}, onMissing: () => (missing += 1) });
    opened[0]!.emit("lines", ["one"]);
    opened[0]!.fail(2);
    expect(missing).toBe(0);
  });

  it("closes the stream when stopped", () => {
    const { open, opened } = opener();
    const stop = followOutput(open, { id: "1", kind: "runs" }, { onLines: () => {}, onMissing: () => {} });
    stop();
    expect(opened[0]!.readyState).toBe(2);
  });
});

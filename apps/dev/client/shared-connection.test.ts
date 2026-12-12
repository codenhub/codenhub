import { afterEach, describe, expect, it, vi } from "vitest";

import { appState } from "../server/fixtures.ts";
import type { AppState, LinesEvent, OutputRef } from "../shared/types.ts";
import { connectThroughPort, createConnectionHub } from "./shared-connection.ts";
import type { EventHandlers, OutputUpdate } from "./streams.ts";

const RUN: OutputRef = { id: "1", kind: "runs" };
const SERVER: OutputRef = { id: "s2", kind: "servers" };

const state = (updatedAt: string): AppState => ({ ...appState({ updatedAt }), attention: [] });

/** Gives messages that should not come time to arrive. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

const channels: MessageChannel[] = [];

afterEach(() => {
  channels.forEach(({ port1, port2 }) => {
    port1.close();
    port2.close();
  });
  channels.length = 0;
});

/** A hub over a fake events stream, which keeps what it was asked to follow. */
function setUp() {
  let handlers: EventHandlers | undefined;
  const followed: OutputRef[][] = [];
  const opens = vi.fn((given: EventHandlers) => {
    handlers = given;
    return { close: () => {}, setFollowed: (outputs: OutputRef[]) => followed.push(outputs) };
  });
  const hub = createConnectionHub(opens);

  /** Opens a tab: its end of a channel to the hub, with what it is handed. */
  function tab() {
    const channel = new MessageChannel();
    channels.push(channel);
    hub.add(channel.port1);
    const states: string[] = [];
    const statuses: string[] = [];
    const connection = connectThroughPort(channel.port2, {
      onState: ({ updatedAt }) => states.push(updatedAt),
      onStatus: (status) => statuses.push(status),
    });
    /** Follows an output, keeping each update and how often it was missing. */
    const follow = (output: OutputRef) => {
      const updates: OutputUpdate[] = [];
      let missing = 0;
      const stop = connection.follow(output, {
        onLines: (update) => updates.push(update),
        onMissing: () => (missing += 1),
      });
      return { missing: () => missing, stop, updates };
    };
    return { connection, follow, states, statuses };
  }

  return { events: () => handlers!, followed, hub, opens, tab };
}

const lines = (output: OutputRef, event: Omit<LinesEvent, "id" | "kind">): LinesEvent => ({ ...output, ...event });

/** The outputs last followed, in any order, since tabs' messages arrive over separate ports. */
const lastFollowed = (followed: OutputRef[][]): string[] => (followed.at(-1) ?? []).map(({ id }) => id).sort();

describe("the connection shared by tabs", () => {
  it("opens one events stream for every tab, and hands each the state and status", async () => {
    const { events, opens, tab } = setUp();
    const first = tab();
    events().onStatus("live");
    events().onState(state("1"));
    const second = tab();
    events().onState(state("2"));
    await vi.waitFor(() => {
      expect(first.states).toEqual(["1", "2"]);
      expect(second.states).toEqual(["1", "2"]);
    });
    expect(second.statuses).toEqual(["live"]);
    expect(opens).toHaveBeenCalledTimes(1);
  });

  it("follows every output any tab follows, and hands lines only to the tabs following them", async () => {
    const { events, followed, tab } = setUp();
    const first = tab().follow(RUN);
    const second = tab().follow(SERVER);
    await vi.waitFor(() => expect(lastFollowed(followed)).toEqual(["1", "s2"]));
    events().onLines(lines(RUN, { lines: ["run"], reset: true }));
    events().onLines(lines(SERVER, { lines: ["server"], reset: true }));
    await vi.waitFor(() => {
      expect(first.updates.map((update) => update.lines)).toEqual([["run"]]);
      expect(second.updates.map((update) => update.lines)).toEqual([["server"]]);
    });
    await settle();
    expect(first.updates).toHaveLength(1);
  });

  it("hands a tab that follows an output another tab follows every line kept at once", async () => {
    const { events, followed, tab } = setUp();
    tab().follow(RUN);
    await vi.waitFor(() => expect(followed).toEqual([[RUN]]));
    events().onLines(lines(RUN, { lines: ["one"], reset: true }));
    events().onLines(lines(RUN, { lines: ["two"] }));
    const late = tab().follow(RUN);
    await vi.waitFor(() => expect(late.updates).toHaveLength(1));
    events().onLines(lines(RUN, { lines: ["three"] }));
    await vi.waitFor(() =>
      expect(late.updates).toEqual([
        { appended: 2, dropped: 0, lines: ["one", "two"] },
        { appended: 1, dropped: 0, lines: ["one", "two", "three"] },
      ]),
    );
    expect(followed).toEqual([[RUN]]);
  });

  it("says an output is missing to the tabs following it, and to a tab that follows it later", async () => {
    const { events, followed, tab } = setUp();
    const first = tab().follow(RUN);
    const other = tab().follow(SERVER);
    await vi.waitFor(() => expect(lastFollowed(followed)).toEqual(["1", "s2"]));
    events().onMissing(RUN);
    const late = tab().follow(RUN);
    await vi.waitFor(() => expect([first.missing(), late.missing()]).toEqual([1, 1]));
    await settle();
    expect(other.missing()).toBe(0);
  });

  it("stops following an output once no tab follows it", async () => {
    const { followed, tab } = setUp();
    const first = tab().follow(RUN);
    const second = tab().follow(RUN);
    await vi.waitFor(() => expect(followed).toEqual([[RUN]]));
    first.stop();
    await settle();
    expect(followed).toEqual([[RUN]]);
    second.stop();
    await vi.waitFor(() => expect(followed).toEqual([[RUN], []]));
  });

  it("drops a tab that closes, with what it followed", async () => {
    const { events, followed, tab } = setUp();
    const closing = tab();
    const run = closing.follow(RUN);
    const staying = tab().follow(SERVER);
    await vi.waitFor(() => expect(lastFollowed(followed)).toEqual(["1", "s2"]));
    closing.connection.close();
    await vi.waitFor(() => expect(followed.at(-1)).toEqual([SERVER]));
    events().onState(state("after"));
    events().onLines(lines(RUN, { lines: ["late"], reset: true }));
    await settle();
    expect(closing.states).toEqual([]);
    expect(run.updates).toEqual([]);
    expect(staying.updates).toEqual([]);
  });

  it("drops a tab whose port can no longer be posted to", () => {
    const { events, hub, tab } = setUp();
    tab();
    events().onState(state("1"));
    const postMessage = vi.fn(() => {
      throw new Error("The port is closed.");
    });
    const broken = { addEventListener: () => {}, close: vi.fn(), postMessage, start: () => {} };
    hub.add(broken);
    expect(broken.close).toHaveBeenCalled();
    events().onState(state("2"));
    expect(postMessage).toHaveBeenCalledTimes(1);
  });
});

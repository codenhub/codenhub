import { describe, expect, it } from "vitest";

import { appState, worktree } from "../server/fixtures.ts";
import type { AppState, FollowRequest, LinesEvent, OutputRef } from "../shared/types.ts";
import { connect, type EventStream, OUTPUT_LINE_LIMIT, type OutputUpdate } from "./streams.ts";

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

  fail(readyState: number): void {
    this.readyState = readyState;
    this.dispatchEvent(new Event("error"));
  }
}

const RUN = { id: "1", kind: "runs" } as const;
const SERVER = { id: "s2", kind: "servers" } as const;

/** Lets every request answered so far be handled. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const state = (fields: Partial<Omit<AppState, "attention">> = {}): AppState => ({ ...appState(fields), attention: [] });

/** Connects over fake streams, keeping each follow request sent, answered at once unless `held`. */
function setUp({ held = false } = {}) {
  const opened: FakeStream[] = [];
  const posted: FollowRequest[] = [];
  const answers: (() => void)[] = [];
  const states: AppState[] = [];
  const statuses: string[] = [];
  const connection = connect(
    {
      open: (url) => {
        const stream = new FakeStream(url);
        opened.push(stream);
        return stream;
      },
      post: (request) => {
        posted.push(request);
        return held ? new Promise<void>((resolve) => answers.push(resolve)) : Promise.resolve();
      },
    },
    { onState: (each) => states.push(each), onStatus: (status) => statuses.push(status) },
  );
  return {
    answer: async () => {
      answers.shift()?.();
      await settle();
    },
    connection,
    opened,
    posted,
    states,
    statuses,
    stream: () => opened.at(-1)!,
  };
}

/** Follows an output, keeping each update handed on, and the lines a view applying only what changed would hold. */
function follow(connection: ReturnType<typeof connect>, output: typeof RUN | typeof SERVER = RUN) {
  const updates: OutputUpdate[] = [];
  let applied: string[] = [];
  let missing = 0;
  const stop = connection.follow(output, {
    onLines: (update) => {
      updates.push(update);
      applied = [...applied.slice(update.dropped), ...update.lines.slice(update.lines.length - update.appended)];
    },
    onMissing: () => (missing += 1),
  });
  return { applied: () => applied, missing: () => missing, stop, updates };
}

const lines = (event: Omit<LinesEvent, "id" | "kind">, output: OutputRef = RUN): LinesEvent => ({
  ...output,
  ...event,
});

describe("connect", () => {
  it("hands on the whole state, then each patch applied to it, and says the connection is live", () => {
    const { opened, states, statuses, stream } = setUp();
    const first = state({ worktrees: [worktree({ path: "/a" }), worktree({ path: "/b" })] });
    stream().emit("hello", { stream: "s" });
    stream().emit("state", first);
    const changed = { ...first.worktrees[1]!, changes: 4 };
    stream().emit("patch", { updatedAt: "later", worktrees: { changed: [changed], paths: ["/b", "/a"] } });
    expect(opened.map(({ url }) => url)).toEqual(["/api/events"]);
    expect(states).toEqual([first, { ...first, updatedAt: "later", worktrees: [changed, first.worktrees[0]] }]);
    expect(statuses).toEqual(["live"]);
  });

  it("says it is reconnecting when the stream drops, and live again with the next state", () => {
    const { opened, statuses, stream } = setUp();
    stream().fail(0);
    stream().emit("state", state());
    expect(statuses).toEqual(["reconnecting", "live"]);
    expect(opened).toHaveLength(1);
  });

  it("opens the stream again for a whole state when a patch does not fit the state it holds", () => {
    const { opened, states, statuses, stream } = setUp();
    stream().emit("state", state());
    stream().emit("patch", { worktrees: { changed: [], paths: ["/elsewhere"] } });
    expect(opened).toHaveLength(2);
    expect(opened[0]!.readyState).toBe(2);
    expect(statuses).toEqual(["live", "reconnecting"]);
    const next = state({ updatedAt: "again" });
    stream().emit("state", next);
    expect(states).toEqual([state(), next]);
  });

  it("stops listening when closed", () => {
    const { connection, stream } = setUp();
    connection.close();
    expect(stream().readyState).toBe(2);
  });
});

describe("following output", () => {
  it("asks the stream for the outputs followed, once it is named, and again on each change", async () => {
    const { connection, posted, stream } = setUp();
    const run = follow(connection);
    expect(posted).toEqual([]);
    stream().emit("hello", { stream: "a" });
    const server = follow(connection, SERVER);
    await settle();
    run.stop();
    await settle();
    server.stop();
    await settle();
    expect(posted).toEqual([
      { outputs: [RUN], stream: "a" },
      { outputs: [RUN, SERVER], stream: "a" },
      { outputs: [SERVER], stream: "a" },
      { outputs: [], stream: "a" },
    ]);
  });

  it("asks one request at a time, in order, so the app ends with the last", async () => {
    const { answer, connection, posted, stream } = setUp({ held: true });
    stream().emit("hello", { stream: "a" });
    const run = follow(connection);
    run.stop();
    follow(connection);
    expect(posted).toHaveLength(1);
    await answer();
    await answer();
    expect(posted.map(({ outputs }) => outputs)).toEqual([[RUN], [], [RUN]]);
  });

  it("asks a stream opened again, which follows nothing, for the outputs followed", async () => {
    const { connection, posted, stream } = setUp();
    stream().emit("hello", { stream: "a" });
    follow(connection);
    stream().fail(0);
    stream().emit("hello", { stream: "b" });
    await settle();
    expect(posted.at(-1)).toEqual({ outputs: [RUN], stream: "b" });
  });

  it("hands on every line so far with each batch, saying which are new", () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    stream().emit("lines", lines({ lines: ["one", "two"], reset: true }));
    stream().emit("lines", lines({ lines: ["three"] }));
    expect(run.updates).toEqual([
      { appended: 2, dropped: 0, lines: ["one", "two"] },
      { appended: 1, dropped: 0, lines: ["one", "two", "three"] },
    ]);
    expect(run.applied()).toEqual(["one", "two", "three"]);
  });

  it("hands each output only its own lines, and none of an output no longer followed", () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    const server = follow(connection, SERVER);
    stream().emit("lines", lines({ lines: ["run"], reset: true }));
    stream().emit("lines", lines({ lines: ["server"], reset: true }, SERVER));
    server.stop();
    stream().emit("lines", lines({ lines: ["late"] }, SERVER));
    expect(run.applied()).toEqual(["run"]);
    expect(server.updates.map(({ lines: each }) => each)).toEqual([["server"]]);
  });

  it("waits for all the lines kept before handing on new ones", () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    stream().emit("lines", lines({ lines: ["sent before it was followed"] }));
    stream().emit("lines", lines({ lines: ["one"], reset: true }));
    expect(run.updates).toEqual([{ appended: 1, dropped: 0, lines: ["one"] }]);
  });

  it("hands a second follower of the same output what is kept at once", () => {
    const { connection, posted, stream } = setUp();
    stream().emit("hello", { stream: "a" });
    follow(connection);
    stream().emit("lines", lines({ lines: ["one"], reset: true }));
    const second = follow(connection);
    expect(second.updates).toEqual([{ appended: 1, dropped: 0, lines: ["one"] }]);
    expect(posted).toHaveLength(1);
  });

  it("hands on a new array with each batch, leaving the ones handed before as they were", () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    stream().emit("lines", lines({ lines: ["one"], reset: true }));
    stream().emit("lines", lines({ lines: ["two"] }));
    expect(run.updates[1]!.lines).not.toBe(run.updates[0]!.lines);
    expect(run.updates[0]!.lines).toEqual(["one"]);
    expect(Object.isFrozen(run.updates[1]!.lines)).toBe(true);
  });

  it("shows the lines the app sends again after a reconnect once, in place of what it held", () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    stream().emit("lines", lines({ lines: ["one", "two"], reset: true }));
    stream().fail(0);
    stream().emit("lines", lines({ lines: ["one", "two", "three"], reset: true }));
    expect(run.updates.at(-1)).toEqual({ appended: 3, dropped: 2, lines: ["one", "two", "three"] });
    expect(run.applied()).toEqual(["one", "two", "three"]);
  });

  it(`keeps only the last ${OUTPUT_LINE_LIMIT} lines, saying how many it dropped`, () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    const many = Array.from({ length: OUTPUT_LINE_LIMIT }, (_, index) => `line ${index}`);
    stream().emit("lines", lines({ lines: many, reset: true }));
    expect(run.updates.at(-1)!.lines).toHaveLength(OUTPUT_LINE_LIMIT);
    stream().emit("lines", lines({ lines: ["next", "last"] }));
    expect(run.updates.at(-1)).toEqual({ appended: 2, dropped: 2, lines: [...many.slice(2), "next", "last"] });
    expect(run.applied()).toEqual([...many.slice(2), "next", "last"]);
  });

  it(`counts only the lines it keeps of a batch longer than ${OUTPUT_LINE_LIMIT}`, () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    stream().emit("lines", lines({ lines: ["first"], reset: true }));
    const many = Array.from({ length: OUTPUT_LINE_LIMIT + 3 }, (_, index) => `line ${index}`);
    stream().emit("lines", lines({ lines: many }));
    expect(run.updates.at(-1)).toEqual({ appended: OUTPUT_LINE_LIMIT, dropped: 1, lines: many.slice(3) });
    expect(run.applied()).toEqual(many.slice(3));
  });

  it("says the output is missing when the app keeps none by that ID", () => {
    const { connection, stream } = setUp();
    const run = follow(connection);
    const server = follow(connection, SERVER);
    stream().emit("missing", RUN);
    expect([run.missing(), server.missing()]).toEqual([1, 0]);
  });
});

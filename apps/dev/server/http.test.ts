import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as sendRequest, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyPatch, type StatePatch } from "../shared/patch.ts";
import { MAX_FOLLOWED_OUTPUTS } from "../shared/requests.ts";
import type { AppState, UnreleasedCommit } from "../shared/types.ts";
import { appState } from "./fixtures.ts";
import { TOKEN_HEADER } from "./guard.ts";
import {
  createRequestHandler,
  MAX_BODY_BYTES,
  MAX_BUFFERED_BYTES,
  STATE_INTERVAL_MS,
  type HttpOptions,
} from "./http.ts";
import { createOutputLog } from "./launch.ts";

const TOKEN = "test-token";
const OWN = { host: "127.0.0.1:4300", origin: "http://127.0.0.1:4300" };

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

let server: HttpServer;
let port: number;
let root: string;
let dist: string;
let options: HttpOptions & { tracker: ReturnType<typeof fakeTracker> };

function fakeTracker() {
  let state = { ...appState(), attention: [] } as AppState;
  const listeners = new Set<(state: AppState) => void>();
  const log = createOutputLog();
  return {
    change: (next: Partial<AppState>) => {
      state = { ...state, ...next };
      listeners.forEach((listener) => listener(state));
    },
    current: () => state,
    listenerCount: () => listeners.size,
    openInEditor: vi.fn(async (_worktree: string): Promise<string | null> => null),
    log,
    output: vi.fn((id: string) => (id === "1" ? log : undefined)),
    releaseReport: vi.fn(() => undefined),
    sizeRecord: vi.fn(() => undefined),
    unreleasedCommits: vi.fn((worktree: string, name: string): UnreleasedCommit[] | undefined =>
      worktree === "/repo" && name === "@codenhub/error"
        ? [{ date: "2026-12-01T10:00:00+00:00", hash: "abc", subject: "fix: x" }]
        : undefined,
    ),
    startRun: vi.fn(async (): Promise<string | null> => null),
    startServer: vi.fn((): string | null => null),
    stopRun: vi.fn(async (): Promise<string | null> => null),
    stopServer: vi.fn(async (): Promise<string | null> => null),
    subscribe: (listener: (state: AppState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function ask(
  method: string,
  path: string,
  { headers = {}, body }: { headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const outgoing = sendRequest({ headers: { host: OWN.host, ...headers }, method, path, port }, (incoming) => {
      let text = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => (text += chunk));
      incoming.on("end", () => resolve({ body: text, headers: incoming.headers, status: incoming.statusCode ?? 0 }));
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

interface StreamEvent {
  type: string;
  data: unknown;
}

/**
 * Opens the events stream and collects each event it sends; `paused` stops reading it after its first
 * chunk, as a page that hangs, until `resume`.
 */
function listen({ paused = false } = {}): Promise<{
  events: StreamEvent[];
  close: () => void;
  closed: Promise<void>;
  resume: () => void;
  id: () => string;
  state: () => AppState;
}> {
  let isPaused = paused;
  return new Promise((resolve, reject) => {
    const events: StreamEvent[] = [];
    let onClosed: () => void = () => {};
    const closed = new Promise<void>((resolveClosed) => (onClosed = resolveClosed));
    const outgoing = sendRequest({ headers: { host: OWN.host }, path: "/api/events", port }, (incoming) => {
      let text = "";
      incoming.setEncoding("utf8");
      incoming.on("close", onClosed);
      incoming.on("data", (chunk: string) => {
        // After the first chunk, which names the stream.
        if (isPaused) {
          incoming.pause();
        }
        text += chunk;
        const blocks = text.split("\n\n");
        text = blocks.pop() ?? "";
        for (const block of blocks) {
          const [, type, data] = /^event: (\w+)\ndata: (.*)$/s.exec(block)!;
          events.push({ data: JSON.parse(data!), type: type! });
        }
      });
      resolve({
        close: () => outgoing.destroy(),
        closed,
        events,
        resume: () => {
          isPaused = false;
          incoming.resume();
        },
        id: () => (events.find(({ type }) => type === "hello")!.data as { stream: string }).stream,
        // The state the page holds: the whole state, then each patch applied to it.
        state: () =>
          events.reduce<AppState | undefined>(
            (held, { type, data }) =>
              type === "state" ? (data as AppState) : type === "patch" ? applyPatch(held!, data as StatePatch) : held,
            undefined,
          )!,
      });
    });
    outgoing.on("error", (error) => (outgoing.destroyed ? undefined : reject(error)));
    outgoing.end();
  });
}

/** Sets what a stream follows, as the app's own page asks. */
const follow = (stream: string, outputs: unknown, origin = OWN.origin): Promise<Answer> =>
  ask("POST", "/api/events/follow", { body: JSON.stringify({ outputs, stream }), headers: { origin } });

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A request as the app's own page sends it, with its origin and token. */
const act = (path: string, body: unknown): Promise<Answer> =>
  ask("POST", path, { body: JSON.stringify(body), headers: { [TOKEN_HEADER]: TOKEN, origin: OWN.origin } });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "codenhub-dev-http-"));
  dist = join(root, "dist");
  await mkdir(dist);
  await writeFile(join(root, "secret.txt"), "outside the page's folder");
  await writeFile(join(dist, "index.html"), "<!doctype html><script>paint()</script>");
  await writeFile(join(dist, "a b.js"), "ok()");
  options = { dist, log: vi.fn(), refresh: vi.fn(async () => {}), token: TOKEN, tracker: fakeTracker() };
  const handle = createRequestHandler(options);
  server = createServer((request, response) => void handle(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { force: true, recursive: true });
});

describe("the app's HTTP interface", () => {
  it("answers 421 to a request for another host, which defeats DNS rebinding", async () => {
    for (const host of ["evil.example:4300", "127.0.0.1:80", "localhost"]) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      expect((await ask("GET", "/api/state", { headers: { host } })).status).toBe(421);
    }
    expect((await ask("GET", "/api/health", { headers: { host: "localhost:4300" } })).body).toBe(
      '{"app":"codenhub-dev"}',
    );
  });

  it("serves the state, and the page with its policy, to any request at its own host", async () => {
    const state = await ask("GET", "/api/state");
    expect(state.status).toBe(200);
    expect(JSON.parse(state.body)).toEqual(options.tracker.current());

    const page = await ask("GET", "/");
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("'sha256-");
    expect((await ask("GET", "/a%20b.js")).body).toBe("ok()");
    expect((await ask("GET", "/..%2Fsecret.txt")).status).toBe(404);
  });

  it("names each stream, sends it the state, then at most one patch per interval with what changed, to every stream", async () => {
    const [first, second] = await Promise.all([listen(), listen()]);
    await wait(50);
    for (const stream of [first, second]) {
      expect(stream.events.map(({ type }) => type)).toEqual(["hello", "state"]);
      expect(stream.events[1]!.data).toEqual(options.tracker.current());
    }
    expect(first.id()).toMatch(/^[\da-f-]{36}$/);
    expect(first.id()).not.toBe(second.id());

    for (const readAt of ["1", "2", "3"]) {
      options.tracker.change({ updatedAt: readAt });
    }
    await wait(STATE_INTERVAL_MS * 3);

    for (const stream of [first, second]) {
      expect(stream.events.slice(2)).toEqual([{ data: { updatedAt: "3" }, type: "patch" }]);
    }
    options.tracker.change({ updatedAt: "4" });
    await wait(STATE_INTERVAL_MS * 3);
    expect(first.state()).toEqual(options.tracker.current());

    first.close();
    second.close();
    await wait(50);
    expect(options.tracker.listenerCount()).toBe(0);
  });

  it("sends nothing for a change that leaves the state as it was sent", async () => {
    const stream = await listen();
    const { updatedAt } = options.tracker.current();
    options.tracker.change({ updatedAt: "1" });
    options.tracker.change({ updatedAt });
    await wait(STATE_INTERVAL_MS * 3);
    expect(stream.events.map(({ type }) => type)).toEqual(["hello", "state"]);
    stream.close();
  });

  it("brings a stream opened while a patch is due to the same state as the others", async () => {
    const first = await listen();
    await wait(50);
    // A change undone before the patch is due: the second stream must not keep it.
    const { updatedAt } = options.tracker.current();
    options.tracker.change({ updatedAt: "1" });
    const second = await listen();
    options.tracker.change({ updatedAt });
    await wait(STATE_INTERVAL_MS * 3);
    expect(first.state()).toEqual(options.tracker.current());
    expect(second.state()).toEqual(options.tracker.current());
    first.close();
    second.close();
  });

  it("sends the output a stream follows, from all it kept, and a missing ID once", async () => {
    options.tracker.log.append("kept\n");
    const stream = await listen();
    await wait(50);

    expect(
      (
        await follow(stream.id(), [
          { id: "1", kind: "runs" },
          { id: "9", kind: "servers" },
        ])
      ).status,
    ).toBe(204);
    options.tracker.log.append("new\n");
    await wait(50);
    expect(stream.events.slice(2)).toEqual([
      { data: { id: "1", kind: "runs", lines: ["kept"], reset: true }, type: "lines" },
      { data: { id: "9", kind: "servers" }, type: "missing" },
      { data: { id: "1", kind: "runs", lines: ["new"] }, type: "lines" },
    ]);

    // Following the same outputs again sends nothing new; following none stops the output.
    await follow(stream.id(), [
      { id: "1", kind: "runs" },
      { id: "9", kind: "servers" },
    ]);
    await follow(stream.id(), []);
    options.tracker.log.append("unseen\n");
    await wait(50);
    expect(stream.events).toHaveLength(5);
    stream.close();
  });

  it("refuses to set what a stream follows for another page, a stream it does not have, or a body it cannot read", async () => {
    const stream = await listen();
    await wait(50);
    const outputs = [{ id: "1", kind: "runs" }];
    expect((await follow(stream.id(), outputs, "https://evil.example")).status).toBe(403);
    expect(
      (await ask("POST", "/api/events/follow", { body: JSON.stringify({ outputs, stream: stream.id() }) })).status,
    ).toBe(403);
    expect((await follow("nope", outputs)).status).toBe(404);
    expect((await follow(stream.id(), [{ id: "1", kind: "logs" }])).status).toBe(400);
    expect((await follow(stream.id(), [{ id: 1, kind: "runs" }])).status).toBe(400);
    const many = Array.from({ length: MAX_FOLLOWED_OUTPUTS + 1 }, (_, index) => ({ id: String(index), kind: "runs" }));
    expect((await follow(stream.id(), many)).status).toBe(400);
    expect((await follow(stream.id(), many.slice(1))).status).toBe(204);
    await wait(50);
    expect(stream.events.filter(({ type }) => type === "lines")).toHaveLength(1);
    stream.close();
  });

  it("keeps a stream that reads, though the kept output it follows at once is past the limit", async () => {
    // Ten outputs, each with every line kept, are more than the limit in one burst, which the socket has
    // not sent yet when the last is written, whatever pace the page reads at.
    const logs = new Map(
      Array.from({ length: 10 }, (_, index) => {
        const log = createOutputLog();
        log.append(`${"x".repeat(120)}\n`.repeat(5_000));
        return [String(index), log] as const;
      }),
    );
    options.tracker.output.mockImplementation((id: string) => logs.get(id));
    const stream = await listen();
    await wait(50);

    await follow(
      stream.id(),
      [...logs.keys()].map((id) => ({ id, kind: "runs" })),
    );

    await vi.waitFor(() => expect(stream.events.filter(({ type }) => type === "lines")).toHaveLength(10));
    logs.get("0")!.append("after\n");
    await vi.waitFor(() => expect(stream.events.at(-1)).toMatchObject({ data: { lines: ["after"] }, type: "lines" }));
    stream.close();
  });

  it("counts output written before a burst of kept lines against the limit, though the burst is not", async () => {
    const live = createOutputLog();
    const other = createOutputLog();
    other.append("kept\n");
    options.tracker.output.mockImplementation((id: string) => ({ "1": live, "2": other })[id]);
    const responses: ServerResponse[] = [];
    server.on("request", (_request, response) => responses.push(response));
    const stream = await listen({ paused: true });
    const [response] = responses as [ServerResponse];
    await wait(50);
    await follow(stream.id(), [{ id: "1", kind: "runs" }]);
    const line = "x".repeat(64 * 1024);
    // Reads what the app holds instead of counting what was written: how much the system's socket buffers
    // take off its hands differs between machines, by more than the limit.
    const appendUntilUnsent = async (bytes: number): Promise<void> => {
      for (let sent = 0; !response.destroyed && response.writableLength < bytes; sent += line.length) {
        expect(sent).toBeLessThan(MAX_BUFFERED_BYTES * 8);
        live.append(`${line}\n`);
        // oxlint-disable-next-line no-await-in-loop -- lets the socket fill
        await new Promise((resolve) => setImmediate(resolve));
      }
    };

    // Half the limit unsent before the burst, then past the limit after it, the burst aside.
    await appendUntilUnsent(MAX_BUFFERED_BYTES / 2);
    expect(response.destroyed).toBe(false);
    await follow(stream.id(), [
      { id: "1", kind: "runs" },
      { id: "2", kind: "runs" },
    ]);
    await appendUntilUnsent(MAX_BUFFERED_BYTES + line.length * 2);

    expect(response.destroyed).toBe(true);
    stream.resume();
    await stream.closed;
  });

  it("ends a stream whose reader stops reading, rather than keep what it cannot send", async () => {
    const stream = await listen({ paused: true });
    const healthy = await listen();
    await wait(50);
    await follow(stream.id(), [{ id: "1", kind: "runs" }]);
    const line = "x".repeat(64 * 1024);
    let isClosed = false;
    void (async () => {
      await stream.closed;
      isClosed = true;
    })();
    let appended = 0;
    for (; !isClosed && appended < (MAX_BUFFERED_BYTES * 8) / line.length; appended += 1) {
      options.tracker.log.append(`${line}\n`);
      // oxlint-disable-next-line no-await-in-loop -- lets the socket fill and the app notice
      await new Promise((resolve) => setImmediate(resolve));
    }
    // Reading again, the page finds the stream ended, short of what was sent.
    stream.resume();
    await stream.closed;
    const received = stream.events.filter(({ type }) => type === "lines").length;
    expect(received).toBeLessThan(appended);
    options.tracker.change({ updatedAt: "after" });
    await wait(STATE_INTERVAL_MS * 3);
    expect(healthy.state().updatedAt).toBe("after");
    healthy.close();
  });

  it("refuses an action from another page with 403, and one without the token with 401", async () => {
    const body = JSON.stringify({ worktree: "/repo" });
    for (const path of ["/api/servers", "/api/servers/stop", "/api/runs", "/api/runs/stop", "/api/open"]) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      const foreign = await ask("POST", path, {
        body,
        headers: { [TOKEN_HEADER]: TOKEN, origin: "https://evil.example" },
      });
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      const tokenless = await ask("POST", path, { body, headers: { origin: OWN.origin } });
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      const wrong = await ask("POST", path, { body, headers: { [TOKEN_HEADER]: "nope", origin: OWN.origin } });
      expect([path, foreign.status, tokenless.status, wrong.status]).toEqual([path, 403, 401, 401]);
    }
    expect(options.tracker.openInEditor).not.toHaveBeenCalled();
  });

  it("acts on a request from its own page with the token", async () => {
    expect((await act("/api/servers", { package: "@codenhub/error", script: "dev", worktree: "/repo" })).status).toBe(
      202,
    );
    expect((await act("/api/servers/stop", { pid: 42 })).status).toBe(200);
    expect((await act("/api/runs", { command: "test", worktree: "/repo" })).status).toBe(202);
    expect((await act("/api/runs/stop", { id: "1" })).status).toBe(200);
    expect((await act("/api/open", { worktree: "/repo" })).status).toBe(202);
    expect(options.tracker.startServer).toHaveBeenCalledWith({
      package: "@codenhub/error",
      script: "dev",
      worktree: "/repo",
    });
    expect(options.tracker.stopServer).toHaveBeenCalledWith(42);
    expect(options.tracker.startRun).toHaveBeenCalledWith({ command: "test", packages: [], worktree: "/repo" });
    expect(options.tracker.stopRun).toHaveBeenCalledWith("1");
    expect(options.tracker.openInEditor).toHaveBeenCalledWith("/repo");
  });

  it("answers 409 with the reason when the tracker refuses", async () => {
    options.tracker.openInEditor.mockResolvedValueOnce("No worktree here has that path.");

    expect(await act("/api/open", { worktree: "/elsewhere" })).toMatchObject({
      body: "No worktree here has that path.",
      status: 409,
    });
  });

  it("refuses a body that is not what the action names, or larger than it reads, with 400", async () => {
    expect((await act("/api/servers/stop", { pid: "42" })).status).toBe(400);
    expect((await act("/api/servers/stop", { pid: 0 })).status).toBe(400);
    expect((await act("/api/runs", { command: "test" })).status).toBe(400);
    const padding = "x".repeat(MAX_BODY_BYTES);
    expect((await act("/api/open", { padding, worktree: "/repo" })).status).toBe(400);
    expect((await act("/api/open", { worktree: "/repo", x: "x".repeat(MAX_BODY_BYTES - 40) })).status).toBe(202);
    expect(options.tracker.stopServer).not.toHaveBeenCalled();
  });

  it("refreshes only for the app's own page, without needing the token", async () => {
    expect((await ask("POST", "/api/refresh", { headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await ask("POST", "/api/refresh")).status).toBe(403);
    expect(options.refresh).not.toHaveBeenCalled();

    expect((await ask("POST", "/api/refresh", { headers: { origin: OWN.origin } })).status).toBe(202);
    expect(options.refresh).toHaveBeenCalledTimes(1);
  });

  it("answers 500 without details when something fails unexpectedly, and logs it", async () => {
    vi.mocked(options.refresh).mockRejectedValueOnce(new Error("git is gone"));

    const answer = await ask("POST", "/api/refresh", { headers: { origin: OWN.origin } });

    expect(answer).toMatchObject({ body: "Something failed; the terminal running the app says what.", status: 500 });
    expect(options.log).toHaveBeenCalledWith(expect.objectContaining({ message: "git is gone" }));
  });

  it.each(["/%", "/%A", "/%ZZ", "/a%E0%A4%A.js", "/%C0%80", "/%ED%A0%80"])(
    "answers 400 to the address %s, whose escape is malformed",
    async (path) => {
      const answer = await ask("GET", path);

      expect(answer.status).toBe(400);
      expect(options.log).not.toHaveBeenCalled();
    },
  );

  it("serves a package's unreleased commits on request, apart from the state", async () => {
    const answer = await ask("GET", "/api/packages/commits?worktree=%2Frepo&package=%40codenhub%2Ferror");

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual([{ date: "2026-12-01T10:00:00+00:00", hash: "abc", subject: "fix: x" }]);
    expect(options.tracker.unreleasedCommits).toHaveBeenCalledWith("/repo", "@codenhub/error");
    expect((await ask("GET", "/api/packages/commits?worktree=%2Frepo&package=other")).status).toBe(404);
  });

  it("answers 404 for an address it does not serve", async () => {
    expect((await ask("GET", "/api/nothing")).status).toBe(404);
    expect((await ask("GET", "/missing.js")).status).toBe(404);
  });
});

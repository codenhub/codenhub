import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as sendRequest, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppState, UnreleasedCommit } from "../shared/types.ts";
import { appState } from "./fixtures.ts";
import { TOKEN_HEADER } from "./guard.ts";
import { createRequestHandler, MAX_BODY_BYTES, STATE_INTERVAL_MS, type HttpOptions } from "./http.ts";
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
  return {
    change: (next: Partial<AppState>) => {
      state = { ...state, ...next };
      listeners.forEach((listener) => listener(state));
    },
    current: () => state,
    listenerCount: () => listeners.size,
    openInEditor: vi.fn(async (_worktree: string): Promise<string | null> => null),
    output: vi.fn((id: string) => (id === "1" ? createOutputLog() : undefined)),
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

/** Opens the state stream and collects the data of each event it sends. */
function listen(): Promise<{ events: AppState[]; close: () => void }> {
  return new Promise((resolve, reject) => {
    const events: AppState[] = [];
    const outgoing = sendRequest({ headers: { host: OWN.host }, path: "/api/events", port }, (incoming) => {
      let text = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => {
        text += chunk;
        const blocks = text.split("\n\n");
        text = blocks.pop() ?? "";
        for (const block of blocks) {
          events.push(JSON.parse(block.replace(/^event: state\ndata: /, "")) as AppState);
        }
      });
      resolve({ close: () => outgoing.destroy(), events });
    });
    outgoing.on("error", (error) => (outgoing.destroyed ? undefined : reject(error)));
    outgoing.end();
  });
}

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

  it("sends the state at once, then at most one event per interval with the latest state, to every stream", async () => {
    const initial = options.tracker.current().updatedAt;
    const [first, second] = await Promise.all([listen(), listen()]);
    await wait(50);
    expect([first.events.length, second.events.length]).toEqual([1, 1]);

    for (const readAt of ["1", "2", "3"]) {
      options.tracker.change({ updatedAt: readAt });
    }
    await wait(STATE_INTERVAL_MS * 3);

    for (const stream of [first, second]) {
      expect(stream.events.map((state) => state.updatedAt)).toEqual([initial, "3"]);
    }
    options.tracker.change({ updatedAt: "4" });
    await wait(STATE_INTERVAL_MS * 3);
    expect(first.events.at(-1)?.updatedAt).toBe("4");

    first.close();
    second.close();
    await wait(50);
    expect(options.tracker.listenerCount()).toBe(0);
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
    expect(options.tracker.startRun).toHaveBeenCalledWith({ command: "test", package: null, worktree: "/repo" });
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

  it("answers 404 for output it does not keep, and an address it does not serve", async () => {
    expect((await ask("GET", "/api/runs/output?id=9")).status).toBe(404);
    expect((await ask("GET", "/api/nothing")).status).toBe(404);
    expect((await ask("GET", "/missing.js")).status).toBe(404);
  });
});

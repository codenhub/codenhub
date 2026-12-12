import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

import { diffState } from "../shared/patch.ts";
import {
  INVALID_FOLLOW_REQUEST,
  INVALID_REQUEST,
  isActionPath,
  readActionRequest,
  readFollowRequest,
} from "../shared/requests.ts";
import type { ActionPath, ActionRequests, AppState, LinesEvent, OutputRef } from "../shared/types.ts";
import {
  contentSecurityPolicy,
  HOST,
  isAllowedHost,
  isAllowedOrigin,
  isValidToken,
  PORT,
  TOKEN_HEADER,
} from "./guard.ts";
import type { Tracker } from "./state.ts";

/** Identifies this app on `/api/health`, so a second start can tell it apart from another program on the port. */
export const APP_ID = "codenhub-dev";

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Largest request body read; the bodies this app accepts are a few bytes of JSON. */
export const MAX_BODY_BYTES = 4096;

/** Shortest time between two state events: a burst of changes within it reaches the page as one event. */
export const STATE_INTERVAL_MS = 150;

/**
 * Most bytes an events stream may hold unsent, besides what it was sent at once on opening or on following
 * an output, before the app ends it. A page that stops reading, such as a tab the browser froze, would
 * otherwise make the app keep every event for it, without bound. Several whole states, about 0.6 MB each
 * with twenty worktrees, fit under it; `EventSource` reconnects by itself, and a reconnection gets the whole
 * state and output again.
 */
export const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

/** An open events stream, with what it follows: each output's key, with what stops following it. */
interface EventStream {
  response: ServerResponse;
  follows: Map<string, () => void>;
  /** Bytes written to the stream so far. */
  written: number;
  /**
   * Where each backlog written and not yet sent starts and ends, counted as `written` is: the state sent on
   * opening, and each output's kept lines sent on following it. A page reading at any pace has not been
   * sent a burst that large by the time it is written, so the limit leaves those bytes out until they are
   * sent, and counts what was written around them.
   */
  backlogs: [start: number, end: number][];
}

const event = (type: string, data: unknown): string => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

/** Writes to a stream, or ends it when its reader has left too much unread beyond the backlog. */
function write(stream: EventStream, text: string): void {
  const { response } = stream;
  if (response.destroyed) {
    return;
  }
  const unsent = response.writableLength;
  const sent = stream.written - unsent;
  stream.backlogs = stream.backlogs.filter(([, end]) => end > sent);
  const unsentBacklog = stream.backlogs.reduce((total, [start, end]) => total + end - Math.max(start, sent), 0);
  if (unsent - unsentBacklog > MAX_BUFFERED_BYTES) {
    response.destroy();
    return;
  }
  response.write(text);
  stream.written += Buffer.byteLength(text);
}

/** Writes a backlog to a stream, which the limit leaves out until it is sent. */
function writeBacklog(stream: EventStream, text: string): void {
  const start = stream.written;
  write(stream, text);
  if (stream.written > start) {
    stream.backlogs.push([start, stream.written]);
  }
}

/** What the app's HTTP interface acts on, replaceable in tests. */
export interface HttpOptions {
  tracker: Pick<
    Tracker,
    | "current"
    | "subscribe"
    | "sizeRecord"
    | "releaseReport"
    | "unreleasedCommits"
    | "output"
    | "startServer"
    | "stopServer"
    | "startRun"
    | "stopRun"
    | "openInEditor"
  >;
  /** Required on every request that starts or stops something. */
  token: string;
  /** The built page's folder. */
  dist: string;
  /** Reads everything again, forced. */
  refresh: () => Promise<void>;
  /** Where a request that failed unexpectedly is reported. */
  log?: (error: unknown) => void;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > MAX_BODY_BYTES) {
      throw new Error("Request body too large.");
    }
  }
  return JSON.parse(body);
}

function send(response: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8"): void {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": type,
    "x-content-type-options": "nosniff",
  });
  response.end(body);
}

/**
 * Creates the handler of every request the app answers.
 * @returns The handler, which answers a request that fails unexpectedly with 500.
 */
export function createRequestHandler(
  options: HttpOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  const { tracker, token, dist } = options;
  const log = options.log ?? ((error: unknown) => console.error(error));

  async function serveFile(response: ServerResponse, urlPath: string): Promise<void> {
    let relative: string;
    try {
      relative = urlPath === "/" ? "index.html" : decodeURIComponent(urlPath.slice(1));
    } catch (error) {
      if (!(error instanceof URIError)) {
        throw error;
      }
      send(response, 400, "That address has a malformed % escape.");
      return;
    }
    const path = normalize(join(dist, relative));
    if (!path.startsWith(dist + sep)) {
      send(response, 404, "Not found");
      return;
    }
    try {
      const body = await readFile(path);
      // Read with each page, so a rebuild while the app runs keeps its own pre-paint script allowed.
      const policy = contentSecurityPolicy(extname(path) === ".html" ? body.toString("utf8") : "");
      response.writeHead(200, {
        "content-security-policy": policy,
        "content-type": TYPES[extname(path)] ?? "application/octet-stream",
        "x-content-type-options": "nosniff",
      });
      response.end(body);
    } catch {
      send(response, 404, "Not found");
    }
  }

  // One subscription for every open stream: a burst of changes becomes one patch, serialized once. Every
  // stream holds the state last sent, `sent`: a new stream is sent that one, then the patches from it.
  const streams = new Map<string, EventStream>();
  let unsubscribe: (() => void) | null = null;
  let pending: NodeJS.Timeout | null = null;
  let sent: AppState | null = null;
  let sentEvent: string | null = null;

  function sendPatch(): void {
    pending = null;
    const next = tracker.current();
    const patch = diffState(sent!, next);
    sent = next;
    sentEvent = null;
    if (patch !== null) {
      const text = event("patch", patch);
      streams.forEach((stream) => write(stream, text));
    }
  }

  function streamEvents(response: ServerResponse): void {
    const id = randomUUID();
    response.writeHead(200, {
      "cache-control": "no-store",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
    });
    if (unsubscribe === null) {
      sent = tracker.current();
      unsubscribe = tracker.subscribe(() => {
        pending ??= setTimeout(sendPatch, STATE_INTERVAL_MS);
      });
    }
    sentEvent ??= event("state", sent);
    const stream: EventStream = { backlogs: [], follows: new Map(), response, written: 0 };
    write(stream, event("hello", { stream: id }));
    writeBacklog(stream, sentEvent);
    streams.set(id, stream);
    response.on("close", () => {
      stream.follows.forEach((stop) => stop());
      streams.delete(id);
      if (streams.size > 0) {
        return;
      }
      unsubscribe?.();
      unsubscribe = null;
      sent = null;
      sentEvent = null;
      if (pending !== null) {
        clearTimeout(pending);
        pending = null;
      }
    });
  }

  /**
   * Sets the outputs a stream sends, replacing those it sent: each one newly followed with every line
   * kept, then each new batch, or once as missing when the app keeps no output by that ID.
   */
  function follow(stream: EventStream, outputs: OutputRef[]): void {
    const keys = new Map(outputs.map((output) => [`${output.kind}/${output.id}`, output]));
    for (const [key, stop] of stream.follows) {
      if (!keys.has(key)) {
        stop();
        stream.follows.delete(key);
      }
    }
    for (const [key, { id, kind }] of keys) {
      if (stream.follows.has(key)) {
        continue;
      }
      const log = tracker.output(id);
      if (log === undefined) {
        write(stream, event("missing", { id, kind }));
        stream.follows.set(key, () => {});
        continue;
      }
      const reset: LinesEvent = { id, kind, lines: log.lines(), reset: true };
      writeBacklog(stream, event("lines", reset));
      stream.follows.set(
        key,
        log.subscribe((lines) => write(stream, event("lines", { id, kind, lines }))),
      );
    }
  }

  async function setFollowed(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isAllowedOrigin(request.headers.origin)) {
      send(response, 403, "Requests that change something are accepted only from the app's own page.");
      return;
    }
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      body = null;
    }
    const read = readFollowRequest(body);
    if (read === null) {
      send(response, 400, INVALID_FOLLOW_REQUEST);
      return;
    }
    const stream = streams.get(read.stream);
    if (stream === undefined) {
      send(response, 404, "No events stream by that ID is open; the page names the one it opened last.");
      return;
    }
    follow(stream, read.outputs);
    send(response, 204, "");
  }

  /**
   * Whether a request that starts or stops something may: it comes from the app's own page, which
   * carries the token. Answers the request when it may not.
   */
  function mayAct(request: IncomingMessage, response: ServerResponse): boolean {
    if (!isAllowedOrigin(request.headers.origin)) {
      send(response, 403, "Requests that change something are accepted only from the app's own page.");
      return false;
    }
    if (!isValidToken(request.headers[TOKEN_HEADER], token)) {
      send(
        response,
        401,
        "Open the app from the address it printed, which carries its token, to start or stop servers and checks, or open the editor.",
      );
      return false;
    }
    return true;
  }

  /** Each action, with the status the app answers once it acted: 202 for what it started, 200 for what it stopped. */
  const ACTIONS: {
    [Path in ActionPath]: [(body: ActionRequests[Path]) => Promise<string | null> | string | null, number];
  } = {
    "/api/open": [({ worktree }) => tracker.openInEditor(worktree), 202],
    "/api/runs": [(body) => tracker.startRun(body), 202],
    "/api/runs/stop": [({ id }) => tracker.stopRun(id), 200],
    "/api/servers": [(body) => tracker.startServer(body), 202],
    "/api/servers/stop": [({ pid }) => tracker.stopServer(pid), 200],
  };

  /** Reads an action's body as the request its address names, and acts on it, or answers why it cannot. */
  async function act<Path extends ActionPath>(
    path: Path,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    let body: unknown;
    try {
      body = await readJson(request);
    } catch {
      body = null;
    }
    const read = readActionRequest(path, body);
    if (read === null) {
      send(response, 400, INVALID_REQUEST[path]);
      return;
    }
    const [handler, status] = ACTIONS[path];
    const failure = await handler(read);
    send(response, failure === null ? status : 409, failure ?? "");
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isAllowedHost(request.headers.host)) {
      send(response, 421, "This app answers only at http://127.0.0.1:4300.");
      return;
    }
    const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);
    if (request.method === "GET" && url.pathname === "/api/health") {
      send(response, 200, JSON.stringify({ app: APP_ID }), "application/json");
    } else if (request.method === "GET" && url.pathname === "/api/state") {
      send(response, 200, JSON.stringify(tracker.current()), "application/json");
    } else if (request.method === "GET" && url.pathname === "/api/events") {
      streamEvents(response);
    } else if (request.method === "GET" && url.pathname === "/api/packages/size") {
      const record = tracker.sizeRecord(url.searchParams.get("worktree") ?? "", url.searchParams.get("package") ?? "");
      if (record === undefined) {
        send(response, 404, "That worktree's hub reports no size record for that package.");
      } else {
        send(response, 200, JSON.stringify(record), "application/json");
      }
    } else if (request.method === "GET" && url.pathname === "/api/packages/release") {
      const report = tracker.releaseReport(
        url.searchParams.get("worktree") ?? "",
        url.searchParams.get("package") ?? "",
      );
      if (report === undefined) {
        send(response, 404, "No release report was read for that package in that worktree.");
      } else {
        send(response, 200, JSON.stringify(report), "application/json");
      }
    } else if (request.method === "GET" && url.pathname === "/api/packages/commits") {
      const commits = tracker.unreleasedCommits(
        url.searchParams.get("worktree") ?? "",
        url.searchParams.get("package") ?? "",
      );
      if (commits === undefined) {
        send(response, 404, "That worktree's hub does not list the commits since that package's release.");
      } else {
        send(response, 200, JSON.stringify(commits), "application/json");
      }
    } else if (request.method === "POST" && url.pathname === "/api/refresh") {
      if (!isAllowedOrigin(request.headers.origin)) {
        send(response, 403, "Requests that change something are accepted only from the app's own page.");
        return;
      }
      await options.refresh();
      send(response, 202, "");
    } else if (request.method === "POST" && url.pathname === "/api/events/follow") {
      await setFollowed(request, response);
    } else if (request.method === "POST" && isActionPath(url.pathname)) {
      if (!mayAct(request, response)) {
        return;
      }
      await act(url.pathname, request, response);
    } else if (request.method === "GET" && !url.pathname.startsWith("/api/")) {
      await serveFile(response, url.pathname);
    } else {
      send(response, 404, "Not found");
    }
  }

  return async (request, response) => {
    try {
      await handle(request, response);
    } catch (error) {
      log(error);
      if (!response.headersSent) {
        send(response, 500, "Something failed; the terminal running the app says what.");
      }
    }
  };
}

import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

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

  // One subscription for every open page: a burst of changes becomes one event, serialized once.
  const streams = new Set<ServerResponse>();
  let unsubscribe: (() => void) | null = null;
  let pending: NodeJS.Timeout | null = null;

  const stateEvent = (): string => `event: state\ndata: ${JSON.stringify(tracker.current())}\n\n`;

  function sendLatest(): void {
    pending = null;
    const event = stateEvent();
    streams.forEach((stream) => stream.write(event));
  }

  function streamEvents(request: IncomingMessage, response: ServerResponse): void {
    response.writeHead(200, {
      "cache-control": "no-store",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
    });
    response.write(stateEvent());
    streams.add(response);
    unsubscribe ??= tracker.subscribe(() => {
      pending ??= setTimeout(sendLatest, STATE_INTERVAL_MS);
    });
    request.on("close", () => {
      streams.delete(response);
      if (streams.size > 0) {
        return;
      }
      unsubscribe?.();
      unsubscribe = null;
      if (pending !== null) {
        clearTimeout(pending);
        pending = null;
      }
    });
  }

  /** Streams the output of a server or run the app started: the lines kept so far, then each new batch. */
  function streamOutput(request: IncomingMessage, response: ServerResponse, id: string): void {
    const outputLog = tracker.output(id);
    if (outputLog === undefined) {
      send(response, 404, "The app has no output by that ID; it keeps only what it started since it last started.");
      return;
    }
    response.writeHead(200, {
      "cache-control": "no-store",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
    });
    const push = (lines: string[]): void => {
      response.write(`event: lines\ndata: ${JSON.stringify(lines)}\n\n`);
    };
    push(outputLog.lines());
    const stop = outputLog.subscribe(push);
    request.on("close", stop);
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
      streamEvents(request, response);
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
    } else if (
      request.method === "GET" &&
      (url.pathname === "/api/servers/output" || url.pathname === "/api/runs/output")
    ) {
      streamOutput(request, response, url.searchParams.get("id") ?? "");
    } else if (request.method === "POST" && url.pathname === "/api/servers") {
      if (!mayAct(request, response)) {
        return;
      }
      let body: { worktree?: unknown; package?: unknown; script?: unknown } | null;
      try {
        body = (await readJson(request)) as typeof body;
      } catch {
        body = null;
      }
      const { package: name, script, worktree } = body ?? {};
      if (typeof worktree !== "string" || typeof name !== "string" || typeof script !== "string") {
        send(response, 400, "Send a JSON body with the worktree, package, and script to start.");
        return;
      }
      const failure = tracker.startServer({ package: name, script, worktree });
      send(response, failure === null ? 202 : 409, failure ?? "");
    } else if (request.method === "POST" && url.pathname === "/api/servers/stop") {
      if (!mayAct(request, response)) {
        return;
      }
      let pid: unknown;
      try {
        pid = ((await readJson(request)) as { pid?: unknown } | null)?.pid;
      } catch {
        send(response, 400, "Send a JSON body with the process ID to stop.");
        return;
      }
      if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
        send(response, 400, "Send a JSON body with the process ID to stop.");
        return;
      }
      const failure = await tracker.stopServer(pid);
      send(response, failure === null ? 200 : 409, failure ?? "");
    } else if (request.method === "POST" && url.pathname === "/api/runs") {
      if (!mayAct(request, response)) {
        return;
      }
      let body: { worktree?: unknown; command?: unknown; package?: unknown } | null;
      try {
        body = (await readJson(request)) as typeof body;
      } catch {
        body = null;
      }
      const { command, package: name = null, worktree } = body ?? {};
      if (typeof worktree !== "string" || typeof command !== "string" || (name !== null && typeof name !== "string")) {
        send(
          response,
          400,
          "Send a JSON body with the worktree, the command, and the package or null for all of them.",
        );
        return;
      }
      const failure = await tracker.startRun({ command, package: name, worktree });
      send(response, failure === null ? 202 : 409, failure ?? "");
    } else if (request.method === "POST" && url.pathname === "/api/runs/stop") {
      if (!mayAct(request, response)) {
        return;
      }
      let id: unknown;
      try {
        id = ((await readJson(request)) as { id?: unknown } | null)?.id;
      } catch {
        id = undefined;
      }
      if (typeof id !== "string") {
        send(response, 400, "Send a JSON body with the ID of the run to stop.");
        return;
      }
      const failure = await tracker.stopRun(id);
      send(response, failure === null ? 200 : 409, failure ?? "");
    } else if (request.method === "POST" && url.pathname === "/api/open") {
      if (!mayAct(request, response)) {
        return;
      }
      let worktree: unknown;
      try {
        worktree = ((await readJson(request)) as { worktree?: unknown } | null)?.worktree;
      } catch {
        worktree = undefined;
      }
      if (typeof worktree !== "string") {
        send(response, 400, "Send a JSON body with the path of the worktree to open.");
        return;
      }
      const failure = await tracker.openInEditor(worktree);
      send(response, failure === null ? 202 : 409, failure ?? "");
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

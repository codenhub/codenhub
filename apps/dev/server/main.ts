import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  contentSecurityPolicy,
  createToken,
  HOST,
  isAllowedHost,
  isAllowedOrigin,
  isValidToken,
  PORT,
  TOKEN_HEADER,
} from "./guard.ts";
import { run } from "./run.ts";
import { createTracker } from "./state.ts";

/** Identifies this app on `/api/health`, so a second start can tell it apart from another program on the port. */
const APP_ID = "codenhub-dev";

/** How often git state is read. Cheap; package facts are only read again where it changed. */
const REFRESH_MS = 5_000;

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "../../..");
const dist = resolve(here, "../dist");

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const tracker = createTracker({ ownPort: PORT, root, run });

/** Required on every request that starts or stops something; printed in the app's address only. */
const token = createToken();

/** Largest request body read; the bodies this app accepts are a few bytes of JSON. */
const MAX_BODY_BYTES = 4096;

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

async function serveFile(response: ServerResponse, urlPath: string): Promise<void> {
  const relative = urlPath === "/" ? "index.html" : decodeURIComponent(urlPath.slice(1));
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

function streamEvents(request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(200, {
    "cache-control": "no-store",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
  });
  const push = (state: unknown): void => {
    response.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
  };
  push(tracker.current());
  const stop = tracker.subscribe(push);
  request.on("close", stop);
}

/** Streams the output of a server or run the app started: the lines kept so far, then each new batch. */
function streamOutput(request: IncomingMessage, response: ServerResponse, id: string): void {
  const log = tracker.output(id);
  if (log === undefined) {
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
  push(log.lines());
  const stop = log.subscribe(push);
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
    const report = tracker.releaseReport(url.searchParams.get("worktree") ?? "", url.searchParams.get("package") ?? "");
    if (report === undefined) {
      send(response, 404, "No release report was read for that package in that worktree.");
    } else {
      send(response, 200, JSON.stringify(report), "application/json");
    }
  } else if (request.method === "POST" && url.pathname === "/api/refresh") {
    if (!isAllowedOrigin(request.headers.origin)) {
      send(response, 403, "Requests that change something are accepted only from the app's own page.");
      return;
    }
    await tracker.refresh({ force: true });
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
      send(response, 400, "Send a JSON body with the worktree, the command, and the package or null for all of them.");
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

async function isRunningHere(): Promise<boolean> {
  try {
    const answer = await fetch(`http://${HOST}:${PORT}/api/health`);
    return ((await answer.json()) as { app?: unknown }).app === APP_ID;
  } catch {
    return false;
  }
}

const server = createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    console.error(error);
    if (!response.headersSent) {
      send(response, 500, "Something failed; the terminal running the app says what.");
    }
  }
});

server.on("error", async (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    // One instance serves every worktree, so a second start points at the first instead of competing for the port.
    if (await isRunningHere()) {
      // Only the running instance knows its token, so this points at the terminal that printed it.
      process.stdout.write(
        `The development app is already running at http://${HOST}:${PORT}. To stop or start things from it, open the address its own terminal printed, which carries its token.\n`,
      );
      process.exit(0);
    }
    console.error(`Port ${PORT} is held by another program; stop it and start the app again.`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  // The token is in the query so the page can read it; the page removes it from the address bar at once.
  process.stdout.write(`Development app: http://${HOST}:${PORT}/?token=${token}\n`);
  let isRefreshing = false;
  // A slow git (dozens of worktrees, a busy disk) must not pile refreshes on top of each other.
  const refresh = async (): Promise<void> => {
    if (isRefreshing) {
      return;
    }
    isRefreshing = true;
    try {
      await tracker.refresh();
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
    } finally {
      isRefreshing = false;
    }
  };
  void refresh();
  setInterval(refresh, REFRESH_MS).unref();
});

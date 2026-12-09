import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { contentSecurityPolicy, HOST, isAllowedHost, isAllowedOrigin, PORT } from "./guard.ts";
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

const tracker = createTracker({ root, run });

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
  } else if (request.method === "POST" && url.pathname === "/api/refresh") {
    if (!isAllowedOrigin(request.headers.origin)) {
      send(response, 403, "Requests that change something are accepted only from the app's own page.");
      return;
    }
    await tracker.refresh({ force: true });
    send(response, 202, "");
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
      process.stdout.write(`The development app is already running at http://${HOST}:${PORT}\n`);
      process.exit(0);
    }
    console.error(`Port ${PORT} is held by another program; stop it and start the app again.`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`Development app: http://${HOST}:${PORT}\n`);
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

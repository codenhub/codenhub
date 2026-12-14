// Serves the playground rendered on the server, from source, on port 5203: Node's `http`, Vite in middleware mode
// for the browser's modules, and React's `renderToPipeableStream` for the pages (`playground/ssr-entry.tsx`).
// Node runs this file as it is, stripping its types; it imports nothing but packages and Node, and Vite loads the
// rest.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import { createServer as createViteServer } from "vite";

const PORT = 5203;
const BASE = "/app";

const configFile = fileURLToPath(new URL("vite.config.ts", import.meta.url));
const cacheDir = fileURLToPath(new URL("../node_modules/.vite-ssr", import.meta.url));

const vite = await createViteServer({
  configFile,
  appType: "custom",
  // Its own cache, so it never rewrites the optimized dependencies of the dev server running beside it.
  cacheDir,
  // The hydrating module is referenced by no HTML file, so name it for Vite to scan its dependencies up front,
  // rather than reload the page once it finds them.
  optimizeDeps: { entries: ["ssr-client.tsx"] },
  server: { middlewareMode: true, hmr: false },
});

type Render = (request: Request, response: ServerResponse) => Promise<void>;

// A page request: a form submission, or a path under the app without a file extension, which Vite would otherwise
// try to resolve as a module (`/app/slow` as `slow.tsx`).
const isPage = (request: IncomingMessage, pathname: string): boolean =>
  request.method === "POST" ||
  ((pathname === BASE || pathname.startsWith(`${BASE}/`)) &&
    !/\.[^/]*$/.test(pathname) &&
    !pathname.startsWith(`${BASE}/@`) &&
    !pathname.startsWith(`${BASE}/node_modules/`));

const toRequest = async (request: IncomingMessage, url: URL): Promise<Request> => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === "string") {
      headers.set(name, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    }
  }
  const method = request.method ?? "GET";
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return new Request(url, { method, headers, body: Buffer.concat(chunks) });
};

const server = createServer((request, response) => {
  let url: URL;
  try {
    url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);
  } catch {
    response.statusCode = 400;
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.end("Bad request target.");
    return;
  }
  if (!isPage(request, url.pathname)) {
    vite.middlewares(request, response);
    return;
  }
  void (async () => {
    try {
      const { render } = (await vite.ssrLoadModule("/ssr-entry.tsx")) as { render: Render };
      await render(await toRequest(request, url), response);
    } catch (error) {
      vite.ssrFixStacktrace(error as Error);
      console.error(error);
      if (!response.headersSent) {
        response.statusCode = 500;
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
      }
      response.end("The server failed to render the page.");
    }
  })();
});

server.listen(PORT, "127.0.0.1", () => {
  // oxlint-disable-next-line no-console -- a dev server says where it listens, as Vite does
  console.log(`Server-rendered playground: http://127.0.0.1:${PORT}${BASE}/ssr`);
});

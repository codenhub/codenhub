// Renders a playground page on the server, for `dev/ssr-server.ts`: one router per request, `router.load` to run
// the guards, the action and the loads, then React's streaming renderer.
import type { ServerResponse } from "node:http";

import { renderToPipeableStream } from "react-dom/server";

import { App, createPlaygroundRouter } from "./app";
import { Document } from "./ssr-document";

/** The browser module that hydrates the page. */
const CLIENT_ENTRY = "/app/ssr-client.tsx";

export async function render(request: Request, response: ServerResponse): Promise<void> {
  // Registered before the load, so a disconnect while it runs is noticed too.
  let closed = false;
  let onClose = (): void => {
    closed = true;
  };
  response.on("close", () => onClose());
  const router = createPlaygroundRouter({ basePath: "/app" });
  const result = await router.load(request.url, { request });
  if (result.redirect !== null) {
    response.writeHead(result.status, { Location: result.redirect });
    response.end();
    return;
  }
  if (closed) {
    return;
  }
  await new Promise<void>((resolve) => {
    const { pipe, abort } = renderToPipeableStream(
      <Document>
        <App router={router} />
      </Document>,
      {
        bootstrapModules: [CLIENT_ENTRY],
        onShellReady() {
          response.statusCode = result.status;
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          pipe(response);
          resolve();
        },
        onShellError(error) {
          console.error(error);
          response.statusCode = 500;
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.end("The page failed to render.");
          resolve();
        },
        onError(error) {
          console.error(error);
        },
      },
    );
    onClose = abort;
  });
}

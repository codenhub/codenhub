// Hydrates a page `dev/ssr-server.ts` rendered: the router starts from the streamed results, so it runs no guard or
// load the server already ran.
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";

import { App, createPlaygroundRouter } from "./app";
import { Document } from "./ssr-document";

declare global {
  interface Window {
    // What React recovered from while hydrating, such as a mismatch with the server's HTML, for the tests to read.
    hydrationErrors?: string[];
  }
}

window.hydrationErrors = [];
hydrateRoot(
  document,
  <StrictMode>
    <Document>
      <App router={createPlaygroundRouter({ basePath: "/app" })} />
    </Document>
  </StrictMode>,
  {
    onRecoverableError(error) {
      window.hydrationErrors?.push(error instanceof Error ? error.message : String(error));
    },
  },
);

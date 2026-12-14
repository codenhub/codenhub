// The playground without the Navigation API: `shim.html` removes `navigation` before this runs, so the router loads
// its History API fallback by itself. The dev servers serve `shim.html` for every page under /app/shim.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App, createPlaygroundRouter } from "./app";

// Give the HTML entry point the same route as a direct visit to the shim's home page.
if (location.pathname === "/app/shim.html") {
  history.replaceState(history.state, "", `/app/shim/${location.search}${location.hash}`);
}

const container = document.querySelector("#root");
if (container === null) {
  throw new Error("The playground page has no #root element.");
}
createRoot(container).render(
  <StrictMode>
    <App router={createPlaygroundRouter({ basePath: "/app/shim" })} />
  </StrictMode>,
);

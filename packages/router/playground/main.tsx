// The playground on the browser's Navigation API.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App, createPlaygroundRouter } from "./app";

const container = document.querySelector("#root");
if (container === null) {
  throw new Error("The playground page has no #root element.");
}
createRoot(container).render(
  <StrictMode>
    <App router={createPlaygroundRouter({ basePath: "/app", animate: true })} />
  </StrictMode>,
);

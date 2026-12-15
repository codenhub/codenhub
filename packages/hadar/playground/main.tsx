// The playground on the browser's Navigation API.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App, createPlaygroundRouter, STILL_KEY } from "./app";

const container = document.querySelector("#root");
if (container === null) {
  throw new Error("The playground page has no #root element.");
}
// WebKit's page crashes now and then on Back during a view transition (see AGENTS.md), so the WebKit browser tests
// set this key to keep the page still, except the test that checks the animation.
const animate = localStorage.getItem(STILL_KEY) === null;
createRoot(container).render(
  <StrictMode>
    <App router={createPlaygroundRouter({ basePath: "/app", animate })} />
  </StrictMode>,
);

// The playground in hash mode: the app's path lives in the fragment of /app/hash.html, as `#/users/ada`.
import { createHistoryNavigation } from "@codenhub/router/history";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App, createPlaygroundRouter } from "./app";

const container = document.querySelector("#root");
if (container === null) {
  throw new Error("The playground page has no #root element.");
}
createRoot(container).render(
  <StrictMode>
    <App router={createPlaygroundRouter({ navigation: createHistoryNavigation({ hash: true }) })} />
  </StrictMode>,
);

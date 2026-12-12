import { createConnectionHub } from "./shared-connection.ts";
import { openEvents } from "./streams.ts";
import { transport } from "./transport.ts";

// The shared worker that holds the one events stream every tab of the page uses. Each tab connects
// with its own port; the hub in `shared-connection.ts` does the rest.

const hub = createConnectionHub((handlers) => openEvents(transport, handlers));

// The page's types describe a window; a shared worker's global scope receives `connect` events.
self.addEventListener("connect", (event) => {
  const [port] = (event as MessageEvent).ports;
  if (port !== undefined) {
    hub.add(port);
  }
});

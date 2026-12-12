import type { Transport } from "./streams.ts";

/** The browser's way to the app, for a tab or the shared worker. */
export const transport: Transport = {
  open: (url) => new EventSource(url),
  post: (request) => fetch("/api/events/follow", { body: JSON.stringify(request), method: "POST" }),
};

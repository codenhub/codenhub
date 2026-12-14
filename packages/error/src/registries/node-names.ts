import { freezeFeedbackMap } from "../bucket";

/**
 * Raw name mapping definitions for the `DOMException` names an `AbortSignal` raises on Node.js.
 *
 * A `fetch` given `AbortSignal.timeout()` rejects with a `TimeoutError`, and one cancelled through
 * an `AbortController` with an `AbortError`. Neither is retryable: a timeout can fire after the
 * other side received the request. The messages speak about the call this side made, not the
 * reader's connection.
 *
 * `TimeoutError` is flagged `domExceptionOnly`, so a library's own `TimeoutError` class, which may
 * fire before a request is sent, is not worded as one. `AbortError` matches any error with that
 * name, because the `AbortError` Node.js raises from `timers/promises`, streams, and `fs` is a plain
 * `Error`.
 */
export const nodeErrorNames = freezeFeedbackMap({
  TimeoutError: {
    message: "A service this depends on took too long to respond. Check whether this went through before trying again.",
    messageKey: "error.node.network.responseTimeout",
    source: "node.network",
    domExceptionOnly: true,
  },
  AbortError: {
    message: "The request was cancelled before it finished.",
    messageKey: "error.node.abort",
    source: "node",
  },
});

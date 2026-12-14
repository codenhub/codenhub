import { freezeFeedbackMap } from "../bucket";

/**
 * Raw code mapping definitions for Node.js network failures.
 *
 * Covers the system codes raised by sockets and DNS lookups and the `UND_ERR_*` codes raised by
 * the built-in `fetch`, which carries them on the `cause` of its `TypeError`. Only failures that
 * happen before the request reaches the server are marked retryable; `ETIMEDOUT` is not, because
 * it is also raised on a socket that already carried the request. Filesystem codes are left
 * out: what `ENOENT` should tell a user depends on what the application was doing.
 */
export const nodeErrorCodes = freezeFeedbackMap({
  ECONNREFUSED: {
    message:
      "We couldn't connect to a service this depends on. It may be unavailable for a moment, so try again shortly.",
    messageKey: "error.node.network.connectionRefused",
    source: "node.network",
    isRetryable: true,
  },
  ENOTFOUND: {
    message:
      "We couldn't find the address of a service this depends on. Try again shortly, and contact support if it keeps happening.",
    messageKey: "error.node.network.addressNotFound",
    source: "node.network",
    isRetryable: true,
  },
  UND_ERR_CONNECT_TIMEOUT: {
    message: "A service this depends on took too long to accept the connection. Try again shortly.",
    messageKey: "error.node.network.connectionTimeout",
    source: "node.network",
    isRetryable: true,
  },
  EAI_AGAIN: {
    message: "We couldn't look up the address of a service this depends on just now. Try again shortly.",
    messageKey: "error.node.network.addressLookupFailed",
    source: "node.network",
    isRetryable: true,
  },
  EHOSTUNREACH: {
    message:
      "We couldn't reach a service this depends on. Try again shortly, and contact support if it keeps happening.",
    messageKey: "error.node.network.unreachable",
    source: "node.network",
    isRetryable: true,
  },
  ENETUNREACH: {
    message:
      "We couldn't reach a service this depends on. Try again shortly, and contact support if it keeps happening.",
    messageKey: "error.node.network.unreachable",
    source: "node.network",
    isRetryable: true,
  },
  ECONNRESET: {
    message: "The connection was interrupted before this finished. Check whether it went through before trying again.",
    messageKey: "error.node.network.connectionReset",
    source: "node.network",
  },
  UND_ERR_SOCKET: {
    message: "The connection closed before this finished. Check whether it went through before trying again.",
    messageKey: "error.node.network.connectionClosed",
    source: "node.network",
  },
  EPIPE: {
    message: "The connection closed before this finished. Check whether it went through before trying again.",
    messageKey: "error.node.network.connectionClosed",
    source: "node.network",
  },
  // Not retryable: raised when a connection attempt times out and also on an established socket,
  // after the request was sent. The code alone does not say which.
  ETIMEDOUT: {
    message: "A service this depends on took too long to respond. Check whether this went through before trying again.",
    messageKey: "error.node.network.responseTimeout",
    source: "node.network",
  },
  UND_ERR_HEADERS_TIMEOUT: {
    message: "A service this depends on took too long to respond. Check whether this went through before trying again.",
    messageKey: "error.node.network.responseTimeout",
    source: "node.network",
  },
  UND_ERR_BODY_TIMEOUT: {
    message: "A service this depends on took too long to respond. Check whether this went through before trying again.",
    messageKey: "error.node.network.responseTimeout",
    source: "node.network",
  },
});

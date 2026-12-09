/** Address the app listens on. Only the loopback interface: nothing else on the network can reach it. */
export const HOST = "127.0.0.1";

/** Port the app listens on. Nothing else in the workspace uses it; see `docs/internal/architecture.md`. */
export const PORT = 4300;

const ALLOWED_HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([...ALLOWED_HOSTS].map((host) => `http://${host}`));

/**
 * Whether a request's `Host` header names this app.
 *
 * Any page in the browser can make a name it controls resolve to 127.0.0.1 and
 * then read the answers as its own; that request still carries the page's own
 * host name, which this rejects.
 */
export function isAllowedHost(host: string | undefined): boolean {
  return host !== undefined && ALLOWED_HOSTS.has(host.toLowerCase());
}

/**
 * Whether a request that changes something came from the app's own page.
 *
 * A page elsewhere can send a request to localhost without reading the answer;
 * the browser still names that page in `Origin`, which this rejects. A request
 * without `Origin` is refused too, since every browser sends it on a POST.
 */
export function isAllowedOrigin(origin: string | undefined): boolean {
  return origin !== undefined && ALLOWED_ORIGINS.has(origin.toLowerCase());
}

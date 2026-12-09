import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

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

/**
 * The page's Content Security Policy. Scripts run only from the app's own files and from the inline
 * scripts the built page carries, allowed one by one by their hash: the theme's pre-paint script must
 * run before the first paint, so it cannot be a file. Anything injected later has no matching hash.
 * @param html The built `index.html`, whose inline scripts are allowed.
 */
export function contentSecurityPolicy(html: string): string {
  // A script with `src` is a file, which `'self'` covers; its body never runs.
  const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)]
    .filter(([, attributes]) => !/\bsrc\s*=/i.test(attributes!))
    .map(([, , body]) => `'sha256-${createHash("sha256").update(body!).digest("base64")}'`);
  return [
    "default-src 'self'",
    `script-src ${["'self'", ...hashes].join(" ")}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
  ].join("; ");
}

/** Header the page sends the token in, on every request that starts or stops something. */
export const TOKEN_HEADER = "x-codenhub-token";

/**
 * Creates the token that requests which start or stop something must carry. It is
 * given only in the address the app prints, so a program that can reach the port
 * but did not see the terminal cannot act through the app.
 * @returns A new random token, safe in a URL.
 */
export function createToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Whether a request carries the app's token, compared in constant time.
 * @param given The header as sent, if any.
 * @param token The app's token.
 */
export function isValidToken(given: string | string[] | undefined, token: string): boolean {
  if (typeof given !== "string") {
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

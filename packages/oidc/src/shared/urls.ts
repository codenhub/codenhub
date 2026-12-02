/** Schemes a redirect URI must never use, because a browser would run them rather than navigate. */
const FORBIDDEN_REDIRECT_PROTOCOLS: ReadonlySet<string> = new Set(["javascript:", "data:", "vbscript:", "file:"]);

const FIRST_VISIBLE_ASCII = 0x21;
const LAST_VISIBLE_ASCII = 0x7e;
const BACKSLASH = 0x5c;

/** Schemes the URL parser treats as special: their URLs are `scheme://host`, and a bare `scheme:host` is rewritten. */
const SPECIAL_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "ws:", "wss:", "ftp:"]);

/**
 * Whether a string holds anything but visible ASCII, or a backslash. The URL parser strips spaces and controls,
 * drops tabs and newlines anywhere, and maps non-ASCII host characters through IDNA (`example。com` becomes
 * `example.com`), so such a string would differ from the URL it serializes to. Special schemes also rewrite a
 * backslash to a slash (`https://example.com\evil.com` becomes `https://example.com/evil.com`). Internationalized
 * URLs are written in their ASCII form: punycode hosts and percent-encoded paths.
 */
function hasDisallowedUrlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < FIRST_VISIBLE_ASCII || code > LAST_VISIBLE_ASCII || code === BACKSLASH) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a special scheme is followed by exactly `//`, as in `https://`. The URL parser accepts `https:host` and
 * rewrites it, and skips extra slashes so that `https:///cb` becomes `https://cb/`, so the stored string would
 * differ from the URL it serializes to. The scheme is matched without regard to case, as the parser does.
 */
function hasDoubleSlashAfterScheme(value: string, url: URL): boolean {
  const end = url.protocol.length;
  return (
    !SPECIAL_PROTOCOLS.has(url.protocol) ||
    (value.toLowerCase().startsWith(url.protocol) &&
      value.slice(end, end + 2) === "//" &&
      value.charAt(end + 2) !== "/")
  );
}

/**
 * Tests whether a value is an absolute `https:` URL of visible ASCII, with exactly `//` after the scheme, no
 * credentials and no fragment. A backslash is refused too, since special schemes read it as a slash.
 *
 * A `#` anywhere in the string counts as a fragment, even an empty one, because the URL parser drops
 * an empty fragment and the caller should still see it as present.
 */
export function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("#") || hasDisallowedUrlCharacter(value) || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === "https:" && hasDoubleSlashAfterScheme(value, url) && url.username === "" && url.password === ""
  );
}

/**
 * Whether a parsed hostname is a loopback host: `localhost`, an address in `127.0.0.0/8`, or `[::1]`. Copied from
 * `@codenhub/jwt`'s remote key set (its scope.md decision 29), so both packages draw the line in the same place; a
 * name under `localhost`, such as `app.localhost`, is not one.
 */
const isLoopbackHost = (hostname: string): boolean =>
  hostname === "localhost" || hostname === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);

/**
 * Whether the string names the host and port exactly as the URL parser serializes them, right after the `//`, so
 * `http://127.1`, `http://LOCALHOST` or `http://localhost:80` is not read as a loopback host its text does not show.
 */
function hasSerializedHost(value: string, url: URL): boolean {
  const start = url.protocol.length + 2;
  const end = start + url.host.length;
  const next = value.charAt(end);
  return value.slice(start, end) === url.host && (next === "" || next === "/" || next === "?");
}

/**
 * Tests whether a value is an absolute `http:` URL on a loopback host, by the rules of {@link isHttpsUrl}, with its
 * host and port written as the URL parser serializes them.
 */
export function isLoopbackHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("#") || hasDisallowedUrlCharacter(value) || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === "http:" &&
    hasDoubleSlashAfterScheme(value, url) &&
    url.username === "" &&
    url.password === "" &&
    isLoopbackHost(url.hostname) &&
    hasSerializedHost(value, url)
  );
}

/**
 * Tests whether a value is an absolute URL of visible ASCII usable as a redirect URI, with no credentials and
 * no fragment.
 *
 * Any scheme is accepted except those a browser would execute, since native apps register custom schemes. A
 * special scheme must be followed by exactly `//`, as in `https://`; a custom scheme such as
 * `com.example.app:/callback` may have one slash. A backslash is refused too, since special schemes read it as a
 * slash.
 */
export function isRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("#") || hasDisallowedUrlCharacter(value) || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    !FORBIDDEN_REDIRECT_PROTOCOLS.has(url.protocol) &&
    hasDoubleSlashAfterScheme(value, url) &&
    url.username === "" &&
    url.password === ""
  );
}

/**
 * Tests whether a value is a resource indicator (RFC 8707 §2): an absolute URI of visible ASCII without a fragment.
 * Any scheme is accepted, since a resource may be named by a URN, but a special scheme must be followed by `//` and
 * an authority, so the string is the URL it serializes to: the parser reads `https:///api.example` as
 * `https://api.example/`, whose host the string does not hold where a host belongs. A backslash is refused too,
 * since special schemes read it as a slash.
 */
export function isResourceUri(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("#") || hasDisallowedUrlCharacter(value) || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return hasDoubleSlashAfterScheme(value, url);
}

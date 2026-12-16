// The relying party's configuration, checked once when it is created: a mistake here is the caller's, so it
// throws a TypeError instead of failing every response later.
import { decodeBase64Url } from "./encoding/base64url";
import type { ResidentKey, UserVerification, WebAuthnAlgorithm } from "./types";

export type RelyingPartyConfig = {
  readonly id: string;
  readonly name: string;
  readonly origins: ReadonlySet<string>;
  readonly topOrigins: ReadonlySet<string>;
  readonly userVerification: UserVerification;
  readonly residentKey: ResidentKey;
  readonly algorithms: readonly number[];
};

export const COSE_ALGORITHMS: Readonly<Record<WebAuthnAlgorithm, number>> = {
  ES256: -7,
  EdDSA: -8,
  Ed25519: -19,
  RS256: -257,
};

// The order WebAuthn Level 3 §5.4's example offers, which every browser and authenticator understands.
const DEFAULT_ALGORITHMS: readonly WebAuthnAlgorithm[] = ["EdDSA", "ES256", "RS256"];

const ANDROID_ORIGIN_PREFIX = "android:apk-key-hash:";
const ANDROID_CERT_HASH_BYTES = 32;

const OPTION_NAMES = new Set(["id", "name", "origins", "topOrigins", "userVerification", "residentKey", "algorithms"]);
const REQUIREMENTS: readonly string[] = ["required", "preferred", "discouraged"];

// A domain in the form a URL's host serializes to: lowercase, punycode, no trailing dot. An IP address is no RP ID.
const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/;
const NUMERIC_LABEL = /(?:^|\.)\d+$/;

export function readConfig(input: unknown): RelyingPartyConfig {
  if (typeof input !== "object" || input === null) {
    throw new TypeError("createRelyingParty takes an options object");
  }
  for (const key of Object.keys(input)) {
    if (!OPTION_NAMES.has(key)) {
      throw new TypeError(`createRelyingParty has no option "${key}"`);
    }
  }
  const options = input as Record<string, unknown>;
  const id = readRpId(options["id"]);
  const name = options["name"];
  if (typeof name !== "string" || name.length === 0) {
    throw new TypeError("name must be a non-empty string: the site's name, shown to the user");
  }
  const origins = readList(options["origins"], "origins", (origin) => readOrigin(origin, id));
  if (origins.length === 0) {
    throw new TypeError("origins must list at least one origin");
  }
  const topOrigins = readList(options["topOrigins"] ?? [], "topOrigins", readTopOrigin);
  const algorithms = readList(options["algorithms"] ?? DEFAULT_ALGORITHMS, "algorithms", readAlgorithm);
  if (algorithms.length === 0) {
    throw new TypeError("algorithms must list at least one algorithm");
  }
  if (new Set(algorithms).size !== algorithms.length) {
    throw new TypeError("algorithms lists an algorithm twice");
  }
  return {
    id,
    name,
    origins: new Set(origins),
    topOrigins: new Set(topOrigins),
    userVerification: readRequirement(options["userVerification"], "userVerification") as UserVerification,
    residentKey: readRequirement(options["residentKey"], "residentKey") as ResidentKey,
    algorithms,
  };
}

function readRpId(value: unknown): string {
  if (typeof value !== "string" || !DOMAIN.test(value) || value.length > 253 || NUMERIC_LABEL.test(value)) {
    throw new TypeError("id must be the RP ID: a domain such as example.com, lowercase, with no scheme, port or path");
  }
  return value;
}

function readList<T>(value: unknown, option: string, read: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${option} must be an array`);
  }
  return value.map(read);
}

function readOrigin(value: unknown, rpId: string): string {
  if (typeof value === "string" && value.startsWith(ANDROID_ORIGIN_PREFIX)) {
    const hash = decodeBase64Url(value.slice(ANDROID_ORIGIN_PREFIX.length), ANDROID_CERT_HASH_BYTES);
    if (typeof hash === "string" || hash.length !== ANDROID_CERT_HASH_BYTES) {
      throw new TypeError(`${value} must end in the app's SHA-256 signing certificate hash, as unpadded base64url`);
    }
    return value;
  }
  const url = readWebOrigin(value, "origins");
  if (url.hostname !== rpId && !url.hostname.endsWith(`.${rpId}`)) {
    throw new TypeError(`${url.origin} is not the RP ID ${rpId} or a subdomain of it, so no browser would accept it`);
  }
  return url.origin;
}

function readTopOrigin(value: unknown): string {
  return readWebOrigin(value, "topOrigins").origin;
}

// An origin exactly as a browser serializes it into client data: scheme, host, and a port only when it is
// not the default. `http:` is for local development only.
function readWebOrigin(value: unknown, option: string): URL {
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : undefined;
  if (url === undefined || url.origin !== value) {
    throw new TypeError(
      `${option} must hold origins as a browser writes them, such as https://example.com, with no path or trailing slash`,
    );
  }
  const isLocal = url.hostname === "localhost" || url.hostname.endsWith(".localhost");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new TypeError(`${url.origin} must use https:, or http: on localhost for development`);
  }
  return url;
}

function readAlgorithm(value: unknown): number {
  if (typeof value !== "string" || !Object.hasOwn(COSE_ALGORITHMS, value)) {
    throw new TypeError(`algorithms may hold ${Object.keys(COSE_ALGORITHMS).join(", ")}`);
  }
  return COSE_ALGORITHMS[value as WebAuthnAlgorithm];
}

function readRequirement(value: unknown, option: string): string {
  if (value === undefined) {
    return "required";
  }
  if (typeof value !== "string" || !REQUIREMENTS.includes(value)) {
    throw new TypeError(`${option} must be "required", "preferred" or "discouraged"`);
  }
  return value;
}

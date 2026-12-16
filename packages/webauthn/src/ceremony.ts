// What registration and sign-in share: challenges, credential descriptors, and the steps of §7.1 and §7.2
// that check the same parts of a response the same way.
import type { RelyingPartyConfig } from "./config";
import { decodeBase64Url, encodeBase64Url } from "./encoding/base64url";
import { type AuthenticatorData, MAX_CREDENTIAL_ID_BYTES } from "./response/authenticator-data";
import { MAX_CLIENT_DATA_BYTES, readClientData } from "./response/client-data";
import { fail, field } from "./result";
import type { WebAuthnErr } from "./types";

/** A credential as the browser's options name it: to exclude at registration, or to allow at sign-in. */
export interface CredentialDescriptorJSON {
  readonly type: "public-key";
  /** The credential ID, as base64url. */
  readonly id: string;
  readonly transports?: readonly string[];
}

const CHALLENGE_BYTES = 32;
const MIN_CHALLENGE_BYTES = 16;
const MAX_CHALLENGE_BYTES = 64;
export const MAX_USER_HANDLE_BYTES = 64;
// What Level 3 §5.4.1 and §5.5 recommend when user verification is required, and enough when it is not.
export const TIMEOUT_MS = 300_000;

export const CLIENT_DATA_PATH = ["response", "clientDataJSON"];

export function createChallenge(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(CHALLENGE_BYTES)));
}

export function readDescriptor(record: unknown): CredentialDescriptorJSON {
  const id = field(record, "id");
  const transports = field(record, "transports");
  requireBase64Url(id, MAX_CREDENTIAL_ID_BYTES, "each credential must have the id of a stored credential record");
  if (transports === undefined) {
    return { type: "public-key", id: id as string };
  }
  if (!Array.isArray(transports) || !transports.every((transport) => typeof transport === "string")) {
    throw new TypeError("a credential's transports must be an array of strings");
  }
  return { type: "public-key", id: id as string, transports: [...transports] };
}

export function requireBase64Url(value: unknown, maxBytes: number, message: string): void {
  const bytes = decodeBase64Url(value, maxBytes);
  if (typeof bytes === "string" || bytes.length === 0) {
    throw new TypeError(message);
  }
}

// The challenge the caller kept, which this package made: anything else is a mistake in the calling code.
export function readChallenge(value: unknown, message: string): string {
  const bytes = decodeBase64Url(value, MAX_CHALLENGE_BYTES);
  if (typeof bytes === "string" || bytes.length < MIN_CHALLENGE_BYTES) {
    throw new TypeError(message);
  }
  return value as string;
}

// A base64url member of the response, decoded within its limit, or the failure naming where and why.
export function decodeMember(
  value: unknown,
  maxBytes: number,
  path: readonly string[],
): Uint8Array<ArrayBuffer> | WebAuthnErr {
  const bytes = decodeBase64Url(value, maxBytes);
  if (bytes === "too_large") {
    return fail("too_large", path, { maximum: maxBytes });
  }
  return bytes === "malformed" ? fail("malformed", path) : bytes;
}

// The response's type, `rawId` and `id`: the credential ID's bytes, or the first failure.
export function readCredentialId(response: unknown): Uint8Array<ArrayBuffer> | WebAuthnErr {
  if (typeof response !== "object" || response === null || Array.isArray(response)) {
    return fail("malformed");
  }
  if (field(response, "type") !== "public-key") {
    return fail("wrong_credential_type", ["type"]);
  }
  const rawId = decodeMember(field(response, "rawId"), MAX_CREDENTIAL_ID_BYTES, ["rawId"]);
  if (!(rawId instanceof Uint8Array)) {
    return rawId;
  }
  if (rawId.length === 0) {
    return fail("malformed", ["rawId"]);
  }
  // `rawId` decoded, so it is canonical base64url, and equal text means equal bytes.
  if (field(response, "id") !== field(response, "rawId")) {
    return fail("credential_id_mismatch", ["id"]);
  }
  return rawId;
}

// The client data's bytes, once its type, challenge, origin and cross-origin use check out, or the failure.
export function checkClientData(
  config: RelyingPartyConfig,
  value: unknown,
  ceremony: "webauthn.create" | "webauthn.get",
  expectedChallenge: string,
): Uint8Array<ArrayBuffer> | WebAuthnErr {
  const bytes = decodeMember(value, MAX_CLIENT_DATA_BYTES, CLIENT_DATA_PATH);
  if (!(bytes instanceof Uint8Array)) {
    return bytes;
  }
  const clientData = readClientData(bytes);
  if (!clientData.ok) {
    return fail(clientData.reason, CLIENT_DATA_PATH);
  }
  const { type, challenge, origin, crossOrigin, topOrigin } = clientData.value;
  if (type !== ceremony) {
    return fail("wrong_ceremony", CLIENT_DATA_PATH);
  }
  // Both are canonical base64url when they match, so comparing the text compares the bytes.
  if (challenge !== expectedChallenge) {
    return fail("wrong_challenge", CLIENT_DATA_PATH);
  }
  if (!config.origins.has(origin)) {
    return fail("wrong_origin", CLIENT_DATA_PATH);
  }
  // §7.1 and §7.2 check a top origin whenever one is present, even beside crossOrigin: false, which no
  // browser sends together.
  if ((crossOrigin || topOrigin !== undefined) && (topOrigin === undefined || !config.topOrigins.has(topOrigin))) {
    return fail("cross_origin", CLIENT_DATA_PATH);
  }
  return bytes;
}

// The RP ID hash and the flags both ceremonies check, or the first failure.
export async function checkAuthenticatorData(
  config: RelyingPartyConfig,
  data: AuthenticatorData,
  path: readonly string[],
): Promise<WebAuthnErr | undefined> {
  if (!equalBytes(data.rpIdHash, await sha256(config.id))) {
    return fail("wrong_rp_id", path);
  }
  if (!data.flags.userPresent) {
    return fail("user_not_present", path);
  }
  if (config.userVerification === "required" && !data.flags.userVerified) {
    return fail("user_not_verified", path);
  }
  if (data.flags.backupState && !data.flags.backupEligible) {
    return fail("invalid_flags", path);
  }
  return undefined;
}

export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

export async function sha256(data: string | Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

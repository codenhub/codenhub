// Registration (WebAuthn Level 3 §7.1): the options the browser takes, and the checks on its response.
import type { RelyingPartyConfig } from "./config";
import { decodeBase64Url, encodeBase64Url } from "./encoding/base64url";
import { importCoseKey, readCoseKey } from "./keys/cose-key";
import { readAttestationObject, MAX_ATTESTATION_OBJECT_BYTES } from "./response/attestation-object";
import { MAX_CREDENTIAL_ID_BYTES, readAuthenticatorData } from "./response/authenticator-data";
import { MAX_CLIENT_DATA_BYTES, readClientData } from "./response/client-data";
import { deepFreeze, fail, field, ok } from "./result";
import type { CredentialRecord, ResidentKey, UserVerification, WebAuthnErr, WebAuthnResult } from "./types";

/** A credential as the browser's options name it: to exclude at registration, or to allow at sign-in. */
export interface CredentialDescriptorJSON {
  readonly type: "public-key";
  /** The credential ID, as base64url. */
  readonly id: string;
  readonly transports?: readonly string[];
}

/**
 * Registration options in the JSON form `PublicKeyCredential.parseCreationOptionsFromJSON()` takes. Send
 * them to the browser as they are.
 */
export interface CreationOptionsJSON {
  readonly rp: { readonly id: string; readonly name: string };
  readonly user: { readonly id: string; readonly name: string; readonly displayName: string };
  readonly challenge: string;
  readonly pubKeyCredParams: readonly { readonly type: "public-key"; readonly alg: number }[];
  /** Milliseconds the browser gives the user to finish. */
  readonly timeout: number;
  readonly excludeCredentials: readonly CredentialDescriptorJSON[];
  readonly authenticatorSelection: {
    readonly residentKey: ResidentKey;
    readonly requireResidentKey: boolean;
    readonly userVerification: UserVerification;
  };
  readonly attestation: "none";
  readonly extensions: { readonly credProps: true };
}

/** The account a new credential is registered to. */
export interface RegistrationUser {
  /** The user handle, as base64url: from {@link createUserHandle}, kept on the account and never changed. */
  readonly id: string;
  /** The account's name, such as an email address, which the browser shows to tell accounts apart. */
  readonly name: string;
  /** The name the user goes by, such as "Ada Lovelace"; may be empty. */
  readonly displayName: string;
}

/** What {@link RelyingParty.registrationOptions} takes. */
export interface RegistrationOptionsInput {
  readonly user: RegistrationUser;
  /**
   * The user's credentials already registered, such as their stored {@link CredentialRecord}s, so the browser
   * does not register a second credential on the same authenticator.
   */
  readonly exclude?: readonly { readonly id: string; readonly transports?: readonly string[] }[];
}

/** Registration options to send, and the challenge in them to keep for checking the response. */
export interface RegistrationStart {
  readonly options: CreationOptionsJSON;
  /**
   * The challenge, as base64url. Keep it with the session that asked for it, for one use: pass it to
   * {@link RelyingParty.verifyRegistration} and delete it before checking.
   */
  readonly challenge: string;
}

/** What {@link RelyingParty.verifyRegistration} checks the response against. */
export interface ExpectedRegistration {
  /** The challenge from {@link RegistrationStart.challenge}. */
  readonly challenge: string;
  /** The user handle the options named, recorded in the credential. */
  readonly userHandle: string;
}

/** A verified registration. */
export interface Registration {
  /** The record to store with the user's account. */
  readonly credential: CredentialRecord;
  /**
   * Whether the credential is discoverable, as the browser reported through the `credProps` extension, or
   * undefined when it did not say.
   */
  readonly discoverable: boolean | undefined;
}

const CHALLENGE_BYTES = 32;
const MIN_CHALLENGE_BYTES = 16;
const MAX_CHALLENGE_BYTES = 64;
const MAX_USER_HANDLE_BYTES = 64;
// What Level 3 §5.4.1 recommends when user verification is required, and enough when it is not.
const TIMEOUT_MS = 300_000;
const MAX_TRANSPORTS = 8;
const MAX_TRANSPORT_LENGTH = 32;

// The attestation statement formats WebAuthn's IANA registry defines (RFC 8809). Other formats are refused,
// since the specification fails a format the relying party does not know.
const ATTESTATION_FORMATS: ReadonlySet<string> = new Set([
  "packed",
  "tpm",
  "android-key",
  "android-safetynet",
  "fido-u2f",
  "apple",
  "none",
  "compound",
]);

const CLIENT_DATA_PATH = ["response", "clientDataJSON"];
const ATTESTATION_PATH = ["response", "attestationObject"];

export function createChallenge(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(CHALLENGE_BYTES)));
}

export function registrationOptions(config: RelyingPartyConfig, input: RegistrationOptionsInput): RegistrationStart {
  const user = field(input, "user");
  const userId = field(user, "id");
  const name = field(user, "name");
  const displayName = field(user, "displayName");
  requireBase64Url(userId, MAX_USER_HANDLE_BYTES, "user.id must be a user handle from createUserHandle()");
  if (typeof name !== "string" || name.length === 0) {
    throw new TypeError("user.name must be a non-empty string, such as the account's email address");
  }
  if (typeof displayName !== "string") {
    throw new TypeError("user.displayName must be a string, and may be empty");
  }
  const exclude = field(input, "exclude") ?? [];
  if (!Array.isArray(exclude)) {
    throw new TypeError("exclude must be an array of the user's credential records");
  }
  const challenge = createChallenge();
  const options: CreationOptionsJSON = {
    rp: { id: config.id, name: config.name },
    user: { id: userId as string, name, displayName },
    challenge,
    pubKeyCredParams: config.algorithms.map((alg) => ({ type: "public-key", alg })),
    timeout: TIMEOUT_MS,
    excludeCredentials: exclude.map(readDescriptor),
    authenticatorSelection: {
      residentKey: config.residentKey,
      requireResidentKey: config.residentKey === "required",
      userVerification: config.userVerification,
    },
    attestation: "none",
    extensions: { credProps: true },
  };
  return deepFreeze({ options, challenge });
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

function readExpected(expected: unknown): ExpectedRegistration {
  const challenge = field(expected, "challenge");
  const userHandle = field(expected, "userHandle");
  const bytes = decodeBase64Url(challenge, MAX_CHALLENGE_BYTES);
  if (typeof bytes === "string" || bytes.length < MIN_CHALLENGE_BYTES) {
    throw new TypeError("challenge must be the challenge registrationOptions() returned");
  }
  requireBase64Url(userHandle, MAX_USER_HANDLE_BYTES, "userHandle must be the user handle the options named");
  return { challenge: challenge as string, userHandle: userHandle as string };
}

// A base64url member of the response, decoded within its limit, or the failure naming where and why.
function decodeMember(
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

export async function verifyRegistration(
  config: RelyingPartyConfig,
  response: unknown,
  expectedInput: unknown,
): Promise<WebAuthnResult<Registration>> {
  const expected = readExpected(expectedInput);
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
  // `rawId` decoded, so it is canonical base64url, and equal text means equal bytes.
  if (field(response, "id") !== field(response, "rawId")) {
    return fail("credential_id_mismatch", ["id"]);
  }

  const body = field(response, "response");
  const clientDataJSON = decodeMember(field(body, "clientDataJSON"), MAX_CLIENT_DATA_BYTES, CLIENT_DATA_PATH);
  if (!(clientDataJSON instanceof Uint8Array)) {
    return clientDataJSON;
  }
  const clientData = readClientData(clientDataJSON);
  if (!clientData.ok) {
    return fail(clientData.reason, CLIENT_DATA_PATH);
  }
  const { type, challenge, origin, crossOrigin, topOrigin } = clientData.value;
  if (type !== "webauthn.create") {
    return fail("wrong_ceremony", CLIENT_DATA_PATH);
  }
  // Both are canonical base64url when they match, so comparing the text compares the bytes.
  if (challenge !== expected.challenge) {
    return fail("wrong_challenge", CLIENT_DATA_PATH);
  }
  if (!config.origins.has(origin)) {
    return fail("wrong_origin", CLIENT_DATA_PATH);
  }
  if (crossOrigin && (topOrigin === undefined || !config.topOrigins.has(topOrigin))) {
    return fail("cross_origin", CLIENT_DATA_PATH);
  }

  const attestationBytes = decodeMember(
    field(body, "attestationObject"),
    MAX_ATTESTATION_OBJECT_BYTES,
    ATTESTATION_PATH,
  );
  if (!(attestationBytes instanceof Uint8Array)) {
    return attestationBytes;
  }
  const attestation = readAttestationObject(attestationBytes);
  if (!attestation.ok) {
    return fail("malformed", ATTESTATION_PATH);
  }
  const authData = readAuthenticatorData(attestation.value.authData);
  if (!authData.ok) {
    return fail(authData.reason, ATTESTATION_PATH);
  }
  const { rpIdHash, flags, signCount, attestedCredential } = authData.value;
  if (!equalBytes(rpIdHash, await sha256(config.id))) {
    return fail("wrong_rp_id", ATTESTATION_PATH);
  }
  if (!flags.userPresent) {
    return fail("user_not_present", ATTESTATION_PATH);
  }
  if (config.userVerification === "required" && !flags.userVerified) {
    return fail("user_not_verified", ATTESTATION_PATH);
  }
  if (flags.backupState && !flags.backupEligible) {
    return fail("invalid_flags", ATTESTATION_PATH);
  }
  if (attestedCredential === undefined) {
    return fail("malformed", ATTESTATION_PATH);
  }
  if (!equalBytes(attestedCredential.credentialId, rawId)) {
    return fail("credential_id_mismatch", ["rawId"]);
  }

  const key = readCoseKey(attestedCredential.publicKey);
  if (!key.ok) {
    return fail(key.reason === "unsupported_algorithm" ? "unsupported_algorithm" : "invalid_key", ATTESTATION_PATH);
  }
  if (!config.algorithms.includes(key.value.algorithm)) {
    return fail("algorithm_not_offered", ATTESTATION_PATH);
  }
  const imported = await importCoseKey(key.value);
  if (!imported.ok) {
    return fail("invalid_key", ATTESTATION_PATH);
  }

  // Decision 3: a statement is recorded, not verified, so any authenticator is accepted, as passkeys intend.
  const { format, statement } = attestation.value;
  if (!ATTESTATION_FORMATS.has(format)) {
    return fail("unsupported_attestation", ATTESTATION_PATH);
  }
  if (format === "none" && statement.size !== 0) {
    return fail("malformed", ATTESTATION_PATH);
  }

  const credential: CredentialRecord = {
    id: field(response, "rawId") as string,
    publicKey: encodeBase64Url(attestedCredential.publicKey),
    algorithm: key.value.algorithm,
    userHandle: expected.userHandle,
    signCount,
    transports: readTransports(field(body, "transports")),
    uvInitialized: flags.userVerified,
    backupEligible: flags.backupEligible,
    backupState: flags.backupState,
    aaguid: formatUuid(attestedCredential.aaguid),
    attestationFormat: format,
  };
  const rk = field(field(field(response, "clientExtensionResults"), "credProps"), "rk");
  return ok({ credential, discoverable: typeof rk === "boolean" ? rk : undefined });
}

// Transports are hints for later sign-ins, so values that cannot be one are dropped rather than failing the
// registration. Unknown names are kept, as §5.8.4 asks, for browsers that know them.
function readTransports(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const transports = new Set<string>();
  for (const transport of value) {
    if (transports.size === MAX_TRANSPORTS) {
      break;
    }
    if (typeof transport === "string" && transport.length > 0 && transport.length <= MAX_TRANSPORT_LENGTH) {
      transports.add(transport);
    }
  }
  return [...transports];
}

function formatUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
